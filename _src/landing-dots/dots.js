// Landing page dots: a few thousand dots that rearrange themselves as you scroll.
// Source for /assets/landing-dots.js. Rebuild after editing (see _src/landing-dots/README.md).
import { VT_NODES, VT_LINKS, VT_LABELS } from "./vt-graph.js";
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
const signoff = document.querySelector(".page-signoff");
const footerLine = document.querySelector(".site-footer > span");
// The fixed canvas continues behind the directory and footer, beyond the chapters.
const artworkArea = document.body;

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
  new IntersectionObserver(([entry]) => {
    inView = entry.isIntersecting;
    sync();
  }).observe(artworkArea);
} else {
  const checkArea = () => {
    const rect = artworkArea.getBoundingClientRect();
    const visible = rect.bottom > 0 && rect.top < innerHeight;
    if (visible === inView) return;
    inView = visible;
    sync();
  };
  addEventListener("scroll", checkArea, { passive: true });
  addEventListener("resize", checkArea);
  checkArea();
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

  const rings = 42, diameter = 18, tau = Math.PI * 2;
  // Reserve fixed slots for morphing, but only draw what each stroke needs.
  const digitDots = 28, colonDots = 2, clockStart = rings * 2;
  const scoreCount = clockStart + 4 * digitDots + colonDots;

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
      uScore: { value: 0 },
      uOrb: { value: 0 },
      uOrbFrame: { value: new Vector3(0, 0, 1) },
      uBg: { value: new Vector3(0x24 / 255, 0x15 / 255, 0x26 / 255) }, // the page background, in sRGB
      ...avoidU,
    },
    vertexShader: `
      attribute float size;
      attribute vec3 color;
      uniform float uPx, uScore, uOrb;
      uniform vec3 uOrbFrame;
      varying float vRelief;
      varying float vScore, vOpacity;
      varying vec3 vColor;
      varying float vDepth;${AVOID}
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vColor = color;
        vScore = uScore;
        // Depth relative to the suspended object's centre, independent of zoom.
        vec3 local = mv.xyz - modelViewMatrix[3].xyz;
        vRelief = uOrb * smoothstep(-9.0, 12.0, dot(local, vec3(-0.42, 0.42, 0.8)));
        vColor *= 1.0 - 0.40 * (uOrb - vRelief);
        vOpacity = gl_VertexID < ${rings} ? 1.0 : gl_VertexID < ${clockStart} ? 0.20
                 : gl_VertexID < ${scoreCount} ? 0.2 : 0.0;
        vDepth = -mv.z;
        gl_PointSize = size * uPx / vDepth;
        #ifdef ORB_DETAIL
          gl_PointSize *= uOrb;
          vScore = 0.0;
        #endif
        // WebGL clamps zero-sized points to one pixel.
        if (size <= 0.0) { gl_Position = vec4(2., 2., 2., 1.); return; }
        vec4 clip = projectionMatrix * mv;
        clip.xy = clip.xy * uOrbFrame.z + uOrbFrame.xy * clip.w;
        gl_Position = avoid(clip);
      }`,
    fragmentShader: `
      uniform float uFog, uOrb;
      varying float vRelief;
      varying float vScore, vOpacity;
      uniform vec3 uBg;
      varying vec3 vColor;
      varying float vDepth;
      void main() {
        if (length(gl_PointCoord - 0.5) > 0.5) discard;
        float f = 1.0 - exp(-uFog * uFog * vDepth * vDepth);
        vec3 ink = vColor;
        if (uOrb > 0.0) {
          float light = 1.0 - smoothstep(0.0, 0.65, length(gl_PointCoord - vec2(0.36, 0.34)));
          ink = mix(ink, vec3(1.0), 0.28 * light * vRelief);
          f += (0.88 * uOrb - 0.83 * vRelief) - f * uOrb;
        }
        gl_FragColor = vec4(mix(ink, uBg, mix(f, 1.0 - vOpacity, vScore)), 1.0);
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
  const vt = [], nodeDots = [];
  {
    const f = N / 2304, per = [24, 16, 6, 5].map((n) => Math.max(2, Math.round(n * f))), rad = [0.26, 0.2, 0.11, 0.09];
    const disc = (k, r) => { const a = k * 2.399963, d = Math.sqrt(k / 8) * r; return [Math.cos(a) * d, Math.sin(a) * d]; };
    VT_NODES.forEach(([x, y, kind, owner, hops]) => {
      nodeDots.push(vt.length);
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
  // Even angular spacing with a soft range of depths through the sphere.
  const orbCount = N * (small ? 4 : 6), orbSize = 0.29;
  function orbPoint(i) {
    const y = 2 * ((i * 0.754877666 + 0.5) % 1) - 1;
    const angle = i * 2.39996323;
    const r = 12.5 * Math.pow(rnd(i + 1), 0.14);
    const horizontal = r * Math.sqrt(1 - y * y);
    return [horizontal * Math.cos(angle), y * r, horizontal * Math.sin(angle)];
  }
  const scatter = Array.from({ length: N }, (_, i) => orbPoint(i));
  // Only the original pool morphs between chapters. Extra dots stay on the GPU.
  let detail;
  function buildOrb() {
    const count = orbCount - N, geometry = new BufferGeometry();
    const xyz = new Float32Array(count * 3), colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      xyz.set(orbPoint(i + N), i * 3);
      const hex = PALETTE[i % PALETTE.length];
      colors.set([(hex >> 16) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255], i * 3);
    }
    geometry.setAttribute("position", new BufferAttribute(xyz, 3));
    geometry.setAttribute("color", new BufferAttribute(colors, 3));
    geometry.setAttribute("size", new BufferAttribute(new Float32Array(count).fill(DOT * orbSize), 1));
    detail = new Points(geometry, new ShaderMaterial({
      defines: { ORB_DETAIL: 1 }, uniforms: material.uniforms,
      vertexShader: material.vertexShader, fragmentShader: material.fragmentShader,
    }));
    mesh.add(detail);
  }
  const SW = Math.round(Math.sqrt(N * 16 / 9)), SH = Math.ceil(N / SW); // 16:9 screen
  // Polyrhythm clock. Same radii, top gap and local-hour cycle as /polyrhythm/clock/.
  const radii = Array.from({ length: rings }, (_, i) => diameter * (0.05 + 0.46 * i / rings));
  const ringColours = PALETTE.map(hex => new Color(hex));
  const phases = new Float32Array(rings), impacts = new Float32Array(rings);
  const flares = new Float32Array(rings);
  let tracks, glow, scoreMix = 0;
  const dial = { x: 0, y: 0, scale: 1 };
  const time = { x: 0, y: 0, scale: 1 };

  const scoreBack = () => Math.max(1, 0.83 / camera.aspect);
  function frameScore() {
    // On desktop anchor the innermost strike at (3%, 96%) and time at (90%, 15%).
    // On phones compose within the space between cards, with a gentler crop.
    const height = 2 * F.score.cam[2] * scoreBack() * Math.tan(camera.fov * Math.PI / 360);
    const width = height * camera.aspect;
    const gap = height * viewingSpace / innerHeight;
    dial.x = (viewingSpace ? -0.22 : -0.47) * width;
    dial.scale = viewingSpace ? 1 : 1.16 * width / radii[rings - 1];
    dial.y = viewingSpace ? -0.17 * gap : -0.46 * height - radii[0] * dial.scale;
    time.x = (viewingSpace ? 0.25 : 0.4) * width;
    time.y = viewingSpace ? 0.32 * gap : 0.35 * height;
    time.scale = viewingSpace ? 1 : Math.min(1, width * 0.038);
    tracks.position.set(dial.x, dial.y, 0);
    tracks.scale.setScalar(dial.scale);
  }

  // One static line buffer. Only the 42 impact strengths change each frame.
  function buildTracks() {
    const segments = 192, vertices = rings * segments * 2;
    const xyz = new Float32Array(vertices * 3), ids = new Float32Array(vertices);
    let v = 0;
    radii.forEach((r, i) => {
      const gap = diameter * 0.005 / r;
      for (let j = 0; j < segments * 2; j++) {
        const angle = gap + (tau - 2 * gap) * Math.ceil(j / 2) / segments;
        xyz[v * 3] = r * Math.sin(angle);
        xyz[v * 3 + 1] = r * Math.cos(angle);
        ids[v++] = i;
      }
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(xyz, 3));
    geometry.setAttribute("ring", new BufferAttribute(ids, 1));
    const mat = new ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        strength: { value: 0 }, impact: { value: impacts },
        palette: { value: PALETTE.map(hex => new Vector3(hex >> 16, hex >> 8 & 255, hex & 255).multiplyScalar(1 / 255)) },
      },
      vertexShader: `
        attribute float ring;
        uniform float impact[${rings}], strength;
        uniform vec3 palette[4];
        varying vec4 shade;
        void main() {
          shade = vec4(palette[int(mod(ring, 4.0))], strength * (0.15 + 0.28 * impact[int(ring)]));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec4 shade;
        void main() { gl_FragColor = shade; }`,
    });
    tracks = new LineSegments(geometry, mat);
    mesh.add(tracks);

    // Moria's world clock draws two translucent discs and a white centre.
    // Reuse the moving dots' buffers so the glow follows them through transitions.
    const halos = new BufferGeometry();
    halos.setAttribute("position", posAttr);
    halos.setAttribute("color", colAttr);
    halos.setAttribute("size", sizeAttr);
    halos.setDrawRange(0, rings);
    glow = new Points(halos, new ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: {
        uPx: material.uniforms.uPx, uScore: material.uniforms.uScore,
        flare: { value: flares }, ...avoidU,
      },
      vertexShader: `
        attribute float size;
        attribute vec3 color;
        uniform float uPx, flare[${rings}];
        varying float vFlare;
        varying vec3 vColor;${AVOID}
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = avoid(projectionMatrix * mv);
          gl_PointSize = 2.6 * size * uPx / -mv.z;
          vColor = color;
          vFlare = flare[gl_VertexID];
        }`,
      fragmentShader: `
        uniform float uScore;
        varying float vFlare;
        varying vec3 vColor;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 5.2;
          if (r > 2.6) discard;
          if (r <= 1.0) {
            if (r > 0.55) discard;
            gl_FragColor = vec4(1.0, 1.0, 1.0, 0.85 * vFlare * uScore);
          } else {
            float alpha = 0.08 + 0.17 * vFlare;
            if (r <= 1.6) alpha += (1.0 - alpha) * (0.16 + 0.24 * vFlare);
            gl_FragColor = vec4(vColor, alpha * uScore);
          }
        }`,
    }));
    glow.frustumCulled = false;
    glow.renderOrder = 1;
    mesh.add(glow);
    frameScore();
  }

  const clock = [];
  let previous = [], clockCount = 0, clockText = "", morph = 1;
  // Each stroke has four dots, one in each colour. Segments run clockwise
  // from the top with the centre bar last.
  const masks = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
  const bars = [[0, 4, 1], [2, 2, 0], [2, -2, 0], [0, -4, 1], [-2, -2, 0], [-2, 2, 0], [0, 0, 1]];
  function setClock(text) {
    previous = clock.slice();
    clockCount = 2;
    let slot = 0;
    const em = diameter * 0.07;
    for (let i = 0; i < text.length; i++) {
      if (i === 2) {
        clock[slot++] = [0, em * 0.16, 1];
        clock[slot++] = [0, -em * 0.16, 1];
        continue;
      }
      const center = [-1.345, -0.595, 0, 0.595, 1.345][i];
      bars.forEach(([x, y, h], k) => {
        const on = masks[Number(text[i])] & (1 << k) ? 1 : 0;
        clockCount += 4 * on;
        for (let j = 0; j < 4; j++) {
          const offset = (j - 1.5) * 0.87;
          clock[slot++] = [(center + (x + h * offset) * 0.101) * em, (y + (1 - h) * offset) * 0.101 * em, on];
        }
      });
    }
    morph = clockText ? 0 : 1;
    clockText = text;
  }

  function scoreFrame(dt) {
    if (!tracks) buildTracks();
    const now = new Date();
    const seconds = now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000;
    for (let i = 0; i < rings; i++) {
      const turns = 110 - i, phase = seconds * turns / 3600 % 1;
      phases[i] = tau * phase;
      const secondsSinceStrike = phase * 3600 / turns;
      impacts[i] = Math.max(0, 1 - secondsSinceStrike) ** 2;
      flares[i] = Math.max(0, 1 - secondsSinceStrike / 0.7) ** 2;
    }

    const text = String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
    if (text !== clockText) setClock(text);
    morph = Math.min(1, morph + dt / 0.85);
  }

  let yaw = 0, pitch = 0, idleAngle = 0, idleSpeed = 0, orbMix = 0;
  function orbFrame(dt) {
    const ease = 1 - Math.exp(-dt * 2.6);
    const limit = delta => Math.max(-dt * 0.75, Math.min(dt * 0.75, delta * ease));
    const orb = current === F.noise;
    const active = orb && pointerActive;
    if (!detail) buildOrb();
    orbMix += (Number(orb) - orbMix) * Math.min(1, dt * 4);
    if (Math.abs(Number(orb) - orbMix) < 0.005) orbMix = Number(orb);
    material.uniforms.uOrb.value = orbMix;
    detail.visible = orbMix > 0;
    idleSpeed += ((orb && !active ? 0.055 : 0) - idleSpeed) * ease;
    if (orb) idleAngle = (idleAngle + idleSpeed * dt) % tau;
    detail.rotation.y = idleAngle;
    yaw += limit((active ? pointer.x * 0.48 : 0) - yaw);
    pitch += limit((active ? -pointer.y * 0.32 : 0) - pitch);
    if (!active && Math.abs(yaw) + Math.abs(pitch) < 0.0001) yaw = pitch = 0;
    mesh.rotation.set(pitch, yaw, 0, "YXZ");
  }

  const ALERT = new Color(0x8dff4a), CURTAIN = new Color(0x8e1f3f);
  const PINK = new Color(0xff6989), PALE = new Color(0xf0a3bc), TEAL = new Color(0x006767), MINT = new Color(0xbfd8bf), GREY = new Color(0x6f6f6f);
  const tmpC = new Color();

  // Pick the actual rendered nodes, including while the graph is turning.
  const projected = new Vector3();
  const relations = new Map();
  for (const [a, b] of VT_LINKS) {
    if (VT_NODES[a][2] === 2 && VT_NODES[b][2] === 3) relations.set(b, a);
  }
  const labels = Object.entries(VT_LABELS).map(([id, text]) => {
    const el = document.createElement("span");
    el.className = "graph-pointer";
    el.setAttribute("aria-hidden", "true");
    el.textContent = text;
    el.hidden = true;
    canvas.after(el);
    return { id: Number(id), el };
  });
  let branch = -1, screenClear = false;
  const occupied = [];
  function nodePosition(id) {
    projected.fromArray(pos, nodeDots[id] * 3).add(mesh.position).project(camera);
    projected.x = (1 + projected.x) * innerWidth / 2;
    projected.y = (1 - projected.y) * innerHeight / 2;
    return projected;
  }
  function inspectGraph(active) {
    let selected = -1, nearest = 44;
    if (!active && !occupied.length && branch < 0) return;
    if (active) {
      const x = (1 + pointer.x) * innerWidth / 2, y = (1 - pointer.y) * innerHeight / 2;
      for (let i = 0; i < nodeDots.length; i++) {
        const pt = nodePosition(i), d = Math.hypot(pt.x - x, pt.y - y);
        if (d < nearest) { nearest = d; selected = relations.get(i) ?? i; }
      }
    }
    branch = selected < 0 ? -1 : VT_NODES[selected][3];
    // Give the pointed relationship first choice of space, then its siblings.
    occupied.length = 0;
    function place(label) {
      const pt = nodePosition(label.id);
      const left = pt.x > innerWidth * (viewingSpace ? 0.5 : 0.34);
      const x = pt.x + (left ? -86 : 86);
      if (occupied.some(other => Math.abs(x - other.x) < 158 && Math.abs(pt.y - other.y) < 32)) return;
      label.x = x; label.y = pt.y;
      occupied.push(label);
      const el = label.el;
      el.hidden = false;
      el.style.left = pt.x + "px";
      el.style.top = pt.y + "px";
      el.classList.toggle("from-right", left);
      el.classList.toggle("selected", label.id === selected);
    }
    const pointed = labels.find(label => label.id === selected);
    if (pointed) place(pointed);
    for (const label of labels) {
      if (label === pointed) continue;
      if (branch >= 0 && VT_NODES[label.id][3] === branch && (!viewingSpace || !occupied.length)) place(label);
      if (!occupied.includes(label) && !label.el.hidden) label.el.hidden = true;
    }
  }

  const video = stage.querySelector(".landing-video");
  const play = document.createElement("button");
  play.className = "screen-play";
  play.type = "button";
  play.hidden = true;
  // The screen particles draw the icon. Keep a native target for clicks and focus.
  const playRadius = 6;
  const playRed = new Color(0xff0033), playWhite = new Color(0xffffff);
  play.setAttribute("aria-label", video.getAttribute("aria-label"));
  video.closest(".landing-panel").before(play);
  play.addEventListener("click", () => {
    if (!video.isConnected) return;
    const parent = video.parentElement;
    video.click();
    play.hidden = true;
    const frame = parent.querySelector("iframe");
    frame.focus({ preventScroll: true });
    frame.scrollIntoView({ block: "nearest" });
  });

  const hand = { x: 0, y: 0, weight: 0, opening: 0 };
  let preview = 0, playhead = 0;
  function stageInteraction(dt) {
    const curtain = current === F.curtain, screen = current === F.screen;
    const active = pointerActive && !overCard;
    if (current === F.vt) inspectGraph(active && formationAge > 0.55);
    if (!curtain && !screen) return;
    // Intersect the pointer with the fabric or the rotating screen plane.
    const angle = screen ? Math.sin(t * 0.3) * 0.25 : 0;
    let x = 0, y = 0;
    if (active) {
      ray.setFromCamera(pointer, camera);
      const { origin, direction } = ray.ray;
      const dx = origin.x - mesh.position.x, slope = Math.tan(angle);
      const distance = -(origin.z + dx * slope) / (direction.z + direction.x * slope);
      x = (dx + direction.x * distance) / Math.cos(angle);
      y = origin.y + direction.y * distance;
    }
    if (curtain) {
      const follow = 1 - Math.exp(-dt * 12);
      if (active) {
        hand.x += (x - hand.x) * follow;
        hand.y += (y - hand.y) * follow;
      }
      hand.weight += (Number(active) - hand.weight) * follow;
      const nearSeam = active ? Math.max(0, 1 - (x / 3.2) ** 2) : 0;
      hand.opening += (nearSeam - hand.opening) * (1 - Math.exp(-dt * 5));
    } else {
      const width = SW * S * 0.92;
      const inside = active && Math.abs(x) < width / 2 && Math.abs(y) < SH * S * 0.46;
      const visible = screenClear && video.isConnected && formationAge > 0.65 &&
        (inside || document.activeElement === play || (viewingSpace && !pointerActive));
      preview += (Number(visible) - preview) * (1 - Math.exp(-dt * 9));
      if (inside) playhead = x / width + 0.5;
      if (play.hidden === visible) play.hidden = !visible;
      if (visible) {
        projected.copy(mesh.position).project(camera);
        play.style.left = (1 + projected.x) * innerWidth / 2 + "px";
        play.style.top = (1 - projected.y) * innerHeight / 2 + "px";
        const centreY = projected.y;
        projected.copy(mesh.position);
        projected.y += playRadius * S * 0.92;
        projected.project(camera);
        play.style.width = Math.max(44, Math.round((projected.y - centreY) * innerHeight)) + "px";
      }
    }
  }

  function resetInteraction() {
    inspectGraph(false);
    play.hidden = true;
    preview = hand.weight = hand.opening = 0;
  }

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
        if (branch >= 0 && s === branch) {
          o.tint = p[5] === 4 ? PINK : PALE;
          o.tintAmt = 1; o.s *= 1.5;
          return;
        }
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
      // Crop the outer orbits like the web. Only the time needs to fit on phones.
      label: "polyrhythm", sideShift: 0, cam: [0, 0, 17.2], look: [0, 0, 0],
      at(i, t, o) {
        if (i < clockStart) {
          const ring = i % rings, moving = i < rings;
          const angle = moving ? phases[ring] : 0;
          o.x = dial.x + dial.scale * radii[ring] * Math.sin(angle);
          o.y = dial.y + dial.scale * radii[ring] * Math.cos(angle);
          o.z = moving ? 0.002 : 0.001;
          o.s = dial.scale * (moving ? 0.39 * (1 + 0.9 * flares[ring]) : 0.17 + 0.30 * impacts[ring]);
          o.tint = ringColours[ring % 4];
          o.tintAmt = 1;
          return;
        }
        const j = i - clockStart, point = clock[j];
        if (!point) {
          o.x = pos[i * 3]; o.y = pos[i * 3 + 1]; o.z = pos[i * 3 + 2];
          o.s = 0;
          return;
        }
        const from = previous[j] || point, u = morph * morph * (3 - 2 * morph);
        o.x = time.x + time.scale * (from[0] + (point[0] - from[0]) * u);
        o.y = time.y + time.scale * (from[1] + (point[1] - from[1]) * u);
        o.z = -0.04;
        o.s = 0.29 * time.scale * (from[2] + (point[2] - from[2]) * u);
        // Cycle the four colours through each digit, including sparse strokes.
        o.tint = ringColours[j % 4];
        o.tintAmt = 1;
      },
    },
    curtain: {
      label: "curtain", cam: [0, 1, 19], look: [0, 0, 0],
      at(i, t, o) {
        const gx = (i % C) / (C - 1) - 0.5, gy = Math.floor(i / C) / (C - 1) - 0.5;
        o.x = gx * 26; o.y = gy * 15;
        // Tension travels along each pleat. The rail stays pinned while the
        // two inner edges gather sideways around the hand at the seam.
        const drop = 0.5 - gy, edge = 1 - Math.abs(gx) * 2;
        const dx = o.x - hand.x, dy = o.y - hand.y;
        const tension = Math.min(1, drop * 5);
        const reach = hand.weight * tension * Math.exp(-dx * dx / 9 - dy * dy / 36);
        const wave = Math.sin(1.6 * dx + 0.7 * dy - t * 4);
        const pleat = gx * 34 + 0.8 * reach * wave;
        const fold = Math.sin(pleat);
        // Above the hand the fabric draws taut toward the rail. Below it
        // the cloth hangs free, leaving an open hem rather than a round hole.
        const pull = Math.min(1, drop / Math.max(0.15, 0.5 - hand.y / 15));
        const gather = hand.opening * edge ** 2 * tension * pull * (2.5 + 0.9 * Math.exp(-dy * dy / 10));
        o.x += Math.sign(gx) * gather + reach * (0.5 * wave + 0.18 * dx);
        o.z = fold * 0.7 + Math.sin(t * 0.9 + gx * 4) * drop * 0.8 + reach * (1.5 + 0.4 * wave);
        o.tint = CURTAIN; o.tintAmt = 0.62 - fold * 0.13 - reach * 0.16;
        o.s = 1 + 0.10 * fold + 0.12 * reach;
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
        if (preview > 0.01) {
          const dx = x - (SW - 1) / 2, dy = y - (SH - 1) / 2;
          if (dx * dx + dy * dy <= playRadius * playRadius) {
            // Gather into a disc on the same moving plane as the video.
            const triangle = dx >= -2 && dx + 1.6 * Math.abs(dy) <= 3.5;
            tmpC.lerp(triangle ? playWhite : playRed, preview);
            o.s += preview * (0.64 + 0.12 * p);
          } else if (y === SH - 3 && x >= 2 && x < SW - 2) {
            const progress = 2 + playhead * (SW - 5);
            tmpC.lerp(x <= progress ? PINK : (background.r > 0.5 ? TEAL : MINT), preview);
            o.s = 1 + preview * (x === Math.round(progress) ? 1.15 : 0.15);
          } else o.s *= 1 - 0.42 * preview;
        }
      },
    },
    noise: {
      label: "patch notes", sideShift: 0, cam: [0, 0, 26], look: [0, 0, 0],
      at(i, t, o) {
        const p = scatter[i];
        o.x = p[0]; o.y = p[1]; o.z = p[2];
        spinY(o, idleAngle);
        o.s = orbSize;
      },
    },
  };

  // Widths that depend on how many dots this device got.
  F.screen.w = SW * S * 0.92 + 1;

  // ---- Which formation is showing depends on which section is in the middle of the screen.
  let current = F.grid, side = 0.6, formationAge = 0;
  const sections = document.querySelectorAll("[data-shape]");
  // Full-width panels cover the fixed canvas. Give just these objects a viewing
  // space before their panel on narrow screens, counted as part of the chapter.
  const objects = new Set(document.querySelectorAll('#hire, .landing-more, [data-shape="score"], [data-shape="noise"], [data-shape="curtain"], [data-shape="screen"], [data-shape="vt"], [data-shape="web"]'));
  let viewingSpace = 0;
  function fitObjects(w, h) {
    viewingSpace = w < 1160 || w / h <= 1.25 ? Math.min(w * 1.12, h) : 0;
    F.vt.w = viewingSpace ? 19 : 28;
    for (const el of objects) el.style.marginTop = viewingSpace ? viewingSpace + "px" : "";
  }
  // Check the section nearest the middle of the screen after scrolling or resuming.
  let sectionDirty = true;
  const markSectionDirty = () => { sectionDirty = true; };
  const pick = () => {
    sectionDirty = false;
    const mid = innerHeight / 2;
    let best = null, bestD = Infinity;
    sections.forEach((el) => {
      const r = el.getBoundingClientRect();
      const top = r.top - (objects.has(el) ? viewingSpace : 0);
      const d = top > mid ? top - mid : r.bottom < mid ? mid - r.bottom : 0;
      if (d < bestD) { bestD = d; best = el; }
    });
    if (!best || !F[best.dataset.shape]) return;
    const next = F[best.dataset.shape];
    if (next === F.screen) {
      const rect = best.getBoundingClientRect();
      screenClear = viewingSpace ? rect.top > mid + 42 && rect.top < mid + viewingSpace - 42
        : rect.left > innerWidth * 0.35 + 115;
    }
    // Keep the shape on whichever side the text isn't.
    const cl = best.classList;
    const nextSide = cl.contains("landing-right") ? -1 : cl.contains("landing-centre") ? 0 : cl.contains("landing-hero") ? 0.6 : 1;
    if (next !== current) { resetInteraction(); formationAge = 0; }
    current = next; side = nextSide;
  };

  // ---- Pointer: dots near it get out of the way.
  const pointer = new Vector2(9, 9), ray = new Raycaster();
  let pointerActive = false, overCard = false;
  const movePointer = (e) => {
    if (e.pointerType === "touch" && current !== F.noise && current !== F.curtain && current !== F.vt) return;
    overCard = e.target !== play && !!e.target.closest?.(".landing-panel");
    pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    pointerActive = true;
  };
  const clearPointer = () => { pointerActive = false; };
  const releaseTouch = (e) => { if (e.pointerType === "touch") clearPointer(); };

  function resize() {
    const w = innerWidth, h = innerHeight;
    if (mode === "playing" || viewingSpace) fitObjects(w, h);
    renderer.setDrawingBufferSize(w, h, Math.min(devicePixelRatio, 1.5));
    camera.aspect = w / h;
    if (tracks) frameScore();
    camera.updateProjectionMatrix();
    material.uniforms.uPx.value = (h * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    markSectionDirty();
    redrawStill();
  }

  const camPos = new Vector3(0, 30, 40), camLook = new Vector3(), tv = new Vector3();
  const tint = new Color(), rgb = { r: 0, g: 0, b: 0 };
  const background = new Color(), inkBackground = new Color(), chalk = new Color(), bgNow = new Color();
  function updatePalette() {
    const useLight = document.documentElement.dataset.theme === "light";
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
      hud.textContent = `${(current === F.score ? clockStart + clockCount : current === F.noise ? orbCount : N).toLocaleString("en")} dots · ${current.label} · ${Math.round(fpsN / fpsT)} fps · purpose: none`;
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

    const score = current === F.score, orb = current === F.noise;
    const repel = pointerActive && !score && !orb && current !== F.vt && current !== F.screen && current !== F.curtain;
    if (!still) {
      formationAge += dt;
      if (score) scoreFrame(dt);
      if (orb || orbMix || yaw || pitch) orbFrame(dt);
      scoreMix += (Number(score) - scoreMix) * Math.min(1, dt * 4);
      if (Math.abs(Number(score) - scoreMix) < 0.001) scoreMix = Number(score);
      material.uniforms.uScore.value = scoreMix;
      if (tracks) {
        glow.visible = tracks.visible = scoreMix > 0.005;
        tracks.material.uniforms.strength.value = scoreMix;
      }
    }

    // Camera eases toward the formation's preferred spot, with a little pointer parallax.
    // Back the camera off until the formation's width (w) fits, so narrow screens don't clip it.
    // Formations without w (grid, curtain, noise) are meant to overflow; they just step back a little on portrait screens.
    // On wide screens the shape also slides toward the side without text, by a share (k) of the visible half-width,
    // and the fit leaves room for that slide so the shape stays on screen.
    const camLen = Math.hypot(...current.cam);
    // Expose one curved edge between the stacked cards on portrait screens.
    const portraitOrb = orb && camera.aspect < 1;
    // Frame the projected sphere without skewing it or enlarging individual dots.
    // Desktop centre (74.5%, 53.5%), left edge near 27% of the viewport.
    const frameMix = viewingSpace ? 0 : orbMix;
    const zoom = Math.min(2, 0.715 * camera.aspect);
    material.uniforms.uOrbFrame.value.set(0.49 * frameMix, -0.07 * frameMix, 1 + (zoom - 1) * frameMix);
    const k = portraitOrb ? 0.36 : camera.aspect > 1.25 && !((score || orb) && viewingSpace)
      ? Math.abs(side) * (current.sideShift ?? 0.3) : 0;
    const spread = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect; // visible half-width per unit of distance
    const back = score ? scoreBack() : current.w
      ? Math.max(1, (current.w * 0.55) / (1 - k) / spread / camLen)
      : portraitOrb ? Math.max(1.25, 0.86 / camera.aspect) : camera.aspect < 1 ? 1.6 : 1;
    const shift = Math.sign(side) * k * spread * camLen * back;
    // Thin the fog by the same amount, or a backed-off camera sees mostly fog.
    material.uniforms.uFog.value = 0.022 / back;
    ink += ((current.ink ? 1 : 0) - ink) * (still ? 1 : Math.min(1, dt * 3));
    linesMix += ((current.lines ? 1 : 0) - linesMix) * (still ? 1 : Math.min(1, dt * 1.5));
    bgNow.copy(background).lerp(inkBackground, ink);
    renderer.setClearColor(bgNow);
    bgNow.getRGB(rgb, SRGBColorSpace);
    material.uniforms.uBg.value.set(rgb.r, rgb.g, rgb.b);
    tv.set(current.cam[0] * back + (repel ? pointer.x * 1.2 : 0), current.cam[1] + (repel ? pointer.y * 0.8 : 0), current.cam[2] * back);
    camPos.lerp(tv, still ? 1 : 0.03);
    tv.set(...current.look);
    camLook.lerp(tv, still ? 1 : 0.04);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    camera.updateMatrixWorld(); // the pointer ray below needs the new orientation, not last frame's

    mesh.position.x += (shift - mesh.position.x) * (still ? 1 : 0.04);

    if (!still) stageInteraction(dt);

    // The pointer is a ray from the camera. Dots close to that ray, at any depth, get pushed off it sideways.
    let ox = 0, oy = 0, oz = 0, rx = 0, ry = 0, rz = 0;
    if (repel) {
      ray.setFromCamera(pointer, camera);
      const o = ray.ray.origin, dir = ray.ray.direction;
      ox = o.x - mesh.position.x; oy = o.y; oz = o.z; // dots live in the mesh's space
      rx = dir.x; ry = dir.y; rz = dir.z;
    }

    const lock = score || orb ? Math.max(0, (formationAge - 0.75) * 2) : 0;
    const count = score && lock >= 1 ? scoreCount : N;
    if (count < N && geo.drawRange.count !== count) scl.fill(0, count);
    geo.setDrawRange(0, count);
    for (let i = 0; i < count; i++) {
      out.rx = out.ry = out.rz = 0; out.s = 1; out.tint = null; out.tintAmt = 0;
      current.at(i, t, out);
      if (repel) {
        const vx = out.x - ox, vy = out.y - oy, vz = out.z - oz, along = vx * rx + vy * ry + vz * rz;
        const dx = vx - rx * along, dy = vy - ry * along, dz = vz - rz * along, d = Math.hypot(dx, dy, dz);
        if (d < 2.4 && d > 0.001) {
          const push = (2.4 - d) * 0.8 / d;
          out.x += dx * push; out.y += dy * push; out.z += dz * push;
          out.ry += (2.4 - d);
        }
      }
      // Ease into the formation, then lock to exact wall time or rigid object coordinates.
      const a = still ? 1 : Math.min(1, Math.max(lock, speed[i] * dt * 60)), j = i * 3;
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
        removeEventListener("pointerdown", movePointer);
        removeEventListener("pointermove", movePointer);
        removeEventListener("pointerup", releaseTouch);
        removeEventListener("pointercancel", clearPointer);
        removeEventListener("blur", clearPointer);
        document.removeEventListener("pointerleave", clearPointer);
        clearPointer();
        resetInteraction();
        hud.textContent = "";
      }
      if (next === "hidden") {
        removeEventListener("resize", resize);
        document.removeEventListener("site-theme-change", changePalette);
        return;
      }
      if (previous === "hidden") {
        updatePalette();
        resize();
        addEventListener("resize", resize);
        document.addEventListener("site-theme-change", changePalette);
      } else if (!hasFrame) {
        redrawStill();
      }
      if (next !== "playing") return;
      if (previous === "still") fitObjects(innerWidth, innerHeight);
      markSectionDirty();
      addEventListener("scroll", markSectionDirty, { passive: true });
      addEventListener("pointerdown", movePointer, { passive: true });
      addEventListener("pointermove", movePointer, { passive: true });
      addEventListener("pointerup", releaseTouch);
      addEventListener("pointercancel", clearPointer);
      addEventListener("blur", clearPointer);
      document.addEventListener("pointerleave", clearPointer);
      last = performance.now();
      fpsN = 0; fpsT = 0;
      raf = requestAnimationFrame(frame);
    },
  };
}
