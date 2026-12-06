import assert from "node:assert/strict";
import { parseTimeRanges, workStatus, distToGeometry, inPolygon, dist } from "../lib.js";
import { wktToGeom, parseShape, category } from "../scripts/fetch.mjs";

assert.deepEqual(parseTimeRanges("日間：08:00-18:00，夜間：18:00-20:00"), [[480, 1080], [1080, 1200]]);
assert.deepEqual(parseTimeRanges("22:00-06:00"), [[1320, 1440], [0, 360]]);

const p = { Start: "2026/10/11", stop: "2026/12/09", ConstTime: "日間：08:00-18:00" };
const at = (s) => new Date(s + "+08:00");
assert.equal(workStatus(p, at("2026-12-06T10:00:00")), "live");
assert.equal(workStatus(p, at("2026-12-06T19:00:00")), "off");
assert.equal(workStatus(p, at("2026-12-10T10:00:00")), "ended");
assert.equal(workStatus(p, at("2026-10-01T10:00:00")), "soon");

const g = wktToGeom("LINESTRING (121.277119168517 24.9014465176852 , 121.277020331608 24.9013816965142)");
assert.equal(g.type, "LineString");
assert.deepEqual(g.coordinates[0], [121.277119, 24.901447]);
const poly = wktToGeom("POLYGON((121 24, 121.01 24, 121.01 24.01, 121 24.01, 121 24))");
assert.ok(inPolygon([121.005, 24.005], poly));
assert.ok(!inPolygon([121.02, 24.005], poly));
const mp = wktToGeom("MULTIPOLYGON(((121 24, 121.01 24, 121.01 24.01, 121 24)),((122 24, 122.01 24, 122.01 24.01, 122 24)))");
assert.equal(mp.coordinates.length, 2);
assert.ok(inPolygon([122.008, 24.002], mp));

assert.deepEqual(parseShape("121.219971,24.946619"), { type: "Point", coordinates: [121.219971, 24.946619] });
assert.equal(category({ ConstName: "桃園市中壢地區污水下水道系統興建工程", PPBName: "泉鼎水務股份有限公司" }), "sewage");
assert.equal(category({ ConstName: "雨水下水道改善工程", PPBName: "水務局" }), "rain");

const d = distToGeometry([121.0, 24.0001], { type: "LineString", coordinates: [[120.999, 24], [121.001, 24]] });
assert.ok(Math.abs(d - 11.1) < 0.5, d);
assert.ok(Math.abs(dist([121, 24], [121, 24.01]) - 1112) < 5);
console.log("ok");
import { daysLeft, startsToday } from "../lib.js";
assert.equal(daysLeft({ stop: "2026/12/09" }, new Date("2026-12-06T10:00:00+08:00")), 4);
assert.equal(daysLeft({ stop: "2026/12/06" }, new Date("2026-12-06T23:00:00+08:00")), 1);
assert.ok(startsToday({ Start: "2026/12/06" }, new Date("2026-12-06T01:00:00+08:00")));
console.log("ok2");
import { buildStats } from "../scripts/fetch.mjs";
const st = buildStats([
  { properties: { len: 1500, town: "桃園區", sys: "市府", date: "2005-03-01" } },
  { properties: { len: 500, town: "桃園區", sys: "桃園BOT", date: "2015-01-01" } },
  { properties: { len: 1000, town: "龜山區", sys: "市府", date: "" } },
]);
assert.equal(st.km, 3);
assert.deepEqual(Object.keys(st.byTown), ["桃園區", "龜山區"]);
assert.equal(st.byTown["桃園區"].km, 2);
assert.deepEqual(st.byYear, { 2005: 1.5, 2015: 0.5, 不明: 1 });
console.log("ok3");
import { townName } from "../scripts/fetch.mjs";
assert.equal(townName("6800700"), "龜山區");
assert.equal(townName("6801200"), "觀音區");
assert.equal(townName("68000030"), "大溪區");
assert.equal(townName("68000070030"), "龜山區");
assert.equal(townName("68500"), "未知");
console.log("ok4");
import { progress } from "../lib.js";
assert.deepEqual(progress({ Start: "2026/10/11", stop: "2026/12/09" }, new Date("2026-12-06T10:00:00+08:00")), { day: 57, total: 60, pct: 95 });
assert.deepEqual(progress({ Start: "2026/12/10", stop: "2026/12/19" }, new Date("2026-12-06T10:00:00+08:00")), { day: 0, total: 10, pct: 0 });
console.log("ok5");
