import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type { SolarState, XinglongGeoBundle } from '../geo/types';
import { applyMetricBoxUVs, type ArchitecturalTextureLibrary } from './textures';
import {
  UNICORN_CORE_LAWN_XZ,
  generateUnicornCuratedPlants,
  getUnicornGroundY,
  isInsideUnicornCorePlot,
  isUnicornPlantingExcluded,
} from './unicornLandscape';

export interface DenseVegetationSystem {
  group: THREE.Group;
  /** Kept non-park urban plants [x, z, scale, isShrub] used to rasterize under-tree greenbelt turf. */
  outsidePlants: [number, number, number, boolean][];
  setShrubsVisible: (visible: boolean) => void;
  setTrunksVisible: (visible: boolean) => void;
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
  const unicornRing = indexRing(UNICORN_CORE_LAWN_XZ);
  if (unicornRing) rings.push(unicornRing);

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

interface EllipsoidHull {
  cx: number;
  cy: number;
  cz: number;
  invRx: number;
  invRy: number;
  invRz: number;
}

function insideHull(x: number, y: number, z: number, h: EllipsoidHull): boolean {
  const dx = (x - h.cx) * h.invRx;
  const dy = (y - h.cy) * h.invRy;
  const dz = (z - h.cz) * h.invRz;
  return dx * dx + dy * dy + dz * dz < 1.0;
}

function makeIcosaLobe(
  r: number,
  sx: number,
  sy: number,
  sz: number,
  tx: number,
  ty: number,
  tz: number,
  rotY = 0,
): { geo: THREE.BufferGeometry; hull: EllipsoidHull } {
  const geo = new THREE.IcosahedronGeometry(r, 0);
  if (rotY !== 0) geo.rotateY(rotY);
  geo.scale(sx, sy, sz);
  geo.translate(tx, ty, tz);
  // Inscribed sphere of regular icosahedron is ~0.7946 * r; use 0.78 for strictly occluded interior culling
  const k = 0.78 * r;
  return {
    geo,
    hull: {
      cx: tx,
      cy: ty,
      cz: tz,
      invRx: 1 / (k * sx),
      invRy: 1 / (k * sy),
      invRz: 1 / (k * sz),
    },
  };
}

/** Builds an open-ended N-sided pyramid with zero degenerate apex triangles or unseen bottom caps. */
function buildOpenPyramidGeo(radius: number, height: number, sides: number, yCenter: number, rotY = 0): THREE.BufferGeometry {
  const pos = new Float32Array(sides * 9);
  const yTop = yCenter + height * 0.5;
  const yBot = yCenter - height * 0.5;
  for (let i = 0; i < sides; i++) {
    const a0 = rotY + (i / sides) * Math.PI * 2;
    const a1 = rotY + ((i + 1) / sides) * Math.PI * 2;
    const o = i * 9;
    // CCW winding viewed from outside
    pos[o] = 0;
    pos[o + 1] = yTop;
    pos[o + 2] = 0;
    pos[o + 3] = Math.cos(a1) * radius;
    pos[o + 4] = yBot;
    pos[o + 5] = Math.sin(a1) * radius;
    pos[o + 6] = Math.cos(a0) * radius;
    pos[o + 7] = yBot;
    pos[o + 8] = Math.sin(a0) * radius;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Merges non-indexed BufferGeometries, drops strictly occluded interior/underground triangles,
 * and bakes vertical ambient-occlusion vertex colors so instanced trees read as volumetric
 * park-city foliage at a fraction of the triangle budget.
 */
function mergeWithFoliageAO(
  geos: THREE.BufferGeometry[],
  minY: number,
  maxY: number,
  aoBottom = 0.56,
  aoTop = 1.12,
  hulls?: EllipsoidHull[],
  cullGroundBelowY = Number.NEGATIVE_INFINITY,
): THREE.BufferGeometry {
  const nonIndexed = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const posOut: number[] = [];
  const normOut: number[] = [];
  const colOut: number[] = [];
  const invSpan = 1 / Math.max(0.01, maxY - minY);

  for (let gi = 0; gi < nonIndexed.length; gi++) {
    const g = nonIndexed[gi];
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');

    for (let i = 0; i + 2 < p.count; i += 3) {
      const x0 = p.getX(i), y0 = p.getY(i), z0 = p.getZ(i);
      const x1 = p.getX(i + 1), y1 = p.getY(i + 1), z1 = p.getZ(i + 1);
      const x2 = p.getX(i + 2), y2 = p.getY(i + 2), z2 = p.getZ(i + 2);

      // Cull shrub bottom-cap triangles buried on or below y=0 ground plane
      if (y0 <= cullGroundBelowY && y1 <= cullGroundBelowY && y2 <= cullGroundBelowY) {
        continue;
      }
      if (
        cullGroundBelowY > -100 &&
        (y0 + y1 + y2) / 3 < cullGroundBelowY + 0.35 &&
        (n.getY(i) + n.getY(i + 1) + n.getY(i + 2)) / 3 < -0.68
      ) {
        continue;
      }

      // Cull faces strictly enclosed inside another overlapping lobe's inscribed ellipsoid
      if (hulls && hulls.length > 1) {
        let occluded = false;
        for (let hi = 0; hi < hulls.length; hi++) {
          if (hi === gi) continue;
          const h = hulls[hi];
          if (insideHull(x0, y0, z0, h) && insideHull(x1, y1, z1, h) && insideHull(x2, y2, z2, h)) {
            occluded = true;
            break;
          }
        }
        if (occluded) continue;
      }

      for (let k = 0; k < 3; k++) {
        const vi = i + k;
        const x = p.getX(vi);
        const y = p.getY(vi);
        const z = p.getZ(vi);
        const ny = n.getY(vi);

        posOut.push(x, y, z);
        normOut.push(n.getX(vi), ny, n.getZ(vi));

        const hNorm = Math.max(0, Math.min(1, (y - minY) * invSpan));
        const upLight = 0.88 + 0.16 * Math.max(-0.5, ny);
        const shade = (aoBottom + (aoTop - aoBottom) * Math.pow(hNorm, 0.82)) * upLight;
        colOut.push(
          Math.min(1.16, shade * (0.96 + 0.08 * hNorm)),
          Math.min(1.16, shade * (0.98 + 0.05 * hNorm)),
          Math.min(1.14, shade * (1.01 - 0.06 * hNorm)),
        );
      }
    }
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normOut, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(colOut, 3));
  applyMetricBoxUVs(out, 0.30);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// Species 0: Broad Chengdu Camphor / Plane Tree canopy (香樟/法桐) — sculpted 3-lobe silhouette (~48 tris vs 100)
function createBroadleafCrownGeo(): THREE.BufferGeometry {
  const core = makeIcosaLobe(3.85, 1.24, 0.84, 1.18, 0.0, 6.2, 0.0, 0);
  const side = makeIcosaLobe(2.95, 1.18, 0.78, 1.12, 1.95, 5.45, 0.95, 0.7);
  const crown = makeIcosaLobe(2.85, 1.14, 0.78, 1.14, -1.25, 7.35, -0.65, 2.0);
  return mergeWithFoliageAO(
    [core.geo, side.geo, crown.geo],
    3.1,
    10.0,
    0.56,
    1.14,
    [core.hull, side.hull, crown.hull],
  );
}

// Species 1: Towering 4-Tier Xinglong Lake Dawn Redwood / Cypress Conifer — 20 real open tris (vs 48-72)
function createConiferCrownGeo(): THREE.BufferGeometry {
  const c1 = buildOpenPyramidGeo(3.30, 4.9, 5, 4.4, 0.0);
  const c2 = buildOpenPyramidGeo(2.68, 4.7, 5, 7.1, 0.42);
  const c3 = buildOpenPyramidGeo(1.98, 4.4, 5, 9.8, 0.84);
  const c4 = buildOpenPyramidGeo(1.28, 3.8, 5, 12.2, 1.26);
  return mergeWithFoliageAO([c1, c2, c3, c4], 2.0, 14.2, 0.54, 1.14);
}

// Species 2: Luminous Golden Chengdu Ginkgo Tree — sculpted 2-lobe silhouette (~36 tris vs 80)
function createGinkgoCrownGeo(): THREE.BufferGeometry {
  const c1 = makeIcosaLobe(3.35, 1.14, 1.06, 1.10, 0.35, 6.5, -0.30, 0);
  const c2 = makeIcosaLobe(2.65, 1.14, 0.86, 1.14, -1.35, 7.85, 0.75, 1.6);
  return mergeWithFoliageAO(
    [c1.geo, c2.geo],
    3.2,
    10.4,
    0.66,
    1.14,
    [c1.hull, c2.hull],
  );
}

// Species 3: Dense Multi-Mound Ornamental Hedge & Understory Shrub Cluster — 2 low domes, bottom culled (~28 tris vs 80)
function createShrubClusterGeo(): THREE.BufferGeometry {
  const s1 = makeIcosaLobe(2.45, 1.46, 0.66, 1.32, 0.15, 0.95, 0.0, 0);
  const s2 = makeIcosaLobe(1.88, 1.30, 0.62, 1.26, -1.65, 0.76, 0.65, 1.3);
  return mergeWithFoliageAO(
    [s1.geo, s2.geo],
    0.0,
    2.5,
    0.58,
    1.12,
    [s1.hull, s2.hull],
    0.15,
  );
}

// Species 4: Sculptural Autumn Maple & Russet Foliage (park-only) — 3 lush wide lobes (~52 tris vs 80)
function createRedMapleCrownGeo(): THREE.BufferGeometry {
  const m1 = makeIcosaLobe(3.45, 1.28, 0.72, 1.22, 0.0, 6.1, 0.0, 0);
  const m2 = makeIcosaLobe(2.70, 1.26, 0.66, 1.16, 2.05, 5.25, 0.85, 1.1);
  const m3 = makeIcosaLobe(2.55, 1.20, 0.68, 1.18, -1.65, 6.75, -0.80, 2.2);
  return mergeWithFoliageAO(
    [m1.geo, m2.geo, m3.geo],
    3.2,
    9.6,
    0.62,
    1.15,
    [m1.hull, m2.hull, m3.hull],
  );
}

// Species 5: Graceful Spreading Sakura / Begonia Blossom Tree (park-only) — 3 wide lobes (~52 tris vs 80)
function createBlossomCrownGeo(): THREE.BufferGeometry {
  const b1 = makeIcosaLobe(3.35, 1.32, 0.64, 1.26, 0.0, 5.9, 0.0, 0);
  const b2 = makeIcosaLobe(2.60, 1.28, 0.60, 1.18, 2.05, 5.3, -0.75, 0.8);
  const b3 = makeIcosaLobe(2.45, 1.22, 0.64, 1.22, -1.55, 6.45, 0.85, 2.0);
  return mergeWithFoliageAO(
    [b1.geo, b2.geo, b3.geo],
    3.4,
    9.0,
    0.72,
    1.14,
    [b1.hull, b2.hull, b3.hull],
  );
}

// 4-sided open-ended tapered trunk (8 tris vs 20; top & bottom caps are hidden inside ground/crown)
function createTrunkGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.22, 0.44, 4.8, 4, 1, true);
  g.translate(0, 2.4, 0);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

interface PlantInstance {
  x: number;
  y: number;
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
  const trunkItems: [number, number, number, number][] = [];
  const outsidePlants: [number, number, number, boolean][] = [];

  // Spatial thinning grid for non-park urban plants (compensated by slight scale bump for identical fullness)
  const urbanTreeGrid = new Set<number>();
  const urbanShrubGrid = new Set<number>();
  const URBAN_TREE_CELL = 9.6;
  const URBAN_SHRUB_CELL = 7.0;

  const allPlants = [...(bundle.vegetation ?? []), ...generateUnicornCuratedPlants()];

  for (const [x, z, scale, rawKind] of allPlants) {
    const inUnicorn = isInsideUnicornCorePlot(x, z);
    // Protect all 3 Unicorn Island pavilion plazas, water basins, sunken amphitheater, bridges & S-curve paths
    if (inUnicorn && isUnicornPlantingExcluded(x, z)) continue;

    const isPark = inUnicorn || isParkZone(x, z);
    const groundY = inUnicorn ? Math.max(0, getUnicornGroundY(x, z) - 0.10) : 0;

    if (isPark) {
      if (rawKind === 3) {
        buckets[3].push({ x, y: groundY, z, scale, isPark: true, extraFlag: 0 });
        continue;
      }

      // Smooth spatial grove fields (~110..160m patches) so park autumn colors form natural groves!
      const goldGrove = wFbm(x * 0.0065 + 3.2, z * 0.0065 - 5.1);
      const redGrove = wFbm(x * 0.0072 - 8.4, z * 0.0072 + 4.7);
      const blushGrove = wFbm(x * 0.0085 + 14.1, z * 0.0085 + 9.3);

      let outKind = 0;
      let extraFlag = 0;
      if (inUnicorn) {
        // Refined Unicorn Island botanical palette: lush emerald camphor/cypress + restrained gold ginkgo & soft blossom
        if (rawKind === 1) {
          outKind = 1;
        } else if (rawKind === 2 || goldGrove > 0.61) {
          outKind = 2;
        } else if (rawKind === 5 || blushGrove > 0.72) {
          outKind = 5;
        } else {
          outKind = 0;
        }
      } else if (rawKind === 1) {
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

      buckets[outKind].push({ x, y: groundY, z, scale, isPark: true, extraFlag });
      trunkItems.push([x, groundY, z, scale]);
    } else {
      const isShrub = rawKind === 3;
      const cell = isShrub ? URBAN_SHRUB_CELL : URBAN_TREE_CELL;
      const grid = isShrub ? urbanShrubGrid : urbanTreeGrid;
      const gx = Math.round(x / cell) + 4096;
      const gz = Math.round(z / cell) + 4096;
      const key = gx * 8192 + gz;
      if (grid.has(key)) continue;
      grid.add(key);

      // Tighten scale variation outside the park so street rows & courtyards stay lush and orderly
      const tNorm = Math.min(1, Math.max(0, (scale - 0.75) / 0.85));
      const cleanScale = isShrub ? 0.90 + tNorm * 0.30 : 0.93 + tNorm * 0.31;
      outsidePlants.push([x, z, cleanScale, isShrub]);

      if (isShrub) {
        buckets[3].push({ x, y: 0, z, scale: cleanScale, isPark: false, extraFlag: 0 });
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
        buckets[outKind].push({ x, y: 0, z, scale: cleanScale, isPark: false, extraFlag: 0 });
        trunkItems.push([x, 0, z, cleanScale]);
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
  const trunksGroup = new THREE.Group();
  trunksGroup.name = 'veg_trunks_group';
  const shrubsGroup = new THREE.Group();
  shrubsGroup.name = 'veg_shrubs_group';
  group.add(trunksGroup, shrubsGroup);

  const finalizeChunkCulling = (inst: THREE.InstancedMesh, padRadius: number) => {
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
    if (inst.boundingSphere) {
      inst.boundingSphere.radius += padRadius;
    }
    inst.frustumCulled = true;
  };

  // Spatial chunk helper: splits large InstancedMesh layers into gridN x gridN cells for GPU frustum & shadow culling
  function chunkItems<T>(
    items: T[],
    getX: (it: T) => number,
    getZ: (it: T) => number,
    gridN: number,
  ): T[][] {
    if (gridN <= 1 || items.length < 400) return [items];
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < items.length; i++) {
      const x = getX(items[i]);
      const z = getZ(items[i]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const invX = gridN / Math.max(1, maxX - minX + 1e-3);
    const invZ = gridN / Math.max(1, maxZ - minZ + 1e-3);
    const cells: T[][] = Array.from({ length: gridN * gridN }, () => []);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const cx = Math.min(gridN - 1, Math.max(0, Math.floor((getX(it) - minX) * invX)));
      const cz = Math.min(gridN - 1, Math.max(0, Math.floor((getZ(it) - minZ) * invZ)));
      cells[cz * gridN + cx].push(it);
    }
    return cells.filter((c) => c.length > 0);
  }

  // Shared tree trunks split into 4x4 frustum-culled chunks (hidden in reflection, depth & bloom passes)
  if (trunkItems.length > 0) {
    const trunkGeo = createTrunkGeo();
    disposables.push(trunkGeo);
    const cells = chunkItems(trunkItems, (it) => it[0], (it) => it[2], 4);
    cells.forEach((cell, ci) => {
      const inst = new THREE.InstancedMesh(trunkGeo, barkMat, cell.length);
      inst.name = `veg_trunks_${ci}`;
      inst.castShadow = false;
      inst.receiveShadow = true;
      for (let i = 0; i < cell.length; i++) {
        const [x, y, z, sc] = cell[i];
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, ((ci * 97 + i) * 1.618) % 6.283, 0);
        dummy.scale.set(sc, sc, sc);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
      }
      inst.instanceMatrix.needsUpdate = true;
      finalizeChunkCulling(inst, 6);
      trunksGroup.add(inst);
    });
  }

  const buildLayer = (
    name: string,
    data: PlantInstance[],
    geo: THREE.BufferGeometry,
    mat: THREE.MeshStandardMaterial,
    castShadow: boolean,
    gridN: number,
    parent: THREE.Group,
    colorFn: (item: PlantInstance, idx: number, out: THREE.Color) => void,
  ): void => {
    if (data.length === 0) {
      geo.dispose();
      return;
    }
    disposables.push(geo);
    const cells = chunkItems(data, (it) => it.x, (it) => it.z, gridN);
    cells.forEach((cell, ci) => {
      const inst = new THREE.InstancedMesh(geo, mat, cell.length);
      inst.name = `${name}_${ci}`;
      inst.castShadow = castShadow;
      inst.receiveShadow = true;

      for (let i = 0; i < cell.length; i++) {
        const item = cell[i];
        const seedIdx = ci * 131 + i;
        const yaw = (seedIdx * 2.39996) % 6.28318;
        const yStretch = item.isPark
          ? 0.90 + ((seedIdx * 37) % 10) * 0.022
          : 0.93 + ((seedIdx * 29) % 8) * 0.018;
        dummy.position.set(item.x, item.y, item.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(item.scale, item.scale * yStretch, item.scale);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);

        colorFn(item, seedIdx, color);
        inst.setColorAt(i, color);
      }
      inst.instanceMatrix.needsUpdate = true;
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      finalizeChunkCulling(inst, 14);
      parent.add(inst);
    });
  };

  // 0. Broadleaf street, courtyard & park trees — coherent spatial multi-saturation greens!
  buildLayer('veg_broadleaf', buckets[0], createBroadleafCrownGeo(), broadleafMat, true, 4, group, (it, _i, out) => {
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
  buildLayer('veg_conifer', buckets[1], createConiferCrownGeo(), coniferMat, true, 2, group, (it, _i, out) => {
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
  buildLayer('veg_ginkgo', buckets[2], createGinkgoCrownGeo(), ginkgoMat, true, 3, group, (it, _i, out) => {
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
  buildLayer('veg_shrubs', buckets[3], createShrubClusterGeo(), shrubMat, false, 4, shrubsGroup, (it, _i, out) => {
    const p = wFbm(it.x * 0.0055 - 6.2, it.z * 0.0055 + 14.8);
    const sPatch = wFbm(it.x * 0.0042 + 19.1, it.z * 0.0042 - 8.7);
    const j = microHash(it.x, it.z, 6);
    const h = 0.270 + p * 0.090 + j * 0.020;
    const s = (it.isPark ? 0.28 : 0.22) + sPatch * 0.22 + j * 0.035;
    const l = 0.21 + p * 0.11 + j * 0.025;
    out.setHSL(h, Math.max(0.16, Math.min(0.50, s)), Math.max(0.18, Math.min(0.35, l)), THREE.SRGBColorSpace);
  });

  // 4. Waterfront Park ONLY: Cohesive Autumn Russet-Crimson Red Maple Groves (成片红枫/彩叶)
  buildLayer('veg_maple_red', buckets[4], createRedMapleCrownGeo(), mapleMat, true, 2, group, (it, _i, out) => {
    const p = wFbm(it.x * 0.0085 - 3.9, it.z * 0.0085 + 11.4);
    const j = microHash(it.x, it.z, 7);
    const h = 0.026 + p * 0.042 + j * 0.014; // restrained terracotta-crimson <-> burnt amber
    const s = 0.48 + p * 0.16 + j * 0.04;
    const l = 0.32 + p * 0.10 + j * 0.03;
    out.setHSL(h, Math.min(0.68, s), Math.min(0.45, l), THREE.SRGBColorSpace);
  });

  // 5. Waterfront Park ONLY: Delicate Soft-Blush Cherry / Begonia Accent Groves (滨湖淡粉花树)
  buildLayer('veg_blossom_pink', buckets[5], createBlossomCrownGeo(), blossomMat, true, 2, group, (it, _i, out) => {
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
  const tmpTint = new THREE.Color();

  return {
    group,
    outsidePlants,
    setShrubsVisible(visible: boolean) {
      shrubsGroup.visible = visible;
    },
    setTrunksVisible(visible: boolean) {
      trunksGroup.visible = visible;
    },
    updateSolar(solar: SolarState) {
      const goldenFactor = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 16) * (1 - solar.nightGlow);
      if (solar.nightGlow > 0.35) {
        tmpTint.copy(dayTint).lerp(nightTint, solar.nightGlow * 0.88);
      } else {
        tmpTint.copy(dayTint).lerp(sunsetTint, goldenFactor * 0.42);
      }
      broadleafMat.color.copy(tmpTint);
      coniferMat.color.copy(tmpTint);
      ginkgoMat.color.copy(tmpTint);
      mapleMat.color.copy(tmpTint);
      blossomMat.color.copy(tmpTint);
      shrubMat.color.copy(tmpTint);
      barkMat.color.copy(barkDay).lerp(barkNight, solar.nightGlow * 0.8);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
