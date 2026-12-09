"use strict";
/* Aplicación web de una sola página, sin dependencias.
   Todo el contenido dinámico se inserta con textContent (nunca innerHTML): los títulos
   provienen de nombres de archivo subidos por usuarios. */

const API = "api/v1";
const $ = id => document.getElementById(id);
const state = { user: null, view: "routes", videos: [], jobs: [], timer: null, registrationOpen: true, newKey: null,
  mapAttribution: "", maxMoments: 12 };

// ---------- Utilidades ----------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== "list") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c);
  return el;
}

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function api(path, { method = "GET", json, body } = {}) {
  let response;
  try {
    response = await fetch(`${API}${path}`, {
      method, credentials: "same-origin",
      headers: json ? { "Content-Type": "application/json" } : undefined,
      body: json ? JSON.stringify(json) : body,
    });
  } catch {
    throw new ApiError(0, "No se pudo conectar con el servidor.");
  }
  if (response.status === 204) return null;
  let data = null;
  try { data = await response.json(); } catch { /* respuesta sin JSON */ }
  if (response.ok) return data;
  let message = `Error ${response.status}`;
  if (data) {
    if (typeof data.message === "string") message = data.message;
    else if (typeof data.detail === "string") message = data.detail;
    else if (Array.isArray(data.detail) && data.detail[0]) message = String(data.detail[0].msg || message).replace(/^Value error, /, "");
  }
  if (response.status === 401 && state.user) { state.user = null; showAuth(); }
  throw new ApiError(response.status, message);
}

function toast(message, bad = false) {
  const el = h("div", { class: "toast" + (bad ? " bad" : ""), text: message });
  $("toasts").append(el);
  setTimeout(() => el.remove(), 5000);
}

function confirmDialog(title, text, okLabel = "Borrar") {
  const dialog = $("confirm");
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-ok").textContent = okLabel;
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
    dialog.returnValue = "cancel";
    dialog.showModal();
  });
}

const num = (v, d = 0) => v.toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
const km = m => num(m / 1000, 1);
function duration(s) {
  s = Math.round(s);
  const hrs = Math.floor(s / 3600), min = Math.floor((s % 3600) / 60);
  return hrs ? `${hrs} h ${String(min).padStart(2, "0")} min` : `${min} min`;
}
const dateTime = iso => new Date(iso).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
const dateOnly = iso => new Date(iso).toLocaleDateString("es-ES", { dateStyle: "medium" });

// ---------- Acceso ----------
let authMode = "login";
function setAuthMode(mode) {
  authMode = mode;
  const register = mode === "register";
  $("tab-login").setAttribute("aria-selected", String(!register));
  $("tab-register").setAttribute("aria-selected", String(register));
  $("auth-pass2-row").hidden = !register;
  $("auth-hint").hidden = !register;
  $("auth-pass").autocomplete = register ? "new-password" : "current-password";
  $("auth-submit").textContent = register ? "Crear cuenta" : "Entrar";
  $("auth-error").textContent = "";
}

function showAuth() {
  stopPolling();
  setDrawer(false);
  const mh=$("mobile-header"); if(mh) mh.hidden=true;
  $("app").hidden = true;
  $("auth").hidden = false;
  $("tab-register").hidden = !state.registrationOpen;
  setAuthMode("login");
  $("auth-user").focus();
}

$("tab-login").onclick = () => setAuthMode("login");
$("tab-register").onclick = () => setAuthMode("register");
$("auth-form").onsubmit = async event => {
  event.preventDefault();
  const username = $("auth-user").value.trim(), password = $("auth-pass").value;
  const error = $("auth-error");
  error.textContent = "";
  if (authMode === "register") {
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(username)) return void (error.textContent = "El usuario debe tener entre 3 y 32 caracteres: letras, números, - y _.");
    if (password.length < 8) return void (error.textContent = "La contraseña debe tener al menos 8 caracteres.");
    if (password !== $("auth-pass2").value) return void (error.textContent = "Las contraseñas no coinciden.");
  } else if (!username || !password) {
    return void (error.textContent = "Escribe tu usuario y tu contraseña.");
  }
  const button = $("auth-submit");
  button.disabled = true;
  try {
    state.user = await api(authMode === "register" ? "/auth/register" : "/auth/login", { method: "POST", json: { username, password } });
    $("auth-pass").value = $("auth-pass2").value = "";
    showApp();
  } catch (e) {
    error.textContent = e.message;
  } finally {
    button.disabled = false;
  }
};

$("logout").onclick = async () => {
  try { await api("/auth/logout", { method: "POST" }); } catch { /* la sesión local se descarta igualmente */ }
  state.user = null; state.videos = []; state.jobs = []; state.newKey = null;
  showAuth();
};

// ---------- Estructura + Responsive drawer ----------
function setDrawer(open){
  const sb=$("sidebar"), ov=$("sidebar-overlay"), btn=$("menu-toggle");
  if(!sb) return;
  sb.classList.toggle("open", open);
  if(ov) ov.hidden=!open;
  if(btn) btn.setAttribute("aria-expanded", String(open));
  document.body.style.overflow = open && window.matchMedia("(max-width:1024px)").matches ? "hidden" : "";
}
$("menu-toggle")?.addEventListener("click", ()=> setDrawer(!$("sidebar")?.classList.contains("open")));
$("menu-close")?.addEventListener("click", ()=> setDrawer(false));
$("sidebar-overlay")?.addEventListener("click", ()=> setDrawer(false));
window.addEventListener("keydown", e=>{ if(e.key==="Escape") setDrawer(false); });
window.addEventListener("resize", ()=>{ if(window.innerWidth>1024) setDrawer(false); });

function showApp() {
  $("auth").hidden = true;
  $("app").hidden = false;
  const mh=$("mobile-header"); if(mh) mh.hidden=false;
  $("who-name").textContent = state.user.name;
  $("who-role").textContent = state.user.is_admin ? "Administrador" : "Usuario";
  $("avatar").textContent = state.user.name.slice(0, 1);
  $("logout").hidden = state.user.name === "anonymous";
  $("nav-users").hidden = !(state.user.is_admin && state.user.name !== "anonymous");
  navigate("routes");
}

const views = { home: renderHome, routes: renderRoutes, upload: renderUpload, polar: renderPolar, keys: renderKeys, account: renderAccount, users: renderUsers };
function navigate(view) {
  state.view = view;
  for (const b of $("nav").querySelectorAll("button")) {
    if (b.dataset.view === view) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  }
  setDrawer(false);
  stopPolling();
  if (activeMap) { activeMap.destroy(); activeMap = null; }
  views[view]();
  $("main").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}
$("nav").addEventListener("click", e => { const b = e.target.closest("button[data-view]"); if (b) navigate(b.dataset.view); });

function pageHead(title, subtitle, action) {
  return h("div", { class: "page-head" }, h("div", {}, h("h1", { text: title }), subtitle && h("p", { text: subtitle })), action);
}

// ---------- Rutas ----------
const STATUS = { queued: "En cola", rendering: "Renderizando el vídeo 3D", compiling: "Finalizando el vídeo", failed: "Ha fallado" };
const isActive = j => j.status === "queued" || j.status === "rendering" || j.status === "compiling";

async function renderRoutes() {
  const main = $("main");
  main.replaceChildren(pageHead("Rutas", "Tus rutas guardadas. El vídeo se crea desde el detalle.",
    h("button", { class: "btn primary", text: "Subir ruta", onclick: () => navigate("upload") })), h("p", { class: "muted", text: "Cargando…" }));
  try {
    const [routesData, videos, jobs] = await Promise.all([api("/routes").catch(()=>({items:[]})), api("/videos?limit=200").catch(()=>({items:[]})), api("/jobs").catch(()=>[])]);
    state.routes = routesData.items || routesData || [];
    state.videos = videos.items || [];
    state.jobs = jobs;
  } catch (e) {
    if (e.status !== 401) main.lastChild.textContent = e.message;
    return;
  }
  if (state.view !== "routes") return;
  drawRoutes();
  if (state.jobs.some(isActive)) startPolling();
}


function elevSparkline(r){
  const w=320, hh=80;
  let d=`M0,${hh} `;
  for(let i=0;i<20;i++){ const x=i/19*w; const y=h-10-Math.sin(i*0.9)*12 - Math.cos(i*1.6)*8 - (i/19)*10; d+=`L${x},${y} `; }
  d+=`L${w},${hh} Z`;
  return h("svg",{viewBox:`0 0 ${w} ${hh}`, preserveAspectRatio:"none", style:"width:100%;height:100%;display:block"}, h("path",{d, fill:"rgba(255,92,30,.18)", stroke:"rgba(255,92,30,.9)", "stroke-width":2, "stroke-linejoin":"round"}));
}
function drawRoutes() {
  const main = $("main");
  const head = main.firstChild;
  const routesAll = state.routes || [];
  const v = state.videos || [];
  const total = (f) => routesAll.reduce((sum, x) => sum + (x.metrics ? f(x.metrics) : 0), 0);
  const stat = (label, value, unit) => h("div", { class: "card stat" }, h("small", { text: label }), h("strong", { text: value }, unit && h("span", { text: unit })));
  const nodes = [head, h("div", { class: "stats" },
    stat("Rutas guardadas", num(routesAll.length)),
    stat("Distancia total", km(total(m => m.total_distance_m)), "km"),
    stat("Desnivel acumulado", num(total(m => m.elevation_gain_m)), "m"),
    stat("Vídeos", num(v.length)))];
  const pending = (state.jobs||[]).filter(j => j.status !== "completed");
  if (pending.length) nodes.push(h("h2", { class: "section-title", text: "Vídeos en proceso" }), h("div", { class: "jobs" }, pending.map(jobRow)));
  // filtros
  const search = h("input",{type:"text",placeholder:"Buscar por nombre…", value: state.routeFilter||""});
  const selVideo = h("select",{}, h("option",{value:"all", text:"Todas"}), h("option",{value:"novideo", text:"Sin vídeo"}), h("option",{value:"video", text:"Con vídeo"}));
  const selSort = h("select",{}, h("option",{value:"date", text:"Más recientes"}), h("option",{value:"dist", text:"Más largas"}), h("option",{value:"gain", text:"Mayor desnivel"}));
  selVideo.value=state.filterVideo||"all"; selSort.value=state.sortBy||"date";
  const toolbar = h("div",{class:"toolbar"}, search, h("label",{text:"Estado"}, selVideo), h("label",{text:"Ordenar"}, selSort));
  function applyFilters(){
    let list=[...routesAll];
    const q=(search.value||"").toLowerCase().trim(); if(q) list=list.filter(r=> r.title.toLowerCase().includes(q));
    if(selVideo.value==="video") list=list.filter(r=> r.has_video); if(selVideo.value==="novideo") list=list.filter(r=> !r.has_video);
    if(selSort.value==="dist") list.sort((a,b)=> b.metrics.total_distance_m - a.metrics.total_distance_m);
    else if(selSort.value==="gain") list.sort((a,b)=> b.metrics.elevation_gain_m - a.metrics.elevation_gain_m);
    else list.sort((a,b)=> new Date(b.created_at)-new Date(a.created_at));
    state.routeFilter=q; state.filterVideo=selVideo.value; state.sortBy=selSort.value;
    renderList(list);
  }
  search.oninput=applyFilters; selVideo.onchange=applyFilters; selSort.onchange=applyFilters;
  nodes.push(toolbar);
  const listWrap = h("div",{});
  nodes.push(listWrap);
  function renderList(list){
    if(!list.length){ listWrap.replaceChildren(h("div",{class:"card empty"}, h("h3",{text:"Sin resultados"}), h("p",{text:"Prueba otro filtro."}))); return; }
    listWrap.replaceChildren(h("div",{class:"grid"}, list.map(r=>{
      const m=r.metrics;
      const badge = r.has_video ? h("span",{class:"badge success", text:"Vídeo listo"}) : h("span",{class:"badge plain", text:"Sin vídeo"});
      return h("article",{class:"card card-route"},
        h("div",{class:"thumb"}, elevSparkline(r), h("span",{style:"position:absolute;top:10px;left:10px;z-index:2", class:"badge", text: `${km(m.total_distance_m)} km · +${num(m.elevation_gain_m)} m`}), h("span",{style:"position:absolute;top:10px;right:10px;z-index:2"}, badge)),
        h("div",{class:"route-body"},
          h("div",{}, h("h3",{text:r.title}), h("div",{class:"route-meta"}, h("span",{text: dateOnly(r.created_at)}), h("span",{text: duration(m.duration_s)}), h("span",{text: `${num(m.point_count)} pts`}))),
          h("div",{class:"metrics"},
            h("div",{}, h("small",{text:"Distancia"}), h("b",{text:`${km(m.total_distance_m)} km`})),
            h("div",{}, h("small",{text:"Desnivel"}), h("b",{text:`+${num(m.elevation_gain_m)} m`})),
            h("div",{}, h("small",{text:"Duración"}), h("b",{text: duration(m.duration_s)})),
            h("div",{}, h("small",{text:"Media"}), h("b",{text:`${num(m.avg_speed_kmh,1)} km/h`}))),
          h("div",{class:"route-actions"},
            h("button",{class:"btn small primary", text:"Ver detalle", onclick:()=> renderRouteDetail(r.route_id)}),
            h("a",{class:"btn small", href:`${API}/routes/${r.route_id}/gpx`, text:"GPX"}),
            h("button",{class:"btn small danger", text:"Borrar", onclick: async()=>{ if(!await confirmDialog("¿Borrar ruta?", `"${r.title}" se borrará.`)) return; try{ await api(`/routes/${r.route_id}`,{method:"DELETE"}); state.routes=state.routes.filter(x=>x.route_id!==r.route_id); applyFilters(); toast("Ruta borrada"); }catch(e){ toast(e.message,true); }}}))
        ));
    })));
  }
  applyFilters();
  if (v.length) nodes.push(h("h2",{class:"section-title",text:"Vídeos anteriores"}), h("div",{class:"grid"}, v.map(routeCard)));
  main.replaceChildren(...nodes);
}

function jobRow(job) {
  const failed = job.status === "failed";
  const pct = Math.round(job.progress * 100);
  const bar = h("i");
  bar.style.width = `${failed ? 0 : pct}%`;
  return h("div", { class: "card job" + (failed ? " failed" : "") },
    h("div", {}, h("h3", { text: job.title }),
      h("div", { class: "state", text: failed ? `Ha fallado: ${job.error || "error desconocido"}` : STATUS[job.status] || job.status })),
    failed
      ? h("button", { class: "btn small", text: "Descartar", onclick: async () => {
          try { await api(`/jobs/${job.job_id}`, { method: "DELETE" }); } catch (e) { return toast(e.message, true); }
          state.jobs = state.jobs.filter(j => j.job_id !== job.job_id); drawRoutes();
        } })
      : h("span", { class: "pct", text: `${pct} %` }),
    !failed && h("div", { class: "bar", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100 }, bar));
}

function routeCard(video) {
  const m = video.metrics;
  const metric = (label, value) => h("div", {}, h("small", { text: label }), h("b", { text: value }));
  const orient = video.options.orientation === "vertical" ? "Vertical 9:16" : "Horizontal 16:9";
  const resLabel = `${video.width}×${video.height} · ${orient}`;
  const info = `${resLabel} · ${num(video.size_bytes / 1e6, 1)} MB` + (video.moment_count ? ` · ${video.moment_count} ${video.moment_count === 1 ? "momento" : "momentos"}` : "") + (state.user.is_admin && video.owner && video.owner !== state.user.name ? ` · ${video.owner}` : "");
  const isVertical = video.options.orientation === "vertical";
  return h("article", { class: "card route" + (isVertical ? " vertical" : "") },
    h("video", { controls: true, preload: "metadata", playsInline: true, src: `${API}/videos/${video.video_id}/stream`, style: isVertical ? "aspect-ratio: 9 / 16; max-height: 560px; object-fit: contain; background:#000" : "" }),
    h("div", { class: "route-body" },
      h("div", {}, h("h3", { text: video.title }),
        h("time", { text: m.start_time ? `Ruta del ${dateOnly(m.start_time)}` : `Creado el ${dateOnly(video.created_at)}` })),
      h("div", { class: "metrics" },
        metric("Distancia", `${km(m.total_distance_m)} km`),
        metric("Desnivel", `+${num(m.elevation_gain_m)} m`),
        metric("Tiempo", duration(m.duration_s)),
        metric("Media", `${num(m.avg_speed_kmh, 1)} km/h`)),
      h("div", { class: "route-actions" },
        h("a", { class: "btn small", href: `${API}/videos/${video.video_id}/download`, text: "Descargar" }),
        h("span", { class: "spacer", text: info }),
        h("button", { class: "btn small danger", text: "Borrar", onclick: () => deleteVideo(video) }))));
}

async function deleteVideo(video) {
  if (!await confirmDialog("¿Borrar este vídeo?", `"${video.title}" se eliminará definitivamente.`)) return;
  try {
    await api(`/videos/${video.video_id}`, { method: "DELETE" });
    state.videos = state.videos.filter(v => v.video_id !== video.video_id);
    drawRoutes();
    toast("Vídeo borrado.");
  } catch (e) { toast(e.message, true); }
}

function startPolling() {
  stopPolling();
  state.timer = setInterval(async () => {
    if (state.view !== "routes") return stopPolling();
    let jobs;
    try { jobs = await api("/jobs"); } catch { return; }
    const finished = state.jobs.filter(isActive).some(old => jobs.find(j => j.job_id === old.job_id)?.status === "completed");
    // Detectar cambios de progreso/estado para decidir si hay que repintar
    const before = state.jobs.map(j => `${j.job_id}:${j.progress}:${j.status}`).join("|");
    const after = jobs.map(j => `${j.job_id}:${j.progress}:${j.status}`).join("|");
    const changed = before !== after;
    state.jobs = jobs;
    if (finished) {
      try { state.videos = (await api("/videos?limit=200")).items; toast("Tu vídeo está listo."); } catch { /* se reintenta al recargar */ }
    }
    const playing = [...document.querySelectorAll(".route video")].some(v => !v.paused && !v.ended);
    // Si hay vídeo reproduciéndose, no reconstruir todo el grid (cortaría el playback):
    // solo parchear la sección "En proceso" donde está la barra de progreso.
    if (playing && !finished) {
      if (!changed) { if (!jobs.some(isActive)) stopPolling(); return; }
      const main = $("main");
      const pending = state.jobs.filter(j => j.status !== "completed");
      const jobsBox = main && main.querySelector(".jobs");
      const jobsTitle = main && [...main.querySelectorAll(".section-title")].find(el => el.textContent.includes("En proceso"));
      if (pending.length) {
        const newBox = h("div", { class: "jobs" }, pending.map(jobRow));
        if (jobsBox) jobsBox.replaceWith(newBox);
        else if (jobsTitle) jobsTitle.after(newBox);
        else {
          const stats = main ? main.querySelector(".stats") : null;
          if (stats) { const t = h("h2", { class: "section-title", text: "En proceso" }); stats.after(t, newBox); }
          else drawRoutes();
        }
      } else {
        if (jobsBox) jobsBox.remove();
        if (jobsTitle) jobsTitle.remove();
      }
    } else if (changed || finished) {
      drawRoutes();
    }
    if (!jobs.some(isActive)) stopPolling();
  }, 2000);
}
function stopPolling() { clearInterval(state.timer); state.timer = null; }

// ---------- Mapa 2D de la ruta ----------
const TILE = 256;
const mercX = lon => (lon + 180) / 360;
const mercY = lat => { const s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };

function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("El archivo no es un GPX válido.");
  let nodes = doc.getElementsByTagName("trkpt");
  if (!nodes.length) nodes = doc.getElementsByTagName("rtept");
  const raw = [];
  for (const n of nodes) {
    const lat = parseFloat(n.getAttribute("lat")), lon = parseFloat(n.getAttribute("lon"));
    if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85 && Math.abs(lon) <= 180) raw.push({ lat, lon });
  }
  if (raw.length < 2) throw new Error("El GPX no contiene una ruta.");
  const step = Math.ceil(raw.length / 4000);   // suficiente para dibujar y elegir puntos
  const points = raw.filter((_, i) => i % step === 0 || i === raw.length - 1);
  let d = 0;
  points.forEach((p, i) => {
    if (i) {
      const q = points[i - 1], rad = Math.PI / 180;
      const a = Math.sin((p.lat - q.lat) * rad / 2) ** 2 + Math.cos(p.lat * rad) * Math.cos(q.lat * rad) * Math.sin((p.lon - q.lon) * rad / 2) ** 2;
      d += 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
    }
    p.d = d; p.x = mercX(p.lon); p.y = mercY(p.lat);
  });
  return { points, total: d };
}

/* Mapa satélite desplazable con la ruta dibujada. onPick(índice) al hacer clic sobre el recorrido. */
function createRouteMap(container, points, onPick) {
  const tiles = h("div", { class: "map-tiles" });
  const canvas = h("canvas", { class: "map-canvas" });
  const ctx = canvas.getContext("2d");
  const live = new Map();
  let zoom = 12, cx = 0.5, cy = 0.5, markers = [], pending = null, drag = null, wheel = 0;
  const size = () => [container.clientWidth, container.clientHeight];

  function fit() {
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const [w, hgt] = size();
    for (zoom = 18; zoom > 2; zoom--) {
      const s = TILE * 2 ** zoom;
      if ((maxX - minX) * s <= w - 100 && (maxY - minY) * s <= hgt - 100) break;
    }
    cx = (minX + maxX) / 2; cy = (minY + maxY) / 2;
    render();
  }

  function screen(p) {
    const s = TILE * 2 ** zoom, [w, hgt] = size();
    return [(p.x - cx) * s + w / 2, (p.y - cy) * s + hgt / 2];
  }

  function render() {
    const [w, hgt] = size();
    if (!w || !hgt) return;
    const s = TILE * 2 ** zoom, n = 2 ** zoom;
    const left = cx * s - w / 2, top = cy * s - hgt / 2;
    const keep = new Set();
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + hgt) / TILE); ty++) {
      for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
        if (tx < 0 || ty < 0 || tx >= n || ty >= n) continue;
        const key = `${zoom}/${tx}/${ty}`;
        keep.add(key);
        let img = live.get(key);
        if (!img) {
          img = h("img", { alt: "", draggable: false, src: `${API}/tiles/${key}` });
          live.set(key, img); tiles.append(img);
        }
        img.style.transform = `translate(${Math.round(tx * TILE - left)}px, ${Math.round(ty * TILE - top)}px)`;
      }
    }
    for (const [key, img] of live) if (!keep.has(key)) { img.remove(); live.delete(key); }

    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    ctx.lineJoin = ctx.lineCap = "round";
    ctx.beginPath();
    points.forEach((p, i) => { const [x, y] = screen(p); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.strokeStyle = "rgba(20, 10, 4, .75)"; ctx.lineWidth = 7; ctx.stroke();
    ctx.strokeStyle = "#ff5c1e"; ctx.lineWidth = 3.5; ctx.stroke();
    const dot = (p, r, fill, stroke, label) => {
      const [x, y] = screen(p);
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = stroke; ctx.stroke();
      if (label) { ctx.fillStyle = "#1a1d22"; ctx.font = "700 12px system-ui, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(label, x, y + 0.5); }
    };
    dot(points[0], 6, "#3fb97f", "#fff");
    dot(points[points.length - 1], 6, "#1a1d22", "#fff");
    markers.forEach((index, i) => dot(points[index], 11, "#fff", "#ff5c1e", String(i + 1)));
    if (pending != null) dot(points[pending], 9, "rgba(255, 92, 30, .35)", "#fff");
  }

  function zoomBy(delta, px, py) {
    const next = Math.max(3, Math.min(18, zoom + delta));
    if (next === zoom) return;
    const [w, hgt] = size();
    const ax = px ?? w / 2, ay = py ?? hgt / 2, s0 = TILE * 2 ** zoom, s1 = TILE * 2 ** next;
    const wx = cx + (ax - w / 2) / s0, wy = cy + (ay - hgt / 2) / s0;   // punto bajo el cursor: debe quedarse fijo
    zoom = next; cx = wx - (ax - w / 2) / s1; cy = wy - (ay - hgt / 2) / s1;
    render();
  }

  canvas.addEventListener("pointerdown", e => { drag = { x: e.clientX, y: e.clientY, cx, cy, moved: false }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 4) drag.moved = true;
    if (drag.moved) { const s = TILE * 2 ** zoom; cx = drag.cx - dx / s; cy = drag.cy - dy / s; render(); }
  });
  canvas.addEventListener("pointerup", e => {
    const wasDrag = drag && drag.moved;
    drag = null;
    if (wasDrag) return;
    const rect = canvas.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    let best = -1, bestDist = 28;   // tolerancia del clic, en píxeles
    points.forEach((p, i) => { const [x, y] = screen(p), dist = Math.hypot(x - px, y - py); if (dist < bestDist) { bestDist = dist; best = i; } });
    if (best >= 0) onPick(best);
  });
  canvas.addEventListener("pointercancel", () => { drag = null; });
  canvas.addEventListener("wheel", e => {
    e.preventDefault();
    wheel += e.deltaY;
    if (Math.abs(wheel) < 60) return;
    const rect = canvas.getBoundingClientRect();
    zoomBy(wheel > 0 ? -1 : 1, e.clientX - rect.left, e.clientY - rect.top);
    wheel = 0;
  }, { passive: false });

  const controls = h("div", { class: "map-controls" },
    h("button", { type: "button", text: "+", title: "Acercar", "aria-label": "Acercar", onclick: () => zoomBy(1) }),
    h("button", { type: "button", text: "−", title: "Alejar", "aria-label": "Alejar", onclick: () => zoomBy(-1) }),
    h("button", { type: "button", text: "⤢", title: "Ver toda la ruta", "aria-label": "Ver toda la ruta", onclick: fit }));
  container.replaceChildren(tiles, canvas, controls, h("span", { class: "map-credit", text: state.mapAttribution }));
  const observer = new ResizeObserver(render);
  observer.observe(container);
  requestAnimationFrame(fit);
  return {
    setMarkers(list) { markers = list; render(); },
    setPending(index) { pending = index; render(); },
    destroy() { observer.disconnect(); },
  };
}

// ---------- Pantalla de inicio (Resumen) ----------
function renderHome() {
  const main = $("main");
  const head = pageHead("Resumen de actividades", "Tus rutas, vídeos y momentos recientes.");
  const error = h("p", { class: "error", role: "alert" });
  const stats = h("div", { class: "stats-grid" });
  const list = h("div", { class: "card panel" }, h("h2", { text: "Actividad reciente" }), h("div", { class: "table-wrap" }, h("table", {},
    h("thead", {}, h("tr", {}, ["Título", "Estado", "Duración", "Momentos", "Acciones"].map(t => h("th", { text: t })))),
    h("tbody", { id: "home-jobs" }))));

  async function load() {
    stats.replaceChildren(h("p", { class: "muted", text: "Cargando resumen…" }));
    list.querySelector("tbody").replaceChildren(h("tr", {}, h("td", { colspan: 5, text: "Cargando…" })));
    try {
      const jobs = await api("/jobs");
      const vids = await api("/videos?limit=200");
      const items = Array.isArray(vids) ? vids : (vids.items || []);
      const completed = items.filter(v => !v.owner || v.owner === state.user.name);
      const totalDist = jobs.reduce((a, b) => a + (b.metrics?.total_distance_m || 0), 0) / 1000;
      const totalDur = jobs.reduce((a, b) => a + (b.video_duration_s || b.metrics?.duration_s || 0), 0);
      const moments = jobs.reduce((a, b) => a + (b.moment_count || 0), 0) + completed.reduce((a, b) => a + (b.moment_count || 0), 0);
      
      stats.replaceChildren(
        h("div", { class: "stat-card" }, h("strong", { text: num(totalDist, 1) }), h("small", { text: "km recorridos" })),
        h("div", { class: "stat-card" }, h("strong", { text: num(totalDur / 60, 1) }), h("small", { text: "minutos renderizados" })),
        h("div", { class: "stat-card" }, h("strong", { text: completed.length }), h("small", { text: "vídeos guardados" })),
        h("div", { class: "stat-card" }, h("strong", { text: moments }), h("small", { text: "momentos totales" }))
      );

      const tbody = list.querySelector("tbody");
      tbody.replaceChildren(...jobs.map(j => {
        const link = h("a", { href: `#/routes/${j.job_id}`, text: j.title || "Ruta sin título", class: "link" });
        return h("tr", {},
          h("td", {}, link),
          h("td", {}, h("span", { class: "badge" + (j.status === "completed" ? " success" : j.status === "failed" ? " danger" : " plain"), text: j.status.toUpperCase() })),
          h("td", {}, num(j.total_duration_s || 0, 1) + " s"),
          h("td", {}, j.moment_count || 0),
          h("td", {}, h("button", { class: "btn small", text: "Ver", onclick: () => navigate("routes", j.job_id) }))
        );
      }));
    } catch (e) {
      error.textContent = e.message;
      stats.replaceChildren();
      list.querySelector("tbody").replaceChildren(h("tr", {}, h("td", { colspan: 5, text: "Error al cargar." })));
    }
  }

  main.replaceChildren(head, error, h("div", { class: "card panel wide" }, h("h2", { text: "Resumen" }), stats), list);
  load();
}

// ---------- Nuevo vídeo ----------
// ---------- Nuevo vídeo ----------
const MEDIA_TYPES = "image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm";
let activeMap = null;

function renderUpload() {
  // Solo guardar ruta: título + GPX. Vídeo se crea en el detalle.
  let file = null;
  const error = h("p", { class: "error", role: "alert" });
  const input = h("input", { type: "file", accept: ".gpx,application/gpx+xml", hidden: true });
  const dropTitle = h("strong", { text: "Arrastra aquí tu archivo GPX" });
  const dropHint = h("span", { class: "muted", text: "o haz clic para elegirlo · máx. 25 MB — se guardará la ruta" });
  const drop = h("div", { class: "drop", role: "button", tabIndex: 0, "aria-label": "Elegir archivo GPX" },
    h("span", { class: "ico ico-upload", "aria-hidden": "true" }), dropTitle, dropHint);
  const titleInput = h("input", { type: "text", name: "title", maxLength: 120, placeholder: "Ej: Gorbea invernal · 12 km", autocomplete: "off" });
  const setFile = f => {
    if (!f) return;
    if (!/\.gpx$/i.test(f.name)) return void (error.textContent = "El archivo debe tener extensión .gpx.");
    file = f; error.textContent = "";
    drop.classList.add("has-file");
    dropTitle.textContent = f.name;
    dropHint.textContent = `${num(f.size / 1024)} kB · se guardará el GPX original`;
    if (!titleInput.value.trim()) titleInput.value = f.name.replace(/\.gpx$/i, "").replace(/[_-]+/g, " ").trim().slice(0, 120);
  };
  drop.onclick = () => input.click();
  drop.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.click(); } }
  input.onchange = () => setFile(input.files[0]);
  drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); }
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); setFile(e.dataTransfer.files[0]); }
  const submit = h("button", { class: "btn primary", type: "submit", text: "Guardar ruta" });
  const form = h("form", { class: "form", novalidate: true, onsubmit: async e => {
    e.preventDefault();
    if (!file) return void (error.textContent = "Elige primero un archivo GPX.");
    const data = new FormData(); data.set("file", file);
    const t = titleInput.value.trim(); if (t) data.set("title", t);
    submit.disabled = true; submit.textContent = "Guardando…"; error.textContent = "";
    try {
      const r = await api("/routes/upload", { method: "POST", body: data });
      toast(`Ruta guardada: ${r.title}`);
      renderRouteDetail(r.route_id);
    } catch (err) { error.textContent = err.message; submit.disabled = false; submit.textContent = "Guardar ruta"; }
  }},
    h("fieldset", {}, h("legend", { text: "Nombre de la ruta" }), h("label", { text: "Título (opcional)" }, titleInput)),
    drop, input, error, h("div", {}, submit));
  $("main").replaceChildren(pageHead("Subir ruta", "Se guarda la ruta y sus características. El vídeo lo creas después desde el detalle."), form);
}



async function renderRouteDetail(routeId) {
  const main = $("main"); main.replaceChildren(pageHead("Ruta", "Cargando…"));
  let route; try { route = await api(`/routes/${routeId}`); } catch (e) { main.replaceChildren(pageHead("Ruta", e.message)); return; }
  const m = route.metrics;
  let profile=null; try{ profile=await api(`/routes/${routeId}/profile`); }catch{}
  let points=null; try{ const txt=await (await fetch(`${API}/routes/${routeId}/gpx`,{credentials:"same-origin"})).text(); points=parseGpx(txt).points; }catch{}
  // Hero
  const hero = h("div",{class:"detail-hero card", style:"padding:18px 20px"},
    h("div",{style:"display:flex;gap:12px;align-items:center;flex-wrap:wrap;justify-content:space-between"},
      h("div",{}, h("h1",{text: route.title}), h("div",{class:"meta"}, h("span",{class:"badge", text: `${km(m.total_distance_m)} km · +${num(m.elevation_gain_m)} m`}), h("span",{text: m.start_time ? dateTime(m.start_time) : dateOnly(route.created_at)}), h("span",{class: route.has_video ? "badge success" : "badge plain", text: route.has_video ? "Vídeo listo" : "Sin vídeo"}))),
      h("div",{style:"display:flex;gap:8px;flex-wrap:wrap;align-items:center"},
        route.has_video ? h("a",{class:"btn primary small", href:`${API}/videos/${route.last_video_id}/stream`, target:"_blank", text:"▶ Ver vídeo"}) : null,
        h("a",{class:"btn small", href:`${API}/routes/${routeId}/gpx`, text:"Descargar GPX"}),
        h("button",{class:"btn small ghost", text:"← Volver", onclick:()=> navigate("routes")}))
    )
  );
  const kpi = h("div",{class:"mini-kpi"},
    h("div",{class:"kpi"}, h("strong",{text: `${km(m.total_distance_m)} km`}), h("small",{text:"Distancia"})),
    h("div",{class:"kpi"}, h("strong",{text: `+${num(m.elevation_gain_m)} m`}), h("small",{text:"Desnivel +"})),
    h("div",{class:"kpi"}, h("strong",{text: duration(m.duration_s)}), h("small",{text:"Duración"})),
  );
  const kpi2 = h("div",{class:"mini-kpi"},
    h("div",{class:"kpi"}, h("strong",{text: `${num(m.avg_speed_kmh,1)} km/h`}), h("small",{text:"Media"})),
    h("div",{class:"kpi"}, h("strong",{text: `-${num(m.elevation_loss_m)} m`}), h("small",{text:"Desnivel -"})),
    h("div",{class:"kpi"}, h("strong",{text: `${num(m.min_elevation_m)}–${num(m.max_elevation_m)} m`}), h("small",{text:"Altitud"})),
  );
  const kv = h("div",{class:"kv"},
    h("h3",{text:"Datos de la ruta"}),
    h("table",{class:"kv-table"},
      h("tr",{}, h("th",{text:"Recorrido"}), h("td",{text:`${km(m.total_distance_m)} km · ${num(m.point_count)} puntos`})),
      h("tr",{}, h("th",{text:"Tiempo"}), h("td",{text:`${duration(m.duration_s)} total · ${duration(m.moving_time_s)} en movimiento`})),
      h("tr",{}, h("th",{text:"Ritmo"}), h("td",{text:`${num(m.avg_speed_kmh,1)} km/h media · ${num(m.avg_moving_speed_kmh,1)} km/h mov`}) ),
      h("tr",{}, h("th",{text:"Desnivel"}), h("td",{text:`+${num(m.elevation_gain_m)} m / -${num(m.elevation_loss_m)} m`})),
      h("tr",{}, h("th",{text:"Alturas"}), h("td",{text:`mín ${num(m.min_elevation_m)} m · máx ${num(m.max_elevation_m)} m`})),
      h("tr",{}, h("th",{text:"Inicio"}), h("td",{text: m.start_time ? dateTime(m.start_time) : dateOnly(route.created_at)})),
      h("tr",{}, h("th",{text:"Estado vídeo"}), h("td",{text: route.has_video ? `Creado (${route.last_video_id.slice(0,8)})` : "Pendiente"})),
    )
  );
  const mapBox = h("div",{class:"map"});
  const elevCard = h("div",{class:"elev-wrap"},
    h("div",{style:"display:flex;justify-content:space-between;align-items:center;gap:10px"},
      h("h3",{text:"Perfil de desnivel"}),
      h("div",{class:"elev-stats"}, h("span",{}, "mín ", h("b",{text:`${num(m.min_elevation_m)} m`})), h("span",{}, "máx ", h("b",{text:`${num(m.max_elevation_m)} m`})), h("span",{}, "ganancia ", h("b",{text:`+${num(m.elevation_gain_m)} m`})))
    ),
    h("div",{class:"muted", text: profile && profile.points ? `${num(profile.points.length)} puntos · ${(m.total_distance_m/1000).toFixed(1)} km` : "Generando perfil…"})
  );
  if(profile && profile.points && profile.points.length){
    const pts=profile.points;
    const canvas = h("canvas",{width:700, height:150, class:"elev-canvas", style:"width:100%;height:150px;display:block;border-radius:10px;background:rgba(255,255,255,.02);border:1px solid rgba(255,255,255,.05)"});
    const ctx = canvas.getContext("2d");
    // high-DPI
    const dpr = window.devicePixelRatio||1;
    canvas.width = 700*dpr; canvas.height = 150*dpr;
    ctx.scale(dpr,dpr);
    const w=700, hh=150, pad=14;
    let minE=Math.min(...pts.map(p=>p.ele)), maxE=Math.max(...pts.map(p=>p.ele));
    const range=Math.max(1, maxE-minE);
    const xFor = i => pad + i/(pts.length-1)*(w-pad*2);
    const yFor = ele => hh-pad - (ele-minE)/range*(hh-pad*2 - 14);
    // area
    ctx.beginPath();
    pts.forEach((p,i)=>{ const x=xFor(i), y=yFor(p.ele); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); });
    ctx.lineTo(w-pad, hh-pad); ctx.lineTo(pad, hh-pad); ctx.closePath();
    ctx.fillStyle="rgba(255,92,30,.16)"; ctx.fill();
    // line
    ctx.beginPath();
    pts.forEach((p,i)=>{ const x=xFor(i), y=yFor(p.ele); if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y); });
    ctx.strokeStyle="#ff5c1e"; ctx.lineWidth=2.2; ctx.lineCap="round"; ctx.lineJoin="round"; ctx.stroke();
    // grid
    ctx.strokeStyle="rgba(255,255,255,.08)"; ctx.lineWidth=1; ctx.beginPath(); ctx.moveTo(pad, hh-pad); ctx.lineTo(w-pad, hh-pad); ctx.stroke();
    // labels
    ctx.fillStyle="rgba(255,255,255,.7)"; ctx.font="700 11px system-ui"; ctx.fillText(`${num(maxE)} m`, pad, 16);
    ctx.fillStyle="rgba(255,255,255,.45)"; ctx.fillText(`${num(minE)} m`, pad, hh-4);
    elevCard.append(canvas);
    // tooltip
    let tip=null;
    canvas.style.position="relative";
    canvas.addEventListener("mousemove", e=>{
      const rect=canvas.getBoundingClientRect();
      const x=e.clientX-rect.left;
      const idx=Math.round((x/rect.width)*(pts.length-1));
      if(idx<0||idx>=pts.length) return;
      const p=pts[Math.max(0,Math.min(pts.length-1, idx))];
      if(!tip){ tip=h("div",{style:"position:absolute;left:0;top:0;background:rgba(17,24,32,.95);border:1px solid var(--line-2);padding:6px 8px;border-radius:8px;font-size:12px;pointer-events:none;box-shadow:var(--shadow)"}); canvas.parentElement.style.position="relative"; canvas.parentElement.append(tip); }
      tip.textContent=`${(p.dist/1000).toFixed(2)} km · ${num(p.ele)} m`; tip.style.left=(x+10)+"px"; tip.style.top="18px"; tip.hidden=false;
    });
    canvas.addEventListener("mouseleave", ()=>{ if(tip) tip.hidden=true; });
    elevCard._canvas = canvas;
  }
  const leftCol = h("div",{class:"detail-main"}, kpi, kpi2, kv, elevCard);
  const rightCol = h("div",{class:"detail-side"}, h("div",{class:"card", style:"padding:14px;display:grid;gap:10px"}, h("h3",{text:"Mapa 2D interactivo"}), h("p",{class:"hint", text:"Arrastra, haz zoom, haz clic en la ruta para añadir momentos."}), mapBox));
  const grid = h("div",{class:"detail-grid"}, leftCol, rightCol);
  // Si ya hay vídeo, mostrar reproductor
  let videoCard=null;
  if(route.has_video && route.last_video_id){
    videoCard = h("div",{class:"card", style:"padding:14px;display:grid;gap:10px;margin-top:14px"},
      h("h3",{text:"Vídeo de la ruta"}),
      h("video",{controls:true, preload:"metadata", playsInline:true, src:`${API}/videos/${route.last_video_id}/stream`, style:"width:100%;border-radius:12px;background:#000;max-height:420px"}),
      h("div",{style:"display:flex;gap:8px;flex-wrap:wrap"},
        h("a",{class:"btn small primary", href:`${API}/videos/${route.last_video_id}/stream`, target:"_blank", text:"Abrir vídeo"}),
        h("a",{class:"btn small", href:`${API}/videos/${route.last_video_id}/download`, text:"Descargar MP4"})
      )
    );
  }

  // --- Crear vídeo (oculto hasta primer clic) ---
  const titleInput = h("input",{type:"text", value: route.title, maxLength:120});
  const error = h("p",{class:"error", role:"alert"});
  const editor = h("div",{class:"moment-editor"});
  const list = h("div",{class:"moment-list"});
  const momentsSection = h("fieldset",{}, h("legend",{text:"Momentos (opcional)"}), h("p",{class:"hint", text:"Haz clic sobre la ruta en el punto donde ocurrió el momento."}), editor, list);
  const option = (name,value,title,txt,checked)=> h("label",{class:"option"}, h("input",{type:"radio", name, value, checked}), h("span",{}, h("b",{text:title}), h("small",{text:txt})));
  const speedOut=h("output",{text:"1×"});
  const speed=h("input",{type:"range", min:0.5, max:4, step:0.25, value:1, "aria-label":"Velocidad", oninput:()=> speedOut.textContent=`${num(Number(speed.value),2).replace(/,?0+$/,"")}×`});
  let picked=null; const moments=[]; const MEDIA_TYPES="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm";
  const kmAt = idx => points ? num(points[idx].d / 1000, 1) : "—";
  function drawMoments(){ moments.sort((a,b)=>a.index-b.index); if(activeMap) activeMap.setMarkers(moments.map(m=>m.index)); list.replaceChildren(...moments.map((mm,i)=> h("div",{class:"moment"}, h("span",{class:"moment-n", text:String(i+1)}), mm.file.type.startsWith("image/")? h("img",{src:mm.url, alt:""}) : h("span",{class:"moment-clip", text:"Clip"}), h("div",{}, h("strong",{text:mm.caption||mm.file.name}), h("small",{text:`km ${kmAt(mm.index)} · ${num(mm.file.size/1e6,1)} MB`})), h("button",{class:"btn small danger", type:"button", text:"Quitar", onclick:()=>{ URL.revokeObjectURL(mm.url); moments.splice(moments.indexOf(mm),1); drawMoments(); }}))));}
  function closeEditor(){ picked=null; editor.replaceChildren(); if(activeMap) activeMap.setPending(null); }
  function openEditor(idx){ if(moments.length>=state.maxMoments) return toast(`Máx ${state.maxMoments} momentos`,true); picked=idx; if(activeMap) activeMap.setPending(idx); const media=h("input",{type:"file",accept:MEDIA_TYPES}); const caption=h("input",{maxLength:80, placeholder:"Pie opcional"}); const prob=h("p",{class:"error"}); editor.replaceChildren(h("div",{class:"card moment-form"}, h("strong",{text:`Momento en km ${kmAt(idx)}`}), h("label",{text:"Foto o clip"}, media), h("label",{text:"Pie"}, caption), prob, h("div",{class:"row"}, h("button",{class:"btn primary small", type:"button", text:"Añadir", onclick:()=>{ const f=media.files[0]; if(!f) return prob.textContent="Elige archivo"; if(!/^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm))$/.test(f.type)) return prob.textContent="Formato no admitido"; if(f.size>100*1024*1024) return prob.textContent=">100 MB"; moments.push({index:idx,file:f,caption:caption.value.trim(),url:URL.createObjectURL(f)}); closeEditor(); drawMoments(); }}), h("button",{class:"btn small", type:"button", text:"Cancelar", onclick:closeEditor})))); }
  setTimeout(()=>{ if(points && mapBox){ if(activeMap){ activeMap.destroy(); activeMap=null; } activeMap=createRouteMap(mapBox, points, openEditor); } }, 80);
  const submit=h("button",{class:"btn primary", type:"submit", text:"Crear vídeo"});
  const form=h("form",{class:"form", novalidate:true, hidden:true, onsubmit: async e=>{
    e.preventDefault();
    const data=new FormData(); const t=titleInput.value.trim(); if(t) data.set("title",t);
    data.set("camera_style", form.elements.camera_style.value);
    data.set("resolution", form.elements.resolution.value);
    data.set("orientation", form.elements.orientation.value);
    data.set("animation_speed", speed.value);
    if(moments.length && points){ const tot=points[points.length-1].d; data.set("moments", JSON.stringify(moments.map((mm,i)=>{ const p=points[mm.index]; return {lat:p.lat, lon:p.lon, position: tot? p.d/tot:0, caption:mm.caption, file_index:i}}))); moments.forEach(mm=> data.append("moment_files", mm.file, mm.file.name)); }
    submit.disabled=true; submit.textContent="Creando vídeo…"; error.textContent="";
    try{ await api(`/routes/${routeId}/render`,{method:"POST", body:data}); toast("Vídeo en cola"); navigate("routes"); }catch(err){ error.textContent=err.message; submit.disabled=false; submit.textContent="Crear vídeo"; }
  }},
    h("fieldset",{}, h("legend",{text:"Título del vídeo"}), h("label",{text:"Título"}, titleInput)),
    momentsSection,
    h("fieldset",{}, h("legend",{text:"Cámara"}), h("div",{class:"options"}, option("camera_style","follow","Seguimiento","Detrás",true), option("camera_style","orbit","Órbita","Gira"), option("camera_style","overhead","Cenital","Arriba"))),
    h("fieldset",{}, h("legend",{text:"Formato"}), h("div",{class:"options"}, option("orientation","horizontal","Horizontal 16:9","YouTube",true), option("orientation","vertical","Vertical 9:16","Reels/TikTok"))),
    h("fieldset",{}, h("legend",{text:"Resolución"}), h("div",{class:"options"}, option("resolution","1080p","1080p","Máxima",true), option("resolution","720p","720p","Ligero"))),
    h("fieldset",{}, h("legend",{text:"Velocidad"}), h("div",{class:"range-row"}, speed, speedOut)),
    error, h("div",{}, submit)
  );
  const formWrap=h("div",{class:"card", style:"padding:16px;display:grid;gap:16px;margin-top:16px"}, form);
  let revealed=false;
  const showBtn=h("button",{class:"btn primary", text:"Crear vídeo", type:"button", onclick:()=>{
    if(!revealed){ form.hidden=false; revealed=true; showBtn.textContent="Crear vídeo — confirmar"; formWrap.scrollIntoView({behavior:"smooth"}); setTimeout(()=>{ if(points && mapBox && activeMap){ activeMap.destroy(); activeMap=null; activeMap=createRouteMap(mapBox, points, openEditor); }}, 50); }
    else { form.requestSubmit(); }
  }});
  formWrap.prepend(h("div",{style:"display:flex;justify-content:space-between;align-items:center;gap:10px"}, h("h3",{text:"Crear vídeo"}), showBtn));
  if(videoCard) main.replaceChildren(hero, kpi, grid, videoCard, formWrap);
  else main.replaceChildren(hero, kpi, grid, formWrap);
  const back=h("button",{class:"btn small", text:"← Volver a Rutas", onclick:()=> navigate("routes")}); main.prepend(back);
}
// ---------- Usuarios (administración) ----------
function promptDialog(title, text, { type = "password", okLabel = "Guardar", minLength = 0 } = {}) {
  const dialog = $("prompt"), field = $("prompt-input");
  $("prompt-title").textContent = title;
  $("prompt-text").textContent = text;
  $("prompt-ok").textContent = okLabel;
  field.type = type; field.value = ""; field.minLength = minLength; field.required = minLength > 0;
  return new Promise(resolve => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok" ? field.value : null), { once: true });
    dialog.returnValue = "cancel";
    dialog.showModal();
    field.focus();
  });
}

async function renderUsers() {
  const main = $("main");
  const head = pageHead("Usuarios", "Cuentas con acceso al servicio.");
  const error = h("p", { class: "error", role: "alert" });
  let users = [];
  try { users = await api("/admin/users"); } catch (e) { if (e.status === 401) return; error.textContent = e.message; }
  if (state.view !== "users") return;

  const act = async (fn, okMessage) => {
    try { await fn(); if (okMessage) toast(okMessage); renderUsers(); } catch (e) { toast(e.message, true); }
  };
  const rows = users.map(u => {
    const self = u.username.toLowerCase() === state.user.name.toLowerCase();
    return h("tr", {},
      h("td", {}, h("strong", { text: u.username }), self && h("span", { class: "muted", text: "  (tú)" })),
      h("td", {}, h("span", { class: "badge" + (u.is_admin ? "" : " plain"), text: u.is_admin ? "Administrador" : "Usuario" })),
      h("td", { text: dateOnly(u.created_at) }),
      h("td", { text: `${num(u.video_count)} · ${num(u.storage_bytes / 1e6, 1)} MB` }),
      h("td", { text: num(u.api_key_count) }),
      h("td", {}, h("div", { class: "row-actions" },
        !self && h("button", { class: "btn small", text: u.is_admin ? "Quitar admin" : "Hacer admin",
          onclick: () => act(() => api(`/admin/users/${u.id}`, { method: "PATCH", json: { is_admin: !u.is_admin } }), "Rol actualizado.") }),
        h("button", { class: "btn small", text: "Contraseña", onclick: async () => {
          const password = await promptDialog("Restablecer contraseña", `Nueva contraseña para ${u.username} (mínimo 8 caracteres). Se cerrarán sus sesiones.`, { minLength: 8 });
          if (password) act(() => api(`/admin/users/${u.id}`, { method: "PATCH", json: { new_password: password } }), "Contraseña restablecida.");
        } }),
        !self && h("button", { class: "btn small danger", text: "Eliminar", onclick: async () => {
          const text = `Se eliminará la cuenta de ${u.username} junto con sus ${u.video_count} vídeos y sus claves de API. No se puede deshacer.`;
          if (await confirmDialog("¿Eliminar este usuario?", text, "Eliminar")) act(() => api(`/admin/users/${u.id}`, { method: "DELETE" }), "Usuario eliminado.");
        } }))));
  });

  const name = h("input", { maxLength: 32, autocomplete: "off", required: true });
  const password = h("input", { type: "password", autocomplete: "new-password", required: true, minLength: 8 });
  const admin = h("input", { type: "checkbox" });
  const createError = h("p", { class: "error", role: "alert" });
  const create = h("form", { class: "inline-form", novalidate: true, onsubmit: async e => {
    e.preventDefault();
    createError.textContent = "";
    if (!/^[A-Za-z0-9_-]{3,32}$/.test(name.value.trim())) return void (createError.textContent = "El usuario debe tener entre 3 y 32 caracteres: letras, números, - y _.");
    if (password.value.length < 8) return void (createError.textContent = "La contraseña debe tener al menos 8 caracteres.");
    try {
      await api("/admin/users", { method: "POST", json: { username: name.value.trim(), password: password.value, is_admin: admin.checked } });
      toast("Usuario creado."); renderUsers();
    } catch (err) { createError.textContent = err.message; }
  } },
    h("label", { text: "Usuario" }, name), h("label", { text: "Contraseña inicial" }, password),
    h("label", { class: "check" }, admin, "Administrador"),
    h("button", { class: "btn primary", type: "submit", text: "Crear usuario" }));

  main.replaceChildren(head,
    h("div", { class: "card panel wide" }, h("h2", { text: `Cuentas (${users.length})` }), error,
      h("div", { class: "table-wrap" }, h("table", {},
        h("thead", {}, h("tr", {}, ["Usuario", "Rol", "Alta", "Vídeos", "Claves", ""].map(t => h("th", { text: t })))),
        h("tbody", {}, rows)))),
    h("div", { class: "card panel wide" }, h("h2", { text: "Crear un usuario" }), create, createError));
}

// ---------- Claves de API ----------
async function renderKeys() {
  const main = $("main");
  const head = pageHead("Claves de API", "Para usar el servicio desde scripts u otras aplicaciones.");
  if (!state.user.has_account) {
    main.replaceChildren(head, h("div", { class: "card panel" },
      h("p", { class: "muted", text: "Las claves de API se gestionan desde una cuenta de usuario registrada." })));
    return;
  }
  let keys = [];
  const error = h("p", { class: "error", role: "alert" });
  try { keys = await api("/api-keys"); } catch (e) { if (e.status === 401) return; error.textContent = e.message; }
  if (state.view !== "keys") return;

  const name = h("input", { maxLength: 60, placeholder: "p. ej. Portátil de casa", required: true });
  const create = h("form", { class: "inline-form", onsubmit: async e => {
    e.preventDefault();
    if (!name.value.trim()) return void (error.textContent = "Ponle un nombre a la clave para reconocerla.");
    try { state.newKey = await api("/api-keys", { method: "POST", json: { name: name.value.trim() } }); renderKeys(); }
    catch (err) { error.textContent = err.message; }
  } }, h("label", { text: "Nombre de la clave" }, name), h("button", { class: "btn primary", type: "submit", text: "Crear clave" }));

  let reveal = null;
  if (state.newKey) {
    const key = state.newKey.key;
    const copy = h("button", { class: "btn small", type: "button", text: "Copiar", onclick: async () => {
      try { await navigator.clipboard.writeText(key); copy.textContent = "Copiada"; }
      catch { toast("No se pudo copiar. Selecciona la clave y cópiala a mano.", true); }
    } });
    reveal = h("div", { class: "reveal" },
      h("strong", { text: `Clave «${state.newKey.name}» creada. Cópiala ahora: no se volverá a mostrar.` }),
      h("div", { class: "row" }, h("code", { text: key }), copy));
  }

  const rows = keys.map(k => h("tr", {},
    h("td", { text: k.name }),
    h("td", {}, h("code", { text: `${k.prefix}…` })),
    h("td", { text: dateOnly(k.created_at) }),
    h("td", { text: k.last_used_at ? dateTime(k.last_used_at) : "Nunca" }),
    h("td", {}, h("button", { class: "btn small danger", text: "Revocar", onclick: async () => {
      if (!await confirmDialog("¿Revocar esta clave?", `«${k.name}» dejará de funcionar de inmediato.`, "Revocar")) return;
      try {
        await api(`/api-keys/${k.id}`, { method: "DELETE" });
        if (state.newKey && state.newKey.id === k.id) state.newKey = null;
        renderKeys();
      } catch (err) { toast(err.message, true); }
    } }))));
  const list = keys.length
    ? h("table", {}, h("thead", {}, h("tr", {}, ["Nombre", "Clave", "Creada", "Último uso", ""].map(t => h("th", { text: t })))), h("tbody", {}, rows))
    : h("p", { class: "muted", text: "Todavía no has creado ninguna clave." });

  const origin = location.origin;
  const sample = `curl -H "X-API-Key: TU_CLAVE" \\\n     -F "file=@ruta.gpx" -F resolution=1080p -F camera_style=follow \\\n     ${origin}/api/v1/render-gpx\n\ncurl -H "X-API-Key: TU_CLAVE" ${origin}/api/v1/videos`;
  main.replaceChildren(head,
    h("div", { class: "card panel" }, h("h2", { text: "Crear una clave" }), create, error, reveal),
    h("div", { class: "card panel" }, h("h2", { text: "Tus claves" }), list),
    h("div", { class: "card panel" }, h("h2", { text: "Cómo usarla" }),
      h("p", { class: "muted", text: "Envía la clave en la cabecera X-API-Key (o Authorization: Bearer) de cada petición." }),
      h("pre", {}, h("code", { text: sample })),
      h("p", { class: "muted" }, "Referencia completa de la API en ", h("a", { href: "docs", target: "_blank", rel: "noopener", text: "/docs", class: "badge" }), ".")));
}

// ---------- Cuenta ----------
function renderAccount() {
  const head = pageHead("Cuenta", "Tus datos de acceso.");
  const profile = h("div", { class: "card panel" }, h("h2", { text: "Perfil" }),
    h("p", {}, h("strong", { text: state.user.name }), " ", h("span", { class: "badge", text: state.user.is_admin ? "Administrador" : "Usuario" })),
    state.user.is_admin && h("p", { class: "muted", text: "Como administrador ves y puedes borrar los vídeos de todos los usuarios." }));
  if (!state.user.has_account) return void $("main").replaceChildren(head, profile);

  const error = h("p", { class: "error", role: "alert" });
  const current = h("input", { type: "password", autocomplete: "current-password", required: true });
  const next = h("input", { type: "password", autocomplete: "new-password", required: true, minLength: 8 });
  const repeat = h("input", { type: "password", autocomplete: "new-password", required: true, minLength: 8 });
  const form = h("form", { class: "stack", novalidate: true, onsubmit: async e => {
    e.preventDefault();
    error.textContent = "";
    if (next.value.length < 8) return void (error.textContent = "La nueva contraseña debe tener al menos 8 caracteres.");
    if (next.value !== repeat.value) return void (error.textContent = "Las contraseñas nuevas no coinciden.");
    try {
      await api("/auth/password", { method: "PUT", json: { current_password: current.value, new_password: next.value } });
      form.reset();
      toast("Contraseña cambiada.");
    } catch (err) { error.textContent = err.message; }
  } },
    h("label", { text: "Contraseña actual" }, current),
    h("label", { text: "Nueva contraseña" }, next),
    h("label", { text: "Repite la nueva contraseña" }, repeat),
    error,
    h("div", {}, h("button", { class: "btn primary", type: "submit", text: "Cambiar contraseña" })));
  $("main").replaceChildren(head, profile, h("div", { class: "card panel" }, h("h2", { text: "Contraseña" }), form));
}

// ---------- Polar ----------
async function renderPolar() {
  const main = $("main");
  // toast si viene de OAuth callback
  if (new URLSearchParams(location.search).get("polar") === "connected") {
    toast("Cuenta Polar conectada.");
    history.replaceState(null, "", location.pathname);
  }
  main.replaceChildren(pageHead("Polar", "Sincroniza tus entrenos con GPS y crea vídeos sin subir GPX a mano."), h("p", { class: "muted", text: "Cargando…" }));
  let health;
  try { health = await api("/../health"); } catch {}
  // health polar_enabled viene de /health (no de /auth/config)
  let polarEnabled = true;
  try { const h = await (await fetch("health")).json(); polarEnabled = !!h.polar_enabled; } catch {}
  // fallback: si el backend no expone, asumir true si el endpoint responde
  if (!polarEnabled) {
    main.replaceChildren(pageHead("Polar", "Integración Polar no configurada en el servidor."),
      h("div", { class: "card panel" }, h("p", { class: "muted", text: "El administrador debe configurar GPX_POLAR_ENABLED=1, GPX_POLAR_CLIENT_ID/SECRET y GPX_POLAR_REDIRECT_URL en /opt/gpx_render/.env y reiniciar." })));
    return;
  }
  let status;
  try { status = await api("/polar/status"); } catch (e) { main.lastChild.textContent = e.message; return; }

  if (!status.connected) {
    const btn = h("button", { class: "btn primary", text: "Conectar cuenta Polar", onclick: async () => {
      btn.disabled = true; btn.textContent = "Redirigiendo…";
      try {
        const r = await api("/polar/auth-url");
        location.href = r.auth_url;
      } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = "Conectar cuenta Polar"; }
    }});
    main.replaceChildren(pageHead("Polar", "Conecta tu cuenta Polar Flow para importar rutas con GPS."),
      h("div", { class: "card panel" }, h("h2", { text: "Conectar Polar" }),
        h("p", { class: "muted", text: "Se te redirigirá a flow.polar.com para autorizar acceso de lectura a tus entrenos (accesslink.read_all). El token no expira y puedes revocarlo en Polar → Ajustes." }),
        h("div", { style: "margin-top:12px" }, btn)),
      h("div", { class: "card panel" }, h("h2", { text: "Cómo funciona" }),
        h("ul", {}, h("li", { text: "Autorizas una vez." }), h("li", { text: "Cumbre lista tus últimos 30 días de entrenos." }), h("li", { text: "Importas los que tienen ruta GPS → se guarda como ruta con sus métricas y perfil. El vídeo lo creas después." }))));
    return;
  }

  // Conectado → listar ejercicios
  const head = pageHead("Polar", `Conectado como Polar #${status.polar_user_id} · Última sync: ${status.last_sync_at ? dateTime(status.last_sync_at) : "nunca"}`,
    h("button", { class: "btn small", text: "Desconectar", onclick: async () => {
      if (!await confirmDialog("Desconectar Polar", "Se borrará el token y el historial de importados. Podrás reconectar.")) return;
      try { await api("/polar/disconnect", { method: "POST" }); toast("Desconectado"); renderPolar(); } catch (e) { toast(e.message, true); }
    }}));

  const syncBtn = h("button", { class: "btn primary", text: "Sincronizar últimos 30 días (batch)" });
  const listWrap = h("div", { class: "card panel" }, h("h2", { text: "Entrenos con ruta GPS" }), h("p", { class: "muted", text: "Cargando…" }));
  main.replaceChildren(head, h("div", { class: "card panel", style: "display:flex;gap:12px;align-items:center" }, syncBtn, h("span", { class: "muted", text: "Solo entrenos con GPS pueden convertirse en vídeo (GPX)." })), listWrap);

  async function load() {
    listWrap.lastChild.textContent = "Cargando…";
    try {
      const exs = await api("/polar/exercises?only_with_route=true");
      if (state.view !== "polar") return;
      if (!exs.length) { listWrap.lastChild.textContent = "No hay entrenos con ruta en los últimos 30 días."; return; }
      const rows = exs.map(e => {
        const isDone = e.already_imported;
        return h("tr", {},
          h("td", {}, e.start_time ? dateOnly(e.start_time) : "—"),
          h("td", {}, e.sport || "—"),
          h("td", {}, e.distance_m ? km(e.distance_m) + " km" : "—"),
          h("td", {}, e.has_route ? "Sí" : "No"),
          h("td", {}, isDone ? h("span", { class: "badge plain", text: "Importado" }) : h("span", { class: "badge", text: "Nuevo" })),
          h("td", {}, isDone ? h("span", { class: "muted", text: "—" }) : h("button", { class: "btn small", text: "Importar", onclick: async (ev) => {
            const btn = ev.target; btn.disabled = true; btn.textContent = "Importando…";
            try { const r = await api(`/polar/import/${e.id}`, { method: "POST" }); toast(`Ruta importada: ${r.title}`); e.already_imported = true; load(); } catch (err) { toast(err.message, true); btn.disabled = false; btn.textContent = "Importar"; }
          }}))
        );
      });
      listWrap.replaceChildren(h("h2", { text: `Entrenos con ruta GPS (${exs.length})` }),
        h("div", { class: "table-wrap" }, h("table", {}, h("thead", {}, h("tr", {}, ["Fecha","Deporte","Dist.","Ruta","Estado",""].map(t=>h("th",{text:t})))), h("tbody", {}, rows))));
    } catch (e) { listWrap.lastChild.textContent = e.message; }
  }
  syncBtn.onclick = async () => {
    syncBtn.disabled = true; syncBtn.textContent = "Sincronizando…";
    try {
      const r = await api("/polar/sync?limit=20&only_with_route=true", { method: "POST" });
      toast(`Importadas ${r.imported} rutas, ${r.skipped_already_imported} ya importadas, ${r.failed} fallos`);
      if (r.imported) setTimeout(()=> navigate("routes"), 800);
      load();
    } catch (e) { toast(e.message, true); }
    finally { syncBtn.disabled = false; syncBtn.textContent = "Sincronizar últimos 30 días (batch)"; }
  };
  load();
}

// ---------- Arranque ----------
(async function init() {
  try {
    const config = await api("/auth/config");
    state.registrationOpen = config.registration_open;
    state.mapAttribution = config.map_attribution || "";
    state.maxMoments = config.max_moments || 12;
  } catch { /* se asume la configuración por defecto */ }
  try {
    state.user = await api("/auth/me");
    showApp();
  } catch {
    showAuth();
  }
})();
