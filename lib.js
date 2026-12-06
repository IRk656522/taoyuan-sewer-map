// 純函式：瀏覽器與 node 測試都能用

// "日間：08:00-18:00，夜間：18:00-20:00" → [[480,1080],[1080,1200]]（分鐘）
export function parseTimeRanges(s) {
  const out = [];
  for (const m of String(s || "").matchAll(/(\d{1,2})[:：](\d{2})\s*[-~～至到]\s*(\d{1,2})[:：](\d{2})/g)) {
    const a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
    if (b > a) out.push([a, b]);
    else if (b < a) out.push([a, 1440], [0, b]); // 跨午夜
  }
  return out;
}

const ymd = (s) => String(s || "").replace(/\//g, "-").slice(0, 10);

// now: Date；回傳 live | off | ended | soon
export function workStatus(p, now = new Date()) {
  const tw = new Date(now.getTime() + 8 * 3600e3);
  const today = tw.toISOString().slice(0, 10);
  const mins = tw.getUTCHours() * 60 + tw.getUTCMinutes();
  if (p.Start && ymd(p.Start) > today) return "soon";
  if (p.stop && ymd(p.stop) < today) return "ended";
  const ranges = parseTimeRanges(p.ConstTime);
  if (!ranges.length) return "live"; // 沒寫時段就當整天
  return ranges.some(([a, b]) => mins >= a && mins < b) ? "live" : "off";
}

export const STATUS_LABEL = { live: "施工中", off: "非施工時段", ended: "已過工期", soon: "尚未開工" };

// 公尺距離
export function dist(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * rad, dLng = (b[0] - a[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// 點到線段距離（小範圍用平面近似）
export function distToSegment(p, a, b) {
  const k = Math.cos(p[1] * Math.PI / 180);
  const P = [p[0] * k, p[1]], A = [a[0] * k, a[1]], B = [b[0] * k, b[1]];
  const dx = B[0] - A[0], dy = B[1] - A[1];
  const t = dx || dy ? Math.max(0, Math.min(1, ((P[0] - A[0]) * dx + (P[1] - A[1]) * dy) / (dx * dx + dy * dy))) : 0;
  return dist(p, [(A[0] + t * dx) / k, A[1] + t * dy]);
}

export function distToGeometry(p, g) {
  const lines = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
  let best = Infinity;
  for (const l of lines) for (let i = 1; i < l.length; i++) best = Math.min(best, distToSegment(p, l[i - 1], l[i]));
  if (g.type === "Point") best = dist(p, g.coordinates);
  return best;
}

function inRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function inPolygon(p, g) {
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  return polys.some((rings) => inRing(p, rings[0]) && !rings.slice(1).some((h) => inRing(p, h)));
}

export function firstCoord(g) {
  return g.type === "Point" ? g.coordinates : g.coordinates[0];
}

// 距離工期結束還有幾天（含今天）；沒有結束日回傳 null
export function daysLeft(p, now = new Date()) {
  if (!p.stop) return null;
  const today = new Date(new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 10));
  const end = new Date(ymd(p.stop));
  return Math.round((end - today) / 864e5) + 1;
}
export const startsToday = (p, now = new Date()) => ymd(p.Start) === new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 10);

// 工期進度：第幾天、共幾天、百分比
export function progress(p, now = new Date()) {
  if (!p.Start || !p.stop) return null;
  const today = new Date(new Date(now.getTime() + 8 * 3600e3).toISOString().slice(0, 10));
  const s = new Date(ymd(p.Start)), e = new Date(ymd(p.stop));
  const total = Math.round((e - s) / 864e5) + 1;
  if (!(total > 0)) return null;
  const day = Math.min(total, Math.max(0, Math.round((today - s) / 864e5) + 1));
  return { day, total, pct: Math.round((day / total) * 100) };
}
