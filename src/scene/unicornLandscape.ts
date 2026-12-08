import * as THREE from 'three';
import type { BasemapMode, SolarState } from '../geo/types';
import type { ArchitecturalTextureLibrary } from './textures';
import { WATER_LEVEL_Y } from './water';

/**
 * Exact boundary of the Unicorn Island (成都科创生态岛) 1/2/3号馆 core campus plot
 * bounded by 湖畔路东段 (W), north riverfront road (N), eastern expressway (E) & south block line (S).
 */
export const UNICORN_CORE_LAWN_XZ: [number, number][] = [
  [1330, -153],
  [1432, -162],
  [1498, -177],
  [1568, -179],
  [1578, -40],
  [1587, 125],
  [1594, 278],
  [1353, 278],
  [1348, 195],
  [1338, 0],
  [1330, -153],
];

export interface UnicornWaterBasin {
  name: string;
  outer: [number, number][];
  holes?: [number, number][][];
}

export interface UnicornLandscapeSystem {
  group: THREE.Group;
  updateTheme: (solar: SolarState, basemap: BasemapMode) => void;
  dispose: () => void;
}

interface BermSpec {
  name: string;
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  rot: number;
  height: number;
  ribbonArcStart: number;
  ribbonArcEnd: number;
  ribbonRadiusScale: number;
}

interface BridgeSpec {
  start: [number, number];
  end: [number, number];
  width: number;
  archRise: number;
  curveBend: number;
}

interface MeshAcc {
  pos: number[];
  norm: number[];
  uv: number[];
}

function makeAcc(): MeshAcc {
  return { pos: [], norm: [], uv: [] };
}

function accToGeo(acc: MeshAcc): THREE.BufferGeometry | null {
  if (acc.pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  return g;
}

function pushQuad(
  acc: MeshAcc,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  n: [number, number, number],
  uLen: number,
  vLen: number,
): void {
  acc.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let k = 0; k < 6; k++) acc.norm.push(...n);
  acc.uv.push(0, 0, uLen, 0, uLen, vLen, 0, 0, uLen, vLen, 0, vLen);
}

function pushQuadAutoNorm(
  acc: MeshAcc,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  uLen: number,
  vLen: number,
): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len;
  ny /= len;
  nz /= len;
  pushQuad(acc, a, b, c, d, [nx, ny, nz], uLen, vLen);
}

function emitOrientedBox(
  acc: MeshAcc,
  cx: number,
  cz: number,
  rotY: number,
  ox: number,
  y0: number,
  oz: number,
  w: number,
  h: number,
  d: number,
): void {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const hw = w * 0.5;
  const hd = d * 0.5;
  const y1 = y0 + h;

  const tx = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * cos + lz * sin,
    ly,
    cz - lx * sin + lz * cos,
  ];
  const tn = (nx: number, ny: number, nz: number): [number, number, number] => [
    nx * cos + nz * sin,
    ny,
    -nx * sin + nz * cos,
  ];

  const p00 = tx(ox - hw, y0, oz + hd);
  const p10 = tx(ox + hw, y0, oz + hd);
  const p11 = tx(ox + hw, y0, oz - hd);
  const p01 = tx(ox - hw, y0, oz - hd);

  const t00 = tx(ox - hw, y1, oz + hd);
  const t10 = tx(ox + hw, y1, oz + hd);
  const t11 = tx(ox + hw, y1, oz - hd);
  const t01 = tx(ox - hw, y1, oz - hd);

  pushQuad(acc, p00, p10, t10, t00, tn(0, 0, 1), w, h);
  pushQuad(acc, p10, p11, t11, t10, tn(1, 0, 0), d, h);
  pushQuad(acc, p11, p01, t01, t11, tn(0, 0, -1), w, h);
  pushQuad(acc, p01, p00, t00, t01, tn(-1, 0, 0), d, h);
  pushQuad(acc, t00, t10, t11, t01, [0, 1, 0], w, d);
}

// =========================================================================
// 1. Spatial Boundary, Pavilions & Masterplan Geometry Definitions
// =========================================================================

function pointInPolygonXZ(x: number, z: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], zi = ring[i][1];
    const xj = ring[j][0], zj = ring[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Returns true if (x, z) lies inside the Unicorn Island 1/2/3号馆 core campus plot.
 */
export function isInsideUnicornCorePlot(x: number, z: number): boolean {
  if (x < 1330 || x > 1594 || z < -179 || z > 278) return false;
  return pointInPolygonXZ(x, z, UNICORN_CORE_LAWN_XZ);
}

// Pavilion centers & plaza exclusion ellipses in Three.js XZ
const P1_CENTER: [number, number] = [1476.2, -75.9];
const P2_CENTER: [number, number] = [1450.2, 74.1];
const P3_CENTER: [number, number] = [1416.2, 212.1];
const AMPHI_CENTER: [number, number] = [1474.0, -18.5];
const SE_ISLET_CENTER: [number, number] = [1516.0, 200.0];

function sampleCatmullRom2D(pts: [number, number][], samplesPerSeg = 8, closed = false): [number, number][] {
  if (pts.length < 2) return pts.slice();
  const out: [number, number][] = [];
  const n = pts.length;
  const count = closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const k0 = closed || i > 0 ? p0 : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]];
    const k3 = closed || i + 2 < n ? p3 : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]];
    for (let s = 0; s < samplesPerSeg; s++) {
      const t = s / samplesPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-k0[0] + p2[0]) * t +
          (2 * k0[0] - 5 * p1[0] + 4 * p2[0] - k3[0]) * t2 +
          (-k0[0] + 3 * p1[0] - 3 * p2[0] + k3[0]) * t3);
      const z =
        0.5 *
        (2 * p1[1] +
          (-k0[1] + p2[1]) * t +
          (2 * k0[1] - 5 * p1[1] + 4 * p2[1] - k3[1]) * t2 +
          (-k0[1] + 3 * p1[1] - 3 * p2[1] + k3[1]) * t3);
      out.push([x, z]);
    }
  }
  if (!closed) {
    out.push(pts[n - 1]);
  } else if (out.length > 0) {
    out.push([out[0][0], out[0][1]]);
  }
  return out;
}

function buildOrganicRibbonPolygon(
  spine: [number, number][],
  halfWidths: number[],
  samplesPerSeg = 7,
): [number, number][] {
  const n = spine.length;
  const leftCtrl: [number, number][] = [];
  const rightCtrl: [number, number][] = [];

  for (let i = 0; i < n; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(n - 1, i + 1)];
    const dx = next[0] - prev[0];
    const dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const hw = halfWidths[i];
    leftCtrl.push([spine[i][0] + nx * hw, spine[i][1] + nz * hw]);
    rightCtrl.push([spine[i][0] - nx * hw, spine[i][1] - nz * hw]);
  }

  const leftPts = sampleCatmullRom2D(leftCtrl, samplesPerSeg, false);
  const rightPts = sampleCatmullRom2D(rightCtrl, samplesPerSeg, false);

  // Tapered rounded endcaps
  const pStart = spine[0];
  const pStartNext = spine[1];
  const sLen = Math.hypot(pStartNext[0] - pStart[0], pStartNext[1] - pStart[1]) || 1;
  const sux = (pStartNext[0] - pStart[0]) / sLen;
  const suz = (pStartNext[1] - pStart[1]) / sLen;
  const startCap: [number, number] = [
    pStart[0] - sux * (halfWidths[0] * 0.65),
    pStart[1] - suz * (halfWidths[0] * 0.65),
  ];

  const pEnd = spine[n - 1];
  const pEndPrev = spine[n - 2];
  const eLen = Math.hypot(pEnd[0] - pEndPrev[0], pEnd[1] - pEndPrev[1]) || 1;
  const eux = (pEnd[0] - pEndPrev[0]) / eLen;
  const euz = (pEnd[1] - pEndPrev[1]) / eLen;
  const endCap: [number, number] = [
    pEnd[0] + eux * (halfWidths[n - 1] * 0.65),
    pEnd[1] + euz * (halfWidths[n - 1] * 0.65),
  ];

  const poly: [number, number][] = [startCap, ...leftPts, endCap, ...rightPts.reverse()];
  poly.push([poly[0][0], poly[0][1]]);
  return poly;
}

function buildOrganicEllipseRing(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  rot: number,
  lobes: number,
  amp: number,
  phase: number,
  segs = 44,
): [number, number][] {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ring: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const mod = 1 + amp * Math.cos(lobes * a + phase);
    const lx = rx * mod * Math.cos(a);
    const lz = rz * mod * Math.sin(a);
    ring.push([cx + lx * cos - lz * sin, cz + lx * sin + lz * cos]);
  }
  return ring;
}

// Forma petal helper mapped directly into Three.js XZ (Z = 74.1 - FormaY)
function buildFormaPetalThreeXZ(
  cx: number,
  cz: number,
  rx: number,
  ry: number,
  lobes: number,
  amp: number,
  phase: number,
  n = 40,
): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const idx = i % n;
    const a = (2 * Math.PI * idx) / n;
    const mod = Math.cos(lobes * a + phase);
    const fx = (rx + amp * mod) * Math.cos(a);
    const fy = (ry + amp * mod) * Math.sin(a);
    ring.push([cx + fx, cz - fy]);
  }
  return ring;
}

// Basin 1: NW Mirror Lagoon & Stream (clear of NW Berm X<=1378, P1 X>=1432, Amphitheater X>=1454, P2 Z>=4.6)
const NW_LAGOON_POLY = buildOrganicRibbonPolygon(
  [
    [1398, -114],
    [1397, -86],
    [1404, -56],
    [1419, -30],
    [1433, -12],
  ],
  [12.5, 16.5, 13.0, 9.5, 6.5],
  7,
);

// Basin 2: East Ecological Ribbon Canal + SE Mirror Lagoon with planted Islet hole
const SE_ISLET_RING = buildOrganicEllipseRing(
  SE_ISLET_CENTER[0],
  SE_ISLET_CENTER[1],
  12.5,
  8.8,
  0.22,
  3,
  0.08,
  0.4,
  36,
);

const EAST_SE_LAGOON_POLY = buildOrganicRibbonPolygon(
  [
    [1529, -18],
    [1543, 18],
    [1550, 74],
    [1544, 132],
    [1525, 174],
    [1515, 200],
    [1502, 232],
  ],
  [7.0, 9.5, 10.5, 11.5, 28.0, 41.0, 22.0],
  7,
);

/** Reflecting mirror water basins on Unicorn Island (rendered via water.ts planar-reflection shader). */
export const UNICORN_WATER_BASINS: UnicornWaterBasin[] = [
  { name: 'unicorn_nw_lagoon', outer: NW_LAGOON_POLY },
  { name: 'unicorn_east_se_lagoon', outer: EAST_SE_LAGOON_POLY, holes: [SE_ISLET_RING] },
];

/** Elevated courtyard mirror pool inside Pavilion 2's central lotus oculus (y = 1.42m). */
export const UNICORN_OCULUS_POOL: UnicornWaterBasin = {
  name: 'unicorn_p2_oculus_pool',
  outer: buildFormaPetalThreeXZ(P2_CENTER[0], P2_CENTER[1], 16.7, 13.7, 5, 1.2, 0.0, 36),
  holes: [buildFormaPetalThreeXZ(P2_CENTER[0], P2_CENTER[1], 5.9, 4.9, 5, 0.52, 0.35, 32)],
};

// 6 Sculpted Zaha Hadid Organic Green Berms (smooth cosine-bell topography flush with y=0 at edges)
const BERM_SPECS: BermSpec[] = [
  {
    name: 'nw_lakeside_berm',
    cx: 1363.5,
    cz: -92.0,
    rx: 13.5,
    rz: 34.0,
    rot: 0.07,
    height: 3.15,
    ribbonArcStart: -Math.PI * 0.42,
    ribbonArcEnd: Math.PI * 0.42,
    ribbonRadiusScale: 0.78,
  },
  {
    name: 'north_crown_berm',
    cx: 1442.0,
    cz: -134.0,
    rx: 32.0,
    rz: 12.5,
    rot: -0.10,
    height: 2.55,
    ribbonArcStart: Math.PI * 0.08,
    ribbonArcEnd: Math.PI * 0.92,
    ribbonRadiusScale: 0.80,
  },
  {
    name: 'east_valley_berm',
    cx: 1546.0,
    cz: -74.0,
    rx: 15.0,
    rz: 34.0,
    rot: -0.06,
    height: 3.35,
    ribbonArcStart: Math.PI * 0.58,
    ribbonArcEnd: Math.PI * 1.42,
    ribbonRadiusScale: 0.78,
  },
  {
    name: 'sw_waterfront_berm',
    cx: 1363.0,
    cz: 152.0,
    rx: 13.5,
    rz: 26.0,
    rot: -0.12,
    height: 2.45,
    ribbonArcStart: -Math.PI * 0.42,
    ribbonArcEnd: Math.PI * 0.42,
    ribbonRadiusScale: 0.78,
  },
  {
    name: 'se_botanical_berm',
    cx: 1559.0,
    cz: 245.0,
    rx: 22.0,
    rz: 18.0,
    rot: 0.32,
    height: 3.25,
    ribbonArcStart: Math.PI * 0.72,
    ribbonArcEnd: Math.PI * 1.62,
    ribbonRadiusScale: 0.78,
  },
  {
    name: 'se_islet_berm',
    cx: SE_ISLET_CENTER[0],
    cz: SE_ISLET_CENTER[1],
    rx: 10.2,
    rz: 7.2,
    rot: 0.22,
    height: 1.48,
    ribbonArcStart: Math.PI * 0.55,
    ribbonArcEnd: Math.PI * 1.45,
    ribbonRadiusScale: 0.84,
  },
];

// S-Curved Flowing Ribbon Promenades connecting West Entrance, 1/2/3号馆, Amphitheater & Mirror Lagoons
const PROMENADE_SPLINES: { pts: [number, number][]; width: number }[] = [
  // Main West-Central Spine: West Gateway -> South Shore of NW Lagoon -> Amphitheater -> P2 North Steps
  {
    pts: [
      [1352, -2],
      [1382, -4],
      [1414, -2],
      [1444, -2],
      [1462, -6],
      [1474, -2],
    ],
    width: 5.2,
  },
  // Amphitheater -> Pavilion 1 South Plaza -> East Garden Loop -> Pavilion 2 East Plaza -> SE Lagoon -> Pavilion 3
  {
    pts: [
      [1476, -34],
      [1498, -24],
      [1520, -4],
      [1528, 30],
      [1530, 82],
      [1514, 134],
      [1482, 166],
      [1456, 184],
    ],
    width: 4.8,
  },
  // West Waterfront Ribbon Loop: West Gateway -> SW Berm Meadow -> Pavilion 2 SW -> Pavilion 3 West Plaza
  {
    pts: [
      [1352, -2],
      [1372, 22],
      [1374, 72],
      [1382, 122],
      [1406, 152],
      [1428, 174],
    ],
    width: 4.6,
  },
  // Northern Perimeter Loop: NW Berm -> North Crown Berm -> Pavilion 1 North -> East Valley Berm
  {
    pts: [
      [1382, -134],
      [1414, -118],
      [1458, -116],
      [1508, -114],
      [1530, -76],
      [1524, -28],
    ],
    width: 4.0,
  },
  // Southern Promenade Ribbon: Pavilion 2 South Steps -> Pavilion 3 North/East -> SE Lagoon Promenade -> South Rim
  {
    pts: [
      [1438, 148],
      [1448, 166],
      [1466, 198],
      [1476, 238],
      [1516, 254],
      [1556, 224],
    ],
    width: 4.4,
  },
];

// 3 Sleek Zaha Hadid Pearl-White Arched Pedestrian Footbridges spanning the mirror lagoons
const BRIDGE_SPECS: BridgeSpec[] = [
  // Bridge 1: NW Lagoon neck (West Promenade <-> Amphitheater / P1 South)
  { start: [1387, -58], end: [1428, -42], width: 4.2, archRise: 1.55, curveBend: 2.2 },
  // Bridge 2: East Ecological Canal (P2 East Plaza <-> East Greenway Walk)
  { start: [1528, 18], end: [1564, 24], width: 4.0, archRise: 1.48, curveBend: -1.8 },
  // Bridge 3: SE Mirror Lagoon Shore <-> Planted SE Lotus Islet
  { start: [1468, 198], end: [1506, 200], width: 4.4, archRise: 1.62, curveBend: 2.0 },
];

const SAMPLED_PROMENADES = PROMENADE_SPLINES.map((p) => ({
  pts: sampleCatmullRom2D(p.pts, 10, false),
  halfW: p.width * 0.5,
}));

function distToPolylineSq(x: number, z: number, pts: [number, number][]): number {
  let minD2 = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], az = pts[i][1];
    const bx = pts[i + 1][0], bz = pts[i + 1][1];
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len2)) : 0;
    const px = ax + t * dx, pz = az + t * dz;
    const d2 = (x - px) * (x - px) + (z - pz) * (z - pz);
    if (d2 < minD2) minD2 = d2;
  }
  return minD2;
}

/**
 * Analytical sculpted ground height Y (meters above ground datum) at world XZ on Unicorn Island.
 * Used both to construct smooth 3D berm meshes and to ground trees/shrubs/grasses cleanly onto slopes.
 */
export function getUnicornGroundY(x: number, z: number): number {
  let h = 0;
  for (let i = 0; i < BERM_SPECS.length; i++) {
    const b = BERM_SPECS[i];
    const dx = x - b.cx;
    const dz = z - b.cz;
    const cos = Math.cos(-b.rot);
    const sin = Math.sin(-b.rot);
    const lx = (dx * cos - dz * sin) / b.rx;
    const lz = (dx * sin + dz * cos) / b.rz;
    const r = Math.hypot(lx, lz);
    if (r < 1.0) {
      const bell = Math.pow(0.5 + 0.5 * Math.cos(Math.PI * r), 1.55);
      h = Math.max(h, b.height * bell);
    }
  }
  return h;
}

function insideEllipse(x: number, z: number, cx: number, cz: number, rx: number, rz: number): boolean {
  const dx = (x - cx) / rx;
  const dz = (z - cz) / rz;
  return dx * dx + dz * dz < 1.0;
}

/**
 * Returns true if (x, z) falls inside any Unicorn Island pavilion plaza, water basin (excluding
 * the planted SE Lagoon Islet), sunken amphitheater, promenade ribbon, or pedestrian bridge.
 */
export function isUnicornPlantingExcluded(x: number, z: number): boolean {
  if (insideEllipse(x, z, P1_CENTER[0], P1_CENTER[1], 45.5, 41.5)) return true;
  if (insideEllipse(x, z, P2_CENTER[0], P2_CENTER[1], 83.5, 72.5)) return true;
  if (insideEllipse(x, z, P3_CENTER[0], P3_CENTER[1], 51.5, 40.5)) return true;
  if (insideEllipse(x, z, AMPHI_CENTER[0], AMPHI_CENTER[1], 22.0, 17.5)) return true;

  // Water basins (keep SE Islet interior open for specimen planting)
  const onSeIslet = insideEllipse(x, z, SE_ISLET_CENTER[0], SE_ISLET_CENTER[1], 10.5, 7.5);
  if (!onSeIslet) {
    if (pointInPolygonXZ(x, z, NW_LAGOON_POLY)) return true;
    if (pointInPolygonXZ(x, z, EAST_SE_LAGOON_POLY)) return true;
  }

  for (let i = 0; i < SAMPLED_PROMENADES.length; i++) {
    const pr = SAMPLED_PROMENADES[i];
    const clearR = pr.halfW + 1.85;
    if (distToPolylineSq(x, z, pr.pts) < clearR * clearR) return true;
  }

  for (let i = 0; i < BRIDGE_SPECS.length; i++) {
    const br = BRIDGE_SPECS[i];
    const clearR = br.width * 0.5 + 2.2;
    if (distToPolylineSq(x, z, [br.start, br.end]) < clearR * clearR) return true;
  }

  return false;
}

function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/**
 * Generates curated botanical groves [x, z, scale, kind] inside Unicorn Island's open corners,
 * sculpted berms, amphitheater flanks, and SE Lagoon Islet (0=broadleaf, 1=conifer, 2=ginkgo, 3=shrub, 5=blossom).
 */
export function generateUnicornCuratedPlants(): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];

  // Grid scatter across the core plot for lush outer framing groves & berm foliage
  const step = 11.5;
  for (let gx = 1344; gx <= 1580; gx += step) {
    for (let gz = -156; gz <= 262; gz += step) {
      const ix = Math.round(gx);
      const iz = Math.round(gz);
      const jx = (hash2(ix, iz) - 0.5) * 7.8;
      const jz = (hash2(ix + 71, iz - 39) - 0.5) * 7.8;
      const x = gx + jx;
      const z = gz + jz;

      if (!isInsideUnicornCorePlot(x, z)) continue;
      if (isUnicornPlantingExcluded(x, z)) continue;

      const rKind = hash2(ix * 3, iz * 5);
      const rScale = hash2(ix * 7 + 13, iz * 11 - 19);
      const bermY = getUnicornGroundY(x, z);
      const isBerm = bermY > 0.35;

      // Favor dense layered trees on outer berms & NW/SE corners; lighter sculptural clusters centrally
      const isCornerOrEdge = x < 1384 || x > 1546 || z < -118 || z > 224 || isBerm;
      if (!isCornerOrEdge && rKind > 0.58) continue;

      let kind = 0;
      if (rKind < 0.44) kind = 0; // Camphor / Broadleaf base
      else if (rKind < 0.62) kind = 3; // Understory shrub mound
      else if (rKind < 0.78) kind = 1; // Dawn Redwood / Cypress
      else if (rKind < 0.92) kind = 2; // Golden Ginkgo focal tree
      else kind = 5; // Delicate soft-blush blossom accent

      const scale = kind === 3 ? 0.95 + rScale * 0.42 : 0.88 + rScale * 0.44;
      out.push([x, z, scale, kind]);
    }
  }

  // Hand-curated focal specimen trees around Sunken Amphitheater flanks & SE Lagoon Islet
  const specimens: [number, number, number, number][] = [
    [1447, -28, 1.05, 2],
    [1449, -6, 0.96, 5],
    [1498, -26, 1.08, 2],
    [1499, -5, 1.02, 0],
    [1514, 198, 1.15, 2],
    [1520, 203, 1.05, 5],
    [1519, 195, 0.95, 0],
    [1512, 204, 0.95, 3],
    [1523, 200, 0.92, 3],
  ];
  for (const sp of specimens) {
    if (!isUnicornPlantingExcluded(sp[0], sp[1])) {
      out.push(sp);
    }
  }

  return out;
}

// =========================================================================
// 2. 3D Mesh Builders (Berms, Bridges, Amphitheater, Promenades & Botanicals)
// =========================================================================

function buildBermMeshGeo(b: BermSpec, segU = 36, segV = 22): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const cos = Math.cos(b.rot);
  const sin = Math.sin(b.rot);

  // Center apex vertex (ring 0)
  const apexY = 0.048 + b.height;
  pos.push(b.cx, apexY, b.cz);
  uv.push(b.cx, b.cz);

  for (let v = 1; v <= segV; v++) {
    const r = v / segV;
    const bell = Math.pow(0.5 + 0.5 * Math.cos(Math.PI * r), 1.55);
    const y = 0.048 + b.height * bell;
    for (let u = 0; u < segU; u++) {
      const a = (u / segU) * Math.PI * 2;
      const lx = b.rx * r * Math.cos(a);
      const lz = b.rz * r * Math.sin(a);
      const wx = b.cx + lx * cos - lz * sin;
      const wz = b.cz + lx * sin + lz * cos;
      pos.push(wx, y, wz);
      uv.push(wx, wz);
    }
  }

  // Center fan (CCW viewed from +Y -> normal +Y)
  for (let u = 0; u < segU; u++) {
    const uNext = (u + 1) % segU;
    idx.push(0, 1 + uNext, 1 + u);
  }
  // Concentric quads
  for (let v = 1; v < segV; v++) {
    const ring0 = 1 + (v - 1) * segU;
    const ring1 = 1 + v * segU;
    for (let u = 0; u < segU; u++) {
      const uNext = (u + 1) % segU;
      const a = ring0 + u;
      const bIdx = ring0 + uNext;
      const c = ring1 + uNext;
      const d = ring1 + u;
      idx.push(a, bIdx, c, a, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function emitSweptRibbonWall(
  wallAcc: MeshAcc,
  ledAcc: MeshAcc,
  pts: [number, number][],
  baseY: number[],
  topY: number[],
  halfW: number,
): void {
  if (pts.length < 2) return;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) continue;
    const nx = (-dz / len) * halfW;
    const nz = (dx / len) * halfW;

    const ya0 = baseY[i], ya1 = topY[i];
    const yb0 = baseY[i + 1], yb1 = topY[i + 1];

    // Outer face, inner face, top coping
    const oA0: [number, number, number] = [ax + nx, ya0, az + nz];
    const oB0: [number, number, number] = [bx + nx, yb0, bz + nz];
    const oB1: [number, number, number] = [bx + nx, yb1, bz + nz];
    const oA1: [number, number, number] = [ax + nx, ya1, az + nz];

    const iA0: [number, number, number] = [ax - nx, ya0, az - nz];
    const iB0: [number, number, number] = [bx - nx, yb0, bz - nz];
    const iB1: [number, number, number] = [bx - nx, yb1, bz - nz];
    const iA1: [number, number, number] = [ax - nx, ya1, az - nz];

    pushQuadAutoNorm(wallAcc, oA0, oB0, oB1, oA1, len, Math.max(0.2, ya1 - ya0));
    pushQuadAutoNorm(wallAcc, iB0, iA0, iA1, iB1, len, Math.max(0.2, ya1 - ya0));
    pushQuadAutoNorm(wallAcc, oA1, oB1, iB1, iA1, len, halfW * 2);

    // Subtle recessed warm-ivory LED lip tucked along outer wall toe/undercut
    const lnx = (-dz / len) * (halfW + 0.04);
    const lnz = (dx / len) * (halfW + 0.04);
    const lyA0 = ya0 + 0.08;
    const lyB0 = yb0 + 0.08;
    pushQuadAutoNorm(
      ledAcc,
      [ax + lnx, lyA0, az + lnz],
      [bx + lnx, lyB0, bz + lnz],
      [bx + lnx, lyB0 + 0.08, bz + lnz],
      [ax + lnx, lyA0 + 0.08, az + lnz],
      len,
      0.08,
    );
  }
}

function emitBermContourRibbons(pearlAcc: MeshAcc, ledAcc: MeshAcc): void {
  for (const b of BERM_SPECS) {
    const segs = 28;
    const pts: [number, number][] = [];
    const baseY: number[] = [];
    const topY: number[] = [];
    const cos = Math.cos(b.rot);
    const sin = Math.sin(b.rot);

    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const a = b.ribbonArcStart + t * (b.ribbonArcEnd - b.ribbonArcStart);
      const r = b.ribbonRadiusScale;
      const lx = b.rx * r * Math.cos(a);
      const lz = b.rz * r * Math.sin(a);
      const wx = b.cx + lx * cos - lz * sin;
      const wz = b.cz + lx * sin + lz * cos;
      const groundH = getUnicornGroundY(wx, wz);
      const bellCap = Math.sin(t * Math.PI);
      pts.push([wx, wz]);
      baseY.push(0.05);
      topY.push(Math.max(0.32, groundH + 0.24 * bellCap + 0.14));
    }

    emitSweptRibbonWall(pearlAcc, ledAcc, pts, baseY, topY, 0.24);
  }
}

function emitCurvedPromenadesAndDecks(
  stoneAcc: MeshAcc,
  pearlAcc: MeshAcc,
  teakAcc: MeshAcc,
  darkSteelAcc: MeshAcc,
  bollardPoleAcc: MeshAcc,
  bollardGlowAcc: MeshAcc,
): void {
  const deckY = 0.11;
  const curbY = 0.21;

  for (const pr of SAMPLED_PROMENADES) {
    const pts = pr.pts;
    const hw = pr.halfW;
    let accumDist = 0;
    let nextLampDist = 7.0;

    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax, dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) continue;
      const ux = dx / len, uz = dz / len;
      const nx = -uz, nz = ux;

      // Slight overlap along segments prevents hairline gaps on bends
      const sx = ax - ux * 0.25, sz = az - uz * 0.25;
      const ex = bx + ux * 0.25, ez = bz + uz * 0.25;

      pushQuad(
        stoneAcc,
        [sx + nx * hw, deckY, sz + nz * hw],
        [ex + nx * hw, deckY, ez + nz * hw],
        [ex - nx * hw, deckY, ez - nz * hw],
        [sx - nx * hw, deckY, sz - nz * hw],
        [0, 1, 0],
        len,
        hw * 2,
      );

      // Crisp pearl-white architectural edge curbs
      for (const side of [-1, 1]) {
        const cx0 = sx + nx * (hw + 0.14) * side;
        const cz0 = sz + nz * (hw + 0.14) * side;
        const cx1 = ex + nx * (hw + 0.14) * side;
        const cz1 = ez + nz * (hw + 0.14) * side;
        const ch = 0.13;
        pushQuad(
          pearlAcc,
          [cx0 + nx * ch, curbY, cz0 + nz * ch],
          [cx1 + nx * ch, curbY, cz1 + nz * ch],
          [cx1 - nx * ch, curbY, cz1 - nz * ch],
          [cx0 - nx * ch, curbY, cz0 - nz * ch],
          [0, 1, 0],
          len,
          ch * 2,
        );
      }

      // Rhythmic architectural garden bollards along the promenade edges
      accumDist += len;
      if (accumDist >= nextLampDist) {
        const lx = bx + nx * (hw + 0.55);
        const lz = bz + nz * (hw + 0.55);
        if (!isInsideWater(lx, lz) && getUnicornGroundY(lx, lz) < 0.35) {
          emitOrientedBox(bollardPoleAcc, lx, lz, Math.atan2(dx, dz), 0, 0.08, 0, 0.18, 0.84, 0.18);
          emitOrientedBox(bollardGlowAcc, lx, lz, Math.atan2(dx, dz), 0, 0.78, 0, 0.20, 0.14, 0.20);
        }
        nextLampDist += 17.5;
      }
    }
  }

  // 2 Cantilevered Teak Waterside Viewing Decks (NW Lagoon & SE Mirror Lagoon)
  const decks: [number, number, number, number, number][] = [
    [1381.0, -76.0, 0.24, 9.5, 5.2], // NW Lagoon Overlook Deck
    [1474.0, 218.0, -0.32, 10.5, 5.6], // SE Mirror Lagoon Overlook Deck
  ];
  for (const [x, z, rotY, w, d] of decks) {
    emitOrientedBox(teakAcc, x, z, rotY, 0, WATER_LEVEL_Y + 0.28, 0, w, 0.22, d);
    emitOrientedBox(darkSteelAcc, x, z, rotY, 0, WATER_LEVEL_Y + 0.14, 0, w - 0.5, 0.14, d - 0.5);
    emitOrientedBox(teakAcc, x, z, rotY, -w * 0.25, WATER_LEVEL_Y + 0.50, -d * 0.22, 2.8, 0.44, 0.65);
    emitOrientedBox(teakAcc, x, z, rotY, w * 0.25, WATER_LEVEL_Y + 0.50, -d * 0.22, 2.8, 0.44, 0.65);
  }
}

function isInsideWater(x: number, z: number): boolean {
  return pointInPolygonXZ(x, z, NW_LAGOON_POLY) || pointInPolygonXZ(x, z, EAST_SE_LAGOON_POLY);
}

function emitSunkenAmphitheater(
  stoneAcc: MeshAcc,
  pearlAcc: MeshAcc,
  teakAcc: MeshAcc,
  ledAcc: MeshAcc,
  bollardPoleAcc: MeshAcc,
  bollardGlowAcc: MeshAcc,
): void {
  const [cx, cz] = AMPHI_CENTER;
  const segs = 40;
  // Raised outer collar (y=1.35m) stepping inward down 4 concentric elliptical tiers to stage plaza (y=0.14m)
  const rings = [
    { rx: 19.6, rz: 15.0, yTop: 1.35, yBot: 0.04 },
    { rx: 16.8, rz: 12.6, yTop: 1.05, yBot: 0.72 },
    { rx: 14.0, rz: 10.4, yTop: 0.75, yBot: 0.42 },
    { rx: 11.2, rz: 8.2, yTop: 0.45, yBot: 0.14 },
  ];

  const ptAt = (rx: number, rz: number, a: number): [number, number] => [
    cx + rx * Math.cos(a),
    cz + rz * Math.sin(a),
  ];

  // Outer sloped ring & stepped seating tiers
  for (let r = 0; r < rings.length; r++) {
    const cur = rings[r];
    const next = rings[r + 1];
    const targetAcc = r === 0 ? pearlAcc : stoneAcc;
    const innerRx = next ? next.rx : 8.4;
    const innerRz = next ? next.rz : 6.2;

    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const [ox0, oz0] = ptAt(cur.rx, cur.rz, a0);
      const [ox1, oz1] = ptAt(cur.rx, cur.rz, a1);
      const [ix0, iz0] = ptAt(innerRx, innerRz, a0);
      const [ix1, iz1] = ptAt(innerRx, innerRz, a1);
      const segLen = Math.hypot(ox1 - ox0, oz1 - oz0);

      // Horizontal tier tread
      pushQuad(
        targetAcc,
        [ox0, cur.yTop, oz0],
        [ox1, cur.yTop, oz1],
        [ix1, cur.yTop, iz1],
        [ix0, cur.yTop, iz0],
        [0, 1, 0],
        segLen,
        cur.rx - innerRx,
      );

      // Outer skirt (collar) & inner riser face
      if (r === 0) {
        const [bx0, bz0] = ptAt(cur.rx + 2.4, cur.rz + 2.2, a0);
        const [bx1, bz1] = ptAt(cur.rx + 2.4, cur.rz + 2.2, a1);
        pushQuadAutoNorm(
          stoneAcc,
          [bx0, 0.06, bz0],
          [bx1, 0.06, bz1],
          [ox1, cur.yTop, oz1],
          [ox0, cur.yTop, oz0],
          segLen,
          2.6,
        );
      }

      const dropY = next ? next.yTop : 0.14;
      pushQuadAutoNorm(
        stoneAcc,
        [ix0, dropY, iz0],
        [ix1, dropY, iz1],
        [ix1, cur.yTop, iz1],
        [ix0, cur.yTop, iz0],
        segLen,
        cur.yTop - dropY,
      );

      // Recessed warm LED riser strip under alternate step overhangs (omit inside N/S stair gaps)
      const aMid = (a0 + a1) * 0.5;
      const inGap = Math.abs(Math.cos(aMid)) < 0.28;
      if (!inGap && (r === 1 || r === 3)) {
        const [lx0, lz0] = ptAt(innerRx + 0.05, innerRz + 0.05, a0);
        const [lx1, lz1] = ptAt(innerRx + 0.05, innerRz + 0.05, a1);
        pushQuadAutoNorm(
          ledAcc,
          [lx0, cur.yTop - 0.10, lz0],
          [lx1, cur.yTop - 0.10, lz1],
          [lx1, cur.yTop - 0.02, lz1],
          [lx0, cur.yTop - 0.02, lz0],
          segLen,
          0.08,
        );
      }

      // Warm cedar bench slats along tiers 1 & 2 (skipping north/south entry stair axes)
      if (!inGap && (r === 1 || r === 2)) {
        const bRx = (cur.rx + innerRx) * 0.5;
        const bRz = (cur.rz + innerRz) * 0.5;
        const [mx, mz] = ptAt(bRx, bRz, aMid);
        const tang = Math.atan2(-bRx * Math.sin(aMid), bRz * Math.cos(aMid));
        emitOrientedBox(teakAcc, mx, mz, tang, 0, cur.yTop, 0, 0.72, 0.09, segLen * 0.82);
      }
    }
  }

  // Central sunken stone forum stage disc (y=0.14m) + perimeter ring accent
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const [x0, z0] = ptAt(8.5, 6.3, a0);
    const [x1, z1] = ptAt(8.5, 6.3, a1);
    stoneAcc.pos.push(cx, 0.14, cz, x1, 0.14, z1, x0, 0.14, z0);
    stoneAcc.norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    stoneAcc.uv.push(0, 0, x1 - cx, z1 - cz, x0 - cx, z0 - cz);
  }

  // 8 perimeter bollards ringing the amphitheater rim
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.35;
    const [bx, bz] = ptAt(19.2, 14.6, a);
    emitOrientedBox(bollardPoleAcc, bx, bz, a, 0, 1.35, 0, 0.18, 0.78, 0.18);
    emitOrientedBox(bollardGlowAcc, bx, bz, a, 0, 2.0, 0, 0.20, 0.13, 0.20);
  }
}

function emitArchedBridges(
  pearlAcc: MeshAcc,
  deckAcc: MeshAcc,
  glassAcc: MeshAcc,
  ledAcc: MeshAcc,
): void {
  const segs = 22;

  for (const br of BRIDGE_SPECS) {
    const [ax, az] = br.start;
    const [bx, bz] = br.end;
    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;
    const dx = bx - ax, dz = bz - az;
    const span = Math.hypot(dx, dz) || 1;
    const nx = -dz / span, nz = dx / span;

    // Slight S-curve / quadratic lateral bow for organic Zaha sweep
    const ctrlX = mx + nx * br.curveBend;
    const ctrlZ = mz + nz * br.curveBend;

    const spine: [number, number, number][] = [];
    const normals: [number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const omt = 1 - t;
      const px = omt * omt * ax + 2 * omt * t * ctrlX + t * t * bx;
      const pz = omt * omt * az + 2 * omt * t * ctrlZ + t * t * bz;
      const archY = 0.22 + br.archRise * Math.sin(Math.PI * t);
      spine.push([px, archY, pz]);

      const tx = 2 * omt * (ctrlX - ax) + 2 * t * (bx - ctrlX);
      const tz = 2 * omt * (ctrlZ - az) + 2 * t * (bz - ctrlZ);
      const tLen = Math.hypot(tx, tz) || 1;
      normals.push([-tz / tLen, tx / tLen]);
    }

    const hw = br.width * 0.5;
    for (let i = 0; i < segs; i++) {
      const p0 = spine[i], p1 = spine[i + 1];
      const n0 = normals[i], n1 = normals[i + 1];
      const segLen = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
      const tMid = (i + 0.5) / segs;
      // Tapered structural arch belly depth (thicker at abutments/crown, sleek silhouette)
      const beamD = 0.42 + 0.22 * (1 - Math.sin(Math.PI * tMid));

      // Top walking deck
      pushQuadAutoNorm(
        deckAcc,
        [p0[0] + n0[0] * (hw - 0.25), p0[1], p0[2] + n0[1] * (hw - 0.25)],
        [p1[0] + n1[0] * (hw - 0.25), p1[1], p1[2] + n1[1] * (hw - 0.25)],
        [p1[0] - n1[0] * (hw - 0.25), p1[1], p1[2] - n1[1] * (hw - 0.25)],
        [p0[0] - n0[0] * (hw - 0.25), p0[1], p0[2] - n0[1] * (hw - 0.25)],
        segLen,
        br.width,
      );

      // Sculpted pearl-white structural soffit & edge fascia beams
      for (const side of [-1, 1]) {
        const edgeOut = hw + 0.16;
        const edgeIn = hw - 0.28;
        const o0: [number, number, number] = [p0[0] + n0[0] * edgeOut * side, p0[1] + 0.10, p0[2] + n0[1] * edgeOut * side];
        const o1: [number, number, number] = [p1[0] + n1[0] * edgeOut * side, p1[1] + 0.10, p1[2] + n1[1] * edgeOut * side];
        const b0: [number, number, number] = [p0[0] + n0[0] * edgeOut * side, p0[1] - beamD, p0[2] + n0[1] * edgeOut * side];
        const b1: [number, number, number] = [p1[0] + n1[0] * edgeOut * side, p1[1] - beamD, p1[2] + n1[1] * edgeOut * side];
        const in0: [number, number, number] = [p0[0] + n0[0] * edgeIn * side, p0[1] + 0.10, p0[2] + n0[1] * edgeIn * side];
        const in1: [number, number, number] = [p1[0] + n1[0] * edgeIn * side, p1[1] + 0.10, p1[2] + n1[1] * edgeIn * side];

        if (side > 0) {
          pushQuadAutoNorm(pearlAcc, b0, b1, o1, o0, segLen, beamD);
          pushQuadAutoNorm(pearlAcc, o0, o1, in1, in0, segLen, 0.44);
        } else {
          pushQuadAutoNorm(pearlAcc, b1, b0, o0, o1, segLen, beamD);
          pushQuadAutoNorm(pearlAcc, o1, o0, in0, in1, segLen, 0.44);
        }

        // Translucent architectural glass balustrade
        const gOut = hw - 0.04;
        const gb0: [number, number, number] = [p0[0] + n0[0] * gOut * side, p0[1] + 0.10, p0[2] + n0[1] * gOut * side];
        const gb1: [number, number, number] = [p1[0] + n1[0] * gOut * side, p1[1] + 0.10, p1[2] + n1[1] * gOut * side];
        const gt0: [number, number, number] = [p0[0] + n0[0] * gOut * side, p0[1] + 1.08, p0[2] + n0[1] * gOut * side];
        const gt1: [number, number, number] = [p1[0] + n1[0] * gOut * side, p1[1] + 1.08, p1[2] + n1[1] * gOut * side];
        pushQuadAutoNorm(glassAcc, gb0, gb1, gt1, gt0, segLen, 0.98);

        // Continuous warm-ivory linear LED strip beneath each bridge arch edge
        const lOut = hw + 0.19;
        const lb0: [number, number, number] = [p0[0] + n0[0] * lOut * side, p0[1] - beamD + 0.06, p0[2] + n0[1] * lOut * side];
        const lb1: [number, number, number] = [p1[0] + n1[0] * lOut * side, p1[1] - beamD + 0.06, p1[2] + n1[1] * lOut * side];
        const lt0: [number, number, number] = [p0[0] + n0[0] * lOut * side, p0[1] - beamD + 0.15, p0[2] + n0[1] * lOut * side];
        const lt1: [number, number, number] = [p1[0] + n1[0] * lOut * side, p1[1] - beamD + 0.15, p1[2] + n1[1] * lOut * side];
        if (side > 0) pushQuadAutoNorm(ledAcc, lb0, lb1, lt1, lt0, segLen, 0.09);
        else pushQuadAutoNorm(ledAcc, lb1, lb0, lt0, lt1, segLen, 0.09);
      }
    }
  }
}

function buildBasinFloorGeo(outerXZ: [number, number][], holesXZ: [number, number][][], yLevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  outerXZ.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  for (const h of holesXZ) {
    if (h.length < 4) continue;
    const p = new THREE.Path();
    h.forEach(([x, z], i) => {
      if (i === 0) p.moveTo(x, -z);
      else p.lineTo(x, -z);
    });
    shape.holes.push(p);
  }
  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yLevel, 0);
  geo.computeVertexNormals();
  return geo;
}

function emitBasinCopingRims(pearlAcc: MeshAcc, ledAcc: MeshAcc): void {
  const emitRingRim = (ring: [number, number][], hTop: number) => {
    const base = ring.map(() => 0.05);
    const top = ring.map(() => hTop);
    emitSweptRibbonWall(pearlAcc, ledAcc, ring, base, top, 0.28);
  };
  emitRingRim(NW_LAGOON_POLY, 0.34);
  emitRingRim(EAST_SE_LAGOON_POLY, 0.34);
  emitRingRim(SE_ISLET_RING, 0.36);

  // Subtle stepped stone weir/cascade feature at East Canal upper neck
  emitOrientedBox(pearlAcc, 1530.5, -10.5, -0.35, 0, 0.12, 0, 14.0, 0.24, 1.2);
}

// =========================================================================
// 3. Marginal Botanical Geo Builders (Reeds, Lotus Pads, Boulders, Grass Drifts)
// =========================================================================

function mergeWithAO(geos: THREE.BufferGeometry[], minY: number, maxY: number): THREE.BufferGeometry {
  const nonIdx = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let total = 0;
  for (const g of nonIdx) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  const invSpan = 1 / Math.max(0.01, maxY - minY);
  for (const g of nonIdx) {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      pos[off * 3] = p.getX(i);
      pos[off * 3 + 1] = y;
      pos[off * 3 + 2] = p.getZ(i);
      norm[off * 3] = n.getX(i);
      norm[off * 3 + 1] = n.getY(i);
      norm[off * 3 + 2] = n.getZ(i);
      const t = Math.max(0, Math.min(1, (y - minY) * invSpan));
      const shade = 0.62 + 0.50 * t;
      col[off * 3] = shade * 0.96;
      col[off * 3 + 1] = shade;
      col[off * 3 + 2] = shade * 0.98;
      off++;
    }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function createReedGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const specs: [number, number, number, number, number][] = [
    [0, 0, 2.0, 0.10, 0.08],
    [0.52, 0.28, 1.75, 0.20, -0.14],
    [-0.48, 0.34, 1.68, -0.18, 0.16],
    [0.34, -0.50, 1.82, 0.14, 0.22],
    [-0.56, -0.36, 1.55, -0.22, -0.16],
  ];
  for (const [ox, oz, h, tx, tz] of specs) {
    const c = new THREE.ConeGeometry(0.14, h, 4);
    c.translate(0, h * 0.5, 0);
    c.rotateX(tx);
    c.rotateZ(tz);
    c.translate(ox, 0, oz);
    parts.push(c);
  }
  return mergeWithAO(parts, 0, 2.0);
}

function createOrnamentalGrassGeo(): THREE.BufferGeometry {
  const m1 = new THREE.IcosahedronGeometry(0.95, 0);
  m1.scale(1.35, 0.52, 1.28);
  m1.translate(0, 0.42, 0);
  const m2 = new THREE.IcosahedronGeometry(0.74, 0);
  m2.rotateY(0.9);
  m2.scale(1.25, 0.48, 1.20);
  m2.translate(0.75, 0.34, 0.38);
  return mergeWithAO([m1, m2], 0, 1.0);
}

function createLotusPadsGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pads: [number, number, number][] = [
    [0, 0, 0.72],
    [0.95, 0.45, 0.58],
    [-0.88, 0.40, 0.62],
    [0.42, -0.92, 0.54],
  ];
  for (const [x, z, r] of pads) {
    const d = new THREE.CylinderGeometry(r, r, 0.04, 7);
    d.translate(x, 0.02, z);
    parts.push(d);
  }
  return mergeWithAO(parts, 0, 0.06);
}

function createBoulderGeo(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(0.95, 0);
  g.scale(1.32, 0.60, 1.04);
  g.translate(0, 0.22, 0);
  return mergeWithAO([g], -0.3, 0.85);
}

// =========================================================================
// 4. Main Exported System Constructor
// =========================================================================

/**
 * Builds the complete Zaha Hadid organic ecological sci-tech park ground landscape
 * for Unicorn Island (成都科创生态岛): sculpted 3D berms, pearl-white contour retaining ribbons,
 * S-curved promenade network, sunken sci-tech amphitheater, 3 arched bridges, dark water basin beds,
 * marginal reeds/lotus/boulders/ornamental grasses, and warm dusk/night linear LEDs & bollards.
 */
export function createUnicornLandscape(
  texLib: ArchitecturalTextureLibrary | null,
  parkTurfMat: THREE.MeshStandardMaterial,
): UnicornLandscapeSystem {
  const group = new THREE.Group();
  group.name = 'unicorn_island_zaha_landscape';
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  // A. Sculpted 3D Undulating Green Berms (kept visible across all basemaps/passes to anchor berm trees!)
  for (const b of BERM_SPECS) {
    const bermGeo = buildBermMeshGeo(b);
    disposables.push(bermGeo);
    const mesh = new THREE.Mesh(bermGeo, parkTurfMat);
    mesh.name = `unicorn_berm_${b.name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // B. Shared Architectural Geometry Accumulators
  const stoneAcc = makeAcc();
  const pearlAcc = makeAcc();
  const teakAcc = makeAcc();
  const darkSteelAcc = makeAcc();
  const glassAcc = makeAcc();
  const ledAcc = makeAcc();
  const bollardPoleAcc = makeAcc();
  const bollardGlowAcc = makeAcc();

  emitBermContourRibbons(pearlAcc, ledAcc);
  emitCurvedPromenadesAndDecks(stoneAcc, pearlAcc, teakAcc, darkSteelAcc, bollardPoleAcc, bollardGlowAcc);
  emitSunkenAmphitheater(stoneAcc, pearlAcc, teakAcc, ledAcc, bollardPoleAcc, bollardGlowAcc);
  emitArchedBridges(pearlAcc, stoneAcc, glassAcc, ledAcc);
  emitBasinCopingRims(pearlAcc, ledAcc);

  // Dark basalt/slate basin beds beneath Mirror Lagoons (so map tiles never bleed through water)
  for (const basin of UNICORN_WATER_BASINS) {
    const bedGeo = buildBasinFloorGeo(basin.outer, basin.holes ?? [], 0.065);
    disposables.push(bedGeo);
    const bedMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x162228),
      roughness: 0.88,
      metalness: 0.08,
    });
    disposables.push(bedMat);
    const bedMesh = new THREE.Mesh(bedGeo, bedMat);
    bedMesh.name = `${basin.name}_bed`;
    bedMesh.receiveShadow = true;
    bedMesh.frustumCulled = false;
    group.add(bedMesh);
  }

  // C. Architectural Materials
  const stoneMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xebe5d7),
    roughness: 0.88,
    metalness: 0.02,
    map: texLib?.plazaPaver.map ?? texLib?.stoneLight.map ?? null,
    normalMap: texLib?.plazaPaver.normalMap ?? null,
    normalScale: new THREE.Vector2(0.7, 0.7),
    roughnessMap: texLib?.plazaPaver.roughnessMap ?? null,
  });
  const pearlMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf1f3f6),
    roughness: 0.34,
    metalness: 0.28,
    map: texLib?.pearlAluminum.map ?? null,
    bumpMap: texLib?.pearlAluminum.bumpMap ?? null,
    bumpScale: 0.03,
  });
  const teakMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc5a278),
    roughness: 0.78,
    metalness: 0.04,
    map: texLib?.woodTeak.map ?? null,
    bumpMap: texLib?.woodTeak.bumpMap ?? null,
    bumpScale: 0.05,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x313a44),
    roughness: 0.52,
    metalness: 0.55,
  });
  const bridgeGlassMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(0xc8e8f5),
    metalness: 0.08,
    roughness: 0.04,
    transparent: true,
    opacity: 0.28,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const linearLedMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfff4df),
    emissive: new THREE.Color(0xffcf7e),
    emissiveIntensity: 0.08,
    roughness: 0.35,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const bollardGlowMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfff5e2),
    emissive: new THREE.Color(0xffcc70),
    emissiveIntensity: 0.12,
    roughness: 0.30,
    metalness: 0.05,
  });

  disposables.push(stoneMat, pearlMat, teakMat, darkSteelMat, bridgeGlassMat, linearLedMat, bollardGlowMat);

  for (const [acc, mat, nm, cast, order] of [
    [stoneAcc, stoneMat, 'unicorn_stone_promenades_amphi', true, 0],
    [pearlAcc, pearlMat, 'unicorn_pearl_ribbons_bridges_curbs', true, 0],
    [teakAcc, teakMat, 'unicorn_cedar_teak_decks_benches', true, 0],
    [darkSteelAcc, darkSteelMat, 'unicorn_steel_subframes', true, 0],
    [bollardPoleAcc, darkSteelMat, 'unicorn_bollard_poles', true, 0],
    [bollardGlowAcc, bollardGlowMat, 'unicorn_bollard_lenses', false, 1],
    [ledAcc, linearLedMat, 'unicorn_linear_leds', false, 1],
    [glassAcc, bridgeGlassMat, 'unicorn_bridge_glass_rails', false, 11],
  ] as const) {
    const geo = accToGeo(acc);
    if (!geo) continue;
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = nm;
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // D. Marginal Reeds, Floating Lotus Pads, Granite Boulders & Ornamental Grass Drifts
  const reedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.88 });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.90 });
  const lotusMat = new THREE.MeshStandardMaterial({ color: 0x2b624b, vertexColors: true, roughness: 0.70 });
  const boulderMat = new THREE.MeshStandardMaterial({ color: 0x9aa2a8, vertexColors: true, roughness: 0.92 });
  disposables.push(reedMat, grassMat, lotusMat, boulderMat);

  const dummy = new THREE.Object3D();
  const col = new THREE.Color();

  // Sample shoreline points along NW Lagoon, SE Lagoon & SE Islet for reeds + boulders
  const reedPts: [number, number, number][] = [];
  const boulderPts: [number, number, number, number][] = [];
  const lotusPts: [number, number, number][] = [];

  for (const ring of [NW_LAGOON_POLY, EAST_SE_LAGOON_POLY, SE_ISLET_RING]) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [px, pz] = ring[i];
      const h = hash2(Math.round(px * 3), Math.round(pz * 3));
      const nearBridge = BRIDGE_SPECS.some(
        (br) => distToPolylineSq(px, pz, [br.start, br.end]) < 25,
      );
      if (nearBridge) continue;
      if (h < 0.34) {
        reedPts.push([px, pz, 0.85 + (h * 1.4)]);
      } else if (h > 0.82) {
        boulderPts.push([px, pz, 0.72 + ((h - 0.8) * 3.0), h * 6.28]);
      }
    }
  }

  // Floating lotus clusters inside NW Lagoon & SE Mirror Lagoon
  const lotusSeeds: [number, number, number][] = [
    [1397, -96, 1.05], [1403, -82, 0.92], [1391, -74, 0.88], [1410, -48, 0.96],
    [1543, 62, 0.95], [1545, 98, 1.02], [1534, 158, 1.10], [1502, 178, 1.05],
    [1490, 212, 0.98], [1535, 215, 1.08], [1512, 228, 0.92], [1496, 192, 0.86],
  ];
  for (const ls of lotusSeeds) lotusPts.push(ls);

  if (reedPts.length > 0) {
    const rGeo = createReedGeo();
    disposables.push(rGeo);
    const rInst = new THREE.InstancedMesh(rGeo, reedMat, reedPts.length);
    rInst.name = 'unicorn_marginal_reeds';
    rInst.frustumCulled = false;
    reedPts.forEach(([x, z, sc], i) => {
      dummy.position.set(x, WATER_LEVEL_Y - 0.08, z);
      dummy.rotation.set(0, (i * 2.39996) % 6.283, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      rInst.setMatrixAt(i, dummy.matrix);
      const gold = i % 4 === 0;
      col.setHSL(gold ? 0.14 : 0.35, gold ? 0.38 : 0.32, gold ? 0.48 : 0.30, THREE.SRGBColorSpace);
      rInst.setColorAt(i, col);
    });
    rInst.instanceMatrix.needsUpdate = true;
    if (rInst.instanceColor) rInst.instanceColor.needsUpdate = true;
    group.add(rInst);
  }

  if (boulderPts.length > 0) {
    const bGeo = createBoulderGeo();
    disposables.push(bGeo);
    const bInst = new THREE.InstancedMesh(bGeo, boulderMat, boulderPts.length);
    bInst.name = 'unicorn_lakeside_boulders';
    bInst.receiveShadow = true;
    bInst.frustumCulled = false;
    boulderPts.forEach(([x, z, sc, rotY], i) => {
      dummy.position.set(x, WATER_LEVEL_Y - 0.05, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(sc, sc * 0.85, sc);
      dummy.updateMatrix();
      bInst.setMatrixAt(i, dummy.matrix);
      const v = 0.58 + (i % 5) * 0.04;
      col.setRGB(v, v * 0.99, v * 0.97);
      bInst.setColorAt(i, col);
    });
    bInst.instanceMatrix.needsUpdate = true;
    if (bInst.instanceColor) bInst.instanceColor.needsUpdate = true;
    group.add(bInst);
  }

  if (lotusPts.length > 0) {
    const lGeo = createLotusPadsGeo();
    disposables.push(lGeo);
    const lInst = new THREE.InstancedMesh(lGeo, lotusMat, lotusPts.length);
    lInst.name = 'unicorn_lotus_pads';
    lInst.frustumCulled = false;
    lotusPts.forEach(([x, z, sc], i) => {
      dummy.position.set(x, WATER_LEVEL_Y + 0.08, z);
      dummy.rotation.set(0, (i * 1.91) % 6.283, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      lInst.setMatrixAt(i, dummy.matrix);
    });
    lInst.instanceMatrix.needsUpdate = true;
    group.add(lInst);
  }

  // Ornamental grass drifts (silvery-sage, pale-gold & mist-teal) along berm toes & promenade shoulders
  const grassPts: [number, number, number, number][] = [];
  for (const b of BERM_SPECS) {
    const count = Math.round((b.rx + b.rz) * 0.55);
    const cos = Math.cos(b.rot), sin = Math.sin(b.rot);
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const r = 0.72 + hash2(Math.round(b.cx + i * 7), Math.round(b.cz - i * 5)) * 0.24;
      const lx = b.rx * r * Math.cos(a);
      const lz = b.rz * r * Math.sin(a);
      const wx = b.cx + lx * cos - lz * sin;
      const wz = b.cz + lx * sin + lz * cos;
      if (!isUnicornPlantingExcluded(wx, wz)) {
        grassPts.push([wx, wz, 0.82 + hash2(i * 13, Math.round(wx)) * 0.42, i % 3]);
      }
    }
  }

  if (grassPts.length > 0) {
    const gGeo = createOrnamentalGrassGeo();
    disposables.push(gGeo);
    const gInst = new THREE.InstancedMesh(gGeo, grassMat, grassPts.length);
    gInst.name = 'unicorn_ornamental_grasses';
    gInst.receiveShadow = true;
    gInst.frustumCulled = false;
    grassPts.forEach(([x, z, sc, pal], i) => {
      dummy.position.set(x, getUnicornGroundY(x, z), z);
      dummy.rotation.set(0, (i * 2.13) % 6.283, 0);
      dummy.scale.set(sc, sc * 0.85, sc);
      dummy.updateMatrix();
      gInst.setMatrixAt(i, dummy.matrix);
      if (pal === 0) col.setHSL(0.28, 0.26, 0.50, THREE.SRGBColorSpace); // silvery sage-olive
      else if (pal === 1) col.setHSL(0.135, 0.40, 0.52, THREE.SRGBColorSpace); // warm pale wheat-gold
      else col.setHSL(0.43, 0.24, 0.43, THREE.SRGBColorSpace); // mist-teal sedge
      gInst.setColorAt(i, col);
    });
    gInst.instanceMatrix.needsUpdate = true;
    if (gInst.instanceColor) gInst.instanceColor.needsUpdate = true;
    group.add(gInst);
  }

  const dayTint = new THREE.Color(0xffffff);
  const sunsetTint = new THREE.Color(0xffdec2);
  const nightTint = new THREE.Color(0x465868);

  return {
    group,
    updateTheme(solar: SolarState, basemap: BasemapMode) {
      const g = solar.nightGlow;
      const isDark = basemap === 'dark' || solar.isDarkTheme;
      const goldenW = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 16) * (1 - g);

      stoneMat.color.setHex(basemap === 'dark' ? 0x3b4553 : isDark ? 0x737b86 : 0xebe5d7);
      pearlMat.color.setHex(basemap === 'dark' ? 0x5c6978 : isDark ? 0x9aa6b5 : 0xf1f3f6);
      teakMat.color.setHex(basemap === 'dark' ? 0x4b3b2c : isDark ? 0x7e6248 : 0xc5a278);

      // Subtle daytime presence; crisp warm-ivory architectural wash at sunset & night
      linearLedMat.emissiveIntensity = 0.08 + goldenW * 0.72 + Math.pow(g, 0.75) * 2.85;
      bollardGlowMat.emissiveIntensity = 0.12 + goldenW * 0.80 + Math.pow(g, 0.75) * 3.15;

      const envTint =
        g > 0.35
          ? dayTint.clone().lerp(nightTint, g * 0.88)
          : dayTint.clone().lerp(sunsetTint, goldenW * 0.42);
      reedMat.color.copy(envTint);
      grassMat.color.copy(envTint);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
