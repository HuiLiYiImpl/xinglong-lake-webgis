import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type {
  BasemapMode,
  CompoundStyleId,
  ContextBuildingData,
  OsmBuildingData,
  SolarState,
  XinglongGeoBundle,
} from '../geo/types';
import { applyMetricBoxUVs, type ArchitecturalTextureLibrary } from './textures';
import { createLandShoreDistanceMap, createMasterplanTurfMaterial } from './turfMaterial';
import { createUrbanGreenbeltTurf } from './urbanGreenbeltTurf';
import { createDenseVegetation } from './vegetation';
import { createUrbanRoadscape } from './urbanRoads';
import { isInsideUnicornCorePlot } from './unicornLandscape';
import { WATER_LEVEL_Y } from './water';
import { createWaterfrontPark } from './waterfrontPark';

export interface ContextWorldSystem {
  group: THREE.Group;
  updateTheme: (solar: SolarState, basemap: BasemapMode) => void;
  updateAnimation: (timeSec: number) => void;
  setRaytraceMode: (enabled: boolean) => void;
  setVegetationVisible: (visible: boolean) => void;
  setReflectionPassMode: (inReflection: boolean) => void;
  setDepthPassMode: (inDepth: boolean) => void;
  setBloomPassMode: (inBloom: boolean) => void;
  dispose: () => void;
}

const COMPOUND_STYLES: CompoundStyleId[] = [
  'res_slab',
  'res_point',
  'res_garden',
  'tech_ribbon',
  'tech_stepped',
  'research_courtyard',
  'civic_terracotta',
];

function buildExtrudedPolygonMesh(
  ptsXZ: [number, number][],
  height: number,
  yBase: number,
): THREE.BufferGeometry | null {
  if (ptsXZ.length < 3) return null;
  const shape = new THREE.Shape();
  ptsXZ.forEach(([x, z], i) => {
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    steps: 1,
  });
  geo.rotateX(-Math.PI / 2);
  if (yBase !== 0) geo.translate(0, yBase, 0);
  applyMetricBoxUVs(geo, 1.0);
  return geo;
}

interface MeshAccumulator {
  pos: number[];
  norm: number[];
  uv: number[];
  col: number[];
}

function makeAcc(): MeshAccumulator {
  return { pos: [], norm: [], uv: [], col: [] };
}

function accToGeo(acc: MeshAccumulator, includeColors = false): THREE.BufferGeometry | null {
  if (acc.pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  if (includeColors && acc.col.length === acc.pos.length) {
    geo.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
  }
  return geo;
}

const WHITE_RGB: [number, number, number] = [1, 1, 1];

function pushQuad(
  acc: MeshAccumulator,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  n: [number, number, number],
  uLen: number,
  vLen: number,
  u0 = 0,
  v0 = 0,
  cBot: [number, number, number] = WHITE_RGB,
  cTop: [number, number, number] = cBot,
): void {
  acc.pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let k = 0; k < 6; k++) acc.norm.push(...n);
  const u1 = u0 + uLen;
  const v1 = v0 + vLen;
  acc.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  acc.col.push(...cBot, ...cBot, ...cTop, ...cBot, ...cTop, ...cTop);
}

function pushTri(
  acc: MeshAccumulator,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  n: [number, number, number],
  ua: [number, number],
  ub: [number, number],
  uc: [number, number],
  col: [number, number, number] = WHITE_RGB,
): void {
  acc.pos.push(...a, ...b, ...c);
  acc.norm.push(...n, ...n, ...n);
  acc.uv.push(...ua, ...ub, ...uc);
  acc.col.push(...col, ...col, ...col);
}

function buildingSeed(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function buildingTint(x: number, z: number): [number, number, number] {
  const s1 = buildingSeed(x, z);
  const s2 = buildingSeed(x * 1.7 + 31.3, z * 1.3 - 17.9);
  // Subtle ±4% luminance + ±1.5% warm/cool architectural stone/paint variation per building
  const lum = 0.955 + s1 * 0.08;
  const warm = (s2 - 0.5) * 0.03;
  return [
    Math.min(1.05, lum + warm),
    Math.min(1.05, lum + warm * 0.3),
    Math.min(1.05, lum - warm * 0.8),
  ];
}

function buildingUOff(x: number, z: number): number {
  return Math.floor(buildingSeed(x + 19.1, z - 43.7) * 16) * 3.25;
}

function wallColorAtY(tint: [number, number, number], y: number): [number, number, number] {
  // Subtle ground-contact ambient occlusion ramping smoothly from 0.88 at y=0 to 1.00 at y>=10m
  const ao = 0.88 + 0.12 * Math.min(1, Math.max(0, y / 10));
  return [tint[0] * ao, tint[1] * ao, tint[2] * ao];
}

/**
 * Emits an oriented architectural prism into wallAcc (4 vertical walls) and roofAcc (optional top cap)
 * with exact 1:1 world-meter UVs, per-building UV offset, and subtle ground-to-sky AO vertex colors.
 */
function emitBox(
  wallAcc: MeshAccumulator,
  roofAcc: MeshAccumulator | null,
  cx: number,
  cz: number,
  cos: number,
  sin: number,
  ox: number,
  oz: number,
  y0: number,
  w: number,
  d: number,
  h: number,
  tint: [number, number, number] = WHITE_RGB,
  uOff = 0,
): void {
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

  const cBot = wallColorAtY(tint, y0);
  const cTop = wallColorAtY(tint, y1);

  pushQuad(wallAcc, p00, p10, t10, t00, tn(0, 0, 1), w, h, uOff, 0, cBot, cTop);
  pushQuad(wallAcc, p10, p11, t11, t10, tn(1, 0, 0), d, h, uOff + w, 0, cBot, cTop);
  pushQuad(wallAcc, p11, p01, t01, t11, tn(0, 0, -1), w, h, uOff + w + d, 0, cBot, cTop);
  pushQuad(wallAcc, p01, p00, t00, t01, tn(-1, 0, 0), d, h, uOff + 2 * w + d, 0, cBot, cTop);
  if (roofAcc) {
    pushQuad(roofAcc, t00, t10, t11, t01, [0, 1, 0], w, d, (cx + ox) * 0.1, (cz + oz) * 0.1, tint, tint);
  }
}

function emitRoofQuad(
  roofAcc: MeshAccumulator,
  cx: number,
  cz: number,
  cos: number,
  sin: number,
  ox: number,
  oz: number,
  y: number,
  w: number,
  d: number,
  tint: [number, number, number],
): void {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const tx = (lx: number, lz: number): [number, number, number] => [
    cx + lx * cos + lz * sin,
    y,
    cz - lx * sin + lz * cos,
  ];
  pushQuad(
    roofAcc,
    tx(ox - hw, oz + hd),
    tx(ox + hw, oz + hd),
    tx(ox + hw, oz - hd),
    tx(ox - hw, oz - hd),
    [0, 1, 0],
    w,
    d,
    cx * 0.08 + ox,
    cz * 0.08 + oz,
    tint,
    tint,
  );
}

/**
 * Emits a crisp architectural perimeter parapet wall (女儿墙) enclosing a slightly recessed roof slab
 * so aerial & oblique views show realistic architectural depth instead of flat boxes.
 */
function emitParapetRoof(
  roofAcc: MeshAccumulator,
  trimAcc: MeshAccumulator,
  cx: number,
  cz: number,
  cos: number,
  sin: number,
  ox: number,
  oz: number,
  yTop: number,
  w: number,
  d: number,
  tint: [number, number, number],
  ph = 1.0,
  ptRaw = 0.58,
): void {
  const pt = Math.min(ptRaw, Math.min(w, d) * 0.09);
  const rec = 0.14;
  const innerW = Math.max(0.5, w - pt * 2);
  const innerD = Math.max(0.5, d - pt * 2);
  const deckY = yTop - rec;

  // Recessed main roof surface
  emitRoofQuad(roofAcc, cx, cz, cos, sin, ox, oz, deckY, innerW, innerD, tint);

  // 4 non-overlapping parapet coping walls (front, back, left, right)
  const rimH = ph + rec;
  emitBox(trimAcc, trimAcc, cx, cz, cos, sin, ox, oz + d * 0.5 - pt * 0.5, deckY, w, pt, rimH, tint);
  emitBox(trimAcc, trimAcc, cx, cz, cos, sin, ox, oz - d * 0.5 + pt * 0.5, deckY, w, pt, rimH, tint);
  emitBox(trimAcc, trimAcc, cx, cz, cos, sin, ox - w * 0.5 + pt * 0.5, oz, deckY, pt, innerD, rimH, tint);
  emitBox(trimAcc, trimAcc, cx, cz, cos, sin, ox + w * 0.5 - pt * 0.5, oz, deckY, pt, innerD, rimH, tint);
}

/**
 * Emits light architectural elevator/stair bulkhead + compact brushed-silver HVAC louver units on flat roofs.
 */
function emitRooftopEquip(
  trimAcc: MeshAccumulator,
  equipAcc: MeshAccumulator,
  roofMetalAcc: MeshAccumulator,
  cx: number,
  cz: number,
  cos: number,
  sin: number,
  ox: number,
  oz: number,
  yBase: number,
  bw: number,
  bd: number,
  seed: number,
  tint: [number, number, number],
): void {
  if (bw < 10 || bd < 9) return;
  const coreW = Math.min(11.0, Math.max(4.4, bw * 0.28));
  const coreD = Math.min(8.0, Math.max(4.0, bd * 0.34));
  const coreH = 2.4 + (seed % 0.4) * 2.2;
  const coreOffX = (seed - 0.5) * Math.max(0, bw - coreW - 6.0) * 0.35;
  emitBox(trimAcc, roofMetalAcc, cx, cz, cos, sin, ox + coreOffX, oz, yBase, coreW, coreD, coreH, tint);

  // 1–2 compact brushed-aluminum HVAC / chiller units beside core
  if (bw >= 16 && bd >= 11) {
    const unitW = Math.min(4.2, bw * 0.14);
    const unitD = Math.min(2.6, bd * 0.18);
    const side = seed > 0.5 ? 1 : -1;
    const ux = ox + coreOffX + side * (coreW * 0.5 + unitW * 0.5 + 1.6);
    if (Math.abs(ux - ox) + unitW * 0.5 < bw * 0.42) {
      emitBox(equipAcc, equipAcc, cx, cz, cos, sin, ux, oz - bd * 0.14, yBase, unitW, unitD, 1.45, tint);
      if (bd >= 15) {
        emitBox(equipAcc, equipAcc, cx, cz, cos, sin, ux, oz + bd * 0.14, yBase, unitW, unitD, 1.35, tint);
      }
    }
  }
}

interface BuildingAccumulators {
  wallAccs: Record<CompoundStyleId, MeshAccumulator>;
  podiumAcc: MeshAccumulator;
  trimLightAcc: MeshAccumulator;
  roofGravelAcc: MeshAccumulator;
  roofWarmAcc: MeshAccumulator;
  roofMetalAcc: MeshAccumulator;
  roofTerraAcc: MeshAccumulator;
  roofEquipAcc: MeshAccumulator;
  skylightAcc: MeshAccumulator;
  turfRoofAcc: MeshAccumulator;
}

function makeBuildingAccumulators(): BuildingAccumulators {
  return {
    wallAccs: {
      res_slab: makeAcc(),
      res_point: makeAcc(),
      res_garden: makeAcc(),
      tech_ribbon: makeAcc(),
      tech_stepped: makeAcc(),
      research_courtyard: makeAcc(),
      civic_terracotta: makeAcc(),
    },
    podiumAcc: makeAcc(),
    trimLightAcc: makeAcc(),
    roofGravelAcc: makeAcc(),
    roofWarmAcc: makeAcc(),
    roofMetalAcc: makeAcc(),
    roofTerraAcc: makeAcc(),
    roofEquipAcc: makeAcc(),
    skylightAcc: makeAcc(),
    turfRoofAcc: makeAcc(),
  };
}

function pickStyleRoofAcc(accs: BuildingAccumulators, style: CompoundStyleId): MeshAccumulator {
  switch (style) {
    case 'res_slab':
    case 'res_point':
      return accs.roofGravelAcc;
    case 'res_garden':
    case 'research_courtyard':
      return accs.roofWarmAcc;
    case 'tech_ribbon':
    case 'tech_stepped':
      return accs.roofMetalAcc;
    case 'civic_terracotta':
      return accs.roofTerraAcc;
  }
}

/**
 * Emits all 1,846+ procedural compound & ancillary buildings into merged material accumulators
 * with realistic non-black multi-type roofs, parapet rims, ground podiums, rooftop equipment,
 * per-building UV offsets, and subtle per-building tonal variation.
 */
function emitCompoundBuildingsIntoAccumulators(
  buildings: ContextBuildingData[],
  accs: BuildingAccumulators,
): void {
  const {
    wallAccs,
    podiumAcc,
    trimLightAcc,
    roofGravelAcc,
    roofWarmAcc,
    roofMetalAcc,
    roofTerraAcc,
    roofEquipAcc,
    skylightAcc,
    turfRoofAcc,
  } = accs;

  for (const cb of buildings) {
    const cos = Math.cos(cb.rotY);
    const sin = Math.sin(cb.rotY);
    const wAcc = wallAccs[cb.style] ?? wallAccs.res_slab;
    const { x, z, w, d, h, style, role } = cb;
    const tint = buildingTint(x, z);
    const uOff = buildingUOff(x, z);
    const seed = buildingSeed(x * 0.73, z * 0.91);

    // Low-rise compound ancillary gatehouse / clubhouse pavilion
    if (role === 'ancillary') {
      emitBox(wAcc, null, x, z, cos, sin, 0, 0, 0, w, d, h, tint, uOff);
      emitBox(trimLightAcc, roofWarmAcc, x, z, cos, sin, 0, 0, h - 0.55, w + 2.2, d + 2.2, 0.72, tint);
      continue;
    }

    switch (style) {
      case 'res_slab': {
        const podH = h >= 12 ? 4.0 : 0;
        if (podH > 0) {
          emitBox(podiumAcc, null, x, z, cos, sin, 0, 0, 0, w + 0.5, d + 0.5, podH, tint, uOff);
          emitBox(trimLightAcc, trimLightAcc, x, z, cos, sin, 0, 0, podH - 0.25, w + 1.0, d + 1.0, 0.45, tint);
        }
        emitBox(wAcc, null, x, z, cos, sin, 0, 0, podH, w, d, Math.max(4, h - podH), tint, uOff);
        for (let ly = 13; ly < h - 4; ly += 13) {
          emitBox(trimLightAcc, trimLightAcc, x, z, cos, sin, 0, 0, ly, w + 1.1, d + 1.3, 0.50, tint);
        }
        emitParapetRoof(roofGravelAcc, trimLightAcc, x, z, cos, sin, 0, 0, h, w, d, tint, 1.05, 0.58);
        emitRooftopEquip(trimLightAcc, roofEquipAcc, roofMetalAcc, x, z, cos, sin, 0, 0, h - 0.14, w, d, seed, tint);
        break;
      }

      case 'res_point': {
        const podH = Math.min(7.2, h * 0.32);
        emitBox(podiumAcc, null, x, z, cos, sin, 0, 0, 0, w + 4.6, d + 4.6, podH, tint, uOff);
        emitParapetRoof(roofWarmAcc, trimLightAcc, x, z, cos, sin, 0, 0, podH, w + 4.8, d + 4.8, tint, 0.65, 0.45);
        emitBox(wAcc, null, x, z, cos, sin, 0, 0, podH, w, d, Math.max(10, h - podH), tint, uOff);
        emitParapetRoof(roofGravelAcc, trimLightAcc, x, z, cos, sin, 0, 0, h, w + 0.4, d + 0.4, tint, 1.25, 0.62);
        emitRooftopEquip(trimLightAcc, roofEquipAcc, roofMetalAcc, x, z, cos, sin, 0, 0, h - 0.14, w, d, seed, tint);
        break;
      }

      case 'res_garden': {
        const podH = h >= 12 ? 3.6 : 0;
        const baseH = Math.max(podH + 4, h * 0.78);
        if (podH > 0) {
          emitBox(podiumAcc, null, x, z, cos, sin, 0, 0, 0, w + 0.4, d + 0.4, podH, tint, uOff);
        }
        emitBox(wAcc, turfRoofAcc, x, z, cos, sin, 0, 0, podH, w, d, baseH - podH, tint, uOff);
        emitBox(trimLightAcc, trimLightAcc, x, z, cos, sin, 0, 0, baseH - 0.45, w + 1.0, d + 1.0, 0.65, tint);
        const pw = w * 0.76;
        const pd = d * 0.72;
        emitBox(wAcc, null, x, z, cos, sin, 0, 0, baseH, pw, pd, Math.max(3.2, h - baseH), tint, uOff + 4);
        emitParapetRoof(roofWarmAcc, trimLightAcc, x, z, cos, sin, 0, 0, h, pw + 0.4, pd + 0.4, tint, 0.85, 0.48);
        if (pw >= 12 && pd >= 9) {
          emitBox(trimLightAcc, roofMetalAcc, x, z, cos, sin, 0, 0, h - 0.14, pw * 0.30, pd * 0.34, 2.0, tint);
        }
        break;
      }

      case 'tech_ribbon': {
        const podH = h >= 12 ? 4.5 : 0;
        if (podH > 0) {
          emitBox(podiumAcc, null, x, z, cos, sin, 0, 0, 0, w + 0.6, d + 0.6, podH, tint, uOff);
          emitBox(trimLightAcc, trimLightAcc, x, z, cos, sin, 0, 0, podH - 0.25, w + 1.4, d + 1.4, 0.5, tint);
        }
        emitBox(wAcc, null, x, z, cos, sin, 0, 0, podH, w, d, Math.max(4, h - podH), tint, uOff);
        for (let ly = 11; ly < h - 2.5; ly += 10.5) {
          emitBox(trimLightAcc, trimLightAcc, x, z, cos, sin, 0, 0, ly, w + 1.6, d + 1.6, 0.58, tint);
        }
        emitParapetRoof(roofMetalAcc, trimLightAcc, x, z, cos, sin, 0, 0, h, w + 0.6, d + 0.6, tint, 1.1, 0.62);
        // Glazed rooftop skylight monitor + silver HVAC chiller units
        const skW = Math.min(16, w * 0.44);
        const skD = Math.min(7.5, d * 0.34);
        emitBox(trimLightAcc, skylightAcc, x, z, cos, sin, -w * 0.08, 0, h - 0.14, skW, skD, 1.85, tint);
        if (w >= 18) {
          emitBox(roofEquipAcc, roofEquipAcc, x, z, cos, sin, w * 0.26, 0, h - 0.14, Math.min(5.2, w * 0.18), Math.min(4.6, d * 0.32), 1.7, tint);
        }
        break;
      }

      case 'tech_stepped': {
        const podH = h >= 14 ? 4.4 : 0;
        const tier1H = Math.max(podH + 4, h * 0.44);
        if (podH > 0) {
          emitBox(podiumAcc, null, x, z, cos, sin, 0, 0, 0, w + 0.6, d + 0.6, podH, tint, uOff);
        }
        emitBox(wAcc, turfRoofAcc, x, z, cos, sin, 0, 0, podH, w, d, tier1H - podH, tint, uOff);
        emitBox(trimLightAcc, trimLightAcc, x, z, cos, sin, 0, 0, tier1H - 0.45, w + 1.1, d + 1.1, 0.65, tint);
        const upW = w * 0.66;
        const upD = d * 0.72;
        const oxUp = -w * 0.12;
        emitBox(wAcc, null, x, z, cos, sin, oxUp, 0, tier1H, upW, upD, Math.max(6, h - tier1H), tint, uOff + 6);
        emitParapetRoof(roofMetalAcc, trimLightAcc, x, z, cos, sin, oxUp, 0, h, upW + 0.4, upD + 0.4, tint, 1.05, 0.55);
        emitBox(trimLightAcc, skylightAcc, x, z, cos, sin, oxUp, 0, h - 0.14, upW * 0.42, upD * 0.38, 1.75, tint);
        if (upW >= 14) {
          emitBox(roofEquipAcc, roofEquipAcc, x, z, cos, sin, oxUp + upW * 0.28, 0, h - 0.14, Math.min(3.6, upW * 0.18), Math.min(3.2, upD * 0.26), 1.45, tint);
        }
        break;
      }

      case 'research_courtyard': {
        const wingD = d * 0.36;
        const offsetZ = d * 0.32;
        const podH = h >= 12 ? 3.8 : 0;
        for (const sz of [offsetZ, -offsetZ]) {
          if (podH > 0) {
            emitBox(podiumAcc, null, x, z, cos, sin, 0, sz, 0, w + 0.3, wingD + 0.3, podH, tint, uOff);
          }
          emitBox(wAcc, null, x, z, cos, sin, 0, sz, podH, w, wingD, Math.max(4, h - podH), tint, uOff);
          emitParapetRoof(roofWarmAcc, trimLightAcc, x, z, cos, sin, 0, sz, h, w, wingD, tint, 0.9, 0.48);
          emitBox(roofEquipAcc, roofEquipAcc, x, z, cos, sin, 0, sz, h - 0.14, w * 0.36, wingD * 0.42, 1.65, tint);
        }
        // Central connecting glazed atrium link
        emitBox(wAcc, skylightAcc, x, z, cos, sin, 0, 0, 0, w * 0.38, d * 0.34, h * 0.78, tint, uOff + 3);
        break;
      }

      case 'civic_terracotta': {
        const podH = h >= 12 ? 4.0 : 0;
        if (podH > 0) {
          emitBox(podiumAcc, null, x, z, cos, sin, 0, 0, 0, w + 0.5, d + 0.5, podH, tint, uOff);
        }
        emitBox(wAcc, null, x, z, cos, sin, 0, 0, podH, w, d, Math.max(4, h - podH), tint, uOff);
        // Refined Sichuan overhanging warm terracotta-taupe architectural eaves + stepped clerestory ridge
        emitBox(roofTerraAcc, roofTerraAcc, x, z, cos, sin, 0, 0, h - 0.3, w + 2.4, d + 2.4, 0.85, tint);
        emitBox(trimLightAcc, null, x, z, cos, sin, 0, 0, h + 0.55, w * 0.80, d * 0.56, 0.85, tint);
        emitBox(roofTerraAcc, roofTerraAcc, x, z, cos, sin, 0, 0, h + 1.4, w * 0.84, d * 0.60, 0.95, tint);
        break;
      }
    }
  }
}

function pointInPolyXZ(x: number, z: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Emits all 60 real OSM building polygons directly into the shared PBR building accumulators:
 * - True perimeter arc-length facade UVs (zero slanted-wall stretching!)
 * - Ground-floor stone/glass podium band for tall buildings
 * - Polygon-hugging architectural parapet wall rim + slightly recessed style-appropriate realistic roof
 * - Compact rooftop mechanical housing when the building footprint is large enough
 */
function emitOsmBuildingsIntoAccumulators(
  osmBuildings: OsmBuildingData[],
  accs: BuildingAccumulators,
): void {
  for (const b of osmBuildings) {
    const raw = b.pts;
    if (!raw || raw.length < 3) continue;

    // Strip closing duplicate vertex and tiny degenerate consecutive duplicates
    const ring: [number, number][] = [];
    for (const pt of raw) {
      if (ring.length === 0 || Math.hypot(pt[0] - ring[ring.length - 1][0], pt[1] - ring[ring.length - 1][1]) > 0.15) {
        ring.push([pt[0], pt[1]]);
      }
    }
    if (ring.length >= 2 && Math.hypot(ring[0][0] - ring[ring.length - 1][0], ring[0][1] - ring[ring.length - 1][1]) < 0.15) {
      ring.pop();
    }
    if (ring.length < 3) continue;

    // Ensure CCW winding when viewed from +Y looking down onto XZ: signedArea = sum(x_i*z_{i+1} - x_{i+1}*z_i) < 0
    let sArea2 = 0;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      sArea2 += ax * bz - bx * az;
    }
    if (Math.abs(sArea2) < 1e-3) continue;
    if (sArea2 > 0) ring.reverse();
    const area = Math.abs(sArea2) * 0.5;

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    let sx = 0, sz = 0;
    for (const [px, pz] of ring) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
      sx += px;
      sz += pz;
    }
    const cx = sx / ring.length;
    const cz = sz / ring.length;
    const bboxW = maxX - minX;
    const bboxD = maxZ - minZ;

    const style = b.style;
    const h = Math.max(4, b.h);
    const wAcc = accs.wallAccs[style] ?? accs.wallAccs.tech_ribbon;
    const roofAcc = pickStyleRoofAcc(accs, style);
    const tint = buildingTint(cx, cz);
    const uOff = buildingUOff(cx, cz);
    const podH = h >= 12 ? 4.0 : 0;

    // 1. Vertical perimeter facades with exact arc-length UVs + ground podium + AO
    const n = ring.length;
    const edgeOutN: [number, number][] = [];
    let accumU = uOff;
    for (let i = 0; i < n; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % n];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      const outX = -dz / len;
      const outZ = dx / len;
      edgeOutN.push([outX, outZ]);

      if (podH > 0) {
        pushQuad(
          accs.podiumAcc,
          [ax, 0, az],
          [bx, 0, bz],
          [bx, podH, bz],
          [ax, podH, az],
          [outX, 0, outZ],
          len,
          podH,
          accumU,
          0,
          wallColorAtY(tint, 0),
          wallColorAtY(tint, podH),
        );
      }
      pushQuad(
        wAcc,
        [ax, podH, az],
        [bx, podH, bz],
        [bx, h, bz],
        [ax, h, az],
        [outX, 0, outZ],
        len,
        h - podH,
        accumU,
        0,
        wallColorAtY(tint, podH),
        wallColorAtY(tint, h),
      );
      accumU += len;
    }

    // 2. Polygon-hugging parapet rim (女儿墙) using clamped inward miter bisectors
    const pt = Math.min(0.55, Math.min(bboxW, bboxD) * 0.08);
    const paraH = 0.95;
    const deckY = h - 0.10;
    const topY = h + paraH;
    const innerRing: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const prevOut = edgeOutN[(i - 1 + n) % n];
      const nextOut = edgeOutN[i];
      const in0x = -prevOut[0];
      const in0z = -prevOut[1];
      const in1x = -nextOut[0];
      const in1z = -nextOut[1];
      let bx = in0x + in1x;
      let bz = in0z + in1z;
      const bl = Math.hypot(bx, bz);
      let scale = 1.0;
      if (bl > 1e-4) {
        bx /= bl;
        bz /= bl;
        const dot = Math.max(0.35, bx * in0x + bz * in0z);
        scale = Math.min(2.0, 1 / dot);
      } else {
        bx = in1x;
        bz = in1z;
      }
      innerRing.push([ring[i][0] + bx * pt * scale, ring[i][1] + bz * pt * scale]);
    }

    const cTop = wallColorAtY(tint, topY);
    for (let i = 0; i < n; i++) {
      const ni = (i + 1) % n;
      const [ax, az] = ring[i];
      const [bx, bz] = ring[ni];
      const [iax, iaz] = innerRing[i];
      const [ibx, ibz] = innerRing[ni];
      const len = Math.hypot(bx - ax, bz - az) || 1;
      const [outX, outZ] = edgeOutN[i];

      // Outer parapet face
      pushQuad(
        accs.trimLightAcc,
        [ax, h, az],
        [bx, h, bz],
        [bx, topY, bz],
        [ax, topY, az],
        [outX, 0, outZ],
        len,
        paraH,
        0,
        0,
        cTop,
        cTop,
      );
      // Inner parapet drop face
      pushQuad(
        accs.trimLightAcc,
        [ibx, deckY, ibz],
        [iax, deckY, iaz],
        [iax, topY, iaz],
        [ibx, topY, ibz],
        [-outX, 0, -outZ],
        len,
        topY - deckY,
        0,
        0,
        cTop,
        cTop,
      );
      // Top parapet coping cap (+Y upward)
      pushQuad(
        accs.trimLightAcc,
        [ax, topY, az],
        [bx, topY, bz],
        [ibx, topY, ibz],
        [iax, topY, iaz],
        [0, 1, 0],
        len,
        pt,
        0,
        0,
        tint,
        tint,
      );
    }

    // 3. Triangulate recessed roof cap with guaranteed +Y CCW winding
    const contour2D = ring.map(([x, z]) => new THREE.Vector2(x, -z));
    const faces = THREE.ShapeUtils.triangulateShape(contour2D, []);
    for (const [i0, i1, i2] of faces) {
      const p0 = ring[i0];
      let p1 = ring[i1];
      let p2 = ring[i2];
      // Ensure CCW viewed from +Y: (x1-x0)*(z2-z0) - (z1-z0)*(x2-x0) < 0
      const crossY = (p1[0] - p0[0]) * (p2[1] - p0[1]) - (p1[1] - p0[1]) * (p2[0] - p0[0]);
      if (crossY > 0) {
        const tmp = p1;
        p1 = p2;
        p2 = tmp;
      }
      pushTri(
        roofAcc,
        [p0[0], deckY, p0[1]],
        [p1[0], deckY, p1[1]],
        [p2[0], deckY, p2[1]],
        [0, 1, 0],
        [p0[0], p0[1]],
        [p1[0], p1[1]],
        [p2[0], p2[1]],
        tint,
      );
    }

    // 4. Compact rooftop mechanical penthouse if footprint >= 180 m² and safely inside polygon
    if (area >= 180) {
      const mw = Math.min(11, Math.max(4.5, bboxW * 0.20));
      const md = Math.min(9, Math.max(4.0, bboxD * 0.20));
      const hw = mw * 0.5 + 1.2;
      const hd = md * 0.5 + 1.2;
      const cornersOk = [
        [cx - hw, cz - hd],
        [cx + hw, cz - hd],
        [cx + hw, cz + hd],
        [cx - hw, cz + hd],
      ].every(([px, pz]) => pointInPolyXZ(px, pz, ring));
      if (cornersOk) {
        emitBox(accs.trimLightAcc, accs.roofMetalAcc, cx, cz, 1, 0, 0, 0, deckY, mw, md, 2.5, tint);
        emitBox(
          accs.roofEquipAcc,
          accs.roofEquipAcc,
          cx,
          cz,
          1,
          0,
          0,
          0,
          deckY + 2.5,
          mw * 0.55,
          md * 0.52,
          1.1,
          tint,
        );
      }
    }
  }
}

function buildPolylineRibbon(
  ptsXZ: [number, number][],
  width: number,
  yLevel: number,
): THREE.BufferGeometry | null {
  if (ptsXZ.length < 2) return null;
  const halfW = width * 0.5;
  const verts: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let accumDist = 0;

  for (let i = 0; i < ptsXZ.length; i++) {
    const [x, z] = ptsXZ[i];
    if (i > 0) accumDist += Math.hypot(x - ptsXZ[i - 1][0], z - ptsXZ[i - 1][1]);
    const prev = ptsXZ[Math.max(0, i - 1)];
    const next = ptsXZ[Math.min(ptsXZ.length - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    const nx = -dz;
    const nz = dx;

    verts.push(x + nx * halfW, yLevel, z + nz * halfW);
    verts.push(x - nx * halfW, yLevel, z - nz * halfW);
    uvs.push(accumDist, 0);
    uvs.push(accumDist, width);

    if (i < ptsXZ.length - 1) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      // CCW winding in XZ so computeVertexNormals() points strictly +Y upward!
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function emitFlatSegmentQuad(
  acc: MeshAccumulator,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  width: number,
  y: number,
  endCapExt: number,
): void {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz);
  if (len < 0.2) return;
  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz * (width * 0.5);
  const nz = ux * (width * 0.5);

  const sx = x0 - ux * endCapExt;
  const sz = z0 - uz * endCapExt;
  const ex = x1 + ux * endCapExt;
  const ez = z1 + uz * endCapExt;
  const fullLen = len + endCapExt * 2;

  pushQuad(
    acc,
    [sx + nx, y, sz + nz],
    [ex + nx, y, ez + nz],
    [ex - nx, y, ez - nz],
    [sx - nx, y, sz - nz],
    [0, 1, 0],
    fullLen,
    width,
  );
}

function buildCompoundRoadMeshes(
  roads: [number, number, number, number, number, number][],
  plazas: [number, number, number, number, number][],
) {
  const curbAcc = makeAcc();
  const asphaltAcc = makeAcc();
  const dashAcc = makeAcc();
  const plazaWalkAcc = makeAcc();

  for (const [x0, z0, x1, z1, width, kind] of roads) {
    if (kind === 0) {
      // Seamless corner overlap via half-width end-cap extension (stacked cleanly above public roads 0.050..0.068)
      emitFlatSegmentQuad(curbAcc, x0, z0, x1, z1, width + 1.15, 0.074, width * 0.48);
      emitFlatSegmentQuad(asphaltAcc, x0, z0, x1, z1, width, 0.10, width * 0.44);

      // Subtle dashed white lane centerline along main internal loop & entry drives (width >= 4.4 m)
      if (width >= 4.4) {
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len >= 9.0) {
          const ux = dx / len;
          const uz = dz / len;
          for (let d = 3.2; d + 2.2 <= len - 3.2; d += 5.0) {
            emitFlatSegmentQuad(
              dashAcc,
              x0 + ux * d,
              z0 + uz * d,
              x0 + ux * (d + 2.2),
              z0 + uz * (d + 2.2),
              0.22,
              0.13,
              0,
            );
          }
        }
      }
    } else {
      // Crisp stone pedestrian entrance walkway linking building doors to courtyard roads
      emitFlatSegmentQuad(plazaWalkAcc, x0, z0, x1, z1, width, 0.085, 0.4);
    }
  }

  for (const [cx, cz, w, d, rotY] of plazas) {
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    const hw = w * 0.5;
    const hd = d * 0.5;
    const tx = (lx: number, lz: number): [number, number, number] => [
      cx + lx * cos + lz * sin,
      0.08,
      cz - lx * sin + lz * cos,
    ];
    // Warm granite courtyard plaza + subtle darker border plinth
    pushQuad(
      plazaWalkAcc,
      tx(-hw, hd),
      tx(hw, hd),
      tx(hw, -hd),
      tx(-hw, -hd),
      [0, 1, 0],
      w,
      d,
    );
    const cw = hw + 0.7;
    const cd = hd + 0.7;
    const txc = (lx: number, lz: number): [number, number, number] => [
      cx + lx * cos + lz * sin,
      0.072,
      cz - lx * sin + lz * cos,
    ];
    pushQuad(
      curbAcc,
      txc(-cw, cd),
      txc(cw, cd),
      txc(cw, -cd),
      txc(-cw, -cd),
      [0, 1, 0],
      w + 1.4,
      d + 1.4,
    );
  }

  return { curbAcc, asphaltAcc, dashAcc, plazaWalkAcc };
}

export function createContextWorld(
  bundle: XinglongGeoBundle,
  texLib: ArchitecturalTextureLibrary | null,
): ContextWorldSystem {
  const group = new THREE.Group();
  group.name = 'xinglong_context_world';
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  // 1. Seven Distinct 1024px Full-PBR Compound Materials (glass/wall roughness & metalness separation + live sky IBL!)
  const compoundMats = {} as Record<CompoundStyleId, THREE.MeshStandardMaterial>;
  for (const style of COMPOUND_STYLES) {
    const set = texLib?.compoundFacades[style] ?? texLib?.contextFacade ?? null;
    const isTech = style === 'tech_ribbon' || style === 'tech_stepped';
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffffff),
      roughness: 1.0,
      metalness: 0.85,
      map: set?.map ?? null,
      normalMap: set?.normalMap ?? null,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: set?.roughnessMap ?? null,
      metalnessMap: set?.metalnessMap ?? null,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: set?.emissiveMap ?? null,
      emissiveIntensity: 0.0,
      envMapIntensity: isTech ? 1.55 : 1.15,
      vertexColors: true,
    });
    compoundMats[style] = mat;
    disposables.push(mat);
  }

  // Ground-floor architectural stone plinth & commercial lobby storefront material
  const podiumMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf4f2ee),
    roughness: 1.0,
    metalness: 0.82,
    map: texLib?.podiumBase.map ?? null,
    normalMap: texLib?.podiumBase.normalMap ?? null,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughnessMap: texLib?.podiumBase.roughnessMap ?? null,
    metalnessMap: texLib?.podiumBase.metalnessMap ?? null,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: texLib?.podiumBase.emissiveMap ?? null,
    emissiveIntensity: 0.0,
    envMapIntensity: 1.25,
    vertexColors: true,
  });

  // Clean architectural parapet rims, balcony ledges & cornice trim
  const trimLightMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf2f4f6),
    roughness: 0.84,
    metalness: 0.08,
    map: texLib?.pearlAluminum.map ?? texLib?.stoneLight.map ?? null,
    bumpMap: texLib?.pearlAluminum.bumpMap ?? texLib?.stoneLight.bumpMap ?? null,
    bumpScale: 0.03,
    roughnessMap: texLib?.pearlAluminum.roughnessMap ?? null,
    vertexColors: true,
  });

  // 4 Realistic Non-Black Architectural Roof PBR Materials
  const roofGravelMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xe6eaee),
    roughness: 0.96,
    metalness: 0.02,
    map: texLib?.roofGravel.map ?? null,
    normalMap: texLib?.roofGravel.normalMap ?? null,
    normalScale: new THREE.Vector2(0.65, 0.65),
    roughnessMap: texLib?.roofGravel.roughnessMap ?? null,
    vertexColors: true,
  });

  const roofWarmMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xeee9df),
    roughness: 0.94,
    metalness: 0.02,
    map: texLib?.roofWarm.map ?? null,
    normalMap: texLib?.roofWarm.normalMap ?? null,
    normalScale: new THREE.Vector2(0.60, 0.60),
    roughnessMap: texLib?.roofWarm.roughnessMap ?? null,
    vertexColors: true,
  });

  const roofMetalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xdfe6ed),
    roughness: 0.88,
    metalness: 0.72,
    map: texLib?.roofMetal.map ?? null,
    normalMap: texLib?.roofMetal.normalMap ?? null,
    normalScale: new THREE.Vector2(0.70, 0.70),
    roughnessMap: texLib?.roofMetal.roughnessMap ?? null,
    metalnessMap: texLib?.roofMetal.metalnessMap ?? null,
    envMapIntensity: 1.15,
    vertexColors: true,
  });

  const roofTerraMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xcfa992),
    roughness: 0.90,
    metalness: 0.04,
    map: texLib?.roofTerra.map ?? null,
    normalMap: texLib?.roofTerra.normalMap ?? null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: texLib?.roofTerra.roughnessMap ?? null,
    vertexColors: true,
  });

  const roofEquipMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xd2dae2),
    roughness: 0.84,
    metalness: 0.62,
    map: texLib?.roofEquip.map ?? null,
    normalMap: texLib?.roofEquip.normalMap ?? null,
    normalScale: new THREE.Vector2(0.70, 0.70),
    roughnessMap: texLib?.roofEquip.roughnessMap ?? null,
    metalnessMap: texLib?.roofEquip.metalnessMap ?? null,
    envMapIntensity: 1.05,
    vertexColors: true,
  });

  const skylightGlassMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xbdd4e4),
    roughness: 0.14,
    metalness: 0.42,
    map: texLib?.glassCurtain.map ?? null,
    roughnessMap: texLib?.glassCurtain.roughnessMap ?? null,
    envMapIntensity: 1.5,
    vertexColors: true,
  });

  const turfRoofMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xe6f0cf),
    roughness: 0.90,
    metalness: 0.0,
    map: texLib?.turfGarden.map ?? null,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: texLib?.turfGarden.roughnessMap ?? null,
    vertexColors: true,
  });

  disposables.push(
    podiumMat,
    trimLightMat,
    roofGravelMat,
    roofWarmMat,
    roofMetalMat,
    roofTerraMat,
    roofEquipMat,
    skylightGlassMat,
    turfRoofMat,
  );

  // 1A + 1B. All 60 Real OSM Buildings + Compound Buildings batched together into ~16 clean draw calls!
  // Filter out generic procedural NW/SE placeholder buildings inside Unicorn Island's ecological park plot.
  const filteredContextBuildings = bundle.contextBuildings.filter((b) => !isInsideUnicornCorePlot(b.x, b.z));
  if (filteredContextBuildings.length > 0 || bundle.osmBuildings.length > 0) {
    const bldgAccs = makeBuildingAccumulators();
    emitOsmBuildingsIntoAccumulators(bundle.osmBuildings, bldgAccs);
    emitCompoundBuildingsIntoAccumulators(filteredContextBuildings, bldgAccs);

    for (const style of COMPOUND_STYLES) {
      const geo = accToGeo(bldgAccs.wallAccs[style], true);
      if (!geo) continue;
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, compoundMats[style]);
      mesh.name = `compound_walls_${style}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    }

    for (const [acc, mat, nm] of [
      [bldgAccs.podiumAcc, podiumMat, 'compound_ground_podiums'],
      [bldgAccs.trimLightAcc, trimLightMat, 'compound_parapets_trim'],
      [bldgAccs.roofGravelAcc, roofGravelMat, 'compound_roofs_gravel'],
      [bldgAccs.roofWarmAcc, roofWarmMat, 'compound_roofs_warm'],
      [bldgAccs.roofMetalAcc, roofMetalMat, 'compound_roofs_metal'],
      [bldgAccs.roofTerraAcc, roofTerraMat, 'compound_roofs_terracotta'],
      [bldgAccs.roofEquipAcc, roofEquipMat, 'compound_roofs_equipment'],
      [bldgAccs.skylightAcc, skylightGlassMat, 'compound_roofs_skylights'],
      [bldgAccs.turfRoofAcc, turfRoofMat, 'compound_roofs_turf'],
    ] as const) {
      const geo = accToGeo(acc, true);
      if (!geo) continue;
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = nm;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
  }

  // 1C. Internal Compound Road Network (Perimeter Loops, Inter-Row Lanes, Entry Driveways, Granite Paver Walkways & Plazas!)
  const roadAsphaltMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xc2cad3),
    roughness: 0.94,
    metalness: 0.06,
    map: texLib?.roadCompoundAsphalt.map ?? texLib?.concreteDark.map ?? null,
    normalMap: texLib?.roadCompoundAsphalt.normalMap ?? null,
    normalScale: new THREE.Vector2(0.72, 0.72),
    roughnessMap: texLib?.roadCompoundAsphalt.roughnessMap ?? null,
    envMapIntensity: 0.85,
  });
  const roadCurbMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xdbe0e6),
    roughness: 0.88,
    metalness: 0.02,
    map: texLib?.stoneLight.map ?? null,
  });
  const roadDashMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf4f7fa),
    roughness: 0.75,
    metalness: 0.0,
  });
  const plazaWalkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xebe5da),
    roughness: 0.92,
    metalness: 0.02,
    map: texLib?.plazaPaver.map ?? texLib?.stoneLight.map ?? null,
    normalMap: texLib?.plazaPaver.normalMap ?? null,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: texLib?.plazaPaver.roughnessMap ?? null,
  });
  disposables.push(roadAsphaltMat, roadCurbMat, roadDashMat, plazaWalkMat);

  const compoundRoadsGroup = new THREE.Group();
  compoundRoadsGroup.name = 'compound_roads_group';
  group.add(compoundRoadsGroup);

  const filteredCompoundRoads = (bundle.compoundRoads ?? []).filter(
    ([x1, z1, x2, z2]) =>
      !isInsideUnicornCorePlot(x1, z1) &&
      !isInsideUnicornCorePlot(x2, z2) &&
      !isInsideUnicornCorePlot((x1 + x2) * 0.5, (z1 + z2) * 0.5),
  );
  if (filteredCompoundRoads.length > 0 || (bundle.compoundPlazas && bundle.compoundPlazas.length > 0)) {
    const { curbAcc, asphaltAcc, dashAcc, plazaWalkAcc } = buildCompoundRoadMeshes(
      filteredCompoundRoads,
      bundle.compoundPlazas ?? [],
    );
    for (const [acc, mat, nm] of [
      [curbAcc, roadCurbMat, 'compound_road_curbs'],
      [plazaWalkAcc, plazaWalkMat, 'compound_walkways_plazas'],
      [asphaltAcc, roadAsphaltMat, 'compound_roads_asphalt'],
      [dashAcc, roadDashMat, 'compound_road_markings'],
    ] as const) {
      const geo = accToGeo(acc);
      if (!geo) continue;
      disposables.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = nm;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      compoundRoadsGroup.add(mesh);
    }
  }

  // 1D. Living Urban Roadscape (Crosswalks, 1,475 Municipal Streetlights, 325 Compound Gate Arches, Parked Cars & 260 Animated Flowing Avenue Cars!)
  const urbanRoadscape = createUrbanRoadscape(bundle, texLib);
  if (urbanRoadscape) group.add(urbanRoadscape.group);

  // 2. 10 Deduplicated Real Lake Islands — Masterplan Wetland-to-Meadow Turf + Damp Granite Revetment Edge
  const landShoreMap = createLandShoreDistanceMap(bundle);
  const islandTurf = createMasterplanTurfMaterial(texLib, landShoreMap, {
    fineTileMeters: 12.0,
    macroTileMeters: 38.0,
    islandBias: 0.40,
    normalStrength: 0.78,
  });
  const islandBankMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x6d7c6a),
    roughness: 0.90,
    metalness: 0.02,
    map: texLib?.stoneLight.map ?? null,
    bumpMap: texLib?.stoneLight.bumpMap ?? null,
    bumpScale: 0.06,
  });
  disposables.push(islandBankMat);

  for (const hole of bundle.lake.holes) {
    const ptsXZ = hole.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
    const geo = buildExtrudedPolygonMesh(ptsXZ, 0.78, WATER_LEVEL_Y - 0.12);
    if (!geo) continue;
    disposables.push(geo);
    // ExtrudeGeometry group 0 = top meadow cap, group 1 = natural damp stone/earth shoreline rim
    const mesh = new THREE.Mesh(geo, [islandTurf.material, islandBankMat]);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // 2.1 River Lagoon Islets inside Xinglong-scope Flowing Tributaries (e.g. Unicorn Island Luxi River islets)
  for (const isletXZ of bundle.lake.tributaryIslands ?? []) {
    const geo = buildExtrudedPolygonMesh(isletXZ, 0.62, WATER_LEVEL_Y - 0.12);
    if (!geo) continue;
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, [islandTurf.material, islandBankMat]);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // 2A. Authentic Xinglong Lake Waterfront Park (Multi-Scale Textured Meadow Lawns, Trails, Decks, Pavilions, Reeds & Sports Courts!)
  const waterfrontPark = createWaterfrontPark(bundle, texLib, landShoreMap);
  if (waterfrontPark) group.add(waterfrontPark.group);

  // 2B. Spatially Zoned Park-City Vegetation (Waterfront Park autumn groves; orderly multi-saturation green urban trees)
  const denseVeg = createDenseVegetation(bundle, texLib);
  group.add(denseVeg.group);

  // 2C. Organic PBR Textured Urban Lawn & Greenbelt Turf beneath all non-park trees & shrubs (y = 0.022)
  const urbanTurf = createUrbanGreenbeltTurf(bundle, denseVeg.outsidePlants, texLib);
  group.add(urbanTurf.mesh);

  // 3. North Shore Rippled Golden Sandy Beach (兴隆长滩)
  if (bundle.beach.length >= 4) {
    const beachMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xf4ecd4),
      roughness: 0.94,
      metalness: 0.0,
      map: texLib?.beachSand.map ?? null,
      normalMap: texLib?.beachSand.normalMap ?? null,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughnessMap: texLib?.beachSand.roughnessMap ?? null,
    });
    disposables.push(beachMat);
    const beachGeo = buildExtrudedPolygonMesh(bundle.beach, 0.34, WATER_LEVEL_Y - 0.14);
    if (beachGeo) {
      disposables.push(beachGeo);
      const beachMesh = new THREE.Mesh(beachGeo, beachMat);
      beachMesh.name = 'north_shore_beach';
      beachMesh.receiveShadow = true;
      beachMesh.frustumCulled = false;
      group.add(beachMesh);
    }
  }

  // 4. Real 8.848 km Lakeside Greenway — Iconic Golden-Ochre Waterfront Masterplan Promenade Spine
  const greenwayMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.84,
    metalness: 0.04,
    map: texLib?.greenwayTrack.map ?? null,
    normalMap: texLib?.greenwayTrack.normalMap ?? null,
    normalScale: new THREE.Vector2(0.35, 0.35),
    emissive: new THREE.Color(0xe6c35c),
    emissiveIntensity: 0.04,
  });
  const greenwayDividerMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xfaf6e8),
    roughness: 0.72,
  });
  const greenwayGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xf2d272),
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  disposables.push(greenwayMat, greenwayDividerMat, greenwayGlowMat);

  for (const seg of bundle.greenway) {
    const ptsXZ = seg.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
    const ribbon = buildPolylineRibbon(ptsXZ, 4.4, WATER_LEVEL_Y + 0.32);
    if (ribbon) {
      disposables.push(ribbon);
      const m = new THREE.Mesh(ribbon, greenwayMat);
      m.receiveShadow = true;
      m.frustumCulled = false;
      group.add(m);
    }
    const centerLine = buildPolylineRibbon(ptsXZ, 0.22, WATER_LEVEL_Y + 0.36);
    if (centerLine) {
      disposables.push(centerLine);
      const cl = new THREE.Mesh(centerLine, greenwayDividerMat);
      cl.frustumCulled = false;
      group.add(cl);
    }
    const glowLine = buildPolylineRibbon(ptsXZ, 2.2, WATER_LEVEL_Y + 0.45);
    if (glowLine) {
      disposables.push(glowLine);
      const gm = new THREE.Mesh(glowLine, greenwayGlowMat);
      gm.frustumCulled = false;
      gm.renderOrder = 14;
      group.add(gm);
    }
  }

  // 5. Real 7 OSM Cross-Bay Pedestrian Bridges — Textured Teak Planks + Crisp White-Steel Railings + Night Underside Glow
  const bridgeDeckMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.78,
    metalness: 0.04,
    map: texLib?.woodTeak.map ?? null,
    bumpMap: texLib?.woodTeak.bumpMap ?? null,
    bumpScale: 0.06,
    roughnessMap: texLib?.woodTeak.roughnessMap ?? null,
  });
  const bridgeRailMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf2f5f8),
    roughness: 0.48,
    metalness: 0.28,
  });
  const bridgeGlowMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffc96d),
    transparent: true,
    opacity: 0.05,
    depthWrite: false,
  });
  const pierMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x525a64),
    roughness: 0.80,
    metalness: 0.25,
    map: texLib?.concreteDark.map ?? null,
  });
  disposables.push(bridgeDeckMat, bridgeRailMat, bridgeGlowMat, pierMat);

  const bridgePierPts: [number, number][] = [];
  const bridgeRailAcc = makeAcc();
  for (const b of bundle.bridges) {
    const ptsXZ = b.coords.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
    const deckGeo = buildPolylineRibbon(ptsXZ, b.width, WATER_LEVEL_Y + 1.55);
    if (deckGeo) {
      disposables.push(deckGeo);
      const mesh = new THREE.Mesh(deckGeo, bridgeDeckMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      group.add(mesh);
    }
    // Sleek continuous white-steel side railings + vertical stanchions along BOTH edges of every cross-bay bridge!
    const halfBW = b.width * 0.47;
    const railTopY = WATER_LEVEL_Y + 2.60;
    for (let i = 0; i < ptsXZ.length - 1; i++) {
      const [ax, az] = ptsXZ[i];
      const [bx, bz] = ptsXZ[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.5) continue;
      const nx = -dz / segLen;
      const nz = dx / segLen;
      for (const side of [-1, 1]) {
        emitFlatSegmentQuad(
          bridgeRailAcc,
          ax + nx * halfBW * side,
          az + nz * halfBW * side,
          bx + nx * halfBW * side,
          bz + nz * halfBW * side,
          0.14,
          railTopY,
          0.08,
        );
      }
    }
    const edgeGeo = buildPolylineRibbon(ptsXZ, b.width + 0.85, WATER_LEVEL_Y + 1.38);
    if (edgeGeo) {
      disposables.push(edgeGeo);
      const em = new THREE.Mesh(edgeGeo, bridgeGlowMat);
      em.frustumCulled = false;
      em.renderOrder = 13;
      group.add(em);
    }
    for (let i = 0; i < ptsXZ.length - 1; i++) {
      const [ax, az] = ptsXZ[i];
      const [bx, bz] = ptsXZ[i + 1];
      const segLen = Math.hypot(bx - ax, bz - az);
      const steps = Math.max(1, Math.floor(segLen / 26));
      for (let k = 1; k <= steps; k++) {
        const t = k / (steps + 1);
        bridgePierPts.push([ax + (bx - ax) * t, az + (bz - az) * t]);
      }
    }
  }

  const bridgeRailGeo = accToGeo(bridgeRailAcc);
  if (bridgeRailGeo) {
    disposables.push(bridgeRailGeo);
    const rm = new THREE.Mesh(bridgeRailGeo, bridgeRailMat);
    rm.name = 'cross_bay_bridge_railings';
    rm.frustumCulled = false;
    group.add(rm);
  }

  if (bridgePierPts.length > 0) {
    const pGeo = new THREE.CylinderGeometry(0.45, 0.55, 3.2, 8);
    disposables.push(pGeo);
    const pInst = new THREE.InstancedMesh(pGeo, pierMat, bridgePierPts.length);
    pInst.frustumCulled = false;
    const d = new THREE.Object3D();
    bridgePierPts.forEach(([x, z], i) => {
      d.position.set(x, WATER_LEVEL_Y, z);
      d.updateMatrix();
      pInst.setMatrixAt(i, d.matrix);
    });
    pInst.instanceMatrix.needsUpdate = true;
    group.add(pInst);
  }

  // 5B. Crisp Architectural 3D Road & Greenway Bridges Spanning Xinglong Tributary Channels
  //     Uses continuous PBR asphalt + aligned white lane dashes matching urbanRoads.ts avenues!
  const roadBridgeDeckMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xcfd6de),
    roughness: 0.94,
    metalness: 0.06,
    map: texLib?.roadAvenue.map ?? null,
    normalMap: texLib?.roadAvenue.normalMap ?? null,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: texLib?.roadAvenue.roughnessMap ?? null,
    envMapIntensity: 0.85,
  });
  const roadBridgeCurbMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xdce0e4),
    roughness: 0.72,
    metalness: 0.08,
  });
  disposables.push(roadBridgeDeckMat, roadBridgeCurbMat);

  const roadBridgeDeckAcc = makeAcc();
  const roadBridgeCurbAcc = makeAcc();
  const footBridgeDeckAcc = makeAcc();

  for (const rb of bundle.roadBridges ?? []) {
    const pts = rb.pts;
    if (pts.length < 2) continue;
    const isRoad = rb.kind === 'road';
    const deckY = isRoad ? WATER_LEVEL_Y + 0.56 : WATER_LEVEL_Y + 0.44;
    const curbY = deckY + (isRoad ? 0.34 : 0.24);
    const halfW = rb.width * 0.5;
    let arcV = 0;

    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) continue;
      const ux = dx / len;
      const uz = dz / len;
      const nx = -uz;
      const nz = ux;

      if (isRoad) {
        const ext = 0.5;
        const sx = ax - ux * ext;
        const sz = az - uz * ext;
        const ex = bx + ux * ext;
        const ez = bz + uz * ext;
        const v0 = arcV;
        const v1 = arcV + (len + ext * 2) / 18.0;
        arcV = v1;
        // Align u in [0..1] strictly across bridge width & v along length (matches texLib.roadAvenue!)
        const p0: [number, number, number] = [sx + nx * halfW, deckY, sz + nz * halfW];
        const p1: [number, number, number] = [ex + nx * halfW, deckY, ez + nz * halfW];
        const p2: [number, number, number] = [ex - nx * halfW, deckY, ez - nz * halfW];
        const p3: [number, number, number] = [sx - nx * halfW, deckY, sz - nz * halfW];
        roadBridgeDeckAcc.pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
        for (let k = 0; k < 6; k++) roadBridgeDeckAcc.norm.push(0, 1, 0);
        roadBridgeDeckAcc.uv.push(0, v0, 0, v1, 1, v1, 0, v0, 1, v1, 1, v0);
      } else {
        emitFlatSegmentQuad(
          footBridgeDeckAcc,
          ax,
          az,
          bx,
          bz,
          rb.width,
          deckY,
          0.5,
        );
      }
      for (const side of [-1, 1]) {
        emitFlatSegmentQuad(
          roadBridgeCurbAcc,
          ax + nx * (halfW - 0.16) * side,
          az + nz * (halfW - 0.16) * side,
          bx + nx * (halfW - 0.16) * side,
          bz + nz * (halfW - 0.16) * side,
          isRoad ? 0.34 : 0.16,
          curbY,
          0.3,
        );
      }
    }
  }

  for (const [acc, mat, nm] of [
    [roadBridgeDeckAcc, roadBridgeDeckMat, 'tributary_road_bridges'],
    [roadBridgeCurbAcc, roadBridgeCurbMat, 'tributary_bridge_parapets'],
    [footBridgeDeckAcc, bridgeDeckMat, 'tributary_foot_bridges'],
  ] as const) {
    const geo = accToGeo(acc);
    if (!geo) continue;
    disposables.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.name = nm;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    group.add(m);
  }

  let prevCompoundRoadsVis = true;
  let prevUrbanTurfVis = true;

  return {
    group,
    updateTheme(solar, basemap) {
      const g = solar.nightGlow;
      const isNight = basemap === 'dark' || solar.isDarkTheme;
      const isSat = basemap === 'satellite' && !isNight;

      // Adaptive basemap & day/night palette:
      // - Positron: crisp bright modern Chengdu architecture
      // - Satellite: gentle 10-15% warm-neutral attenuation so buildings sit naturally in aerial imagery
      // - Dark/Night: cool sky-lit architectural silhouettes (never pitch-black roofs) + rich warm/cool window glow
      const wallTint = basemap === 'dark' ? 0x526072 : isNight ? 0x768496 : isSat ? 0xe3dfd8 : 0xffffff;
      const emissiveStrength = isNight ? 0.72 + g * 1.55 : g * 0.85;

      for (const style of COMPOUND_STYLES) {
        const mat = compoundMats[style];
        mat.color.setHex(wallTint);
        mat.emissiveIntensity = emissiveStrength;
      }

      podiumMat.color.setHex(basemap === 'dark' ? 0x4c5868 : isNight ? 0x6c7888 : isSat ? 0xd8d3ca : 0xf4f2ee);
      podiumMat.emissiveIntensity = isNight ? 0.95 + g * 1.65 : g * 0.90;

      trimLightMat.color.setHex(basemap === 'dark' ? 0x505c6c : isNight ? 0x788596 : isSat ? 0xd8d5ce : 0xf2f4f6);
      roofGravelMat.color.setHex(basemap === 'dark' ? 0x485464 : isNight ? 0x6b7788 : isSat ? 0xc9c7c2 : 0xe6eaee);
      roofWarmMat.color.setHex(basemap === 'dark' ? 0x4d5664 : isNight ? 0x727c8a : isSat ? 0xd2cbc0 : 0xeee9df);
      roofMetalMat.color.setHex(basemap === 'dark' ? 0x4c596a : isNight ? 0x707f92 : isSat ? 0xc4c9ce : 0xdfe6ed);
      roofTerraMat.color.setHex(basemap === 'dark' ? 0x4d464a : isNight ? 0x726462 : isSat ? 0xb59581 : 0xcfa992);
      roofEquipMat.color.setHex(basemap === 'dark' ? 0x465260 : isNight ? 0x687686 : isSat ? 0xb9bfc6 : 0xd2dae2);
      skylightGlassMat.color.setHex(basemap === 'dark' ? 0x3b5068 : isNight ? 0x5d7692 : isSat ? 0xa5bac9 : 0xbdd4e4);

      compoundRoadsGroup.visible = basemap !== 'satellite';
      roadAsphaltMat.color.setHex(
        basemap === 'dark' ? 0x526070 : isNight ? 0x808d9c : basemap === 'satellite' ? 0x9aa3ad : 0xc2cad3,
      );
      roadCurbMat.color.setHex(basemap === 'dark' ? 0x3b4858 : isNight ? 0x6a7684 : 0xdbe0e6);
      roadDashMat.color.setHex(basemap === 'dark' ? 0x6e7f92 : isNight ? 0x9aa6b5 : 0xf4f7fa);
      plazaWalkMat.color.setHex(basemap === 'dark' ? 0x45505e : isNight ? 0x848b94 : 0xebe5da);
      const turfScale = isSat ? 0.86 : 1.0;
      turfRoofMat.color.setRGB(
        (0.90 * (1 - g * 0.58) + 0.08) * turfScale,
        (0.94 * (1 - g * 0.54) + 0.10) * turfScale,
        (0.81 * (1 - g * 0.52) + 0.09) * turfScale,
      );

      greenwayMat.emissiveIntensity = 0.05 + g * 2.1;
      greenwayGlowMat.opacity = g * 0.90;
      bridgeGlowMat.opacity = 0.06 + g * 0.88;

      islandTurf.updateTheme(solar, basemap);
      islandBankMat.color.setHex(basemap === 'dark' ? 0x24302c : isNight ? 0x3b4840 : 0x6d7c6a);
      roadBridgeDeckMat.color.setHex(
        basemap === 'dark' ? 0x566475 : isNight ? 0x8a97a6 : basemap === 'satellite' ? 0x9aa2aa : 0xcfd6de,
      );
      roadBridgeCurbMat.color.setHex(basemap === 'dark' ? 0x384554 : isNight ? 0x7a8592 : 0xdce0e4);
      urbanRoadscape?.updateTheme(solar, basemap);
      waterfrontPark?.updateTheme(solar, basemap);
      urbanTurf.updateTheme(solar, basemap);
      denseVeg.updateSolar(solar);
    },
    updateAnimation(timeSec: number) {
      urbanRoadscape?.updateAnimation(timeSec);
      waterfrontPark?.updateAnimation(timeSec);
    },
    setRaytraceMode(enabled: boolean) {
      for (const style of COMPOUND_STYLES) {
        const mat = compoundMats[style];
        const isTech = style === 'tech_ribbon' || style === 'tech_stepped';
        mat.roughness = enabled ? 0.94 : 1.0;
        mat.metalness = enabled ? 0.96 : 0.78;
        mat.envMapIntensity = enabled ? (isTech ? 1.85 : 1.35) : isTech ? 1.15 : 0.85;
      }
      podiumMat.roughness = enabled ? 0.94 : 1.0;
      podiumMat.metalness = enabled ? 0.92 : 0.75;
      podiumMat.envMapIntensity = enabled ? 1.45 : 0.95;
      roofMetalMat.envMapIntensity = enabled ? 1.45 : 0.95;
      roofEquipMat.envMapIntensity = enabled ? 1.30 : 0.85;
      skylightGlassMat.envMapIntensity = enabled ? 1.85 : 1.15;
    },
    setVegetationVisible(visible: boolean) {
      denseVeg.group.visible = visible;
    },
    setReflectionPassMode(inReflection: boolean) {
      // Skip low-lying ground shrubs & thin trunks during planar mirror reflection (zero visual loss, huge GPU win!)
      denseVeg.setShrubsVisible(!inReflection);
      denseVeg.setTrunksVisible(!inReflection);
    },
    setDepthPassMode(inDepth: boolean) {
      // Skip flat ground overlays, low shrubs (y<2.5m) & thin trunks during depth pass;
      // analytical y=0 plane reconstructs ground exactly and canopies/buildings handle occluders & DoF!
      if (inDepth) {
        prevCompoundRoadsVis = compoundRoadsGroup.visible;
        prevUrbanTurfVis = urbanTurf.mesh.visible;
        compoundRoadsGroup.visible = false;
        urbanTurf.mesh.visible = false;
        waterfrontPark?.setGroundTurfVisible(false);
        urbanRoadscape?.setFlatRoadsVisible(false);
        denseVeg.setShrubsVisible(false);
        denseVeg.setTrunksVisible(false);
      } else {
        compoundRoadsGroup.visible = prevCompoundRoadsVis;
        urbanTurf.mesh.visible = prevUrbanTurfVis;
        waterfrontPark?.setGroundTurfVisible(true);
        urbanRoadscape?.setFlatRoadsVisible(true);
        denseVeg.setShrubsVisible(true);
        denseVeg.setTrunksVisible(true);
      }
    },
    setBloomPassMode(inBloom: boolean) {
      // Keep tree canopies & buildings as occluders for lights/windows behind foliage, skip dark shrubs/trunks/turf
      if (inBloom) {
        prevUrbanTurfVis = urbanTurf.mesh.visible;
        urbanTurf.mesh.visible = false;
        waterfrontPark?.setGroundTurfVisible(false);
        denseVeg.setShrubsVisible(false);
        denseVeg.setTrunksVisible(false);
      } else {
        urbanTurf.mesh.visible = prevUrbanTurfVis;
        waterfrontPark?.setGroundTurfVisible(true);
        denseVeg.setShrubsVisible(true);
        denseVeg.setTrunksVisible(true);
      }
    },
    dispose() {
      urbanRoadscape?.dispose();
      waterfrontPark?.dispose();
      urbanTurf.dispose();
      denseVeg.dispose();
      islandTurf.dispose();
      landShoreMap.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
