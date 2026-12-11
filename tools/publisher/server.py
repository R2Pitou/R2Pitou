"""Local article editor for working-draft.org. Binds to 127.0.0.1 only.

Serves the site's own editor page (editor/index.html) and adds what a web page
cannot do by itself: save files into the repo, run the normalize check, and
commit and push over the owner's SSH setup. No GitHub token is used.

    python server.py [--port 8765] [--repo PATH] [--no-browser]
"""

from __future__ import annotations

import argparse
import logging
import os
import re
import sys
import threading
import webbrowser
from pathlib import Path
from urllib.parse import urlparse

import requests
from flask import Flask, Response, abort, jsonify, request

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import publish  # noqa: E402

log = logging.getLogger("publisher")
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 200 * 1024 * 1024
REPO = Path(os.environ.get("PUBLISHER_REPO_ROOT") or HERE.parents[1]).resolve()
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
IMAGE_TYPES = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"}


@app.before_request
def local_only():
    # Same-origin requests to 127.0.0.1/localhost only (blocks DNS rebinding and
    # cross-site POSTs from other tabs).
    host = (request.host or "").split(":")[0]
    if request.remote_addr not in ("127.0.0.1", "::1") or host not in ("127.0.0.1", "localhost"):
        abort(403)
    origin = request.headers.get("Origin")
    if request.method == "POST" and origin and urlparse(origin).hostname not in ("127.0.0.1", "localhost"):
        abort(403)


@app.errorhandler(publish.PublishError)
def publish_error(e: publish.PublishError):
    log.error("%s%s", e, f"\n{e.details}" if e.details else "")
    return jsonify(ok=False, error=str(e), details=e.details), e.status


@app.get("/")
def index():
    page = (REPO / "editor" / "index.html").read_text(encoding="utf-8")
    page = re.sub(r"\A---\n[\s\S]*?\n---\n", "", page)          # Jekyll front matter
    page = page.replace("{% raw %}", "").replace("{% endraw %}", "")
    marker = '<script src="https://cdn.jsdelivr.net/npm/turndown'
    if marker not in page:
        raise publish.PublishError("editor/index.html changed shape: cannot find the turndown script tag.", status=500)
    page = page.replace(marker, f"<script>window.WD_LOCAL = {publish.dumps({'repo': str(REPO)})};</script>\n{marker}", 1)
    return Response(page, mimetype="text/html")


@app.get("/api/articles")
def list_articles():
    return jsonify(publish.articles(REPO))


@app.get("/api/exists")
def exists():
    rel = request.args.get("path", "")
    if not re.match(r"^(articles|assets/images)/[a-z0-9/._-]+$", rel) or ".." in rel:
        abort(400)
    return jsonify(exists=(REPO / rel).exists())


@app.get("/api/image")
def image():
    """Fetch a remote image for the page (Medium does not allow browsers to)."""
    url = request.args.get("url", "")
    if not re.match(r"^https?://", url):
        abort(400)
    # The srcset's largest rendition first, then the same image without Medium's
    # format:webp conversion (keeps the original format).
    candidates = list(dict.fromkeys([url, url.replace("/format:webp", "")]))
    tried = []
    for candidate in candidates:
        log.info("Fetching image %s", candidate)
        r = requests.get(candidate, headers={"User-Agent": UA}, timeout=45)
        ctype = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        log.info("  → HTTP %s, %s, %d bytes", r.status_code, ctype, len(r.content))
        if r.status_code == 200 and ctype in IMAGE_TYPES:
            return Response(r.content, mimetype=ctype)
        tried.append(f"{candidate} → HTTP {r.status_code}, {ctype or 'no type'}")
    raise publish.PublishError("Could not fetch the image.", "\n".join(tried), 502)


@app.post("/api/save")
def save():
    """Article tab: index.md plus its images."""
    path = request.form.get("path", "")
    text = request.form.get("markdown", "")
    title = request.form.get("title", "").strip()
    do_publish = request.form.get("publish") == "1"
    overwrite = request.form.get("overwrite") == "1"

    errors = publish.validate_article(path, text)
    files: dict[str, bytes] = {path: text.encode("utf-8")}
    for f in request.files.getlist("images"):
        if not publish.IMAGE_NAME_RE.match(f.filename or ""):
            errors.append(f"Image name {f.filename!r} must be lowercase letters, numbers and hyphens.")
            continue
        files[f"assets/images/{f.filename}"] = f.read()
    if errors:
        return jsonify(ok=False, error="The article did not pass the checks. Nothing was written.", details="\n".join(f"• {e}" for e in errors)), 422
    return _store(files, do_publish, overwrite, f"Add article: {title}")


@app.post("/api/hero")
def hero():
    """Hero image tab: one processed image for an existing article."""
    path = request.form.get("path", "")
    alt = re.sub(r"\s+", " ", request.form.get("image_alt", "")).strip()
    do_publish = request.form.get("publish") == "1"
    overwrite = request.form.get("overwrite") == "1"
    f = request.files.get("image")
    target = (REPO / path).resolve()
    if not f or not publish.IMAGE_NAME_RE.match(f.filename or ""):
        raise publish.PublishError("Missing image, or its name is not lowercase kebab-case.")
    if not path.startswith("articles/") or REPO not in target.parents or not target.is_file():
        raise publish.PublishError(f"{path} is not an article in this repo.")
    text = target.read_text(encoding="utf-8")
    text = publish.set_front_matter(text, "image", f"/assets/images/{f.filename}")
    if alt:
        text = publish.set_front_matter(text, "image_alt", publish.dumps(alt))
    files = {f"assets/images/{f.filename}": f.read(), path: text.encode("utf-8")}
    return _store(files, do_publish, overwrite, f"Update hero image: {Path(path).parent.name}", article_exists_ok=True)


def _store(files: dict[str, bytes], do_publish: bool, overwrite: bool, message: str, article_exists_ok: bool = False):
    log.info("%s (%s)", message, "save and publish" if do_publish else "save")
    if do_publish:
        pull_log = publish.pull(REPO)  # before anything is written or checked
    else:
        pull_log = ""
    clash = [rel for rel in files if (REPO / rel).exists() and not (article_exists_ok and rel.endswith("index.md"))]
    if clash and not overwrite:
        return jsonify(ok=False, needs_confirm=True, conflicts=clash, error="These already exist."), 409
    ok, out = publish.normalize_check(REPO, files)
    if not ok:
        return jsonify(ok=False, error="scripts/normalize_articles.py --check failed. Nothing was written.", details=out), 422
    written = publish.write_files(REPO, files)
    result = {"ok": True, "written": written, "check": out or "normalize_articles.py --check passed."}
    if do_publish:
        result["git"] = pull_log + "\n\n" + publish.commit_and_push(REPO, written, message)
        result["published"] = True
    return jsonify(result)


def main() -> None:
    global REPO
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--repo", default=str(REPO), help="Path to the Jekyll repo (default: two folders up)")
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()
    REPO = Path(args.repo).resolve()

    for stream in (sys.stdout, sys.stderr):  # Khmer in logs on Windows consoles
        stream.reconfigure(encoding="utf-8")
    logging.basicConfig(level=logging.DEBUG, format="%(asctime)s %(levelname)-7s %(name)s: %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("urllib3").setLevel(logging.INFO)
    url = f"http://127.0.0.1:{args.port}/"
    log.info("Repo: %s", REPO)
    log.info("Editor running at %s (Ctrl+C to stop)", url)
    if not args.no_browser:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host="127.0.0.1", port=args.port, debug=False, use_reloader=False, threaded=True)


if __name__ == "__main__":
    main()
