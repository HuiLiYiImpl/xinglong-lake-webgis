import * as THREE from 'three';
import type { SolarState } from '../geo/types';
import { applyMetricBoxUVs, type ArchitecturalTextureLibrary } from './textures';

export interface DenseVegetationSystem {
  group: THREE.Group;
  updateSolar: (solar: SolarState) => void;
  dispose: () => void;
}

/**
 * Merges non-indexed BufferGeometries and bakes vertical ambient-occlusion vertex colors
 * (deep shaded lower/inner crown -> bright sunlit upper crown) so 100,000+ instanced trees
 * read as volumetric, richly layered multi-season park-city foliage.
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

// Species 2: Luminous Golden Chengdu Ginkgo Tree (成都明金银杏)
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

  return mergeWithFoliageAO([c1, c2, c3, c4], 3.5, 10.6, 0.68, 1.15);
}

// Species 3: Dense Multi-Mound Ornamental Hedge & Flowering Shrub Cluster (密植灌木/绿篱)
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

// Species 4: Sculptural Crimson / Flame-Amber Autumn Maple & Red-Tipped Foliage (红枫/秋色彩叶树)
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

  return mergeWithFoliageAO([m1, m2, m3, m4], 3.2, 9.6, 0.64, 1.16);
}

// Species 5: Graceful Spreading Sakura / Crepe-Myrtle / Begonia Blossom Tree (樱花/紫薇/海棠花树)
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

/**
 * Renders 100,000+ dense multi-color park-city trees & shrubs in just 7 WebGL2 InstancedMesh draw calls:
 * - 0: Emerald Camphor/Plane Broadleaf
 * - 1: Deep Pine/Jade Dawn Redwood Conifer
 * - 2: Pure Sunlit Golden Chengdu Ginkgo (un-tinted by green grass texture!)
 * - 3: Multi-tone Hedges & Flowering Shrubs
 * - 4: Crimson & Flame-Amber Autumn Red Maple
 * - 5: Dreamy Sakura Blush, Crepe-Myrtle Rose & Ivory Magnolia Blossom Trees
 */
export function createDenseVegetation(
  items: [number, number, number, number][],
  texLib: ArchitecturalTextureLibrary | null,
): DenseVegetationSystem {
  const group = new THREE.Group();
  group.name = 'dense_park_city_vegetation';
  const disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  const buckets: [number, number, number][][] = [[], [], [], [], [], []];
  const trunkItems: [number, number, number][] = [];

  for (const [x, z, scale, kind] of items) {
    const k = kind >= 0 && kind <= 5 ? kind : 0;
    buckets[k].push([x, z, scale]);
    if (k !== 3) trunkItems.push([x, z, scale]);
  }

  const barkMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x5c4634),
    roughness: 0.94,
    metalness: 0.0,
    map: texLib?.woodTeak.map ?? null,
  });

  // Evergreen broadleaf & conifers use botanical turf diffuse + normalMap for rich mossy architectural depth
  const broadleafMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.88,
    metalness: 0.0,
    map: texLib?.turfGarden.map ?? null,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.55, 0.55),
  });

  const coniferMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    map: texLib?.turfGarden.map ?? null,
    normalMap: texLib?.turfGarden.normalMap ?? null,
    normalScale: new THREE.Vector2(0.5, 0.5),
  });

  // Sunlit chartreuse, autumn bronze-olive & airy willow canopies keep normalMap + AO vertexColors
  // for crisp, cohesive Field Operations landscape masterplan color separation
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
    normalScale: new THREE.Vector2(0.5, 0.5),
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

  const buildLayer = (
    name: string,
    data: [number, number, number][],
    geo: THREE.BufferGeometry,
    mat: THREE.MeshStandardMaterial,
    castShadow: boolean,
    colorFn: (idx: number, out: THREE.Color) => void,
  ) => {
    if (data.length === 0) {
      geo.dispose();
      return;
    }
    disposables.push(geo);
    const inst = new THREE.InstancedMesh(geo, mat, data.length);
    inst.name = name;
    inst.frustumCulled = false;
    inst.castShadow = castShadow;
    inst.receiveShadow = true;

    data.forEach(([x, z, sc], i) => {
      const yaw = (i * 2.39996) % 6.28318;
      const yStretch = 0.88 + ((i * 37) % 10) * 0.028;
      dummy.position.set(x, 0, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(sc, sc * yStretch, sc);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      colorFn(i, color);
      inst.setColorAt(i, color);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  };

  // 0. Broadleaf street & park trees (deep architectural forest olive, moss & botanical sage)
  buildLayer('veg_broadleaf', buckets[0], createBroadleafCrownGeo(), broadleafMat, true, (i, out) => {
    const h = 0.23 + ((i * 17) % 12) * 0.015; // warm deep olive <-> cool botanical spruce-sage
    const s = 0.24 + ((i * 23) % 7) * 0.024;
    const l = 0.40 + ((i * 13) % 9) * 0.026; // rich dark-to-mid woodland canopy over sunlit lawns
    out.setHSL(h, s, l, THREE.SRGBColorSpace);
  });

  // 1. Lakeside Dawn Redwood & Cypress Conifers (deep coastal blue-spruce & evergreen pine-teal)
  buildLayer('veg_conifer', buckets[1], createConiferCrownGeo(), coniferMat, true, (i, out) => {
    const bronzeAccent = i % 8 === 0;
    const h = bronzeAccent ? 0.16 + ((i * 7) % 4) * 0.010 : 0.42 + ((i * 19) % 8) * 0.010;
    const s = bronzeAccent ? 0.36 : 0.42 + ((i * 11) % 6) * 0.022;
    const l = bronzeAccent ? 0.42 : 0.30 + ((i * 29) % 7) * 0.020;
    out.setHSL(h, s, l, THREE.SRGBColorSpace);
  });

  // 2. Refined Sunlit Olive-Gold / Warm Chartreuse Ginkgo (大师规划暖橄榄金/秋苔绿，克制不发白)
  buildLayer('veg_ginkgo', buckets[2], createGinkgoCrownGeo(), ginkgoMat, true, (i, out) => {
    const h = 0.162 + ((i * 7) % 7) * 0.006;
    const s = 0.38 + ((i * 13) % 5) * 0.026;
    const l = 0.38 + ((i * 17) % 5) * 0.020;
    out.setHSL(h, s, l, THREE.SRGBColorSpace);
  });

  // 3. Dense Botanical Groundcover Shrubs & Riparian Hedges (deep moss-sage & spruce understory)
  buildLayer('veg_shrubs', buckets[3], createShrubClusterGeo(), shrubMat, false, (i, out) => {
    if (i % 15 === 0) {
      out.setHSL(0.155 + ((i * 5) % 4) * 0.008, 0.36, 0.40, THREE.SRGBColorSpace); // warm dry-meadow olive-ochre
    } else if (i % 19 === 0) {
      out.setHSL(0.35 + ((i * 7) % 4) * 0.012, 0.26, 0.36, THREE.SRGBColorSpace); // coastal sage-teal shrub
    } else {
      const h = 0.28 + ((i * 31) % 11) * 0.014;
      const s = 0.32 + ((i * 17) % 6) * 0.024;
      const l = 0.23 + ((i * 19) % 8) * 0.020;
      out.setHSL(h, s, l, THREE.SRGBColorSpace);
    }
  });

  // 4. Architectural Olive-Bronze & Muted Autumn Ochre-Moss Canopy (深橄榄古铜与林间暖苔色)
  buildLayer('veg_maple_red', buckets[4], createRedMapleCrownGeo(), mapleMat, true, (i, out) => {
    const variant = i % 3;
    const h =
      variant === 0
        ? 0.145 + ((i * 5) % 5) * 0.006
        : variant === 1
          ? 0.180 + ((i * 7) % 5) * 0.007
          : 0.120 + ((i * 3) % 4) * 0.006;
    const s = 0.30 + ((i * 11) % 5) * 0.024;
    const l = 0.31 + ((i * 13) % 5) * 0.020;
    out.setHSL(h, s, l, THREE.SRGBColorSpace);
  });

  // 5. Sunlit Botanical Chartreuse-Olive & Fresh Sage Canopy (通透橄榄嫩绿与林间浅绿，绝不发白抢戏)
  buildLayer('veg_blossom_pink', buckets[5], createBlossomCrownGeo(), blossomMat, true, (i, out) => {
    const isWarmOlive = i % 5 === 0;
    const h = isWarmOlive ? 0.195 + ((i * 5) % 4) * 0.008 : 0.245 + ((i * 7) % 7) * 0.010;
    const s = isWarmOlive ? 0.34 : 0.30 + ((i * 13) % 5) * 0.024;
    const l = isWarmOlive ? 0.44 : 0.37 + ((i * 11) % 5) * 0.022;
    out.setHSL(h, s, l, THREE.SRGBColorSpace);
  });

  const dayTint = new THREE.Color(0xffffff);
  const sunsetTint = new THREE.Color(0xffdec2);
  const nightTint = new THREE.Color(0x425364);
  const barkDay = new THREE.Color(0x5c4634);
  const barkNight = new THREE.Color(0x282422);

  return {
    group,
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
