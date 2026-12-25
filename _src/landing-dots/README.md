# Landing page dots

`dots.js` is the source for `/assets/landing-dots.js`, the dot thing on the home page.
It imports three.js, so it gets bundled into one file. Folders starting with `_` are not published by Jekyll.

Rebuild after editing:

```sh
npm i --no-save three@0.187.0 esbuild
npx esbuild _src/landing-dots/dots.js --bundle --minify --format=esm --target=es2020 --outfile=assets/landing-dots.js
```

Each section on `index.html` has a `data-shape` attribute. That picks the formation (`grid`, `hole`, `vt`, `web`, `score`, `curtain`, `screen`, `noise`).

Stop the dots freezes the artwork and remembers the setting in the browser. A visit with Stop or reduced motion already enabled draws a still frame of the grid. The CSS pattern is the fallback when WebGL is unavailable. Rendering and pointer interaction pause when the tab is hidden or the artwork is off-screen. The fixed canvas spans the whole landing page, including the directory and footer. Dots part around the insignia and the credit line.

## The security section's graph

`vt-graph.json` is the VirusTotal graph export for the Salary Day Trojan campaign. `python3 vt-graph.py` (run in this folder) turns it into `vt-graph.js`, which `dots.js` imports. Re-export the graph from VirusTotal and re-run it when new samples turn up; the sample order is the `ORDER` list at the top of the script.
