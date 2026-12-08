import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type { SolarState, XinglongGeoBundle } from '../geo/types';
import { applyMetricBoxUVs, type ArchitecturalTextureLibrary } from './textures';

export interface DenseVegetationSystem {
  group: THREE.Group;
  /** Kept non-park urban plants [x, z, scale, isShrub] used to rasterize under-tree greenbelt turf. */
  outsidePlants: [number, number, number, boolean][];
  setShrubsVisible: (visible: boolean) => void;
  updateSolar: (solar: SolarState) => void;
  dispose: () => void;
}

interface IndexedRing {
  pts: [number, number][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function indexRing(pts: [number, number][]): IndexedRing | null {
  if (pts.length < 4) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { pts, minX, maxX, minZ, maxZ };
}

function pointInRingXZ(x: number, z: number, ring: IndexedRing): boolean {
  if (x < ring.minX || x > ring.maxX || z < ring.minZ || z > ring.maxZ) return false;
  const pts = ring.pts;
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Exact spatial boundary test for Xinglong Lake Waterfront Park:
 * wetlandRing + 10 lake islands + tributary islets + 5 adjacent park turfs.
 */
export function createParkZoneTester(bundle: XinglongGeoBundle): (x: number, z: number) => boolean {
  const rings: IndexedRing[] = [];
  if (bundle.park?.wetlandRing) {
    const r = indexRing(bundle.park.wetlandRing);
    if (r) rings.push(r);
  }
  for (const extra of bundle.park?.extraParkTurfs ?? []) {
    const r = indexRing(extra);
    if (r) rings.push(r);
  }
  for (const hole of bundle.lake.holes) {
    const r = indexRing(hole.map(([lng, lat]) => lngLatToLocalXZ(lng, lat)));
    if (r) rings.push(r);
  }
  for (const islet of bundle.lake.tributaryIslands ?? []) {
    const r = indexRing(islet);
    if (r) rings.push(r);
  }

  return (x: number, z: number) => {
    for (let i = 0; i < rings.length; i++) {
      if (pointInRingXZ(x, z, rings[i])) return true;
    }
    return false;
  };
}

// Fast deterministic 2D spatial value noise for organic landscape groves & coherent green gradients
function hash2(ix: number, iz: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function wNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function wFbm(x: number, z: number): number {
  const n1 = wNoise(x, z);
  const rx = x * 1.62 - z * 1.24 + 13.7;
  const rz = x * 1.24 + z * 1.62 + 29.3;
  const n2 = wNoise(rx, rz);
  return n1 * 0.66 + n2 * 0.34;
}

function microHash(x: number, z: number, salt: number): number {
  return hash2(Math.round(x * 1.7) + salt * 31, Math.round(z * 1.7) - salt * 17) - 0.5;
}

/**
 * Merges non-indexed BufferGeometries and bakes vertical ambient-occlusion vertex colors
 * (deep shaded lower/inner crown -> bright sunlit upper crown) so instanced trees
 * read as volumetric, richly layered park-city foliage.
 */
function mergeWithFoliageAO(
  geos: THREE.BufferGeometry[],
  minY: number,
  maxY: number,
  aoBottom = 0.56,
  aoTop = 1.12,
): THREE.BufferGeometry {
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (const g of nonIndexed) totalVerts += g.getAttribute('position').count;

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const col = new Float32Array(totalVerts * 3);
  let offset = 0;
  const invSpan = 1 / Math.max(0.01, maxY - minY);

  for (const g of nonIndexed) {
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const ny = n.getY(i);

      pos[offset * 3] = x;
      pos[offset * 3 + 1] = y;
      pos[offset * 3 + 2] = z;

      norm[offset * 3] = n.getX(i);
      norm[offset * 3 + 1] = ny;
      norm[offset * 3 + 2] = n.getZ(i);

      const hNorm = Math.max(0, Math.min(1, (y - minY) * invSpan));
      const upLight = 0.88 + 0.16 * Math.max(-0.5, ny);
      const shade = (aoBottom + (aoTop - aoBottom) * Math.pow(hNorm, 0.82)) * upLight;
      col[offset * 3] = Math.min(1.16, shade * (0.96 + 0.08 * hNorm));
      col[offset * 3 + 1] = Math.min(1.16, shade * (0.98 + 0.05 * hNorm));
      col[offset * 3 + 2] = Math.min(1.14, shade * (1.01 - 0.06 * hNorm));
      offset++;
    }
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  applyMetricBoxUVs(out, 0.30);
  return out;
}

// Species 0: Broad Chengdu Camphor / Plane Tree canopy (香樟/法桐)
function createBroadleafCrownGeo(): THREE.BufferGeometry {
  const core = new THREE.IcosahedronGeometry(3.55, 0);
  core.scale(1.18, 0.82, 1.14);
  core.translate(0, 6.4, 0);

  const l1 = new THREE.IcosahedronGeometry(2.75, 0);
  l1.rotateY(0.6);
  l1.scale(1.18, 0.78, 1.05);
  l1.translate(2.05, 5.4, 1.1);

  const l2 = new THREE.IcosahedronGeometry(2.65, 0);
  l2.rotateY(1.9);
  l2.scale(1.06, 0.80, 1.18);
  l2.translate(-1.95, 5.5, -1.15);

  const l3 = new THREE.IcosahedronGeometry(2.50, 0);
  l3.rotateY(3.1);
  l3.scale(1.12, 0.76, 1.10);
  l3.translate(-1.25, 5.7, 1.85);

  const top = new THREE.IcosahedronGeometry(2.45, 0);
  top.rotateY(0.9);
  top.scale(1.12, 0.74, 1.10);
  top.translate(0.55, 8.2, -0.45);

  return mergeWithFoliageAO([core, l1, l2, l3, top], 3.3, 10.2, 0.56, 1.14);
}

// Species 1: Towering 4-Tier Xinglong Lake Dawn Redwood / Cypress Conifer (滨湖水杉/雪松)
function createConiferCrownGeo(): THREE.BufferGeometry {
  const c1 = new THREE.ConeGeometry(3.25, 4.9, 6);
  c1.translate(0, 4.4, 0);

  const c2 = new THREE.ConeGeometry(2.65, 4.7, 6);
  c2.rotateY(0.42);
  c2.translate(0, 7.1, 0);

  const c3 = new THREE.ConeGeometry(1.95, 4.4, 6);
  c3.rotateY(0.84);
  c3.translate(0, 9.8, 0);

  const c4 = new THREE.ConeGeometry(1.25, 3.8, 6);
  c4.rotateY(1.26);
  c4.translate(0, 12.2, 0);

  return mergeWithFoliageAO([c1, c2, c3, c4], 2.0, 14.2, 0.54, 1.14);
}

// Species 2: Luminous Golden Chengdu Ginkgo Tree (滨湖公园成片银杏林)
function createGinkgoCrownGeo(): THREE.BufferGeometry {
  const c1 = new THREE.IcosahedronGeometry(3.05, 0);
  c1.scale(1.06, 1.12, 1.02);
  c1.translate(0, 7.0, 0);

  const c2 = new THREE.IcosahedronGeometry(2.40, 0);
  c2.rotateY(0.75);
  c2.scale(1.18, 0.84, 1.08);
  c2.translate(1.75, 5.5, -0.95);

  const c3 = new THREE.IcosahedronGeometry(2.25, 0);
  c3.rotateY(2.1);
  c3.scale(1.10, 0.86, 1.16);
  c3.translate(-1.55, 8.2, 0.90);

  const c4 = new THREE.IcosahedronGeometry(2.05, 0);
  c4.rotateY(1.3);
  c4.scale(1.08, 0.80, 1.08);
  c4.translate(-0.7, 5.8, -1.55);

  return mergeWithFoliageAO([c1, c2, c3, c4], 3.5, 10.6, 0.66, 1.14);
}

// Species 3: Dense Multi-Mound Ornamental Hedge & Understory Shrub Cluster (灌木/绿篱)
function createShrubClusterGeo(): THREE.BufferGeometry {
  const s1 = new THREE.IcosahedronGeometry(2.15, 0);
  s1.scale(1.42, 0.66, 1.28);
  s1.translate(0, 1.05, 0);

  const s2 = new THREE.IcosahedronGeometry(1.65, 0);
  s2.rotateY(0.8);
  s2.scale(1.28, 0.64, 1.22);
  s2.translate(1.85, 0.82, 0.75);

  const s3 = new THREE.IcosahedronGeometry(1.55, 0);
  s3.rotateY(1.7);
  s3.scale(1.25, 0.62, 1.32);
  s3.translate(-1.65, 0.78, -0.70);

  const s4 = new THREE.IcosahedronGeometry(1.35, 0);
  s4.rotateY(2.5);
  s4.scale(1.30, 0.60, 1.18);
  s4.translate(-0.45, 0.72, 1.55);

  return mergeWithFoliageAO([s1, s2, s3, s4], 0.0, 2.5, 0.58, 1.12);
}

// Species 4: Sculptural Autumn Maple & Russet Foliage (滨湖公园红枫/秋色彩叶林)
function createRedMapleCrownGeo(): THREE.BufferGeometry {
  const m1 = new THREE.IcosahedronGeometry(3.2, 0);
  m1.scale(1.26, 0.72, 1.20);
  m1.translate(0, 6.2, 0);

  const m2 = new THREE.IcosahedronGeometry(2.55, 0);
  m2.rotateY(1.1);
  m2.scale(1.28, 0.66, 1.12);
  m2.translate(2.15, 5.2, 0.9);

  const m3 = new THREE.IcosahedronGeometry(2.45, 0);
  m3.rotateY(2.3);
  m3.scale(1.20, 0.68, 1.22);
  m3.translate(-2.0, 5.5, -1.0);

  const m4 = new THREE.IcosahedronGeometry(2.1, 0);
  m4.rotateY(0.5);
  m4.scale(1.16, 0.68, 1.14);
  m4.translate(0.35, 7.8, 0.4);

  return mergeWithFoliageAO([m1, m2, m3, m4], 3.2, 9.6, 0.62, 1.15);
}

// Species 5: Graceful Spreading Sakura / Begonia Blossom Tree (滨湖公园樱花/海棠花林)
function createBlossomCrownGeo(): THREE.BufferGeometry {
  const b1 = new THREE.IcosahedronGeometry(3.15, 0);
  b1.scale(1.32, 0.64, 1.26);
  b1.translate(0, 5.9, 0);

  const b2 = new THREE.IcosahedronGeometry(2.45, 0);
  b2.rotateY(0.8);
  b2.scale(1.30, 0.60, 1.18);
  b2.translate(2.2, 5.3, -0.8);

  const b3 = new THREE.IcosahedronGeometry(2.35, 0);
  b3.rotateY(2.0);
  b3.scale(1.22, 0.62, 1.28);
  b3.translate(-1.9, 5.4, 1.15);

  const b4 = new THREE.IcosahedronGeometry(2.05, 0);
  b4.rotateY(1.5);
  b4.scale(1.20, 0.64, 1.16);
  b4.translate(-0.2, 7.3, -0.35);

  return mergeWithFoliageAO([b1, b2, b3, b4], 3.4, 9.0, 0.72, 1.14);
}

function createTrunkGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.22, 0.44, 4.8, 5);
  g.translate(0, 2.4, 0);
  return g;
}

interface PlantInstance {
  x: number;
  z: number;
  scale: number;
  isPark: boolean;
  extraFlag: number;
}

/**
 * Renders spatially zoned, orderly park-city vegetation in 7 WebGL2 InstancedMesh draw calls:
 * - Waterfront Park zone (wetlandRing + 10 lake islands + tributary islets + 5 adjacent park turfs):
 *   Rich emerald camphor & Dawn Redwood base interwoven with spatially clustered Chengdu autumn groves
 *   (warm-gold ginkgo, amber-russet red maple / autumn redwood, and subtle soft-blush blossom pockets).
 * - Non-park urban streets & 102 residential/tech compounds:
 *   Orderly rounded broadleaf street/courtyard canopies (+ calm evergreen cypress pockets),
 *   lightly thinned for architectural breathing room, with smooth district-scale green saturation & value gradients
 *   plus sparse, restrained Chengdu golden Ginkgo pockets (~5-8%) for warm seasonal rhythm.
 */
export function createDenseVegetation(
  bundle: XinglongGeoBundle,
  texLib: ArchitecturalTextureLibrary | null,
): DenseVegetationSystem {
  const group = new THREE.Group();
  group.name = 'dense_park_city_vegetation';
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  const isParkZone = createParkZoneTester(bundle);

  const buckets: PlantInstance[][] = [[], [], [], [], [], []];
  const trunkItems: [number, number, number][] = [];
  const outsidePlants: [number, number, number, boolean][] = [];

  // Gentle spatial thinning grid for non-park urban plants to eliminate cluttered canopy pile-ups
  const urbanTreeGrid = new Set<string>();
  const urbanShrubGrid = new Set<string>();
  const URBAN_TREE_CELL = 8.2;
  const URBAN_SHRUB_CELL = 5.6;

  for (const [x, z, scale, rawKind] of bundle.vegetation ?? []) {
    // Keep relocated Unicorn Island Pavilion 3 (1416.2, 212.1) footprint strictly clear of trees
    if (Math.hypot(x - 1416.2, z - 212.1) < 51.0) continue;

    const isPark = isParkZone(x, z);

    if (isPark) {
      if (rawKind === 3) {
        buckets[3].push({ x, z, scale, isPark: true, extraFlag: 0 });
        continue;
      }

      // Smooth spatial grove fields (~110..160m patches) so park autumn colors form natural groves!
      const goldGrove = wFbm(x * 0.0065 + 3.2, z * 0.0065 - 5.1);
      const redGrove = wFbm(x * 0.0072 - 8.4, z * 0.0072 + 4.7);
      const blushGrove = wFbm(x * 0.0085 + 14.1, z * 0.0085 + 9.3);

      let outKind = 0;
      let extraFlag = 0;
      if (rawKind === 1) {
        outKind = 1;
        // Authentic Chengdu waterfront autumn rust-amber Dawn Redwood groves in red pockets
        extraFlag = redGrove > 0.67 ? 1 : 0;
      } else if (goldGrove > 0.60) {
        outKind = 2; // Golden Ginkgo grove
      } else if (redGrove > 0.63) {
        outKind = 4; // Amber-crimson Red Maple grove
      } else if (blushGrove > 0.69) {
        outKind = 5; // Delicate soft-blush Blossom accent grove
      } else {
        outKind = 0; // Rich layered emerald Camphor / lakeside forest base
      }

      buckets[outKind].push({ x, z, scale, isPark: true, extraFlag });
      trunkItems.push([x, z, scale]);
    } else {
      const isShrub = rawKind === 3;
      const cell = isShrub ? URBAN_SHRUB_CELL : URBAN_TREE_CELL;
      const grid = isShrub ? urbanShrubGrid : urbanTreeGrid;
      const key = `${Math.round(x / cell)},${Math.round(z / cell)}`;
      if (grid.has(key)) continue;
      grid.add(key);

      // Tighten scale variation outside the park so street rows & courtyards look orderly and manicured
      const tNorm = Math.min(1, Math.max(0, (scale - 0.75) / 0.85));
      const cleanScale = isShrub ? 0.82 + tNorm * 0.28 : 0.86 + tNorm * 0.30;
      outsidePlants.push([x, z, cleanScale, isShrub]);

      if (isShrub) {
        buckets[3].push({ x, z, scale: cleanScale, isPark: false, extraFlag: 0 });
      } else {
        // Predominantly green outside the waterfront park, with sparse tasteful Chengdu golden Ginkgo pockets (~5-8%)
        const keepConifer =
          rawKind === 1 && wFbm(x * 0.009 + 21.0, z * 0.009 - 13.0) > 0.56;
        const urbanGold = wFbm(x * 0.0085 - 19.5, z * 0.0085 + 12.8);
        let outKind = 0;
        if (keepConifer) {
          outKind = 1;
        } else if (urbanGold > 0.68) {
          outKind = 2;
        }
        buckets[outKind].push({ x, z, scale: cleanScale, isPark: false, extraFlag: 0 });
        trunkItems.push([x, z, cleanScale]);
      }
    }
  }

  const barkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x5c4634),
    roughness: 0.94,
    metalness: 0.0,
    map: texLib?.woodTeak.map ?? null,
  });

  // Clean AO vertexColors + tangent normalMap (without yellow-green diffuse map tinting)
  // ensures exact, pure multi-saturation green calibration across districts & parks!
  const broadleafMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.58, 0.58),
  });

  const coniferMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.52, 0.52),
  });

  const ginkgoMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.55, 0.55),
  });

  const mapleMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.55, 0.55),
  });

  const blossomMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.0,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.50, 0.50),
  });

  const shrubMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.90,
    metalness: 0.0,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.45, 0.45),
  });

  disposables.push(barkMat, broadleafMat, coniferMat, ginkgoMat, mapleMat, blossomMat, shrubMat);

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // Shared tree trunks (1 draw call for all tall trees)
  if (trunkItems.length > 0) {
    const trunkGeo = createTrunkGeo();
    disposables.push(trunkGeo);
    const inst = new THREE.InstancedMesh(trunkGeo, barkMat, trunkItems.length);
    inst.name = 'veg_trunks';
    inst.frustumCulled = false;
    inst.castShadow = false;
    inst.receiveShadow = true;
    trunkItems.forEach(([x, z, sc], i) => {
      dummy.position.set(x, 0, z);
      dummy.rotation.set(0, (i * 1.618) % 6.283, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }

  let shrubsInst: THREE.InstancedMesh | null = null;

  const buildLayer = (
    name: string,
    data: PlantInstance[],
    geo: THREE.BufferGeometry,
    mat: THREE.MeshStandardMaterial,
    castShadow: boolean,
    colorFn: (item: PlantInstance, idx: number, out: THREE.Color) => void,
  ): THREE.InstancedMesh | null => {
    if (data.length === 0) {
      geo.dispose();
      return null;
    }
    disposables.push(geo);
    const inst = new THREE.InstancedMesh(geo, mat, data.length);
    inst.name = name;
    inst.frustumCulled = false;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;

    data.forEach((item, i) => {
      const yaw = (i * 2.39996) % 6.28318;
      // Tighter height uniformity outside the park for clean avenues & courtyards
      const yStretch = item.isPark
        ? 0.90 + ((i * 37) % 10) * 0.022
        : 0.93 + ((i * 29) % 8) * 0.018;
      dummy.position.set(item.x, 0, item.z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(item.scale, item.scale * yStretch, item.scale);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      colorFn(item, i, color);
      inst.setColorAt(i, color);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
    return inst;
  };

  // 0. Broadleaf street, courtyard & park trees — coherent spatial multi-saturation greens!
  buildLayer('veg_broadleaf', buckets[0], createBroadleafCrownGeo(), broadleafMat, true, (it, _i, out) => {
    const huePatch = wFbm(it.x * 0.0046 + 17.3, it.z * 0.0046 + 6.1);
    const satPatch = wFbm(it.x * 0.0038 - 11.2, it.z * 0.0038 + 24.5);
    const valPatch = wFbm(it.x * 0.0062 + 5.7, it.z * 0.0062 - 19.4);
    const jH = microHash(it.x, it.z, 1);
    const jS = microHash(it.x, it.z, 2);
    const jL = microHash(it.x, it.z, 3);

    if (it.isPark) {
      // Rich layered lakeside emerald-to-olive woodland greens
      const h = 0.255 + huePatch * 0.115 + jH * 0.024;
      const s = 0.28 + satPatch * 0.24 + jS * 0.04;
      const l = 0.29 + valPatch * 0.15 + jL * 0.035;
      out.setHSL(h, Math.max(0.16, Math.min(0.60, s)), Math.max(0.22, Math.min(0.48, l)), THREE.SRGBColorSpace);
    } else {
      // Strictly GREEN outside the park with smooth district-scale saturation & value shifts
      const h = 0.250 + huePatch * 0.110 + jH * 0.022; // warm camphor-olive <-> crisp emerald-cypress
      const s = 0.20 + satPatch * 0.30 + jS * 0.04; // muted architectural sage <-> vibrant park-city green
      const l = 0.29 + valPatch * 0.15 + jL * 0.032;
      out.setHSL(h, Math.max(0.15, Math.min(0.56, s)), Math.max(0.24, Math.min(0.47, l)), THREE.SRGBColorSpace);
    }
  });

  // 1. Conifers (Deep pine/cypress outside; coastal spruce + rust-amber autumn Dawn Redwoods inside park)
  buildLayer('veg_conifer', buckets[1], createConiferCrownGeo(), coniferMat, true, (it, _i, out) => {
    const p = wFbm(it.x * 0.006 + 4.1, it.z * 0.006 - 9.2);
    const j = microHash(it.x, it.z, 4);
    if (it.isPark && it.extraFlag === 1) {
      // Waterfront autumn rust-amber Dawn Redwood grove (兴隆湖红水杉)
      out.setHSL(0.068 + p * 0.028 + j * 0.012, 0.48 + p * 0.12, 0.33 + p * 0.09 + j * 0.03, THREE.SRGBColorSpace);
    } else if (it.isPark) {
      out.setHSL(0.39 + p * 0.065 + j * 0.015, 0.32 + p * 0.16, 0.24 + p * 0.09 + j * 0.025, THREE.SRGBColorSpace);
    } else {
      // Calm deep evergreen urban cypress (never bronze!)
      out.setHSL(0.37 + p * 0.065 + j * 0.015, 0.24 + p * 0.20, 0.24 + p * 0.09 + j * 0.025, THREE.SRGBColorSpace);
    }
  });

  // 2. Waterfront Park Luminous Golden Ginkgo Groves + Sparse Warm Urban Ginkgo Accents
  buildLayer('veg_ginkgo', buckets[2], createGinkgoCrownGeo(), ginkgoMat, true, (it, _i, out) => {
    const p = wFbm(it.x * 0.008 + 7.5, it.z * 0.008 + 2.3);
    const j = microHash(it.x, it.z, 5);
    if (it.isPark) {
      const h = 0.110 + p * 0.024 + j * 0.012; // rich warm autumn gold
      const s = 0.56 + p * 0.16 + j * 0.04;
      const l = 0.43 + p * 0.10 + j * 0.03;
      out.setHSL(h, Math.min(0.76, s), Math.min(0.56, l), THREE.SRGBColorSpace);
    } else {
      // Slightly calmer warm autumn gold so sparse urban accents blend gracefully into green streets
      const h = 0.118 + p * 0.024 + j * 0.010;
      const s = 0.48 + p * 0.14 + j * 0.03;
      const l = 0.43 + p * 0.09 + j * 0.025;
      out.setHSL(h, Math.min(0.65, s), Math.min(0.54, l), THREE.SRGBColorSpace);
    }
  });

  // 3. Harmonious Green Understory Shrubs & Manicured Hedges (strictly green, spatially graded)
  shrubsInst = buildLayer('veg_shrubs', buckets[3], createShrubClusterGeo(), shrubMat, false, (it, _i, out) => {
    const p = wFbm(it.x * 0.0055 - 6.2, it.z * 0.0055 + 14.8);
    const sPatch = wFbm(it.x * 0.0042 + 19.1, it.z * 0.0042 - 8.7);
    const j = microHash(it.x, it.z, 6);
    const h = 0.270 + p * 0.090 + j * 0.020;
    const s = (it.isPark ? 0.28 : 0.22) + sPatch * 0.22 + j * 0.035;
    const l = 0.21 + p * 0.11 + j * 0.025;
    out.setHSL(h, Math.max(0.16, Math.min(0.50, s)), Math.max(0.18, Math.min(0.35, l)), THREE.SRGBColorSpace);
  });

  // 4. Waterfront Park ONLY: Cohesive Autumn Russet-Crimson Red Maple Groves (成片红枫/彩叶)
  buildLayer('veg_maple_red', buckets[4], createRedMapleCrownGeo(), mapleMat, true, (it, _i, out) => {
    const p = wFbm(it.x * 0.0085 - 3.9, it.z * 0.0085 + 11.4);
    const j = microHash(it.x, it.z, 7);
    const h = 0.026 + p * 0.042 + j * 0.014; // restrained terracotta-crimson <-> burnt amber
    const s = 0.48 + p * 0.16 + j * 0.04;
    const l = 0.32 + p * 0.10 + j * 0.03;
    out.setHSL(h, Math.min(0.68, s), Math.min(0.45, l), THREE.SRGBColorSpace);
  });

  // 5. Waterfront Park ONLY: Delicate Soft-Blush Cherry / Begonia Accent Groves (滨湖淡粉花树)
  buildLayer('veg_blossom_pink', buckets[5], createBlossomCrownGeo(), blossomMat, true, (it, _i, out) => {
    const p = wFbm(it.x * 0.009 + 12.6, it.z * 0.009 - 5.8);
    const j = microHash(it.x, it.z, 8);
    const h = 0.935 + p * 0.040 + j * 0.012; // poetic soft rose-blush, never harsh neon pink
    const s = 0.26 + p * 0.12 + j * 0.03;
    const l = 0.63 + p * 0.09 + j * 0.025;
    out.setHSL(h, Math.min(0.42, s), Math.min(0.75, l), THREE.SRGBColorSpace);
  });

  const dayTint = new THREE.Color(0xffffff);
  const sunsetTint = new THREE.Color(0xffdec2);
  const nightTint = new THREE.Color(0x425364);
  const barkDay = new THREE.Color(0x5c4634);
  const barkNight = new THREE.Color(0x282422);

  return {
    group,
    outsidePlants,
    setShrubsVisible(visible: boolean) {
      if (shrubsInst) shrubsInst.visible = visible;
    },
    updateSolar(solar: SolarState) {
      const goldenFactor = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 16) * (1 - solar.nightGlow);
      const target =
        solar.nightGlow > 0.35
          ? dayTint.clone().lerp(nightTint, solar.nightGlow * 0.88)
          : dayTint.clone().lerp(sunsetTint, goldenFactor * 0.42);
      broadleafMat.color.copy(target);
      coniferMat.color.copy(target);
      ginkgoMat.color.copy(target);
      mapleMat.color.copy(target);
      blossomMat.color.copy(target);
      shrubMat.color.copy(target);
      barkMat.color.copy(barkDay).lerp(barkNight, solar.nightGlow * 0.8);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
