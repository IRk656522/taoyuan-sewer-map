// 從桃園市下水道 GIS（民眾版）抓資料，存到 data/
// 用法：node scripts/fetch.mjs construction|areas|pipes|all
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";

const BASE = "https://sewergis.tycg.gov.tw/";
const DATA = new URL("../data/", import.meta.url).pathname;
const TAOYUAN = { minLng: 120.95, minLat: 24.55, maxLng: 121.5, maxLat: 25.15 };
const BOT_NAMES = ["桃園", "埔頂", "中壢"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(path, body, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(BASE + path, body === undefined
        ? {}
        : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (r.status === 400) return { status: 400 };
      if (!r.ok) throw new Error(`${path} HTTP ${r.status}`);
      return { status: 200, json: await r.json() };
    } catch (e) {
      if (i === tries - 1) throw e;
      await sleep(2000 * (i + 1));
    }
  }
}

const twNow = () => new Date(Date.now() + 8 * 3600e3); // 用 UTC 欄位讀台灣時間
const twDate = () => twNow().toISOString().slice(0, 10);

const BOT_COMPANIES = ["泉鼎", "日鼎", "埔頂環保"];
function category(c) {
  const s = `${c.ConstName}${c.PPBName}`;
  if (s.includes("污水") || s.includes("汙水") || s.includes("用戶接管") || BOT_COMPANIES.some((b) => s.includes(b))) return "sewage";
  if (s.includes("雨水")) return "rain";
  return "other";
}

function parseShape(shape) {
  // "lng,lat" 或 "lng,lat;lng,lat;..."
  const pts = String(shape || "").split(/[;|\s]+/).map((p) => p.split(",").map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
  if (!pts.length) return null;
  return pts.length === 1 ? { type: "Point", coordinates: pts[0] } : { type: "LineString", coordinates: pts };
}

async function construction() {
  const { json } = await req("SewerLayer/GetTodayConsData");
  const list = JSON.parse(JSON.parse(json).d);
  const keep = ["CaseID", "TypeDetail", "ConstName", "PPBName", "LBName", "Factory", "SLocation", "Addtownship", "VillName", "Start", "stop", "ConstTime", "NLStr"];
  const features = list.map((c) => ({
    type: "Feature",
    geometry: parseShape(c.Shape),
    properties: { ...Object.fromEntries(keep.map((k) => [k, String(c[k] ?? "").replace(/[\uFFFC\uFFFD]/g, "").trim()])), cat: category(c) },
  })).filter((f) => f.geometry);
  const date = twDate();

  // 每個案件第一次 / 最後一次出現的日期（從開始記錄起），給「新開工」和「挖了又挖」用
  const idxPath = DATA + "cases.json";
  const idx = existsSync(idxPath) ? JSON.parse(await readFile(idxPath, "utf8")) : {};
  for (const f of features) {
    const p = f.properties;
    const c = idx[p.CaseID] ||= { name: p.ConstName, loc: p.SLocation, town: p.Addtownship, vill: p.VillName, cat: p.cat, coord: firstPt(f.geometry), first: date };
    c.last = date; c.start = p.Start; c.stop = p.stop; c.traffic = p.NLStr;
  }
  const cases = Object.entries(idx);
  for (const f of features) {
    const p = f.properties, me = firstPt(f.geometry);
    p.first = idx[p.CaseID].first;
    // 150 公尺內、從開始記錄以來的其他案件數（不同 CaseID）
    p.nearby = cases.filter(([id, c]) => id !== p.CaseID && meters(me, c.coord) < 150).length;
  }

  const fc = { type: "FeatureCollection", updated: twNow().toISOString().replace("Z", "+08:00"), features };
  await writeFile(DATA + "construction.geojson", JSON.stringify(fc));
  await mkdir(DATA + "history", { recursive: true });
  await writeFile(DATA + `history/${date}.json`, JSON.stringify(features.map((f) => ({ ...f.properties, coord: f.geometry.coordinates }))));
  await writeFile(idxPath, JSON.stringify(idx));
  await writeFile(DATA + "feed.xml", rss(cases));
  console.log(`construction: ${features.length} 筆（污水 ${features.filter((f) => f.properties.cat === "sewage").length}），累計 ${cases.length} 案`);
}

const firstPt = (g) => (g.type === "Point" ? g.coordinates : g.coordinates[0]);
function meters(a, b) {
  const k = Math.cos(a[1] * Math.PI / 180) * 111320;
  return Math.hypot((a[0] - b[0]) * k, (a[1] - b[1]) * 110540);
}

const SITE = "https://irk656522.github.io/taoyuan-sewer-map/";
const xml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
function rss(cases) {
  const items = cases.filter(([, c]) => c.cat === "sewage")
    .sort((a, b) => (b[1].first + b[0]).localeCompare(a[1].first + a[0])).slice(0, 60)
    .map(([id, c]) => `<item><title>${xml(`${c.town}｜${c.loc}`)}</title><link>${SITE}#case=${xml(id)}</link><guid isPermaLink="false">${xml(id)}</guid>`
      + `<pubDate>${new Date(c.first + "T06:00:00+08:00").toUTCString()}</pubDate>`
      + `<description>${xml(`${c.name}。工期 ${c.start}～${c.stop}${c.traffic ? `。${c.traffic}` : ""}`)}</description></item>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>桃園污水管施工（新案件）</title><link>${SITE}</link>`
    + `<description>桃園市每天新出現的污水下水道施工</description><language>zh-TW</language>\n${items}\n</channel></rss>\n`;
}

async function areas() {
  const { json } = await req("SewageSewer/GetSewageExpectedAnnouncementAreaData", {});
  const features = json.map((a) => ({
    type: "Feature",
    geometry: wktToGeom(a.wkt_wgs84),
    properties: { id: a.id, year: a.year, name: a.name, note: a.note },
  })).filter((f) => f.geometry);
  await writeFile(DATA + "areas.geojson", JSON.stringify({ type: "FeatureCollection", features }));
  console.log(`areas: ${features.length} 區`);
}

// 污水「期程與範圍」：規劃中／施工中／已完工未通水／可接管，含預定可接管日
const SCHEDULE_STATUS = ["規劃中", "施工中", "已完工未通水", "可接管"];
async function schedule() {
  const r = await fetch(BASE + "SewageSewer/GetSewageFutureScheduleData");
  if (!r.ok) throw new Error(`schedule HTTP ${r.status}`);
  const list = await r.json();
  const features = list.map((a) => ({
    type: "Feature",
    geometry: wktToGeom(a.wkt_wgs84),
    properties: {
      id: a.id, name: a.name || "", outline: a.streetOutline || "", note: a.note || "",
      start: dotnetDate(a.startAt), end: dotnetDate(a.endOn),
      status: a.status, statusName: SCHEDULE_STATUS[a.status] || "",
      organizer: a.organizer || "", company: a.constructionCompany || "",
      docDate: dotnetDate(a.docAnnouncementDate), docNum: a.docNum || "",
    },
  })).filter((f) => f.geometry).sort((a, b) => a.properties.id - b.properties.id);
  await writeFile(DATA + "schedule.geojson", JSON.stringify({ type: "FeatureCollection", features }));
  const n = {}; for (const f of features) n[f.properties.statusName] = (n[f.properties.statusName] || 0) + 1;
  console.log(`schedule: ${features.length} 區`, n);
}

function wktToGeom(wkt) {
  if (!wkt) return null;
  const nums = (s) => s.trim().split(",").map((p) => p.trim().split(/\s+/).map(Number).map((n) => Math.round(n * 1e6) / 1e6));
  const m = wkt.match(/^\s*(MULTIPOLYGON|POLYGON|LINESTRING|MULTILINESTRING|POINT)\s*(.*)$/i);
  if (!m) return null;
  const type = m[1].toUpperCase(), body = m[2];
  if (type === "LINESTRING") return { type: "LineString", coordinates: nums(body.replace(/[()]/g, "")) };
  if (type === "POINT") return { type: "Point", coordinates: nums(body.replace(/[()]/g, ""))[0] };
  const rings = (s) => s.split(/\)\s*,\s*\(/).map((r) => nums(r.replace(/[()]/g, "")));
  if (type === "POLYGON") return { type: "Polygon", coordinates: rings(body.replace(/^\(|\)$/g, "").trim().replace(/^\(|\)$/g, "")) };
  if (type === "MULTILINESTRING") return { type: "MultiLineString", coordinates: rings(body.trim().replace(/^\(|\)$/g, "")) };
  // MULTIPOLYGON
  const polys = body.trim().replace(/^\(|\)$/g, "").split(/\)\s*\)\s*,\s*\(\s*\(/).map((p) => rings(p.replace(/^\(+|\)+$/g, "")));
  return { type: "MultiPolygon", coordinates: polys };
}

// 竣工管線：先用 cluster API 找出有資料的格子，再用 0.03° 方塊抓細節，遇到 400 就切小
const STEP = 0.03;
async function pipesFor(botName) {
  const clusterPath = botName ? "SewageSewer/GetBOTCompletionSewageMarkerClusterLayerDataInBounds" : "SewageSewer/GetCompletionSewageMarkerClusterLayerDataInBounds";
  const detailPath = botName ? "SewageSewer/GetBOTCompletionSewerLayerDataInBounds" : "SewageSewer/GetCompletionSewerLayerDataInBounds";
  const { json: cells } = await req(clusterPath, { ...TAOYUAN, BOTName: botName });
  const tiles = new Set(cells.map((c) => `${Math.floor(c.lng / STEP)},${Math.floor(c.lat / STEP)}`));
  const pipes = new Map();
  const fetchBox = async (b, depth = 0) => {
    const r = await req(detailPath, { ...b, BOTName: botName });
    if (r.status === 400 && depth < 4) {
      const mx = (b.minLng + b.maxLng) / 2, my = (b.minLat + b.maxLat) / 2;
      for (const q of [[b.minLng, b.minLat, mx, my], [mx, b.minLat, b.maxLng, my], [b.minLng, my, mx, b.maxLat], [mx, my, b.maxLng, b.maxLat]])
        await fetchBox({ minLng: q[0], minLat: q[1], maxLng: q[2], maxLat: q[3] }, depth + 1);
      return;
    }
    if (r.status === 400) { console.warn("放棄", b); return; }
    for (const p of r.json.Pipes || []) pipes.set(`${p.No}`, p);
    await sleep(300);
  };
  let n = 0;
  for (const t of tiles) {
    const [x, y] = t.split(",").map(Number);
    await fetchBox({ minLng: x * STEP, minLat: y * STEP, maxLng: (x + 1) * STEP, maxLat: (y + 1) * STEP });
    if (++n % 20 === 0) console.log(`  ${botName || "市府"} ${n}/${tiles.size}，${pipes.size} 條`);
  }
  return [...pipes.values()];
}

// TOWN_ID 有幾種寫法：6800700、68000070、68000070030 → 07（龜山）
const TOWNS = ["", "桃園區", "中壢區", "大溪區", "楊梅區", "蘆竹區", "大園區", "龜山區", "八德區", "龍潭區", "平鎮區", "新屋區", "觀音區", "復興區"];
export function townName(id) {
  const s = String(id || "");
  const n = s.startsWith("68000") && s.length >= 8 ? s.slice(5, 7) : s.startsWith("680") && s.length === 7 ? s.slice(3, 5) : "";
  return TOWNS[+n] || "未知";
}

export function buildStats(features) {
  const r1 = (m) => Math.round(m / 100) / 10; // 公尺 → 公里，一位小數
  const byTown = {}, byYear = {};
  let total = 0;
  for (const { properties: p } of features) {
    total += p.len;
    const t = (byTown[p.town] ||= { m: 0, count: 0, sys: {} });
    t.m += p.len; t.count++; t.sys[p.sys] = (t.sys[p.sys] || 0) + p.len;
    const y = p.date && p.date >= "1990" ? p.date.slice(0, 4) : "不明";
    byYear[y] = (byYear[y] || 0) + p.len;
  }
  return {
    updated: twDate(), count: features.length, km: Math.round(total / 1000),
    byTown: Object.fromEntries(Object.entries(byTown).sort((a, b) => b[1].m - a[1].m)
      .map(([k, v]) => [k, { km: r1(v.m), count: v.count, sys: Object.fromEntries(Object.entries(v.sys).map(([s, m]) => [s, r1(m)])) }])),
    byYear: Object.fromEntries(Object.entries(byYear).sort().map(([k, v]) => [k, r1(v)])),
  };
}

const dotnetDate = (s) => { const m = /Date\((-?\d+)\)/.exec(s || ""); return m ? new Date(+m[1] + 8 * 3600e3).toISOString().slice(0, 10) : ""; };

async function pipes() {
  const out = [];
  for (const bot of [null, ...BOT_NAMES]) {
    const list = await pipesFor(bot);
    for (const p of list) {
      const geom = p.wkt_wgs84 ? wktToGeom(p.wkt_wgs84) : (p.UMH_Lng ? { type: "LineString", coordinates: [[p.UMH_Lng, p.UMH_Lat], [p.DMH_Lng, p.DMH_Lat]] } : null);
      if (!geom) continue;
      out.push({
        type: "Feature", geometry: geom,
        properties: { sys: bot ? `${bot}BOT` : "市府", dia: p.DIA || 0, mat: p.PI_MAT || "", len: Math.round(p.PI_LENG || 0), proj: p.CONS_TIT || "", date: dotnetDate(p.CONS_DATE), town: townName(p.TOWN_ID) },
      });
    }
    console.log(`pipes ${bot || "市府"}: ${list.length} 條`);
  }
  // 以 sys+幾何 排序，內容沒變時輸出檔就不會變
  out.sort((a, b) => (a.properties.sys + JSON.stringify(a.geometry.coordinates[0])).localeCompare(b.properties.sys + JSON.stringify(b.geometry.coordinates[0])));
  // 一行一條，排序固定，git diff 才看得懂
  await writeFile(DATA + "pipes.geojson", '{"type":"FeatureCollection","features":[\n' + out.map((f) => JSON.stringify(f)).join(",\n") + "\n]}\n");
  const stats = buildStats(out);
  await writeFile(DATA + "pipes-stats.json", JSON.stringify(stats));
  // 每週留一筆快照，之後可以畫各區成長
  const histPath = DATA + "stats-history.json";
  const hist = existsSync(histPath) ? JSON.parse(await readFile(histPath, "utf8")) : [];
  const snap = { date: stats.updated, km: stats.km, count: stats.count, byTown: Object.fromEntries(Object.entries(stats.byTown).map(([t, v]) => [t, v.km])) };
  if (hist.at(-1)?.date === snap.date) hist.pop();
  hist.push(snap);
  await writeFile(histPath, JSON.stringify(hist));
  console.log(`pipes 共 ${stats.count} 條，約 ${stats.km} 公里`);
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) {
  const what = process.argv[2] || "all";
  await mkdir(DATA, { recursive: true });
  if (what === "construction" || what === "all") await construction();
  if (what === "areas" || what === "all") { await areas(); await schedule(); }
  if (what === "pipes" || what === "all") await pipes();
}

export { wktToGeom, parseShape, category };
