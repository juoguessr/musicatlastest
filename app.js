/* GlobalSound — globe collaboratif des musiques du monde */
const CFG = window.MUSICMAPS_CONFIG || {};
const hasHf = Boolean(CFG.hfApiUrl);
const db = !hasHf && CFG.url && CFG.key ? supabase.createClient(CFG.url, CFG.key) : null;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hfHeaders = () => (CFG.anonKey ? { apikey: CFG.anonKey, Authorization: `Bearer ${CFG.anonKey}` } : {});

/* ---------- Storage (Hugging Face Dataset, cloud DB, or local fallback) ---------- */
const LOCAL_KEY = "musicmaps_tracks";
const store = {
  async all() {
    if (hasHf) {
      const r = await fetch(CFG.hfApiUrl, { headers: hfHeaders() });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      return j.tracks || [];
    }
    if (!db) return JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]");
    const out = []; let from = 0;
    for (;;) {
      const { data, error } = await db.from("tracks").select("*").range(from, from + 999);
      if (error) throw error;
      out.push(...data); if (data.length < 1000) break; from += 1000;
    }
    return out;
  },
  async upload(file) {
    if (!db) throw new Error("l’envoi de fichiers nécessite un espace de stockage configuré (voir README).");
    const ext = (file.name.split(".").pop() || "mp3").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5);
    const path = `${new Date().getFullYear()}/${crypto.randomUUID()}.${ext}`;
    const { error } = await db.storage.from("audio").upload(path, file, { contentType: file.type || "audio/mpeg", upsert: false });
    if (error) throw error;
    return db.storage.from("audio").getPublicUrl(path).data.publicUrl;
  },
  async add(row, file) {
    if (hasHf) {
      let r;
      if (file) {
        const fd = new FormData();
        fd.append("track", JSON.stringify(row));
        fd.append("file", file, file.name);
        r = await fetch(CFG.hfApiUrl, { method: "POST", headers: hfHeaders(), body: fd });
      } else {
        r = await fetch(CFG.hfApiUrl, { method: "POST", headers: { ...hfHeaders(), "Content-Type": "application/json" }, body: JSON.stringify({ track: row }) });
      }
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      return j.track;
    }
    if (!db) { const all = await this.all(); row.id = crypto.randomUUID(); row.created_at = new Date().toISOString(); all.push(row); localStorage.setItem(LOCAL_KEY, JSON.stringify(all)); return row; }
    if (file) { row.source_url = await this.upload(file); row.metadata.file = { name: file.name.slice(0, 200), size: file.size, type: file.type }; }
    const { data, error } = await db.from("tracks").insert(row).select().single();
    if (error) throw error; return data;
  },
};

/* ---------- Link parsing & metadata ---------- */
function parseLink(url) {
  let u; try { u = new URL(url.trim()); } catch { return null; }
  const h = u.hostname.replace(/^www\.|^m\./, "");
  if (h === "ytify.pp.ua") { const id = (u.pathname.match(/\/([\w-]{11})(?:\/|$)/) || [])[1] || u.searchParams.get("v"); return { platform: "ytify", embed_id: id || null, url: u.href }; }
  if (/(^|\.)youtube\.com$|^youtu\.be$/.test(h)) {
    const id = h === "youtu.be" ? u.pathname.slice(1) : u.searchParams.get("v") || (u.pathname.match(/\/(embed|shorts|live)\/([\w-]{11})/) || [])[2];
    return id ? { platform: h.startsWith("music.") ? "youtube_music" : "youtube", embed_id: id.slice(0, 11), url: u.href } : null;
  }
  if (h === "open.spotify.com") { const m = u.pathname.match(/\/(track|album|playlist)\/(\w+)/); return m ? { platform: "spotify", embed_id: m[1] + "/" + m[2], url: u.href } : null; }
  if (h.endsWith("soundcloud.com")) return { platform: "soundcloud", embed_id: null, url: u.href };
  if (h.endsWith("deezer.com")) { const m = u.pathname.match(/track\/(\d+)/); return { platform: "deezer", embed_id: m ? m[1] : null, url: u.href }; }
  if (h.endsWith("bandcamp.com")) return { platform: "bandcamp", embed_id: null, embed_kind: u.pathname.includes("/album/") ? "album" : "track", url: u.href };
  if (h.endsWith("music.apple.com")) return { platform: "apple_music", embed_id: u.pathname, url: u.href };
  return { platform: "other", embed_id: null, url: u.href };
}

async function oembed(url) {
  if (CFG.metadataApiUrl && /ytify\.pp\.ua|youtube\.com|youtu\.be|soundcloud\.com|bandcamp\.com/.test(url)) {
    try { const r = await fetch(CFG.metadataApiUrl + "?url=" + encodeURIComponent(url), { headers: hfHeaders() }); const j = await r.json(); if (j.metadata) return { ...j.metadata, warning: r.ok ? "" : j.error }; } catch {}
  }
  if (/youtube\.com|youtu\.be/.test(url)) { try { const r = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(url)); if (r.ok) { const j = await r.json(); j.provider_name = j.provider_name || "YouTube"; return j; } } catch {} }
  try { const r = await fetch("https://noembed.com/embed?url=" + encodeURIComponent(url)); const j = await r.json(); return j.error ? null : j; } catch { return null; }
}
function splitTitle(raw, author) {
  let title = (raw || "").replace(/\s*[\(\[](official|clip|lyric|audio|video|music video|hd|4k)[^\)\]]*[\)\]]/gi, "").trim();
  let artist = (author || "").replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim();
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m && (!author || /topic|vevo/i.test(author) || m[1].toLowerCase().includes(artist.toLowerCase().slice(0, 4)))) { artist = m[1].trim(); title = m[2].trim(); }
  return { title, artist };
}

async function musicbrainz(url) {
  const m = url.match(/musicbrainz\.org\/(recording|release|release-group)\/([0-9a-f-]{36})/i);
  if (!m) return null;
  const [_, kind, id] = m;
  const inc = kind === "recording" ? "artist-credits+releases+genres+tags+url-rels+isrcs" : kind === "release" ? "artist-credits+genres+tags+release-groups+url-rels" : "artist-credits+genres+tags+url-rels";
  const r = await fetch(`https://musicbrainz.org/ws/2/${kind}/${id}?inc=${inc}&fmt=json`, { headers: { Accept: "application/json" } });
  if (!r.ok) return null;
  const j = await r.json();
  const artist = (j["artist-credit"] || []).map((a) => a.name + (a.joinphrase || "")).join("").trim();
  const date = j["first-release-date"] || j.date || (j.releases || []).map((x) => x.date).filter(Boolean).sort()[0] || "";
  const genres = [...(j.genres || []), ...(j.tags || [])].sort((a, b) => b.count - a.count).map((g) => g.name);
  const links = (j.relations || []).map((x) => x.url && x.url.resource).filter(Boolean);
  return { kind, id, title: j.title, artist, year: date ? +date.slice(0, 4) : null, date, genres: [...new Set(genres)].slice(0, 6), links, isrcs: j.isrcs || [], length_ms: j.length || null, releases: (j.releases || []).slice(0, 5).map((x) => ({ id: x.id, title: x.title, date: x.date, country: x.country })) };
}

/* ---------- Player ---------- */
let ytPlayer = null, ytReady = null, queue = [], qi = -1;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res) => { window.onYouTubeIframeAPIReady = res; const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s); });
  return ytReady;
}
function embedSrc(t, autoplay = true) {
  const a = autoplay ? 1 : 0;
  switch (t.platform) {
    case "spotify": return `https://open.spotify.com/embed/${t.embed_id}`;
    case "soundcloud": return `https://w.soundcloud.com/player/?url=${encodeURIComponent(t.source_url)}&auto_play=${!!a}&visual=true`;
    case "deezer": return t.embed_id ? `https://widget.deezer.com/widget/dark/track/${t.embed_id}?autoplay=${!!a}` : null;
    case "apple_music": return `https://embed.music.apple.com${t.embed_id}`;
    case "youtube": case "youtube_music": return `https://www.youtube.com/embed/${t.embed_id}?autoplay=${a}`;
    case "bandcamp": return /^\d+$/.test(String(t.embed_id || "")) ? `https://bandcamp.com/EmbeddedPlayer/${t.embed_kind === "album" ? "album" : "track"}=${t.embed_id}/size=large/bgcol=14110f/linkcol=e2572b/tracklist=false/artwork=small/transparent=true/` : null;
  }
  return null;
}
async function play(list, i = 0) {
  queue = list; qi = i; const t = queue[qi]; if (!t) return;
  $("#player").hidden = false;
  $("#nowWhere").textContent = [t.subdivision_name, t.country_name].filter(Boolean).join(" · ");
  $("#nowTitle").textContent = `${t.title} — ${t.artist}`;
  $("#nowMeta").innerHTML = `${t.year} · ${esc((t.genres || []).join(", "))} · <a href="${esc(t.source_url)}" target="_blank" rel="noopener">source</a>${t.musicbrainz_url ? ` · <a href="${esc(t.musicbrainz_url)}" target="_blank" rel="noopener">MusicBrainz</a>` : ""} · ${qi + 1}/${queue.length}`;
  const box = $("#embed"); const audio = $("#audio");
  if (t.platform === "audio") {
    if (ytPlayer) { ytPlayer.destroy(); ytPlayer = null; } box.innerHTML = "";
    audio.hidden = false; audio.controls = true;
    const proxyUrl = hasHf && t.audio_path ? `${CFG.hfApiUrl}?audio=${encodeURIComponent(t.audio_path)}` : null;
    audio.onerror = proxyUrl ? () => { audio.onerror = null; audio.src = proxyUrl; audio.play().catch(() => {}); } : null;
    audio.src = t.source_url || proxyUrl || "";
    audio.play().catch(() => {});
    const dl = $("#downloadAudio"); if (dl && proxyUrl) { dl.href = proxyUrl + "&download=1"; dl.hidden = false; }
    setSession(t); return;
  }
  audio.pause(); audio.removeAttribute("src"); audio.hidden = true;
  if ($("#downloadAudio")) $("#downloadAudio").hidden = true;
  setSession(t);
  if (t.platform === "ytify" && !t.embed_id) { if (ytPlayer) { ytPlayer.destroy(); ytPlayer = null; } const th = t.metadata && t.metadata.oembed && t.metadata.oembed.thumbnail; box.innerHTML = `<div class="source-card">${th ? `<img src="${esc(th)}" alt="" />` : ""}<div><strong>${esc(t.title)}</strong><small>Lecture sur ytify</small><a href="${esc(t.source_url)}" target="_blank" rel="noopener">Ouvrir dans ytify ↗</a></div></div>`; return; }
  if (t.platform === "youtube" || t.platform === "youtube_music" || t.platform === "ytify") {
    await loadYT();
    if (!ytPlayer) { box.innerHTML = '<div id="yt"></div>';
      ytPlayer = new YT.Player("yt", { videoId: t.embed_id, playerVars: { autoplay: 1, playsinline: 1 }, events: { onStateChange: (e) => { if (e.data === 0) next(); }, onError: () => next() } });
    } else ytPlayer.loadVideoById(t.embed_id);
  } else {
    if (ytPlayer) { ytPlayer.destroy(); ytPlayer = null; }
    const src = embedSrc(t);
    box.innerHTML = src ? `<iframe src="${esc(src)}" allow="autoplay; encrypted-media; clipboard-write" loading="lazy"></iframe>` : `<a class="ghost" href="${esc(t.source_url)}" target="_blank" rel="noopener">Ouvrir ↗</a>`;
  }
}
const next = () => qi < queue.length - 1 && play(queue, qi + 1);
const prev = () => qi > 0 && play(queue, qi - 1);
$("#audio").addEventListener("ended", next);
function setSession(t) {
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: ["GlobalSound", t.country_name].filter(Boolean).join(" · ") });
  navigator.mediaSession.setActionHandler("nexttrack", next);
  navigator.mediaSession.setActionHandler("previoustrack", prev);
}
$("#next").onclick = next;
$("#prev").onclick = prev;
$("#toggle").onclick = () => { const a = $("#audio"); if (a.src && !a.hidden) { a.paused ? a.play() : a.pause(); return; } if (!ytPlayer) return; ytPlayer.getPlayerState() === 1 ? ytPlayer.pauseVideo() : ytPlayer.playVideo(); };
$("#hidePlayer").onclick = () => { if (ytPlayer) { ytPlayer.destroy(); ytPlayer = null; } $("#embed").innerHTML = ""; const a = $("#audio"); a.pause(); a.removeAttribute("src"); a.hidden = true; $("#player").hidden = true; };
$("#audioFile").addEventListener("change", (e) => { const f = e.target.files[0]; $("#rightsRow").hidden = !f; if (f && !$("#title").value) $("#title").value = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim(); });

/* ---------- Globe ---------- */
const svg = d3.select("#globe"), tip = $("#tip");
const proj = d3.geoOrthographic().precision(0.4).clipAngle(90);
const path = d3.geoPath(proj);
const gSphere = svg.append("path").attr("class", "sphere");
const gGrat = svg.append("path").attr("class", "grat");
const gCountries = svg.append("g"), gSubs = svg.append("g");
let countries = [], subdivs = null, tracks = [], sel = null, selSub = null, baseScale = 1, zoom = 1;
const counts = new Map(); // country_code -> n
const codeOf = (f) => String(f.id ?? f.properties.name);

function size() {
  const r = $("#globeWrap").getBoundingClientRect();
  svg.attr("viewBox", `0 0 ${r.width} ${r.height}`);
  baseScale = Math.min(r.width, r.height) / 2.15;
  proj.translate([r.width / 2, r.height / 2]).scale(baseScale * zoom);
  redraw();
}
function fillFor(f) { const n = counts.get(codeOf(f)) || 0; return n >= 5 ? "#d39a3a" : n >= 1 ? "#8a6a3c" : "#3b332b"; }
function redraw() {
  gSphere.attr("d", path({ type: "Sphere" }));
  gGrat.attr("d", path(d3.geoGraticule10()));
  gCountries.selectAll("path").attr("d", path);
  gSubs.selectAll("path").attr("d", path);
}
function paint() { gCountries.selectAll("path").attr("fill", fillFor).classed("sel", (f) => sel && codeOf(f) === codeOf(sel)); }

function showTip(e, txt) { const r = $("#globeWrap").getBoundingClientRect(); tip.style.display = "block"; tip.style.left = e.clientX - r.left + 12 + "px"; tip.style.top = e.clientY - r.top + 12 + "px"; tip.textContent = txt; }
function hideTip() { tip.style.display = "none"; }

async function init() {
  const topo = await d3.json("https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json");
  countries = topojson.feature(topo, topo.objects.countries).features.filter((f) => f.properties.name !== "Antarctica" || true);
  gCountries.selectAll("path").data(countries).join("path").attr("class", "country")
    .on("mousemove", (e, f) => showTip(e, `${f.properties.name} · ${counts.get(codeOf(f)) || 0} morceau(x)`))
    .on("mouseleave", hideTip).on("click", (e, f) => { if (!dragged) selectCountry(f); });
  $("#countryList").innerHTML = countries.map((f) => `<option value="${esc(f.properties.name)}">`).sort().join("");
  size(); window.addEventListener("resize", size);
  proj.rotate([-10, -25]); redraw();
  await refresh();
  spin();
}

/* drag rotate + wheel zoom */
let dragged = false, spinning = true;
svg.call(d3.drag().on("start", () => { dragged = false; spinning = false; })
  .on("drag", (e) => { dragged = true; const r = proj.rotate(), k = 75 / proj.scale(); proj.rotate([r[0] + e.dx * k, Math.max(-90, Math.min(90, r[1] - e.dy * k))]); redraw(); })
  .on("end", () => setTimeout(() => (dragged = false), 0)));
$("#globeWrap").addEventListener("wheel", (e) => { e.preventDefault(); spinning = false; const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 100 : 1); zoom = Math.max(0.7, Math.min(14, zoom * Math.exp(-dy * 0.0015))); proj.scale(baseScale * zoom); redraw(); }, { passive: false });
function spin() { if (spinning) { const r = proj.rotate(); proj.rotate([r[0] + 0.12, r[1]]); redraw(); } requestAnimationFrame(spin); }

function flyTo(f) {
  const [lon, lat] = d3.geoCentroid(f); const from = proj.rotate(), to = [-lon, -lat];
  const area = d3.geoArea(f); const targetZoom = Math.max(1, Math.min(8, 0.35 / Math.sqrt(area + 1e-4)));
  const z0 = zoom; spinning = false;
  d3.transition().duration(900).tween("rot", () => { const ir = d3.interpolate(from, to); return (t) => { proj.rotate(ir(t)); zoom = z0 + (targetZoom - z0) * t; proj.scale(baseScale * zoom); redraw(); }; });
}

/* subdivisions (Natural Earth admin-1, 1:10m, loaded on demand) */
async function loadSubdivs() {
  if (subdivs) return subdivs;
  $("#stats").textContent = "Chargement des subdivisions…";
  const gj = await d3.json("https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_50m_admin_1_states_provinces.geojson");
  subdivs = gj.features; updateStats(); return subdivs;
}
async function drawSubdivs() {
  gSubs.selectAll("path").remove();
  if (!$("#subdiv").checked || !sel) return [];
  const all = await loadSubdivs();
  const name = sel.properties.name;
  const mine = all.filter((s) => s.properties.admin === name || s.properties.geonunit === name || d3.geoContains(sel, d3.geoCentroid(s)));
  gSubs.selectAll("path").data(mine).join("path").attr("class", "sub").attr("d", path)
    .on("mousemove", (e, s) => showTip(e, s.properties.name))
    .on("mouseleave", hideTip).on("click", (e, s) => { if (dragged) return; selSub = selSub && selSub.properties.adm1_code === s.properties.adm1_code ? null : s; gSubs.selectAll("path").classed("sel", (x) => selSub && x.properties.adm1_code === selSub.properties.adm1_code); renderPanel(); });
  return mine;
}
$("#subdiv").onchange = async () => { await drawSubdivs(); fillSubdivSelect(); };

/* ---------- Data & panel ---------- */
async function refresh() {
  try { tracks = await store.all(); } catch (e) { console.error(e); tracks = []; }
  counts.clear(); tracks.forEach((t) => counts.set(t.country_code, (counts.get(t.country_code) || 0) + 1));
  paint(); updateStats(); if (sel) renderPanel();
}
function updateStats() { $("#stats").textContent = `${tracks.length} morceaux · ${counts.size} pays${hasHf ? " · Hugging Face" : db ? "" : " · stockage local (aucune base configurée)"}`; }

async function selectCountry(f) {
  sel = f; selSub = null; paint(); flyTo(f);
  $("#panel").classList.remove("closed"); $("#pKicker").textContent = "Pays"; $("#pTitle").textContent = f.properties.name;
  setTimeout(size, 0); renderPanel();
  await drawSubdivs(); fillSubdivSelect();
}
function fillSubdivSelect() {
  const opts = gSubs.selectAll("path").data().map((s) => `<option value="${esc(s.properties.adm1_code)}">${esc(s.properties.name)}</option>`).sort();
  $("#subdivSel").innerHTML = `<option value="">— tout le pays —</option>` + opts.join("");
  if (selSub) $("#subdivSel").value = selSub.properties.adm1_code;
  $("#subdivRow").style.display = opts.length ? "" : "none";
}
function filtered() {
  const from = +$("#fFrom").value || -Infinity, to = +$("#fTo").value || Infinity, g = $("#fGenre").value, ord = $("#fOrder").value;
  return tracks.filter((t) => t.country_code === codeOf(sel) && (!selSub || t.subdivision_code === selSub.properties.adm1_code) && t.year >= from && t.year <= to && (!g || (t.genres || []).includes(g)))
    .sort((a, b) => (ord === "asc" ? a.year - b.year : b.year - a.year));
}
function renderPanel() {
  if (!sel) return;
  $("#pKicker").textContent = selSub ? `Subdivision · ${sel.properties.name}` : "Pays";
  $("#pTitle").textContent = selSub ? selSub.properties.name : sel.properties.name;
  const here = tracks.filter((t) => t.country_code === codeOf(sel));
  const genres = [...new Set(here.flatMap((t) => t.genres || []))].sort();
  const cur = $("#fGenre").value;
  $("#fGenre").innerHTML = `<option value="">tous</option>` + genres.map((g) => `<option${g === cur ? " selected" : ""}>${esc(g)}</option>`).join("");
  const list = filtered();
  $("#trackList").innerHTML = list.map((t, i) => `<li data-i="${i}"><span class="yr">${t.year}</span><span><div class="t">${esc(t.title)}</div><div class="a">${esc(t.artist)}${t.subdivision_name ? " · " + esc(t.subdivision_name) : ""}</div><div class="g">${esc((t.genres || []).join(" · "))}</div></span><span class="pf">${esc(t.platform.replace("_", " "))}</span></li>`).join("");
  $("#trackList").querySelectorAll("li").forEach((li) => (li.onclick = () => play(list, +li.dataset.i)));
  $("#empty").style.display = list.length ? "none" : "";
}
["#fFrom", "#fTo", "#fGenre", "#fOrder"].forEach((s) => ($(s).oninput = renderPanel));
$("#playRandom").onclick = () => { const l = filtered(); if (!l.length) return; const sh = d3.shuffle(l.slice()); play(sh, 0); };
$("#playAll").onclick = () => { const l = filtered(); if (l.length) play(l, 0); };
$("#closePanel").onclick = () => { $("#panel").classList.add("closed"); sel = null; selSub = null; gSubs.selectAll("path").remove(); paint(); setTimeout(size, 0); };
document.querySelectorAll(".tabs button").forEach((b) => (b.onclick = () => { document.querySelectorAll(".tabs button").forEach((x) => x.classList.toggle("on", x === b)); $("#tab-listen").hidden = b.dataset.tab !== "listen"; $("#tab-add").hidden = b.dataset.tab !== "add"; }));
$("#search").onchange = (e) => { const f = countries.find((c) => c.properties.name.toLowerCase() === e.target.value.toLowerCase()); if (f) selectCountry(f); };
$("#randomCountry").onclick = () => { const withMusic = countries.filter((c) => counts.get(codeOf(c))); const pool = withMusic.length && Math.random() < 0.7 ? withMusic : countries; selectCountry(pool[Math.floor(Math.random() * pool.length)]); };

/* ---------- Add form: auto metadata ---------- */
let meta = { oembed: null, mb: null, link: null };
const setIf = (id, v) => { if (v && !$(id).value) $(id).value = v; };
async function onSource() {
  const v = $("#srcUrl").value; meta.link = parseLink(v); meta.oembed = null; $("#preview").innerHTML = "";
  if (!meta.link) { if (v) $("#metaStatus").textContent = "Lien non reconnu."; return; }
  $("#metaStatus").textContent = "Lecture des infos du morceau…";
  const o = await oembed(meta.link.url.replace("music.youtube.com", "www.youtube.com"));
  meta.oembed = o; if (o && o.embed_id && meta.link) meta.link.embed_id = o.embed_id; if (o && o.embed_kind && meta.link) meta.link.embed_kind = o.embed_kind; if (o && o.year && !$("#year").value) $("#year").value = o.year;
  if (o) { const { title, artist } = splitTitle(o.title, o.author_name); setIf("#title", title); setIf("#artist", artist); }
  const src = embedSrc({ ...meta.link, source_url: meta.link.url }, false);
  if (src) $("#preview").innerHTML = `<iframe src="${esc(src)}" height="${meta.link.platform === "spotify" ? 80 : 160}" allow="encrypted-media"></iframe>`;
  $("#metaStatus").textContent = o ? `Trouvé : « ${o.title} » (${o.provider_name}). Vérifiez et complétez.` : `Plateforme : ${meta.link.platform}. Infos non trouvées automatiquement, remplissez-les.`;
}
async function onMB() {
  const v = $("#mbUrl").value.trim(); meta.mb = null; if (!v) return;
  $("#metaStatus").textContent = "Lecture de MusicBrainz…";
  try { meta.mb = await musicbrainz(v); } catch { meta.mb = null; }
  if (!meta.mb) { $("#metaStatus").textContent = "Lien MusicBrainz non reconnu (recording, release ou release-group)."; return; }
  const m = meta.mb; $("#title").value = m.title || $("#title").value; $("#artist").value = m.artist || $("#artist").value;
  if (m.year) $("#year").value = m.year; if (m.genres.length && !$("#genres").value) $("#genres").value = m.genres.join(", ");
  if (!$("#srcUrl").value) { const yt = m.links.find((l) => /youtube|youtu\.be|spotify|soundcloud|deezer|bandcamp/.test(l)); if (yt) { $("#srcUrl").value = yt; onSource(); } }
  $("#metaStatus").textContent = `MusicBrainz : ${m.title} — ${m.artist}${m.date ? " (" + m.date + ")" : ""}${m.genres.length ? " · " + m.genres.join(", ") : ""}`;
}
$("#srcUrl").addEventListener("change", onSource); $("#srcUrl").addEventListener("paste", () => setTimeout(onSource, 0));
$("#mbUrl").addEventListener("change", onMB); $("#mbUrl").addEventListener("paste", () => setTimeout(onMB, 0));

$("#addForm").onsubmit = async (e) => {
  e.preventDefault(); if (!sel) return;
  const fd = new FormData(e.target); const file = $("#audioFile").files[0];
  const msg = $("#formMsg");
  let link = null;
  if (file) {
    if (file.size > 25 * 1024 * 1024) { msg.textContent = "Fichier trop lourd (25 Mo maximum)."; return; }
    if (!/^audio\//.test(file.type)) { msg.textContent = "Ce fichier n’est pas un fichier audio."; return; }
    if (!$("#rights").checked) { msg.textContent = "Confirmez que vous avez le droit de partager ce fichier."; return; }
  } else {
    link = parseLink(fd.get("source_url") || "");
    if (!link) { msg.textContent = "Ajoutez un lien valide ou un fichier audio."; return; }
  }
  const year = +fd.get("year"); if (!(year >= 1000 && year <= 2100)) { msg.textContent = "Année invalide."; return; }
  const genres = String(fd.get("genres")).split(",").map((g) => g.trim().toLowerCase()).filter(Boolean).slice(0, 8);
  if (!genres.length) { msg.textContent = "Indiquez au moins un genre."; return; }
  const subCode = fd.get("subdivision"); const sub = subCode ? gSubs.selectAll("path").data().find((s) => s.properties.adm1_code === subCode) : null;
  const row = {
    country_code: codeOf(sel), country_name: sel.properties.name,
    subdivision_code: sub ? sub.properties.adm1_code : null, subdivision_name: sub ? sub.properties.name : null,
    title: String(fd.get("title")).trim().slice(0, 300), artist: String(fd.get("artist")).trim().slice(0, 300), year, genres,
    language: String(fd.get("language") || "").trim() || null,
    source_url: link ? link.url : "", platform: link ? link.platform : "audio", embed_id: link ? (meta.link && meta.link.embed_id) || link.embed_id : null, embed_kind: link ? (meta.link && meta.link.embed_kind) || link.embed_kind || null : null,
    musicbrainz_url: String(fd.get("musicbrainz_url") || "").trim() || null, musicbrainz_id: meta.mb ? meta.mb.id : null,
    metadata: { oembed: meta.oembed ? { title: meta.oembed.title, author: meta.oembed.author_name, provider: meta.oembed.provider_name, thumbnail: meta.oembed.thumbnail_url } : null, musicbrainz: meta.mb },
    added_by: String(fd.get("added_by") || "").trim().slice(0, 60) || null,
  };
  msg.textContent = file ? "Envoi du fichier audio vers Hugging Face…" : "Publication…";
  try { await store.add(row, file); msg.textContent = "Merci ! Le morceau est sur la carte."; e.target.reset(); $("#preview").innerHTML = ""; $("#rightsRow").hidden = true; $("#metaStatus").textContent = ""; meta = { oembed: null, mb: null, link: null }; await refresh(); document.querySelector('[data-tab="listen"]').click(); }
  catch (err) { msg.textContent = "Erreur : " + err.message; }
};

init();
