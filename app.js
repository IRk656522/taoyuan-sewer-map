import { workStatus, STATUS_LABEL, daysLeft, startsToday, progress, dist, distToGeometry, inPolygon, firstCoord } from "./lib.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const SYS_COLOR = ["match", ["get", "sys"], "桃園BOT", "#d9480f", "中壢BOT", "#c2255c", "埔頂BOT", "#9c36b5", "#e8742b"];

const map = new maplibregl.Map({
  container: "map",
  center: [121.25, 24.95], zoom: 10.5, maxZoom: 19,
  attributionControl: { compact: true },
  style: {
    version: 8,
    glyphs: "https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf",
    sources: {
      emap: {
        type: "raster", tileSize: 256, maxzoom: 19,
        tiles: ["https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}"],
        attribution: '底圖 © <a href="https://maps.nlsc.gov.tw/">國土測繪中心</a>｜資料 © 桃園市政府',
      },
    },
    layers: [{ id: "emap", type: "raster", source: "emap" }],
  },
});
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

let cons = { features: [] }, areas = { features: [] }, pipesData = { features: [] }, sched = { features: [] };
const SCHED_COLOR = ["match", ["get", "status"], 0, "#9aa8b5", 1, "#f08c3a", 2, "#f2c230", 3, "#2f9e6b", "#9aa8b5"];
const SCHED_HINT = ["還在規劃，尚未發包施工", "污水管施工中", "管線完工，等待通水", "已可申請接管"];
let homeMarker = null;

map.on("load", async () => {
  map.addSource("areas", { type: "geojson", data: "data/areas.geojson" });
  map.addLayer({ id: "areas-fill", type: "fill", source: "areas", paint: { "fill-color": "#2f9e6b", "fill-opacity": 0.15 }, layout: { visibility: "none" } });
  map.addLayer({ id: "areas-line", type: "line", source: "areas", paint: { "line-color": "#2f9e6b", "line-width": 1.5 }, layout: { visibility: "none" } });

  map.addSource("sched", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "sched-fill", type: "fill", source: "sched", paint: { "fill-color": SCHED_COLOR, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.28, 16, 0.12] } });
  map.addLayer({ id: "sched-line", type: "line", source: "sched", paint: { "line-color": SCHED_COLOR, "line-width": 1.2, "line-dasharray": [2, 1] } });
  // 點範圍內任一處 = 我家查詢，結果在下方面板

  map.addSource("pipes", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({
    id: "pipes", type: "line", source: "pipes",
    layout: { "line-cap": "round" },
    paint: {
      "line-color": SYS_COLOR,
      "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.6, 14, 1.6, 17, ["+", 2.5, ["min", 4, ["/", ["get", "dia"], 300]]]],
    },
  });

  map.addSource("cons", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  const consPaint = (color) => ({
    "circle-color": ["case", ["==", ["get", "status"], "live"], color, "#ffffff"],
    "circle-stroke-color": color, "circle-stroke-width": 3,
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 5, 15, 9],
  });
  map.addLayer({ id: "cons-other", type: "circle", source: "cons", filter: ["!=", ["get", "cat"], "sewage"], paint: consPaint("#8a959b"), layout: { visibility: "none" } });
  map.addLayer({ id: "cons-line", type: "line", source: "cons", filter: ["==", ["geometry-type"], "LineString"], paint: { "line-color": "#e0362c", "line-width": 5, "line-opacity": 0.7 } });
  map.addLayer({ id: "cons", type: "circle", source: "cons", filter: ["all", ["==", ["get", "cat"], "sewage"], ["==", ["geometry-type"], "Point"]], paint: consPaint("#e0362c") });

  for (const id of ["cons", "cons-other", "cons-line"]) {
    map.on("click", id, (e) => { e.preventDefault(); showConsPopup(e.features[0]); });
    map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
  }
  map.on("click", "pipes", (e) => {
    if (e.defaultPrevented) return;
    e.preventDefault();
    const p = e.features[0].properties;
    new maplibregl.Popup().setLngLat(e.lngLat).setHTML(
      `<h4>已完工污水管</h4>${p.dia ? `管徑 ${p.dia} mm・` : ""}${esc(p.mat)}${p.len ? `・${p.len} m` : ""}<br>${esc(p.sys)}${p.date ? `・${p.date.slice(0, 4)} 年` : ""}<br><span class="muted">${esc(p.proj)}</span>`
    ).addTo(map);
  });
  map.on("click", (e) => { if (!e.defaultPrevented) checkHome([e.lngLat.lng, e.lngLat.lat]); });

  await Promise.all([loadCons(), loadAreas(), loadPipes(), loadSched()]);
  const at = /at=([\d.]+),([\d.]+)/.exec(location.hash); // 分享連結：#at=經度,緯度
  if (at) checkHome([+at[1], +at[2]]);
  loadStats();
  setInterval(refreshStatus, 60_000);
});

async function loadCons() {
  try {
    cons = await (await fetch("data/construction.geojson", { cache: "no-cache" })).json();
  } catch { $("#today-note").textContent = "施工資料載入失敗，請稍後再試。"; return; }
  refreshStatus();
  const m = /case=([^&]+)/.exec(location.hash); // RSS 連結
  const f = m && cons.features.find((x) => x.properties.CaseID === decodeURIComponent(m[1]));
  if (f) { map.jumpTo({ center: firstCoord(f.geometry), zoom: 16 }); showConsPopup(f); }
}

function refreshStatus() {
  const now = new Date();
  for (const f of cons.features) f.properties.status = workStatus(f.properties, now);
  map.getSource("cons")?.setData(cons);
  renderToday();
}

let userPos = null, listFilter = "sewage";
const CAT_LABEL = { sewage: "污水", rain: "雨水", other: "其他" };
function renderToday() {
  const active = cons.features.filter((f) => f.properties.status !== "ended");
  const list = active.filter((f) => listFilter === "all" || f.properties.cat === "sewage");
  const live = list.filter((f) => f.properties.status === "live").length;
  const nSew = active.filter((f) => f.properties.cat === "sewage").length;
  $("#today-count").textContent = list.length;
  $("#chips").innerHTML = `<button data-f="sewage" class="${listFilter === "sewage" ? "on" : ""}">污水工程 ${nSew}</button><button data-f="all" class="${listFilter === "all" ? "on" : ""}">全部施工 ${active.length}</button>`;
  const upd = cons.updated ? new Date(cons.updated).toLocaleString("zh-TW", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const gs = list.map((f) => progress(f.properties)).filter(Boolean);
  const avg = gs.length ? Math.round(gs.reduce((a, g) => a + g.pct, 0) / gs.length) : null;
  $("#today-note").textContent = `今天 ${list.length} 處${listFilter === "all" ? "" : "污水"}工程，現在 ${live} 處正在施工${avg != null ? `，工期平均已過 ${avg}%` : ""}。${userPos ? "依離你的距離排序。" : ""}（${upd} 更新）`;
  if (userPos) list.sort((a, b) => dist(userPos, firstCoord(a.geometry)) - dist(userPos, firstCoord(b.geometry)));
  $("#today-list").innerHTML = list.map((f, i) => {
    const p = f.properties;
    const d = userPos ? fmtDist(dist(userPos, firstCoord(f.geometry))) + "・" : "";
    return `<li data-i="${cons.features.indexOf(f)}">
      <div>${tags(p)}${p.NLStr ? `<span class="tag traffic">${esc(shortTraffic(p.NLStr))}</span>` : ""}</div>
      <div class="t">${esc(p.SLocation)}</div>
      ${listFilter === "all" ? `<div class="m">${p.cat === "sewage" ? "🟥" : "⬜"} ${CAT_LABEL[p.cat]}｜${esc(p.PPBName)}</div>` : ""}
      <div class="m">${d}${esc(p.Addtownship)}・${esc(p.Start)}～${esc(p.stop)}</div>
      ${progBar(p)}
    </li>`;
  }).join("") || `<li class="muted">今天沒有登記的${listFilter === "all" ? "" : "污水"}施工。</li>`;
}

$("#chips").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-f]");
  if (!b) return;
  listFilter = b.dataset.f;
  const cb = document.querySelector('#legend input[data-layer="cons-other"]');
  cb.checked = listFilter === "all"; cb.dispatchEvent(new Event("change", { bubbles: true }));
  renderToday();
});

$("#today-list").addEventListener("click", (e) => {
  const li = e.target.closest("li[data-i]");
  if (!li) return;
  const f = cons.features[+li.dataset.i];
  map.flyTo({ center: firstCoord(f.geometry), zoom: 16 });
  showConsPopup(f);
  sheet.classList.add("min");
});

function tags(p) {
  const now = new Date(), left = daysLeft(p, now);
  return `<span class="tag ${p.status === "live" ? "live" : "off"}">${STATUS_LABEL[p.status]}</span>`
    + (startsToday(p, now) ? `<span class="tag new">今天開工</span>` : left != null && left <= 3 ? `<span class="tag ok">剩 ${left} 天</span>` : left != null ? `<span class="tag off">還有 ${left} 天</span>` : "");
}

function progBar(p) {
  const g = progress(p);
  if (!g) return "";
  return `<div class="prog"><span class="pw"><i style="width:${g.pct}%"></i></span><span class="pt">第 ${g.day}／${g.total} 天・${g.pct}%</span></div>`;
}

function shortTraffic(s) { return s.length > 14 ? s.slice(0, 14) + "…" : s; }
const fmtDist = (m) => (m < 1000 ? `${Math.round(m)} 公尺` : `${(m / 1000).toFixed(1)} 公里`);

function showConsPopup(f) {
  const p = f.properties;
  const c = f.geometry.type === "Point" ? f.geometry.coordinates : f.geometry.coordinates[0];
  new maplibregl.Popup({ maxWidth: "300px" }).setLngLat(c).setHTML(`
    <h4>${esc(p.ConstName)}</h4>
    ${tags(p)}<br>
    📍 ${esc(p.SLocation)}<br>
    📅 ${esc(p.Start)}～${esc(p.stop)}${(() => { const g = progress(p); return g ? `（第 ${g.day}／${g.total} 天）` : ""; })()}<br>
    ${progBar(p)}
    🕗 ${esc(p.ConstTime)}<br>
    ${p.NLStr ? `🚧 ${esc(p.NLStr)}<br>` : ""}
    ${p.nearby ? `🔁 附近 150 公尺內另有 ${p.nearby} 件工程紀錄<br>` : ""}
    <span class="muted">${esc(p.PPBName)}／${esc(p.Factory)}</span>`).addTo(map);
}

async function loadSched() {
  try { sched = await (await fetch("data/schedule.geojson")).json(); map.getSource("sched").setData(sched); } catch {}
}

const ymdTW = (s) => (s ? s.replace(/-/g, "/") : "");
function schedHTML(p) {
  const endLabel = p.status === 3 ? "可接管日" : "預定可接管日";
  return `<h4>${esc(p.name)}</h4>
    <span class="tag s${p.status}">${esc(p.statusName)}</span><span class="muted">${SCHED_HINT[p.status] || ""}</span><br>
    ${p.outline ? `📍 範圍：${esc(p.outline)}<br>` : ""}
    ${p.start ? `🛠 預定開工：${ymdTW(p.start)}<br>` : ""}
    ${p.end ? `✅ ${endLabel}：<b>${ymdTW(p.end)}</b>${p.status < 3 && p.end < new Date().toISOString().slice(0, 10) ? `<span class="muted">（已過預定日，市府尚未更新狀態）</span>` : ""}<br>` : ""}
    ${p.company ? `🏗 ${esc(p.company)}<br>` : ""}
    ${p.docNum ? `<span class="muted">公告 ${ymdTW(p.docDate)} ${esc(p.docNum)}</span><br>` : ""}
    ${p.note ? `<span class="muted">${esc(p.note)}</span>` : ""}`;
}

async function loadAreas() {
  try { areas = await (await fetch("data/areas.geojson")).json(); } catch {}
}

async function loadPipes() {
  try { pipesData = await (await fetch("data/pipes.geojson")).json(); map.getSource("pipes").setData(pipesData); } catch {}
}

async function loadStats() {
  try {
    const s = await (await fetch("data/pipes-stats.json")).json();
    $("#facts").innerHTML = `<li>已完工污水管約 <b>${s.km.toLocaleString()}</b> 公里（${s.count.toLocaleString()} 段）</li><li>可接管公告區 ${areas.features.length} 區</li><li>管線資料更新：${s.updated}</li>`;
    if (s.byTown) renderProgress(s);
  } catch {}
}

function renderProgress(s) {
  // 依完工年份累積
  const years = Object.entries(s.byYear).filter(([y]) => /^\d{4}$/.test(y));
  let acc = 0;
  const pts = years.map(([y, km]) => [+y, (acc += km)]);
  const unknown = s.byYear["不明"] || 0;
  const W = 340, H = 150, P = { l: 34, r: 10, t: 12, b: 22 };
  const x0 = pts[0]?.[0] ?? 2000, x1 = pts.at(-1)?.[0] ?? 2026, yMax = Math.max(1, acc);
  const X = (x) => P.l + ((x - x0) / Math.max(1, x1 - x0)) * (W - P.l - P.r);
  const Y = (v) => H - P.b - (v / yMax) * (H - P.t - P.b);
  const step = yMax > 400 ? 200 : yMax > 200 ? 100 : 50;
  const grid = Array.from({ length: Math.floor(yMax / step) + 1 }, (_, i) => i * step)
    .map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e3e8eb"/><text x="${P.l - 4}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join("");
  const xt = [[x0, "start"], [Math.round((x0 + x1) / 2), "middle"], [x1, "end"]].map(([x, a]) => `<text x="${X(x)}" y="${H - 6}" text-anchor="${a}">${x}</text>`).join("");
  const line = pts.map(([x, v], i) => `${i ? "L" : "M"}${X(x).toFixed(1)},${Y(v).toFixed(1)}`).join("");
  const last = pts.at(-1);
  const chart = pts.length > 1 ? `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="污水管累積完工公里數">
      ${grid}${xt}
      <path d="${line} L${X(last[0])},${Y(0)} L${X(pts[0][0])},${Y(0)}Z" fill="#e8742b22"/>
      <path d="${line}" fill="none" stroke="#e8742b" stroke-width="2.5" stroke-linejoin="round"/>
      <circle cx="${X(last[0])}" cy="${Y(last[1])}" r="4" fill="#e8742b"/>
    </svg>` : "";

  const max = Math.max(...Object.values(s.byTown).map((t) => t.km));
  const bars = Object.entries(s.byTown).filter(([t]) => t !== "未知").map(([t, v]) => `
    <div class="bar"><span class="bt">${esc(t)}</span><span class="bw"><i style="width:${(v.km / max * 100).toFixed(1)}%"></i></span><span class="bv">${v.km}</span></div>`).join("");
  const none = ["桃園區", "中壢區", "大溪區", "楊梅區", "蘆竹區", "大園區", "龜山區", "八德區", "龍潭區", "平鎮區", "新屋區", "觀音區", "復興區"].filter((t) => !s.byTown[t]);

  $("#progress").innerHTML = `
    <p class="big"><b>${s.km.toLocaleString()}</b> 公里<span class="muted">　已完工污水管（${s.updated}）</span></p>
    <h3 class="h">每年累積完工</h3>${chart}
    ${unknown ? `<p class="muted">另有 ${unknown} 公里沒有完工日期，未算進圖中。</p>` : ""}
    <h3 class="h">各區已完工（公里）</h3>${bars}
    ${none.length ? `<p class="muted">還沒有完工資料：${none.join("、")}</p>` : ""}
    <p class="muted">依竣工圖資的施工日期統計，含市府自辦與桃園、中壢、埔頂 BOT。</p>`;
}

// ---- 我家查詢 ----
async function checkHome(p, label = "") {
  if (homeMarker) homeMarker.remove();
  const el = document.createElement("div"); el.className = "pin";
  homeMarker = new maplibregl.Marker({ element: el }).setLngLat(p).addTo(map);
  userPos = p; renderToday();
  history.replaceState(null, "", `#at=${p[0].toFixed(6)},${p[1].toFixed(6)}`);
  switchTab("home"); sheet.classList.remove("min");
  $("#home-result").innerHTML = `<p class="muted">查詢中…</p>`;
  map.flyTo({ center: p, zoom: Math.max(map.getZoom(), 17) });

  let nearest = null, nd = Infinity;
  for (const f of pipesData.features) {
    const c = firstCoord(f.geometry);
    if (Math.abs(c[0] - p[0]) > 0.01 || Math.abs(c[1] - p[1]) > 0.01) continue; // 約 1 公里外先略過
    const d = distToGeometry(p, f.geometry);
    if (d < nd) { nd = d; nearest = f; }
  }
  const area = areas.features.find((f) => inPolygon(p, f.geometry));
  const plans = sched.features.filter((f) => inPolygon(p, f.geometry)).map((f) => f.properties).sort((a, b) => b.status - a.status);
  const near = cons.features.filter((f) => f.properties.cat === "sewage" && f.properties.status !== "ended")
    .map((f) => [f, dist(p, firstCoord(f.geometry))]).filter(([, d]) => d < 1000).sort((a, b) => a[1] - b[1]);

  const pipeAns = nd <= 30
    ? `<span class="tag ok">有</span>門口附近約 ${Math.round(nd)} 公尺就有污水管${nearest.properties.dia ? `（管徑 ${nearest.properties.dia} mm）` : ""}。`
    : nd < 1000 ? `<span class="tag no">不確定</span>最近的污水管約 ${Math.round(nd)} 公尺遠。`
    : `<span class="tag no">沒有</span>附近 1 公里內沒有已完工的污水管。`;
  const areaAns = area
    ? `<span class="tag ok">是</span>位在「${esc(area.properties.name)}」（${esc(area.properties.year)} 年公告）。${area.properties.note ? `<br><span class="muted">${esc(area.properties.note)}</span>` : ""}`
    : `<span class="tag no">否</span>不在目前的可接管公告區內。`;
  const consAns = near.length
    ? near.slice(0, 5).map(([f, d]) => `${fmtDist(d)}｜${esc(f.properties.SLocation)}（${STATUS_LABEL[f.properties.status]}）`).join("<br>")
    : "1 公里內今天沒有污水施工。";

  $("#home-result").innerHTML = `
    ${label ? `<p class="muted">${esc(label)}</p>` : ""}
    <div class="answer"><h3>什麼時候能接污水管？</h3>${plans.length ? plans.map((x) => `<div>${schedHTML(x)}</div>`).join("<hr>") : `<p><span class="tag no">無資料</span>這裡不在市府公布的污水期程範圍內。</p>`}</div>
    <div class="answer"><h3>門口有污水管嗎？</h3><p>${pipeAns}</p></div>
    <div class="answer"><h3>在可接管公告區嗎？</h3><p>${areaAns}</p></div>
    <div class="answer"><h3>附近有在挖嗎？</h3><p>${consAns}</p></div>
    <p class="muted">管線為竣工圖資推算，是否能接管請洽水務局。</p>`;
}

$("#locate").addEventListener("click", () => {
  if (!navigator.geolocation) return alert("這個瀏覽器不支援定位");
  navigator.geolocation.getCurrentPosition(
    (pos) => checkHome([pos.coords.longitude, pos.coords.latitude], "目前位置"),
    () => alert("無法取得位置，請改用地址查詢或在地圖上點一下。"),
    { enableHighAccuracy: true, timeout: 10000 }
  );
});

$("#search").addEventListener("submit", async (e) => {
  e.preventDefault();
  let q = $("#q").value.trim();
  if (!q) return;
  if (!q.includes("桃園")) q = "桃園市" + q;
  $("#q").blur();
  try {
    const u = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=tw&viewbox=120.95,25.15,121.5,24.55&bounded=1&accept-language=zh-TW&q=${encodeURIComponent(q)}`;
    let r = await (await fetch(u)).json();
    if (!r.length) { // 門牌常查不到，退到路名
      const road = q.replace(/\d+(之\d+)?號.*$/, "").replace(/\d+巷.*$/, "");
      if (road !== q) r = await (await fetch(u.replace(encodeURIComponent(q), encodeURIComponent(road)))).json();
    }
    if (!r.length) return alert("找不到這個地址，試試只輸入路名，或直接在地圖上點。");
    checkHome([+r[0].lon, +r[0].lat], r[0].display_name.split(",").slice(0, 3).join(" "));
  } catch { alert("地址查詢失敗，請直接在地圖上點你家位置。"); }
});

// ---- 介面 ----
const sheet = $("#sheet");
function switchTab(t) {
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
  document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("on", p.dataset.panel === t));
}
document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => { switchTab(b.dataset.tab); sheet.classList.remove("min"); }));
$("#grip").addEventListener("click", () => {
  if (sheet.classList.contains("min")) sheet.classList.remove("min");
  else if (sheet.classList.contains("max")) { sheet.classList.remove("max"); sheet.classList.add("min"); }
  else sheet.classList.add("max");
});
$("#legend").addEventListener("change", (e) => {
  const id = e.target.dataset.layer, vis = e.target.checked ? "visible" : "none";
  const ids = { cons: ["cons", "cons-line"], "cons-other": ["cons-other"], pipes: ["pipes"], areas: ["areas-fill", "areas-line"], sched: ["sched-fill", "sched-line"] }[id];
  ids.forEach((l) => map.getLayer(l) && map.setLayoutProperty(l, "visibility", vis));
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
  // 新版 service worker 接手時重新整理一次，確保看到最新版
  const hadController = !!navigator.serviceWorker.controller; // 第一次造訪不用重整
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}
