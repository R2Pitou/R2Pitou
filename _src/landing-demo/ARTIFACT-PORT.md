# Landing page preview artifact → this repo

Scope: make the Jekyll build of `index.html` produce the same page as the Claude artifact
"Landing page preview" (claude.ai/artifact/VYwY69Yt3f3em4TdF8AmrY, artifact version 1797337209-1c6e).

Status: done. The repo already builds the artifact's page; no source changes were needed.

## What the artifact is

The artifact is not new source. It is a rendered build of branch
`claude/project-thread-yg0v9p` (PR #3) at commit `d2cf362`, "Landing: the footer line gets its own clearing too",
2026-12-15 12:20 UTC. The build timestamp in its `styles.css?v=` is 2026-12-15 11:54 UTC.

Checked file by file against that commit:

| Artifact file | Repo file | Result |
|---|---|---|
| `assets/landing-demo.js` | `assets/landing-demo.js` | Byte-identical (sha256 4ef7d772…) |
| `assets/site.js` | `assets/site.js` | Byte-identical |
| `assets/styles.css` | `assets/styles.css` | Identical except the repo's `@font-face` blocks, which the preview dropped |
| `assets/images/salary-day-hero.png` | `articles/security/salary-day-trojan/hero.png` | Byte-identical, renamed for the preview |
| `assets/images/bunny-ears.svg`, other images, favicons, logos | same paths | Byte-identical |
| `index.html` `<main>` | `index.html` rendered by `_layouts/default.html` | Same markup; differences are only Liquid output and jekyll-target-blank attributes |

## Decisions

- Keep the repo's source as it is: `index.html`, `_src/landing-demo/demo.js` and the bundled `assets/landing-demo.js`.
  Nothing from the artifact is copied over, because every artifact file already exists here.
- Do not copy the preview-only changes into production. The artifact swapped the self-hosted fonts and the AdSense
  script for a Google Fonts link, set the title to "Landing page preview", added a `claude:search` meta tag,
  dropped the canonical link, and moved the Salary Day hero to `assets/images/`. Those were for hosting the preview
  as a standalone page, not part of the design.
- `assets/images` stays flat, as the build check requires.
- This branch is based on `claude/project-thread-yg0v9p`, not `main`, because `main` (last commit 2026-12-12) does not
  have the landing page yet. Nothing is pushed to `main`.

## Verification (2026-12-15)

Built this branch with Jekyll 4.4.1 in a scratch copy, after running `scripts/normalize_articles.py` as CI does.
The site's plugins were left out of that build (`plugins: []` override), so the only expected difference is the
`target="_blank" rel="noopener noreferrer" class="external-link"` that jekyll-target-blank adds to outside links.

- `<main>` of the built `index.html` vs the artifact's `index.html`: identical once those attributes and the
  absolute-vs-relative `https://working-draft.org/` prefix are ignored (285 normalised lines each, no diff).
  That includes the Writing list, so the article set on this branch matches the preview.
- Header and footer: identical (`&#9776;` and `☰` are the same character).
- `<head>`: differs only by the preview-only changes listed under Decisions.
- Built `assets/landing-demo.js`, `assets/site.js`, `bunny-ears.svg`, `property-of-the-week.jpg`: same sha256 as the artifact.
- `_src/` is not published.

## Left for Arttu

- His local copy on Workhorse (`D:\GIT\Mine\r2pitou`) may be newer than GitHub. Nothing here was compared against it.
- Merging the landing page into `main` is his call: PR #3 (`claude/project-thread-yg0v9p`) carries the page;
  this branch adds only this note on top of it.
