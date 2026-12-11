"""Save pipeline: images → markdown → validation → normalize check → write → git."""

from __future__ import annotations

import base64
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlparse

import requests
from bs4 import BeautifulSoup

import convert
from medium import upgrade_medium_url

log = logging.getLogger("publisher")

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
CT_EXT = {
    "image/png": ".png", "image/jpeg": ".jpg", "image/jpg": ".jpg", "image/gif": ".gif",
    "image/webp": ".webp", "image/svg+xml": ".svg", "image/avif": ".avif",
}
MAX_IMAGE_BYTES = 40 * 1024 * 1024


class PublishError(Exception):
    def __init__(self, message: str, details: str = "", status: int = 400):
        super().__init__(message)
        self.details = details
        self.status = status


# --------------------------------------------------------------------------- images

def _ext_from_url(url: str) -> str:
    ext = Path(urlparse(url).path).suffix.lower()
    ext = ".jpg" if ext == ".jpeg" else ext
    return ext if ext in CT_EXT.values() else ""


def _sniff(data: bytes) -> str:
    if data.startswith(b"\x89PNG"):
        return ".png"
    if data[:3] == b"\xff\xd8\xff":
        return ".jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[4:12] in (b"ftypavif", b"ftypavis"):
        return ".avif"
    if b"<svg" in data[:512]:
        return ".svg"
    return ""


def guess_ext(url: str) -> str:
    if url.startswith("data:"):
        m = re.match(r"data:([\w/+.-]+)", url)
        return CT_EXT.get(m.group(1) if m else "", ".png")
    return _ext_from_url(url) or ".png"


def download_image(url: str) -> tuple[bytes, str]:
    """Return (bytes, ext). Tries Medium's largest rendition first."""
    if url.startswith("data:"):
        m = re.match(r"data:([\w/+.-]+)?(;base64)?,(.*)", url, re.S)
        if not m or not m.group(2):
            raise PublishError("An image is an inline data: URL that cannot be decoded.")
        data = base64.b64decode(m.group(3))
        return data, CT_EXT.get(m.group(1) or "", "") or _sniff(data) or ".png"
    if not re.match(r"^https?://", url):
        raise PublishError(f"Image URL is not downloadable: {url[:120]}")

    tried = []
    for candidate in dict.fromkeys([upgrade_medium_url(url), url]):
        tried.append(candidate)
        try:
            log.info("Downloading image %s", candidate)
            r = requests.get(candidate, headers={"User-Agent": UA, "Accept": "image/avif,image/png,image/jpeg,image/*;q=0.8"}, timeout=45, stream=True)
            if r.status_code != 200:
                log.warning("  → HTTP %s", r.status_code)
                continue
            data = r.raw.read(MAX_IMAGE_BYTES + 1, decode_content=True)
            if len(data) > MAX_IMAGE_BYTES:
                raise PublishError(f"Image is larger than 40 MB: {candidate}")
            ct = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            ext = CT_EXT.get(ct) or _sniff(data) or _ext_from_url(candidate)
            if not ext:
                log.warning("  → not an image (%s)", ct)
                continue
            log.info("  → %d bytes, %s", len(data), ext)
            return data, ext
        except requests.RequestException as e:
            log.warning("  → %s", e)
    raise PublishError("Could not download an image.", "Tried:\n" + "\n".join(tried))


def image_sources(html: str) -> list[str]:
    seen: list[str] = []
    for img in BeautifulSoup(html or "", "lxml").find_all("img"):
        src = img.get("src") or ""
        if src and src not in seen:
            seen.append(src)
    return seen


def image_names(slug: str, sources: list[str], exts: list[str]) -> list[str]:
    names = []
    for i, (_, ext) in enumerate(zip(sources, exts)):
        names.append(f"{slug}-hero{ext}" if i == 0 else f"{slug}-{i:02d}{ext}")
    return names


def rewrite_images(html: str, mapping: dict[str, str], hero_src: str | None, drop_hero: bool) -> str:
    soup = BeautifulSoup(html or "", "lxml")
    root = soup.body or soup
    for img in root.find_all("img"):
        src = img.get("src") or ""
        if drop_hero and hero_src and src == hero_src:
            fig = img.find_parent("figure")
            (fig if fig is not None and len(fig.find_all("img")) == 1 else img).decompose()
            hero_src = None  # only the first occurrence
            continue
        if src in mapping:
            img["src"] = mapping[src]
    return "".join(str(c) for c in root.contents)


# --------------------------------------------------------------------------- build

@dataclass
class Build:
    fm: dict
    document: str
    article_dir: Path
    article_file: Path
    images: list[tuple[Path, bytes]] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)


def front_matter_from_payload(p: dict) -> dict:
    tags, seen = [], set()
    for t in p.get("tags") or []:
        t = convert.tag_slug(str(t))
        if t and t not in seen:
            seen.add(t)
            tags.append(t)
    return {
        "title": (p.get("title") or "").strip(),
        "category": (p.get("category") or "").strip(),
        "slug": (p.get("slug") or "").strip(),
        "date": (p.get("date") or "").strip(),
        "summary": re.sub(r"\s+", " ", p.get("summary") or "").strip(),
        "tags": tags,
        "featured": bool(p.get("featured")),
        "image_alt": re.sub(r"\s+", " ", p.get("image_alt") or "").strip(),
        "medium_url": (p.get("medium_url") or "").strip(),
        "permalink": (p.get("permalink") or "").strip(),
        "canonical_url": (p.get("canonical_url") or "").strip(),
    }


def hero_index(p: dict, count: int) -> int | None:
    if count == 0:
        return None
    try:
        idx = int(p.get("hero_index", 0))
    except (TypeError, ValueError):
        idx = 0
    if idx < 0:
        return None  # "no hero image"
    return min(idx, count - 1)


def preview(repo: Path, p: dict) -> dict:
    """Markdown as it will be written, with planned image names (extensions
    guessed from URLs until the real download)."""
    fm = front_matter_from_payload(p)
    html = convert.demote_h1(p.get("html", ""), fm["title"])
    sources = image_sources(html)
    names = image_names(fm["slug"] or "slug", sources, [guess_ext(s) for s in sources])
    mapping = {s: f"/assets/images/{n}" for s, n in zip(sources, names)}
    hi = hero_index(p, len(sources))
    if hi is not None:
        fm["image"] = mapping[sources[hi]]
    body = convert.html_to_markdown(rewrite_images(html, mapping, sources[hi] if hi is not None else None, bool(p.get("drop_hero", True))))
    doc = convert.compose_document(fm, body)
    return {
        "markdown": doc,
        "errors": convert.validate(fm, doc, convert.categories_from_howto(repo)),
        "images": [{"src": s, "name": n} for s, n in zip(sources, names)],
        "hero_index": hi,
    }


def build(repo: Path, p: dict) -> Build:
    fm = front_matter_from_payload(p)
    categories = convert.categories_from_howto(repo)
    html = convert.demote_h1(p.get("html", ""), fm["title"])
    sources = image_sources(html)

    # Validate the typed fields before spending time on downloads.
    probe = dict(fm, image="/assets/images/x.png" if sources else "")
    pre = convert.validate(probe, convert.compose_document(probe, "x\n"), categories)
    if pre:
        return Build(fm, "", Path(), Path(), errors=pre)

    downloads = [download_image(s) for s in sources]
    names = image_names(fm["slug"], sources, [ext for _, ext in downloads])
    mapping = {s: f"/assets/images/{n}" for s, n in zip(sources, names)}
    hi = hero_index(p, len(sources))
    if hi is not None:
        fm["image"] = mapping[sources[hi]]
    body = convert.html_to_markdown(rewrite_images(html, mapping, sources[hi] if hi is not None else None, bool(p.get("drop_hero", True))))
    doc = convert.compose_document(fm, body)
    article_dir = repo / "articles" / fm["category"] / fm["slug"]
    b = Build(fm, doc, article_dir, article_dir / "index.md")
    b.images = [(repo / "assets" / "images" / n, data) for n, (data, _) in zip(names, downloads)]
    b.errors = convert.validate(fm, doc, categories)
    return b


# --------------------------------------------------------------------------- checks

def conflicts(repo: Path, b: Build) -> list[str]:
    out = []
    if b.article_dir.exists():
        out.append(str(b.article_dir.relative_to(repo).as_posix()) + "/")
    for other in (repo / "articles").glob(f"*/{b.fm['slug']}"):
        if other != b.article_dir and other.is_dir():
            out.append(f"{other.relative_to(repo).as_posix()}/ (same slug, other category)")
    for path, _ in b.images:
        if path.exists():
            out.append(path.relative_to(repo).as_posix())
    return out


def normalize_check(repo: Path, b: Build | None = None) -> tuple[bool, str]:
    """Run scripts/normalize_articles.py --check against a mirror of the repo
    that already contains the new article and image names, so nothing is
    written unless the real script passes."""
    script = repo / "scripts" / "normalize_articles.py"
    if not script.exists():
        return False, f"{script} not found."
    with tempfile.TemporaryDirectory(prefix="publisher-check-") as tmp:
        root = Path(tmp)
        (root / "scripts").mkdir()
        shutil.copy2(script, root / "scripts" / script.name)
        src_articles = repo / "articles"
        if src_articles.exists():
            for path in src_articles.rglob("*"):
                rel = path.relative_to(repo)
                if path.is_dir():
                    (root / rel).mkdir(parents=True, exist_ok=True)
                elif path.suffix in (".md", ".html"):
                    (root / rel).parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(path, root / rel)
        img_dir = repo / "assets" / "images"
        (root / "assets" / "images").mkdir(parents=True)
        if img_dir.exists():
            for path in img_dir.iterdir():
                target = root / "assets" / "images" / path.name
                target.mkdir() if path.is_dir() else target.touch()
        if b is not None:
            target = root / b.article_file.relative_to(repo)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(b.document, encoding="utf-8", newline="\n")
            for path, _ in b.images:
                (root / path.relative_to(repo)).touch()
        cmd = [sys.executable, str(root / "scripts" / script.name), "--check"]
        log.info("Running %s", " ".join(cmd))
        r = subprocess.run(cmd, cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
        out = (r.stdout + r.stderr).replace(str(root), "<repo>").strip()
        log.info("normalize_articles.py --check exit %s\n%s", r.returncode, out)
        return r.returncode == 0, out


def write(repo: Path, b: Build) -> list[str]:
    b.article_dir.mkdir(parents=True, exist_ok=True)
    b.article_file.write_text(b.document, encoding="utf-8", newline="\n")
    written = [b.article_file.relative_to(repo).as_posix()]
    for path, data in b.images:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        written.append(path.relative_to(repo).as_posix())
    for w in written:
        log.info("Wrote %s", w)
    return written


# --------------------------------------------------------------------------- git

def _git(repo: Path, *args: str, timeout: int = 60) -> subprocess.CompletedProcess:
    cmd = ["git", *args]
    log.info("$ %s", " ".join(cmd))
    env = dict(os.environ, GIT_TERMINAL_PROMPT="0")
    r = subprocess.run(cmd, cwd=repo, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout, stdin=subprocess.DEVNULL, env=env)
    out = (r.stdout + r.stderr).strip()
    if out:
        log.info("%s", out)
    return r


def ssh_remote(repo: Path) -> str:
    r = _git(repo, "remote", "-v")
    remotes: dict[str, str] = {}
    for line in r.stdout.splitlines():
        parts = line.split()
        if len(parts) >= 3 and parts[2] == "(push)":
            remotes[parts[0]] = parts[1]

    def is_ssh(url: str) -> bool:
        return url.startswith("ssh://") or bool(re.match(r"^[\w.-]+@[\w.-]+:", url))

    if is_ssh(remotes.get("origin", "")):
        return "origin"
    for name, url in remotes.items():
        if is_ssh(url):
            return name
    raise PublishError("No SSH remote is configured, so nothing was pushed.", "git remote -v:\n" + r.stdout)


def publish(repo: Path, paths: list[str], title: str) -> str:
    branch = _git(repo, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
    if branch != "main":
        raise PublishError(f"Files were saved, but the repo is on branch '{branch}', not main. Nothing was committed.")
    remote = ssh_remote(repo)
    log_lines = []
    for args, timeout in (
        (("add", "--", *paths), 60),
        (("commit", "-m", f"Add article: {title}", "--", *paths), 60),
        (("push", remote, "main"), 180),
    ):
        r = _git(repo, *args, timeout=timeout)
        log_lines.append(f"$ git {' '.join(args)}\n{(r.stdout + r.stderr).strip()}")
        if r.returncode != 0:
            raise PublishError(f"git {args[0]} failed (files are saved).", "\n\n".join(log_lines), status=500)
    return "\n\n".join(log_lines)
