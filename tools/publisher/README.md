# Medium → Working-Draft publisher (local only)

Turns Medium articles into Jekyll articles that follow `HOW-TO-POST.md`.
It runs on your machine at `http://127.0.0.1:8765/` and is never deployed
(`tools/` is excluded in `_config.yml`).

## Start

```powershell
powershell -ExecutionPolicy Bypass -File tools\publisher\start-publisher.ps1
```

The script creates `tools/publisher/.venv` if missing, installs
`requirements.txt` with `python -m pip`, starts the server with verbose logs
and opens the browser. `-Port 9000` picks another port.

## Editor

1. Copy the article on the Medium page (title through the last paragraph is fine)
   and paste it into the Article box. Member-only banners, byline, follow/clap/share
   UI, read time, author bio, responses and "More from…" sections are removed.
   Title, subtitle (as summary), Medium tags and the Medium date are offered
   for the form.
2. Fill the form. Category is limited to the list in `HOW-TO-POST.md`. Slug,
   permalink and canonical_url follow the title and category until you edit them.
3. Pick the hero image (first image by default). The hero is removed from the
   body by default because the article layout shows `image:` at the top.
4. The dark panel shows the exact `index.md` that will be written.

**Save** downloads every image at the highest resolution Medium offers into
`assets/images/<slug>-hero.<ext>`, `<slug>-01.<ext>`, …, writes
`articles/<category>/<slug>/index.md`, after:

- front matter validation (fields, formats, YAML round-trip, no body H1),
- `scripts/normalize_articles.py --check`, run against a mirror of the repo that
  already contains the new files. On failure nothing is written and the output
  is shown,
- a confirmation if the article folder, the same slug in another category, or
  an image file already exists.

**Save and publish** also runs the check on the real repo, then
`git add` + `git commit -m "Add article: <title>" -- <files>` + `git push <ssh-remote> main`.
It only commits the new article and its images, requires the repo to be on
`main`, uses the existing SSH remote (prefers `origin`) and never changes git
config or remotes.

## Bulk import

Medium → Settings → Security and apps → **Download your information**. Choose
the zip on the Bulk import tab, tick posts, and each opens in the editor with
title, date and first paragraph (as summary) prefilled. Save each one; the next
loads automatically.

## Tests

```bash
cd tools/publisher
.venv/bin/python -m unittest discover -s tests    # Windows: .venv\Scripts\python
```
