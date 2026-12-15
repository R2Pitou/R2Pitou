// Landing page tech demo: a few thousand dots that rearrange themselves as you scroll.
// Source for /assets/landing-demo.js. Rebuild after editing (see _src/landing-demo/README.md).
import {
  WebGLRenderer, Scene, PerspectiveCamera, Points, BufferGeometry, BufferAttribute, ShaderMaterial,
  Color, Vector3, Vector2, Raycaster, DynamicDrawUsage, SRGBColorSpace,
} from "three";

const canvas = document.querySelector(".demo-canvas");
const hud = document.querySelector(".demo-hud");
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
let still = reduce; // true when nothing should animate: reduced motion, or the stop button
const small = Math.min(innerWidth, innerHeight) < 700;

let renderer;
try {
  renderer = new WebGLRenderer({ canvas, antialias: !small, powerPreference: "high-performance" });
} catch (e) {
  document.documentElement.classList.add("no-webgl");
}

if (renderer) start();

function start() {
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setClearColor(0x241526);
  renderer.setPixelRatio(Math.min(devicePixelRatio, small ? 1.5 : 2));

  const BG = 0x241526;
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
  const material = new ShaderMaterial({
    uniforms: {
      uPx: { value: 1 },                                   // pixels per world unit at distance 1
      uFog: { value: 0.022 },
      uBg: { value: new Vector3(0x24 / 255, 0x15 / 255, 0x26 / 255) }, // the page background, in sRGB
    },
    vertexShader: `
      attribute float size;
      attribute vec3 color;
      uniform float uPx;
      varying vec3 vColor;
      varying float vDepth;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vColor = color;
        vDepth = -mv.z;
        gl_PointSize = size * uPx / vDepth;
        gl_Position = projectionMatrix * mv;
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
  const spinX = (o, a) => { const c = Math.cos(a), s = Math.sin(a), y = o.y; o.y = y * c - o.z * s; o.z = y * s + o.z * c; };

  // Precomputed layouts.
  // The malware graph from the Salary Day Trojan postmortem: one infected file in the middle, five branches
  // out to small nodes, each node a little cluster of dots fanned around its branch end, like the screenshot.
  // Each entry is [x, y, z, hops from the middle, visible]. Dots the graph doesn't need sit hidden in the middle.
  const BRANCHES = [
    { at: [1.4, 5.0], nodes: 18 },   // dropped files
    { at: [-3.8, 2.8], nodes: 6 },   // bundled files
    { at: [-4.6, -2.0], nodes: 8 },  // contacted IPs
    { at: [0.2, -5.2], nodes: 10 },  // contacted domains
    { at: [3.4, -3.8], nodes: 6 },   // contacted URLs
  ];
  const graph = [];
  {
    const disc = (k, r) => { const a = k * 2.399963, d = Math.sqrt(k) * r; return [Math.cos(a) * d, Math.sin(a) * d]; };
    const node = N > 2000 ? 19 : 7, nodeR = N > 2000 ? 0.085 : 0.12; // dots per node, spacing inside a node
    const put = (x, y, hops) => { if (graph.length < N) graph.push([x, y, (Math.random() - 0.5) * 0.3, hops, 1]); };
    for (let k = 0; k < node * 3; k++) { const [x, y] = disc(k, nodeR); put(x, y, 0); }          // the infected file
    BRANCHES.forEach((b) => {
      const len = Math.hypot(...b.at), ux = b.at[0] / len, uy = b.at[1] / len, steps = Math.round(len / 0.16);
      for (let k = 1; k < steps; k++) put(b.at[0] * k / steps, b.at[1] * k / steps, k / steps);  // the line
      for (let k = 0; k < node; k++) { const [x, y] = disc(k, nodeR); put(b.at[0] + x, b.at[1] + y, 1); } // branch hub
      // Nodes fan out past the hub, in arcs facing away from the middle.
      const out = Math.atan2(uy, ux);
      for (let n = 0, row = 0, placed = 0; placed < b.nodes; row++) {
        const r = 1.0 + row * 0.75, fit = Math.max(3, Math.floor((r * 2.6) / 0.75)), count = Math.min(fit, b.nodes - placed);
        for (let m = 0; m < count; m++, placed++) {
          const a = out + (count === 1 ? 0 : (m / (count - 1) - 0.5) * 2.6);
          const cx = b.at[0] + Math.cos(a) * r, cy = b.at[1] + Math.sin(a) * r;
          for (let k = 0; k < node; k++) { const [x, y] = disc(k, nodeR); put(cx + x, cy + y, 1.2 + row * 0.2); }
        }
      }
    });
    while (graph.length < N) graph.push([0, 0, 0, 0, 0]);
  }
  // How far the infection has to travel to reach the outermost node, plus a little so it finishes.
  const graphReach = Math.max(...graph.map((p) => p[3])) + 0.05;
  const L = Math.floor(Math.cbrt(N));               // lattice side
  const scatter = Array.from({ length: N }, () => {
    const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = 5 + Math.cbrt(Math.random()) * 11;
    const q = Math.sqrt(1 - u * u);
    return [Math.cos(th) * q * r, u * r * 0.7, Math.sin(th) * q * r];
  });
  const SW = Math.round(Math.sqrt(N * 16 / 9)), SH = Math.ceil(N / SW); // 16:9 screen
  // Amphitheatre: rows of seats, more seats in the back rows.
  const seats = [];
  for (let row = 0; seats.length < N; row++) {
    const r = 3 + row * 0.62, n = Math.floor((Math.PI * r) / 0.52);
    for (let k = 0; k < n && seats.length < N; k++) {
      const a = Math.PI * (k + 0.5) / n;
      seats.push([Math.cos(a) * r, row * 0.34, -Math.sin(a) * r + 4]);
    }
  }
  // Colour rings: each colour gets its own ring.
  const ringSlot = new Uint16Array(N), ringCount = new Uint16Array(PALETTE.length);
  for (let i = 0; i < N; i++) ringSlot[i] = ringCount[colourIndex[i]]++;

  const ALERT = new Color(0x8dff4a), CURTAIN = new Color(0x8e1f3f), WHITE = new Color(0xf3ece0);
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
      label: "rabbit hole", w: 9, cam: [0, 0, 9], look: [0, 0, -12], ink: true,
      at(i, t, o) {
        // A tunnel of rings going away from you, twisting. You can see the start. Not the end.
        const per = Math.round(Math.sqrt(N)), ring = Math.floor(i / per), k = i % per;
        const a = (k / per) * Math.PI * 2 + ring * 0.22 - t * 0.6;
        const r = 3.2 + Math.sin(ring * 0.35 - t * 1.2) * 0.25;
        // A little wobble per dot, so it looks drawn by hand rather than by a lathe.
        const wob = (seed[i] - 0.5) * 0.35;
        o.x = Math.cos(a) * (r + wob); o.y = Math.sin(a) * (r + wob); o.z = 4 - ring * 0.9;
      },
    },
    graph: {
      label: "incident", w: 19, cam: [0, 0.5, 21], look: [0, 0, 0],
      at(i, t, o) {
        const p = graph[i];
        o.x = p[0]; o.y = p[1]; o.z = p[2]; o.s = p[4];
        spinY(o, Math.sin(t * 0.25) * 0.35);
        // The infection runs out from the middle along every branch, then gets cleaned up the same way. Repeat.
        const cyc = (t * 0.12) % 1, reach = graphReach;
        const infected = cyc < 0.55 ? p[3] <= (cyc / 0.55) * reach : p[3] > ((cyc - 0.55) / 0.45) * reach;
        o.tint = ALERT; o.tintAmt = infected ? 0.9 : 0;
        if (infected) o.s *= 1.3;
      },
    },
    lattice: {
      label: "boring, on purpose", w: 11, cam: [10, 7, 14], look: [0, 0, 0],
      at(i, t, o) {
        if (i >= L * L * L) { o.x = o.y = o.z = 0; o.s = 0; return; }
        o.x = ((i % L) - L / 2 + 0.5) * S; o.y = ((Math.floor(i / L) % L) - L / 2 + 0.5) * S; o.z = (Math.floor(i / L / L) - L / 2 + 0.5) * S;
        spinY(o, t * 0.12);
        o.ry = t * 0.12;
      },
    },
    seats: {
      label: "audience", w: 22, cam: [0, 9, 15], look: [0, 1, -1],
      at(i, t, o) {
        const p = seats[i];
        o.x = p[0]; o.y = p[1]; o.z = p[2];
        // A Mexican wave. Teachers love those.
        const a = Math.atan2(-(p[2] - 4), p[0]);
        o.y += Math.max(0, Math.sin(a * 2 - t * 2.4)) ** 6 * 0.9;
      },
    },
    rings: {
      label: "4 named colours", w: 18, cam: [0, 2, 24], look: [0, 0, 0],
      at(i, t, o) {
        const c = colourIndex[i], n = ringCount[c], a = ringSlot[i] * 2.399963, b = ringSlot[i] / n * Math.PI * 2;
        const R = 2.6, r = 0.55;
        o.x = (R + r * Math.cos(a)) * Math.cos(b); o.y = (R + r * Math.cos(a)) * Math.sin(b); o.z = r * Math.sin(a);
        spinX(o, t * 0.5 + c * 1.1); spinY(o, t * 0.35 + c * 1.3);
        // Four rings, one per named colour, in a loose circle, bobbing.
        const ca = (c / PALETTE.length) * Math.PI * 2 + t * 0.15;
        o.x += Math.cos(ca) * 3.8; o.y += Math.sin(ca) * 3.8 + Math.sin(t * 0.8 + c) * 0.4;
        o.ry = b;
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
  F.seats.w = 2.5 * Math.max(...seats.map((p) => Math.abs(p[0]))); // extra room: its outer ends are nearest the camera

  // ---- Which formation is showing depends on which section is in the middle of the screen.
  let current = F.grid, side = 0.6;
  const sections = document.querySelectorAll("[data-shape]");
  // The section nearest the middle of the screen wins. Checked on scroll, at most once a frame,
  // so jumping straight to an anchor or landing between two sections still picks the right one.
  let queued = false;
  const pick = () => {
    queued = false;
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
    const nextSide = cl.contains("demo-right") ? -1 : cl.contains("demo-centre") ? 0 : cl.contains("demo-hero") ? 0.6 : 1;
    if (next === current && nextSide === side) return;
    current = next; side = nextSide;
    if (still) frame();
  };
  const watch = () => { if (!queued) { queued = true; requestAnimationFrame(pick); } };
  addEventListener("scroll", watch, { passive: true });

  // ---- Pointer: dots near it get out of the way.
  const pointer = new Vector2(9, 9), ray = new Raycaster();
  let pointerActive = false;
  addEventListener("pointermove", (e) => {
    pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    pointerActive = true;
  }, { passive: true });
  document.addEventListener("pointerleave", () => { pointerActive = false; });

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    material.uniforms.uPx.value = (h * renderer.getPixelRatio()) / (2 * Math.tan((camera.fov * Math.PI) / 360));
    if (still) frame();
  }
  addEventListener("resize", () => { resize(); watch(); });

  const camPos = new Vector3(0, 30, 40), camLook = new Vector3(), tv = new Vector3();
  const tint = new Color(), rgb = { r: 0, g: 0, b: 0 };
  // Ink mode (the rabbit hole): the page goes black and the dots go white, like the Executive Dysfunction comic.
  const PURPLE = new Color(0x241526), BLACK = new Color(0x000000), PAPER = new Color(0xffffff), bgNow = new Color();
  let ink = 0;
  let raf = 0, t = 0, last = performance.now(), fpsT = 0, fpsN = 0, fps = 60;

  function frame(now = performance.now()) {
    const raw = (now - last) / 1000, dt = Math.min(raw, 0.05); // capped for animation, raw for the fps readout
    last = now;
    if (!still) t += dt;

    // Camera eases toward the formation's preferred spot, with a little pointer parallax.
    // Back the camera off until the formation's width (w) fits, so narrow screens don't clip it.
    // Formations without w (grid, curtain, noise) are meant to overflow; they just step back a little on portrait screens.
    // On wide screens the shape also slides toward the side without text, by a share (k) of the visible half-width,
    // and the fit leaves room for that slide so the shape stays on screen.
    const camLen = Math.hypot(...current.cam);
    const k = camera.aspect > 1.25 ? Math.abs(side) * 0.3 : 0;
    const spread = Math.tan((camera.fov * Math.PI) / 360) * camera.aspect; // visible half-width per unit of distance
    const back = current.w
      ? Math.max(1, (current.w * 0.55) / (1 - k) / spread / camLen)
      : camera.aspect < 1 ? 1.6 : 1;
    const shift = Math.sign(side) * k * spread * camLen * back;
    // Thin the fog by the same amount, or a backed-off camera sees mostly fog.
    material.uniforms.uFog.value = 0.022 / back;
    ink = still ? (current.ink ? 1 : 0) : ink + ((current.ink ? 1 : 0) - ink) * Math.min(1, dt * 3);
    bgNow.copy(PURPLE).lerp(BLACK, ink);
    renderer.setClearColor(bgNow);
    bgNow.getRGB(rgb, SRGBColorSpace);
    material.uniforms.uBg.value.set(rgb.r, rgb.g, rgb.b);
    tv.set(current.cam[0] * back + (pointerActive ? pointer.x * 1.2 : 0), current.cam[1] + (pointerActive ? pointer.y * 0.8 : 0), current.cam[2] * back);
    still ? camPos.copy(tv) : camPos.lerp(tv, 0.03);
    tv.set(...current.look);
    still ? camLook.copy(tv) : camLook.lerp(tv, 0.04);
    camera.position.copy(camPos);
    camera.lookAt(camLook);

    mesh.position.x = still ? shift : mesh.position.x + (shift - mesh.position.x) * 0.04;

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
      if (out.tint) tint.copy(base[i]).lerp(out.tint, out.tintAmt); else tint.copy(base[i]);
      if (ink > 0.001) tint.lerp(PAPER, ink);
      tint.getRGB(rgb, SRGBColorSpace);
      colAttr.array[j] = rgb.r; colAttr.array[j + 1] = rgb.g; colAttr.array[j + 2] = rgb.b;
    }
    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    renderer.render(scene, camera);

    if (hud) {
      fpsN++; fpsT += raw;
      if (fpsT > 0.5) { fps = Math.round(fpsN / fpsT); fpsN = 0; fpsT = 0;
        hud.textContent = `${N.toLocaleString("en")} dots · ${current.label}${still ? "" : ` · ${fps} fps`} · purpose: none`;
      }
    }
    if (!still) raf = requestAnimationFrame(frame);
  }

  resize();
  document.documentElement.classList.add("has-demo");
  pick(); // someone may arrive mid-page, from a #link or a reload
  if (reduce && hud) hud.textContent = `${N.toLocaleString("en")} dots · holding still, as requested`;

  // A button to stop the dots, for anyone who finds them distracting. Starts as "stopped" if the OS asks for less motion.
  const toggle = document.querySelector(".demo-toggle");
  const label = () => {
    toggle.textContent = still ? "Start the dots" : "Stop the dots";
    toggle.setAttribute("aria-pressed", String(still));
  };
  if (toggle) {
    toggle.hidden = false;
    label();
    toggle.addEventListener("click", () => {
      still = !still;
      cancelAnimationFrame(raf); // never leave a second loop running
      label();
      if (hud && still) hud.textContent = `${N.toLocaleString("en")} dots · stopped`;
      last = performance.now();
      frame();
    });
  }
  frame();
}
