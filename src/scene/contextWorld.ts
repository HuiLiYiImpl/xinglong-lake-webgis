import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type {
  BasemapMode,
  CompoundStyleId,
  ContextBuildingData,
  SolarState,
  XinglongGeoBundle,
} from '../geo/types';
import { applyMetricBoxUVs, type ArchitecturalTextureLibrary } from './textures';
import { createLandShoreDistanceMap, createMasterplanTurfMaterial } from './turfMaterial';
import { createDenseVegetation } from './vegetation';
import { createUrbanRoadscape } from './urbanRoads';
import { WATER_LEVEL_Y } from './water';
import { createWaterfrontPark } from './waterfrontPark';

export interface ContextWorldSystem {
  group: THREE.Group;
  updateTheme: (solar: SolarState, basemap: BasemapMode) => void;
  updateAnimation: (timeSec: number) => void;
  setRaytraceMode: (enabled: boolean) => void;
  setVegetationVisible: (visible: boolean) => void;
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
}

function makeAcc(): MeshAccumulator {
  return { pos: [], norm: [], uv: [] };
}

function accToGeo(acc: MeshAccumulator): THREE.BufferGeometry | null {
  if (acc.pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  return geo;
}

function pushQuad(
  acc: MeshAccumulator,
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
 * Emits an oriented architectural prism into wallAcc (4 vertical walls) and roofAcc (top cap)
 * with exact 1:1 world-meter UVs so every compound building has crisp, unstretched floor proportions.
 */
function emitBox(
  wallAcc: MeshAccumulator,
  roofAcc: MeshAccumulator,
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

  pushQuad(wallAcc, p00, p10, t10, t00, tn(0, 0, 1), w, h);
  pushQuad(wallAcc, p10, p11, t11, t10, tn(1, 0, 0), d, h);
  pushQuad(wallAcc, p11, p01, t01, t11, tn(0, 0, -1), w, h);
  pushQuad(wallAcc, p01, p00, t00, t01, tn(-1, 0, 0), d, h);
  pushQuad(roofAcc, t00, t10, t11, t01, [0, 1, 0], w, d);
}

/**
 * Generates genuinely distinct architectural silhouettes per compound style while maintaining
 * 100% uniform, crisp regularity inside every compound, merged into minimal draw calls:
 * - res_slab: broad slab + protruding horizontal balcony ledges + central elevator crown
 * - res_point: wider 2-storey podium skirt + slender point tower + recessed crown frame
 * - res_garden: mid-rise block + top-floor setback penthouse + green rooftop turf terrace
 * - tech_ribbon: sleek corporate block + cantilevered white sunshade cornices + skylight monitor
 * - tech_stepped: 2-tier stepped corporate villa (wide base + green sky-terrace + setback tower)
 * - research_courtyard: twin parallel lab wings + recessed glazed central connecting bridge + MEP louvers
 * - civic_terracotta: winged campus/hospital hall + overhanging dark-slate eaves + stepped central ridge
 */
function buildCompoundBuildingMeshes(buildings: ContextBuildingData[]) {
  const wallAccs: Record<CompoundStyleId, MeshAccumulator> = {
    res_slab: makeAcc(),
    res_point: makeAcc(),
    res_garden: makeAcc(),
    tech_ribbon: makeAcc(),
    tech_stepped: makeAcc(),
    research_courtyard: makeAcc(),
    civic_terracotta: makeAcc(),
  };
  const roofLightAcc = makeAcc(); // Light stone/concrete roofs, balconies & white cornice brows
  const roofDarkAcc = makeAcc(); // Dark slate eaves, penthouses & architectural crown caps
  const turfRoofAcc = makeAcc(); // Green rooftop garden terraces on garden & stepped compounds

  for (const cb of buildings) {
    const cos = Math.cos(cb.rotY);
    const sin = Math.sin(cb.rotY);
    const wAcc = wallAccs[cb.style] ?? wallAccs.res_slab;
    const { x, z, w, d, h, style, role } = cb;

    // Low-rise compound ancillary gatehouse / clubhouse pavilion matching the compound's own style
    if (role === 'ancillary') {
      emitBox(wAcc, roofLightAcc, x, z, cos, sin, 0, 0, 0, w, d, h);
      // Crisp overhanging architectural canopy eave
      emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, h - 0.55, w + 2.4, d + 2.4, 0.7);
      continue;
    }

    switch (style) {
      case 'res_slab': {
        // Broad porcelain residential slab
        emitBox(wAcc, roofLightAcc, x, z, cos, sin, 0, 0, 0, w, d, h);
        // Protruding continuous horizontal architectural balcony ledges every ~13m
        for (let ly = 12; ly < h - 4; ly += 13) {
          emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, ly, w + 1.2, d + 1.4, 0.55);
        }
        // Central stepped elevator core penthouse crown
        emitBox(roofLightAcc, roofDarkAcc, x, z, cos, sin, 0, 0, h, w * 0.42, d * 0.62, 3.4);
        break;
      }

      case 'res_point': {
        // Wider 2-storey chamfered champagne stone skirt podium
        const podH = 7.2;
        emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, 0, w + 5.0, d + 5.0, podH);
        // Tall slender point tower rising from podium
        emitBox(wAcc, roofDarkAcc, x, z, cos, sin, 0, 0, podH, w, d, Math.max(12, h - podH));
        // Architectural crown frame rim + recessed rooftop equipment core
        emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, h, w + 0.8, d + 0.8, 1.4);
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, 0, 0, h + 1.4, w * 0.55, d * 0.55, 2.8);
        break;
      }

      case 'res_garden': {
        // Mid-rise garden apartment base (78% height) + green sky-terrace + setback top penthouse
        const baseH = h * 0.78;
        emitBox(wAcc, turfRoofAcc, x, z, cos, sin, 0, 0, 0, w, d, baseH);
        // Warm horizontal stone belt-course cornice at setback terrace
        emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, baseH - 0.5, w + 1.0, d + 1.0, 0.7);
        // Setback top garden penthouse
        emitBox(wAcc, roofLightAcc, x, z, cos, sin, 0, 0, baseH, w * 0.76, d * 0.72, h - baseH);
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, 0, 0, h, w * 0.78, d * 0.74, 0.6);
        break;
      }

      case 'tech_ribbon': {
        // Sleek horizontal-ribbon corporate tech block
        emitBox(wAcc, roofDarkAcc, x, z, cos, sin, 0, 0, 0, w, d, h);
        // Cantilevered pearl-white horizontal sunshade brows every 10.5m
        for (let ly = 10.5; ly < h - 2; ly += 10.5) {
          emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, ly, w + 1.8, d + 1.8, 0.65);
        }
        // Crisp white parapet crown + central rooftop skylight / MEP monitor
        emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, h, w + 1.2, d + 1.2, 1.0);
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, 0, 0, h + 1.0, w * 0.52, d * 0.44, 2.6);
        break;
      }

      case 'tech_stepped': {
        // Iconic 2-tier stepped corporate headquarters villa
        const tier1H = h * 0.44;
        emitBox(wAcc, turfRoofAcc, x, z, cos, sin, 0, 0, 0, w, d, tier1H);
        emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, 0, 0, tier1H - 0.5, w + 1.2, d + 1.2, 0.7);
        // Offset setback upper corporate tower
        const upW = w * 0.66;
        const upD = d * 0.72;
        emitBox(wAcc, roofDarkAcc, x, z, cos, sin, -w * 0.12, 0, tier1H, upW, upD, h - tier1H);
        emitBox(roofLightAcc, roofLightAcc, x, z, cos, sin, -w * 0.12, 0, h, upW + 0.8, upD + 0.8, 1.1);
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, -w * 0.12, 0, h + 1.1, upW * 0.55, upD * 0.5, 2.4);
        break;
      }

      case 'research_courtyard': {
        // Authentic twin-wing bridged research institute (H-shape / courtyard lab)
        const wingD = d * 0.36;
        const offsetZ = d * 0.32;
        emitBox(wAcc, roofLightAcc, x, z, cos, sin, 0, offsetZ, 0, w, wingD, h);
        emitBox(wAcc, roofLightAcc, x, z, cos, sin, 0, -offsetZ, 0, w, wingD, h);
        // Central connecting glazed atrium link between twin wings (slightly lower for architectural depth!)
        emitBox(wAcc, roofDarkAcc, x, z, cos, sin, 0, 0, 0, w * 0.38, d * 0.34, h * 0.78);
        // Rooftop laboratory louver penthouses on both wings
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, 0, offsetZ, h, w * 0.44, wingD * 0.55, 2.2);
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, 0, -offsetZ, h, w * 0.44, wingD * 0.55, 2.2);
        break;
      }

      case 'civic_terracotta': {
        // Modern Sichuan campus / hospital wing with overhanging dark-slate eaves & stepped ridge
        emitBox(wAcc, roofLightAcc, x, z, cos, sin, 0, 0, 0, w, d, h);
        // Overhanging dark-slate architectural eaves (signature Sichuan modern civic silhouette!)
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, 0, 0, h - 0.3, w + 2.4, d + 2.4, 0.9);
        // Stepped upper clerestory / pitched-effect ridge volume
        emitBox(roofDarkAcc, roofDarkAcc, x, z, cos, sin, 0, 0, h + 0.6, w * 0.82, d * 0.56, 1.7);
        break;
      }
    }
  }

  return { wallAccs, roofLightAcc, roofDarkAcc, turfRoofAcc };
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

  // 1. Seven Distinct Architectural Compound Materials (each with its own PBR facade + dusk window map)
  const compoundMats = {} as Record<CompoundStyleId, THREE.MeshStandardMaterial>;
  for (const style of COMPOUND_STYLES) {
    const set = texLib?.compoundFacades[style] ?? texLib?.contextFacade ?? null;
    const isTech = style === 'tech_ribbon' || style === 'tech_stepped';
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xffffff),
      roughness: isTech ? 0.68 : 0.84,
      metalness: isTech ? 0.20 : 0.05,
      map: set?.map ?? null,
      bumpMap: set?.bumpMap ?? null,
      bumpScale: 0.065,
      roughnessMap: set?.roughnessMap ?? null,
      emissive: new THREE.Color(isTech ? 0xffe4b8 : 0xffcc7c),
      emissiveMap: set?.emissiveMap ?? null,
      emissiveIntensity: 0.0,
    });
    compoundMats[style] = mat;
    disposables.push(mat);
  }

  const roofLightMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xeef0f3),
    roughness: 0.88,
    metalness: 0.06,
    map: texLib?.stoneLight.map ?? null,
    bumpMap: texLib?.stoneLight.bumpMap ?? null,
    bumpScale: 0.035,
  });

  const roofDarkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x5d646e),
    roughness: 0.82,
    metalness: 0.18,
    map: texLib?.concreteDark.map ?? null,
    bumpMap: texLib?.concreteDark.bumpMap ?? null,
    bumpScale: 0.04,
  });

  const turfRoofMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xe6f0cf),
    roughness: 0.90,
    metalness: 0.0,
    map: texLib?.turfGarden.map ?? null,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: texLib?.turfGarden.roughnessMap ?? null,
  });
  disposables.push(roofLightMat, roofDarkMat, turfRoofMat);

  // 1A. Real OSM building polygons (styled to match their compound typology, with clean stone roof caps!)
  const osmGroup = new THREE.Group();
  osmGroup.name = 'osm_buildings_3d';
  for (const b of bundle.osmBuildings) {
    const geo = buildExtrudedPolygonMesh(b.pts, b.h, 0);
    if (!geo) continue;
    disposables.push(geo);
    const mat = compoundMats[b.style] ?? compoundMats.tech_ribbon;
    // ExtrudeGeometry group 0 = top/bottom caps (clean architectural roof), group 1 = vertical curtain walls
    const mesh = new THREE.Mesh(geo, [roofLightMat, mat]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    osmGroup.add(mesh);
  }
  group.add(osmGroup);

  // 1B. Multi-Style Compound & Ancillary Buildings (821+ buildings batched into ~10 draw calls!)
  if (bundle.contextBuildings.length > 0) {
    const { wallAccs, roofLightAcc, roofDarkAcc, turfRoofAcc } = buildCompoundBuildingMeshes(
      bundle.contextBuildings,
    );

    for (const style of COMPOUND_STYLES) {
      const geo = accToGeo(wallAccs[style]);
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
      [roofLightAcc, roofLightMat, 'compound_roofs_light'],
      [roofDarkAcc, roofDarkMat, 'compound_roofs_dark'],
      [turfRoofAcc, turfRoofMat, 'compound_roofs_turf'],
    ] as const) {
      const geo = accToGeo(acc);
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

  if ((bundle.compoundRoads && bundle.compoundRoads.length > 0) || (bundle.compoundPlazas && bundle.compoundPlazas.length > 0)) {
    const { curbAcc, asphaltAcc, dashAcc, plazaWalkAcc } = buildCompoundRoadMeshes(
      bundle.compoundRoads ?? [],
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
      group.add(mesh);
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

  // 2B. Dense Park-City Vegetation (100,000+ street trees, lakeside Dawn Redwoods, ginkgos & shrubs in 5 draw calls!)
  const denseVeg = createDenseVegetation(bundle.vegetation ?? [], texLib);
  group.add(denseVeg.group);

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
  //     Ensures Zizhou Ave, East Ring Rd, Tongzi Rd & park footbridges pass cleanly ABOVE flowing 3D river water!
  const roadBridgeDeckMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf4f5f2),
    roughness: 0.82,
    metalness: 0.04,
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

    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i];
      const [bx, bz] = pts[i + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) continue;
      const nx = -dz / len;
      const nz = dx / len;

      emitFlatSegmentQuad(
        isRoad ? roadBridgeDeckAcc : footBridgeDeckAcc,
        ax,
        az,
        bx,
        bz,
        rb.width,
        deckY,
        0.5,
      );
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

  return {
    group,
    updateTheme(solar, basemap) {
      const g = solar.nightGlow;
      const isNight = basemap === 'dark' || solar.isDarkTheme;
      const wallTint = basemap === 'dark' ? 0x455366 : isNight ? 0x768496 : 0xffffff;
      const emissiveStrength = isNight ? 0.55 + g * 1.45 : g * 0.72;

      for (const style of COMPOUND_STYLES) {
        const mat = compoundMats[style];
        mat.color.setHex(wallTint);
        mat.emissiveIntensity = emissiveStrength;
      }

      roofLightMat.color.setHex(basemap === 'dark' ? 0x2c3848 : isNight ? 0x626f80 : 0xf0f2f5);
      roofDarkMat.color.setHex(basemap === 'dark' ? 0x1e2733 : isNight ? 0x3b4450 : 0x626a74);
      roadAsphaltMat.color.setHex(
        basemap === 'dark' ? 0x526070 : isNight ? 0x808d9c : basemap === 'satellite' ? 0x9aa3ad : 0xc2cad3,
      );
      roadCurbMat.color.setHex(basemap === 'dark' ? 0x3b4858 : isNight ? 0x6a7684 : 0xdbe0e6);
      roadDashMat.color.setHex(basemap === 'dark' ? 0x6e7f92 : isNight ? 0x9aa6b5 : 0xf4f7fa);
      plazaWalkMat.color.setHex(basemap === 'dark' ? 0x45505e : isNight ? 0x848b94 : 0xebe5da);
      turfRoofMat.color.setRGB(
        0.90 * (1 - g * 0.60) + 0.08,
        0.94 * (1 - g * 0.56) + 0.10,
        0.81 * (1 - g * 0.54) + 0.09,
      );

      greenwayMat.emissiveIntensity = 0.05 + g * 2.1;
      greenwayGlowMat.opacity = g * 0.90;
      bridgeGlowMat.opacity = 0.06 + g * 0.88;

      islandTurf.updateTheme(solar, basemap);
      islandBankMat.color.setHex(basemap === 'dark' ? 0x24302c : isNight ? 0x3b4840 : 0x6d7c6a);
      roadBridgeDeckMat.color.setHex(
        basemap === 'dark' ? 0x27313d : isNight ? 0x5c6774 : basemap === 'satellite' ? 0x9aa2aa : 0xf4f5f2,
      );
      roadBridgeCurbMat.color.setHex(basemap === 'dark' ? 0x384554 : isNight ? 0x7a8592 : 0xdce0e4);
      urbanRoadscape?.updateTheme(solar, basemap);
      waterfrontPark?.updateTheme(solar, basemap);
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
        if (isTech) {
          mat.roughness = enabled ? 0.38 : 0.68;
          mat.metalness = enabled ? 0.36 : 0.20;
          mat.envMapIntensity = enabled ? 1.85 : 1.0;
        } else {
          mat.roughness = enabled ? 0.78 : 0.84;
          mat.envMapIntensity = enabled ? 1.25 : 0.9;
        }
      }
    },
    setVegetationVisible(visible: boolean) {
      denseVeg.group.visible = visible;
    },
    dispose() {
      urbanRoadscape?.dispose();
      waterfrontPark?.dispose();
      denseVeg.dispose();
      islandTurf.dispose();
      landShoreMap.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
