import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const geoPath = path.join(root, 'public', 'geo', 'xinglong.json');
const bundle = JSON.parse(fs.readFileSync(geoPath, 'utf8'));

const before = {
  osmBuildings: bundle.osmBuildings?.length ?? 0,
  contextBuildings: bundle.contextBuildings?.length ?? 0,
  compoundRoads: bundle.compoundRoads?.length ?? 0,
  compoundPlazas: bundle.compoundPlazas?.length ?? 0,
  gateArches: bundle.roadscape?.gateArches?.length ?? 0,
  parkedCars: bundle.roadscape?.parkedCars?.length ?? 0,
  vegetation: bundle.vegetation?.length ?? 0,
};

// Real OSM street boundary along NE urban edge (Road #293 -> Road #275 -> Road #216), north to south
const NE_EAST_BOUNDARY = [
  [2222.2, -1960.0],
  [2319.0, -1715.2],
  [2295.0, -1493.5],
  [2283.2, -1363.9],
  [2290.7, -1314.7],
  [2325.0, -1176.1],
  [2385.0, -950.0],
];

function isEastOfNeBoundary(x, z) {
  if (z < -1960.0 || z > -950.0) return false;
  for (let i = 0; i < NE_EAST_BOUNDARY.length - 1; i++) {
    const [x0, z0] = NE_EAST_BOUNDARY[i];
    const [x1, z1] = NE_EAST_BOUNDARY[i + 1];
    if (z >= z0 && z <= z1) {
      const t = (z - z0) / (z1 - z0);
      const bx = x0 + t * (x1 - x0);
      return x > bx;
    }
  }
  return false;
}

function pointToSegDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-12) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function orient(ax, az, bx, bz, cx, cz) {
  return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

function segIntersects(ax, az, bx, bz, cx, cz, dx, dz) {
  const o1 = orient(ax, az, bx, bz, cx, cz);
  const o2 = orient(ax, az, bx, bz, dx, dz);
  const o3 = orient(cx, cz, dx, dz, ax, az);
  const o4 = orient(cx, cz, dx, dz, bx, bz);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

const bridges = (bundle.roadscape?.publicRoads ?? []).filter((r) => r.bridge);

function pointNearAnyBridge(px, pz, pad) {
  for (const br of bridges) {
    const thresh = br.width * 0.5 + pad;
    const pts = br.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      if (pointToSegDist(px, pz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) < thresh) {
        return true;
      }
    }
  }
  return false;
}

function bldgHitsAnyBridge(b, pad = 2.5) {
  const cos = Math.cos(b.rotY);
  const sin = Math.sin(b.rotY);
  const hw = b.w * 0.5;
  const hd = b.d * 0.5;
  const samples = [
    [0, 0],
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
    [0, -hd],
    [0, hd],
    [-hw, 0],
    [hw, 0],
  ];
  for (const [lx, lz] of samples) {
    const wx = b.x + lx * cos + lz * sin;
    const wz = b.z - lx * sin + lz * cos;
    if (pointNearAnyBridge(wx, wz, pad)) return true;
  }
  return false;
}

function roadHitsAnyBridge(x0, z0, x1, z1, pad = 1.5) {
  const mx = (x0 + x1) * 0.5;
  const mz = (z0 + z1) * 0.5;
  if (
    pointNearAnyBridge(x0, z0, pad) ||
    pointNearAnyBridge(x1, z1, pad) ||
    pointNearAnyBridge(mx, mz, pad)
  ) {
    return true;
  }
  for (const br of bridges) {
    const pts = br.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      if (segIntersects(x0, z0, x1, z1, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1])) {
        return true;
      }
    }
  }
  return false;
}

// 1 & 2A. Filter contextBuildings (NE empty riverbend + global bridge collisions)
const removedBldgs = [];
const keptBldgs = [];
for (const b of bundle.contextBuildings ?? []) {
  if (isEastOfNeBoundary(b.x, b.z) || bldgHitsAnyBridge(b, 2.5)) {
    removedBldgs.push(b);
  } else {
    keptBldgs.push(b);
  }
}
bundle.contextBuildings = keptBldgs;

// Precompute real OSM building centers (never touched)
const osmCenters = (bundle.osmBuildings ?? []).map((ob) => {
  const n = ob.pts.length || 1;
  let sx = 0;
  let sz = 0;
  for (const [px, pz] of ob.pts) {
    sx += px;
    sz += pz;
  }
  return [sx / n, sz / n];
});

function isOrphanedByRemovedBldg(x, z) {
  const nearRemoved = removedBldgs.some((b) => Math.hypot(x - b.x, z - b.z) < 45);
  if (!nearRemoved) return false;
  const nearKept = keptBldgs.some((b) => Math.hypot(x - b.x, z - b.z) < 38);
  if (nearKept) return false;
  const nearOsm = osmCenters.some(([ox, oz]) => Math.hypot(x - ox, z - oz) < 45);
  return !nearOsm;
}

// 2B. Filter compoundRoads
bundle.compoundRoads = (bundle.compoundRoads ?? []).filter((cr) => {
  const [x0, z0, x1, z1] = cr;
  const mx = (x0 + x1) * 0.5;
  const mz = (z0 + z1) * 0.5;
  if (isEastOfNeBoundary(x0, z0) || isEastOfNeBoundary(x1, z1) || isEastOfNeBoundary(mx, mz)) {
    return false;
  }
  if (roadHitsAnyBridge(x0, z0, x1, z1, 1.5)) return false;
  if (isOrphanedByRemovedBldg(mx, mz)) return false;
  return true;
});

// 2C. Filter compoundPlazas
bundle.compoundPlazas = (bundle.compoundPlazas ?? []).filter((cp) => {
  const [cx, cz] = cp;
  if (isEastOfNeBoundary(cx, cz)) return false;
  if (isOrphanedByRemovedBldg(cx, cz)) return false;
  return true;
});

// 2D. Filter roadscape gateArches & parkedCars
if (bundle.roadscape) {
  bundle.roadscape.gateArches = (bundle.roadscape.gateArches ?? []).filter((g) => {
    const [gx, gz] = g;
    if (isEastOfNeBoundary(gx, gz)) return false;
    if (pointNearAnyBridge(gx, gz, 2.0)) return false;
    if (isOrphanedByRemovedBldg(gx, gz)) return false;
    return true;
  });

  bundle.roadscape.parkedCars = (bundle.roadscape.parkedCars ?? []).filter((c) => {
    const [px, pz] = c;
    if (isEastOfNeBoundary(px, pz)) return false;
    if (pointNearAnyBridge(px, pz, 2.0)) return false;
    if (isOrphanedByRemovedBldg(px, pz)) return false;
    return true;
  });
}

// 2E. Filter bridge-deck vegetation globally
bundle.vegetation = (bundle.vegetation ?? []).filter((v) => !pointNearAnyBridge(v[0], v[1], 2.5));

fs.writeFileSync(geoPath, JSON.stringify(bundle));

const after = {
  osmBuildings: bundle.osmBuildings?.length ?? 0,
  contextBuildings: bundle.contextBuildings?.length ?? 0,
  compoundRoads: bundle.compoundRoads?.length ?? 0,
  compoundPlazas: bundle.compoundPlazas?.length ?? 0,
  gateArches: bundle.roadscape?.gateArches?.length ?? 0,
  parkedCars: bundle.roadscape?.parkedCars?.length ?? 0,
  vegetation: bundle.vegetation?.length ?? 0,
};

console.log('=== Geo Anomalies Cleanup Summary ===');
for (const k of Object.keys(before)) {
  const diff = after[k] - before[k];
  console.log(`  ${k}: ${before[k]} -> ${after[k]} (${diff >= 0 ? '+' : ''}${diff})`);
}
