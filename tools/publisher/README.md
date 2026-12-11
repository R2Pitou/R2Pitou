# Local article editor

Serves the site's own editor page (`editor/index.html`) on `http://127.0.0.1:8765/`
and adds what a web page can't do on its own: save into this repo, run
`scripts/normalize_articles.py --check`, and commit and push over your SSH setup.
No GitHub token. `tools/` is excluded from the Jekyll build.

## Start (PowerShell on Workhorse)

```powershell
powershell -ExecutionPolicy Bypass -File tools\publisher\start-publisher.ps1
```

Creates `tools\publisher\.venv` if missing, installs `requirements.txt` with
`python -m pip`, starts the server with verbose logs and opens the browser.

## Article tab

Paste from Medium (clutter is removed) or write. Fill the front matter form;
Lint shows what must be fixed. Images: Browse to attach your own; images in a
Medium paste are fetched by the local server on save.

- **Save to repo** writes `articles/<category>/<slug>/index.md` and the images
  into `assets/images/` (named `<slug>-hero.<ext>`, `<slug>-01.<ext>`, …).
- **Save and publish** also, in this order:
  1. `git pull git@github.com:<owner>/<repo>.git main` (read from `git remote -v`). Stops with the error if it fails.
  2. Checks and writes the files.
  3. `git add` and `git commit -m "Add article: <title>"` for exactly those files.
  4. `git push git@github.com:<owner>/<repo>.git HEAD:main`.

Nothing is written unless `normalize_articles.py --check` passes on the repo with
the new files in place. Existing files are only replaced after you confirm.
The repo must be on `main` to publish. Remotes and git config are never changed.

## Hero image tab

Browse an image, pick the article (any article in the repo, or the one in the
editor), crop to 16:9 / 1:1 / 4:3 / 3:2 / original, choose WebP, JPG or PNG.
Saved as `assets/images/<slug>-hero.<ext>`, and that article's `image:` (and
`image_alt:`) front matter is updated. Save, or Save and publish as above.

## The public page

`https://working-draft.org/editor/` is the same page without the local server:
Copy, Download, or Create on GitHub. Publishing from there needs a GitHub token,
which the 1Password browser extension can fill in. Browsers can't use SSH.
