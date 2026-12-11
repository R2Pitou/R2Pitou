"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const form = $("#fm");
const F = (name) => form.elements[name];
const editor = $("#editor");

const state = {
  tags: [],
  suggestedTags: [],
  heroIndex: 0,
  slugTouched: false,
  urlTouched: false,
  dateTouched: false,
  mediumDate: "",
  queue: [],      // bulk import: [{token,id,title}]
  queuePos: 0,
  config: null,
};

async function api(path, body, opts = {}) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body instanceof FormData || body === undefined ? {} : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    ...opts,
  });
  let data = {};
  try { data = await res.json(); } catch { data = { ok: false, error: `HTTP ${res.status}` }; }
  data.status = res.status;
  return data;
}

// ------------------------------------------------------------------ slug & URLs

function slugify(title) {
  return (title || "")
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/[^\x00-\x7f]/g, "")
    .replace(/['’‘`]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function syncUrls(force = false) {
  if (force) { state.slugTouched = false; state.urlTouched = false; }
  if (!state.slugTouched) F("slug").value = slugify(F("title").value);
  if (!state.urlTouched) {
    const cat = F("category").value, slug = F("slug").value;
    F("permalink").value = `/${cat}/${slug}/`;
    F("canonical_url").value = `${state.config.site_url}/${cat}/${slug}/`;
  }
}

// ------------------------------------------------------------------ tags

function tagSlug(t) {
  return t.normalize("NFC").trim().toLowerCase().replace(/['’]/g, "").replace(/[\s_]+/g, "-").replace(/-{2,}/g, "-").replace(/^-|-$/g, "");
}
function addTag(t) {
  t = tagSlug(t);
  if (t && !state.tags.includes(t)) state.tags.push(t);
  renderTags(); schedulePreview();
}
function renderTags() {
  $$(".chip", $("#chips")).forEach((c) => c.remove());
  const input = $("#tag-input");
  for (const t of state.tags) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = t;
    const x = document.createElement("button");
    x.type = "button"; x.textContent = "×"; x.title = `Remove ${t}`;
    x.onclick = () => { state.tags = state.tags.filter((v) => v !== t); renderTags(); schedulePreview(); };
    chip.append(x);
    $("#chips").insertBefore(chip, input);
  }
  const sug = $("#tag-suggest");
  sug.innerHTML = "";
  const left = state.suggestedTags.filter((t) => !state.tags.includes(tagSlug(t)));
  if (left.length) {
    sug.append("From Medium: ");
    for (const t of left) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "suggest"; b.textContent = "+ " + tagSlug(t);
      b.onclick = () => addTag(t);
      sug.append(b);
    }
  }
}
$("#tag-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === ",") {
    e.preventDefault();
    addTag(e.target.value); e.target.value = "";
  } else if (e.key === "Backspace" && !e.target.value && state.tags.length) {
    state.tags.pop(); renderTags(); schedulePreview();
  }
});
$("#tag-input").addEventListener("blur", (e) => { if (e.target.value.trim()) { addTag(e.target.value); e.target.value = ""; } });

// ------------------------------------------------------------------ paste

editor.addEventListener("paste", async (e) => {
  const html = e.clipboardData.getData("text/html");
  const text = e.clipboardData.getData("text/plain");
  const hasImage = [...e.clipboardData.items].some((i) => i.type.startsWith("image/"));
  if (!html && !text && !hasImage) return;
  e.preventDefault();
  let cleaned;
  if (!html && hasImage) {
    const file = [...e.clipboardData.items].find((i) => i.type.startsWith("image/")).getAsFile();
    const url = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
    cleaned = { html: `<p><img src="${url}" alt=""></p>`, meta: { tags: [] } };
  } else {
    cleaned = await api("/api/clean", { html, text });
  }
  editor.focus();
  if (!editor.textContent.trim() && !editor.querySelector("img")) {
    editor.innerHTML = cleaned.html;
  } else {
    document.execCommand("insertHTML", false, cleaned.html);
  }
  applyMeta(cleaned.meta || {});
  schedulePreview();
});

function applyMeta(meta) {
  if (meta.title && !F("title").value) { F("title").value = meta.title; syncUrls(); }
  if (!F("summary").value) F("summary").value = meta.subtitle || meta.first_paragraph || "";
  if (meta.tags && meta.tags.length) {
    state.suggestedTags = meta.tags;
    if (!state.tags.length) meta.tags.forEach((t) => { const s = tagSlug(t); if (s && !state.tags.includes(s)) state.tags.push(s); });
    renderTags();
  }
  if (meta.date) {
    state.mediumDate = meta.date;
    const md = $("#medium-date");
    md.hidden = false;
    md.innerHTML = "";
    md.append(`Medium date: ${meta.date} `);
    const b = document.createElement("button");
    b.type = "button"; b.className = "link"; b.textContent = "use it";
    b.onclick = () => { F("date").value = `${meta.date} 09:00:00 +0700`; state.dateTouched = true; schedulePreview(); };
    md.append(b);
  }
}

$("#clear").onclick = () => { if (confirm("Clear the article and the form?")) resetAll(); };

function resetAll() {
  editor.innerHTML = "";
  form.reset();
  F("drop_hero").checked = true;
  F("date").value = state.config.now;
  F("category").selectedIndex = 0;
  Object.assign(state, { tags: [], suggestedTags: [], heroIndex: 0, slugTouched: false, urlTouched: false, dateTouched: false, mediumDate: "" });
  $("#medium-date").hidden = true;
  renderTags(); syncUrls(); hideStatus(); schedulePreview();
}

// ------------------------------------------------------------------ preview

function payload(extra = {}) {
  return {
    html: editor.innerHTML,
    title: F("title").value, category: F("category").value, date: F("date").value,
    summary: F("summary").value, tags: state.tags, featured: F("featured").checked,
    image_alt: F("image_alt").value, medium_url: F("medium_url").value,
    slug: F("slug").value, permalink: F("permalink").value, canonical_url: F("canonical_url").value,
    hero_index: state.heroIndex, drop_hero: F("drop_hero").checked,
    ...extra,
  };
}

let previewTimer = null, previewSeq = 0;
function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(runPreview, 350);
}
async function runPreview() {
  const seq = ++previewSeq;
  const res = await api("/api/preview", payload());
  if (seq !== previewSeq) return;
  $("#preview").textContent = res.markdown || "";
  renderImages(res.images || [], res.hero_index);
}

function renderImages(images, heroIndex) {
  const box = $("#images");
  const key = JSON.stringify(images.map((i) => i.src));
  if (box.dataset.key === key) {
    $$("input", box).forEach((r) => (r.checked = Number(r.value) === (heroIndex ?? -1)));
    return;
  }
  box.dataset.key = key;
  box.innerHTML = "";
  if (!images.length) { box.innerHTML = '<span class="sub">No images in the article yet.</span>'; return; }
  const mk = (value, label, src) => {
    const l = document.createElement("label");
    const r = document.createElement("input");
    r.type = "radio"; r.name = "hero"; r.value = value; r.checked = value === (heroIndex ?? -1);
    r.onchange = () => { state.heroIndex = value; schedulePreview(); };
    l.append(r);
    if (src) { const img = document.createElement("img"); img.src = src; img.alt = ""; l.append(img); }
    l.append(label);
    box.append(l);
  };
  images.forEach((im, i) => mk(i, im.name, im.src));
  mk(-1, "no hero image", null);
}

form.addEventListener("input", (e) => {
  const n = e.target.name;
  if (n === "title" || n === "category") syncUrls();
  if (n === "slug") { state.slugTouched = true; syncUrls(); }
  if (n === "permalink" || n === "canonical_url") state.urlTouched = true;
  if (n === "date") state.dateTouched = true;
  schedulePreview();
});
form.addEventListener("change", schedulePreview);
editor.addEventListener("input", schedulePreview);
$("#reset-url").onclick = () => { syncUrls(true); schedulePreview(); };
$("#canon-medium").onclick = () => {
  const u = F("medium_url").value.trim();
  if (!u) { F("medium_url").focus(); return; }
  F("canonical_url").value = u; state.urlTouched = true; schedulePreview();
};

// ------------------------------------------------------------------ save

function showStatus(kind, title, details) {
  const s = $("#status");
  s.hidden = false;
  s.className = `status ${kind}`;
  s.textContent = title;
  if (details) { const pre = document.createElement("pre"); pre.textContent = details; s.append(pre); }
  s.scrollIntoView({ block: "nearest" });
}
function hideStatus() { $("#status").hidden = true; }

async function confirmOverwrite(list) {
  const d = $("#confirm");
  $("#confirm-list").innerHTML = "";
  list.forEach((c) => { const li = document.createElement("li"); li.textContent = c; $("#confirm-list").append(li); });
  d.showModal();
  return new Promise((r) => d.addEventListener("close", () => r(d.returnValue === "ok"), { once: true }));
}

async function save(publishToo) {
  if (!form.reportValidity()) return;
  if (!editor.textContent.trim()) { showStatus("error", "The article is empty."); return; }
  const buttons = [$("#save"), $("#save-publish")];
  buttons.forEach((b) => (b.disabled = true));
  showStatus("info", publishToo ? "Downloading images, checking, saving and publishing…" : "Downloading images, checking and saving…");
  try {
    let res = await api("/api/save", payload({ publish: publishToo }));
    if (res.needs_confirm) {
      if (!(await confirmOverwrite(res.conflicts))) { showStatus("info", "Nothing was written."); return; }
      showStatus("info", "Overwriting…");
      res = await api("/api/save", payload({ publish: publishToo, overwrite: true }));
    }
    if (!res.ok) { showStatus("error", res.error || "Failed.", res.details); return; }
    $("#preview").textContent = res.markdown;
    let msg = `Saved:\n${res.written.map((w) => "  " + w).join("\n")}\n\n${res.check}`;
    if (res.published) msg += `\n\nPublished:\n${res.git}`;
    showStatus("ok", res.published ? "Saved and published." : "Saved.", msg);
    if (state.queue.length) nextInQueue(true);
  } catch (err) {
    showStatus("error", "Request failed.", String(err));
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}
$("#save").onclick = () => save(false);
$("#save-publish").onclick = () => save(true);

// ------------------------------------------------------------------ tabs

$$(".tab").forEach((t) => (t.onclick = () => showTab(t.dataset.tab)));
function showTab(name) {
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === name));
  $$(".tab-panel").forEach((p) => (p.hidden = p.id !== `tab-${name}`));
}

// ------------------------------------------------------------------ bulk import

let bulk = null;
$("#zip").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const st = $("#bulk-status");
  st.hidden = false; st.className = "status info"; st.textContent = `Reading ${file.name}…`;
  const fd = new FormData(); fd.append("file", file);
  const res = await api("/api/import", fd);
  if (!res.ok) { st.className = "status error"; st.textContent = res.error; return; }
  bulk = res;
  st.className = "status ok";
  st.textContent = `${res.posts.length} posts found (${res.posts.filter((p) => !p.draft).length} published).`;
  renderBulk();
};
$("#bulk-drafts").onchange = renderBulk;
$("#bulk-all").onchange = (e) => $$("#bulk-rows input").forEach((c) => { if (c.dataset.draft !== "1") c.checked = e.target.checked; });

function renderBulk() {
  if (!bulk) return;
  $("#bulk-list").hidden = false;
  const tbody = $("#bulk-rows");
  tbody.innerHTML = "";
  const showDrafts = $("#bulk-drafts").checked;
  for (const p of bulk.posts) {
    if (p.draft && !showDrafts) continue;
    const tr = document.createElement("tr");
    const td = (x) => { const c = document.createElement("td"); if (x instanceof Node) c.append(x); else c.textContent = x; tr.append(c); };
    const cb = document.createElement("input");
    cb.type = "checkbox"; cb.value = p.id; cb.dataset.draft = p.draft ? "1" : "0";
    td(cb); td(p.title); td(p.date.slice(0, 10)); td(String(p.images));
    const b = document.createElement("span"); if (p.draft) { b.className = "badge"; b.textContent = "draft"; } td(b);
    tbody.append(tr);
  }
}

$("#bulk-go").onclick = () => {
  const ids = $$("#bulk-rows input:checked").map((c) => Number(c.value));
  if (!ids.length) return;
  state.queue = ids.map((id) => ({ token: bulk.token, id, title: bulk.posts[id].title }));
  state.queuePos = 0;
  loadQueued();
};

async function loadQueued() {
  const item = state.queue[state.queuePos];
  const post = await api(`/api/import/${item.token}/${item.id}`);
  resetAll();
  editor.innerHTML = post.html;
  F("title").value = post.title;
  F("date").value = post.date || state.config.now;
  F("summary").value = firstParagraph(post.html) || post.summary || "";
  F("medium_url").value = post.medium_url || "";
  state.suggestedTags = post.tags || [];
  syncUrls(); renderTags();
  $("#queue").hidden = false;
  $("#queue-label").textContent = `Import ${state.queuePos + 1} of ${state.queue.length}: ${post.title}`;
  showTab("editor");
  schedulePreview();
}

function firstParagraph(html) {
  const d = document.createElement("div");
  d.innerHTML = html;
  const p = [...d.querySelectorAll("p")].find((x) => x.textContent.trim() && !x.querySelector("img"));
  return p ? p.textContent.replace(/\s+/g, " ").trim() : "";
}

function nextInQueue(afterSave) {
  state.queuePos++;
  if (state.queuePos >= state.queue.length) {
    state.queue = [];
    $("#queue").hidden = true;
    if (afterSave) showStatus("ok", "Bulk import finished.", $("#status pre")?.textContent || "");
    return;
  }
  const last = afterSave ? $("#status pre")?.textContent || "" : "";
  loadQueued().then(() => { if (last) showStatus("ok", "Previous article saved. Next one loaded.", last); });
}
$("#queue-skip").onclick = () => nextInQueue(false);
$("#queue-stop").onclick = () => { state.queue = []; $("#queue").hidden = true; };

// ------------------------------------------------------------------ init

(async function init() {
  state.config = await api("/api/config");
  $("#repo").textContent = state.config.repo;
  const sel = F("category");
  for (const c of state.config.categories) {
    const o = document.createElement("option"); o.value = c; o.textContent = c; sel.append(o);
  }
  F("date").value = state.config.now;
  syncUrls(); renderTags(); schedulePreview();
})();
