"""Local Medium → Jekyll publisher. Binds to 127.0.0.1 only; never deploy this.

    python server.py [--port 8765] [--repo PATH] [--no-browser]
"""

from __future__ import annotations

import argparse
import io
import logging
import os
import re
import secrets
import sys
import threading
import webbrowser
import zipfile
from pathlib import Path

from flask import Flask, abort, jsonify, request, send_from_directory

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import convert  # noqa: E402
import medium  # noqa: E402
import publish  # noqa: E402

log = logging.getLogger("publisher")
app = Flask(__name__, static_folder=str(HERE / "static"), static_url_path="/static")
app.config["MAX_CONTENT_LENGTH"] = 512 * 1024 * 1024  # Medium exports can be big
REPO = Path(os.environ.get("PUBLISHER_REPO_ROOT") or HERE.parents[1]).resolve()
PORT = 8765
EXPORTS: dict[str, dict] = {}  # token → {"zip": bytes, "posts": [...]}


@app.before_request
def local_only():
    # Refuse anything that is not a same-origin request to 127.0.0.1/localhost
    # (guards against DNS rebinding and cross-site POSTs from other tabs).
    host = (request.host or "").split(":")[0]
    if request.remote_addr not in ("127.0.0.1", "::1") or host not in ("127.0.0.1", "localhost"):
        abort(403)
    origin = request.headers.get("Origin")
    if request.method == "POST" and origin and re.sub(r"^https?://", "", origin).split(":")[0] not in ("127.0.0.1", "localhost"):
        abort(403)


@app.errorhandler(publish.PublishError)
def publish_error(e: publish.PublishError):
    log.error("%s\n%s", e, e.details)
    return jsonify(ok=False, error=str(e), details=e.details), e.status


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/api/config")
def config():
    return jsonify(
        categories=convert.categories_from_howto(REPO),
        now=convert.now_date(),
        repo=str(REPO),
        site_url=convert.SITE_URL,
    )


@app.post("/api/slug")
def slug():
    data = request.get_json(force=True)
    s = convert.slugify(data.get("title", ""))
    cat = data.get("category", "")
    return jsonify(slug=s, permalink=convert.permalink_for(cat, s), canonical_url=convert.canonical_for(cat, s))


@app.post("/api/clean")
def clean():
    data = request.get_json(force=True)
    raw = data.get("html") or ""
    if not raw.strip() and data.get("text"):
        raw = "".join(f"<p>{_esc(p)}</p>" for p in re.split(r"\n\s*\n|\n", data["text"]) if p.strip())
    result = medium.clean_html(raw)
    meta = result["meta"]
    meta["first_paragraph"] = medium.first_paragraph(result["html"])
    log.info("Cleaned paste: %d chars in → %d chars out, title=%r, tags=%s", len(raw), len(result["html"]), meta["title"], meta["tags"])
    return jsonify(result)


@app.post("/api/preview")
def preview():
    return jsonify(publish.preview(REPO, request.get_json(force=True)))


@app.post("/api/save")
def save():
    p = request.get_json(force=True)
    do_publish = bool(p.get("publish"))
    log.info("Save requested (publish=%s): %s", do_publish, p.get("title"))
    b = publish.build(REPO, p)
    if b.errors:
        return jsonify(ok=False, error="Front matter check failed.", details="\n".join(f"• {e}" for e in b.errors)), 422

    clash = publish.conflicts(REPO, b)
    if clash and not p.get("overwrite"):
        return jsonify(ok=False, needs_confirm=True, conflicts=clash, error="These already exist."), 409

    ok, out = publish.normalize_check(REPO, b)
    if not ok:
        return jsonify(ok=False, error="scripts/normalize_articles.py --check failed. Nothing was written.", details=out), 422

    written = publish.write(REPO, b)
    result = {"ok": True, "written": written, "check": out or "normalize_articles.py --check passed.", "markdown": b.document}
    if do_publish:
        ok, out = publish.normalize_check(REPO)  # the real repo, after writing
        if not ok:
            raise publish.PublishError("Files were saved, but the repo now fails normalize_articles.py --check. Nothing was committed.", out, 422)
        result["git"] = publish.publish(REPO, written, b.fm["title"])
        result["published"] = True
    return jsonify(result)


# --------------------------------------------------------------------------- bulk import

@app.post("/api/import")
def import_zip():
    f = request.files.get("file")
    if not f:
        return jsonify(ok=False, error="No file uploaded."), 400
    blob = f.read()
    try:
        zf = zipfile.ZipFile(io.BytesIO(blob))
    except zipfile.BadZipFile:
        return jsonify(ok=False, error="That is not a zip file."), 400
    posts = []
    for name in sorted(zf.namelist()):
        if not re.search(r"(^|/)posts/[^/]+\.html$", name):
            continue
        info = zf.getinfo(name)
        if info.file_size > 20 * 1024 * 1024:
            continue
        raw = zf.read(name).decode("utf-8", errors="replace")
        try:
            post = medium.parse_export_post(raw)
        except Exception as e:  # keep listing the rest
            log.warning("Could not parse %s: %s", name, e)
            continue
        base = name.rsplit("/", 1)[-1]
        posts.append({
            "id": len(posts),
            "file": base,
            "draft": base.startswith("draft_") or not post["published"],
            "title": post["title"] or base,
            "date": convert.iso_to_site_date(post["published"]) or _date_from_name(base),
            "medium_url": post["medium_url"],
            "summary": post["summary"],
            "tags": post["tags"],
            "html": post["html"],
            "images": len(re.findall(r"<img\b", post["html"])),
        })
    if not posts:
        return jsonify(ok=False, error="No posts/*.html files found. Is this Medium's 'Download your information' zip?"), 400
    posts.sort(key=lambda p: p["date"], reverse=True)
    for i, p in enumerate(posts):
        p["id"] = i
    token = secrets.token_hex(8)
    EXPORTS[token] = {"posts": posts}
    log.info("Imported export %s with %d posts", f.filename, len(posts))
    listing = [{k: v for k, v in p.items() if k != "html"} for p in posts]
    return jsonify(ok=True, token=token, posts=listing)


@app.get("/api/import/<token>/<int:post_id>")
def import_post(token: str, post_id: int):
    exp = EXPORTS.get(token)
    if not exp or not (0 <= post_id < len(exp["posts"])):
        abort(404)
    return jsonify(exp["posts"][post_id])


def _date_from_name(name: str) -> str:
    m = re.match(r"(\d{4}-\d{2}-\d{2})_", name)
    return f"{m.group(1)} 09:00:00 +0700" if m else convert.now_date()


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def main() -> None:
    global REPO, PORT
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=int(os.environ.get("PUBLISHER_PORT", 8765)))
    ap.add_argument("--repo", default=str(REPO), help="Path to the Jekyll repo (default: two folders up)")
    ap.add_argument("--no-browser", action="store_true")
    args = ap.parse_args()
    REPO = Path(args.repo).resolve()
    PORT = args.port

    logging.basicConfig(level=logging.DEBUG, format="%(asctime)s %(levelname)-7s %(name)s: %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("urllib3").setLevel(logging.INFO)
    if not (REPO / "HOW-TO-POST.md").exists():
        log.warning("HOW-TO-POST.md not found in %s; using the built-in category list.", REPO)
    url = f"http://127.0.0.1:{PORT}/"
    log.info("Repo: %s", REPO)
    log.info("Categories: %s", ", ".join(convert.categories_from_howto(REPO)))
    log.info("Publisher running at %s (Ctrl+C to stop)", url)
    if not args.no_browser:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    app.run(host="127.0.0.1", port=PORT, debug=False, use_reloader=False, threaded=True)


if __name__ == "__main__":
    main()
