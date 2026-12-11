"""HTML → markdown, slug, front matter and validation, per HOW-TO-POST.md."""

from __future__ import annotations

import json
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml
from bs4 import BeautifulSoup
from markdownify import MarkdownConverter

SITE_URL = "https://working-draft.org"
TZ = timezone(timedelta(hours=7))
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{4}$")
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
FALLBACK_CATEGORIES = [
    "architecture", "systems", "security", "governance", "writing",
    "identity", "notes", "portfolio", "technology",
]


# --------------------------------------------------------------------------- categories / slug

def categories_from_howto(repo: Path) -> list[str]:
    """The suggested-categories bullet list under `categories` in HOW-TO-POST.md."""
    path = repo / "HOW-TO-POST.md"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return FALLBACK_CATEGORIES
    m = re.search(r"\*\*`categories`\*\*.*?\n((?:[ \t]+- `[a-z0-9-]+`[^\n]*\n)+)", text, re.S)
    if not m:
        return FALLBACK_CATEGORIES
    return re.findall(r"- `([a-z0-9-]+)`", m.group(1))


def slugify(title: str) -> str:
    """'Cambodia's Digital Future' → 'cambodias-digital-future'.
    Apostrophes vanish, accents fold to ASCII, anything else becomes '-'."""
    t = unicodedata.normalize("NFKD", title or "")
    t = t.encode("ascii", "ignore").decode("ascii")
    t = re.sub(r"['’‘`]", "", t)
    t = re.sub(r"[^a-zA-Z0-9]+", "-", t).strip("-").lower()
    return t


def permalink_for(category: str, slug: str) -> str:
    return f"/{category}/{slug}/"


def canonical_for(category: str, slug: str) -> str:
    return f"{SITE_URL}{permalink_for(category, slug)}"


def now_date() -> str:
    return datetime.now(TZ).strftime("%Y-%m-%d %H:%M:%S +0700")


def iso_to_site_date(iso: str) -> str:
    """'2021-03-04T10:20:30.123Z' → '2021-03-04 17:20:30 +0700'."""
    if not iso:
        return ""
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return ""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(TZ).strftime("%Y-%m-%d %H:%M:%S +0700")


def tag_slug(tag: str) -> str:
    t = unicodedata.normalize("NFC", tag or "").strip().lower()
    t = re.sub(r"['’]", "", t)
    t = re.sub(r"[\s_]+", "-", t)
    t = re.sub(r"-{2,}", "-", t).strip("-")
    return t


# --------------------------------------------------------------------------- markdown

class _Converter(MarkdownConverter):
    def convert_img(self, el, text, parent_tags=None, **kw):
        alt = (el.get("alt") or "").replace("[", "(").replace("]", ")").strip()
        src = el.get("src") or ""
        return f"![{alt}]({src})"

    def convert_figure(self, el, text, parent_tags=None, **kw):
        return f"\n\n{text.strip()}\n\n"

    def convert_figcaption(self, el, text, parent_tags=None, **kw):
        t = text.strip()
        return f"\n\n*{t}*\n\n" if t else ""

    def convert_pre(self, el, text, parent_tags=None, **kw):
        code = el.find("code")
        lang = ""
        if code is not None:
            m = re.search(r"language-([\w+#-]+)", " ".join(code.get("class", []) or []))
            lang = m.group(1) if m else ""
        body = el.get_text().strip("\n")
        fence = "```"
        while fence in body:
            fence += "`"
        return f"\n\n{fence}{lang}\n{body}\n{fence}\n\n"


def html_to_markdown(html: str) -> str:
    md = _Converter(
        heading_style="ATX",
        bullets="-",
        strong_em_symbol="*",
        escape_underscores=False,
        escape_misc=False,
        escape_asterisks=False,
    ).convert(html or "")
    md = md.replace(" ", " ")
    md = "\n".join(line.rstrip() for line in md.splitlines())
    md = re.sub(r"\n{3,}", "\n\n", md).strip() + "\n"
    return md


def demote_h1(html: str, title: str) -> str:
    """No duplicate H1: drop a leading heading equal to the title, then turn any
    remaining <h1> into <h2>."""
    soup = BeautifulSoup(html or "", "lxml")
    root = soup.body or soup
    first = next((el for el in root.find_all(True, recursive=False)), None)
    if first is not None and first.name in {"h1", "h2"} and first.get_text(strip=True) == (title or "").strip():
        first.decompose()
    for h in root.find_all("h1"):
        h.name = "h2"
    return "".join(str(c) for c in root.contents)


# --------------------------------------------------------------------------- front matter

def _q(value: str) -> str:
    """Double-quoted YAML scalar (JSON strings are valid YAML). Keeps UTF-8."""
    return json.dumps(value or "", ensure_ascii=False)


def _plain_or_q(value: str) -> str:
    if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._/-]*", value or "") and value.lower() not in {"yes", "no", "true", "false", "null", "on", "off"}:
        return value
    return _q(value)


def build_front_matter(fm: dict) -> str:
    lines = [
        "---",
        "layout: article",
        f"title: {_q(fm['title'])}",
        f"date: {fm['date']}",
        f"categories: {fm['category']}",
        f"permalink: {fm['permalink']}",
        f"canonical_url: {fm['canonical_url']}",
        f"featured: {'true' if fm.get('featured') else 'false'}",
        f"summary: {_q(fm['summary'])}",
    ]
    tags = fm.get("tags") or []
    if tags:
        lines.append("tags:")
        lines += [f"  - {_plain_or_q(t)}" for t in tags]
    else:
        lines.append("tags: []")
    if fm.get("image"):
        lines.append(f"image: {fm['image']}")
        lines.append(f"image_alt: {_q(fm.get('image_alt', ''))}")
    if fm.get("medium_url"):
        lines.append(f"medium_url: {fm['medium_url']}")
    lines.append("---")
    return "\n".join(lines) + "\n"


def compose_document(fm: dict, body_md: str) -> str:
    return build_front_matter(fm) + "\n" + body_md.lstrip("\n")


def validate(fm: dict, document: str, categories: list[str]) -> list[str]:
    """Errors in the front matter, both as typed and as parsed YAML."""
    errors: list[str] = []
    title = (fm.get("title") or "").strip()
    category = fm.get("category") or ""
    slug = fm.get("slug") or ""

    if not title:
        errors.append("title is required.")
    if category not in categories:
        errors.append(f"category must be one of: {', '.join(categories)}.")
    if not SLUG_RE.match(slug):
        errors.append("slug must be lowercase letters, numbers and single hyphens (e.g. my-article-title).")
    if not DATE_RE.match(fm.get("date") or ""):
        errors.append("date must look like 2026-06-02 09:00:00 +0700.")
    else:
        try:
            datetime.strptime(fm["date"], "%Y-%m-%d %H:%M:%S %z")
        except ValueError:
            errors.append("date is not a real calendar date/time.")
    if not (fm.get("summary") or "").strip():
        errors.append("summary is required.")
    expected_permalink = permalink_for(category, slug)
    if fm.get("permalink") != expected_permalink:
        errors.append(f"permalink must be {expected_permalink} (lowercase, /<category>/<slug>/, trailing slash).")
    canon = fm.get("canonical_url") or ""
    if not canon:
        errors.append("canonical_url is required.")
    elif canon.startswith(SITE_URL) and canon != canonical_for(category, slug):
        errors.append(f"canonical_url must be {canonical_for(category, slug)} (or the original external URL).")
    elif not re.match(r"^https?://\S+$", canon):
        errors.append("canonical_url must be a full http(s) URL.")
    elif canon != canon.strip() or (canon.startswith(SITE_URL) and canon != canon.lower()):
        errors.append("canonical_url must be lowercase.")
    for t in fm.get("tags") or []:
        if not t.strip():
            errors.append("tags cannot be empty.")
    if not fm.get("tags"):
        errors.append("add at least one tag.")
    if fm.get("image"):
        if not re.match(r"^/assets/images/[a-z0-9-]+\.[a-z0-9]+$", fm["image"]):
            errors.append("image must be /assets/images/<lowercase-kebab-name>.<ext>.")
        if not (fm.get("image_alt") or "").strip():
            errors.append("image_alt is required when there is an image.")
    if fm.get("medium_url") and not re.match(r"^https?://\S+$", fm["medium_url"]):
        errors.append("medium_url must be a full http(s) URL.")

    # YAML round-trip of what will actually be written.
    if not document.startswith("---\n"):
        errors.append("front matter must start on line 1 with ---.")
    else:
        end = document.find("\n---\n", 4)
        if end < 0:
            errors.append("front matter must end with ---.")
        else:
            try:
                data = yaml.safe_load(document[4:end])
            except yaml.YAMLError as e:
                errors.append(f"front matter is not valid YAML: {e}")
            else:
                if not isinstance(data, dict):
                    errors.append("front matter is not a YAML mapping.")
                else:
                    required = ["layout", "title", "date", "categories", "permalink", "canonical_url", "featured", "summary", "tags"]
                    for key in required:
                        if key not in data or data[key] in (None, ""):
                            errors.append(f"front matter is missing {key}.")
                    if data.get("layout") != "article":
                        errors.append("layout must be article.")
                    if data.get("title") != title:
                        errors.append("title did not survive YAML round-trip.")
                    if not isinstance(data.get("featured"), bool):
                        errors.append("featured must be true or false.")
                    if not isinstance(data.get("tags"), list):
                        errors.append("tags must be a list.")
    body = document[document.find("\n---\n", 4) + 5:] if "\n---\n" in document[4:] else ""
    if re.match(r"\s*# ", body):
        errors.append("body must not start with a # H1 heading (the layout renders the title).")
    return errors
