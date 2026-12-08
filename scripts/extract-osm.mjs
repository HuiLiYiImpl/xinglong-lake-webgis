import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const osmPath =
  process.env.OSM_AREA_JSON ||
  'C:\\Users\\19254\\.gemini\\antigravity\\brain\\d8f42ec0-a151-4423-8b50-dc5fda1af99f\\scratch\\osm_area.json';
const outPath = path.join(root, 'public', 'geo', 'xinglong.json');

const raw = JSON.parse(fs.readFileSync(osmPath, 'utf8'));
const nodes = new Map();
const ways = new Map();
const rels = new Map();

for (const el of raw.elements) {
  if (el.type === 'node') nodes.set(el.id, [el.lon, el.lat]);
  else if (el.type === 'way') ways.set(el.id, el);
  else if (el.type === 'relation') rels.set(el.id, el);
}

const ORIGIN_LNG = 104.08624655;
const ORIGIN_LAT = 30.39903035;
const M_LAT = 111320;
const M_LON = 111320 * Math.cos((ORIGIN_LAT * Math.PI) / 180);

function lngLatToXZ([lng, lat]) {
  return [(lng - ORIGIN_LNG) * M_LON, -(lat - ORIGIN_LAT) * M_LAT];
}
function xzToLngLat([x, z]) {
  return [+(ORIGIN_LNG + x / M_LON).toFixed(7), +(ORIGIN_LAT - z / M_LAT).toFixed(7)];
}

function stitchWays(wayIds) {
  const segs = wayIds
    .map((id) => ways.get(id)?.nodes?.slice())
    .filter((s) => s && s.length >= 2);
  const rings = [];
  while (segs.length) {
    let cur = segs.shift();
    let changed = true;
    while (changed && cur[0] !== cur[cur.length - 1]) {
      changed = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (s[0] === cur[cur.length - 1]) {
          cur = cur.concat(s.slice(1));
          segs.splice(i, 1);
          changed = true;
          break;
        }
        if (s[s.length - 1] === cur[cur.length - 1]) {
          cur = cur.concat(s.slice(0, -1).reverse());
          segs.splice(i, 1);
          changed = true;
          break;
        }
        if (s[s.length - 1] === cur[0]) {
          cur = s.slice(0, -1).concat(cur);
          segs.splice(i, 1);
          changed = true;
          break;
        }
        if (s[0] === cur[0]) {
          cur = s.slice(1).reverse().concat(cur);
          segs.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    const pts = cur.map((id) => nodes.get(id)).filter(Boolean);
    if (pts.length >= 4) rings.push(pts);
  }
  return rings;
}

function ringBBoxXZ(ring) {
  let minX = Infinity,
    maxX = -Infinity,
    minZ = Infinity,
    maxZ = -Infinity;
  for (const p of ring) {
    const [x, z] = lngLatToXZ(p);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
}

function pointInRingXZ(x, z, ringXZ) {
  let inside = false;
  for (let i = 0, j = ringXZ.length - 1; i < ringXZ.length; j = i++) {
    const [xi, zi] = ringXZ[i];
    const [xj, zj] = ringXZ[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToRingEdgeXZ(x, z, ringXZ) {
  let best = Infinity;
  for (let i = 0; i < ringXZ.length - 1; i++) {
    const [ax, az] = ringXZ[i];
    const [bx, bz] = ringXZ[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    const d = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
    if (d < best) best = d;
  }
  return best;
}

function polyAreaXZ(ringXZ) {
  let a = 0;
  for (let i = 0; i < ringXZ.length - 1; i++) {
    a += ringXZ[i][0] * ringXZ[i + 1][1] - ringXZ[i + 1][0] * ringXZ[i][1];
  }
  return Math.abs(a) * 0.5;
}

// 1. Lake relation/6959413
const lakeRel = rels.get(6959413);
if (!lakeRel) throw new Error('Missing relation 6959413');
const outerRings = stitchWays(
  lakeRel.members.filter((m) => m.role === 'outer').map((m) => m.ref),
);
const rawInnerRings = stitchWays(
  lakeRel.members.filter((m) => m.role === 'inner').map((m) => m.ref),
);

const innerRings = [];
const innerMeta = [];
for (const r of rawInnerRings) {
  const b = ringBBoxXZ(r);
  const dup = innerMeta.some(
    (m) =>
      Math.hypot(m.cx - b.cx, m.cz - b.cz) < 12 &&
      Math.abs(m.maxX - m.minX - (b.maxX - b.minX)) < 12,
  );
  if (!dup) {
    innerRings.push(r);
    innerMeta.push(b);
  }
}

const lakeOuterXZ = outerRings[0].map(lngLatToXZ);
const lakeHolesXZ = innerRings.map((r) => r.map(lngLatToXZ));

function isInLakeWater(x, z) {
  if (!pointInRingXZ(x, z, lakeOuterXZ)) return false;
  for (const h of lakeHolesXZ) {
    if (pointInRingXZ(x, z, h)) return false;
  }
  return true;
}

function distToLakeShore(x, z) {
  return distToRingEdgeXZ(x, z, lakeOuterXZ);
}

const siliconPoolWay = ways.get(1261402450);
const siliconPool = siliconPoolWay
  ? siliconPoolWay.nodes.map((id) => nodes.get(id)).filter(Boolean)
  : [];

// 2. Greenway loop (relation 18146669, 环兴隆湖)
//    Where the OSM bicycle route shares a vehicular avenue (湖畔路), shift the greenway ribbon +7.2 m lakeward
//    into the waterfront park verge so animated cars on 湖畔路 never drive on top of the pedestrian/bike greenway!
const gwRel = rels.get(18146669);
const greenwaySegments = [];
let greenwayLenM = 0;
if (gwRel) {
  const VEHICULAR_GW = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified']);
  for (const m of gwRel.members) {
    if (m.type !== 'way') continue;
    const w = ways.get(m.ref);
    if (!w) continue;
    const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean);
    if (pts.length < 2) continue;

    let outPtsLL = pts;
    if (w.tags && VEHICULAR_GW.has(w.tags.highway)) {
      const xz = pts.map(lngLatToXZ);
      const shiftedXZ = xz.map(([px, pz], i) => {
        const prev = xz[Math.max(0, i - 1)];
        const next = xz[Math.min(xz.length - 1, i + 1)];
        const dx = next[0] - prev[0];
        const dz = next[1] - prev[1];
        const l = Math.hypot(dx, dz) || 1;
        let nx = -dz / l;
        let nz = dx / l;
        const dPos = distToLakeShore(px + nx * 8, pz + nz * 8);
        const dNeg = distToLakeShore(px - nx * 8, pz - nz * 8);
        if (dNeg < dPos) { nx = -nx; nz = -nz; }
        const dCur = distToLakeShore(px, pz);
        const shift = Math.min(7.2, Math.max(0, dCur - 5.5));
        const sx = px + nx * shift;
        const sz = pz + nz * shift;
        return isInLakeWater(sx, sz) ? [px, pz] : [sx, sz];
      });
      outPtsLL = shiftedXZ.map(xzToLngLat);
    }

    greenwaySegments.push(outPtsLL.map(([lon, lat]) => [+lon.toFixed(6), +lat.toFixed(6)]));
    for (let i = 0; i < outPtsLL.length - 1; i++) {
      const a = lngLatToXZ(outPtsLL[i]);
      const b = lngLatToXZ(outPtsLL[i + 1]);
      greenwayLenM += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
}

// 3. Real pedestrian bridges over Xinglong Lake
const bridgeIds = [
  { id: 692976967, name: '兴隆湖5号桥', width: 5.0 },
  { id: 692976968, name: '兴隆湖3号桥', width: 4.5 },
  { id: 692976970, name: '兴隆湖4号桥', width: 4.5 },
  { id: 692976993, name: '兴隆湖1号桥', width: 5.0 },
  { id: 692976964, name: '兴隆湖2号桥', width: 4.5 },
  { id: 484751830, name: '烟雨桥', width: 5.2 },
  { id: 1052591119, name: '云桥', width: 4.8 },
];
const bridges = [];
for (const b of bridgeIds) {
  const w = ways.get(b.id);
  if (!w) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean);
  if (pts.length >= 2) {
    bridges.push({
      id: b.id,
      name: b.name,
      width: b.width,
      coords: pts.map(([lon, lat]) => [+lon.toFixed(6), +lat.toFixed(6)]),
    });
  }
}

// 4. North shore beach (兴隆长滩)
const northShorePts = [];
for (let i = 0; i < lakeOuterXZ.length - 1; i++) {
  const [x, z] = lakeOuterXZ[i];
  if (x >= 35 && x <= 385 && z < -780) northShorePts.push([x, z]);
}
northShorePts.sort((a, b) => a[0] - b[0]);
const beachPolygonXZ = [];
if (northShorePts.length >= 2) {
  for (const [x, z] of northShorePts) beachPolygonXZ.push([x, z + 3.5]);
  for (let i = northShorePts.length - 1; i >= 0; i--) {
    const [x, z] = northShorePts[i];
    beachPolygonXZ.push([x, z - 24.0]);
  }
  beachPolygonXZ.push(beachPolygonXZ[0]);
}

// 5. Hero Landmark Exclusion Zones (prevent any overlap with our 6 detailed Forma landmarks)
const heroExclusions = [
  { id: 'bookstore', name: '中信/浮响书店', lng: 104.07595, lat: 30.39666, radius: 46 },
  { id: 'planning_hall', name: '天府新区规划厅', lng: 104.078308, lat: 30.397406, radius: 64 },
  { id: 'unicorn_1', name: '独角兽岛1号馆', lng: 104.101614, lat: 30.399716, radius: 70 },
  { id: 'unicorn_2', name: '独角兽岛2号馆', lng: 104.10135, lat: 30.398365, radius: 120 },
  { id: 'unicorn_3', name: '独角兽岛3号馆', lng: 104.100387, lat: 30.397018, radius: 80 },
  { id: 'roadshow_pier', name: '路演中心&独角兽码头', lng: 104.09945, lat: 30.40005, radius: 64 },
  { id: 'silicon_cube', name: '成都超算中心硅立方', lng: 104.10615, lat: 30.3886, radius: 135 },
  { id: 'zhongjian_hq', name: '中建滨湖设计总部', lng: 104.08756, lat: 30.40835, radius: 74 },
  { id: 'jingrong_t1', name: '北岸主塔', lng: 104.08308, lat: 30.4083, radius: 52 },
  { id: 'jingrong_t2', name: '北岸西塔', lng: 104.08186, lat: 30.40757, radius: 46 },
  { id: 'jingrong_t3', name: '北岸东塔', lng: 104.08393, lat: 30.40789, radius: 44 },
  { id: 'beach_pavilion', name: '北岸兴隆长滩构筑物', lng: 104.08825, lat: 30.40662, radius: 42 },
  { id: 'floating_gallery', name: '跨湾浮水廊', lng: 104.07692, lat: 30.39822, radius: 42 },
].map((e) => {
  const [x, z] = lngLatToXZ([e.lng, e.lat]);
  return { ...e, x, z };
});

function hitsHeroExclusion(x, z, extraPad = 0) {
  for (const ex of heroExclusions) {
    if (Math.hypot(x - ex.x, z - ex.z) < ex.radius + extraPad) return true;
  }
  return false;
}

function circleRingLngLat(cx, cz, r, segs = 18) {
  const pts = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pts.push(xzToLngLat([cx + Math.cos(a) * r, cz + Math.sin(a) * r]));
  }
  return pts;
}

const exclusionGeoJSON = {
  type: 'FeatureCollection',
  features: [
    { id: 'bookstore_planning', lng: 104.0772, lat: 30.3971, radius: 195 },
    { id: 'unicorn_roadshow', lng: 104.1012, lat: 30.3982, radius: 390 },
    { id: 'silicon_campus', lng: 104.1063, lat: 30.3885, radius: 245 },
    { id: 'north_towers_hq', lng: 104.0852, lat: 30.4081, radius: 360 },
  ].map((ex) => {
    const [x, z] = lngLatToXZ([ex.lng, ex.lat]);
    return {
      type: 'Feature',
      properties: { id: ex.id },
      geometry: { type: 'Polygon', coordinates: [circleRingLngLat(x, z, ex.radius, 20)] },
    };
  }),
};

function deterministicRand(seed) {
  let s = (seed * 1664525 + 1013904223) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// 6. Real OSM building polygons (hero footprints excluded, styled consistently by name/location)
const osmBuildings = [];
const osmBuildingCenters = [];
for (const w of ways.values()) {
  if (!w.tags || !w.tags.building) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean);
  if (pts.length < 4) continue;
  const ringXZ = pts.map(lngLatToXZ);
  if (
    ringXZ[0][0] !== ringXZ[ringXZ.length - 1][0] ||
    ringXZ[0][1] !== ringXZ[ringXZ.length - 1][1]
  ) {
    ringXZ.push(ringXZ[0]);
  }
  const area = polyAreaXZ(ringXZ);
  if (area < 35) continue;
  const cx = ringXZ.reduce((a, p) => a + p[0], 0) / ringXZ.length;
  const cz = ringXZ.reduce((a, p) => a + p[1], 0) / ringXZ.length;
  if (Math.abs(cx) > 2500 || Math.abs(cz) > 1900) continue;
  if (hitsHeroExclusion(cx, cz, 8)) continue;
  if (isInLakeWater(cx, cz)) continue;

  const rnd = deterministicRand(w.id);
  const name = w.tags.name || '';
  let height = 18;
  let style = 'tech_ribbon';

  if (/驿|站|亭|厕/.test(name)) {
    height = 5.5 + Math.round(rnd() * 2.5);
    style = 'civic_terracotta';
  } else if (/公寓|宿舍/.test(name)) {
    height = 28 + Math.round(rnd() * 14);
    style = 'res_slab';
  } else if (/食堂|市民中心/.test(name)) {
    height = 14 + Math.round(rnd() * 8);
    style = 'research_courtyard';
  } else if (/银行|财富/.test(name)) {
    height = 46 + Math.round(rnd() * 20);
    style = 'tech_stepped';
  } else if (w.tags.height && !Number.isNaN(parseFloat(w.tags.height))) {
    height = parseFloat(w.tags.height);
  } else if (w.tags['building:levels']) {
    height = parseFloat(w.tags['building:levels']) * 3.8;
  } else if (area > 4000) {
    height = 24 + Math.round(rnd() * 18);
    style = 'research_courtyard';
  } else if (area > 1200) {
    height = 24 + Math.round(rnd() * 28);
    style = 'tech_ribbon';
  } else {
    height = 10 + Math.round(rnd() * 12);
    style = 'civic_terracotta';
  }

  osmBuildings.push({
    id: w.id,
    name,
    h: +height.toFixed(1),
    style,
    pts: ringXZ.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]),
  });
  osmBuildingCenters.push([cx, cz]);
}

// 7. Compound-Diverse yet Intra-Compound Orderly Buildings across ALL 99+ real OSM parcels!
// Each compound picks ONE distinct architectural typology (style + uniform footprint + uniform grid + ancillary gate/clubhouse)
// so neighboring compounds look distinctly different while every building INSIDE a compound is crisp and uniform.

const COMPOUND_ARCHETYPES = {
  res_slab: {
    // 浅瓷板式高层住宅小区 (crisp parallel E-W / street-aligned broad slabs)
    wRange: [34, 42],
    dRange: [12.5, 14.5],
    hRange: [44, 58],
    gapU: 18,
    gapV: 30,
    stagger: false,
    ancillary: { w: 18, d: 11, h: 7.5 },
  },
  res_point: {
    // 暖香槟点式双拼/品字塔楼小区 (uniform square point-towers on wider retail podiums)
    wRange: [20, 23],
    dRange: [18, 21],
    hRange: [54, 68],
    gapU: 24,
    gapV: 26,
    stagger: true,
    ancillary: { w: 22, d: 12, h: 8.5 },
  },
  res_garden: {
    // 现代退台花园洋房小高层小区 (uniform lower-density garden slabs with rooftop turf terraces)
    wRange: [30, 36],
    dRange: [14, 16],
    hRange: [24, 32],
    gapU: 16,
    gapV: 24,
    stagger: false,
    ancillary: { w: 16, d: 11, h: 6.5 },
  },
  tech_ribbon: {
    // 浅蓝灰现代科创办公园区 (uniform horizontal-ribbon corporate tech blocks)
    wRange: [38, 46],
    dRange: [19, 23],
    hRange: [28, 40],
    gapU: 20,
    gapV: 24,
    stagger: false,
    ancillary: { w: 20, d: 14, h: 10.0 },
  },
  tech_stepped: {
    // 银灰退台独栋总部园区 (uniform 2-tier stepped corporate villas with sky terraces)
    wRange: [32, 38],
    dRange: [24, 28],
    hRange: [34, 46],
    gapU: 22,
    gapV: 24,
    stagger: true,
    ancillary: { w: 18, d: 14, h: 9.0 },
  },
  research_courtyard: {
    // 浅砂岩院落式科研院所 (uniform twin-wing bridged research lab complexes)
    wRange: [34, 42],
    dRange: [22, 26],
    hRange: [18, 26],
    gapU: 20,
    gapV: 22,
    stagger: false,
    ancillary: { w: 22, d: 14, h: 9.5 },
  },
  civic_terracotta: {
    // 川西现代暖陶土文教/医疗/商业配套 (uniform overhanging-eave campus wings)
    wRange: [38, 48],
    dRange: [14, 18],
    hRange: [15, 22],
    gapU: 18,
    gapV: 24,
    stagger: false,
    ancillary: { w: 20, d: 13, h: 8.5 },
  },
};

function pickCompoundStyle(tags, parcelIndex) {
  const kind = tags.landuse || tags.amenity || '';
  const name = tags.name || '';

  if (
    ['school', 'university', 'hospital', 'kindergarten', 'education'].includes(kind) ||
    /中学|小学|幼儿园|医院|学院/.test(name)
  ) {
    return 'civic_terracotta';
  }
  if (
    kind === 'research_institute' ||
    kind === 'industrial' ||
    /科学院|研究所|实验室|研究院|铁路|地质|宇宙线|超算|水电/.test(name)
  ) {
    return 'research_courtyard';
  }
  if (kind === 'residential' || /社区|轩|园|锦城|澜岸|云璟|天境|天瀛|悦湖|河畔|卓越城|云筑|云熙|铂翠湾|北鑫苑/.test(name)) {
    // Rotate distinctly across the 3 residential compound styles so neighboring compounds always differ!
    const resStyles = ['res_slab', 'res_point', 'res_garden'];
    return resStyles[parcelIndex % resStyles.length];
  }
  if (kind === 'retail' || /方圆荟|TOPARK|广场|商业/.test(name)) {
    return 'tech_stepped';
  }
  if (kind === 'brownfield' || kind === 'greenfield' || tags.syntheticBlock === 'yes') {
    const allStyles = ['res_slab', 'res_garden', 'res_point', 'tech_ribbon', 'tech_stepped', 'research_courtyard', 'civic_terracotta'];
    return allStyles[parcelIndex % allStyles.length];
  }
  // Commercial / tech / construction business parks rotate across 3 distinct modern office/park typologies
  const parkStyles = ['tech_ribbon', 'tech_stepped', 'research_courtyard'];
  return parkStyles[parcelIndex % parkStyles.length];
}

// 6.5 Pre-index Water, Parks & Public Roads BEFORE Section 7 so newly discovered city blocks,
//     buildings, and internal compound roads NEVER overlap water, parks, or paved public streets!
function ringAABB(ring) {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [px, pz] of ring) {
    if (px < minx) minx = px;
    if (px > maxx) maxx = px;
    if (pz < minz) minz = pz;
    if (pz > maxz) maxz = pz;
  }
  return { minx, maxx, minz, maxz };
}

function isOnBeach(x, z) {
  return beachPolygonXZ.length >= 4 && pointInRingXZ(x, z, beachPolygonXZ);
}

// Comprehensive Water Exclusion Index (Xinglong Lake + Luxi River + ALL ponds, creeks, lagoons & mirror pool)
const extraWaterPolys = []; // { outer, inners, bbox }
function addWaterPoly(outerXZ, innersXZ = []) {
  if (!outerXZ || outerXZ.length < 4) return;
  extraWaterPolys.push({ outer: outerXZ, inners: innersXZ, bbox: ringAABB(outerXZ) });
}
if (siliconPool.length >= 4) {
  addWaterPoly(siliconPool.map(lngLatToXZ));
}
for (const w of ways.values()) {
  if (!w.tags) continue;
  const isWater =
    w.tags.natural === 'water' ||
    w.tags.waterway === 'riverbank' ||
    w.tags.landuse === 'reservoir' ||
    w.tags.landuse === 'basin' ||
    Boolean(w.tags.water);
  if (!isWater) continue;
  if (w.nodes.length < 4 || w.nodes[0] !== w.nodes[w.nodes.length - 1]) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length >= 4) addWaterPoly(pts);
}
const extraDryIslands = [];
for (const rel of rels.values()) {
  if (rel.id === 6959413 || !rel.tags) continue;
  const isWaterRel =
    rel.tags.natural === 'water' ||
    rel.tags.landuse === 'reservoir' ||
    Boolean(rel.tags.water);
  if (!isWaterRel) continue;
  const outWayIds = rel.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.ref);
  const inWayIds = rel.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.ref);
  const outRings = stitchWays(outWayIds).map((r) => r.map(lngLatToXZ));
  const inRings = stitchWays(inWayIds).map((r) => r.map(lngLatToXZ));
  for (const oring of outRings) addWaterPoly(oring, inRings);
  for (const iring of inRings) {
    if (iring.length >= 4) extraDryIslands.push(iring);
  }
}

const waterwayCell = 60;
const waterwayGrid = new Map();
for (const w of ways.values()) {
  if (!w.tags || !w.tags.waterway) continue;
  const ww = w.tags.waterway;
  if (ww !== 'river' && ww !== 'stream' && ww !== 'canal') continue;
  const halfW = ww === 'river' ? 36.0 : 9.0;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    if (Math.min(Math.abs(ax), Math.abs(bx)) > 2700 && Math.min(Math.abs(az), Math.abs(bz)) > 2100) continue;
    const minCx = Math.floor((Math.min(ax, bx) - halfW) / waterwayCell);
    const maxCx = Math.floor((Math.max(ax, bx) + halfW) / waterwayCell);
    const minCz = Math.floor((Math.min(az, bz) - halfW) / waterwayCell);
    const maxCz = Math.floor((Math.max(az, bz) + halfW) / waterwayCell);
    for (let gx = minCx; gx <= maxCx; gx++) {
      for (let gz = minCz; gz <= maxCz; gz++) {
        const k = `${gx},${gz}`;
        if (!waterwayGrid.has(k)) waterwayGrid.set(k, []);
        waterwayGrid.get(k).push([ax, az, bx, bz, halfW]);
      }
    }
  }
}

function isInAnyWater(x, z, shoreMargin = 3.2) {
  if (pointInRingXZ(x, z, lakeOuterXZ)) {
    let onDryIsland = false;
    for (const h of lakeHolesXZ) {
      if (pointInRingXZ(x, z, h)) {
        if (distToRingEdgeXZ(x, z, h) < 2.6) return true;
        onDryIsland = true;
        break;
      }
    }
    if (!onDryIsland) return true;
  } else if (shoreMargin > 0 && distToRingEdgeXZ(x, z, lakeOuterXZ) < shoreMargin) {
    return true;
  }
  for (const wp of extraWaterPolys) {
    const b = wp.bbox;
    if (x < b.minx - 3 || x > b.maxx + 3 || z < b.minz - 3 || z > b.maxz + 3) continue;
    if (pointInRingXZ(x, z, wp.outer)) {
      let inInner = false;
      for (const ir of wp.inners) {
        if (pointInRingXZ(x, z, ir) && distToRingEdgeXZ(x, z, ir) >= 2.2) {
          inInner = true;
          break;
        }
      }
      if (!inInner) return true;
    } else if (distToRingEdgeXZ(x, z, wp.outer) < 2.2) {
      return true;
    }
  }
  const wk = `${Math.floor(x / waterwayCell)},${Math.floor(z / waterwayCell)}`;
  const wsegs = waterwayGrid.get(wk);
  if (wsegs) {
    for (const [ax, az, bx, bz, hw] of wsegs) {
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < hw) return true;
    }
  }
  return false;
}

// Real OSM Park, Greenbelt, Wetland & Farmland Polygons (protected from synthetic urban infill!)
const parkPolys = [];
const protectedParkPolys = [];
for (const w of ways.values()) {
  if (!w.tags) continue;
  const isPark =
    w.tags.leisure === 'park' ||
    w.tags.leisure === 'garden' ||
    w.tags.landuse === 'grass' ||
    w.tags.landuse === 'forest' ||
    w.tags.landuse === 'meadow' ||
    w.tags.landuse === 'recreation_ground' ||
    w.tags.natural === 'wood' ||
    w.tags.natural === 'scrub';
  const isProtectedOpenLand =
    w.id === 836845520 ||
    w.id === 571260765 ||
    w.tags.leisure === 'park' ||
    w.tags.natural === 'wood' ||
    w.tags.natural === 'wetland' ||
    w.tags.natural === 'scrub' ||
    w.tags.landuse === 'forest' ||
    w.tags.landuse === 'meadow' ||
    w.tags.landuse === 'farmland' ||
    w.tags.landuse === 'orchard' ||
    w.tags.landuse === 'recreation_ground' ||
    /山地公园/.test(w.tags.name || '');
  if (!isPark && !isProtectedOpenLand) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length >= 4) {
    const entry = { id: w.id, name: w.tags.name || '', pts, bbox: ringAABB(pts) };
    if (isPark) parkPolys.push(entry);
    if (isProtectedOpenLand) {
      protectedParkPolys.push(entry);
    }
  }
}
for (const rel of rels.values()) {
  if (!rel.tags) continue;
  const isParkRel =
    rel.tags.leisure === 'park' ||
    rel.tags.natural === 'wood' ||
    rel.tags.landuse === 'forest';
  const isProtectedRel =
    isParkRel ||
    rel.tags.natural === 'wetland' ||
    rel.tags.natural === 'scrub' ||
    rel.tags.landuse === 'meadow' ||
    rel.tags.landuse === 'farmland' ||
    rel.tags.landuse === 'orchard' ||
    rel.tags.landuse === 'recreation_ground';
  if (!isProtectedRel) continue;
  const outWayIds = rel.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.ref);
  for (const r of stitchWays(outWayIds)) {
    const xz = r.map(lngLatToXZ);
    if (xz.length >= 4) {
      const entry = { id: rel.id, name: rel.tags.name || '', pts: xz, bbox: ringAABB(xz) };
      if (isParkRel) parkPolys.push(entry);
      protectedParkPolys.push(entry);
    }
  }
}
function isInProtectedPark(x, z) {
  for (const poly of protectedParkPolys) {
    const b = poly.bbox;
    if (x < b.minx || x > b.maxx || z < b.minz || z > b.maxz) continue;
    if (pointInRingXZ(x, z, poly.pts)) return true;
  }
  return false;
}

// Public OSM Street Network Spatial Index
const roadCell = 45;
const roadGrid = new Map();
const publicRoadGrid = new Map();
const publicRoadSegs = [];
const roadWays = [];
const TREE_HIGHWAYS = new Set([
  'trunk',
  'trunk_link',
  'primary',
  'primary_link',
  'secondary',
  'secondary_link',
  'tertiary',
  'tertiary_link',
  'residential',
  'unclassified',
  'service',
  'cycleway',
  'footway',
  'pedestrian',
]);

function indexSegIntoGrid(grid, ax, az, bx, bz, halfRoadW) {
  const pad = halfRoadW + 4.0;
  const minCx = Math.floor((Math.min(ax, bx) - pad) / roadCell);
  const maxCx = Math.floor((Math.max(ax, bx) + pad) / roadCell);
  const minCz = Math.floor((Math.min(az, bz) - pad) / roadCell);
  const maxCz = Math.floor((Math.max(az, bz) + pad) / roadCell);
  for (let gx = minCx; gx <= maxCx; gx++) {
    for (let gz = minCz; gz <= maxCz; gz++) {
      const k = `${gx},${gz}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push([ax, az, bx, bz, halfRoadW]);
    }
  }
}

function indexRoadSegment(ax, az, bx, bz, halfRoadW) {
  indexSegIntoGrid(roadGrid, ax, az, bx, bz, halfRoadW);
}

for (const w of ways.values()) {
  if (!w.tags || !TREE_HIGHWAYS.has(w.tags.highway)) continue;
  if (w.tags.tunnel === 'yes') continue;
  const isBridge = w.tags.bridge === 'yes';
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length < 2) continue;
  if (pts.every(([x, z]) => Math.abs(x) > 2700 || Math.abs(z) > 2050)) continue;
  // Do not plant roadside avenue trees along bridges, but DO index bridge decks into road collision grids!
  if (!isBridge) {
    roadWays.push({ highway: w.tags.highway, pts });
  }

  const isMajor = [
    'trunk',
    'trunk_link',
    'primary',
    'primary_link',
    'secondary',
    'secondary_link',
    'tertiary',
    'tertiary_link',
    'residential',
    'unclassified',
  ].includes(w.tags.highway);
  if (!isMajor) continue;
  const halfRoadW =
    w.tags.highway === 'trunk'
      ? 10.6
      : w.tags.highway === 'primary' || w.tags.highway === 'trunk_link'
        ? 8.8
        : w.tags.highway === 'secondary' || w.tags.highway === 'tertiary' || w.tags.highway === 'primary_link'
          ? 7.2
          : 5.8;
  for (let i = 0; i < pts.length - 1; i++) {
    indexRoadSegment(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], halfRoadW);
    indexSegIntoGrid(publicRoadGrid, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], halfRoadW);
    if (!isBridge) {
      publicRoadSegs.push([pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]]);
    }
  }
}

function hitsGridRoad(grid, x, z, extraPad = 0) {
  const k = `${Math.floor(x / roadCell)},${Math.floor(z / roadCell)}`;
  const segs = grid.get(k);
  if (!segs) return false;
  for (const [ax, az, bx, bz, hw] of segs) {
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
    if (Math.hypot(x - (ax + t * dx), z - (az + t * dz)) < hw + extraPad) return true;
  }
  return false;
}

function hitsAnyRoad(x, z, extraPad = 0) {
  return hitsGridRoad(roadGrid, x, z, extraPad);
}

function hitsPublicRoad(x, z, extraPad = 0) {
  return hitsGridRoad(publicRoadGrid, x, z, extraPad);
}

// 7. Compound-Diverse yet Intra-Compound Orderly Buildings + Internal Compound Roads across ALL Urban Parcels!
// Gather parcel polygons from OSM landuse/amenity ways + multipolygons + empty road-bounded city blocks!
const parcelEntries = [];
const allowedKinds = new Set([
  'commercial',
  'residential',
  'industrial',
  'governmental',
  'institutional',
  'retail',
  'bank',
  'education',
  'school',
  'university',
  'hospital',
  'research_institute',
  'kindergarten',
]);

for (const w of ways.values()) {
  if (!w.tags) continue;
  const kind = w.tags.landuse || w.tags.amenity || '';
  if (!allowedKinds.has(kind)) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean);
  if (pts.length < 4) continue;
  const ringXZ = pts.map(lngLatToXZ);
  parcelEntries.push({ id: w.id, tags: w.tags, ringXZ, bbox: ringAABB(ringXZ), isRoadBlock: false });
}

for (const r of rels.values()) {
  if (!r.tags || r.tags.type !== 'multipolygon') continue;
  const kind = r.tags.landuse || r.tags.amenity || '';
  if (!allowedKinds.has(kind)) continue;
  if (r.tags.name && /独角兽|科创生态岛/.test(r.tags.name)) continue;
  const outers = stitchWays(
    r.members.filter((m) => m.role === 'outer' && m.type === 'way').map((m) => m.ref),
  );
  for (let idx = 0; idx < outers.length; idx++) {
    const ringXZ = outers[idx].map(lngLatToXZ);
    parcelEntries.push({
      id: r.id * 10 + idx,
      tags: r.tags,
      ringXZ,
      bbox: ringAABB(ringXZ),
      isRoadBlock: false,
    });
  }
}

// 7.0 Discover Remaining Empty City Blocks Directly from Real OSM Street Planar Faces!
// Every closed minimal face bounded by real OSM roads that isn't water/park/lakeside-greenbelt/existing-parcel
// becomes a clean, street-aligned residential or tech-garden compound!
{
  const BLOCK_ROAD_TYPES = new Set(['trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'service']);
  const adj = new Map();
  const nodePos = new Map();
  const addEdge = (a, b) => {
    if (a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a).add(b);
    adj.get(b).add(a);
  };
  for (const w of ways.values()) {
    if (!w.tags || !BLOCK_ROAD_TYPES.has(w.tags.highway)) continue;
    if (w.tags.bridge === 'yes' || w.tags.tunnel === 'yes') continue;
    for (let i = 0; i < w.nodes.length; i++) {
      const nid = w.nodes[i];
      const p = nodes.get(nid);
      if (!p) continue;
      const xz = lngLatToXZ(p);
      nodePos.set(nid, xz);
      if (i > 0 && nodePos.has(w.nodes[i - 1])) {
        const prev = nodePos.get(w.nodes[i - 1]);
        if (Math.abs(xz[0]) < 2600 && Math.abs(xz[1]) < 2000 && Math.abs(prev[0]) < 2600 && Math.abs(prev[1]) < 2000) {
          addEdge(w.nodes[i - 1], nid);
        }
      }
    }
  }
  // Iteratively prune degree-1 dangling street stubs so dead-ends never break planar city-block cycles
  let pruned = true;
  while (pruned) {
    pruned = false;
    for (const [u, nbrs] of adj.entries()) {
      if (nbrs.size <= 1) {
        for (const v of nbrs) adj.get(v)?.delete(u);
        adj.delete(u);
        pruned = true;
      }
    }
  }

  const sortedAdj = new Map();
  for (const [u, nbrs] of adj.entries()) {
    const [ux, uz] = nodePos.get(u);
    const arr = [...nbrs]
      .map((v) => {
        const [vx, vz] = nodePos.get(v);
        return { v, ang: Math.atan2(vz - uz, vx - ux) };
      })
      .sort((a, b) => a.ang - b.ang);
    sortedAdj.set(u, arr.map((item) => item.v));
  }

  const visited = new Set();
  const existingParcels = parcelEntries.slice();
  let syntheticId = 9000001;

  for (const [u, nbrs] of sortedAdj.entries()) {
    for (const v of nbrs) {
      if (visited.has(`${u}->${v}`)) continue;
      const ring = [];
      let curU = u;
      let curV = v;
      let steps = 0;
      let closed = false;
      while (steps < 220) {
        const k = `${curU}->${curV}`;
        if (visited.has(k)) break;
        visited.add(k);
        ring.push(nodePos.get(curU));
        const list = sortedAdj.get(curV);
        if (!list || list.length === 0) break;
        const idx = list.indexOf(curU);
        const next = list[(idx - 1 + list.length) % list.length];
        curU = curV;
        curV = next;
        steps++;
        if (curU === u && curV === v) {
          closed = true;
          break;
        }
      }
      if (!closed || ring.length < 4) continue;
      ring.push(ring[0]);

      // Signed area filter: keep real interior urban blocks (4,200 .. 210,000 m²)
      let sArea = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        sArea += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      }
      sArea *= 0.5;
      if (sArea < 4200 || sArea > 210000) continue;

      const bbox = ringAABB(ring);
      const cx = (bbox.minx + bbox.maxx) * 0.5;
      const cz = (bbox.minz + bbox.maxz) * 0.5;
      if (Math.abs(cx) > 2560 || Math.abs(cz) > 1880) continue;
      // Preserve the entire lush lakeside greenbelt park around Xinglong Lake!
      if (isInAnyWater(cx, cz, 12) || distToLakeShore(cx, cz) < 68) continue;
      if (hitsHeroExclusion(cx, cz, 20)) continue;

      // Sample interior points to skip protected mountain park, water channels, or existing OSM parcels
      let insideCount = 0;
      let badCount = 0;
      let existingCount = 0;
      for (let sx = 0; sx < 4; sx++) {
        for (let sz = 0; sz < 4; sz++) {
          const px = bbox.minx + ((sx + 0.5) / 4) * (bbox.maxx - bbox.minx);
          const pz = bbox.minz + ((sz + 0.5) / 4) * (bbox.maxz - bbox.minz);
          if (!pointInRingXZ(px, pz, ring)) continue;
          insideCount++;
          if (isInAnyWater(px, pz, 6) || isOnBeach(px, pz) || isInProtectedPark(px, pz)) badCount++;
          for (const ep of existingParcels) {
            if (px < ep.bbox.minx || px > ep.bbox.maxx || pz < ep.bbox.minz || pz > ep.bbox.maxz) continue;
            if (pointInRingXZ(px, pz, ep.ringXZ)) {
              existingCount++;
              break;
            }
          }
        }
      }
      if (insideCount === 0) continue;
      if (badCount / insideCount > 0.25) continue;
      if (existingCount / insideCount > 0.28) continue;

      // Alternate newly filled blocks cleanly between residential garden communities & modern tech parks
      const landuse = syntheticId % 3 === 0 ? 'commercial' : 'residential';
      parcelEntries.push({
        id: syntheticId++,
        tags: { landuse, syntheticBlock: 'yes' },
        ringXZ: ring,
        bbox,
        isRoadBlock: true,
      });
    }
  }
}

// Sort parcels deterministically by spatial position so neighboring compounds receive contrasting styles!
parcelEntries.sort((a, b) => {
  const ax = a.ringXZ[0][0] + a.ringXZ[0][1] * 0.7;
  const bx = b.ringXZ[0][0] + b.ringXZ[0][1] * 0.7;
  return ax - bx;
});

const contextBuildings = [];
const compoundRoads = []; // [x1, z1, x2, z2, width, kind] (0 = asphalt vehicular, 1 = granite walkway)
const compoundPlazas = []; // [cx, cz, w, d, rotY]
const styleCounts = {};
let parcelCounter = 0;
let populatedCompounds = 0;
const populatedParcels = [];

// Global building spatial hash updated incrementally so overlapping parcels NEVER collide!
const bldgCell = 40;
const bldgGrid = new Map();
function indexBldgCircle(x, z, r) {
  const minCx = Math.floor((x - r) / bldgCell);
  const maxCx = Math.floor((x + r) / bldgCell);
  const minCz = Math.floor((z - r) / bldgCell);
  const maxCz = Math.floor((z + r) / bldgCell);
  for (let gx = minCx; gx <= maxCx; gx++) {
    for (let gz = minCz; gz <= maxCz; gz++) {
      const k = `${gx},${gz}`;
      if (!bldgGrid.has(k)) bldgGrid.set(k, []);
      bldgGrid.get(k).push([x, z, r]);
    }
  }
}
function hitsAnyBldg(x, z, extraR = 0) {
  const k = `${Math.floor(x / bldgCell)},${Math.floor(z / bldgCell)}`;
  const list = bldgGrid.get(k);
  if (!list) return false;
  for (const [bx, bz, r] of list) {
    if (Math.hypot(x - bx, z - bz) < r + extraR) return true;
  }
  return false;
}
for (const ob of osmBuildings) {
  const b = ringAABB(ob.pts);
  indexBldgCircle((b.minx + b.maxx) * 0.5, (b.minz + b.maxz) * 0.5, Math.hypot(b.maxx - b.minx, b.maxz - b.minz) * 0.5 + 2.4);
}

for (const parcel of parcelEntries) {
  const { id, tags, ringXZ, isRoadBlock } = parcel;
  const name = tags.name || '';
  if (/独角兽|科创生态岛|超算中心|规划厅|中信书店|中建滨湖设计总部/.test(name)) continue;

  const area = polyAreaXZ(ringXZ);
  if (area < 2400 || area > 260000) continue;

  const { minx: minX, maxx: maxX, minz: minZ, maxz: maxZ } = parcel.bbox;
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  if (Math.abs(cx) > 2580 || Math.abs(cz) > 1900) continue;

  // Pick ONE uniform architectural archetype for this entire compound!
  const style = pickCompoundStyle(tags, parcelCounter++);
  const spec = COMPOUND_ARCHETYPES[style];
  const rnd = deterministicRand(id + 313);

  const bw = +(spec.wRange[0] + rnd() * (spec.wRange[1] - spec.wRange[0])).toFixed(1);
  const bd = +(spec.dRange[0] + rnd() * (spec.dRange[1] - spec.dRange[0])).toFixed(1);
  const dShoreCenter = distToLakeShore(cx, cz);
  const heightScale = dShoreCenter < 180 ? 0.78 : dShoreCenter < 420 ? 0.92 : 1.05;
  const compoundH = +(
    (spec.hRange[0] + rnd() * (spec.hRange[1] - spec.hRange[0])) *
    heightScale
  ).toFixed(1);
  const frontRowH = +(compoundH * 0.82).toFixed(1);

  // Align the ENTIRE compound strictly to its longest boundary street edge!
  let bestLen = 0;
  let angle = 0;
  for (let i = 0; i < ringXZ.length - 1; i++) {
    const dx = ringXZ[i + 1][0] - ringXZ[i][0];
    const dz = ringXZ[i + 1][1] - ringXZ[i][1];
    const l = Math.hypot(dx, dz);
    if (l > bestLen) {
      bestLen = l;
      angle = Math.atan2(dz, dx);
    }
  }

  const cosA = Math.cos(-angle);
  const sinA = Math.sin(-angle);
  const rotPts = ringXZ.map(([x, z]) => [
    (x - cx) * cosA - (z - cz) * sinA,
    (x - cx) * sinA + (z - cz) * cosA,
  ]);
  let uMin = Infinity,
    uMax = -Infinity,
    vMin = Infinity,
    vMax = -Infinity;
  for (const [u, v] of rotPts) {
    if (u < uMin) uMin = u;
    if (u > uMax) uMax = u;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }

  const cosB = Math.cos(angle);
  const sinB = Math.sin(angle);
  const toWorld = (u, v) => [cx + u * cosB - v * sinB, cz + u * sinB + v * cosB];
  const stepU = bw + spec.gapU;
  const stepV = bd + spec.gapV;
  const margin = isRoadBlock ? 15.5 : 10.5;
  const edgeClear = isRoadBlock ? 9.5 : 4.5;
  const placedInParcel = [];

  const canPlaceBox = (u, v, w, d) => {
    const hw = w * 0.5 + 3.0;
    const hd = d * 0.5 + 3.0;
    const [wx, wz] = toWorld(u, v);
    if (!pointInRingXZ(wx, wz, ringXZ)) return null;
    if (isInAnyWater(wx, wz, 14) || isOnBeach(wx, wz) || distToLakeShore(wx, wz) < 32) return null;
    if (isRoadBlock && isInProtectedPark(wx, wz)) return null;
    if (hitsHeroExclusion(wx, wz, 8)) return null;
    if (hitsAnyRoad(wx, wz, 2.0)) return null;

    for (const [obx, obz] of osmBuildingCenters) {
      if (Math.hypot(wx - obx, wz - obz) < Math.max(w, d) * 0.72 + 12) return null;
    }
    if (hitsAnyBldg(wx, wz, Math.hypot(w, d) * 0.45)) return null;
    for (const p of placedInParcel) {
      if (Math.hypot(wx - p.x, wz - p.z) < (Math.max(w, d) + Math.max(p.w, p.d)) * 0.55) return null;
    }

    const checkPts = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
      [0, -hd],
      [0, hd],
      [-hw, 0],
      [hw, 0],
    ].map(([du, dv]) => toWorld(u + du, v + dv));
    for (const [px, pz] of checkPts) {
      if (!pointInRingXZ(px, pz, ringXZ)) return null;
      if (distToRingEdgeXZ(px, pz, ringXZ) < edgeClear) return null;
      if (isInAnyWater(px, pz, 6) || hitsHeroExclusion(px, pz, 4)) return null;
      if (hitsAnyRoad(px, pz, 1.8)) return null;
    }
    return { wx, wz };
  };

  const usableU = Math.max(0, uMax - uMin - 2 * margin - bw);
  const usableV = Math.max(0, vMax - vMin - 2 * margin - bd);
  const cols = Math.min(8, Math.floor(usableU / stepU) + 1);
  const rows = Math.min(6, Math.floor(usableV / stepV) + 1);
  const startU = (uMin + uMax) * 0.5 - ((cols - 1) * stepU) * 0.5;
  const startV = (vMin + vMax) * 0.5 - ((rows - 1) * stepV) * 0.5;

  let addedMain = 0;
  for (let r = 0; r < rows && addedMain < 20; r++) {
    const rowStagger = spec.stagger && r % 2 === 1 ? stepU * 0.45 : 0;
    for (let c = 0; c < cols && addedMain < 20; c++) {
      const u = startU + c * stepU + rowStagger;
      const v = startV + r * stepV;
      const hit = canPlaceBox(u, v, bw, bd);
      if (!hit) continue;

      const dShore = distToLakeShore(hit.wx, hit.wz);
      const h = dShore < dShoreCenter - 25 && rows >= 2 ? frontRowH : compoundH;
      const bldg = {
        x: +hit.wx.toFixed(1),
        z: +hit.wz.toFixed(1),
        w: bw,
        d: bd,
        h,
        rotY: +(-angle).toFixed(4),
        style,
        role: 'main',
      };
      contextBuildings.push(bldg);
      indexBldgCircle(bldg.x, bldg.z, Math.hypot(bw, bd) * 0.50 + 2.4);
      placedInParcel.push({ ...bldg, u, v, r, c });
      styleCounts[style] = (styleCounts[style] || 0) + 1;
      addedMain++;
    }
  }

  // Add 1–2 orderly low-rise ancillary buildings (gatehouse / clubhouse / corner service pavilion)
  if (addedMain >= 2) {
    const anc = spec.ancillary;
    const ancCandidates = [
      [uMin + margin + anc.w * 0.6, vMin + margin + anc.d * 0.6],
      [uMax - margin - anc.w * 0.6, vMin + margin + anc.d * 0.6],
      [(uMin + uMax) * 0.5, vMin + margin + anc.d * 0.6],
      [(uMin + uMax) * 0.5, vMax - margin - anc.d * 0.6],
    ];
    let addedAnc = 0;
    for (const [au, av] of ancCandidates) {
      if (addedAnc >= 2) break;
      const hit = canPlaceBox(au, av, anc.w, anc.d);
      if (!hit) continue;
      const bldg = {
        x: +hit.wx.toFixed(1),
        z: +hit.wz.toFixed(1),
        w: anc.w,
        d: anc.d,
        h: anc.h,
        rotY: +(-angle).toFixed(4),
        style,
        role: 'ancillary',
      };
      contextBuildings.push(bldg);
      indexBldgCircle(bldg.x, bldg.z, Math.hypot(anc.w, anc.d) * 0.50 + 2.4);
      placedInParcel.push({ ...bldg, u: au, v: av, r: -1, c: -1 });
      styleCounts[style] = (styleCounts[style] || 0) + 1;
      addedAnc++;
    }
  }

  if (placedInParcel.length === 0) continue;
  populatedCompounds++;
  populatedParcels.push(parcel);

  // 7B. Architectural Internal Compound Road & Plaza Network (inside EVERY compound!)
  //     Generates perimeter fire/vehicular loop road + inter-row lanes + central spine + gate entrance driveways
  //     + building entrance granite walkways + central courtyard plaza, strictly clipped inside the parcel!
  const mainBldgs = placedInParcel.filter((p) => p.role === 'main');
  if (mainBldgs.length >= 2) {
    const hitsLocalBldg = (u, v, pad) => {
      for (const b of placedInParcel) {
        if (Math.abs(u - b.u) < b.w * 0.5 + pad && Math.abs(v - b.v) < b.d * 0.5 + pad) return true;
      }
      return false;
    };

    const emitClippedRoad = (u0, v0, u1, v1, width, kind, allowToEdge = false) => {
      const len = Math.hypot(u1 - u0, v1 - v0);
      if (len < 4) return;
      const steps = Math.max(4, Math.ceil(len / 3.5));
      const padBldg = width * 0.5 + 0.9;
      const minEdge = allowToEdge ? 0.5 : isRoadBlock ? 7.5 : 3.2;

      let segStart = null;
      let prevPt = null;
      const flushSeg = () => {
        if (segStart && prevPt && Math.hypot(prevPt[0] - segStart[0], prevPt[1] - segStart[1]) >= 4.0) {
          const [x0, z0] = toWorld(segStart[0], segStart[1]);
          const [x1, z1] = toWorld(prevPt[0], prevPt[1]);
          compoundRoads.push([+x0.toFixed(1), +z0.toFixed(1), +x1.toFixed(1), +z1.toFixed(1), width, kind]);
          // Register internal road into roadGrid so trees/shrubs frame it cleanly instead of growing on asphalt!
          indexRoadSegment(x0, z0, x1, z1, width * 0.5 + 1.2);
        }
        segStart = null;
        prevPt = null;
      };

      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const u = u0 + (u1 - u0) * t;
        const v = v0 + (v1 - v0) * t;
        const [wx, wz] = toWorld(u, v);
        const ok =
          pointInRingXZ(wx, wz, ringXZ) &&
          distToRingEdgeXZ(wx, wz, ringXZ) >= minEdge &&
          !isInAnyWater(wx, wz, 4) &&
          !isOnBeach(wx, wz) &&
          !hitsHeroExclusion(wx, wz, 4) &&
          !hitsLocalBldg(u, v, padBldg);
        if (ok) {
          if (!segStart) segStart = [u, v];
          prevPt = [u, v];
        } else {
          flushSeg();
        }
      }
      flushSeg();
    };

    let bUMin = Infinity, bUMax = -Infinity, bVMin = Infinity, bVMax = -Infinity;
    const rowVSet = new Map();
    const colUSet = new Map();
    for (const b of mainBldgs) {
      bUMin = Math.min(bUMin, b.u - b.w * 0.5);
      bUMax = Math.max(bUMax, b.u + b.w * 0.5);
      bVMin = Math.min(bVMin, b.v - b.d * 0.5);
      bVMax = Math.max(bVMax, b.v + b.d * 0.5);
      rowVSet.set(b.r, b.v);
      colUSet.set(b.c, b.u);
    }

    const ringU0 = bUMin - 5.2;
    const ringU1 = bUMax + 5.2;
    const ringV0 = bVMin - 5.2;
    const ringV1 = bVMax + 5.2;

    // 1. Perimeter Fire / Vehicular Ring Road (4.8 m wide asphalt)
    emitClippedRoad(ringU0, ringV0, ringU1, ringV0, 4.8, 0, false);
    emitClippedRoad(ringU1, ringV0, ringU1, ringV1, 4.8, 0, false);
    emitClippedRoad(ringU1, ringV1, ringU0, ringV1, 4.8, 0, false);
    emitClippedRoad(ringU0, ringV1, ringU0, ringV0, 4.8, 0, false);

    // 2. Inter-Row Courtyard Vehicular Lanes (3.8 m wide asphalt)
    const sortedRowVs = [...rowVSet.values()].sort((a, b) => a - b);
    const laneVs = [ringV0];
    for (let i = 0; i < sortedRowVs.length - 1; i++) {
      const vMid = (sortedRowVs[i] + sortedRowVs[i + 1]) * 0.5;
      emitClippedRoad(ringU0, vMid, ringU1, vMid, 3.8, 0, false);
      laneVs.push(vMid);
    }
    laneVs.push(ringV1);

    // 3. Central Cross-Spine Driveway if >= 3 columns (connects all rows cleanly)
    const sortedColUs = [...colUSet.values()].sort((a, b) => a - b);
    if (sortedColUs.length >= 3) {
      const midIdx = Math.floor((sortedColUs.length - 1) / 2);
      const uMid = (sortedColUs[midIdx] + sortedColUs[midIdx + 1]) * 0.5;
      emitClippedRoad(uMid, ringV0, uMid, ringV1, 3.8, 0, false);
    }

    // 4. Compound Gate Entrance Driveways connecting internal ring outward to bordering public streets (5.4 m wide)
    const midU = (ringU0 + ringU1) * 0.5;
    const midV = (ringV0 + ringV1) * 0.5;
    const gateRays = [
      [midU, ringV0, 0, -1],
      [midU, ringV1, 0, 1],
      [ringU0, midV, -1, 0],
      [ringU1, midV, 1, 0],
    ];
    let gatesAdded = 0;
    for (const [su, sv, du, dv] of gateRays) {
      if (gatesAdded >= 2) break;
      // Find distance to parcel boundary along ray
      let distOut = 0;
      let hitBldg = false;
      for (let d = 2; d <= 36; d += 2) {
        const tu = su + du * d;
        const tv = sv + dv * d;
        const [wx, wz] = toWorld(tu, tv);
        if (hitsLocalBldg(tu, tv, 2.8) || isInAnyWater(wx, wz, 4)) {
          hitBldg = true;
          break;
        }
        distOut = d;
        if (!pointInRingXZ(wx, wz, ringXZ)) break;
      }
      if (!hitBldg && distOut >= 4 && distOut <= 34) {
        const [x0, z0] = toWorld(su, sv);
        const [x1, z1] = toWorld(su + du * distOut, sv + dv * distOut);
        compoundRoads.push([+x0.toFixed(1), +z0.toFixed(1), +x1.toFixed(1), +z1.toFixed(1), 5.4, 0]);
        indexRoadSegment(x0, z0, x1, z1, 3.8);
        gatesAdded++;
      }
    }

    // 5. Crisp Stone Pedestrian Entrance Walkways (2.4 m wide) linking every building to its nearest courtyard lane
    for (const b of mainBldgs) {
      let bestLaneV = laneVs[0];
      let bestDist = Infinity;
      for (const lv of laneVs) {
        const d = Math.abs(lv - b.v);
        if (d < bestDist) {
          bestDist = d;
          bestLaneV = lv;
        }
      }
      const dir = bestLaneV >= b.v ? 1 : -1;
      const startVEdge = b.v + dir * (b.d * 0.5 + 0.3);
      if (Math.abs(bestLaneV - startVEdge) >= 2.2) {
        const [x0, z0] = toWorld(b.u, startVEdge);
        const [x1, z1] = toWorld(b.u, bestLaneV);
        compoundRoads.push([+x0.toFixed(1), +z0.toFixed(1), +x1.toFixed(1), +z1.toFixed(1), 2.4, 1]);
        indexRoadSegment(x0, z0, x1, z1, 2.0);
      }
    }

    // 6. Central Courtyard Granite Activity Plaza (for multi-row compounds with clear central courtyard!)
    if (mainBldgs.length >= 4 && sortedRowVs.length >= 2) {
      const pU = midU;
      const pV = sortedRowVs.length === 2
        ? (sortedRowVs[0] + sortedRowVs[1]) * 0.5
        : sortedRowVs[Math.floor(sortedRowVs.length / 2)] - stepV * 0.5;
      const pw = Math.min(20, Math.max(12, spec.gapU * 0.85));
      const pd = Math.min(12, Math.max(8, spec.gapV * 0.48));
      const [px, pz] = toWorld(pU, pV);
      if (
        pointInRingXZ(px, pz, ringXZ) &&
        !isInAnyWater(px, pz, 8) &&
        !hitsLocalBldg(pU, pV, Math.max(pw, pd) * 0.5 + 1.5)
      ) {
        compoundPlazas.push([+px.toFixed(1), +pz.toFixed(1), +pw.toFixed(1), +pd.toFixed(1), +(-angle).toFixed(4)]);
      }
    }
  }
}

// 7C. 10 m Raster Connected-Component Empty Block Discovery!
//     Catches EVERY remaining untagged blank city block bounded by real roads (even across split links,
//     curved avenues, or riverfront edges!) and populates each with an orderly, style-distinct compound
//     + complete internal road loop, inter-row lanes, gate driveways, stone walkways & central plaza!
{
  const R_CELL = 10;
  const R_MIN_X = -2580, R_MAX_X = 2580;
  const R_MIN_Z = -1900, R_MAX_Z = 1900;
  const R_W = Math.floor((R_MAX_X - R_MIN_X) / R_CELL);
  const R_H = Math.floor((R_MAX_Z - R_MIN_Z) / R_CELL);
  const buildable = new Uint8Array(R_W * R_H);

  // Fast check whether a world point sits inside the active road-bounded urban fabric (enclosed in >= 3 of 4 directions!)
  const isEnclosedInCityFabric = (x, z) => {
    let hits = 0;
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (const [dx, dz] of dirs) {
      let found = false;
      for (let d = 24; d <= 520; d += 28) {
        const px = x + dx * d;
        const pz = z + dz * d;
        if (hitsPublicRoad(px, pz, 5) || isInLakeWater(px, pz) || hitsAnyBldg(px, pz, 10)) {
          found = true;
          break;
        }
      }
      if (found) hits++;
    }
    return hits >= 3;
  };

  for (let gz = 0; gz < R_H; gz++) {
    const wz = R_MIN_Z + (gz + 0.5) * R_CELL;
    for (let gx = 0; gx < R_W; gx++) {
      const wx = R_MIN_X + (gx + 0.5) * R_CELL;
      if (pointInRingXZ(wx, wz, lakeOuterXZ)) continue;
      if (isInAnyWater(wx, wz, 13)) continue;
      if (isOnBeach(wx, wz)) continue;
      // Preserve the lush 76 m lakeside ecological forest park belt hugging Xinglong Lake!
      if (distToLakeShore(wx, wz) < 76) continue;
      if (isInProtectedPark(wx, wz)) continue;
      if (hitsHeroExclusion(wx, wz, 14)) continue;
      if (hitsPublicRoad(wx, wz, 5.5)) continue;
      if (hitsAnyBldg(wx, wz, 22)) continue;
      if (!isEnclosedInCityFabric(wx, wz)) continue;
      buildable[gz * R_W + gx] = 1;
    }
  }

  // BFS 4-connected components -> discover every distinct empty city block
  const compIdGrid = new Int32Array(R_W * R_H);
  const components = [];
  let nextCompId = 1;
  const qx = new Int32Array(R_W * R_H);
  const qz = new Int32Array(R_W * R_H);

  for (let gz = 0; gz < R_H; gz++) {
    for (let gx = 0; gx < R_W; gx++) {
      const startIdx = gz * R_W + gx;
      if (buildable[startIdx] !== 1 || compIdGrid[startIdx] !== 0) continue;
      const cid = nextCompId++;
      let head = 0, tail = 0;
      qx[tail] = gx; qz[tail] = gz; tail++;
      compIdGrid[startIdx] = cid;

      let minX = gx, maxX = gx, minZ = gz, maxZ = gz;
      const cells = [];
      while (head < tail) {
        const cx0 = qx[head], cz0 = qz[head]; head++;
        cells.push([cx0, cz0]);
        if (cx0 < minX) minX = cx0;
        if (cx0 > maxX) maxX = cx0;
        if (cz0 < minZ) minZ = cz0;
        if (cz0 > maxZ) maxZ = cz0;
        const nbrs = [[cx0 + 1, cz0], [cx0 - 1, cz0], [cx0, cz0 + 1], [cx0, cz0 - 1]];
        for (const [nx, nz] of nbrs) {
          if (nx < 0 || nx >= R_W || nz < 0 || nz >= R_H) continue;
          const ni = nz * R_W + nx;
          if (buildable[ni] === 1 && compIdGrid[ni] === 0) {
            compIdGrid[ni] = cid;
            qx[tail] = nx; qz[tail] = nz; tail++;
          }
        }
      }
      // Keep real buildable urban blocks (>= 4,000 m² = 40 cells of 10x10m)
      if (cells.length >= 40) {
        components.push({ cid, cells, minX, maxX, minZ, maxZ });
      }
    }
  }

  // Split any super-wide empty block (> 240 m) into neat ~185 m neighborhood sub-compounds so neighboring compounds differ!
  const subBlocks = [];
  let subSeq = 9500001;
  for (const comp of components) {
    const spanX = (comp.maxX - comp.minX + 1) * R_CELL;
    const spanZ = (comp.maxZ - comp.minZ + 1) * R_CELL;
    const nxDiv = spanX > 240 ? Math.ceil(spanX / 185) : 1;
    const nzDiv = spanZ > 240 ? Math.ceil(spanZ / 185) : 1;
    if (nxDiv === 1 && nzDiv === 1) {
      subBlocks.push({ id: subSeq++, cid: comp.cid, cells: comp.cells });
    } else {
      const buckets = new Map();
      for (const [gx, gz] of comp.cells) {
        const bx = Math.min(nxDiv - 1, Math.floor(((gx - comp.minX) / Math.max(1, comp.maxX - comp.minX + 1)) * nxDiv));
        const bz = Math.min(nzDiv - 1, Math.floor(((gz - comp.minZ) / Math.max(1, comp.maxZ - comp.minZ + 1)) * nzDiv));
        const bk = `${bx},${bz}`;
        if (!buckets.has(bk)) buckets.set(bk, []);
        buckets.get(bk).push([gx, gz]);
      }
      for (const bCells of buckets.values()) {
        if (bCells.length >= 34) {
          // Stamp unique sub-block id on compIdGrid so sub-compounds have clean setback buffers between them!
          const newCid = nextCompId++;
          for (const [gx, gz] of bCells) compIdGrid[gz * R_W + gx] = newCid;
          subBlocks.push({ id: subSeq++, cid: newCid, cells: bCells });
        }
      }
    }
  }

  // Helper: snap compound orientation to the nearest real public OSM street segment!
  const nearestStreetAngle = (cx, cz) => {
    let bestD = Infinity;
    let bestAng = 0;
    for (const [ax, az, bx, bz] of publicRoadSegs) {
      const mx = (ax + bx) * 0.5, mz = (az + bz) * 0.5;
      if (Math.abs(mx - cx) > 260 || Math.abs(mz - cz) > 260) continue;
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
      if (l2 < 100) continue;
      const t = Math.max(0, Math.min(1, ((cx - ax) * dx + (cz - az) * dz) / l2));
      const d = Math.hypot(cx - (ax + t * dx), cz - (az + t * dz));
      if (d < bestD) {
        bestD = d;
        bestAng = Math.atan2(dz, dx);
      }
    }
    return bestAng;
  };

  let rasterCompoundsAdded = 0;
  for (const blk of subBlocks) {
    let sx = 0, sz = 0, minWx = Infinity, maxWx = -Infinity, minWz = Infinity, maxWz = -Infinity;
    for (const [gx, gz] of blk.cells) {
      const wx = R_MIN_X + (gx + 0.5) * R_CELL;
      const wz = R_MIN_Z + (gz + 0.5) * R_CELL;
      sx += wx; sz += wz;
      if (wx < minWx) minWx = wx; if (wx > maxWx) maxWx = wx;
      if (wz < minWz) minWz = wz; if (wz > maxWz) maxWz = wz;
    }
    const cx = sx / blk.cells.length;
    const cz = sz / blk.cells.length;
    const angle = nearestStreetAngle(cx, cz);

    const cosA = Math.cos(-angle), sinA = Math.sin(-angle);
    const cosB = Math.cos(angle), sinB = Math.sin(angle);
    const toWorld = (u, v) => [cx + u * cosB - v * sinB, cz + u * sinB + v * cosB];

    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const [gx, gz] of blk.cells) {
      const wx = R_MIN_X + (gx + 0.5) * R_CELL;
      const wz = R_MIN_Z + (gz + 0.5) * R_CELL;
      const u = (wx - cx) * cosA - (wz - cz) * sinA;
      const v = (wx - cx) * sinA + (wz - cz) * cosA;
      if (u < uMin) uMin = u; if (u > uMax) uMax = u;
      if (v < vMin) vMin = v; if (v > vMax) vMax = v;
    }

    const inMyMask = (wx, wz) => {
      const gx = Math.floor((wx - R_MIN_X) / R_CELL);
      const gz = Math.floor((wz - R_MIN_Z) / R_CELL);
      if (gx < 0 || gx >= R_W || gz < 0 || gz >= R_H) return false;
      return compIdGrid[gz * R_W + gx] === blk.cid;
    };

    const style = pickCompoundStyle({ syntheticBlock: 'yes' }, parcelCounter++);
    const spec = COMPOUND_ARCHETYPES[style];
    const rnd = deterministicRand(blk.id + 521);
    const bw = +(spec.wRange[0] + rnd() * (spec.wRange[1] - spec.wRange[0])).toFixed(1);
    const bd = +(spec.dRange[0] + rnd() * (spec.dRange[1] - spec.dRange[0])).toFixed(1);
    const dShoreCenter = distToLakeShore(cx, cz);
    const heightScale = dShoreCenter < 180 ? 0.78 : dShoreCenter < 420 ? 0.92 : 1.04;
    const compoundH = +((spec.hRange[0] + rnd() * (spec.hRange[1] - spec.hRange[0])) * heightScale).toFixed(1);
    const frontRowH = +(compoundH * 0.82).toFixed(1);

    const stepU = bw + spec.gapU;
    const stepV = bd + spec.gapV;
    const margin = 8.0;
    const placedInBlock = [];

    const canPlaceInMask = (u, v, w, d) => {
      const hw = w * 0.5 + 2.5;
      const hd = d * 0.5 + 2.5;
      const [wx, wz] = toWorld(u, v);
      if (!inMyMask(wx, wz)) return null;
      if (isInAnyWater(wx, wz, 14) || isOnBeach(wx, wz) || distToLakeShore(wx, wz) < 70) return null;
      if (hitsHeroExclusion(wx, wz, 10) || hitsAnyRoad(wx, wz, 2.2)) return null;
      if (hitsAnyBldg(wx, wz, Math.hypot(w, d) * 0.45)) return null;
      for (const p of placedInBlock) {
        if (Math.hypot(wx - p.x, wz - p.z) < (Math.max(w, d) + Math.max(p.w, p.d)) * 0.55) return null;
      }
      const pts = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd], [0, -hd], [0, hd], [-hw, 0], [hw, 0]].map(([du, dv]) => toWorld(u + du, v + dv));
      for (const [px, pz] of pts) {
        if (!inMyMask(px, pz)) return null;
        if (isInAnyWater(px, pz, 8) || hitsHeroExclusion(px, pz, 6) || hitsAnyRoad(px, pz, 2.0)) return null;
      }
      return { wx, wz };
    };

    const usableU = Math.max(0, uMax - uMin - 2 * margin - bw);
    const usableV = Math.max(0, vMax - vMin - 2 * margin - bd);
    const cols = Math.min(7, Math.floor(usableU / stepU) + 1);
    const rows = Math.min(6, Math.floor(usableV / stepV) + 1);
    const startU = (uMin + uMax) * 0.5 - ((cols - 1) * stepU) * 0.5;
    const startV = (vMin + vMax) * 0.5 - ((rows - 1) * stepV) * 0.5;

    let addedMain = 0;
    for (let r = 0; r < rows && addedMain < 18; r++) {
      const rowStagger = spec.stagger && r % 2 === 1 ? stepU * 0.45 : 0;
      for (let c = 0; c < cols && addedMain < 18; c++) {
        const u = startU + c * stepU + rowStagger;
        const v = startV + r * stepV;
        const hit = canPlaceInMask(u, v, bw, bd);
        if (!hit) continue;
        const h = distToLakeShore(hit.wx, hit.wz) < dShoreCenter - 25 && rows >= 2 ? frontRowH : compoundH;
        const bldg = {
          x: +hit.wx.toFixed(1),
          z: +hit.wz.toFixed(1),
          w: bw,
          d: bd,
          h,
          rotY: +(-angle).toFixed(4),
          style,
          role: 'main',
        };
        contextBuildings.push(bldg);
        indexBldgCircle(bldg.x, bldg.z, Math.hypot(bw, bd) * 0.50 + 2.4);
        placedInBlock.push({ ...bldg, u, v, r, c });
        styleCounts[style] = (styleCounts[style] || 0) + 1;
        addedMain++;
      }
    }

    if (addedMain >= 2) {
      const anc = spec.ancillary;
      const ancCands = [
        [uMin + margin + anc.w * 0.6, vMin + margin + anc.d * 0.6],
        [uMax - margin - anc.w * 0.6, vMin + margin + anc.d * 0.6],
        [(uMin + uMax) * 0.5, vMin + margin + anc.d * 0.6],
        [(uMin + uMax) * 0.5, vMax - margin - anc.d * 0.6],
      ];
      let addedAnc = 0;
      for (const [au, av] of ancCands) {
        if (addedAnc >= 2) break;
        const hit = canPlaceInMask(au, av, anc.w, anc.d);
        if (!hit) continue;
        const bldg = {
          x: +hit.wx.toFixed(1),
          z: +hit.wz.toFixed(1),
          w: anc.w,
          d: anc.d,
          h: anc.h,
          rotY: +(-angle).toFixed(4),
          style,
          role: 'ancillary',
        };
        contextBuildings.push(bldg);
        indexBldgCircle(bldg.x, bldg.z, Math.hypot(anc.w, anc.d) * 0.50 + 2.4);
        placedInBlock.push({ ...bldg, u: au, v: av, r: -1, c: -1 });
        styleCounts[style] = (styleCounts[style] || 0) + 1;
        addedAnc++;
      }
    }

    if (placedInBlock.length === 0) continue;
    populatedCompounds++;
    rasterCompoundsAdded++;

    // Add bounding ring to parcelEntries so Section 8D plants tidy courtyard trees & hedges around the new compound!
    const rectRing = [
      [minWx, minWz],
      [maxWx, minWz],
      [maxWx, maxWz],
      [minWx, maxWz],
      [minWx, minWz],
    ];
    parcelEntries.push({ id: blk.id, tags: { syntheticBlock: 'yes' }, ringXZ: rectRing, bbox: ringAABB(rectRing), isRoadBlock: true });

    // Generate FULL Internal Compound Road & Plaza Network inside the newly discovered compound!
    const mainBldgs = placedInBlock.filter((p) => p.role === 'main');
    if (mainBldgs.length >= 2) {
      const hitsLocalBldg = (u, v, pad) => {
        for (const b of placedInBlock) {
          if (Math.abs(u - b.u) < b.w * 0.5 + pad && Math.abs(v - b.v) < b.d * 0.5 + pad) return true;
        }
        return false;
      };
      const emitMaskRoad = (u0, v0, u1, v1, width, kind) => {
        const len = Math.hypot(u1 - u0, v1 - v0);
        if (len < 4) return;
        const steps = Math.max(4, Math.ceil(len / 3.5));
        const padBldg = width * 0.5 + 0.9;
        let segStart = null, prevPt = null;
        const flush = () => {
          if (segStart && prevPt && Math.hypot(prevPt[0] - segStart[0], prevPt[1] - segStart[1]) >= 4.0) {
            const [x0, z0] = toWorld(segStart[0], segStart[1]);
            const [x1, z1] = toWorld(prevPt[0], prevPt[1]);
            compoundRoads.push([+x0.toFixed(1), +z0.toFixed(1), +x1.toFixed(1), +z1.toFixed(1), width, kind]);
            indexRoadSegment(x0, z0, x1, z1, width * 0.5 + 1.2);
          }
          segStart = null; prevPt = null;
        };
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const u = u0 + (u1 - u0) * t;
          const v = v0 + (v1 - v0) * t;
          const [wx, wz] = toWorld(u, v);
          const ok =
            inMyMask(wx, wz) &&
            !isInAnyWater(wx, wz, 5) &&
            !isOnBeach(wx, wz) &&
            !hitsHeroExclusion(wx, wz, 5) &&
            !hitsPublicRoad(wx, wz, 1.5) &&
            !hitsLocalBldg(u, v, padBldg);
          if (ok) {
            if (!segStart) segStart = [u, v];
            prevPt = [u, v];
          } else {
            flush();
          }
        }
        flush();
      };

      let bUMin = Infinity, bUMax = -Infinity, bVMin = Infinity, bVMax = -Infinity;
      const rowVSet = new Map();
      const colUSet = new Map();
      for (const b of mainBldgs) {
        bUMin = Math.min(bUMin, b.u - b.w * 0.5);
        bUMax = Math.max(bUMax, b.u + b.w * 0.5);
        bVMin = Math.min(bVMin, b.v - b.d * 0.5);
        bVMax = Math.max(bVMax, b.v + b.d * 0.5);
        rowVSet.set(b.r, b.v);
        colUSet.set(b.c, b.u);
      }
      const ringU0 = bUMin - 5.2, ringU1 = bUMax + 5.2;
      const ringV0 = bVMin - 5.2, ringV1 = bVMax + 5.2;

      emitMaskRoad(ringU0, ringV0, ringU1, ringV0, 4.8, 0);
      emitMaskRoad(ringU1, ringV0, ringU1, ringV1, 4.8, 0);
      emitMaskRoad(ringU1, ringV1, ringU0, ringV1, 4.8, 0);
      emitMaskRoad(ringU0, ringV1, ringU0, ringV0, 4.8, 0);

      const sortedRowVs = [...rowVSet.values()].sort((a, b) => a - b);
      const laneVs = [ringV0];
      for (let i = 0; i < sortedRowVs.length - 1; i++) {
        const vMid = (sortedRowVs[i] + sortedRowVs[i + 1]) * 0.5;
        emitMaskRoad(ringU0, vMid, ringU1, vMid, 3.8, 0);
        laneVs.push(vMid);
      }
      laneVs.push(ringV1);

      const sortedColUs = [...colUSet.values()].sort((a, b) => a - b);
      if (sortedColUs.length >= 3) {
        const midIdx = Math.floor((sortedColUs.length - 1) / 2);
        const uMid = (sortedColUs[midIdx] + sortedColUs[midIdx + 1]) * 0.5;
        emitMaskRoad(uMid, ringV0, uMid, ringV1, 3.8, 0);
      }

      // Gate driveways extending out to the bordering public street
      const midU = (ringU0 + ringU1) * 0.5, midV = (ringV0 + ringV1) * 0.5;
      let gatesAdded = 0;
      for (const [su, sv, du, dv] of [[midU, ringV0, 0, -1], [midU, ringV1, 0, 1], [ringU0, midV, -1, 0], [ringU1, midV, 1, 0]]) {
        if (gatesAdded >= 2) break;
        let distOut = 0, blocked = false;
        for (let d = 2; d <= 36; d += 2) {
          const tu = su + du * d, tv = sv + dv * d;
          const [wx, wz] = toWorld(tu, tv);
          if (hitsLocalBldg(tu, tv, 2.6) || isInAnyWater(wx, wz, 5)) { blocked = true; break; }
          distOut = d;
          if (hitsPublicRoad(wx, wz, 1.5)) break;
        }
        if (!blocked && distOut >= 4 && distOut <= 34) {
          const [x0, z0] = toWorld(su, sv);
          const [x1, z1] = toWorld(su + du * distOut, sv + dv * distOut);
          compoundRoads.push([+x0.toFixed(1), +z0.toFixed(1), +x1.toFixed(1), +z1.toFixed(1), 5.4, 0]);
          indexRoadSegment(x0, z0, x1, z1, 3.8);
          gatesAdded++;
        }
      }

      for (const b of mainBldgs) {
        let bestLaneV = laneVs[0], bestDist = Infinity;
        for (const lv of laneVs) {
          const d = Math.abs(lv - b.v);
          if (d < bestDist) { bestDist = d; bestLaneV = lv; }
        }
        const dir = bestLaneV >= b.v ? 1 : -1;
        const startVEdge = b.v + dir * (b.d * 0.5 + 0.3);
        if (Math.abs(bestLaneV - startVEdge) >= 2.2) {
          const [x0, z0] = toWorld(b.u, startVEdge);
          const [x1, z1] = toWorld(b.u, bestLaneV);
          compoundRoads.push([+x0.toFixed(1), +z0.toFixed(1), +x1.toFixed(1), +z1.toFixed(1), 2.4, 1]);
          indexRoadSegment(x0, z0, x1, z1, 2.0);
        }
      }

      if (mainBldgs.length >= 4 && sortedRowVs.length >= 2) {
        const pU = midU;
        const pV = sortedRowVs.length === 2 ? (sortedRowVs[0] + sortedRowVs[1]) * 0.5 : sortedRowVs[Math.floor(sortedRowVs.length / 2)] - stepV * 0.5;
        const pw = Math.min(20, Math.max(12, spec.gapU * 0.85));
        const pd = Math.min(12, Math.max(8, spec.gapV * 0.48));
        const [px, pz] = toWorld(pU, pV);
        if (inMyMask(px, pz) && !isInAnyWater(px, pz, 8) && !hitsLocalBldg(pU, pV, Math.max(pw, pd) * 0.5 + 1.5)) {
          compoundPlazas.push([+px.toFixed(1), +pz.toFixed(1), +pw.toFixed(1), +pd.toFixed(1), +(-angle).toFixed(4)]);
        }
      }
    }
  }
  console.log(`Raster empty-block discovery added ${rasterCompoundsAdded} new compounds (from ${subBlocks.length} empty blocks)`);
}

// 7D. Chengdu Unicorn Island East / Luxi Zhigu Innovation Campus (成都科创生态岛东区 · 鹿溪智谷核心园区)
//     Transforms the blank parcel east of Zizhou Ave (x=[1642..1895], z=[36..540]) surrounding the 6 real OSM
//     sculpted oval towers (1498982921..2929) into a cohesive Park-City Innovation Campus with:
//     - 8 complementary sleek tech_ribbon / glass_curtain R&D & incubator buildings
//     - Completed Tongzi Road (桐子路) east-west dual boulevard + N/S perimeter asphalt loops + gate driveways
//     - Car-free central landscaped pedestrian spine, granite courtyard plazas & crisp walkways to every tower
{
  const eastCampusBldgs = [
    // North-East Innovation Row (facing the 3 northern Zaha oval towers across a 45 m central garden!)
    { x: 1816, z: 84, w: 36, d: 20, h: 28, rotY: 0, style: 'tech_ribbon', role: 'main' },
    { x: 1824, z: 144, w: 38, d: 22, h: 34, rotY: 0, style: 'tech_stepped', role: 'main' },
    { x: 1830, z: 206, w: 38, d: 22, h: 26, rotY: 0, style: 'tech_ribbon', role: 'main' },
    // Mid-South Transition Row (flanking the existing tech_ribbon building at 1767, 296 just south of 桐子路)
    { x: 1686, z: 306, w: 36, d: 20, h: 22, rotY: 0, style: 'tech_ribbon', role: 'main' },
    { x: 1838, z: 318, w: 38, d: 20, h: 24, rotY: 0, style: 'tech_ribbon', role: 'main' },
    // South-East Unicorn Incubator Colonnade (filling the wide blank east court opposite the 3 southern oval towers!)
    { x: 1838, z: 376, w: 40, d: 22, h: 30, rotY: 0, style: 'tech_ribbon', role: 'main' },
    { x: 1838, z: 436, w: 40, d: 22, h: 36, rotY: 0, style: 'tech_stepped', role: 'main' },
    { x: 1838, z: 496, w: 40, d: 22, h: 26, rotY: 0, style: 'tech_ribbon', role: 'main' },
  ];
  for (const b of eastCampusBldgs) {
    if (isInAnyWater(b.x, b.z, 8) || hitsPublicRoad(b.x, b.z, 4)) continue;
    contextBuildings.push(b);
    indexBldgCircle(b.x, b.z, Math.hypot(b.w, b.d) * 0.50 + 2.6);
    styleCounts[b.style] = (styleCounts[b.style] || 0) + 1;
  }

  const addCampusRoad = (x0, z0, x1, z1, width, kind) => {
    compoundRoads.push([+x0.toFixed(1), +z0.toFixed(1), +x1.toFixed(1), +z1.toFixed(1), width, kind]);
    indexRoadSegment(x0, z0, x1, z1, width * 0.5 + 1.4);
  };

  // Completed Tongzi Road (桐子路) dual-lane central boulevard joining Zizhou Ave to the Luxi River bridge!
  addCampusRoad(1636, 250, 1678, 252, 5.0, 0);
  addCampusRoad(1678, 252, 1786, 265, 5.0, 0);
  addCampusRoad(1786, 265, 1862, 274, 5.0, 0);
  addCampusRoad(1636, 257, 1678, 259, 5.0, 0);
  addCampusRoad(1678, 259, 1786, 272, 5.0, 0);
  addCampusRoad(1786, 272, 1862, 282, 5.0, 0);

  // North Campus Perimeter Asphalt Loop + Zizhou Entrance Gate Driveway (5.4 m -> automatic gate canopy!)
  addCampusRoad(1654, 44, 1654, 240, 4.6, 0);
  addCampusRoad(1654, 44, 1862, 44, 4.6, 0);
  addCampusRoad(1654, 240, 1872, 240, 4.6, 0);
  addCampusRoad(1862, 44, 1872, 240, 4.6, 0);
  addCampusRoad(1654, 142, 1636, 142, 5.4, 0);

  // South Campus Perimeter Asphalt Loop + Mid-South Cross Lane + Zizhou Entrance Gate Driveway!
  addCampusRoad(1654, 286, 1654, 532, 4.6, 0);
  addCampusRoad(1654, 286, 1876, 294, 4.6, 0);
  addCampusRoad(1654, 342, 1876, 346, 4.6, 0);
  addCampusRoad(1654, 532, 1876, 532, 4.6, 0);
  addCampusRoad(1876, 294, 1876, 532, 4.6, 0);
  addCampusRoad(1654, 434, 1636, 434, 5.4, 0);

  // Car-Free Granite Pedestrian Park Promenades & Tower Entrance Walkways (kind = 1)
  addCampusRoad(1776, 44, 1776, 240, 3.0, 1);  // North central park spine
  addCampusRoad(1796, 344, 1796, 532, 3.0, 1); // South central park spine
  // North tower & R&D walkway connectors
  for (const [x0, z0, x1, z1] of [
    [1728, 84, 1798, 84],
    [1748, 144, 1805, 144],
    [1754, 206, 1811, 206],
    [1654, 142, 1690, 142],
    // South tower & R&D walkway connectors
    [1774, 376, 1818, 376],
    [1768, 436, 1818, 436],
    [1730, 496, 1818, 496],
    [1654, 434, 1712, 434],
    [1686, 286, 1686, 296],
    [1686, 316, 1686, 342],
    [1838, 294, 1838, 308],
    [1838, 328, 1838, 346],
  ]) {
    addCampusRoad(x0, z0, x1, z1, 2.6, 1);
  }

  // Grand Architectural Granite Courtyard Plazas framing both Zaha oval clusters!
  compoundPlazas.push(
    [1776, 144, 22, 36, 0], // North Central Innovation Plaza
    [1796, 436, 24, 42, 0], // South Central Innovation Plaza
    [1678, 434, 20, 28, 0], // South-West Zizhou Arrival Forecourt
  );

  // Register North & South Campus parcel rings so Section 8D plants lush perimeter hedges & multi-color park trees!
  const northCampusRing = [[1646, 40], [1868, 40], [1876, 244], [1646, 244], [1646, 40]];
  const southCampusRing = [[1646, 284], [1882, 290], [1882, 536], [1646, 536], [1646, 284]];
  parcelEntries.push(
    { id: 9800001, tags: { landuse: 'commercial', name: '科创生态岛东区北园' }, ringXZ: northCampusRing, bbox: ringAABB(northCampusRing), isRoadBlock: true },
    { id: 9800002, tags: { landuse: 'commercial', name: '科创生态岛东区南园' }, ringXZ: southCampusRing, bbox: ringAABB(southCampusRing), isRoadBlock: true },
  );
  populatedCompounds += 2;
  console.log('Unicorn Island East / Luxi Zhigu Campus enriched: +8 R&D buildings, Tongzi Rd + loops, 3 plazas');
}

// 7.5 Authentic Xinglong Lake Waterfront Park Restoration (兴隆湖生态滨水公园)
//     Extracts real wetland park boundary, 102 real strolling trails & boardwalks, 20 real sports courts,
//     12 cantilevered viewing decks, 6 cedar shade pavilion plazas, 4 sunlit Chengdu glamping meadows,
//     2,800+ lakeside reed marsh clusters, 2,400+ Pink Muhly Grass & seasonal flowerbeds, and ~200 park lamps!
const parkRnd = deterministicRand(77889);
const parkClearCircles = []; // [x, z, radius] cleared of tall trees for plazas, camping lawns & decks
const parkSportsRects = []; // { pts, bbox } cleared of trees & shrubs

const wetlandParkWay = ways.get(836845520);
let wetlandRingXZ = wetlandParkWay
  ? wetlandParkWay.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ)
  : [];

// Ensure wetlandRingXZ strictly encloses lakeOuterXZ AND stays east of Hupan West Rd (湖畔路西段, x=-1392..-1402)
// so real municipal avenues (湖畔路西段, 五里路, 古福横街) are NEVER buried under opaque green park turf!
if (wetlandRingXZ.length >= 4) {
  let cx = 0, cz = 0;
  for (const [x, z] of wetlandRingXZ) { cx += x; cz += z; }
  cx /= wetlandRingXZ.length; cz /= wetlandRingXZ.length;
  wetlandRingXZ = wetlandRingXZ.map(([rawX, rawZ]) => {
    let x = rawX;
    const z = rawZ;
    // Keep wetlandRing cleanly east of 湖畔路西段 along the northwest sector so the real avenue stays uncovered
    if (x < -1382 && z < -50) {
      x = -1382;
    }
    const dLake = distToLakeShore(x, z);
    if (dLake < 12 || isInLakeWater(x, z)) {
      const dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz) || 1;
      return [+(x + (dx / l) * 14).toFixed(1), +(z + (dz / l) * 14).toFixed(1)];
    }
    return [+x.toFixed(1), +z.toFixed(1)];
  });
}

// Extra protected scenic park turf polygons (Mountain Park + cleanly road-separated West-of-Hupan Forest Parks + Unicorn Island East!)
const extraParkTurfs = [];
const mtnParkWay = ways.get(571260765);
if (mtnParkWay) {
  const pts = mtnParkWay.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length >= 4) extraParkTurfs.push(pts.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]));
}
// Outer Northwest forest park bands west of 湖畔路西段 (strictly clear of 湖畔路西段, 五里路 z=-609..-621, 古福横街 z=-277 & 天府大道 x=-1544!)
extraParkTurfs.push(
  [[-1526, -700], [-1416, -700], [-1416, -634], [-1526, -634], [-1526, -700]],
  [[-1526, -596], [-1414, -596], [-1414, -290], [-1526, -290], [-1526, -596]],
  [[-1526, -264], [-1414, -264], [-1414, -68], [-1526, -68], [-1526, -264]],
);
// Manicured Park-City emerald lawn base for Chengdu Unicorn Island East / Luxi Zhigu Campus (hidden on Satellite basemap)
extraParkTurfs.push([
  [1642, 36],
  [1870, 36],
  [1896, 155],
  [1890, 538],
  [1642, 538],
  [1642, 36],
]);

// 1. All 102 Real OSM Park Strolling Trails & Waterside Wooden Boardwalks inside Xinglong Wetland Park
const parkTrails = [];
for (const w of ways.values()) {
  if (!w.tags || !['footway', 'path', 'pedestrian', 'cycleway'].includes(w.tags.highway)) continue;
  if (w.tags.bridge === 'yes' || w.tags.tunnel === 'yes') continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length < 2) continue;
  const mid = pts[Math.floor(pts.length / 2)];
  if (wetlandRingXZ.length >= 4 && !pointInRingXZ(mid[0], mid[1], wetlandRingXZ)) continue;
  // Filter segments strictly on dry land (outside water & beach & hero building pads)
  const cleanPts = pts.filter(([x, z]) => !isInLakeWater(x, z) && !isOnBeach(x, z));
  if (cleanPts.length < 2) continue;
  let avgShoreDist = 0;
  for (const [x, z] of cleanPts) avgShoreDist += distToLakeShore(x, z);
  avgShoreDist /= cleanPts.length;
  // Paths hugging within 16 m of the water become warm teak waterside boardwalks (kind=1); interior trails become warm sandstone (kind=0)
  const kind = avgShoreDist < 16 ? 1 : 0;
  parkTrails.push({
    kind,
    pts: cleanPts.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]),
  });
  for (let i = 0; i < cleanPts.length - 1; i++) {
    indexRoadSegment(cleanPts[i][0], cleanPts[i][1], cleanPts[i + 1][0], cleanPts[i + 1][1], kind === 1 ? 2.1 : 1.7);
  }
}

// 2. 12 Scenic Cantilevered Teak Waterfront Viewing Decks (亲水观景挑台) evenly distributed around the 8.848 km shoreline!
const viewingDecks = [];
{
  let totalShoreLen = 0;
  for (let i = 0; i < lakeOuterXZ.length - 1; i++) {
    totalShoreLen += Math.hypot(lakeOuterXZ[i + 1][0] - lakeOuterXZ[i][0], lakeOuterXZ[i + 1][1] - lakeOuterXZ[i][1]);
  }
  const deckSpacing = totalShoreLen / 16;
  let accum = deckSpacing * 0.4;
  for (let i = 0; i < lakeOuterXZ.length - 1 && viewingDecks.length < 13; i++) {
    const [ax, az] = lakeOuterXZ[i];
    const [bx, bz] = lakeOuterXZ[i + 1];
    const dx = bx - ax, dz = bz - az;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 1) continue;
    const ux = dx / segLen, uz = dz / segLen;
    // Outward normal pointing into the lake water!
    let wxN = -uz, wzN = ux;
    if (!isInLakeWater(ax + dx * 0.5 + wxN * 6, az + dz * 0.5 + wzN * 6)) {
      wxN = -wxN; wzN = -wzN;
    }
    let d = accum;
    while (d <= segLen && viewingDecks.length < 13) {
      const sx = ax + ux * d;
      const sz = az + uz * d;
      const nearBeach = isOnBeach(sx, sz) || isOnBeach(sx - wxN * 6, sz - wzN * 6);
      const nearHero = hitsHeroExclusion(sx, sz, 22);
      const nearDeck = viewingDecks.some(([dx0, dz0]) => Math.hypot(sx - dx0, sz - dz0) < 280);
      if (!nearBeach && !nearHero && !nearDeck) {
        // Place deck center slightly cantilevered over the emerald shallows (+2.2 m into water!)
        const px = sx + wxN * 2.2;
        const pz = sz + wzN * 2.2;
        // Three.js rotY so local +Z points along (wxN, wzN) toward water
        const rotY = Math.atan2(wxN, wzN);
        const w = +(11.5 + parkRnd() * 4.5).toFixed(1);
        const depth = +(6.2 + parkRnd() * 1.8).toFixed(1);
        viewingDecks.push([+px.toFixed(1), +pz.toFixed(1), +rotY.toFixed(4), w, depth]);
        // Clear trees right behind the viewing deck entrance plaza
        parkClearCircles.push([sx - wxN * 7, sz - wzN * 7, 10]);
      }
      d += deckSpacing;
    }
    accum = d - segLen;
  }
}

// 3. Glazed Cedar Lakeside & Innovation Campus Café/Rest Pavilions (滨湖玻璃驿站 & 科创林荫咖啡廊架)
const parkPavilions = [];
const pavilionCandidates = [
  [255, 444, 14.5],         // Real OSM lakeside cafe clearing on South Shore!
  [-360, 560, 14.0],        // Southwest Lakeside Park Plaza
  [-1165, -310, 13.0],      // West Shore Scenic Plaza
  [-455, -775, 13.5],       // North-West Shore Park Plaza
  [545, -745, 13.5],        // North-East Shore Park Plaza (east of beach)
  [795, 585, 14.0],         // South-East Cove Park Plaza
  [1776, 86, 10.5, 0],      // Unicorn Island East North Courtyard Café Pavilion
  [1796, 378, 11.0, 0],     // Unicorn Island East South Courtyard Café Pavilion
];
for (const [cx, cz, rad, customRot] of pavilionCandidates) {
  if (isInAnyWater(cx, cz, 5) || isOnBeach(cx, cz) || hitsHeroExclusion(cx, cz, 16) || hitsPublicRoad(cx, cz, 2.5)) continue;
  const rotY = customRot !== undefined ? customRot : Math.atan2(-cx, -cz);
  parkPavilions.push([cx, cz, +rotY.toFixed(4), rad]);
  parkClearCircles.push([cx, cz, rad + 3.0]);
}

// 3B. 4 Multi-Tier Stepped Stone Waterfront Sunset Terraces (阶梯亲水驳岸剧场) hugging scenic coves!
const steppedTerraces = [];
{
  const terraceTargets = [
    [-210, -760], // North Shore sunset steps west of beach
    [-145, 455],  // South Shore main amphitheater steps facing lake
    [-640, 415],  // Southwest Bookstore-East sunset steps
    [710, 505],   // Southeast bay water terrace
  ];
  for (const [tx, tz] of terraceTargets) {
    // Snap cleanly onto the closest lakeOuterXZ shoreline segment!
    let bestD = Infinity, bestPt = null, bestNx = 0, bestNz = 1;
    for (let i = 0; i < lakeOuterXZ.length - 1; i++) {
      const [ax, az] = lakeOuterXZ[i], [bx, bz] = lakeOuterXZ[i + 1];
      const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((tx - ax) * dx + (tz - az) * dz) / l2));
      const px = ax + t * dx, pz = az + t * dz;
      const d = Math.hypot(tx - px, tz - pz);
      if (d < bestD) {
        bestD = d;
        bestPt = [px, pz];
        const l = Math.sqrt(l2);
        let nx = -dz / l, nz = dx / l;
        if (!isInLakeWater(px + nx * 6, pz + nz * 6)) { nx = -nx; nz = -nz; }
        bestNx = nx; bestNz = nz;
      }
    }
    if (bestPt && !isOnBeach(bestPt[0], bestPt[1]) && !hitsHeroExclusion(bestPt[0], bestPt[1], 24)) {
      const px = bestPt[0] - bestNx * 4.5;
      const pz = bestPt[1] - bestNz * 4.5;
      const rotY = Math.atan2(bestNx, bestNz);
      steppedTerraces.push([+px.toFixed(1), +pz.toFixed(1), +rotY.toFixed(4), 26.0, 10.5]);
      parkClearCircles.push([px - bestNx * 4, pz - bestNz * 4, 16]);
    }
  }
}

// 3C. Vibrant Lakeside & Campus Activity Courts + Full Oval Athletic Running Track & Soccer Stadium!
const lakesideCourts = [];
const courtSeeds = [
  [540, 565, 0.25, 28, 16, 0],   // South-East cobalt/coral lakeside basketball court 1
  [572, 574, 0.25, 28, 16, 1],   // South-East vibrant terracotta/teal court 2
  [-510, 540, -0.18, 26, 15, 0], // South-West lakeside sport court
  [-1513, 92, 0, 28, 16, 0],     // West-Shore Tianfu Ave campus basketball court 1 (south of oval track!)
  [-1513, 114, 0, 28, 16, 1],    // West-Shore Tianfu Ave campus basketball court 2
];
for (const [cx, cz, rotY, w, d, st] of courtSeeds) {
  if (isInAnyWater(cx, cz, 8) || hitsPublicRoad(cx, cz, 4) || hitsHeroExclusion(cx, cz, 20) || hitsAnyBldg(cx, cz, 5)) continue;
  lakesideCourts.push([cx, cz, rotY, w, d, st]);
  parkClearCircles.push([cx, cz, Math.hypot(w, d) * 0.5 + 3.0]);
}

// Standard 3D Oval Athletic Track & Field + Striped Soccer Pitch + Grandstand Bleachers
// Placed precisely inside the 50m x 166m empty West-Shore parcel beside Tianfu Ave ([-1536..-1486] x [-34..+132])!
const athleticFields = [
  [-1513, 18, 0, 42, 102],
];
for (const [ax, az, , aw, al] of athleticFields) {
  const hw = aw * 0.5 + 4.5;
  const hl = al * 0.5 + 4.0;
  parkSportsRects.push({
    pts: [
      [ax - hw, az - hl],
      [ax + hw, az - hl],
      [ax + hw, az + hl],
      [ax - hw, az + hl],
      [ax - hw, az - hl],
    ],
    bbox: { minx: ax - hw, maxx: ax + hw, minz: az - hl, maxz: az + hl },
  });
}
// Also keep the entire adjacent 2-court basketball complex completely clear of stray trees & shrubs!
parkSportsRects.push({
  pts: [
    [-1532, 80],
    [-1494, 80],
    [-1494, 126],
    [-1532, 126],
    [-1532, 80],
  ],
  bbox: { minx: -1532, maxx: -1494, minz: 80, maxz: 126 },
});

const playgrounds = [];
const playSeeds = [
  [-240, 545, 16.5], // South Shore colorful kids playground & sandpit
  [-305, -805, 14.5], // North Shore kids play meadow
];
for (const [cx, cz, rad] of playSeeds) {
  if (isInAnyWater(cx, cz, 8) || hitsPublicRoad(cx, cz, 4) || hitsHeroExclusion(cx, cz, 18) || hitsAnyBldg(cx, cz, 6)) continue;
  playgrounds.push([cx, cz, rad]);
  parkClearCircles.push([cx, cz, rad + 3.0]);
}

// 4. 5 Sunlit Chengdu Lakeside Camping / Picnic Lawn Clearings (湖畔露营大草坪 + 天幕帐篷野餐区)
const parkCanopies = [];
const campingCenters = [
  [-120, 515, 36],   // South Shore Main Camping Meadow
  [445, 515, 32],    // South-East Bay Sunlit Lawn
  [-740, 440, 30],   // Southwest Bookstore-East Lawn
  [-215, -790, 28],  // North Shore Waterfront Lawn (west of beach)
  [655, -670, 26],   // North-East Cove Lawn
];
for (const [lx, lz, lRad] of campingCenters) {
  if (isInAnyWater(lx, lz, 10)) continue;
  parkClearCircles.push([lx, lz, lRad]);
  const count = Math.round(lRad / 2.7);
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (parkRnd() - 0.5) * 0.45;
    const dist = 5.0 + parkRnd() * (lRad - 9.0);
    const tx = lx + Math.cos(ang) * dist;
    const tz = lz + Math.sin(ang) * dist;
    if (isInAnyWater(tx, tz, 7) || isOnBeach(tx, tz) || hitsPublicRoad(tx, tz, 4) || hitsHeroExclusion(tx, tz, 14)) continue;
    if (parkCanopies.some(([ox, oz]) => Math.hypot(tx - ox, tz - oz) < 7.2)) continue;
    const rotY = +(parkRnd() * Math.PI * 2).toFixed(3);
    const sc = +(0.82 + parkRnd() * 0.50).toFixed(2);
    const style = i % 4; // 0 = cream butterfly canopy, 1 = sand-terracotta canopy, 2 = sage-linen, 3 = warm ochre tent
    parkCanopies.push([+tx.toFixed(1), +tz.toFixed(1), rotY, sc, style]);
  }
}

// 5. Lush Waterfront Reed Marshes (芦苇荡) hugging sheltered coves, lake islands & real OSM wetlands
const parkReeds = [];
const reedCell = 4.2;
const reedOcc = new Set();
const tryAddReed = (x, z, sc) => {
  const ck = `${Math.round(x / reedCell)},${Math.round(z / reedCell)}`;
  if (reedOcc.has(ck)) return;
  if (isOnBeach(x, z) || hitsHeroExclusion(x, z, 18) || hitsAnyRoad(x, z, 3)) return;
  reedOcc.add(ck);
  parkReeds.push([+x.toFixed(1), +z.toFixed(1), +sc.toFixed(2)]);
};

// Reeds hugging the outer lake shoreline in organic marsh clusters (0.5..5.5 m from water edge!)
for (let i = 0; i < lakeOuterXZ.length - 1; i++) {
  const [ax, az] = lakeOuterXZ[i];
  const [bx, bz] = lakeOuterXZ[i + 1];
  const dx = bx - ax, dz = bz - az;
  const segLen = Math.hypot(dx, dz);
  if (segLen < 1) continue;
  const ux = dx / segLen, uz = dz / segLen;
  let nx = -uz, nz = ux;
  if (isInLakeWater(ax + dx * 0.5 + nx * 6, az + dz * 0.5 + nz * 6)) { nx = -nx; nz = -nz; }
  for (let d = 0; d < segLen; d += 5.5) {
    const px = ax + ux * d, pz = az + uz * d;
    // Organic patchy marsh clusters (not a uniform robotic line!)
    const patch = 0.5 + 0.5 * Math.sin(px * 0.013 + pz * 0.011);
    if (patch < 0.36) continue;
    const off = -1.2 + parkRnd() * 6.2; // straddles shallow water edge & moist bank!
    tryAddReed(px + nx * off + (parkRnd() - 0.5) * 2.5, pz + nz * off + (parkRnd() - 0.5) * 2.5, 0.8 + parkRnd() * 0.75);
  }
}
// Reeds hugging all 10 lake islands & real OSM wetland polygons
for (const hole of lakeHolesXZ) {
  for (let i = 0; i < hole.length - 1; i++) {
    const [ax, az] = hole[i], [bx, bz] = hole[i + 1];
    const segLen = Math.hypot(bx - ax, bz - az);
    if (segLen < 1) continue;
    for (let d = 0; d < segLen; d += 6.5) {
      if (parkRnd() < 0.55) {
        tryAddReed(ax + ((bx - ax) * d) / segLen + (parkRnd() - 0.5) * 3, az + ((bz - az) * d) / segLen + (parkRnd() - 0.5) * 3, 0.85 + parkRnd() * 0.7);
      }
    }
  }
}
for (const w of ways.values()) {
  if (!w.tags || w.tags.natural !== 'wetland') continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length < 4) continue;
  const bb = ringAABB(pts);
  for (let gx = bb.minx; gx <= bb.maxx; gx += 6.5) {
    for (let gz = bb.minz; gz <= bb.maxz; gz += 6.5) {
      const tx = gx + (parkRnd() - 0.5) * 4, tz = gz + (parkRnd() - 0.5) * 4;
      if (pointInRingXZ(tx, tz, pts)) tryAddReed(tx, tz, 0.9 + parkRnd() * 0.75);
    }
  }
}

// 6. Iconic Chengdu Pink Muhly Grass (粉黛乱子草) & Flowing Lakeside Seasonal Flower Meadows (滨湖花海彩带)
const parkFlowers = [];
const flowerSpots = [
  // [cx, cz, radius, palette: 0=Pink Muhly 粉黛乱子草, 1=Golden Cosmos 金秋格桑/波斯菊, 2=Lavender Sage 紫色马鞭草, 3=Crimson Salvia 朱红鼠尾草]
  [-580, 490, 56, 0],   // Iconic SW Pink Muhly meadow near Bookstore / Planning Hall!
  [350, 545, 52, 0],    // South-East Pink Muhly meadow!
  [925, -145, 44, 0],   // East Shore near Roadshow Pier!
  [-1100, -120, 48, 1], // West Shore Golden Cosmos meadow!
  [595, -695, 44, 1],   // North-East Golden meadow!
  [-285, 565, 54, 2],   // South Shore Lavender meadow!
  [95, -775, 42, 2],    // North Shore near Beach lawn!
  [-860, 310, 44, 1],   // West-South bay flowerbed!
  [20, 495, 42, 3],     // South Shore Crimson Salvia accent ribbon!
  [-410, -765, 40, 0],  // North-West Pink Muhly cove!
  [785, 535, 42, 3],    // South-East bay crimson/coral flowers!
  [-1040, 140, 38, 2],  // West-South lavender meadow!
  // Unicorn Island East / Luxi Zhigu Campus seasonal flower gardens
  [1680, 382, 22, 0],   // South-West Zizhou Pink Muhly garden
  [1782, 208, 22, 1],   // North Courtyard Golden Cosmos garden
  [1794, 496, 22, 2],   // South Courtyard Lavender garden
];
for (const [fx, fz, fRad, pal] of flowerSpots) {
  const count = Math.round((fRad * fRad) / 6.5);
  for (let i = 0; i < count; i++) {
    const a = parkRnd() * Math.PI * 2;
    const r = Math.sqrt(parkRnd()) * fRad;
    const x = fx + Math.cos(a) * r;
    const z = fz + Math.sin(a) * r;
    if (isInAnyWater(x, z, 3.5) || isOnBeach(x, z) || hitsAnyRoad(x, z, 2.0) || hitsHeroExclusion(x, z, 14) || hitsAnyBldg(x, z, 2)) continue;
    parkFlowers.push([+x.toFixed(1), +z.toFixed(1), +(0.80 + parkRnd() * 0.80).toFixed(2), pal]);
  }
}

// 6B. Floating Water-Lily / Lotus Pads (荷叶睡莲) & Natural Granite Lakeside Boulders (滨水景石)
const lotusPads = [];
const boulders = [];
for (let i = 0; i < lakeOuterXZ.length - 1; i++) {
  const [ax, az] = lakeOuterXZ[i], [bx, bz] = lakeOuterXZ[i + 1];
  const dx = bx - ax, dz = bz - az;
  const segLen = Math.hypot(dx, dz);
  if (segLen < 1) continue;
  const ux = dx / segLen, uz = dz / segLen;
  let wxN = -uz, wzN = ux;
  if (!isInLakeWater(ax + dx * 0.5 + wxN * 6, az + dz * 0.5 + wzN * 6)) { wxN = -wxN; wzN = -wzN; }

  for (let d = 0; d < segLen; d += 8.0) {
    const px = ax + ux * d, pz = az + uz * d;
    if (isOnBeach(px, pz) || hitsHeroExclusion(px, pz, 20)) continue;
    // Floating lotus pads in sheltered coves (3..14 m offshore inside the lake!)
    const lotusPatch = Math.sin(px * 0.011 - pz * 0.014);
    if (lotusPatch > 0.35 && parkRnd() < 0.72) {
      const off = 3.5 + parkRnd() * 11.5;
      const lx = px + wxN * off + (parkRnd() - 0.5) * 3.5;
      const lz = pz + wzN * off + (parkRnd() - 0.5) * 3.5;
      if (isInLakeWater(lx, lz)) {
        lotusPads.push([+lx.toFixed(1), +lz.toFixed(1), +(0.75 + parkRnd() * 0.85).toFixed(2)]);
      }
    }
    // Natural sculpted grey-granite lakeside boulders along scenic rocky banks
    if (parkRnd() < 0.42) {
      const bOff = -1.2 + parkRnd() * 3.2;
      const rx = px - wxN * bOff + (parkRnd() - 0.5) * 2.5;
      const rz = pz - wzN * bOff + (parkRnd() - 0.5) * 2.5;
      if (!isOnBeach(rx, rz)) {
        boulders.push([+rx.toFixed(1), +rz.toFixed(1), +(0.7 + parkRnd() * 1.15).toFixed(2), +(parkRnd() * 6.28).toFixed(2)]);
      }
    }
  }
}

// 6C. Iconic Chengdu Xinglong Lake Sailboats (14 white gliding sailboats) & Sheltered Cove Kayaks (10 colorful kayaks)!
const sailboats = [];
const boatCandidates = [
  [-520, -240, 145, 75],
  [-180, -340, 175, 85],
  [-850, -180, 120, 68],
  [-320, 110, 160, 80],
  [50, -40, 150, 72],
  [460, -140, 130, 70],
  [680, 60, 115, 65],
  [520, 210, 105, 58],
  [-60, -540, 125, 60],
  [-680, -450, 110, 55],
  [210, -560, 115, 55],
  [850, -390, 95, 55],
  [-450, -480, 115, 60],
  [180, 180, 135, 65],
];
for (let i = 0; i < boatCandidates.length; i++) {
  const [cx, cz, rx, rz] = boatCandidates[i];
  // Verify the entire elliptical cruising path stays safely inside deep lake water!
  let safe = true;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const tx = cx + Math.cos(a) * rx, tz = cz + Math.sin(a) * rz;
    if (!isInLakeWater(tx, tz) || distToLakeShore(tx, tz) < 34) { safe = false; break; }
  }
  const effRx = safe ? rx : rx * 0.45;
  const effRz = safe ? rz : rz * 0.45;
  if (isInLakeWater(cx, cz)) {
    sailboats.push([cx, cz, +effRx.toFixed(1), +effRz.toFixed(1), +(i * 0.91).toFixed(2), +(0.032 + (i % 4) * 0.008).toFixed(4)]);
  }
}

const kayaks = [];
const kayakSeeds = [
  [880, -250], [920, -190], [835, -310], // Near Roadshow Pier sailing club!
  [-110, 340], [60, 360], [-360, 290],   // South bay near Bridge 5!
  [190, -680], [280, -670],              // Near North Shore Beach!
  [-810, 180], [-730, 240],              // Near Bookstore bay!
];
for (let i = 0; i < kayakSeeds.length; i++) {
  const [kx, kz] = kayakSeeds[i];
  if (isInLakeWater(kx, kz)) {
    kayaks.push([kx, kz, +(parkRnd() * 6.28).toFixed(2), i % 4]);
  }
}

// 7. Architectural Greenway Lamp Posts (~200 sleek dark-bronze lamps along the 8.848 km lakeside greenway!)
const parkLamps = [];
{
  const lampSpacing = 46;
  let accum = 18;
  for (const seg of greenwaySegments) {
    const pts = seg.map(lngLatToXZ);
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const dx = bx - ax, dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1) continue;
      const ux = dx / segLen, uz = dz / segLen;
      let nx = -uz, nz = ux;
      if (isInLakeWater(ax + dx * 0.5 + nx * 6, az + dz * 0.5 + nz * 6)) { nx = -nx; nz = -nz; }
      let d = accum;
      while (d <= segLen) {
        const lx = ax + ux * d + nx * 2.8;
        const lz = az + uz * d + nz * 2.8;
        if (
          !isInAnyWater(lx, lz, 2.5) &&
          !hitsHeroExclusion(lx, lz, 14) &&
          !hitsAnyBldg(lx, lz, 2) &&
          !parkLamps.some(([ox, oz]) => Math.hypot(lx - ox, lz - oz) < 34)
        ) {
          const rotY = Math.atan2(-nx, -nz); // arm leans gently toward greenway & lake!
          parkLamps.push([+lx.toFixed(1), +lz.toFixed(1), +rotY.toFixed(3)]);
        }
        d += lampSpacing;
      }
      accum = d - segLen;
    }
  }
}

// 8. Real OSM Sports Courts & Running Track (20 real courts: track, soccer, basketball, tennis, badminton!)
const sportsCourts = [];
for (const w of ways.values()) {
  if (!w.tags) continue;
  if (w.tags.leisure !== 'pitch' && w.tags.leisure !== 'track') continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length < 4) continue;
  const bb = ringAABB(pts);
  const cx = (bb.minx + bb.maxx) * 0.5, cz = (bb.minz + bb.maxz) * 0.5;
  if (Math.abs(cx) > 2580 || Math.abs(cz) > 1900) continue;
  const sport = w.tags.sport || w.tags.leisure;
  sportsCourts.push({ sport, pts: pts.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]) });
  parkSportsRects.push({ pts, bbox: bb });
}

function hitsParkClearing(x, z, isShrub) {
  for (const sc of parkSportsRects) {
    const b = sc.bbox;
    if (x >= b.minx - 2 && x <= b.maxx + 2 && z >= b.minz - 2 && z <= b.maxz + 2 && pointInRingXZ(x, z, sc.pts)) return true;
  }
  for (const [cx, cz, rad] of parkClearCircles) {
    // Keep tall trees out of sunny camping lawns & plazas; allow tiny ornamental shrubs only around outer edge!
    const effR = isShrub ? rad * 0.85 : rad;
    if (Math.hypot(x - cx, z - cz) < effR) return true;
  }
  return false;
}

const parkData = {
  wetlandRing: wetlandRingXZ,
  extraParkTurfs,
  trails: parkTrails,
  viewingDecks,
  steppedTerraces,
  pavilions: parkPavilions,
  canopies: parkCanopies,
  lakesideCourts,
  athleticFields,
  playgrounds,
  reeds: parkReeds,
  flowers: parkFlowers,
  lotusPads,
  boulders,
  sailboats,
  kayaks,
  lamps: parkLamps,
  sportsCourts,
};
console.log(
  `Waterfront Park extracted: trails=${parkTrails.length}, decks=${viewingDecks.length}, terraces=${steppedTerraces.length}, pavilions=${parkPavilions.length}, canopies=${parkCanopies.length}, courts=${lakesideCourts.length}, reeds=${parkReeds.length}, flowers=${parkFlowers.length}, lotus=${lotusPads.length}, boulders=${boulders.length}, sailboats=${sailboats.length}, lamps=${parkLamps.length}`,
);

// 7.6 Living Urban Roadscape Extraction (Textured Public Paved Roads, Animated Avenue Traffic, Intersection Crosswalks, Boulevard Streetlights, Compound Gate Arches & Parked Cars!)
const roadRnd = deterministicRand(55123);
const publicRoads = [];
const trafficPaths = [];
const crosswalks = [];
const streetlights = [];
const gateArches = [];
const parkedCars = [];

// Extract ALL real OSM paved municipal roads inside the Xinglong basin for 3D PBR asphalt + lane-marking ribbons!
{
  const PAVED_SPEC = {
    trunk: { cls: 0, w: 14.2 },
    trunk_link: { cls: 1, w: 10.2 },
    primary: { cls: 1, w: 11.4 },
    primary_link: { cls: 2, w: 9.0 },
    secondary: { cls: 2, w: 9.6 },
    secondary_link: { cls: 3, w: 7.8 },
    tertiary: { cls: 3, w: 8.2 },
    tertiary_link: { cls: 4, w: 6.8 },
    residential: { cls: 4, w: 6.8 },
    unclassified: { cls: 4, w: 6.8 },
  };
  const BX = 2620, BZ = 1940;
  // Exact Liang-Barsky clip of segment (x0,z0)-(x1,z1) to [-BX,BX] x [-BZ,BZ]
  const clipSegToBasin = (x0, z0, x1, z1) => {
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dz = z1 - z0;
    const tests = [
      [-dx, x0 + BX],
      [dx, BX - x0],
      [-dz, z0 + BZ],
      [dz, BZ - z0],
    ];
    for (const [p, q] of tests) {
      if (Math.abs(p) < 1e-9) {
        if (q < 0) return null;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }
    return [x0 + t0 * dx, z0 + t0 * dz, x0 + t1 * dx, z0 + t1 * dz];
  };

  for (const w of ways.values()) {
    if (!w.tags || w.tags.tunnel === 'yes') continue;
    const spec = PAVED_SPEC[w.tags.highway];
    if (!spec) continue;
    const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
    if (pts.length < 2) continue;
    const isBridge = w.tags.bridge === 'yes' ? 1 : 0;

    let chain = [];
    const flush = () => {
      if (chain.length >= 2) {
        const entry = {
          cls: spec.cls,
          width: spec.w,
          pts: chain.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]),
        };
        if (isBridge) entry.bridge = 1;
        publicRoads.push(entry);
      }
      chain = [];
    };

    for (let i = 0; i < pts.length - 1; i++) {
      const clipped = clipSegToBasin(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
      if (!clipped) {
        flush();
        continue;
      }
      const [ax, az, bx, bz] = clipped;
      if (Math.hypot(bx - ax, bz - az) < 0.5) continue;
      if (chain.length === 0) {
        chain.push([ax, az], [bx, bz]);
      } else {
        const last = chain[chain.length - 1];
        if (Math.hypot(last[0] - ax, last[1] - az) < 0.8) {
          chain.push([bx, bz]);
        } else {
          flush();
          chain.push([ax, az], [bx, bz]);
        }
      }
    }
    flush();
  }
}

// Universal Park-Turf Guard: guarantees ZERO animated cars, zebra crosswalks, or boulevard streetlights ever appear on park grass!
const allParkTurfRings = [
  ...(wetlandRingXZ.length >= 4 ? [wetlandRingXZ] : []),
  ...extraParkTurfs,
];
function isInsideParkTurf(x, z) {
  for (const r of allParkTurfRings) {
    if (pointInRingXZ(x, z, r)) return true;
  }
  return false;
}

{
  // A. Major Avenue Traffic Splines & Municipal Boulevard Streetlights
  const nodeDegree = new Map();
  const nodeDirs = new Map();
  const streetLampOcc = new Set();

  for (const w of ways.values()) {
    if (!w.tags) continue;
    const hw = w.tags.highway;
    if (!['trunk', 'primary', 'secondary', 'tertiary'].includes(hw)) continue;
    if (w.tags.bridge === 'yes' || w.tags.tunnel === 'yes') continue;
    const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
    if (pts.length < 2) continue;
    const inBasinPts = pts.filter(([x, z]) => Math.abs(x) <= 2580 && Math.abs(z) <= 1900);
    if (inBasinPts.length < 2) continue;

    // Track road intersections for realistic zebra crosswalks!
    for (let i = 0; i < w.nodes.length; i++) {
      const nid = w.nodes[i];
      const p = nodes.get(nid);
      if (!p) continue;
      const [px, pz] = lngLatToXZ(p);
      if (Math.abs(px) > 2500 || Math.abs(pz) > 1850) continue;
      nodeDegree.set(nid, (nodeDegree.get(nid) || 0) + (i > 0 && i < w.nodes.length - 1 ? 2 : 1));
      if (!nodeDirs.has(nid)) nodeDirs.set(nid, []);
      if (i > 0) {
        const prev = lngLatToXZ(nodes.get(w.nodes[i - 1]));
        const dx = prev[0] - px, dz = prev[1] - pz, l = Math.hypot(dx, dz) || 1;
        nodeDirs.get(nid).push([dx / l, dz / l, hw]);
      }
      if (i < w.nodes.length - 1) {
        const next = lngLatToXZ(nodes.get(w.nodes[i + 1]));
        const dx = next[0] - px, dz = next[1] - pz, l = Math.hypot(dx, dz) || 1;
        nodeDirs.get(nid).push([dx / l, dz / l, hw]);
      }
    }

    // Split traffic splines cleanly outside park turf so cars strictly travel on real public streets!
    const speed = hw === 'trunk' ? 20 : hw === 'primary' ? 16 : 13;
    const laneOffset = hw === 'trunk' ? 3.2 : hw === 'primary' ? 2.6 : 2.2;
    let curChain = [];
    const flushTrafficChain = () => {
      if (curChain.length >= 2) {
        let chainLen = 0;
        for (let k = 0; k < curChain.length - 1; k++) {
          chainLen += Math.hypot(curChain[k + 1][0] - curChain[k][0], curChain[k + 1][1] - curChain[k][1]);
        }
        if (chainLen >= 110) {
          trafficPaths.push({
            laneOffset,
            speed,
            pts: curChain.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]),
          });
        }
      }
      curChain = [];
    };
    for (let i = 0; i < inBasinPts.length; i++) {
      const pt = inBasinPts[i];
      if (isInsideParkTurf(pt[0], pt[1]) || isInAnyWater(pt[0], pt[1], 3)) {
        flushTrafficChain();
        continue;
      }
      if (curChain.length > 0) {
        const prev = curChain[curChain.length - 1];
        const mx = (prev[0] + pt[0]) * 0.5;
        const mz = (prev[1] + pt[1]) * 0.5;
        if (isInsideParkTurf(mx, mz)) {
          flushTrafficChain();
        }
      }
      curChain.push(pt);
    }
    flushTrafficChain();

    // Place sleek municipal streetlights along major boulevards every 56 m (skipping park turf!)
    const lampOffset = hw === 'trunk' ? 11.2 : hw === 'primary' ? 9.4 : 7.8;
    const dualArm = hw === 'trunk' ? 1 : 0;
    let accum = 24;
    for (let i = 0; i < inBasinPts.length - 1; i++) {
      const [ax, az] = inBasinPts[i], [bx, bz] = inBasinPts[i + 1];
      const dx = bx - ax, dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 1) continue;
      const ux = dx / segLen, uz = dz / segLen;
      const nx = -uz, nz = ux;
      let d = accum;
      while (d <= segLen) {
        const side = Math.floor((d + i * 17) / 56) % 2 === 0 ? 1 : -1;
        const lx = ax + ux * d + nx * lampOffset * side;
        const lz = az + uz * d + nz * lampOffset * side;
        const lk = `${Math.round(lx / 40)},${Math.round(lz / 40)}`;
        if (
          !streetLampOcc.has(lk) &&
          !isInAnyWater(lx, lz, 4) &&
          !hitsAnyBldg(lx, lz, 2) &&
          !isInsideParkTurf(lx, lz)
        ) {
          streetLampOcc.add(lk);
          const rotY = Math.atan2(-nx * side, -nz * side);
          streetlights.push([+lx.toFixed(1), +lz.toFixed(1), +rotY.toFixed(3), dualArm]);
        }
        d += 56;
      }
      accum = d - segLen;
    }
  }

  // B. Crisp Intersection Zebra Crosswalks (at real >= 3-way major road junctions, never on park grass!)
  const crossOcc = new Set();
  for (const [nid, deg] of nodeDegree.entries()) {
    if (deg < 3) continue;
    const p = nodes.get(nid);
    if (!p) continue;
    const [cx, cz] = lngLatToXZ(p);
    if (isInAnyWater(cx, cz, 4) || isInsideParkTurf(cx, cz)) continue;
    const dirs = nodeDirs.get(nid) || [];
    for (const [dx, dz, hw] of dirs) {
      const distBack = hw === 'trunk' ? 14 : hw === 'primary' ? 12 : 10;
      const xw = cx + dx * distBack;
      const zw = cz + dz * distBack;
      const ck = `${Math.round(xw / 12)},${Math.round(zw / 12)}`;
      if (crossOcc.has(ck) || isInAnyWater(xw, zw, 3) || isInsideParkTurf(xw, zw)) continue;
      crossOcc.add(ck);
      const cwWidth = hw === 'trunk' ? 11.5 : hw === 'primary' ? 9.5 : 8.0;
      const rotY = Math.atan2(dx, dz);
      crosswalks.push([+xw.toFixed(1), +zw.toFixed(1), +rotY.toFixed(3), cwWidth]);
    }
  }

  // C. Compound Entry Gate Arches & Neatly Parked Cars inside Compounds!
  const carOcc = new Set();
  for (const [x0, z0, x1, z1, width, kind] of compoundRoads) {
    if (kind !== 0) continue;
    const dx = x1 - x0, dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 6) continue;
    const ux = dx / len, uz = dz / len;
    const nx = -uz, nz = ux;
    const rotY = Math.atan2(ux, uz);

    // Architectural compound entrance gate canopy on wide 5.4 m entry driveways!
    if (width >= 5.2 && len >= 7.0) {
      const gx = x0 + ux * (len * 0.62);
      const gz = z0 + uz * (len * 0.62);
      if (!isInAnyWater(gx, gz, 4) && !hitsAnyBldg(gx, gz, 2.5) && !hitsPublicRoad(gx, gz, 3)) {
        gateArches.push([+gx.toFixed(1), +gz.toFixed(1), +rotY.toFixed(3), +(width + 1.4).toFixed(1)]);
      }
      continue;
    }

    // Neatly parked cars parallel along internal compound lanes (clear of intersections & buildings!)
    if (len >= 18 && parkedCars.length < 620) {
      for (let d = 7.5; d <= len - 7.5; d += 12.5) {
        if (roadRnd() > 0.34 || parkedCars.length >= 620) continue;
        const side = roadRnd() < 0.5 ? 1 : -1;
        const px = x0 + ux * d + nx * (width * 0.34) * side;
        const pz = z0 + uz * d + nz * (width * 0.34) * side;
        const pk = `${Math.round(px / 7)},${Math.round(pz / 7)}`;
        if (carOcc.has(pk) || hitsAnyBldg(px, pz, 2.5)) continue;
        carOcc.add(pk);
        parkedCars.push([+px.toFixed(1), +pz.toFixed(1), +(rotY + (side < 0 ? Math.PI : 0)).toFixed(3), Math.floor(roadRnd() * 7)]);
      }
    }
  }
}

const roadscapeData = {
  publicRoads,
  trafficPaths,
  crosswalks,
  streetlights,
  gateArches,
  parkedCars,
};
console.log(
  `Urban Roadscape extracted: publicRoads=${publicRoads.length}, trafficPaths=${trafficPaths.length}, crosswalks=${crosswalks.length}, streetlights=${streetlights.length}, gateArches=${gateArches.length}, parkedCars=${parkedCars.length}`,
);

// 8. Ultra-Dense Multi-Color Park-City Vegetation Extraction
//    Packed [x, z, scale, kind]:
//    0 = emerald broadleaf (香樟/法桐), 1 = Dawn Redwood conifer (水杉), 2 = luminous golden ginkgo (银杏),
//    3 = shrub/hedge (灌木), 4 = crimson/amber autumn maple (红枫/彩叶), 5 = pink sakura/crepe-myrtle blossom (樱花/紫薇)
function pickColorfulTree(x, z, rnd, zone) {
  // Subtle spatial color clusters so golden ginkgo, crimson maples & pink blossoms form organic painterly groves!
  const patchA = Math.sin(x * 0.0085 + z * 0.0075);
  const patchB = Math.cos(x * 0.0105 - z * 0.0092);
  const r = rnd();

  if (zone === 'avenue') {
    if (patchA > 0.35 && r < 0.38) return 2; // Iconic golden Chengdu Ginkgo boulevards!
    if (patchB > 0.45 && r < 0.22) return 5; // Romantic sakura/crepe-myrtle flowering avenue stretches!
    if (r < 0.16) return 2;
    if (r < 0.24) return 4; // Autumn crimson maple accents
    if (r < 0.31) return 5; // Pink blossom accents
    if (r < 0.40) return 1;
    return 0;
  }
  if (zone === 'lakeside') {
    if (patchB > 0.32 && r < 0.26) return 5; // Dreamy sakura/blossom lakeside pockets!
    if (patchA < -0.28 && r < 0.28) return 4; // Flame-red autumn maple / red Dawn Redwood groves!
    if (r < 0.24) return 1;
    if (r < 0.39) return 2; // Golden ginkgo
    if (r < 0.49) return 4; // Red maple
    if (r < 0.58) return 5; // Pink blossom
    return 0;
  }
  if (zone === 'island') {
    if (r < 0.30) return 1;
    if (r < 0.46) return 2;
    if (r < 0.60) return 4; // Vivid crimson/amber autumn island highlights!
    if (r < 0.70) return 5; // Pink blossom accents
    return 0;
  }
  // Compound courtyards & general parks
  if (patchB > 0.38 && r < 0.24) return 5;
  if (patchA > 0.38 && r < 0.24) return 2;
  if (r < 0.17) return 2;
  if (r < 0.26) return 4;
  if (r < 0.35) return 5;
  if (r < 0.46) return 1;
  return 0;
}
const vegetation = [];
const treeCellSize = 6.2;
const shrubCellSize = 4.8;
const treeOccupied = new Set();
const shrubOccupied = new Set();
const vegRnd = deterministicRand(90210);

function hitsAnyPlaza(x, z) {
  for (const [px, pz, pw, pd] of compoundPlazas) {
    if (Math.hypot(x - px, z - pz) < Math.max(pw, pd) * 0.5 + 1.5) return true;
  }
  return false;
}

// Tight architectural pads around the 6 hero landmark footprints (lets lush park trees frame every landmark closely!)
const vegHeroClear = [
  { lng: 104.07595, lat: 30.39666, r: 24 }, // bookstore
  { lng: 104.078308, lat: 30.397406, r: 40 }, // planning hall
  { lng: 104.101614, lat: 30.399716, r: 40 }, // unicorn 1
  { lng: 104.10135, lat: 30.398365, r: 74 }, // unicorn 2
  { lng: 104.100387, lat: 30.397018, r: 46 }, // unicorn 3
  { lng: 104.09945, lat: 30.40005, r: 30 }, // roadshow
  { lng: 104.10615, lat: 30.3886, r: 96 }, // silicon cube & wing
  { lng: 104.08756, lat: 30.40835, r: 56 }, // zhongjian hq
  { lng: 104.08308, lat: 30.4083, r: 38 }, // north t1
  { lng: 104.08186, lat: 30.40757, r: 34 }, // north t2
  { lng: 104.08393, lat: 30.40789, r: 32 }, // north t3
  { lng: 104.08825, lat: 30.40662, r: 24 }, // beach pavilion
  { lng: 104.07692, lat: 30.39822, r: 32 }, // floating gallery
].map((e) => {
  const [x, z] = lngLatToXZ([e.lng, e.lat]);
  return [x, z, e.r];
});

function hitsHeroPlantClear(x, z) {
  for (const [hx, hz, r] of vegHeroClear) {
    if (Math.hypot(x - hx, z - hz) < r) return true;
  }
  return false;
}

function tryAddPlant(x, z, scale, kind, skipRoadCheck = false) {
  if (Math.abs(x) > 2620 || Math.abs(z) > 1950) return false;
  const isShrub = kind === 3;
  const cell = isShrub ? shrubCellSize : treeCellSize;
  const set = isShrub ? shrubOccupied : treeOccupied;
  const ck = `${Math.round(x / cell)},${Math.round(z / cell)}`;
  if (set.has(ck)) return false;
  if (isInAnyWater(x, z, isShrub ? 2.6 : 3.6)) return false;
  if (isOnBeach(x, z)) return false;
  if (hitsHeroPlantClear(x, z)) return false;
  if (hitsAnyBldg(x, z)) return false;
  if (hitsAnyPlaza(x, z)) return false;
  if (hitsParkClearing(x, z, isShrub)) return false;
  if (!skipRoadCheck && hitsAnyRoad(x, z)) return false;

  set.add(ck);
  vegetation.push([Math.round(x), Math.round(z), +scale.toFixed(1), kind]);
  return true;
}

// Organic grove noise for natural park clearings vs dense woodland clumps
function groveNoise(x, z) {
  return (
    0.5 +
    0.26 * Math.sin(x * 0.014 + z * 0.011) +
    0.24 * Math.cos(x * 0.009 - z * 0.017)
  );
}

// 8A. Ultra-Dense Boulevard Street Trees + Continuous Curb Shrub Hedges along ALL real OSM streets & paths!
for (const rw of roadWays) {
  const isTrunk = rw.highway === 'trunk';
  const isPrimary = rw.highway === 'primary';
  const isArterial = rw.highway === 'secondary' || rw.highway === 'tertiary';
  const isLocal = rw.highway === 'residential' || rw.highway === 'unclassified';
  const isPath = !isTrunk && !isPrimary && !isArterial && !isLocal;

  const offset = isTrunk
    ? 12.2
    : isPrimary
      ? 10.2
      : isArterial
        ? 8.8
        : isLocal
          ? 7.2
          : 4.5;
  const spacing = isTrunk || isPrimary ? 9.5 : isArterial ? 10.2 : isLocal ? 11.2 : 14.5;
  let accum = spacing * 0.4;

  for (let i = 0; i < rw.pts.length - 1; i++) {
    const [ax, az] = rw.pts[i];
    const [bx, bz] = rw.pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 1) continue;
    const ux = dx / segLen, uz = dz / segLen;
    const nx = -uz, nz = ux;

    let d = accum;
    while (d <= segLen) {
      const px = ax + ux * d;
      const pz = az + uz * d;
      const sides = isPath ? [((i + Math.floor(d)) % 2 === 0 ? 1 : -1)] : [-1, 1];
      for (const side of sides) {
        const tx = px + nx * offset * side + (vegRnd() - 0.5) * 0.9;
        const tz = pz + nz * offset * side + (vegRnd() - 0.5) * 0.9;
        const kind = isPath
          ? vegRnd() < 0.24 ? 3 : pickColorfulTree(tx, tz, vegRnd, 'lakeside')
          : pickColorfulTree(tx, tz, vegRnd, 'avenue');
        const sc = 0.88 + vegRnd() * 0.46;
        tryAddPlant(tx, tz, sc, kind, false);

        // Continuous lush curb hedge & flowering understory directly along street trees!
        if (!isPath) {
          const sx1 = px + nx * (offset + 0.9) * side + ux * (spacing * 0.5);
          const sz1 = pz + nz * (offset + 0.9) * side + uz * (spacing * 0.5);
          tryAddPlant(sx1, sz1, 0.82 + vegRnd() * 0.52, 3, false);

          // Second outer shade row on major boulevards (creates wide park-city greenway corridors!)
          if ((isTrunk || isPrimary || isArterial) && vegRnd() < 0.45) {
            const ox = px + nx * (offset + 6.2) * side + ux * (spacing * 0.45) + (vegRnd() - 0.5) * 2.0;
            const oz = pz + nz * (offset + 6.2) * side + uz * (spacing * 0.45) + (vegRnd() - 0.5) * 2.0;
            const kind2 = vegRnd() < 0.36 ? 3 : pickColorfulTree(ox, oz, vegRnd, 'avenue');
            tryAddPlant(ox, oz, 0.82 + vegRnd() * 0.52, kind2, false);
          }
        } else if (vegRnd() < 0.65) {
          const sx = px + nx * (offset + 1.6) * side + ux * 4.0;
          const sz = pz + nz * (offset + 1.6) * side + uz * 4.0;
          tryAddPlant(sx, sz, 0.80 + vegRnd() * 0.55, 3, false);
        }
      }
      d += spacing;
    }
    accum = d - segLen;
  }
}

// 8B. Deep 6-Band Lakeside Woodland Belt hugging the entire 8.848 km Xinglong Lake shoreline!
for (let i = 0; i < lakeOuterXZ.length - 1; i++) {
  const [ax, az] = lakeOuterXZ[i];
  const [bx, bz] = lakeOuterXZ[i + 1];
  const dx = bx - ax, dz = bz - az;
  const segLen = Math.hypot(dx, dz);
  if (segLen < 1) continue;
  const ux = dx / segLen, uz = dz / segLen;
  let nx = -uz, nz = ux;
  if (isInLakeWater(ax + dx * 0.5 + nx * 6, az + dz * 0.5 + nz * 6)) {
    nx = -nx;
    nz = -nz;
  }

  for (let d = 0; d < segLen; d += 9.5) {
    const px = ax + ux * d;
    const pz = az + uz * d;
    for (const band of [6.0, 14.0, 24.0, 36.0, 50.0]) {
      const jitterN = (vegRnd() - 0.5) * 5.2;
      const jitterT = (vegRnd() - 0.5) * 5.2;
      const tx = px + nx * (band + jitterN) + ux * jitterT;
      const tz = pz + nz * (band + jitterN) + uz * jitterT;
      // Leave tiny scenic sightlines in outer bands while keeping waterfront forest dense
      if (band >= 28 && groveNoise(tx, tz) < 0.24 && vegRnd() < 0.55) continue;

      const kind =
        band < 14
          ? vegRnd() < 0.36 ? 1 : pickColorfulTree(tx, tz, vegRnd, 'lakeside')
          : pickColorfulTree(tx, tz, vegRnd, 'lakeside');
      const sc = 0.85 + vegRnd() * 0.68;
      tryAddPlant(tx, tz, sc, kind, false);

      // Pair lush understory shrubs & ferns underneath lakeside trees!
      if (vegRnd() < 0.55) {
        const sx = tx + (vegRnd() - 0.5) * 5.0;
        const sz = tz + (vegRnd() - 0.5) * 5.0;
        tryAddPlant(sx, sz, 0.85 + vegRnd() * 0.72, 3, false);
      }
    }
  }
}

// 8C. Dense Woodland Groves inside ALL real OSM Parks, Greenbelts & Park Multipolygons (already indexed in parkPolys!)
for (const poly of parkPolys) {
  const { minx, maxx, minz, maxz } = poly.bbox;
  const step = 15.0;
  for (let gx = Math.max(-2580, minx + 4); gx <= Math.min(2580, maxx - 4); gx += step) {
    for (let gz = Math.max(-1900, minz + 4); gz <= Math.min(1900, maxz - 4); gz += step) {
      const tx = gx + (vegRnd() - 0.5) * 9.5;
      const tz = gz + (vegRnd() - 0.5) * 9.5;
      if (!pointInRingXZ(tx, tz, poly.pts)) continue;
      if (groveNoise(tx, tz) < 0.25 && vegRnd() < 0.55) continue;
      const kind = pickColorfulTree(tx, tz, vegRnd, 'lakeside');
      tryAddPlant(tx, tz, 0.88 + vegRnd() * 0.68, kind, false);
      if (vegRnd() < 0.48) {
        tryAddPlant(tx + (vegRnd() - 0.5) * 5.5, tz + (vegRnd() - 0.5) * 5.5, 0.85 + vegRnd() * 0.7, 3, false);
      }
    }
  }
}

// 8C-2. Lakeside Ecological Park Sweep (fills open lakeside parklands, Unicorn Island east park, North Shore & South/West Forest Parks!)
const lakeOuterBBox = ringAABB(lakeOuterXZ);
for (let gx = Math.max(-2200, lakeOuterBBox.minx - 165); gx <= Math.min(2200, lakeOuterBBox.maxx + 165); gx += 15.0) {
  for (let gz = Math.max(-1650, lakeOuterBBox.minz - 165); gz <= Math.min(1650, lakeOuterBBox.maxz + 165); gz += 15.0) {
    const tx = gx + (vegRnd() - 0.5) * 9.5;
    const tz = gz + (vegRnd() - 0.5) * 9.5;
    if (isInLakeWater(tx, tz)) continue;
    const dShore = distToLakeShore(tx, tz);
    if (dShore > 155 || dShore < 4.5) continue;
    // Organic dense groves (~72% canopy clusters + scenic sunlit clearings)
    const gn = groveNoise(tx, tz);
    if (gn < 0.30 && vegRnd() < 0.72) continue;

    const kind = pickColorfulTree(tx, tz, vegRnd, 'lakeside');
    tryAddPlant(tx, tz, 0.88 + vegRnd() * 0.68, kind, false);
    if (vegRnd() < 0.48) {
      tryAddPlant(tx + (vegRnd() - 0.5) * 5.5, tz + (vegRnd() - 0.5) * 5.5, 0.85 + vegRnd() * 0.70, 3, false);
    }
  }
}

// 8D. Lush Compound Perimeter Hedges & Dense Courtyard Gardens inside ALL 102 Compounds!
for (const parcel of parcelEntries) {
  const ringXZ = parcel.ringXZ;
  const { minx, maxx, minz, maxz } = ringAABB(ringXZ);
  if (Math.abs((minx + maxx) * 0.5) > 2580 || Math.abs((minz + maxz) * 0.5) > 1900) continue;

  // Perimeter tree & hedge ring hugging 4.5 m inside the compound fence!
  for (let i = 0; i < ringXZ.length - 1; i++) {
    const [ax, az] = ringXZ[i];
    const [bx, bz] = ringXZ[i + 1];
    const dx = bx - ax, dz = bz - az;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 4) continue;
    const ux = dx / segLen, uz = dz / segLen;
    let nx = -uz, nz = ux;
    if (!pointInRingXZ(ax + dx * 0.5 + nx * 4, az + dz * 0.5 + nz * 4, ringXZ)) {
      nx = -nx;
      nz = -nz;
    }
    for (let d = 3; d < segLen - 3; d += 10.5) {
      const tx = ax + ux * d + nx * 4.8;
      const tz = az + uz * d + nz * 4.8;
      tryAddPlant(tx, tz, 0.80 + vegRnd() * 0.45, pickColorfulTree(tx, tz, vegRnd, 'courtyard'), false);
      if (vegRnd() < 0.72) {
        tryAddPlant(tx + ux * 4.5, tz + uz * 4.5, 0.80 + vegRnd() * 0.48, 3, false);
      }
    }
  }

  // Dense interior courtyard shade trees & manicured garden shrub beds between orderly buildings
  const step = parcel.id >= 9800001 ? 10.5 : 15.0;
  for (let gx = minx + 6; gx <= maxx - 6; gx += step) {
    for (let gz = minz + 6; gz <= maxz - 6; gz += step) {
      const tx = gx + (vegRnd() - 0.5) * 7.5;
      const tz = gz + (vegRnd() - 0.5) * 7.5;
      if (!pointInRingXZ(tx, tz, ringXZ)) continue;
      if (vegRnd() < 0.36) {
        tryAddPlant(tx, tz, 0.80 + vegRnd() * 0.52, 3, false);
      } else {
        tryAddPlant(tx, tz, 0.80 + vegRnd() * 0.52, pickColorfulTree(tx, tz, vegRnd, 'courtyard'), false);
        if (vegRnd() < 0.42) {
          tryAddPlant(tx + (vegRnd() - 0.5) * 4.5, tz + (vegRnd() - 0.5) * 4.5, 0.78 + vegRnd() * 0.48, 3, false);
        }
      }
    }
  }
}

// 8E. Dense Multi-Season Ecological Forests on all 10 Xinglong Lake Islands & River Lagoon Islands!
for (const hole of [...lakeHolesXZ, ...extraDryIslands]) {
  const { minx, maxx, minz, maxz } = ringAABB(hole);
  for (let gx = minx + 3; gx <= maxx - 3; gx += 8.8) {
    for (let gz = minz + 3; gz <= maxz - 3; gz += 8.8) {
      const tx = gx + (vegRnd() - 0.5) * 5.2;
      const tz = gz + (vegRnd() - 0.5) * 5.2;
      if (!pointInRingXZ(tx, tz, hole)) continue;
      tryAddPlant(tx, tz, 0.88 + vegRnd() * 0.68, pickColorfulTree(tx, tz, vegRnd, 'island'), true);
      if (vegRnd() < 0.55) {
        tryAddPlant(tx + (vegRnd() - 0.5) * 4.2, tz + (vegRnd() - 0.5) * 4.2, 0.85 + vegRnd() * 0.65, 3, true);
      }
    }
  }
}

// 8F. Xinglong Lake Scope Tributaries (Animated Flowing River Channels, River Islets & Crossing Bridges)
//     Strictly scoped to the Xinglong Lake 3D scene; outer rivers remain clean basemap water.
const XINGLONG_TRIB_RELS = new Map([
  [18133590, [-0.82, 0.57]], // Unicorn Island / Luxi River East Loop (16 river islets!)
  [20072022, [-0.94, 0.34]], // West Outlet Channel
  [20072025, [-0.58, 0.81]], // Northwest Luxi Branch
  [7353964, [-0.52, 0.85]], // Northwest Mountain Park Lagoon
]);
const XINGLONG_TRIB_WAYS = new Map([
  [503103368, [-0.95, 0.31]], // North Shore Luxi River Channel
  [1016580568, [-0.92, 0.39]], // North Shore Lagoon
  [1016580567, [-0.85, 0.52]], // North Shore Pond
  [692982086, [-0.60, 0.80]], // Northwest Pond
  [1017868891, [-0.75, 0.66]], // Southwest Pond
]);

const tributaries = [];
const tributaryIslands = [];
const tribBoundsList = [];

const roundRingXZ = (ring) => ring.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]);

for (const [relId, flow] of XINGLONG_TRIB_RELS.entries()) {
  const rel = rels.get(relId);
  if (!rel) continue;
  const outWayIds = rel.members.filter((m) => m.type === 'way' && m.role !== 'inner').map((m) => m.ref);
  const inWayIds = rel.members.filter((m) => m.type === 'way' && m.role === 'inner').map((m) => m.ref);
  const outRings = stitchWays(outWayIds).map((r) => r.map(lngLatToXZ));
  const inRings = stitchWays(inWayIds).map((r) => r.map(lngLatToXZ));
  for (const oring of outRings) {
    if (oring.length < 4) continue;
    const ob = ringAABB(oring);
    const matchingHoles = inRings.filter((ir) => {
      if (ir.length < 4) return false;
      const ib = ringAABB(ir);
      return ib.maxx >= ob.minx && ib.minx <= ob.maxx && ib.maxz >= ob.minz && ib.minz <= ob.maxz;
    });
    tributaries.push({
      outer: roundRingXZ(oring),
      holes: matchingHoles.map(roundRingXZ),
      flow,
    });
    tribBoundsList.push({ outer: oring, bbox: ob });
    for (const h of matchingHoles) tributaryIslands.push(roundRingXZ(h));
  }
}

for (const [wayId, flow] of XINGLONG_TRIB_WAYS.entries()) {
  const w = ways.get(wayId);
  if (!w || w.nodes.length < 4) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length < 4) continue;
  tributaries.push({
    outer: roundRingXZ(pts),
    holes: [],
    flow,
  });
  tribBoundsList.push({ outer: pts, bbox: ringAABB(pts) });
}

function pointNearTributary(x, z) {
  for (const tb of tribBoundsList) {
    const b = tb.bbox;
    if (x < b.minx - 16 || x > b.maxx + 16 || z < b.minz - 16 || z > b.maxz + 16) continue;
    if (pointInRingXZ(x, z, tb.outer) || distToRingEdgeXZ(x, z, tb.outer) < 12) return true;
  }
  return false;
}

const existingLakeBridgeIds = new Set(bridgeIds.map((b) => b.id));
const roadBridges = [];
for (const w of ways.values()) {
  if (!w.tags || !w.tags.highway) continue;
  if (w.tags.bridge !== 'yes' && w.tags.bridge !== 'viaduct') continue;
  if (existingLakeBridgeIds.has(w.id)) continue;
  const pts = w.nodes.map((id) => nodes.get(id)).filter(Boolean).map(lngLatToXZ);
  if (pts.length < 2) continue;

  // Check if any vertex or segment midpoint crosses a Xinglong-area tributary
  let crossesTrib = false;
  for (let i = 0; i < pts.length; i++) {
    if (pointNearTributary(pts[i][0], pts[i][1])) {
      crossesTrib = true;
      break;
    }
    if (i < pts.length - 1) {
      const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
      const mz = (pts[i][1] + pts[i + 1][1]) * 0.5;
      if (pointNearTributary(mx, mz)) {
        crossesTrib = true;
        break;
      }
    }
  }
  if (!crossesTrib) continue;

  const hw = w.tags.highway;
  const lanes = Number.parseInt(w.tags.lanes || '0', 10) || 0;
  const isFoot = ['footway', 'path', 'cycleway', 'pedestrian', 'steps'].includes(hw);
  let width = 3.8;
  if (!isFoot) {
    if (hw === 'trunk' || hw === 'primary' || hw === 'trunk_link' || hw === 'primary_link') {
      width = Math.max(12.0, lanes * 3.9);
    } else if (hw === 'secondary' || hw === 'secondary_link') {
      width = Math.max(10.0, lanes * 3.6);
    } else if (hw === 'tertiary' || hw === 'tertiary_link' || hw === 'residential' || hw === 'unclassified') {
      width = Math.max(8.0, lanes * 3.4);
    } else {
      width = 6.2;
    }
  }

  // Slightly extend both bridge ends (+2.4 m) so bridge decks seat seamlessly into riverbanks
  const extPts = pts.map(([x, z]) => [x, z]);
  const [sx0, sz0] = extPts[0];
  const [sx1, sz1] = extPts[1];
  const l0 = Math.hypot(sx1 - sx0, sz1 - sz0) || 1;
  extPts[0] = [sx0 - ((sx1 - sx0) / l0) * 2.4, sz0 - ((sz1 - sz0) / l0) * 2.4];

  const n = extPts.length;
  const [ex0, ez0] = extPts[n - 2];
  const [ex1, ez1] = extPts[n - 1];
  const l1 = Math.hypot(ex1 - ex0, ez1 - ez0) || 1;
  extPts[n - 1] = [ex1 + ((ex1 - ex0) / l1) * 2.4, ez1 + ((ez1 - ez0) / l1) * 2.4];

  roadBridges.push({
    width: +width.toFixed(1),
    kind: isFoot ? 'foot' : 'road',
    pts: roundRingXZ(extPts),
  });
}

const bundle = {
  meta: {
    osmRelation: 6959413,
    origin: { lng: ORIGIN_LNG, lat: ORIGIN_LAT },
    greenwayLengthM: Math.round(greenwayLenM),
    generatedAt: new Date().toISOString(),
  },
  lake: {
    outer: outerRings[0].map(([lon, lat]) => [+lon.toFixed(6), +lat.toFixed(6)]),
    holes: innerRings.map((r) => r.map(([lon, lat]) => [+lon.toFixed(6), +lat.toFixed(6)])),
    siliconPool: siliconPool.map(([lon, lat]) => [+lon.toFixed(6), +lat.toFixed(6)]),
    tributaries,
    tributaryIslands,
  },
  greenway: greenwaySegments,
  bridges,
  roadBridges,
  beach: beachPolygonXZ.map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]),
  exclusions: exclusionGeoJSON,
  osmBuildings,
  contextBuildings,
  compoundRoads,
  compoundPlazas,
  park: parkData,
  roadscape: roadscapeData,
  vegetation,
};

fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(bundle));
const kb = (fs.statSync(outPath).size / 1024).toFixed(1);
console.log(
  `Saved ${outPath} (${kb} KB): compounds=${populatedCompounds}/${parcelCounter}, osmBldgs=${osmBuildings.length}, contextBldgs=${contextBuildings.length}, compoundRoads=${compoundRoads.length}, plazas=${compoundPlazas.length}, vegetation=${vegetation.length}, tributaries=${tributaries.length}, tribIslands=${tributaryIslands.length}, roadBridges=${roadBridges.length}`,
);
