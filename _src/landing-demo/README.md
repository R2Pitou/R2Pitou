# Landing page demo

`demo.js` is the source for `/assets/landing-demo.js`, the dot thing on the home page.
It imports three.js, so it gets bundled into one file. Folders starting with `_` are not published by Jekyll.

Rebuild after editing:

```sh
npm i --no-save three@0.187.0 esbuild
npx esbuild _src/landing-demo/demo.js --bundle --minify --format=esm --target=es2020 --outfile=assets/landing-demo.js
```

Each section on `index.html` has a `data-shape` attribute. That picks the formation (`grid`, `hole`, `vt`, `lattice`, `seats`, `rings`, `curtain`, `screen`, `noise`).

## The security section's graph

`vt-graph.json` is the VirusTotal graph export for the Salary Day Trojan campaign. `python3 vt-graph.py` (run in this folder) turns it into `vt-graph.js`, which `demo.js` imports. Re-export the graph from VirusTotal and re-run it when new samples turn up; the sample order is the `ORDER` list at the top of the script.
