// Landing page dots: a few thousand dots that rearrange themselves as you scroll.
// Source for /assets/landing-dots.js. Rebuild after editing (see _src/landing-dots/README.md).
import { VT_NODES, VT_LINKS } from "./vt-graph.js";
import {
  WebGLRenderer, Scene, PerspectiveCamera, Points, BufferGeometry, BufferAttribute, ShaderMaterial,
  Color, Vector3, Vector4, Vector2, Raycaster, DynamicDrawUsage, SRGBColorSpace, LineSegments,
} from "three";

const stage = document.querySelector(".landing-stage");
const canvas = stage.querySelector(".landing-canvas");
const hud = stage.querySelector(".landing-hud");
const controls = document.querySelector(".landing-controls");
const toggle = controls.querySelector(".landing-toggle");
const status = controls.querySelector("#dots-status");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const light = matchMedia("(prefers-color-scheme: light)");
const signoff = document.querySelector(".page-signoff");
const footerLine = document.querySelector(".site-footer > span");
const artworkAreas = [stage, signoff, footerLine].filter(Boolean);

function readPreference(key) {
  try { return localStorage.getItem(key) === "true"; } catch { return false; }
}

function savePreference(key, value) {
  try { localStorage.setItem(key, String(value)); } catch {}
}

const stoppedKey = "working-draft.dots-stopped";
let stopped = readPreference(stoppedKey);
// Carry forward the static setting from before Low work and Stop were combined.
try {
  const oldKey = "working-draft.dots-low-work";
  if (localStorage.getItem(oldKey) === "true") {
    stopped = true;
    localStorage.setItem(stoppedKey, "true");
  }
  localStorage.removeItem(oldKey);
} catch {}
let animation, unavailable = false, inView = false;

function sync() {
  const staticMode = motion.matches || stopped;
  const visible = inView && !document.hidden;
  if (visible && !animation && !unavailable) {
    let renderer;
    try {
      renderer = new WebGLRenderer({ canvas, antialias: false });
    } catch {
      unavailable = true;
    }
    if (renderer) animation = setupAnimation(renderer);
  }

  const rendered = visible && !unavailable && !!animation;
  const playing = rendered && !staticMode;
  stage.classList.toggle("dots-rendered", rendered);
  stage.classList.toggle("dots-animated", playing);
  animation?.setMode(playing ? "playing" : rendered ? "still" : "hidden");

  const locked = motion.matches || unavailable;
  toggle.textContent = locked || stopped ? "Start the dots" : "Stop the dots";
  toggle.setAttribute("aria-disabled", String(locked));
  const message = motion.matches ? "Static dots follow your device’s reduced-motion setting."
    : unavailable ? "Static dots are shown because WebGL is unavailable."
    : stopped ? "Dots are stopped." : "Dot animation is on.";
  if (status.textContent !== message) status.textContent = message;
  toggle.title = locked ? message : "";
}

toggle.addEventListener("click", () => {
  if (toggle.getAttribute("aria-disabled") === "true") return;
  stopped = !stopped;
  savePreference(stoppedKey, stopped);
  sync();
});
motion.addEventListener("change", sync);
document.addEventListener("visibilitychange", sync);
canvas.addEventListener("webglcontextlost", () => { unavailable = true; sync(); });
if ("IntersectionObserver" in window) {
  const visibleAreas = new Set();
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) visibleAreas.add(entry.target);
      else visibleAreas.delete(entry.target);
    }
    inView = visibleAreas.size > 0;
    sync();
  });
  artworkAreas.forEach((area) => observer.observe(area));
} else {
  const checkStage = () => {
    const visible = artworkAreas.some((area) => {
      const rect = area.getBoundingClientRect();
      return rect.bottom > 0 && rect.top < innerHeight;
    });
    if (visible === inView) return;
    inView = visible;
    sync();
  };
  addEventListener("scroll", checkStage, { passive: true });
  addEventListener("resize", checkStage);
  checkStage();
}
controls.hidden = false;
sync();

function setupAnimation(renderer) {
  const small = Math.min(innerWidth, innerHeight) < 700;
  renderer.outputColorSpace = SRGBColorSpace;

  const scene = new Scene();
  const camera = new PerspectiveCamera(45, 1, 0.1, 200);

  // The four colours named in the open colour-names list, and nothing else:
  // Teal Beak, Berlin Pink, Alien Conspiracy Pink, Thistleberry Green.
  const PALETTE = [0x006767, 0xff6989, 0xf0a3bc, 0xbfd8bf];

  const C = small ? 36 : 48;          // the hero grid is C x C
  const N = C * C;
  const S = 0.5;                      // spacing

  // Flat dots: each one is a screen-facing disc in one solid colour. No lighting, no shading.
  // Colours go to the GPU as sRGB and come out unchanged; fog is a fade to the background by distance.
  const posAttr = new BufferAttribute(new Float32Array(N * 3), 3).setUsage(DynamicDrawUsage);
  const colAttr = new BufferAttribute(new Float32Array(N * 3), 3).setUsage(DynamicDrawUsage);
  const sizeAttr = new BufferAttribute(new Float32Array(N), 1).setUsage(DynamicDrawUsage);
  const geo = new BufferGeometry();
  geo.setAttribute("position", posAttr);
  geo.setAttribute("color", colAttr);
  geo.setAttribute("size", sizeAttr);
  // The sign-off and footer line push the dots out through elliptical clearings.
  const AVOID = `
      uniform vec4 uAvoid[2];
      uniform float uAvoidMix[2];
      vec4 avoid(vec4 p) {
        for (int k = 0; k < 2; k++) {
          if (uAvoidMix[k] < 0.001) continue;
          vec2 d = (p.xy / p.w - uAvoid[k].xy) / uAvoid[k].zw;
          float l = length(d);
          vec2 dir = l > 1e-4 ? d / l : vec2(-0.7, 0.7);
          p.xy = (uAvoid[k].xy + dir * sqrt(l * l + uAvoidMix[k]) * uAvoid[k].zw) * p.w;
        }
        return p;
      }`;
  const avoidU = {
    uAvoid: { value: [new Vector4(2, -2, 0.1, 0.1), new Vector4(2, -2, 0.1, 0.1)] },
    uAvoidMix: { value: [0, 0] },
  };
  const material = new ShaderMaterial({
    uniforms: {
      uPx: { value: 1 },                                   // pixels per world unit at distance 1
      uFog: { value: 0.022 },
      uBg: { value: new Vector3(0x24 / 255, 0x15 / 255, 0x26 / 255) }, // the page background, in sRGB
      ...avoidU,
    },
    vertexShader: `
      attribute float size;
      attribute vec3 color;
      uniform float uPx;
      varying vec3 vColor;
      varying float vDepth;${AVOID}
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vColor = color;
        vDepth = -mv.z;
        gl_PointSize = size * uPx / vDepth;
        gl_Position = avoid(projectionMatrix * mv);
      }`,
    fragmentShader: `
      uniform float uFog;
      uniform vec3 uBg;
      varying vec3 vColor;
      varying float vDepth;
      void main() {
        if (length(gl_PointCoord - 0.5) > 0.5) discard;
        float f = 1.0 - exp(-uFog * uFog * vDepth * vDepth);
        gl_FragColor = vec4(mix(vColor, uBg, f), 1.0);
      }`,
  });
  const mesh = new Points(geo, material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  // Sticks between dots, only for the governance web. Same colours and fog as the dots, faded, no depth writes.
  const lineGeo = new BufferGeometry();
  const lineMat = new ShaderMaterial({
    uniforms: { uFog: material.uniforms.uFog, uBg: material.uniforms.uBg, uAlpha: { value: 0 }, ...avoidU },
    vertexShader: `
      attribute vec3 color;
      varying vec3 vColor;
      varying float vDepth;${AVOID}
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vColor = color; vDepth = -mv.z;
        gl_Position = avoid(projectionMatrix * mv);
      }`,
    fragmentShader: `
      uniform float uFog, uAlpha;
      uniform vec3 uBg;
      varying vec3 vColor;
      varying float vDepth;
      void main() {
        float f = 1.0 - exp(-uFog * uFog * vDepth * vDepth);
        gl_FragColor = vec4(mix(vColor, uBg, f), uAlpha * (1.0 - f));
      }`,
    transparent: true, depthWrite: false,
  });
  const lines = new LineSegments(lineGeo, lineMat);
  lines.frustumCulled = false; lines.visible = false;
  mesh.add(lines); // follows the mesh's sideways shift
  const DOT = S * 0.62; // dot diameter in world units

  // Per-dot state.
  const colourIndex = new Uint8Array(N);
  const base = Array.from({ length: N }, () => new Color());
  const pos = new Float32Array(N * 3);
  const rot = new Float32Array(N * 3);
  const scl = new Float32Array(N).fill(1);
  const speed = new Float32Array(N);
  const seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    colourIndex[i] = Math.floor(Math.random() * PALETTE.length);
    base[i].setHex(PALETTE[colourIndex[i]]);
    speed[i] = 0.035 + Math.random() * 0.05;
    seed[i] = Math.random();
    pos[i * 3] = (Math.random() - 0.5) * 60;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 60;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 60;
  }

  // ---- Formations. Each one returns a target position (and optionally rotation, scale, tint) per dot.
  const out = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, s: 1, tint: null, tintAmt: 0 };
  const spinY = (o, a) => { const c = Math.cos(a), s = Math.sin(a), x = o.x; o.x = x * c + o.z * s; o.z = -x * s + o.z * c; };

  // Precomputed layouts.
  // The Salary Day Trojan campaign, drawn from B's VirusTotal graph (vt-graph.js, VirusTotal's own layout):
  // the collection, its five samples, and what each one dropped, bundled and phoned home to.
  // Each entry is [x, y, z, sample it belongs to (-1 none), hops from that sample, kind].
  const vt = [];
  {
    const f = N / 2304, per = [24, 16, 6, 5].map((n) => Math.max(2, Math.round(n * f))), rad = [0.26, 0.2, 0.11, 0.09];
    const disc = (k, r) => { const a = k * 2.399963, d = Math.sqrt(k / 8) * r; return [Math.cos(a) * d, Math.sin(a) * d]; };
    VT_NODES.forEach(([x, y, kind, owner, hops]) => {
      for (let k = 0; k < per[kind]; k++) { const [dx, dy] = disc(k, rad[kind]); vt.push([x + dx, y + dy, (Math.random() - 0.5) * 0.3, owner, hops, kind]); }
    });
    const lens = VT_LINKS.map(([a, b]) => Math.hypot(VT_NODES[a][0] - VT_NODES[b][0], VT_NODES[a][1] - VT_NODES[b][1]));
    const total = lens.reduce((q, l) => q + l, 0), spare = N - vt.length;
    VT_LINKS.forEach(([a, b], li) => {
      const A = VT_NODES[a], B = VT_NODES[b], n = Math.floor((lens[li] / total) * spare);
      const owner = B[3] >= 0 ? B[3] : A[3], h0 = B[3] === owner ? B[4] - 1 : A[4];
      for (let k = 1; k <= n; k++) {
        const u = 0.08 + 0.84 * (k / (n + 1));                         // leave a gap at each end, so nodes read as nodes
        vt.push([A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, 0, owner, h0 + u, 4]);
      }
    });
    while (vt.length < N) { const p = vt[vt.length % 136]; vt.push([p[0], p[1], p[2], p[3], p[4], p[5]]); }
  }
  const vtDepth = Math.max(...VT_NODES.map((n) => n[4])) + 1;
  // The rabbit hole, as drawn on page 2 of the Executive Dysfunction pamphlet: a chalk U in the dark,
  // somebody at the bottom with a laptop, and the Hyperfocus Hare outside, paying full attention. There are no cats.
  // Paths are polylines; dots are spread along them by length.
  const along = (pts, u) => {
    let total = 0; const seg = [];
    for (let k = 1; k < pts.length; k++) { const d = Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]); seg.push(d); total += d; }
    let need = u * total;
    for (let k = 0; k < seg.length; k++) {
      if (need <= seg[k] || k === seg.length - 1) {
        const f = seg[k] ? Math.min(1, need / seg[k]) : 0, a = pts[k], b = pts[k + 1];
        const nx = -(b[1] - a[1]) / (seg[k] || 1), ny = (b[0] - a[0]) / (seg[k] || 1);
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, nx, ny];
      }
      need -= seg[k];
    }
  };
  const arc = (cx, cy, r, a0, a1, n = 24) => Array.from({ length: n + 1 }, (_, k) => {
    const a = a0 + (a1 - a0) * (k / n); return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  });
  const deg = Math.PI / 180;
  // Left lip curls outward, wall goes down, round bottom, wall goes up (a bit crooked), right lip curls out.
  const pit = [
    [-4.5, 5.05], ...arc(-3.75, 4.35, 0.6, 100 * deg, 0 * deg, 8),
    [-3.1, 3.2], [-3.0, -1.4],
    ...arc(0, -1.4, 3.0, 180 * deg, 360 * deg, 40),
    [2.85, 3.6], ...arc(3.45, 4.5, 0.6, 180 * deg, 80 * deg, 8), [4.3, 5.2],
  ];
  // Somebody at the bottom, at a desk, on a laptop, on a stool.
  const figure = [
    [arc(0.55, -2.75, 0.24, 0, 360 * deg, 16), 0.22],               // head
    [[[0.55, -2.99], [0.6, -3.8]], 0.12],                           // back
    [[[0.58, -3.2], [0.1, -3.45], [-0.15, -3.5]], 0.1],             // arm, typing
    [[[0.6, -3.8], [0.2, -3.85], [0.2, -4.3]], 0.1],                // leg
    [[[0.35, -3.85], [0.95, -3.85]], 0.06], [[[0.45, -3.85], [0.45, -4.38]], 0.04], [[[0.85, -3.85], [0.85, -4.38]], 0.04], // stool
    [[[-1.3, -3.6], [0.0, -3.6]], 0.1],                             // desk
    [[[-1.2, -3.6], [-1.2, -4.36]], 0.05], [[[-0.1, -3.6], [-0.1, -4.34]], 0.05],
    [[[-0.85, -3.58], [-0.25, -3.58]], 0.05],                       // laptop base
  ];
  const screen = [[-0.8, -3.58], [-0.95, -3.0]];                    // laptop screen, the only colour down there
  // The Hyperfocus Hare, sitting up outside the hole, in full attention. Side view, facing the hole (mirrored when placed).
  const hare = [
    [-0.6, 0], [0.55, 0], [0.45, 0.1], [0.3, 0.15], [0.35, 0.5], [0.38, 0.95], [0.4, 1.2], [0.5, 1.12], [0.52, 1.02],
    [0.44, 1.0], [0.36, 1.3], [0.32, 1.45], [0.5, 1.62], [0.72, 1.75], [0.78, 1.88], [0.68, 2.0], [0.45, 2.12], [0.3, 2.18],
    [0.32, 2.4], [0.42, 3.15], [0.34, 3.45], [0.2, 3.25], [0.12, 2.3],
    [0.05, 2.35], [0.0, 3.3], [-0.1, 3.42], [-0.16, 3.1], [-0.12, 2.2],
    [-0.15, 2.05], [-0.1, 1.75], [-0.35, 1.45], [-0.55, 1.0], [-0.7, 0.5], [-0.68, 0.25], [-0.85, 0.25], [-0.82, 0.08], [-0.6, 0],
  ];
  const thigh = [[-0.45, 0.04], [-0.42, 0.4], [-0.22, 0.65], [0.02, 0.6], [0.15, 0.35]];
  const HARE_X = 5.1, HARE_Y = -4.45, HARE_S = 1.1; // on the right, where the text never covers it
  const hareDots = Math.floor(N * 0.12), figDots = Math.floor(N * 0.07), scrDots = Math.floor(N * 0.012);
  const lineStart = hareDots + figDots + scrDots;
  const figLen = figure.reduce((s2, f) => s2 + f[1], 0);
  // Static shapes, so work the points out once.
  const pitPts = Array.from({ length: N - lineStart }, (_, k) => along(pit, k / (N - lineStart)));
  const thighDots = Math.floor(hareDots * 0.12), outlineDots = hareDots - 3 - thighDots;
  const harePts = [
    ...Array.from({ length: outlineDots }, (_, k) => along(hare, k / outlineDots)),
    ...Array.from({ length: thighDots }, (_, k) => along(thigh, k / (thighDots - 1))),
  ];
  // Governance: the web of things that can go wrong. Every dot is a node, scattered through a big flattened
  // volume and tied to its nearest neighbours with thin sticks (a line mesh that follows the dots). A few nodes
  // are controls: policy, identity, backups. Things go wrong all over the web at once; trouble spreads along the
  // sticks for a few hops until it reaches a control, which catches it. Built the first time it's needed.
  const rnd = (k) => { const x = Math.sin(k * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  let webNodes = null, webEdges = null, webNbr = null, webControl = null;
  function webBuild() {
    webNodes = new Float32Array(N * 3);
    for (let n = 0; n < N; n++) {
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = Math.pow(Math.random(), 0.45), q = Math.sqrt(1 - u * u);
      webNodes[n * 3] = Math.cos(th) * q * r * 21; webNodes[n * 3 + 1] = u * r * 11; webNodes[n * 3 + 2] = Math.sin(th) * q * r * 13;
    }
    // Nearest neighbours through a coarse grid, so this stays quick with a few thousand nodes.
    const cell = 2.2, grid = new Map(), key = (x, y, z) => `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
    for (let n = 0; n < N; n++) { const k = key(webNodes[n * 3], webNodes[n * 3 + 1], webNodes[n * 3 + 2]); (grid.get(k) || grid.set(k, []).get(k)).push(n); }
    const seen = new Set(), edges = [];
    webNbr = Array.from({ length: N }, () => []);
    for (let n = 0; n < N; n++) {
      const x = webNodes[n * 3], y = webNodes[n * 3 + 1], z = webNodes[n * 3 + 2], near = [];
      const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
        for (const m of grid.get(`${cx + i},${cy + j},${cz + k}`) || []) if (m !== n) near.push([m, Math.hypot(webNodes[m * 3] - x, webNodes[m * 3 + 1] - y, webNodes[m * 3 + 2] - z)]);
      }
      near.sort((p, q) => p[1] - q[1]);
      for (const [m] of near.slice(0, 2 + (n % 3 === 0 ? 1 : 0))) {
        const id = n < m ? n * N + m : m * N + n;
        if (seen.has(id)) continue;
        seen.add(id); edges.push(n, m); webNbr[n].push(m); webNbr[m].push(n);
      }
    }
    webEdges = new Uint16Array(edges);
    webControl = new Uint8Array(N);
    for (let n = 0; n < N; n++) if (rnd(n + 0.5) < 0.07) webControl[n] = 1;
    // The sticks: one line segment per edge, drawn in the dots' own colours, faded.
    lineGeo.setAttribute("position", new BufferAttribute(new Float32Array(webEdges.length * 3), 3).setUsage(DynamicDrawUsage));
    lineGeo.setAttribute("color", new BufferAttribute(new Float32Array(webEdges.length * 3), 3).setUsage(DynamicDrawUsage));
  }
  // What goes wrong. All real, more or less.
  const WRONG = [
    "former staff account, still active", "20,000 files downloaded after the last day", "OAuth app wants the whole Drive",
    "shared with anyone with the link", "backup never tested", "vendor never signed the data agreement",
    "parent asks where the privacy policy is", "ghost account from 2020", "Telegram session never logged out",
    "ransomware on a teacher drive", "custom emoji of a dictator", "Dave is on holiday",
  ];
  const WEB_P = 5, WEB_E = 7;                         // each incident lasts 5 s; 7 going at once, staggered
  const webHit = new Float32Array(N);                 // >0 trouble, <0 a control that caught it
  const webPull = new Float32Array(N);
  const webCache = new Map();
  let webT = -1;
  function webSpread(origin) {                        // hops from the origin, stopping at controls (they catch it)
    const hop = new Map([[origin, 0]]);
    let front = [origin];
    for (let d = 1; d <= 4 && front.length; d++) {
      const next = [];
      for (const n of front) for (const m of webNbr[n]) if (!hop.has(m)) { hop.set(m, webControl[m] ? -d : d); if (!webControl[m]) next.push(m); }
      front = next;
    }
    return hop;
  }
  function webFrame(t) {
    if (t === webT) return;
    webT = t;
    webHit.fill(0); webPull.fill(0);
    for (let e = 0; e < WEB_E; e++) {
      const tt = t + (e * WEB_P) / WEB_E, k = Math.floor(tt / WEB_P), ph = (tt / WEB_P) % 1;
      const id = k * WEB_E + e;
      let hop = webCache.get(id);
      if (!hop) {
        let o = Math.floor(rnd(id) * N);
        while (webControl[o]) o = (o + 1) % N;
        hop = webSpread(o); webCache.set(id, hop);
        if (webCache.size > 64) webCache.delete(webCache.keys().next().value);
      }
      const life = Math.sin(Math.min(1, ph / 0.75) * Math.PI);       // flares up, then settles
      const reach = Math.min(4, (ph / 0.45) * 4);
      for (const [n, d] of hop) {
        const h = Math.abs(d);
        if (h > reach) continue;
        const v = life * (1 - h * 0.18);
        if (d < 0) webHit[n] = Math.min(webHit[n], -v);           // caught
        else if (v > webHit[n]) { webHit[n] = v; if (h === 0) webPull[n] = life; }
      }
    }
  }
  const scatter = Array.from({ length: N }, () => {
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = 5 + Math.cbrt(Math.random()) * 11;
    const q = Math.sqrt(1 - u * u);
    return [Math.cos(th) * q * r, u * r * 0.7, Math.sin(th) * q * r];
  });
  const SW = Math.round(Math.sqrt(N * 16 / 9)), SH = Math.ceil(N / SW); // 16:9 screen
  // One polyrhythm track for each dot colour. All four fit into the same measure.
  const beats = [3, 4, 5, 7];
  const trackSlot = new Uint16Array(N), trackCount = new Uint16Array(PALETTE.length);
  for (let i = 0; i < N; i++) trackSlot[i] = trackCount[colourIndex[i]]++;

  const ALERT = new Color(0x8dff4a), CURTAIN = new Color(0x8e1f3f), WHITE = new Color(0xf3ece0);
  const PINK = new Color(0xff6989), PALE = new Color(0xf0a3bc), TEAL = new Color(0x006767), MINT = new Color(0xbfd8bf), GREY = new Color(0x6f6f6f);
  const tmpC = new Color();

  const F = {
    grid: {
      label: "grid", cam: [0, 9, 17], look: [0, -1, 0],
      at(i, t, o) {
        const gx = (i % C) - C / 2 + 0.5, gz = Math.floor(i / C) - C / 2 + 0.5;
        o.x = gx * S; o.z = gz * S;
        o.y = Math.sin(o.x * 0.38 + t * 0.9) * Math.cos(o.z * 0.31 + t * 0.7) * 1.1
            + Math.sin(Math.hypot(o.x, o.z) * 0.55 - t * 1.6) * 0.35;
        o.ry = o.y * 0.4;
      },
    },
    hole: {
      label: "rabbit hole · cats: 0", w: 13, cam: [0, 0.4, 24], look: [0, 0.4, 0], ink: true,
      at(i, t, o) {
        o.z = (seed[i] - 0.5) * 0.3;
        if (i < hareDots) {
          // The hare doesn't move. Now and then an ear does.
          const eye = i >= hareDots - 3;
          const p = eye ? [0.48, 1.9, 0, 0] : harePts[i], j = (seed[i] - 0.5) * 0.06;
          let x = p[0] + p[2] * j, y = p[1] + p[3] * j;
          if (y > 2.25) {
            const tw = Math.max(0, Math.sin(t * 0.9)) ** 24 * 0.25, dy = y - 2.25;
            x += dy * Math.sin(tw); y = 2.25 + dy * Math.cos(tw);
          }
          o.x = HARE_X - x * HARE_S; o.y = HARE_Y + y * HARE_S;
          o.s = eye ? 0.45 : 0.22 + seed[i] * 0.1;
          return;
        }
        if (i < hareDots + figDots) {
          // Spread the figure's dots over its strokes by length; it types, a little.
          let u = ((i - hareDots) / figDots) * figLen, f = 0;
          while (f < figure.length - 1 && u > figure[f][1]) { u -= figure[f][1]; f++; }
          const p = along(figure[f][0], Math.min(1, u / figure[f][1]));
          o.x = p[0]; o.y = p[1]; o.s = 0.32;
          if (f === 2) o.x += Math.sin(t * 17 + seed[i]) * 0.02;
          return;
        }
        if (i < lineStart) {
          const p = along(screen, (i - hareDots - figDots) / scrDots);
          o.x = p[0]; o.y = p[1]; o.s = 0.4;
          o.tint = PINK; o.tintAmt = 0.75 + Math.sin(t * 2.3) * 0.15;
          return;
        }
        // The chalk line: dots scattered either side of the path, thinner at the edges, two passes of the chalk.
        const p = pitPts[i - lineStart];
        const j = (seed[i] + speed[i] * 10 - 1.1) * 0.14 + (i % 3 === 0 ? 0.08 : 0);
        o.x = p[0] + p[2] * j; o.y = p[1] + p[3] * j;
        o.s = 0.2 + seed[i] * 0.12;
        o.tint = GREY; o.tintAmt = seed[i] * seed[i] * 0.5;
      },
    },
    vt: {
      label: "sleepers: unknown", w: 28, cam: [0, 0, 22], look: [0, 0, 0],
      at(i, t, o) {
        const p = vt[i];
        o.x = p[0] - 1.2; o.y = p[1]; o.z = p[2]; // VirusTotal's layout leans right; lean it back, away from the card
        o.s = [1.1, 1.0, 0.7, 0.6, 0.38][p[5]];
        spinY(o, Math.sin(t * 0.15) * 0.3);
        // Every few months another hijacked account sends another file. Each sample goes off in turn and its
        // branch lights up from the sample outward; the earlier ones stay pale pink, because they never really leave.
        // Then the page pretends it's all over and starts again.
        const u = (t / 24) % 1, s = p[3];
        const fired = s >= 0 && u < 0.9 ? Math.floor(u / 0.17) : -1;   // the most recent sample to go off
        if (s < 0 || s > fired) { o.tint = TEAL; o.tintAmt = p[5] === 0 ? 0.2 : 0.85; return; }
        if (s < fired) { o.tint = PALE; o.tintAmt = 0.8; return; }
        const front = ((u - s * 0.17) / 0.12) * vtDepth;
        if (p[4] <= front) { o.tint = PINK; o.tintAmt = 1; o.s *= 1.35; } else { o.tint = TEAL; o.tintAmt = 0.85; }
      },
    },
    web: {
      cam: [0, 1.5, 24], look: [0, 0, 0], lines: true,
      get label() { return `holding · caught: ${WRONG[Math.floor(t / (WEB_P / WEB_E)) % WRONG.length]}`; },
      at(i, t, o) {
        if (!webNodes) webBuild();
        webFrame(t);
        let x = webNodes[i * 3], y = webNodes[i * 3 + 1] + Math.sin(t * 0.6 + i) * 0.06, z = webNodes[i * 3 + 2];
        if (webPull[i] > 0) { const l = Math.hypot(x, y, z) || 1, d = webPull[i] * 1.6; x += (x / l) * d; y += (y / l) * d; z += (z / l) * d; }
        o.x = x; o.y = y; o.z = z;
        spinY(o, t * 0.025);
        const c = webControl[i], h = webHit[i];
        o.s = c ? 0.75 : 0.38;
        // Calm is teal. Trouble is pink. A control that caught something goes pale green and grows.
        if (h > 0.02) { o.tint = PINK; o.tintAmt = Math.min(1, h * 1.5); o.s *= 1 + h * 1.2; }
        else if (h < -0.02) { o.tint = MINT; o.tintAmt = 1; o.s *= 1 - h * 1.4; }
        else { o.tint = c ? MINT : TEAL; o.tintAmt = c ? 0.9 : 0.8; }
      },
    },
    score: {
      label: "polyrhythm 3:4:5:7", w: 14, sideShift: 0.45, cam: [0, 1, 26], look: [0, 0, 0],
      at(i, t, o) {
        const track = colourIndex[i];
        const u = trackSlot[i] / Math.max(1, trackCount[track] - 1);
        const phase = (u * beats[track]) % 1;
        const strike = Math.exp(-phase * 7) * Math.sin(phase * Math.PI * 6);
        const pulse = Math.max(0, 1 - Math.abs(u - (t * 0.11) % 1) * 15) ** 2;
        o.x = (u - 0.5) * 13;
        o.y = (1.5 - track) * 2.3 + strike * 2.2 + (seed[i] - 0.5) * 0.3;
        o.z = (seed[i] - 0.5) * 0.6;
        o.s = 0.55 + Math.abs(strike) * 0.6 + pulse * 0.38;
        o.tint = WHITE;
        o.tintAmt = pulse * 0.38;
      },
    },
    curtain: {
      label: "curtain", cam: [0, 1, 19], look: [0, 0, 0],
      at(i, t, o) {
        const gx = (i % C) / (C - 1) - 0.5, gy = Math.floor(i / C) / (C - 1) - 0.5;
        o.x = gx * 26; o.y = gy * 15;
        const fold = Math.sin(gx * 34) * 0.7, sway = Math.sin(t * 0.9 + gx * 4) * (0.5 - gy) * 0.8;
        // The curtain opens and closes, slowly. Like a real one, with a stagehand.
        const open = (Math.sin(t * 0.45) * 0.5 + 0.5) * 0.4 * (0.5 - gy);
        o.x += Math.sign(gx) * open * 18 * Math.abs(gx) * 2;
        o.z = fold + sway;
        o.tint = CURTAIN; o.tintAmt = 0.6;
        o.ry = Math.cos(gx * 34) * 0.4;
      },
    },
    screen: {
      label: "16:9", w: 30, cam: [0, 0, 31], look: [0, 0, 0],
      at(i, t, o) {
        const x = i % SW, y = Math.floor(i / SW);
        o.x = (x - SW / 2 + 0.5) * S * 0.92; o.y = (SH / 2 - y - 0.5) * S * 0.92; o.z = 0;
        spinY(o, Math.sin(t * 0.3) * 0.25);
        // Plays a video of nothing in particular, on a loop, under two minutes.
        const u = x / SW, v = y / SH;
        const p = Math.sin(u * 9 + t) + Math.sin(v * 7 - t * 1.3) + Math.sin((u + v) * 6 + t * 0.7);
        tmpC.setHex(PALETTE[Math.floor(((p + 3) / 6) * PALETTE.length) % PALETTE.length]);
        o.tint = tmpC; o.tintAmt = 1;
        o.z += p * 0.12;
      },
    },
    noise: {
      label: "patch notes", cam: [0, 3, 26], look: [0, 0, 0],
      at(i, t, o) {
        const p = scatter[i];
        o.x = p[0]; o.y = p[1] + Math.sin(t * 0.7 + seed[i] * 9) * 0.6; o.z = p[2];
        spinY(o, t * 0.06);
        o.rx = t * (0.5 + seed[i]); o.ry = t * (0.3 + seed[i] * 0.7);
      },
    },
  };

  // Widths that depend on how many dots this device got.
  F.screen.w = SW * S * 0.92 + 1;

  // ---- Which formation is showing depends on which section is in the middle of the screen.
  let current = F.grid, side = 0.6;
  const sections = document.querySelectorAll("[data-shape]");
  // Check the section nearest the middle of the screen after scrolling or resuming.
  let sectionDirty = true;
  const markSectionDirty = () => { sectionDirty = true; };
  const pick = () => {
    sectionDirty = false;
    const mid = innerHeight / 2;
    let best = null, bestD = Infinity;
    sections.forEach((el) => {
      const r = el.getBoundingClientRect();
      const d = r.top > mid ? r.top - mid : r.bottom < mid ? mid - r.bottom : 0;
      if (d < bestD) { bestD = d; best = el; }
    });
    if (!best || !F[best.dataset.shape]) return;
    const next = F[best.dataset.shape];
    // Keep the shape on whichever side the text isn't.
    const cl = best.classList;
    const nextSide = cl.contains("landing-right") ? -1 : cl.contains("landing-centre") ? 0 : cl.contains("landing-hero") ? 0.6 : 1;
    current = next; side = nextSide;
  };

  // ---- Pointer: dots near it get out of the way.
  const pointer = new Vector2(9, 9), ray = new Raycaster();
  let pointerActive = false;
  const movePointer = (e) => {
    if (e.pointerType === "touch") return;
    pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    pointerActive = true;
  };
  const clearPointer = () => { pointerActive = false; };

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setDrawingBufferSize(w, h, Math.min(devicePixelRatio, 1.5));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    material.uniforms.uPx.value = (h * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    markSectionDirty();
    redrawStill();
  }

  const camPos = new Vector3(0, 30, 40), camLook = new Vector3(), tv = new Vector3();
  const tint = new Color(), rgb = { r: 0, g: 0, b: 0 };
  const background = new Color(), inkBackground = new Color(), chalk = new Color(), bgNow = new Color();
  function updatePalette() {
    const theme = document.documentElement.dataset.theme;
    const useLight = theme === "light" || (!theme && light.matches);
    background.setHex(useLight ? 0xf7edf4 : 0x241526);
    inkBackground.setHex(useLight ? 0xeee4eb : 0x000000);
    chalk.setHex(useLight ? 0x312333 : 0xffffff);
  }
  function changePalette() {
    updatePalette();
    redrawStill();
  }
  const clearings = [
    { el: signoff, fx: 0.62, fy: 0.6, rx: 0.58, ry: 0.62, pad: 0, mix: 0, target: 0 },
    { el: footerLine, fx: 0.5, fy: 0.5, rx: 0.62, ry: 0.5, pad: 26, mix: 0, target: 0 },
  ];
  function measureClearings() {
    const W = innerWidth, H = innerHeight;
    clearings.forEach((c, i) => {
      if (!c.el) return;
      const r = c.el.getBoundingClientRect();
      c.target = Math.min(1, Math.max(0, (H - r.top) / (r.height * 0.6 + 20)));
      const cx = r.left + r.width * c.fx, cy = r.top + r.height * c.fy;
      avoidU.uAvoid.value[i].set(cx / W * 2 - 1, 1 - cy / H * 2, (r.width * c.rx + c.pad) / W * 2, (r.height * c.ry + c.pad) / H * 2);
    });
  }
  let ink = 0, linesMix = 0;
  let mode = "hidden", hasFrame = false, raf = 0, t = 0, last = 0, fpsT = 0, fpsN = 0;

  function redrawStill() {
    if (mode !== "still" || document.hidden) return;
    measureClearings();
    draw(0, true);
  }

  function frame(now) {
    if (mode !== "playing") return;
    if (document.hidden || motion.matches) { sync(); return; }
    if (sectionDirty) {
      pick();
      measureClearings();
    }
    const raw = (now - last) / 1000, dt = Math.min(raw, 0.05); // capped for animation, raw for the fps readout
    last = now;
    t += dt;
    draw(dt, false);

    fpsN++; fpsT += raw;
    if (fpsT > 0.5) {
      hud.textContent = `${N.toLocaleString("en")} dots · ${current.label} · ${Math.round(fpsN / fpsT)} fps · purpose: none`;
      fpsN = 0; fpsT = 0;
    }
    raf = requestAnimationFrame(frame);
  }

  function draw(dt, still) {
    const clearingEase = still ? 1 : Math.min(1, dt * 2.5);
    clearings.forEach((c, i) => {
      c.mix += (c.target - c.mix) * clearingEase;
      avoidU.uAvoidMix.value[i] = c.mix * 1.4;
    });
    if (!still) hud.style.opacity = String(1 - clearings[0].mix);

    // Camera eases toward the formation's preferred spot, with a little pointer parallax.
    // Back the camera off until the formation's width (w) fits, so narrow screens don't clip it.
    // Formations without w (grid, curtain, noise) are meant to overflow; they just step back a little on portrait screens.
    // On wide screens the shape also slides toward the side without text, by a share (k) of the visible half-width,
    // and the fit leaves room for that slide so the shape stays on screen.
    const camLen = Math.hypot(...current.cam);
    const k = camera.aspect > 1.25 ? Math.abs(side) * (current.sideShift ?? 0.3) : 0;
    const spread = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect; // visible half-width per unit of distance
    const back = current.w
      ? Math.max(1, (current.w * 0.55) / (1 - k) / spread / camLen)
      : camera.aspect < 1 ? 1.6 : 1;
    const shift = Math.sign(side) * k * spread * camLen * back;
    // Thin the fog by the same amount, or a backed-off camera sees mostly fog.
    material.uniforms.uFog.value = 0.022 / back;
    ink += ((current.ink ? 1 : 0) - ink) * (still ? 1 : Math.min(1, dt * 3));
    linesMix += ((current.lines ? 1 : 0) - linesMix) * (still ? 1 : Math.min(1, dt * 1.5));
    bgNow.copy(background).lerp(inkBackground, ink);
    renderer.setClearColor(bgNow);
    bgNow.getRGB(rgb, SRGBColorSpace);
    material.uniforms.uBg.value.set(rgb.r, rgb.g, rgb.b);
    tv.set(current.cam[0] * back + (pointerActive ? pointer.x * 1.2 : 0), current.cam[1] + (pointerActive ? pointer.y * 0.8 : 0), current.cam[2] * back);
    camPos.lerp(tv, still ? 1 : 0.03);
    tv.set(...current.look);
    camLook.lerp(tv, still ? 1 : 0.04);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    camera.updateMatrixWorld(); // the pointer ray below needs the new orientation, not last frame's

    mesh.position.x += (shift - mesh.position.x) * (still ? 1 : 0.04);

    // The pointer is a ray from the camera. Dots close to that ray, at any depth, get pushed off it sideways.
    let ox = 0, oy = 0, oz = 0, rx = 0, ry = 0, rz = 0;
    if (pointerActive) {
      ray.setFromCamera(pointer, camera);
      const o = ray.ray.origin, dir = ray.ray.direction;
      ox = o.x - mesh.position.x; oy = o.y; oz = o.z; // dots live in the mesh's space
      rx = dir.x; ry = dir.y; rz = dir.z;
    }

    for (let i = 0; i < N; i++) {
      out.rx = out.ry = out.rz = 0; out.s = 1; out.tint = null; out.tintAmt = 0;
      current.at(i, t, out);
      if (pointerActive) {
        const vx = out.x - ox, vy = out.y - oy, vz = out.z - oz, along = vx * rx + vy * ry + vz * rz;
        const dx = vx - rx * along, dy = vy - ry * along, dz = vz - rz * along, d = Math.hypot(dx, dy, dz);
        if (d < 2.4 && d > 0.001) {
          const push = (2.4 - d) * 0.8 / d;
          out.x += dx * push; out.y += dy * push; out.z += dz * push;
          out.ry += (2.4 - d);
        }
      }
      const a = still ? 1 : Math.min(1, speed[i] * dt * 60), j = i * 3;
      pos[j] += (out.x - pos[j]) * a; pos[j + 1] += (out.y - pos[j + 1]) * a; pos[j + 2] += (out.z - pos[j + 2]) * a;
      rot[j] += (out.rx - rot[j]) * a; rot[j + 1] += (out.ry - rot[j + 1]) * a; rot[j + 2] += (out.rz - rot[j + 2]) * a;
      scl[i] += (out.s - scl[i]) * a;
      posAttr.array[j] = pos[j]; posAttr.array[j + 1] = pos[j + 1]; posAttr.array[j + 2] = pos[j + 2];
      sizeAttr.array[i] = DOT * scl[i];
      tint.copy(base[i]);
      if (ink > 0.001) tint.lerp(chalk, ink);
      if (out.tint) tint.lerp(out.tint, out.tintAmt);
      tint.getRGB(rgb, SRGBColorSpace);
      colAttr.array[j] = rgb.r; colAttr.array[j + 1] = rgb.g; colAttr.array[j + 2] = rgb.b;
    }
    posAttr.needsUpdate = true;
    // The sticks follow the dots wherever they are, so the web draws itself in as the dots arrive.
    lines.visible = linesMix > 0.01 && !!webEdges;
    if (lines.visible) {
      lineMat.uniforms.uAlpha.value = linesMix * 0.55;
      const lp = lineGeo.attributes.position.array, lc = lineGeo.attributes.color.array, pa = posAttr.array, ca = colAttr.array;
      for (let k = 0; k < webEdges.length; k++) {
        const n = webEdges[k] * 3, j = k * 3;
        lp[j] = pa[n]; lp[j + 1] = pa[n + 1]; lp[j + 2] = pa[n + 2];
        lc[j] = ca[n]; lc[j + 1] = ca[n + 1]; lc[j + 2] = ca[n + 2];
      }
      lineGeo.attributes.position.needsUpdate = true; lineGeo.attributes.color.needsUpdate = true;
    }
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    renderer.render(scene, camera);
    hasFrame = true;
  }

  return {
    setMode(next) {
      if (next === mode) return;
      const previous = mode;
      mode = next;
      if (previous === "playing") {
        cancelAnimationFrame(raf);
        removeEventListener("scroll", markSectionDirty);
        removeEventListener("pointermove", movePointer);
        document.removeEventListener("pointerleave", clearPointer);
        clearPointer();
        hud.textContent = "";
      }
      if (next === "hidden") {
        removeEventListener("resize", resize);
        light.removeEventListener("change", changePalette);
        document.removeEventListener("site-theme-change", changePalette);
        return;
      }
      if (previous === "hidden") {
        updatePalette();
        resize();
        addEventListener("resize", resize);
        light.addEventListener("change", changePalette);
        document.addEventListener("site-theme-change", changePalette);
      } else if (!hasFrame) {
        redrawStill();
      }
      if (next !== "playing") return;
      markSectionDirty();
      addEventListener("scroll", markSectionDirty, { passive: true });
      addEventListener("pointermove", movePointer, { passive: true });
      document.addEventListener("pointerleave", clearPointer);
      last = performance.now();
      fpsN = 0; fpsT = 0;
      raf = requestAnimationFrame(frame);
    },
  };
}
