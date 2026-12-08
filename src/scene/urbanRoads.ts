import * as THREE from 'three';
import type { BasemapMode, RoadscapeData, SolarState, XinglongGeoBundle } from '../geo/types';
import type { ArchitecturalTextureLibrary } from './textures';
import { isInsideUnicornCorePlot } from './unicornLandscape';

export interface UrbanRoadscapeSystem {
  group: THREE.Group;
  setFlatRoadsVisible: (visible: boolean) => void;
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

/**
 * Emits a smooth, continuous mitered +Y upward road ribbon with exact UV alignment:
 * u in [0..1] strictly across road width (curb -> shoulder -> asphalt -> lane dashes -> curb)
 * v = arcLength / tileLenM continuously along curves with zero segment seams!
 */
function emitRoadPolylineRibbon(
  acc: MeshAcc,
  pts: [number, number][],
  width: number,
  y: number,
  tileLenM: number,
): void {
  if (pts.length < 2) return;
  const hw = width * 0.5;
  const n = pts.length;
  const left: [number, number, number][] = [];
  const right: [number, number, number][] = [];
  const arcV: number[] = [0];

  for (let i = 0; i < n; i++) {
    const [px, pz] = pts[i];
    if (i > 0) {
      arcV.push(arcV[i - 1] + Math.hypot(px - pts[i - 1][0], pz - pts[i - 1][1]) / tileLenM);
    }

    let r0x = 0, r0z = 0, hasPrev = false;
    let r1x = 0, r1z = 0, hasNext = false;
    if (i > 0) {
      const dx = px - pts[i - 1][0];
      const dz = pz - pts[i - 1][1];
      const l = Math.hypot(dx, dz);
      if (l > 1e-4) {
        r0x = -dz / l;
        r0z = dx / l;
        hasPrev = true;
      }
    }
    if (i < n - 1) {
      const dx = pts[i + 1][0] - px;
      const dz = pts[i + 1][1] - pz;
      const l = Math.hypot(dx, dz);
      if (l > 1e-4) {
        r1x = -dz / l;
        r1z = dx / l;
        hasNext = true;
      }
    }

    let rx = 1, rz = 0, scale = 1.0;
    if (hasPrev && hasNext) {
      const mx = r0x + r1x;
      const mz = r0z + r1z;
      const ml = Math.hypot(mx, mz);
      if (ml > 1e-3) {
        rx = mx / ml;
        rz = mz / ml;
        const dot = Math.max(0.45, rx * r0x + rz * r0z);
        scale = Math.min(1.45, 1 / dot);
      } else {
        rx = r0x;
        rz = r0z;
      }
    } else if (hasNext) {
      rx = r1x;
      rz = r1z;
    } else if (hasPrev) {
      rx = r0x;
      rz = r0z;
    }

    const off = hw * scale;
    left.push([px - rx * off, y, pz - rz * off]);
    right.push([px + rx * off, y, pz + rz * off]);
  }

  for (let i = 0; i < n - 1; i++) {
    const a = left[i];
    const b = right[i];
    const c = right[i + 1];
    const d = left[i + 1];
    const v0 = arcV[i];
    const v1 = arcV[i + 1];
    // CCW in XZ -> strictly +Y upward normal!
    acc.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let k = 0; k < 6; k++) acc.norm.push(0, 1, 0);
    acc.uv.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1);
  }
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

function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const nonIdx = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let total = 0;
  for (const g of nonIdx) total += g.getAttribute('position').count;
  const pos = new Float32Array(total * 3);
  const norm = new Float32Array(total * 3);
  let off = 0;
  for (const g of nonIdx) {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos[off * 3] = p.getX(i);
      pos[off * 3 + 1] = p.getY(i);
      pos[off * 3 + 2] = p.getZ(i);
      norm[off * 3] = n.getX(i);
      norm[off * 3 + 1] = n.getY(i);
      norm[off * 3 + 2] = n.getZ(i);
      off++;
    }
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  return out;
}

// Sculpted sleek modern sedan/SUV car body (local +Z = forward)
function createCarBodyGeo(): THREE.BufferGeometry {
  const chassis = new THREE.BoxGeometry(1.88, 0.72, 4.45);
  chassis.translate(0, 0.56, 0);
  const hood = new THREE.BoxGeometry(1.76, 0.20, 1.35);
  hood.translate(0, 0.96, 1.35);
  return mergeGeos([chassis, hood]);
}

function createCarCabinGeo(): THREE.BufferGeometry {
  const cabin = new THREE.BoxGeometry(1.64, 0.58, 2.25);
  cabin.translate(0, 1.18, -0.18);
  return cabin;
}

function createHeadlightsGeo(): THREE.BufferGeometry {
  const l = new THREE.BoxGeometry(0.42, 0.18, 0.14);
  l.translate(-0.62, 0.68, 2.24);
  const r = new THREE.BoxGeometry(0.42, 0.18, 0.14);
  r.translate(0.62, 0.68, 2.24);
  return mergeGeos([l, r]);
}

function createTaillightsGeo(): THREE.BufferGeometry {
  const bar = new THREE.BoxGeometry(1.56, 0.16, 0.14);
  bar.translate(0, 0.72, -2.24);
  return bar;
}

// Sleek municipal boulevard streetlight (7.6 m tall, arm leaning along +Z toward roadway)
function createStreetlightPoleGeo(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.08, 0.15, 7.6, 6);
  pole.translate(0, 3.8, 0);
  const arm = new THREE.BoxGeometry(0.11, 0.12, 1.85);
  arm.translate(0, 7.52, 0.85);
  const plinth = new THREE.CylinderGeometry(0.24, 0.30, 0.45, 6);
  plinth.translate(0, 0.225, 0);
  return mergeGeos([pole, arm, plinth]);
}

function createStreetlightHeadGeo(): THREE.BufferGeometry {
  const head = new THREE.BoxGeometry(0.36, 0.14, 0.78);
  head.translate(0, 7.42, 1.65);
  return head;
}

interface TrafficCarAgent {
  pathIdx: number;
  dir: 1 | -1;
  laneOffset: number;
  speed: number;
  phaseDist: number;
  totalLen: number;
}

const CAR_PALETTE = [
  0xf2f4f7, // Pearl white
  0xc8d0da, // Champagne silver
  0x2c3440, // Obsidian charcoal
  0x486280, // Slate steel blue
  0xd8cfc2, // Warm titanium sand
  0x9a3a3a, // Deep ruby red
  0x3c5a52, // British racing jade
];

/**
 * Brings all public avenues and compound roads to life:
 * - Crisp white intersection zebra crosswalks across major avenues
 * - ~480 sleek municipal boulevard streetlights illuminating roadways at dusk & night
 * - Minimalist architectural compound entrance gate canopies (小区大门门楼)
 * - ~550 neatly parked cars inside compound parking lanes
 * - ~260 animated multi-color 3D sedans/SUVs smoothly flowing along real OSM avenues
 *   with glowing headlights & red taillights!
 */
export function createUrbanRoadscape(
  bundle: XinglongGeoBundle,
  texLib: ArchitecturalTextureLibrary | null,
): UrbanRoadscapeSystem | null {
  const rs: RoadscapeData | undefined = bundle.roadscape;
  if (!rs) return null;

  const group = new THREE.Group();
  group.name = 'xinglong_urban_roadscape';
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  // 0. Real OSM Textured PBR Paved Public Avenues & Streets (hidden automatically on Satellite basemap!)
  const publicRoadsGroup = new THREE.Group();
  publicRoadsGroup.name = 'public_paved_roads_3d';
  const avenueAcc = makeAcc();
  const streetAcc = makeAcc();
  for (const pr of rs.publicRoads ?? []) {
    const baseY = pr.bridge ? 0.22 : 0.050;
    const y = baseY + (4 - Math.min(4, Math.max(0, pr.cls))) * 0.004;
    if (pr.cls <= 2) {
      emitRoadPolylineRibbon(avenueAcc, pr.pts, pr.width, y, 18.0);
    } else {
      emitRoadPolylineRibbon(streetAcc, pr.pts, pr.width, y, 14.0);
    }
  }

  const avenueMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xcfd6de),
    roughness: 0.94,
    metalness: 0.06,
    map: texLib?.roadAvenue.map ?? null,
    normalMap: texLib?.roadAvenue.normalMap ?? null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: texLib?.roadAvenue.roughnessMap ?? null,
    envMapIntensity: 0.85,
  });
  const streetMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xd6dde5),
    roughness: 0.94,
    metalness: 0.05,
    map: texLib?.roadStreet.map ?? null,
    normalMap: texLib?.roadStreet.normalMap ?? null,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughnessMap: texLib?.roadStreet.roughnessMap ?? null,
    envMapIntensity: 0.80,
  });
  disposables.push(avenueMat, streetMat);

  for (const [acc, mat, nm] of [
    [avenueAcc, avenueMat, 'public_roads_avenues_pbr'],
    [streetAcc, streetMat, 'public_roads_streets_pbr'],
  ] as const) {
    const geo = accToGeo(acc);
    if (!geo) continue;
    disposables.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.name = nm;
    m.receiveShadow = true;
    m.frustumCulled = false;
    publicRoadsGroup.add(m);
  }
  group.add(publicRoadsGroup);

  // 1. Intersection Zebra Crosswalks (1 merged mesh)
  const crossAcc = makeAcc();
  for (const [cx, cz, rotY, width] of rs.crosswalks) {
    const stripeCount = Math.max(4, Math.floor(width / 1.15));
    const span = (stripeCount - 1) * 1.15;
    for (let i = 0; i < stripeCount; i++) {
      const lx = -span * 0.5 + i * 1.15;
      emitOrientedBox(crossAcc, cx, cz, rotY, lx, 0.125, 0, 0.52, 0.02, 3.2);
    }
  }
  const crossMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf6f8fb),
    roughness: 0.78,
    metalness: 0.0,
  });
  disposables.push(crossMat);
  const crossGeo = accToGeo(crossAcc);
  if (crossGeo) {
    disposables.push(crossGeo);
    const m = new THREE.Mesh(crossGeo, crossMat);
    m.name = 'road_zebra_crosswalks';
    m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
  }

  // 2. Compound Entry Gatehouse Canopies (小区大门门楼 — stone piers + bronze canopy + warm night soffit!)
  const gateStoneAcc = makeAcc();
  const gateDarkAcc = makeAcc();
  const gateGlowAcc = makeAcc();
  for (const [gx, gz, rotY, width] of rs.gateArches) {
    if (isInsideUnicornCorePlot(gx, gz)) continue;
    const halfW = width * 0.5;
    // Left & right architectural stone entrance piers
    emitOrientedBox(gateStoneAcc, gx, gz, rotY, -halfW - 0.55, 0.06, 0, 1.1, 3.9, 1.45);
    emitOrientedBox(gateStoneAcc, gx, gz, rotY, halfW + 0.55, 0.06, 0, 1.1, 3.9, 1.45);
    // Security guard kiosk wing attached to right pier
    emitOrientedBox(gateDarkAcc, gx, gz, rotY, halfW + 1.45, 0.06, 0, 1.5, 3.2, 2.2);
    // Cantilevered overhanging architectural bronze/pearl canopy spanning the entrance drive
    emitOrientedBox(gateDarkAcc, gx, gz, rotY, 0, 3.9, 0, width + 3.4, 0.48, 2.75);
    emitOrientedBox(gateStoneAcc, gx, gz, rotY, 0, 4.38, 0, width + 3.1, 0.18, 2.55);
    // Subtle warm linear entrance accent strip
    emitOrientedBox(gateGlowAcc, gx, gz, rotY, 0, 3.82, 0, width + 0.4, 0.10, 0.35);
  }

  const gateStoneMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xeae6dc),
    roughness: 0.84,
    metalness: 0.04,
    map: texLib?.stoneLight.map ?? null,
  });
  const gateDarkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x3a434e),
    roughness: 0.56,
    metalness: 0.38,
  });
  const gateGlowMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfff4dc),
    emissive: new THREE.Color(0xffc766),
    emissiveIntensity: 0.18,
    roughness: 0.3,
  });
  disposables.push(gateStoneMat, gateDarkMat, gateGlowMat);

  const compoundPropsGroup = new THREE.Group();
  compoundPropsGroup.name = 'compound_props_3d';
  group.add(compoundPropsGroup);

  for (const [acc, mat, nm, cast] of [
    [gateStoneAcc, gateStoneMat, 'compound_gate_piers', true],
    [gateDarkAcc, gateDarkMat, 'compound_gate_canopies', true],
    [gateGlowAcc, gateGlowMat, 'compound_gate_glow', false],
  ] as const) {
    const g = accToGeo(acc);
    if (!g) continue;
    disposables.push(g);
    const m = new THREE.Mesh(g, mat);
    m.name = nm;
    m.castShadow = cast;
    m.receiveShadow = true;
    m.frustumCulled = false;
    compoundPropsGroup.add(m);
  }

  // 3. Municipal Boulevard Streetlights (2 InstancedMesh draw calls)
  const poleMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x6e7884),
    roughness: 0.52,
    metalness: 0.52,
  });
  const headMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf8fbff),
    emissive: new THREE.Color(0xffd78a),
    emissiveIntensity: 0.12,
    roughness: 0.25,
  });
  disposables.push(poleMat, headMat);

  if (rs.streetlights.length > 0) {
    const pGeo = createStreetlightPoleGeo();
    const hGeo = createStreetlightHeadGeo();
    disposables.push(pGeo, hGeo);

    // Count total instances (dualArm adds a 180-deg paired arm)
    const entries: [number, number, number][] = [];
    for (const [x, z, rotY, dual] of rs.streetlights) {
      entries.push([x, z, rotY]);
      if (dual) entries.push([x, z, rotY + Math.PI]);
    }
    const pInst = new THREE.InstancedMesh(pGeo, poleMat, entries.length);
    const hInst = new THREE.InstancedMesh(hGeo, headMat, entries.length);
    pInst.name = 'avenue_streetlight_poles';
    hInst.name = 'avenue_streetlight_heads';
    pInst.frustumCulled = false;
    hInst.frustumCulled = false;

    const d = new THREE.Object3D();
    entries.forEach(([x, z, rotY], i) => {
      d.position.set(x, 0.05, z);
      d.rotation.set(0, rotY, 0);
      d.scale.set(1, 1, 1);
      d.updateMatrix();
      pInst.setMatrixAt(i, d.matrix);
      hInst.setMatrixAt(i, d.matrix);
    });
    pInst.instanceMatrix.needsUpdate = true;
    hInst.instanceMatrix.needsUpdate = true;
    group.add(pInst, hInst);
  }

  // 4. Shared Car Geometries & Materials (Parked Compound Cars + Animated Flowing Avenue Traffic!)
  const carBodyGeo = createCarBodyGeo();
  const carCabinGeo = createCarCabinGeo();
  const carHeadGeo = createHeadlightsGeo();
  const carTailGeo = createTaillightsGeo();
  disposables.push(carBodyGeo, carCabinGeo, carHeadGeo, carTailGeo);

  const carBodyMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.34,
    metalness: 0.42,
  });
  const carCabinMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x283646),
    roughness: 0.16,
    metalness: 0.65,
  });
  const carHeadMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfffbe6),
    emissive: new THREE.Color(0xfff0c2),
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });
  const carTailMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xcc2424),
    emissive: new THREE.Color(0xff2c2c),
    emissiveIntensity: 0.35,
    roughness: 0.2,
  });
  disposables.push(carBodyMat, carCabinMat, carHeadMat, carTailMat);

  // 4A. Neatly Parked Cars inside Compound Internal Roads
  if (rs.parkedCars.length > 0) {
    const bodyInst = new THREE.InstancedMesh(carBodyGeo, carBodyMat, rs.parkedCars.length);
    const cabinInst = new THREE.InstancedMesh(carCabinGeo, carCabinMat, rs.parkedCars.length);
    bodyInst.name = 'compound_parked_cars';
    cabinInst.name = 'compound_parked_cabins';
    bodyInst.castShadow = true;
    bodyInst.receiveShadow = true;
    bodyInst.frustumCulled = false;
    cabinInst.frustumCulled = false;

    const d = new THREE.Object3D();
    const col = new THREE.Color();
    rs.parkedCars.forEach(([x, z, rotY, colorIdx], i) => {
      d.position.set(x, 0.10, z);
      d.rotation.set(0, rotY, 0);
      d.scale.set(0.95, 0.95, 0.95);
      d.updateMatrix();
      bodyInst.setMatrixAt(i, d.matrix);
      cabinInst.setMatrixAt(i, d.matrix);
      col.setHex(CAR_PALETTE[colorIdx % CAR_PALETTE.length]);
      bodyInst.setColorAt(i, col);
    });
    bodyInst.instanceMatrix.needsUpdate = true;
    if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true;
    cabinInst.instanceMatrix.needsUpdate = true;
    compoundPropsGroup.add(bodyInst, cabinInst);
  }

  // 4B. Animated Flowing 3D Traffic (~260 Sleek Sedans/SUVs Cruising Real OSM Avenues!)
  const compiledPaths = rs.trafficPaths
    .map((tp) => {
      const cumLens: number[] = [0];
      let total = 0;
      for (let i = 0; i < tp.pts.length - 1; i++) {
        total += Math.hypot(tp.pts[i + 1][0] - tp.pts[i][0], tp.pts[i + 1][1] - tp.pts[i][1]);
        cumLens.push(total);
      }
      return { ...tp, cumLens, total };
    })
    .filter((p) => p.total >= 130);

  const agents: TrafficCarAgent[] = [];
  const MAX_TRAFFIC_CARS = 260;
  let carSeed = 1337;
  const rnd = () => {
    carSeed = (carSeed * 1664525 + 1013904223) >>> 0;
    return carSeed / 4294967296;
  };

  // Proportional car allocation along longer avenues so major arteries (Tianfu Ave, Zizhou Ave, Kexuecheng Rd, Lakeside Rd) feel smoothly alive!
  const totalRoadLen = compiledPaths.reduce((s, p) => s + p.total, 0) || 1;
  for (let pi = 0; pi < compiledPaths.length && agents.length < MAX_TRAFFIC_CARS; pi++) {
    const p = compiledPaths[pi];
    const count = Math.max(1, Math.min(12, Math.round((p.total / totalRoadLen) * MAX_TRAFFIC_CARS)));
    for (let k = 0; k < count && agents.length < MAX_TRAFFIC_CARS; k++) {
      const dir: 1 | -1 = k % 2 === 0 ? 1 : -1;
      agents.push({
        pathIdx: pi,
        dir,
        laneOffset: p.laneOffset * (0.85 + rnd() * 0.35),
        speed: p.speed * (0.82 + rnd() * 0.36),
        phaseDist: ((k + rnd() * 0.65) / count) * p.total,
        totalLen: p.total,
      });
    }
  }

  let trafficBody: THREE.InstancedMesh | null = null;
  let trafficCabin: THREE.InstancedMesh | null = null;
  let trafficHeads: THREE.InstancedMesh | null = null;
  let trafficTails: THREE.InstancedMesh | null = null;

  if (agents.length > 0) {
    trafficBody = new THREE.InstancedMesh(carBodyGeo, carBodyMat, agents.length);
    trafficCabin = new THREE.InstancedMesh(carCabinGeo, carCabinMat, agents.length);
    trafficHeads = new THREE.InstancedMesh(carHeadGeo, carHeadMat, agents.length);
    trafficTails = new THREE.InstancedMesh(carTailGeo, carTailMat, agents.length);
    trafficBody.name = 'avenue_traffic_bodies';
    trafficCabin.name = 'avenue_traffic_cabins';
    trafficHeads.name = 'avenue_traffic_headlights';
    trafficTails.name = 'avenue_traffic_taillights';
    trafficBody.castShadow = true;
    trafficBody.receiveShadow = true;
    trafficBody.frustumCulled = false;
    trafficCabin.frustumCulled = false;
    trafficHeads.frustumCulled = false;
    trafficTails.frustumCulled = false;

    const col = new THREE.Color();
    for (let i = 0; i < agents.length; i++) {
      col.setHex(CAR_PALETTE[Math.floor(rnd() * CAR_PALETTE.length)]);
      trafficBody.setColorAt(i, col);
    }
    if (trafficBody.instanceColor) trafficBody.instanceColor.needsUpdate = true;
    group.add(trafficBody, trafficCabin, trafficHeads, trafficTails);
  }

  const dummy = new THREE.Object3D();

  const updateAnimation = (timeSec: number) => {
    if (!trafficBody || !trafficCabin || !trafficHeads || !trafficTails) return;

    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      const p = compiledPaths[ag.pathIdx];
      let d = (ag.phaseDist + timeSec * ag.speed) % ag.totalLen;
      if (ag.dir < 0) d = ag.totalLen - d;

      // Locate segment cleanly via linear scan (paths average ~12 vertices)
      let seg = 0;
      const cl = p.cumLens;
      while (seg < cl.length - 2 && cl[seg + 1] < d) seg++;
      const segLen = Math.max(0.01, cl[seg + 1] - cl[seg]);
      const t = Math.max(0, Math.min(1, (d - cl[seg]) / segLen));

      const [ax, az] = p.pts[seg];
      const [bx, bz] = p.pts[seg + 1];
      let dx = bx - ax;
      let dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;

      // Right-hand China driving lane offset!
      const fwdX = dx * ag.dir;
      const fwdZ = dz * ag.dir;
      const rightX = -fwdZ;
      const rightZ = fwdX;

      const x = ax + (bx - ax) * t + rightX * ag.laneOffset;
      const z = az + (bz - az) * t + rightZ * ag.laneOffset;
      const yaw = Math.atan2(fwdX, fwdZ);

      dummy.position.set(x, 0.12, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();

      trafficBody.setMatrixAt(i, dummy.matrix);
      trafficCabin.setMatrixAt(i, dummy.matrix);
      trafficHeads.setMatrixAt(i, dummy.matrix);
      trafficTails.setMatrixAt(i, dummy.matrix);
    }

    trafficBody.instanceMatrix.needsUpdate = true;
    trafficCabin.instanceMatrix.needsUpdate = true;
    trafficHeads.instanceMatrix.needsUpdate = true;
    trafficTails.instanceMatrix.needsUpdate = true;
  };

  // Initialize starting frame positions immediately
  updateAnimation(0);

  let baseRoadsVisible = true;

  return {
    group,
    setFlatRoadsVisible(visible: boolean) {
      publicRoadsGroup.visible = visible && baseRoadsVisible;
    },
    updateAnimation,
    updateTheme(solar: SolarState, basemap: BasemapMode) {
      const g = solar.nightGlow;
      const isDark = basemap === 'dark' || solar.isDarkTheme;
      const goldenW = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 16) * (1 - g);

      baseRoadsVisible = basemap !== 'satellite';
      publicRoadsGroup.visible = baseRoadsVisible;
      compoundPropsGroup.visible = baseRoadsVisible;
      avenueMat.color.setHex(basemap === 'dark' ? 0x566475 : isDark ? 0x8a97a6 : 0xcfd6de);
      streetMat.color.setHex(basemap === 'dark' ? 0x5c6a7a : isDark ? 0x909dac : 0xd6dde5);

      crossMat.color.setHex(basemap === 'dark' ? 0x627082 : isDark ? 0x9aa6b5 : 0xf6f8fb);
      gateStoneMat.color.setHex(basemap === 'dark' ? 0x3b4654 : isDark ? 0x76808c : 0xeae6dc);
      gateDarkMat.color.setHex(basemap === 'dark' ? 0x222a34 : 0x3a434e);
      gateGlowMat.emissiveIntensity = 0.15 + g * 2.6 + goldenW * 0.6;
      headMat.emissiveIntensity = 0.12 + g * 3.8 + goldenW * 0.7;

      // Flowing traffic headlights & red taillights ignite dramatically from sunset through night!
      carHeadMat.emissiveIntensity = 0.25 + g * 4.5 + goldenW * 1.1;
      carTailMat.emissiveIntensity = 0.25 + g * 4.2 + goldenW * 0.9;
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
