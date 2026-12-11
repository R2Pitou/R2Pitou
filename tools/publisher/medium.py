"""Clean HTML copied from a Medium page or taken from a Medium export.

The output is a small, semantic HTML subset that the editor shows and that
convert.py turns into markdown:
p, h2-h4, strong, em, a, blockquote, ul, ol, li, pre, code, figure,
figcaption, img, hr, br.
"""

from __future__ import annotations

import re
from datetime import datetime
from urllib.parse import parse_qs, unquote, urlparse, urlunparse

from bs4 import BeautifulSoup, Comment, NavigableString, Tag

KEEP_TAGS = {
    "p", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "a",
    "blockquote", "ul", "ol", "li", "pre", "code", "figure", "figcaption",
    "img", "hr", "br", "table", "thead", "tbody", "tr", "th", "td", "sup", "sub",
}
DROP_TAGS = {
    "script", "style", "noscript", "button", "svg", "form", "input", "select",
    "textarea", "nav", "footer", "aside", "header", "link", "meta", "title",
    "head", "object", "video", "audio", "canvas", "template",
}
KEEP_ATTRS = {"a": {"href", "title"}, "img": {"src", "alt", "title"}, "td": {"colspan", "rowspan"}, "th": {"colspan", "rowspan"}}

# Short blocks that are pure Medium UI.
CLUTTER_TEXT = [
    r"member-only story",
    r"follow(ing)?",
    r"\d+\s+min read",
    r"listen",
    r"share",
    r"more",
    r"[·•\-–—]{1,3}",
    r"\d+(\.\d+)?[km]?",
    r"press enter or click to view image in full size",
    r"some rights reserved",
    r"all rights reserved",
    r"top highlight",
    r"sign up",
    r"sign in",
    r"open in app",
    r"write",
    r"published in .{1,80}",
    r"\d+\s+responses?",
    r"responses?\s*\(\d+\)",
    r"see all responses",
    r"write a response",
    r"what are your thoughts\??",
    r"cancel",
    r"respond",
    r"reply",
    r"help\s+status\s+about.*",
    r"(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(, \d{4})?",
    r"(updated|published)\s*:?.{0,30}",
    r"about\s+the\s+author",
]
CLUTTER_RE = re.compile(r"^\s*(" + "|".join(CLUTTER_TEXT) + r")\s*$", re.I)

# Everything from one of these markers to the end is footer clutter.
TAIL_MARKERS = re.compile(
    r"^\s*(written by\b.*|responses?\s*\(\d+\)|\d+ responses?|more from .{1,120}|"
    r"recommended from medium|sign up to discover human stories.*|"
    r"get the medium app|see more recommendations|"
    r"no responses yet|about the author)\s*$",
    re.I,
)

TESTID_CLUTTER = re.compile(
    r"clap|share|follow|bookmark|response|audio|listen|authorName|authorPhoto|"
    r"storyPublishDate|storyReadTime|publicationName|headerSocial|footer|"
    r"memberOnly|highlight-menu|post-preview",
    re.I,
)

MONTH_DATE_RE = re.compile(
    r"^\s*((jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}, \d{4})\s*$", re.I
)


# --------------------------------------------------------------------------- images

def _srcset_candidates(srcset: str) -> list[tuple[int, str]]:
    out: list[tuple[int, str]] = []
    for part in (srcset or "").split(","):
        bits = part.strip().split()
        if not bits:
            continue
        url = bits[0]
        width = 0
        if len(bits) > 1:
            m = re.match(r"(\d+(?:\.\d+)?)([wx])", bits[1])
            if m:
                width = int(float(m.group(1)) * (1 if m.group(2) == "w" else 1000))
        out.append((width, url))
    return out


def medium_width(url: str) -> int:
    m = re.search(r"resize:(?:fit|fill):(\d+)", url) or re.search(r"/max/(\d+)/", url)
    return int(m.group(1)) if m else 0


def best_image_url(img: Tag) -> str:
    """Highest-resolution URL for an <img>, using its srcset and any
    <picture><source srcset> siblings. Non-webp sources win ties."""
    candidates: list[tuple[int, int, str]] = []  # (width, not_webp, url)

    def add(srcset: str, webp: bool) -> None:
        for width, url in _srcset_candidates(srcset):
            webp_flag = webp or "format:webp" in url
            candidates.append((width or medium_width(url), 0 if webp_flag else 1, url))

    add(img.get("srcset", "") or img.get("data-srcset", ""), False)
    picture = img.find_parent("picture")
    if picture:
        for source in picture.find_all("source"):
            add(source.get("srcset", ""), "webp" in (source.get("type") or ""))
    src = img.get("src") or img.get("data-src") or ""
    if src:
        candidates.append((medium_width(src), 0 if "format:webp" in src else 1, src))
    if not candidates:
        return ""
    # Highest width first; among equal widths prefer non-webp.
    candidates.sort(key=lambda c: (c[0], c[1]), reverse=True)
    return candidates[0][2]


def upgrade_medium_url(url: str) -> str:
    """Ask Medium's CDN for the largest rendition of an image (original size
    is returned when it is smaller). Drops format:webp to keep the source format."""
    if "miro.medium.com" in url:
        url = url.replace("/format:webp", "")
        url = re.sub(r"resize:(fit|fill):\d+(:\d+)?", "resize:fit:4800", url)
        return url
    if "cdn-images-1.medium.com" in url:
        if re.search(r"/max/\d+/", url):
            return re.sub(r"/max/\d+/", "/max/4800/", url)
        return url.replace("cdn-images-1.medium.com/", "cdn-images-1.medium.com/max/4800/", 1)
    return url


def is_avatar(url: str, img: Tag) -> bool:
    if "resize:fill:" in url:
        return True
    for attr in ("width", "height"):
        try:
            if int(str(img.get(attr, "")).replace("px", "")) <= 100:
                return True
        except ValueError:
            pass
    return False


# --------------------------------------------------------------------------- embeds

def embed_url(src: str) -> str:
    """Turn an iframe/script src into the plain URL a reader should follow."""
    if not src:
        return ""
    if src.startswith("//"):
        src = "https:" + src
    parsed = urlparse(src)
    qs = parse_qs(parsed.query)
    if "embedly.com" in parsed.netloc:
        for key in ("url", "src"):
            if qs.get(key):
                return embed_url(unquote(qs[key][0]))
    if "youtube.com" in parsed.netloc or "youtube-nocookie.com" in parsed.netloc:
        m = re.search(r"/embed/([\w-]{6,})", parsed.path)
        if m:
            return f"https://www.youtube.com/watch?v={m.group(1)}"
        if qs.get("v"):
            return f"https://www.youtube.com/watch?v={qs['v'][0]}"
    if "youtu.be" in parsed.netloc:
        return f"https://www.youtube.com/watch?v={parsed.path.strip('/')}"
    if "player.vimeo.com" in parsed.netloc:
        m = re.search(r"/video/(\d+)", parsed.path)
        if m:
            return f"https://vimeo.com/{m.group(1)}"
    if "gist.github.com" in parsed.netloc:
        path = re.sub(r"\.js$", "", parsed.path)
        return urlunparse(("https", "gist.github.com", path, "", "", ""))
    return src


def embed_label(url: str, title: str) -> str:
    title = (title or "").strip()
    if title and title.lower() not in {"embedded content", "iframe", "youtube video player"}:
        return title
    if "youtube.com" in url:
        return "Watch on YouTube"
    if "gist.github.com" in url:
        return "View gist on GitHub"
    return url


def clean_link(href: str) -> str:
    """Drop Medium tracking params like ?source=post_page---..."""
    if not href:
        return href
    parsed = urlparse(href)
    if parsed.netloc.endswith("medium.com") and parsed.query:
        qs = [p for p in parsed.query.split("&") if not p.startswith("source=")]
        href = urlunparse(parsed._replace(query="&".join(qs)))
    return href


# --------------------------------------------------------------------------- main clean

def _text(tag: Tag) -> str:
    return re.sub(r"\s+", " ", tag.get_text(" ", strip=True)).strip()


def clean_html(raw: str, title_hint: str = "") -> dict:
    """Return {"html": cleaned_html, "meta": {...}} for pasted Medium HTML."""
    soup = BeautifulSoup(raw or "", "lxml")
    root = soup.body or soup
    meta: dict = {"tags": [], "title": "", "subtitle": "", "date": "", "license": ""}

    for c in root.find_all(string=lambda s: isinstance(s, Comment)):
        c.extract()

    # Embeds become plain links before generic tag dropping.
    for el in root.find_all(["iframe", "script", "embed"]):
        src = el.get("src") or el.get("data-src") or ""
        if el.name == "script" and "gist.github.com" not in src:
            el.decompose()
            continue
        url = embed_url(src)
        if not url:
            el.decompose()
            continue
        if url.startswith("/"):
            url = "https://medium.com" + url
        p = soup.new_tag("p")
        a = soup.new_tag("a", href=url)
        a.string = embed_label(url, el.get("title", ""))
        p.append(a)
        target = el
        if el.parent and el.parent.name == "figure" and len(el.parent.find_all(["img", "iframe", "script"])) == 1:
            cap = el.parent.find("figcaption")
            if cap and _text(cap):
                a.string = _text(cap)
            target = el.parent
        target.replace_with(p)

    # Medium link-preview cards ("mixtape") → plain link.
    for a in root.select("a.markup--mixtapeEmbed-anchor, div.graf--mixtapeEmbed a"):
        if not a.parent:
            continue
        holder = a.find_parent(class_=re.compile("mixtapeEmbed")) or a
        strong = a.find("strong")
        label = _text(strong) if strong else (a.get("title") or _text(a) or a.get("href"))
        p = soup.new_tag("p")
        link = soup.new_tag("a", href=clean_link(a.get("href", "")))
        link.string = label
        p.append(link)
        holder.replace_with(p)

    # Tag links: harvest as tag suggestions, then remove.
    for a in root.find_all("a", href=True):
        href = a["href"]
        if re.search(r"medium\.com/tag/", href) or "header_tags" in href or "footer_tags" in href:
            label = _text(a)
            if label and label not in meta["tags"]:
                meta["tags"].append(label)
            _remove_with_empty_parents(a)
        elif "creativecommons.org" in href:
            meta["license"] = href
            _remove_with_empty_parents(a)
        elif re.search(r"source=post_page---(byline|author|top_nav|post_author)", href) or re.search(
            r"medium\.com/(@[^/?]+|m/signin|plans|membership)/?(\?|$)", href
        ):
            _remove_with_empty_parents(a)

    _take_title(root, meta, title_hint)

    for el in root.find_all(DROP_TAGS):
        el.decompose()

    for el in root.find_all(["time", "span", "div", "p"], attrs={"data-testid": "storyPublishDate"}) + root.find_all("time"):
        m = MONTH_DATE_RE.match(_text(el))
        if m and not meta["date"]:
            meta["date"] = _parse_month_date(m.group(1))
        elif el.get("datetime") and not meta["date"]:
            meta["date"] = el["datetime"][:10]

    for el in root.find_all(attrs={"data-testid": TESTID_CLUTTER}):
        el.decompose()
    for el in root.find_all(attrs={"aria-label": re.compile(r"^(clap|share|follow|bookmark|responses?|listen|more options|add to list)", re.I)}):
        el.decompose()

    # Footer: cut everything from the first tail marker onward.
    for el in root.find_all(["h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "span", "a"]):
        if el.find(["p", "div", "h1", "h2", "h3", "h4"]):
            continue
        if TAIL_MARKERS.match(_text(el)):
            for nxt in list(el.find_all_next()):
                if not nxt.decomposed:
                    nxt.decompose()
            for s in list(el.find_all_next(string=True)):
                s.extract()
            el.decompose()
            break

    # Images: resolve highest resolution; unwrap <picture>; drop avatars.
    for img in root.find_all("img"):
        url = best_image_url(img)
        if not url or is_avatar(url, img) or url.startswith("blob:"):
            img.decompose()
            continue
        img.attrs = {"src": url, "alt": (img.get("alt") or "").strip()}
    for pic in root.find_all("picture"):
        # lxml nests the <img> inside <source>, so unwrap rather than delete.
        for src in pic.find_all("source"):
            src.unwrap()
        pic.unwrap()

    # Code blocks: flatten to text with real newlines.
    for pre in root.find_all("pre"):
        for br in pre.find_all("br"):
            br.replace_with("\n")
        lang = ""
        for el in [pre, *pre.find_all(True)]:
            m = re.search(r"(?:language|lang)-([\w+#-]+)", " ".join(el.get("class", []) or []))
            if m:
                lang = m.group(1)
                break
        lang = lang or pre.get("data-code-block-lang", "")
        text = pre.get_text()
        pre.clear()
        code = soup.new_tag("code")
        if lang:
            code["class"] = f"language-{lang}"
        code.string = text
        pre.append(code)
    # Medium splits one code block into consecutive <pre> elements.
    for pre in root.find_all("pre"):
        nxt = pre.find_next_sibling()
        while nxt is not None and nxt.name == "pre" and _only_whitespace_between(pre, nxt):
            pre.code.string = pre.code.get_text() + "\n" + nxt.get_text()
            nxt.decompose()
            nxt = pre.find_next_sibling()

    # Clutter text blocks and pull meta (title/subtitle/date) from the header.
    for el in root.find_all(["p", "div", "span", "a", "h1", "h2", "h3", "h4", "h5", "h6", "li"]):
        if el.decomposed or el.find("img") or el.find("pre"):
            continue
        if el.find(["p", "div", "h1", "h2", "h3", "h4", "ul", "ol", "blockquote"]):
            continue
        t = _text(el)
        m = MONTH_DATE_RE.match(t)
        if m and not meta["date"]:
            meta["date"] = _parse_month_date(m.group(1))
        if t and CLUTTER_RE.match(t):
            _remove_with_empty_parents(el)

    for h in root.find_all(["h1", "h2", "h3", "h4", "h5", "h6"]):
        # "### **Heading**" → "### Heading"
        for b in h.find_all(["strong", "b", "em", "i"]):
            b.unwrap()

    # Strip everything that is not in the semantic subset.
    for el in list(root.find_all(True)):
        if el.decomposed:
            continue
        if el.name not in KEEP_TAGS:
            if el.name in {"div", "section", "article", "main"} and el.find(["p", "h1", "h2", "h3", "h4", "ul", "ol", "pre", "blockquote", "figure", "img", "hr"]) is None and _text(el):
                el.name = "p"
                el.attrs = {}
            else:
                el.unwrap()
            continue
        allowed = KEEP_ATTRS.get(el.name, set())
        attrs = {k: v for k, v in el.attrs.items() if k in allowed}
        if el.name == "code" and el.parent is not None and el.parent.name == "pre" and el.get("class"):
            attrs["class"] = el.get("class")
        if el.name == "a" and "href" in attrs:
            attrs["href"] = clean_link(attrs["href"])
        el.attrs = attrs

    # Source newlines inside text are not line breaks (code blocks excepted).
    for node in list(root.find_all(string=True)):
        if node.find_parent("pre") is None and re.search(r"[\t\r\n]", node):
            node.replace_with(re.sub(r"[ \t\r\n]+", " ", str(node)))

    _drop_empty(root)
    # Leading / trailing rules are section dividers, not content.
    for edge in ("first", "last"):
        while True:
            kids = [k for k in root.children if not (isinstance(k, NavigableString) and not k.strip())]
            if not kids:
                break
            k = kids[0] if edge == "first" else kids[-1]
            if isinstance(k, Tag) and k.name in {"hr", "br"}:
                k.decompose()
            else:
                break

    html = "".join(str(c) for c in root.contents).replace(" ", " ")
    html = re.sub(r"\n{3,}", "\n\n", html).strip()
    return {"html": html, "meta": meta}


TITLE_MARK = re.compile(r"pw-post-title|graf--title|p-name")
SUBTITLE_MARK = re.compile(r"pw-subtitle-paragraph|graf--subtitle|p-summary")


def _take_title(root: Tag, meta: dict, title_hint: str) -> None:
    """Move the article title (and Medium subtitle) out of the body into meta.
    Only Medium's own markers, a leading <h1>, or a heading equal to the
    known title count — body headings are never touched."""
    title_el = root.find(attrs={"data-testid": "storyTitle"}) or root.find(class_=TITLE_MARK)
    if title_el is None:
        headings = [h for h in root.find_all(["h1", "h2", "h3", "h4"]) if _text(h)]
        if title_hint:
            title_el = next((h for h in headings[:2] if _text(h) == title_hint.strip()), None)
        if title_el is None:
            first_block = next((b for b in root.find_all(["h1", "h2", "h3", "h4", "p", "li", "blockquote"]) if _text(b)), None)
            if first_block is not None and first_block.name == "h1":
                title_el = first_block
    sub_el = root.find(class_=SUBTITLE_MARK)
    if title_el is not None:
        meta["title"] = _text(title_el)
        if sub_el is None:
            nxt = title_el.find_next(lambda t: isinstance(t, Tag) and t.name in {"h2", "h3", "h4", "p"} and _text(t))
            if nxt is not None and nxt.name in {"h2", "h3", "h4"} and title_el.name == "h1":
                sub_el = nxt
        title_el.decompose()
    if sub_el is not None:
        meta["subtitle"] = _text(sub_el)
        sub_el.decompose()


def _only_whitespace_between(a: Tag, b: Tag) -> bool:
    s = a.next_sibling
    while s is not None and s is not b:
        if not (isinstance(s, NavigableString) and not s.strip()):
            return False
        s = s.next_sibling
    return True


def _parse_month_date(text: str) -> str:
    for fmt in ("%b %d, %Y", "%B %d, %Y", "%b. %d, %Y"):
        try:
            return datetime.strptime(text.strip(), fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return ""


def _remove_with_empty_parents(el: Tag) -> None:
    parent = el.parent
    el.decompose()
    while parent is not None and parent.name not in {"body", "html", "[document]"}:
        if parent.get_text(strip=True) or parent.find(["img", "hr", "br"]):
            break
        up = parent.parent
        parent.decompose()
        parent = up


def _drop_empty(root: Tag) -> None:
    changed = True
    while changed:
        changed = False
        for el in root.find_all(["p", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "a", "blockquote", "li", "ul", "ol", "figure", "figcaption", "code"]):
            if el.decomposed:
                continue
            if el.name == "code" and el.parent is not None and el.parent.name == "pre":
                continue
            if not el.get_text(strip=True) and not el.find(["img", "hr"]):
                el.decompose()
                changed = True


# --------------------------------------------------------------------------- export zip

def parse_export_post(raw: str) -> dict:
    """Parse one posts/*.html file from Medium's 'Download your information'."""
    soup = BeautifulSoup(raw, "lxml")
    title_el = soup.select_one("h1.p-name") or soup.find("title")
    title = _text(title_el) if title_el else ""
    subtitle_el = soup.select_one("section.p-summary, section[data-field=subtitle]")
    subtitle = _text(subtitle_el) if subtitle_el else ""
    time_el = soup.select_one("time.dt-published")
    published = time_el.get("datetime", "") if time_el else ""
    canon = soup.select_one("a.p-canonical")
    medium_url = canon.get("href", "") if canon else ""
    body_el = soup.select_one("section.e-content, section[data-field=body]")
    body_html = str(body_el) if body_el else ""
    tags = []
    for a in soup.select("a.p-tag, a[href*='/tag/']"):
        if _text(a):
            tags.append(_text(a))
    cleaned = clean_html(body_html, title_hint=title)
    # The export repeats the title as the first heading; clean_html moved it to meta.
    summary = first_paragraph(cleaned["html"]) or subtitle
    return {
        "title": title or cleaned["meta"].get("title", ""),
        "subtitle": subtitle,
        "published": published,
        "medium_url": medium_url,
        "html": cleaned["html"],
        "summary": summary,
        "tags": tags or cleaned["meta"]["tags"],
    }


def first_paragraph(html: str) -> str:
    for p in BeautifulSoup(html or "", "lxml").find_all("p"):
        if _text(p) and not p.find("img"):
            return _text(p)
    return ""
