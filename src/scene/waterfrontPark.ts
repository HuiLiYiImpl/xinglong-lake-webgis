import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type { BasemapMode, SolarState, WaterfrontParkData, XinglongGeoBundle } from '../geo/types';
import { applyMetricBoxUVs, type ArchitecturalTextureLibrary } from './textures';
import {
  createLandShoreDistanceMap,
  createMasterplanTurfMaterial,
  type LandShoreDistanceMap,
} from './turfMaterial';
import { WATER_LEVEL_Y } from './water';

export interface WaterfrontParkSystem {
  group: THREE.Group;
  setGroundTurfVisible: (visible: boolean) => void;
  updateTheme: (solar: SolarState, basemap: BasemapMode) => void;
  updateAnimation: (timeSec: number) => void;
  dispose: () => void;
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

function emitRibbonPath(
  acc: MeshAcc,
  pts: [number, number][],
  width: number,
  y: number,
): void {
  if (pts.length < 2) return;
  const hw = width * 0.5;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[i + 1];
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 0.25) continue;
    const ux = dx / len;
    const uz = dz / len;
    const nx = -uz * hw;
    const nz = ux * hw;

    const sx = ax - ux * (hw * 0.35);
    const sz = az - uz * (hw * 0.35);
    const ex = bx + ux * (hw * 0.35);
    const ez = bz + uz * (hw * 0.35);

    pushQuad(
      acc,
      [sx + nx, y, sz + nz],
      [ex + nx, y, ez + nz],
      [ex - nx, y, ez - nz],
      [sx - nx, y, sz - nz],
      [0, 1, 0],
      len,
      width,
    );
  }
}

function emitStadiumOval(
  acc: MeshAcc,
  cx: number,
  cz: number,
  rotY: number,
  w: number,
  len: number,
  y: number,
  segs = 18,
): void {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const r = w * 0.5;
  const straightHalf = Math.max(0.0, len * 0.5 - r);
  const ring: [number, number][] = [];
  // North semicircle (-Z)
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI + (i / segs) * Math.PI;
    ring.push([Math.cos(a) * r, -straightHalf + Math.sin(a) * r]);
  }
  // South semicircle (+Z)
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI;
    ring.push([Math.cos(a) * r, straightHalf + Math.sin(a) * r]);
  }
  const tx = (lx: number, lz: number): [number, number] => [cx + lx * cos + lz * sin, cz - lx * sin + lz * cos];
  const [cwx, cwz] = tx(0, 0);
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const [x0, z0] = tx(ring[i][0], ring[i][1]);
    const [x1, z1] = tx(ring[j][0], ring[j][1]);
    if (Math.hypot(x1 - x0, z1 - z0) < 1e-4) continue;
    // CCW in XZ (v1 before v0 since ring sweeps clockwise from +Y view) so normal points strictly +Y upward!
    acc.pos.push(cwx, y, cwz, x1, y, z1, x0, y, z0);
    acc.norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    acc.uv.push(0, 0, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
  }
}

function emitStadiumOvalRingLine(
  acc: MeshAcc,
  cx: number,
  cz: number,
  rotY: number,
  w: number,
  len: number,
  lineW: number,
  y: number,
  segs = 20,
): void {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const rOut = w * 0.5;
  const rIn = Math.max(0.2, rOut - lineW);
  const straightHalf = Math.max(0.0, len * 0.5 - rOut);
  const tx = (lx: number, lz: number): [number, number, number] => [cx + lx * cos + lz * sin, y, cz - lx * sin + lz * cos];

  const outer: [number, number][] = [];
  const inner: [number, number][] = [];
  for (let i = 0; i <= segs; i++) {
    const a = Math.PI + (i / segs) * Math.PI;
    outer.push([Math.cos(a) * rOut, -straightHalf + Math.sin(a) * rOut]);
    inner.push([Math.cos(a) * rIn, -straightHalf + Math.sin(a) * rIn]);
  }
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI;
    outer.push([Math.cos(a) * rOut, straightHalf + Math.sin(a) * rOut]);
    inner.push([Math.cos(a) * rIn, straightHalf + Math.sin(a) * rIn]);
  }
  for (let i = 0; i < outer.length; i++) {
    const j = (i + 1) % outer.length;
    if (Math.hypot(outer[j][0] - outer[i][0], outer[j][1] - outer[i][1]) < 1e-4) continue;
    // CCW in XZ so quad faces strictly +Y upward!
    pushQuad(
      acc,
      tx(outer[j][0], outer[j][1]),
      tx(outer[i][0], outer[i][1]),
      tx(inner[i][0], inner[i][1]),
      tx(inner[j][0], inner[j][1]),
      [0, 1, 0],
      1,
      lineW,
    );
  }
}

function emitCircleDisc(
  acc: MeshAcc,
  cx: number,
  cz: number,
  radius: number,
  y: number,
  segs = 24,
): void {
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    const x0 = cx + Math.cos(a0) * radius;
    const z0 = cz + Math.sin(a0) * radius;
    const x1 = cx + Math.cos(a1) * radius;
    const z1 = cz + Math.sin(a1) * radius;
    acc.pos.push(cx, y, cz, x1, y, z1, x0, y, z0);
    acc.norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    acc.uv.push(0, 0, Math.cos(a1) * radius, Math.sin(a1) * radius, Math.cos(a0) * radius, Math.sin(a0) * radius);
  }
}

function buildFlatPolygonGeo(
  outerXZ: [number, number][],
  holeXZ: [number, number][] | null,
  yLevel: number,
  uvScale = 0.08,
): THREE.BufferGeometry | null {
  if (outerXZ.length < 4) return null;
  const shape = new THREE.Shape();
  outerXZ.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });

  if (holeXZ && holeXZ.length >= 4) {
    const hole = new THREE.Path();
    holeXZ.forEach(([x, z], i) => {
      if (i === 0) hole.moveTo(x, -z);
      else hole.lineTo(x, -z);
    });
    shape.holes.push(hole);
  }

  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yLevel, 0);
  geo.computeVertexNormals();
  applyMetricBoxUVs(geo, uvScale);
  return geo;
}

function mergeWithAO(
  geos: THREE.BufferGeometry[],
  minY: number,
  maxY: number,
  aoBot = 0.58,
  aoTop = 1.12,
): THREE.BufferGeometry {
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
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      pos[off * 3] = x;
      pos[off * 3 + 1] = y;
      pos[off * 3 + 2] = z;
      norm[off * 3] = n.getX(i);
      norm[off * 3 + 1] = n.getY(i);
      norm[off * 3 + 2] = n.getZ(i);

      const t = Math.max(0, Math.min(1, (y - minY) * invSpan));
      const shade = aoBot + (aoTop - aoBot) * t;
      col[off * 3] = Math.min(1.18, shade * (0.95 + 0.10 * t));
      col[off * 3 + 1] = Math.min(1.18, shade * (0.98 + 0.06 * t));
      col[off * 3 + 2] = Math.min(1.15, shade * (1.01 - 0.06 * t));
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

function createReedClusterGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const offsets: [number, number, number, number, number][] = [
    [0, 0, 2.35, 0.12, 0.08],
    [0.65, 0.35, 2.05, 0.22, -0.15],
    [-0.58, 0.42, 1.95, -0.20, 0.18],
    [0.42, -0.62, 2.15, 0.16, 0.24],
    [-0.70, -0.45, 1.80, -0.24, -0.18],
    [0.95, -0.12, 1.65, 0.28, -0.05],
    [-0.20, 0.85, 1.75, -0.08, 0.26],
  ];
  for (const [ox, oz, h, tiltX, tiltZ] of offsets) {
    const blade = new THREE.ConeGeometry(0.16, h, 4);
    blade.translate(0, h * 0.5, 0);
    blade.rotateX(tiltX);
    blade.rotateZ(tiltZ);
    blade.translate(ox, 0, oz);
    parts.push(blade);
  }
  return mergeWithAO(parts, 0, 2.4, 0.48, 1.16);
}

function createFlowerTuftGeo(): THREE.BufferGeometry {
  const m1 = new THREE.IcosahedronGeometry(1.15, 0);
  m1.scale(1.38, 0.56, 1.32);
  m1.translate(0, 0.52, 0);

  const m2 = new THREE.IcosahedronGeometry(0.88, 0);
  m2.rotateY(0.9);
  m2.scale(1.30, 0.52, 1.24);
  m2.translate(0.95, 0.40, 0.48);

  const m3 = new THREE.IcosahedronGeometry(0.82, 0);
  m3.rotateY(1.9);
  m3.scale(1.25, 0.50, 1.35);
  m3.translate(-0.85, 0.38, -0.52);

  return mergeWithAO([m1, m2, m3], 0, 1.2, 0.68, 1.14);
}

// Floating water-lily / lotus pad cluster (5 emerald leaf discs) + delicate pink lotus bloom
function createLotusPadsGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const pads: [number, number, number][] = [
    [0, 0, 0.82],
    [1.15, 0.55, 0.68],
    [-1.05, 0.48, 0.72],
    [0.52, -1.08, 0.64],
    [-0.78, -0.82, 0.58],
  ];
  for (const [x, z, r] of pads) {
    const disc = new THREE.CylinderGeometry(r, r, 0.05, 7);
    disc.translate(x, 0.03, z);
    parts.push(disc);
  }
  return mergeWithAO(parts, 0, 0.08, 0.85, 1.05);
}

function createLotusBloomGeo(): THREE.BufferGeometry {
  const b1 = new THREE.ConeGeometry(0.24, 0.38, 5);
  b1.rotateX(Math.PI);
  b1.translate(0.1, 0.24, 0.05);
  const b2 = new THREE.ConeGeometry(0.18, 0.32, 5);
  b2.rotateX(Math.PI);
  b2.translate(-0.85, 0.20, 0.42);
  return mergeWithAO([b1, b2], 0, 0.45, 0.85, 1.15);
}

// Natural sculpted lakeside granite boulder
function createBoulderGeo(): THREE.BufferGeometry {
  const g = new THREE.DodecahedronGeometry(1.05, 0);
  g.scale(1.35, 0.62, 1.05);
  g.translate(0, 0.25, 0);
  return mergeWithAO([g], -0.4, 0.9, 0.60, 1.08);
}

// Sleek minimalist Xinglong Lake Sailboat (white hull + dark mast + crisp triangular mainsail & jib!)
function createSailboatHullGeo(): THREE.BufferGeometry {
  const main = new THREE.BoxGeometry(2.1, 0.82, 6.2);
  main.translate(0, 0.35, 0);
  const bow = new THREE.ConeGeometry(1.15, 2.4, 4);
  bow.rotateY(Math.PI * 0.25);
  bow.rotateX(Math.PI * 0.5);
  bow.scale(0.92, 0.45, 1.0);
  bow.translate(0, 0.42, 4.15);
  const mast = new THREE.CylinderGeometry(0.06, 0.09, 9.2, 6);
  mast.translate(0, 4.8, 0.55);
  const boom = new THREE.CylinderGeometry(0.05, 0.05, 4.4, 5);
  boom.rotateX(Math.PI * 0.5);
  boom.translate(0, 1.55, -1.65);
  return mergeWithAO([main, bow, mast, boom], 0, 9.4, 0.78, 1.05);
}

function createSailboatSailsGeo(): THREE.BufferGeometry {
  const pos: number[] = [];
  const norm: number[] = [];
  const addDoubleTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    const ab = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const ac = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const n = ab.clone().cross(ac).normalize();
    pos.push(...a, ...b, ...c, ...a, ...c, ...b);
    norm.push(n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z, -n.x, -n.y, -n.z, -n.x, -n.y, -n.z, -n.x, -n.y, -n.z);
  };
  // Billowing triangular mainsail (slight wind curve in +X)
  addDoubleTri([0, 9.15, 0.55], [0.42, 5.2, -1.7], [0, 1.6, 0.55]);
  addDoubleTri([0, 1.6, 0.55], [0.42, 5.2, -1.7], [0.05, 1.6, -3.75]);
  // Crisp front jib sail
  addDoubleTri([0, 7.6, 0.65], [0.28, 3.8, 2.65], [0, 1.2, 4.75]);
  addDoubleTri([0, 7.6, 0.65], [0, 1.2, 0.75], [0.28, 3.8, 2.65]);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  return g;
}

function createKayakGeo(): THREE.BufferGeometry {
  const hull = new THREE.SphereGeometry(1.0, 8, 6);
  hull.scale(0.55, 0.28, 2.15);
  hull.translate(0, 0.16, 0);
  return hull;
}

function createButterflyCanopyGeo(): THREE.BufferGeometry {
  const acc = makeAcc();
  const hw = 2.6;
  const hd = 2.2;
  const hRidge = 2.55;
  const hSide = 1.65;

  const leftA: [number, number, number] = [-hw, hSide, -hd];
  const leftB: [number, number, number] = [-hw, hSide, hd];
  const ridgeA: [number, number, number] = [0, hRidge, -hd * 1.06];
  const ridgeB: [number, number, number] = [0, hRidge, hd * 1.06];
  const rightA: [number, number, number] = [hw, hSide, -hd];
  const rightB: [number, number, number] = [hw, hSide, hd];

  pushQuad(acc, leftB, ridgeB, ridgeA, leftA, [-0.32, 0.94, 0], 3, 4);
  pushQuad(acc, ridgeB, rightB, rightA, ridgeA, [0.32, 0.94, 0], 3, 4);
  pushQuad(acc, leftA, ridgeA, ridgeB, leftB, [0.32, -0.94, 0], 3, 4);
  pushQuad(acc, ridgeA, rightA, rightB, ridgeB, [-0.32, -0.94, 0], 3, 4);

  return accToGeo(acc)!;
}

function createCanopyPolesGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const poles: [number, number, number][] = [
    [0, -2.25, 2.55],
    [0, 2.25, 2.55],
    [-2.55, -2.15, 1.65],
    [-2.55, 2.15, 1.65],
    [2.55, -2.15, 1.65],
    [2.55, 2.15, 1.65],
  ];
  for (const [px, pz, h] of poles) {
    const cyl = new THREE.CylinderGeometry(0.045, 0.055, h, 5);
    cyl.translate(px, h * 0.5, pz);
    parts.push(cyl);
  }
  return mergeWithAO(parts, 0, 2.6, 0.85, 1.0);
}

function createLampPostGeo(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.06, 0.11, 4.3, 6);
  pole.translate(0, 2.15, 0);
  const arm = new THREE.BoxGeometry(0.08, 0.09, 0.95);
  arm.translate(0, 4.25, 0.42);
  const base = new THREE.CylinderGeometry(0.18, 0.22, 0.35, 6);
  base.translate(0, 0.175, 0);
  return mergeWithAO([pole, arm, base], 0, 4.4, 0.78, 1.0);
}

function createLampHeadGeo(): THREE.BufferGeometry {
  const head = new THREE.SphereGeometry(0.22, 8, 6);
  head.scale(1.1, 0.72, 1.35);
  head.translate(0, 4.18, 0.85);
  return head;
}

/**
 * Rich, Living Chengdu Xinglong Lake Waterfront Park (兴隆湖生态滨水公园):
 * - Lush botanical meadow turf ring + Mountain Park
 * - 85 real OSM warm-sandstone strolling trails & teak waterside boardwalks
 * - 13 cantilevered teak viewing decks + 4 multi-tier stepped stone sunset amphitheaters
 * - Glazed cedar lakeside café/rest pavilions with patio sun umbrellas
 * - Colorful lakeside basketball courts, kids playgrounds & 20 real OSM sports courts
 * - 40+ Chengdu butterfly glamping canopies on sunlit camping meadows
 * - 1,822 reed marshes, 2,134 4-palette flower ribbons, 345 lotus pad clusters & 587 granite boulders
 * - 14 graceful animated white sailboats & 10 kayaks gliding across Xinglong Lake
 * - 159 architectural lakeside greenway lamp posts
 */
export function createWaterfrontPark(
  bundle: XinglongGeoBundle,
  texLib: ArchitecturalTextureLibrary | null,
  sharedShoreMap: LandShoreDistanceMap | null = null,
): WaterfrontParkSystem | null {
  const park: WaterfrontParkData | undefined = bundle.park;
  if (!park) return null;

  const group = new THREE.Group();
  group.name = 'xinglong_waterfront_park';
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  // 1. Multi-Scale Anti-Tiling Botanical Park Meadow & Riparian Wetland Turf (hidden on Satellite basemap)
  const turfGroup = new THREE.Group();
  turfGroup.name = 'waterfront_park_turf';
  const ownedShoreMap = sharedShoreMap ? null : createLandShoreDistanceMap(bundle);
  const shoreMap = sharedShoreMap ?? ownedShoreMap;
  const parkTurf = createMasterplanTurfMaterial(texLib, shoreMap, {
    fineTileMeters: 10.5,
    macroTileMeters: 36.0,
    islandBias: 0.0,
    normalStrength: 1.05,
  });
  const parkTurfMat = parkTurf.material;

  if (park.wetlandRing.length >= 4) {
    const lakeHoleXZ = bundle.lake.outer.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
    // Exact 1:1 world-meter UVs so tangent-space normal maps & world-space multi-scale turf align crisply!
    const turfGeo = buildFlatPolygonGeo(park.wetlandRing, lakeHoleXZ, 0.045, 1.0);
    if (turfGeo) {
      disposables.push(turfGeo);
      const mesh = new THREE.Mesh(turfGeo, parkTurfMat);
      mesh.name = 'wetland_park_lawn';
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      turfGroup.add(mesh);
    }
  }
  // Seamless manicured park lawn covering the Unicorn Island 1/2/3号馆 core campus plot
  // bounded cleanly inside 湖畔路东段, north riverfront road, eastern expressway & southern block line
  const unicornCoreLawnXZ: [number, number][] = [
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

  for (const extraPoly of [...park.extraParkTurfs, unicornCoreLawnXZ]) {
    const g = buildFlatPolygonGeo(extraPoly, null, 0.045, 1.0);
    if (g) {
      disposables.push(g);
      const m = new THREE.Mesh(g, parkTurfMat);
      m.receiveShadow = true;
      m.frustumCulled = false;
      turfGroup.add(m);
    }
  }
  group.add(turfGroup);

  // 2. Shared Architectural Materials & Accumulators
  const stoneTrailAcc = makeAcc();
  const boardwalkAcc = makeAcc();
  const deckSteelAcc = makeAcc();
  const pavilionWhiteAcc = makeAcc();
  const pavilionWoodAcc = makeAcc();
  const pavilionGlassAcc = makeAcc();
  const plazaStoneAcc = makeAcc();
  const coralAccentAcc = makeAcc();
  const blueCourtAcc = makeAcc();
  const courtLineAcc = makeAcc();
  const playSandAcc = makeAcc();
  const trackRedAcc = makeAcc();
  const pitchGreenLightAcc = makeAcc();
  const pitchGreenDarkAcc = makeAcc();

  for (const t of park.trails) {
    if (t.kind === 1) emitRibbonPath(boardwalkAcc, t.pts, 2.8, WATER_LEVEL_Y + 0.10);
    else emitRibbonPath(stoneTrailAcc, t.pts, 2.2, 0.085);
  }

  // 3. 13 Cantilevered Teak Waterfront Viewing Decks
  for (const [x, z, rotY, w, d] of park.viewingDecks) {
    emitOrientedBox(boardwalkAcc, x, z, rotY, 0, WATER_LEVEL_Y + 0.36, 0, w, 0.24, d);
    emitOrientedBox(pavilionWoodAcc, x, z, rotY, -w * 0.28, WATER_LEVEL_Y + 0.60, -d * 0.25, 2.6, 0.45, 0.65);
    emitOrientedBox(pavilionWoodAcc, x, z, rotY, w * 0.28, WATER_LEVEL_Y + 0.60, -d * 0.25, 2.6, 0.45, 0.65);
    emitOrientedBox(deckSteelAcc, x, z, rotY, 0, WATER_LEVEL_Y + 0.22, 0, w - 0.6, 0.14, d - 0.6);
    for (const px of [-w * 0.42, 0, w * 0.42]) {
      for (const pz of [-d * 0.36, d * 0.36]) {
        emitOrientedBox(deckSteelAcc, x, z, rotY, px, WATER_LEVEL_Y - 1.2, pz, 0.26, 1.56, 0.26);
      }
    }
    const railY = WATER_LEVEL_Y + 1.52;
    emitOrientedBox(deckSteelAcc, x, z, rotY, 0, railY, d * 0.48, w, 0.08, 0.08);
    emitOrientedBox(deckSteelAcc, x, z, rotY, -w * 0.48, railY, 0, 0.08, 0.08, d);
    emitOrientedBox(deckSteelAcc, x, z, rotY, w * 0.48, railY, 0, 0.08, 0.08, d);
    for (const px of [-w * 0.48, -w * 0.16, w * 0.16, w * 0.48]) {
      emitOrientedBox(deckSteelAcc, x, z, rotY, px, WATER_LEVEL_Y + 0.60, d * 0.48, 0.08, 0.96, 0.08);
    }
    emitOrientedBox(deckSteelAcc, x, z, rotY, -w * 0.48, WATER_LEVEL_Y + 0.60, -d * 0.48, 0.08, 0.96, 0.08);
    emitOrientedBox(deckSteelAcc, x, z, rotY, w * 0.48, WATER_LEVEL_Y + 0.60, -d * 0.48, 0.08, 0.96, 0.08);
  }

  // 3B. 4 Multi-Tier Stepped Stone Waterfront Sunset Amphitheaters (阶梯亲水驳岸)
  for (const [x, z, rotY, w, d] of park.steppedTerraces ?? []) {
    const tiers = 5;
    const stepD = d / tiers;
    for (let t = 0; t < tiers; t++) {
      // Back tier (t=0) highest inland, front tier (t=4) steps cleanly down to water edge!
      const tierH = 0.28 + (tiers - 1 - t) * 0.34;
      const tierW = w - t * 1.2;
      const oz = -d * 0.5 + (t + 0.5) * stepD;
      emitOrientedBox(plazaStoneAcc, x, z, rotY, 0, 0.06, oz, tierW, tierH, stepD + 0.15);
      // Warm cedar wood seating slats topped on alternate sunset steps!
      if (t === 1 || t === 3) {
        emitOrientedBox(pavilionWoodAcc, x, z, rotY, 0, 0.06 + tierH, oz, tierW * 0.72, 0.10, 0.62);
      }
    }
  }

  // 3C. Glazed Cedar Lakeside Café & Rest Pavilions + Outdoor Umbrella Tables
  for (const [x, z, rotY, rad] of park.pavilions) {
    emitCircleDisc(plazaStoneAcc, x, z, rad, 0.095, 24);
    emitCircleDisc(deckSteelAcc, x, z, rad + 0.45, 0.075, 24);

    const pw = 12.2;
    const pd = 5.2;
    const ph = 3.75;
    for (const px of [-pw * 0.45, 0, pw * 0.45]) {
      for (const pz of [-pd * 0.40, pd * 0.40]) {
        emitOrientedBox(pavilionWhiteAcc, x, z, rotY, px, 0.10, pz, 0.22, ph, 0.22);
      }
    }
    // Glazed lakeside café bar enclosure on one half of the pavilion (warm evening glow!)
    emitOrientedBox(pavilionGlassAcc, x, z, rotY, -pw * 0.22, 0.12, 0, pw * 0.42, ph - 0.18, pd * 0.72);
    emitOrientedBox(pavilionWhiteAcc, x, z, rotY, 0, ph, 0, pw + 1.6, 0.30, pd + 1.2);
    for (let i = -3; i <= 3; i++) {
      emitOrientedBox(pavilionWoodAcc, x, z, rotY, i * 1.6, ph - 0.14, 0, 0.38, 0.16, pd + 0.6);
    }
    emitOrientedBox(pavilionWoodAcc, x, z, rotY, pw * 0.24, 0.10, 0, 3.8, 0.48, 0.85);

    // 4 outdoor patio café sun umbrellas & round bistro tables on the lakeside plaza!
    for (const [ux, uz] of [[-5.2, 5.2], [0.2, 6.2], [5.4, 5.0], [7.8, 0.5]]) {
      emitOrientedBox(deckSteelAcc, x, z, rotY, ux, 0.10, uz, 0.10, 2.45, 0.10);
      emitOrientedBox(pavilionWoodAcc, x, z, rotY, ux, 0.85, uz, 1.15, 0.08, 1.15);
      emitOrientedBox(coralAccentAcc, x, z, rotY, ux, 2.45, uz, 2.4, 0.18, 2.4);
    }
  }

  // 3D. Colorful Lakeside Basketball Courts (with crisp white court markings & hoop stanchions!)
  for (const [x, z, rotY, w, d, style] of park.lakesideCourts ?? []) {
    const mainAcc = style === 0 ? blueCourtAcc : coralAccentAcc;
    const keyAcc = style === 0 ? coralAccentAcc : blueCourtAcc;
    emitOrientedBox(plazaStoneAcc, x, z, rotY, 0, 0.06, 0, w + 2.4, 0.05, d + 2.4);
    emitOrientedBox(mainAcc, x, z, rotY, 0, 0.10, 0, w, 0.04, d);
    // Painted free-throw keys at both ends
    emitOrientedBox(keyAcc, x, z, rotY, -w * 0.38, 0.125, 0, w * 0.20, 0.025, d * 0.34);
    emitOrientedBox(keyAcc, x, z, rotY, w * 0.38, 0.125, 0, w * 0.20, 0.025, d * 0.34);
    // Crisp white boundary & center court lines
    emitOrientedBox(courtLineAcc, x, z, rotY, 0, 0.145, d * 0.49, w, 0.015, 0.16);
    emitOrientedBox(courtLineAcc, x, z, rotY, 0, 0.145, -d * 0.49, w, 0.015, 0.16);
    emitOrientedBox(courtLineAcc, x, z, rotY, -w * 0.49, 0.145, 0, 0.16, 0.015, d);
    emitOrientedBox(courtLineAcc, x, z, rotY, w * 0.49, 0.145, 0, 0.16, 0.015, d);
    emitOrientedBox(courtLineAcc, x, z, rotY, 0, 0.145, 0, 0.16, 0.015, d);
    // Slim steel basketball hoop stanchions & white backboards at both ends!
    for (const side of [-1, 1]) {
      emitOrientedBox(deckSteelAcc, x, z, rotY, side * (w * 0.5 + 0.6), 0.10, 0, 0.20, 3.3, 0.20);
      emitOrientedBox(deckSteelAcc, x, z, rotY, side * (w * 0.5 - 0.1), 3.15, 0, 1.4, 0.16, 0.16);
      emitOrientedBox(pavilionWhiteAcc, x, z, rotY, side * (w * 0.5 - 0.8), 2.85, 0, 0.12, 1.15, 1.85);
    }
  }

  // 3E. Full 3D Oval Athletic Track & Field + Striped Soccer Pitch + Goals + Bleachers + Floodlights!
  for (const [cx, cz, rotY, w, len] of park.athleticFields ?? []) {
    // Pale concrete perimeter apron surrounding the running track
    emitOrientedBox(plazaStoneAcc, cx, cz, rotY, 0, 0.055, 0, w + 4.5, 0.03, len + 4.5);
    // Terracotta-red 6-lane oval running track
    emitStadiumOval(trackRedAcc, cx, cz, rotY, w, len, 0.10, 20);
    // 4 crisp concentric white oval lane dividers
    for (const inset of [0.3, 2.2, 4.1, 6.0]) {
      emitStadiumOvalRingLine(courtLineAcc, cx, cz, rotY, w - inset * 2, len - inset * 2, 0.16, 0.125, 22);
    }
    // Inner emerald soccer infield oval base
    const inW = w - 13.0;
    const inL = len - 13.0;
    emitStadiumOval(pitchGreenDarkAcc, cx, cz, rotY, inW, inL, 0.115, 18);

    // Striped mowed grass soccer pitch rectangle inside the oval!
    const pitchW = Math.max(18, inW - 2.4);
    const pitchL = Math.max(46, inL - 18.0);
    const stripes = 10;
    const stripeL = pitchL / stripes;
    for (let s = 0; s < stripes; s++) {
      const sz = -pitchL * 0.5 + (s + 0.5) * stripeL;
      const targetAcc = s % 2 === 0 ? pitchGreenLightAcc : pitchGreenDarkAcc;
      emitOrientedBox(targetAcc, cx, cz, rotY, 0, 0.12, sz, pitchW, 0.02, stripeL);
    }

    // Crisp white FIFA soccer pitch lines (touchlines, halfway line, center circle, penalty & goal boxes!)
    const lw = 0.22;
    const ly = 0.145;
    emitOrientedBox(courtLineAcc, cx, cz, rotY, 0, ly, -pitchL * 0.5, pitchW, 0.015, lw);
    emitOrientedBox(courtLineAcc, cx, cz, rotY, 0, ly, pitchL * 0.5, pitchW, 0.015, lw);
    emitOrientedBox(courtLineAcc, cx, cz, rotY, -pitchW * 0.5, ly, 0, lw, 0.015, pitchL);
    emitOrientedBox(courtLineAcc, cx, cz, rotY, pitchW * 0.5, ly, 0, lw, 0.015, pitchL);
    emitOrientedBox(courtLineAcc, cx, cz, rotY, 0, ly, 0, pitchW, 0.015, lw);
    emitStadiumOvalRingLine(courtLineAcc, cx, cz, rotY, 10.5, 10.5, 0.22, ly + 0.01, 18);

    // Penalty boxes & 3D white steel soccer goals at both ends!
    for (const end of [-1, 1]) {
      const gz = end * (pitchL * 0.5);
      const boxD = 8.5;
      const boxW = pitchW * 0.58;
      emitOrientedBox(courtLineAcc, cx, cz, rotY, 0, ly, gz - end * boxD, boxW, 0.015, lw);
      emitOrientedBox(courtLineAcc, cx, cz, rotY, -boxW * 0.5, ly, gz - end * (boxD * 0.5), lw, 0.015, boxD);
      emitOrientedBox(courtLineAcc, cx, cz, rotY, boxW * 0.5, ly, gz - end * (boxD * 0.5), lw, 0.015, boxD);

      // 3D White Soccer Goal frame (5.6m wide x 2.3m tall)
      emitOrientedBox(pavilionWhiteAcc, cx, cz, rotY, -2.8, 0.14, gz + end * 0.3, 0.16, 2.3, 0.16);
      emitOrientedBox(pavilionWhiteAcc, cx, cz, rotY, 2.8, 0.14, gz + end * 0.3, 0.16, 2.3, 0.16);
      emitOrientedBox(pavilionWhiteAcc, cx, cz, rotY, 0, 2.35, gz + end * 0.3, 5.76, 0.16, 0.16);
      emitOrientedBox(pavilionWhiteAcc, cx, cz, rotY, 0, 0.14, gz + end * 1.6, 5.6, 2.2, 0.10);
    }

    // 3-Tier Concrete & Blue-Seat Campus Bleacher Grandstand along the eastern straight!
    const standX = w * 0.5 + 1.8;
    const standLen = len * 0.42;
    for (let t = 0; t < 3; t++) {
      const h = 0.65 + t * 0.65;
      emitOrientedBox(plazaStoneAcc, cx, cz, rotY, standX + t * 0.95, 0.08, 0, 0.92, h, standLen);
      emitOrientedBox(blueCourtAcc, cx, cz, rotY, standX + t * 0.95 - 0.1, 0.08 + h, 0, 0.55, 0.10, standLen * 0.94);
    }
    // 4 Corner Stadium Floodlight Masts
    for (const fx of [-w * 0.5 - 1.2, w * 0.5 + 1.2]) {
      for (const fz of [-len * 0.36, len * 0.36]) {
        emitOrientedBox(deckSteelAcc, cx, cz, rotY, fx, 0.08, fz, 0.32, 11.5, 0.32);
        emitOrientedBox(pavilionWhiteAcc, cx, cz, rotY, fx, 11.2, fz, 1.4, 0.75, 0.45);
      }
    }
  }

  // 3F. Sculpted Colorful Kids Playgrounds (golden sandpit + coral & blue rubber safety circles + play pavilion!)
  for (const [x, z, rad] of park.playgrounds ?? []) {
    emitCircleDisc(plazaStoneAcc, x, z, rad, 0.075, 24);
    emitCircleDisc(playSandAcc, x, z, rad * 0.72, 0.095, 20);
    emitCircleDisc(coralAccentAcc, x + rad * 0.45, z - rad * 0.30, rad * 0.32, 0.105, 16);
    emitCircleDisc(blueCourtAcc, x - rad * 0.42, z + rad * 0.35, rad * 0.30, 0.105, 16);
    // Minimalist timber kids climbing playhouse & slide
    emitOrientedBox(pavilionWoodAcc, x, z, 0.4, 0, 0.10, 0, 3.4, 2.8, 3.4);
    emitOrientedBox(coralAccentAcc, x, z, 0.4, 0, 2.9, 0, 4.0, 0.45, 4.0);
    emitOrientedBox(blueCourtAcc, x, z, 0.4, 2.8, 0.8, 0, 2.8, 0.25, 1.1);
  }

  const stoneTrailMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xeae3d3),
    roughness: 0.92,
    metalness: 0.02,
    map: texLib?.plazaPaver.map ?? texLib?.stoneLight.map ?? null,
    normalMap: texLib?.plazaPaver.normalMap ?? null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: texLib?.plazaPaver.roughnessMap ?? null,
  });
  const teakMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc6a379),
    roughness: 0.80,
    metalness: 0.04,
    map: texLib?.woodTeak.map ?? null,
    bumpMap: texLib?.woodTeak.bumpMap ?? null,
    bumpScale: 0.06,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x36434d),
    roughness: 0.55,
    metalness: 0.45,
  });
  const whiteSteelMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf4f5f2),
    roughness: 0.52,
    metalness: 0.18,
  });
  const cafeGlassMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x7ca2b2),
    roughness: 0.16,
    metalness: 0.45,
    emissive: new THREE.Color(0xffca74),
    emissiveIntensity: 0.12,
  });
  const coralMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc59256),
    roughness: 0.80,
    metalness: 0.02,
  });
  const blueCourtMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x346b7d),
    roughness: 0.80,
    metalness: 0.02,
  });
  const courtLineMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf6f6f0),
    roughness: 0.72,
  });
  const playSandMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xebe0c0),
    roughness: 0.94,
    map: texLib?.beachSand.map ?? null,
    normalMap: texLib?.beachSand.normalMap ?? null,
    normalScale: new THREE.Vector2(0.45, 0.45),
  });
  const trackRedMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc2935c),
    roughness: 0.88,
    metalness: 0.02,
  });
  const pitchLightMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xb8d48c),
    roughness: 0.90,
    metalness: 0.0,
    map: texLib?.turfGarden.map ?? null,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: texLib?.turfGarden.roughnessMap ?? null,
  });
  const pitchDarkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x96b86e),
    roughness: 0.90,
    metalness: 0.0,
    map: texLib?.turfGarden.map ?? null,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: texLib?.turfGarden.roughnessMap ?? null,
  });
  disposables.push(
    stoneTrailMat,
    teakMat,
    darkSteelMat,
    whiteSteelMat,
    cafeGlassMat,
    coralMat,
    blueCourtMat,
    courtLineMat,
    playSandMat,
    trackRedMat,
    pitchLightMat,
    pitchDarkMat,
  );

  for (const [acc, mat, nm, cast] of [
    [stoneTrailAcc, stoneTrailMat, 'park_sandstone_trails', false],
    [plazaStoneAcc, stoneTrailMat, 'park_lakeside_plazas_terraces', true],
    [boardwalkAcc, teakMat, 'park_teak_boardwalks_decks', true],
    [pavilionWoodAcc, teakMat, 'park_cedar_louvers_benches', true],
    [deckSteelAcc, darkSteelMat, 'park_deck_steel_pilings', true],
    [pavilionWhiteAcc, whiteSteelMat, 'park_pavilion_frames', true],
    [pavilionGlassAcc, cafeGlassMat, 'park_cafe_glass', false],
    [coralAccentAcc, coralMat, 'park_coral_courts_umbrellas', true],
    [blueCourtAcc, blueCourtMat, 'park_blue_courts_play', false],
    [trackRedAcc, trackRedMat, 'park_athletic_track_red', false],
    [pitchGreenLightAcc, pitchLightMat, 'park_soccer_pitch_light', false],
    [pitchGreenDarkAcc, pitchDarkMat, 'park_soccer_pitch_dark', false],
    [courtLineAcc, courtLineMat, 'park_court_lines', false],
    [playSandAcc, playSandMat, 'park_playground_sand', false],
  ] as const) {
    const geo = accToGeo(acc);
    if (!geo) continue;
    disposables.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.name = nm;
    m.castShadow = cast;
    m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
  }

  // 4. Sunlit Chengdu Lakeside Glamping Canopies (天幕帐篷)
  const canopyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.82,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const canopyPoleMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3a3f46),
    vertexColors: true,
    roughness: 0.6,
    metalness: 0.35,
  });
  disposables.push(canopyMat, canopyPoleMat);

  if (park.canopies.length > 0) {
    const cGeo = createButterflyCanopyGeo();
    const pGeo = createCanopyPolesGeo();
    disposables.push(cGeo, pGeo);

    const cInst = new THREE.InstancedMesh(cGeo, canopyMat, park.canopies.length);
    const pInst = new THREE.InstancedMesh(pGeo, canopyPoleMat, park.canopies.length);
    cInst.name = 'park_glamping_canopies';
    pInst.name = 'park_canopy_poles';
    cInst.castShadow = true;
    cInst.receiveShadow = true;
    cInst.frustumCulled = false;
    pInst.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    const paletteHex = [0xf6f3ea, 0xeae2cd, 0xd8e3cc, 0xe0d19a]; // alabaster cream, warm sand, soft sage-linen, golden ochre

    park.canopies.forEach(([x, z, rotY, sc, style], i) => {
      dummy.position.set(x, 0.06, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      cInst.setMatrixAt(i, dummy.matrix);
      pInst.setMatrixAt(i, dummy.matrix);
      col.setHex(paletteHex[style % paletteHex.length]);
      cInst.setColorAt(i, col);
    });
    cInst.instanceMatrix.needsUpdate = true;
    if (cInst.instanceColor) cInst.instanceColor.needsUpdate = true;
    pInst.instanceMatrix.needsUpdate = true;
    group.add(cInst, pInst);
  }

  // 5. Lush Waterfront Reed Marshes (芦苇荡)
  const reedMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
  });
  disposables.push(reedMat);

  if (park.reeds.length > 0) {
    const reedGeo = createReedClusterGeo();
    disposables.push(reedGeo);
    const inst = new THREE.InstancedMesh(reedGeo, reedMat, park.reeds.length);
    inst.name = 'park_waterfront_reeds';
    inst.frustumCulled = false;
    inst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    park.reeds.forEach(([x, z, sc], i) => {
      dummy.position.set(x, WATER_LEVEL_Y - 0.14, z);
      dummy.rotation.set(0, (i * 2.39996) % 6.283, 0);
      dummy.scale.set(sc, sc * (0.85 + ((i * 19) % 7) * 0.05), sc);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      const golden = i % 3 === 0;
      const h = golden ? 0.145 + ((i * 7) % 5) * 0.008 : 0.365 + ((i * 11) % 6) * 0.010;
      const s = golden ? 0.42 : 0.34;
      const l = golden ? 0.50 + ((i * 13) % 5) * 0.024 : 0.31 + ((i * 17) % 5) * 0.022;
      col.setHSL(h, s, l, THREE.SRGBColorSpace);
      inst.setColorAt(i, col);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  // 6. Iconic Chengdu Pink Muhly Grass, Golden Cosmos, Lavender & Crimson Salvia Flower Ribbons
  const flowerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
  });
  disposables.push(flowerMat);

  if (park.flowers.length > 0) {
    const fGeo = createFlowerTuftGeo();
    disposables.push(fGeo);
    const inst = new THREE.InstancedMesh(fGeo, flowerMat, park.flowers.length);
    inst.name = 'park_muhly_and_flowers';
    inst.frustumCulled = false;
    inst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    park.flowers.forEach(([x, z, sc, pal], i) => {
      dummy.position.set(x, 0.05, z);
      dummy.rotation.set(0, (i * 1.91) % 6.283, 0);
      dummy.scale.set(sc, sc * 0.88, sc);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      if (pal === 0) {
        // Silvery sage-olive ornamental meadow grass tufts
        col.setHSL(0.275 + ((i * 7) % 6) * 0.008, 0.28 + ((i * 11) % 4) * 0.025, 0.54 + ((i * 13) % 5) * 0.022, THREE.SRGBColorSpace);
      } else if (pal === 1) {
        // Sunlit wild-oat golden ochre meadow grass
        col.setHSL(0.142 + ((i * 5) % 6) * 0.007, 0.44 + ((i * 9) % 4) * 0.028, 0.54 + ((i * 17) % 4) * 0.022, THREE.SRGBColorSpace);
      } else if (pal === 2) {
        // Coastal blue-sage / mist-teal sedge drifts
        col.setHSL(0.445 + ((i * 7) % 5) * 0.012, 0.26 + ((i * 13) % 4) * 0.025, 0.44 + ((i * 11) % 5) * 0.024, THREE.SRGBColorSpace);
      } else {
        // Warm pale cream-wheat & dry meadow sedge accents
        col.setHSL(0.125 + ((i * 5) % 5) * 0.008, 0.26, 0.64 + ((i * 11) % 4) * 0.022, THREE.SRGBColorSpace);
      }
      inst.setColorAt(i, col);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  // 6B. Floating Water-Lily / Lotus Pads & Delicate Pink Blooms + Natural Granite Lakeside Boulders
  const lotusLeafMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x285c48),
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.05,
  });
  const lotusBloomMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xefe6da),
    vertexColors: true,
    roughness: 0.76,
  });
  const boulderMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x9ca4ab),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.04,
  });
  disposables.push(lotusLeafMat, lotusBloomMat, boulderMat);

  if (park.lotusPads && park.lotusPads.length > 0) {
    const lGeo = createLotusPadsGeo();
    const bGeo = createLotusBloomGeo();
    disposables.push(lGeo, bGeo);
    const lInst = new THREE.InstancedMesh(lGeo, lotusLeafMat, park.lotusPads.length);
    const bInst = new THREE.InstancedMesh(bGeo, lotusBloomMat, park.lotusPads.length);
    lInst.name = 'park_lotus_pads';
    bInst.name = 'park_lotus_blooms';
    lInst.frustumCulled = false;
    bInst.frustumCulled = false;

    const d = new THREE.Object3D();
    park.lotusPads.forEach(([x, z, sc], i) => {
      d.position.set(x, WATER_LEVEL_Y + 0.03, z);
      d.rotation.set(0, (i * 2.13) % 6.283, 0);
      d.scale.set(sc, sc, sc);
      d.updateMatrix();
      lInst.setMatrixAt(i, d.matrix);
      bInst.setMatrixAt(i, d.matrix);
    });
    lInst.instanceMatrix.needsUpdate = true;
    bInst.instanceMatrix.needsUpdate = true;
    group.add(lInst, bInst);
  }

  if (park.boulders && park.boulders.length > 0) {
    const rGeo = createBoulderGeo();
    disposables.push(rGeo);
    const rInst = new THREE.InstancedMesh(rGeo, boulderMat, park.boulders.length);
    rInst.name = 'park_lakeside_boulders';
    rInst.receiveShadow = true;
    rInst.frustumCulled = false;
    const d = new THREE.Object3D();
    const col = new THREE.Color();
    park.boulders.forEach(([x, z, sc, rotY], i) => {
      d.position.set(x, WATER_LEVEL_Y - 0.08, z);
      d.rotation.set(0, rotY, 0);
      d.scale.set(sc, sc * 0.85, sc * 0.9);
      d.updateMatrix();
      rInst.setMatrixAt(i, d.matrix);
      const v = 0.56 + ((i * 13) % 7) * 0.04;
      col.setRGB(v, v * 0.99, v * 0.96);
      rInst.setColorAt(i, col);
    });
    rInst.instanceMatrix.needsUpdate = true;
    if (rInst.instanceColor) rInst.instanceColor.needsUpdate = true;
    group.add(rInst);
  }

  // 6C. 14 Graceful Animated White Sailboats & 10 Colorful Kayaks on Xinglong Lake!
  const hullMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf4f6f8),
    vertexColors: true,
    roughness: 0.42,
    metalness: 0.12,
  });
  const sailMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfffdf8),
    roughness: 0.65,
    metalness: 0.0,
    side: THREE.DoubleSide,
  });
  const kayakMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.42,
    metalness: 0.08,
  });
  disposables.push(hullMat, sailMat, kayakMat);

  let sailHullInst: THREE.InstancedMesh | null = null;
  let sailCanvasInst: THREE.InstancedMesh | null = null;
  const sailboatsData = park.sailboats ?? [];
  if (sailboatsData.length > 0) {
    const hGeo = createSailboatHullGeo();
    const sGeo = createSailboatSailsGeo();
    disposables.push(hGeo, sGeo);
    sailHullInst = new THREE.InstancedMesh(hGeo, hullMat, sailboatsData.length);
    sailCanvasInst = new THREE.InstancedMesh(sGeo, sailMat, sailboatsData.length);
    sailHullInst.name = 'lake_sailboats_hulls';
    sailCanvasInst.name = 'lake_sailboats_sails';
    sailHullInst.castShadow = true;
    sailCanvasInst.castShadow = true;
    sailHullInst.frustumCulled = false;
    sailCanvasInst.frustumCulled = false;
    group.add(sailHullInst, sailCanvasInst);
  }

  let kayakInst: THREE.InstancedMesh | null = null;
  const kayaksData = park.kayaks ?? [];
  if (kayaksData.length > 0) {
    const kGeo = createKayakGeo();
    disposables.push(kGeo);
    kayakInst = new THREE.InstancedMesh(kGeo, kayakMat, kayaksData.length);
    kayakInst.name = 'lake_kayaks';
    kayakInst.frustumCulled = false;
    const col = new THREE.Color();
    const kayakHex = [0xd4b24c, 0xf0ece0, 0x367586, 0xc48b58];
    kayaksData.forEach(([, , , cIdx], i) => {
      col.setHex(kayakHex[cIdx % kayakHex.length]);
      kayakInst!.setColorAt(i, col);
    });
    if (kayakInst.instanceColor) kayakInst.instanceColor.needsUpdate = true;
    group.add(kayakInst);
  }

  // 7. Real 20 OSM Sports Courts & Running Track
  const courtMats: Record<string, THREE.MeshStandardMaterial> = {
    running: new THREE.MeshStandardMaterial({ color: 0xc4935e, roughness: 0.86, metalness: 0.02 }),
    soccer: new THREE.MeshStandardMaterial({
      color: 0xa8c97c,
      roughness: 0.90,
      metalness: 0.0,
      map: texLib?.turfGarden.map ?? null,
      normalMap: texLib?.turfGarden.normalMap ?? null,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: texLib?.turfGarden.roughnessMap ?? null,
    }),
    basketball: new THREE.MeshStandardMaterial({ color: 0x3b6e7f, roughness: 0.82, metalness: 0.04 }),
    tennis: new THREE.MeshStandardMaterial({ color: 0x3a6d5d, roughness: 0.84, metalness: 0.04 }),
    badminton: new THREE.MeshStandardMaterial({ color: 0x487c6f, roughness: 0.84, metalness: 0.04 }),
  };
  Object.values(courtMats).forEach((m) => disposables.push(m));

  for (const sc of park.sportsCourts) {
    const y = sc.sport === 'running' ? 0.075 : 0.105;
    const g = buildFlatPolygonGeo(sc.pts, null, y, sc.sport === 'soccer' ? 1.0 : 0.08);
    if (!g) continue;
    disposables.push(g);
    const mat = courtMats[sc.sport] ?? courtMats.basketball;
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
  }

  // 8. Architectural Lakeside Greenway Lamp Posts
  const lampPoleMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3a4048),
    vertexColors: true,
    roughness: 0.55,
    metalness: 0.45,
  });
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfff6e5),
    roughness: 0.25,
    metalness: 0.05,
    emissive: new THREE.Color(0xffc96b),
    emissiveIntensity: 0.12,
  });
  disposables.push(lampPoleMat, lampHeadMat);

  if (park.lamps.length > 0) {
    const poleGeo = createLampPostGeo();
    const headGeo = createLampHeadGeo();
    disposables.push(poleGeo, headGeo);

    const poleInst = new THREE.InstancedMesh(poleGeo, lampPoleMat, park.lamps.length);
    const headInst = new THREE.InstancedMesh(headGeo, lampHeadMat, park.lamps.length);
    poleInst.name = 'park_lamp_poles';
    headInst.name = 'park_lamp_heads';
    poleInst.frustumCulled = false;
    headInst.frustumCulled = false;

    const dummy = new THREE.Object3D();
    park.lamps.forEach(([x, z, rotY], i) => {
      dummy.position.set(x, 0.05, z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poleInst.setMatrixAt(i, dummy.matrix);
      headInst.setMatrixAt(i, dummy.matrix);
    });
    poleInst.instanceMatrix.needsUpdate = true;
    headInst.instanceMatrix.needsUpdate = true;
    group.add(poleInst, headInst);
  }

  const animDummy = new THREE.Object3D();
  const updateAnimation = (timeSec: number) => {
    if (sailHullInst && sailCanvasInst) {
      for (let i = 0; i < sailboatsData.length; i++) {
        const [cx, cz, rx, rz, phase, speed] = sailboatsData[i];
        const ang = phase + timeSec * speed;
        const x = cx + Math.cos(ang) * rx;
        const z = cz + Math.sin(ang) * rz;
        // Tangent heading along ellipse
        const vx = -Math.sin(ang) * rx;
        const vz = Math.cos(ang) * rz;
        const yaw = Math.atan2(vx, vz);
        const bobY = WATER_LEVEL_Y + 0.06 + Math.sin(timeSec * 1.4 + i * 1.3) * 0.07;
        const heel = Math.sin(timeSec * 0.8 + i) * 0.05 + 0.07;

        animDummy.position.set(x, bobY, z);
        animDummy.rotation.set(0, yaw, heel);
        animDummy.scale.set(1.15, 1.15, 1.15);
        animDummy.updateMatrix();
        sailHullInst.setMatrixAt(i, animDummy.matrix);
        sailCanvasInst.setMatrixAt(i, animDummy.matrix);
      }
      sailHullInst.instanceMatrix.needsUpdate = true;
      sailCanvasInst.instanceMatrix.needsUpdate = true;
    }

    if (kayakInst) {
      for (let i = 0; i < kayaksData.length; i++) {
        const [kx, kz, rotY] = kayaksData[i];
        const driftX = kx + Math.sin(timeSec * 0.16 + i * 2.1) * 8.5;
        const driftZ = kz + Math.cos(timeSec * 0.13 + i * 1.7) * 6.5;
        const yaw = rotY + Math.sin(timeSec * 0.22 + i) * 0.35;
        animDummy.position.set(driftX, WATER_LEVEL_Y + 0.02 + Math.sin(timeSec * 1.9 + i) * 0.04, driftZ);
        animDummy.rotation.set(0, yaw, 0);
        animDummy.scale.set(1, 1, 1);
        animDummy.updateMatrix();
        kayakInst.setMatrixAt(i, animDummy.matrix);
      }
      kayakInst.instanceMatrix.needsUpdate = true;
    }
  };
  updateAnimation(0);

  const dayTint = new THREE.Color(0xffffff);
  const sunsetTint = new THREE.Color(0xffdec2);
  const nightTint = new THREE.Color(0x465868);

  let baseTurfVisible = true;

  return {
    group,
    setGroundTurfVisible(visible: boolean) {
      turfGroup.visible = visible && baseTurfVisible;
    },
    updateAnimation,
    updateTheme(solar: SolarState, basemap: BasemapMode) {
      const g = solar.nightGlow;
      const isDark = basemap === 'dark' || solar.isDarkTheme;
      const goldenW = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 16) * (1 - g);

      baseTurfVisible = basemap !== 'satellite';
      turfGroup.visible = baseTurfVisible;
      parkTurf.updateTheme(solar, basemap);

      stoneTrailMat.color.setHex(basemap === 'dark' ? 0x333e4c : isDark ? 0x6a717a : 0xdcd6c4);
      teakMat.color.setHex(basemap === 'dark' ? 0x4b3b2c : isDark ? 0x7e6248 : 0xc6a379);
      whiteSteelMat.color.setHex(basemap === 'dark' ? 0x566474 : isDark ? 0x9aa6b4 : 0xf4f5f2);
      trackRedMat.color.setHex(basemap === 'dark' ? 0x4b3826 : isDark ? 0x72563c : 0xc2935c);
      pitchLightMat.color.setHex(basemap === 'dark' ? 0x2c462e : isDark ? 0x4e6c44 : 0xb8d48c);
      pitchDarkMat.color.setHex(basemap === 'dark' ? 0x223925 : isDark ? 0x3e5938 : 0x96b86e);
      courtLineMat.color.setHex(basemap === 'dark' ? 0x6f7e8e : isDark ? 0xaab4c0 : 0xf6f6f0);
      cafeGlassMat.emissiveIntensity = 0.10 + g * 2.4 + goldenW * 0.65;

      const envTint =
        g > 0.35
          ? dayTint.clone().lerp(nightTint, g * 0.88)
          : dayTint.clone().lerp(sunsetTint, goldenW * 0.42);
      reedMat.color.copy(envTint);
      flowerMat.color.copy(envTint);
      canopyMat.color.copy(envTint);
      sailMat.color.copy(envTint);

      lampHeadMat.emissiveIntensity = 0.10 + g * 3.4 + goldenW * 0.65;
    },
    dispose() {
      parkTurf.dispose();
      ownedShoreMap?.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
