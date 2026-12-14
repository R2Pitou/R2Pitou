# Landing page demo

`demo.js` is the source for `/assets/landing-demo.js`, the cube thing on the home page.
It imports three.js, so it gets bundled into one file. Folders starting with `_` are not published by Jekyll.

Rebuild after editing:

```sh
npm i --no-save three@0.187.0 esbuild
npx esbuild _src/landing-demo/demo.js --bundle --minify --format=esm --target=es2020 --outfile=assets/landing-demo.js
```

Each section on `index.html` has a `data-shape` attribute. That picks the formation (`grid`, `nine`, `sphere`, `lattice`, `seats`, `rings`, `curtain`, `screen`, `noise`).
