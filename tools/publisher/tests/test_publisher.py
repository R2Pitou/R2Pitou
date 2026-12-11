"""Run: .venv/bin/python -m unittest discover -s tests   (from tools/publisher)"""

import io
import sys
import unittest
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))

import convert  # noqa: E402
import medium  # noqa: E402
import publish  # noqa: E402

KHMER = "សួស្តី​ពិភពលោក"  # contains a zero-width space, which must survive


class CleanAndConvert(unittest.TestCase):
    def md(self, html):
        return convert.html_to_markdown(medium.clean_html(html)["html"])

    def test_clutter_and_footer_removed(self):
        html = """
        <div>Member-only story</div><h1>My Title</h1><h2>Sub title here</h2>
        <div><a href="https://medium.com/@me?source=post_page---byline--x">Me</a><button>Follow</button>
        <span>4 min read</span><span>·</span><span>Jan 3, 2025</span></div>
        <div data-testid="headerClapButton"><button>clap</button></div><p>120</p>
        <p>Real first paragraph.</p>
        <h2>Written by Me</h2><p>Bio text</p><h2>Responses (3)</h2><p>Nice!</p>"""
        r = medium.clean_html(html)
        md = convert.html_to_markdown(r["html"])
        self.assertEqual(md.strip(), "Real first paragraph.")
        self.assertEqual(r["meta"]["title"], "My Title")
        self.assertEqual(r["meta"]["subtitle"], "Sub title here")
        self.assertEqual(r["meta"]["date"], "2025-01-03")

    def test_formatting(self):
        md = self.md("""<h3><strong>Head</strong></h3><p>a <strong>b</strong> <em>c</em>
            <a href="https://x.org/?source=y">link</a></p><blockquote><p>quote</p></blockquote>
            <ol><li>one</li><li>two</li></ol><ul><li>u</li></ul>""")
        self.assertIn("### Head\n", md)
        self.assertIn("a **b** *c* [link](https://x.org/?source=y)", md)
        self.assertIn("> quote", md)
        self.assertIn("1. one\n2. two", md)
        self.assertIn("- u", md)

    def test_code_block_fenced(self):
        md = self.md('<pre class="lang-python"><span>def f():<br>    return 1</span></pre><pre>print(f())</pre>')
        self.assertIn("```python\ndef f():\n    return 1\nprint(f())\n```", md)

    def test_embeds_become_links(self):
        md = self.md("""
          <figure><iframe src="https://cdn.embedly.com/widgets/media.html?src=https%3A%2F%2Fwww.youtube.com%2Fembed%2FCk-ryQT9B8w&url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DCk-ryQT9B8w"></iframe></figure>
          <figure><script src="https://gist.github.com/someone/abc123.js"></script></figure>
          <iframe src="https://www.youtube.com/embed/dQw4w9WgXcQ" title="A video"></iframe>""")
        self.assertIn("(https://www.youtube.com/watch?v=Ck-ryQT9B8w)", md)
        self.assertIn("(https://gist.github.com/someone/abc123)", md)
        self.assertIn("[A video](https://www.youtube.com/watch?v=dQw4w9WgXcQ)", md)
        self.assertNotIn("<iframe", md)

    def test_khmer_intact(self):
        md = self.md(f"<p>{KHMER} — ok</p>")
        self.assertIn(KHMER, md)

    def test_srcset_highest_resolution(self):
        html = ('<picture><source type="image/webp" srcset="https://miro.medium.com/v2/resize:fit:640/format:webp/1*a.png 640w, '
                'https://miro.medium.com/v2/resize:fit:1400/format:webp/1*a.png 1400w">'
                '<source srcset="https://miro.medium.com/v2/resize:fit:640/1*a.png 640w, https://miro.medium.com/v2/resize:fit:1400/1*a.png 1400w">'
                '<img src="https://miro.medium.com/v2/resize:fit:700/1*a.png" width="700"></picture><p>text</p>')
        out = medium.clean_html(html)["html"]
        self.assertIn('src="https://miro.medium.com/v2/resize:fit:1400/1*a.png"', out)
        self.assertEqual(medium.upgrade_medium_url("https://miro.medium.com/v2/resize:fit:1400/format:webp/1*a.png"),
                         "https://miro.medium.com/v2/resize:fit:4800/1*a.png")

    def test_avatar_dropped(self):
        out = medium.clean_html('<img src="https://miro.medium.com/v2/resize:fill:88:88/1*me.jpg"><p>Hello there.</p>')["html"]
        self.assertNotIn("<img", out)


class FrontMatter(unittest.TestCase):
    def fm(self, **kw):
        base = dict(title="Cambodia’s Digital Future: “Apps”", category="governance", slug="cambodias-digital-future-apps",
                    date="2026-06-02 09:00:00 +0700", summary="A summary.", tags=["governance"], featured=False,
                    image="/assets/images/cambodias-digital-future-apps-hero.png", image_alt="Alt",
                    permalink="/governance/cambodias-digital-future-apps/",
                    canonical_url="https://working-draft.org/governance/cambodias-digital-future-apps/", medium_url="")
        base.update(kw)
        return base

    def test_slugify(self):
        self.assertEqual(convert.slugify("Cambodia's Digital Future Needs More Than New Apps"),
                         "cambodias-digital-future-needs-more-than-new-apps")
        self.assertEqual(convert.slugify("Teachers Need Recess Too"), "teachers-need-recess-too")

    def test_valid_and_yaml(self):
        fm = self.fm()
        doc = convert.compose_document(fm, "Body\n")
        self.assertEqual(convert.validate(fm, doc, convert.FALLBACK_CATEGORIES), [])
        self.assertTrue(doc.startswith("---\nlayout: article\ntitle: \"Cambodia’s Digital Future: “Apps”\"\n"))

    def test_errors(self):
        fm = self.fm(category="education", slug="Bad Slug", date="2026-06-02", summary="", image_alt="")
        errs = convert.validate(fm, convert.compose_document(fm, "x\n"), convert.FALLBACK_CATEGORIES)
        joined = " ".join(errs)
        for word in ("category", "slug", "date", "summary", "permalink", "image_alt"):
            self.assertIn(word, joined)

    def test_h1_body_rejected(self):
        fm = self.fm()
        errs = convert.validate(fm, convert.compose_document(fm, "# Title\n"), convert.FALLBACK_CATEGORIES)
        self.assertTrue(any("H1" in e for e in errs))

    def test_demote_h1(self):
        self.assertEqual(convert.demote_h1("<h1>T</h1><p>x</p><h1>Other</h1>", "T"), "<p>x</p><h2>Other</h2>")

    def test_categories_from_howto(self):
        cats = convert.categories_from_howto(HERE.parents[1])
        self.assertIn("governance", cats)
        self.assertNotIn("education", cats)

    def test_image_names(self):
        self.assertEqual(publish.image_names("s", ["a", "b", "c"], [".png", ".jpg", ".gif"]),
                         ["s-hero.png", "s-01.jpg", "s-02.gif"])


class ExportZip(unittest.TestCase):
    POST = """<!DOCTYPE html><html><head><title>Old Post</title></head><body><article class="h-entry">
    <header><h1 class="p-name">Old Post</h1></header>
    <section data-field="subtitle" class="p-summary">A subtitle</section>
    <section data-field="body" class="e-content"><section name="a" class="section"><div class="section-divider"><hr class="section-divider"></div>
    <div class="section-content"><div class="section-inner"><h3 class="graf graf--h3 graf--title">Old Post</h3>
    <p class="graf graf--p">First para {k}.</p>
    <figure class="graf graf--figure"><img class="graf-image" src="https://cdn-images-1.medium.com/max/800/1*x.png"><figcaption>Cap</figcaption></figure>
    </div></div></section></section>
    <footer><p>By <a href="https://medium.com/@me" class="p-author h-card">Me</a> on <a href="https://medium.com/p/abc"><time class="dt-published" datetime="2021-03-04T10:20:30.123Z">March 4, 2021</time></a>.</p>
    <p><a href="https://medium.com/@me/old-post-abc" class="p-canonical">Canonical link</a></p></footer></article></body></html>"""

    def test_parse(self):
        post = medium.parse_export_post(self.POST.replace("{k}", KHMER))
        self.assertEqual(post["title"], "Old Post")
        self.assertEqual(post["medium_url"], "https://medium.com/@me/old-post-abc")
        self.assertEqual(convert.iso_to_site_date(post["published"]), "2021-03-04 17:20:30 +0700")
        self.assertEqual(post["summary"], f"First para {KHMER}.")
        md = convert.html_to_markdown(post["html"])
        self.assertNotIn("Old Post", md)
        self.assertIn("![](https://cdn-images-1.medium.com/max/800/1*x.png)", md)
        self.assertIn("*Cap*", md)
        self.assertEqual(medium.upgrade_medium_url("https://cdn-images-1.medium.com/max/800/1*x.png"),
                         "https://cdn-images-1.medium.com/max/4800/1*x.png")

    def test_server_lists_zip(self):
        import server
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("posts/2021-03-04_Old-Post-abc.html", self.POST.replace("{k}", "x"))
            z.writestr("posts/draft_Untitled-def.html", self.POST.replace("{k}", "y").replace('<time class="dt-published" datetime="2021-03-04T10:20:30.123Z">', "<time>"))
            z.writestr("profile/profile.html", "<html></html>")
        client = server.app.test_client()
        env = {"REMOTE_ADDR": "127.0.0.1"}
        r = client.post("/api/import", data={"file": (io.BytesIO(buf.getvalue()), "export.zip")},
                        base_url="http://127.0.0.1:8765", environ_base=env)
        data = r.get_json()
        self.assertTrue(data["ok"], data)
        by_file = {p["file"]: p for p in data["posts"]}
        pub = by_file["2021-03-04_Old-Post-abc.html"]
        self.assertFalse(pub["draft"])
        self.assertTrue(by_file["draft_Untitled-def.html"]["draft"])
        self.assertEqual(pub["date"], "2021-03-04 17:20:30 +0700")
        r = client.get(f"/api/import/{data['token']}/{pub['id']}", base_url="http://127.0.0.1:8765", environ_base=env)
        self.assertIn("First para x.", r.get_json()["html"])

    def test_server_rejects_foreign_host(self):
        import server
        r = server.app.test_client().get("/api/config", base_url="http://evil.example:8765", environ_base={"REMOTE_ADDR": "127.0.0.1"})
        self.assertEqual(r.status_code, 403)


if __name__ == "__main__":
    unittest.main()
