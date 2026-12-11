"""Write articles and images into the repo, check them, and publish over SSH.

Rules (see the owner's AGENTS.md):
- git authenticates through the owner's SSH setup; push and pull use the SSH URL
  built from `git remote -v`, never the remote name. Remotes and git config are
  never changed.
- Pull before committing. If the pull fails (for example local changes are in
  the way, or 1Password is waiting for approval), stop and show the error.
- Stage only the files this tool wrote, by explicit path.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import yaml

log = logging.getLogger("publisher")

ARTICLE_PATH_RE = re.compile(r"^articles/[a-z0-9]+(?:-[a-z0-9]+)*/[a-z0-9]+(?:-[a-z0-9]+)*/index\.md$")
IMAGE_NAME_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:png|jpg|gif|webp|svg)$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}$")
SITE_URL = "https://working-draft.org"


class PublishError(Exception):
    def __init__(self, message: str, details: str = "", status: int = 400):
        super().__init__(message)
        self.details = details
        self.status = status


# --------------------------------------------------------------------------- front matter

def split_front_matter(text: str) -> tuple[str, str, str]:
    """Return (front_matter, separator_after, body)."""
    m = re.match(r"^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)", text)
    if not m:
        raise PublishError("The file must start with front matter between --- lines.")
    return m.group(1), m.group(2), text[m.end():]


def validate_article(path: str, text: str) -> list[str]:
    errors: list[str] = []
    if not ARTICLE_PATH_RE.match(path):
        errors.append(f"Path {path} must be articles/<category>/<slug>/index.md in lowercase kebab-case.")
        return errors
    _, category, slug, _ = path.split("/")
    fm_text, _, body = split_front_matter(text)
    try:
        fm = yaml.safe_load(fm_text)
    except yaml.YAMLError as e:
        return [f"Front matter is not valid YAML: {e}"]
    if not isinstance(fm, dict):
        return ["Front matter is not a YAML mapping."]
    for key in ("layout", "title", "date", "categories", "permalink", "canonical_url", "summary", "tags"):
        if fm.get(key) in (None, "", []):
            errors.append(f"Front matter is missing {key}.")
    if fm.get("layout") != "article":
        errors.append("layout must be article.")
    if fm.get("categories") != category:
        errors.append(f"categories must be {category} (the folder).")
    if fm.get("permalink") != f"/{category}/{slug}/":
        errors.append(f"permalink must be /{category}/{slug}/.")
    canon = str(fm.get("canonical_url") or "")
    if canon.startswith(SITE_URL) and canon != f"{SITE_URL}/{category}/{slug}/":
        errors.append(f"canonical_url must be {SITE_URL}/{category}/{slug}/ or the original article's URL.")
    if not DATE_RE.match(str(fm_text_value(fm_text, "date"))):
        errors.append("date must look like 2026-06-02 09:00:00 +0700.")
    if not isinstance(fm.get("featured", False), bool):
        errors.append("featured must be true or false.")
    if fm.get("image") and not fm.get("image_alt"):
        errors.append("image_alt is required when there is an image.")
    if re.match(r"\s*# ", body):
        errors.append("The text must not start with a # H1 heading.")
    return errors


def fm_text_value(fm_text: str, key: str) -> str:
    m = re.search(rf"^{re.escape(key)}:\s*(.+?)\s*$", fm_text, re.M)
    return m.group(1).strip().strip('"').strip("'") if m else ""


def set_front_matter(text: str, key: str, value: str) -> str:
    """Replace `key:` in the front matter, or add it (image_alt goes after image)."""
    fm, sep, body = split_front_matter(text)
    line = f"{key}: {value}"
    pattern = re.compile(rf"^{re.escape(key)}:.*$", re.M)
    if pattern.search(fm):
        fm = pattern.sub(lambda _: line, fm, count=1)
    elif key == "image_alt" and re.search(r"^image:.*$", fm, re.M):
        fm = re.sub(r"^image:.*$", lambda m: m.group(0) + "\n" + line, fm, count=1, flags=re.M)
    else:
        fm = fm + "\n" + line
    return f"---\n{fm}\n---{sep}{body}"


# --------------------------------------------------------------------------- normalize check

def normalize_check(repo: Path, new_files: dict[str, bytes]) -> tuple[bool, str]:
    """Run the repo's own scripts/normalize_articles.py --check against a mirror
    of the repo that already contains new_files, so nothing is written unless it
    passes."""
    script = repo / "scripts" / "normalize_articles.py"
    if not script.exists():
        return False, f"{script} not found."
    with tempfile.TemporaryDirectory(prefix="publisher-check-") as tmp:
        root = Path(tmp)
        (root / "scripts").mkdir()
        shutil.copy2(script, root / "scripts" / script.name)
        for path in (repo / "articles").rglob("*"):
            rel = path.relative_to(repo)
            if path.is_dir():
                (root / rel).mkdir(parents=True, exist_ok=True)
            elif path.suffix in (".md", ".html"):
                (root / rel).parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, root / rel)
        (root / "assets" / "images").mkdir(parents=True)
        for path in (repo / "assets" / "images").iterdir():
            target = root / "assets" / "images" / path.name
            target.mkdir() if path.is_dir() else target.touch()
        for rel, data in new_files.items():
            target = root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data if rel.endswith((".md", ".html")) else b"")
        cmd = [sys.executable, str(root / "scripts" / script.name), "--check"]
        log.info("Running normalize_articles.py --check on the repo plus %d new file(s)", len(new_files))
        r = subprocess.run(cmd, cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
        out = (r.stdout + r.stderr).replace(str(root), "<repo>").strip()
        log.info("normalize_articles.py --check exit %s%s", r.returncode, f"\n{out}" if out else "")
        return r.returncode == 0, out


def write_files(repo: Path, files: dict[str, bytes]) -> list[str]:
    for rel, data in files.items():
        target = repo / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        log.info("Wrote %s (%d bytes)", rel, len(data))
    return list(files)


# --------------------------------------------------------------------------- git over SSH

def _git(repo: Path, *args: str, timeout: int = 120) -> subprocess.CompletedProcess:
    log.info("$ git %s", " ".join(args))
    r = subprocess.run(["git", *args], cwd=repo, capture_output=True, text=True, encoding="utf-8",
                       errors="replace", timeout=timeout, stdin=subprocess.DEVNULL)
    out = (r.stdout + r.stderr).strip()
    if out:
        log.info("%s", out)
    return r


def ssh_url(repo: Path) -> str:
    """git@github.com:<owner>/<repo>.git, with owner and repo read from `git remote -v`."""
    r = _git(repo, "remote", "-v")
    for line in r.stdout.splitlines():
        m = re.search(r"github\.com[:/]([^/\s]+)/([^/\s]+?)(?:\.git)?\s+\(push\)", line)
        if m:
            return f"git@github.com:{m.group(1)}/{m.group(2)}.git"
    raise PublishError("Could not find a GitHub remote in `git remote -v`.", r.stdout + r.stderr)


def current_branch(repo: Path) -> str:
    return _git(repo, "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()


def pull(repo: Path) -> str:
    branch = current_branch(repo)
    if branch != "main":
        raise PublishError(f"The repo is on branch '{branch}', not main. Switch to main first. Nothing was written.")
    url = ssh_url(repo)
    r = _git(repo, "pull", url, "main", timeout=300)
    text = f"$ git pull {url} main\n{(r.stdout + r.stderr).strip()}"
    if r.returncode != 0:
        raise PublishError("git pull failed, so nothing was written. If 1Password asked for approval, approve it and try again.", text, 500)
    return text


def commit_and_push(repo: Path, paths: list[str], message: str) -> str:
    url = ssh_url(repo)
    lines = []
    for args, timeout in (
        (("add", "--", *paths), 60),
        (("commit", "-m", message, "--", *paths), 60),
        (("push", url, "HEAD:main"), 300),
    ):
        r = _git(repo, *args, timeout=timeout)
        lines.append(f"$ git {' '.join(args)}\n{(r.stdout + r.stderr).strip()}")
        if r.returncode != 0:
            raise PublishError(f"git {args[0]} failed. The files are saved in the repo folder.", "\n\n".join(lines), 500)
    return "\n\n".join(lines)


def articles(repo: Path) -> list[dict]:
    out = []
    for path in sorted((repo / "articles").rglob("index.*")):
        if path.suffix not in (".md", ".html"):
            continue
        rel = path.relative_to(repo).as_posix()
        parts = rel.split("/")
        item = {"path": rel, "slug": parts[-2], "cat": "/".join(parts[1:-2]), "image_alt": ""}
        try:
            fm, _, _ = split_front_matter(path.read_text(encoding="utf-8"))
            item["image_alt"] = fm_text_value(fm, "image_alt")
        except PublishError:
            log.info("%s has no front matter; listed without image_alt", rel)
        out.append(item)
    return out


def dumps(obj) -> str:
    return json.dumps(obj, ensure_ascii=False)
