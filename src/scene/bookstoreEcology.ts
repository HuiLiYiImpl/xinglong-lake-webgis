import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import { LANDMARK_PLACEMENTS } from '../geo/landmarks';
import type { SolarState } from '../geo/types';
import { WATER_LEVEL_Y } from './water';

export interface BookstoreEcologySystem {
  group: THREE.Group;
  update: (timeSec: number, solar: SolarState, cameraPos: THREE.Vector3) => void;
  setReflectionPassMode: (inReflection: boolean) => void;
  dispose: () => void;
}

interface FishTrack {
  cx: number;
  cz: number;
  rx: number;
  rz: number;
  yBase: number;
  yAmp: number;
  speed: number;
  phase: number;
  scale: number;
  figure8: boolean;
}

function makeHash(seed: number): () => number {
  let s = (seed * 1664525 + 1013904223) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Builds a clean, low-poly organic koi/carp mesh oriented along +Z (nose at +0.52, tail tip at -0.58)
 * so vertex shaders can flex the tail smoothly as a function of -z.
 */
function buildKoiGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Cross-section stations along Z (nose -> body -> peduncle -> forked tail)
  const rings: { z: number; rx: number; ry: number; yOff: number }[] = [
    { z: 0.50, rx: 0.015, ry: 0.015, yOff: 0.0 },
    { z: 0.34, rx: 0.115, ry: 0.095, yOff: 0.01 },
    { z: 0.14, rx: 0.145, ry: 0.125, yOff: 0.015 },
    { z: -0.08, rx: 0.112, ry: 0.105, yOff: 0.008 },
    { z: -0.28, rx: 0.056, ry: 0.062, yOff: 0.0 },
    { z: -0.44, rx: 0.022, ry: 0.036, yOff: 0.0 },
    { z: -0.64, rx: 0.010, ry: 0.135, yOff: 0.005 }, // fanned caudal tail fin
  ];

  const segs = 8;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    const vCoord = r / (rings.length - 1);
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions.push(ca * ring.rx, sa * ring.ry + ring.yOff, ring.z);
      const nx = ca / Math.max(0.01, ring.rx);
      const ny = sa / Math.max(0.01, ring.ry);
      const inv = 1 / Math.hypot(nx, ny, 0.25);
      normals.push(nx * inv, ny * inv, 0.25 * inv);
      uvs.push(s / segs, vCoord);
    }
  }

  const stride = segs + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < segs; s++) {
      const a = r * stride + s;
      const b = a + 1;
      const c = (r + 1) * stride + s;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  // Add sleek horizontal pectoral fins (left & right) + dorsal fin ridge
  const addTri = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    n: [number, number, number],
  ) => {
    const base = positions.length / 3;
    positions.push(...p0, ...p1, ...p2);
    normals.push(...n, ...n, ...n);
    uvs.push(0.5, 0.5, 0.5, 0.5, 0.5, 0.5);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 1);
  };

  // Pectoral fins
  addTri([0.11, -0.02, 0.22], [0.27, -0.05, 0.04], [0.10, -0.03, 0.06], [0, 1, 0]);
  addTri([-0.11, -0.02, 0.22], [-0.27, -0.05, 0.04], [-0.10, -0.03, 0.06], [0, 1, 0]);
  // Dorsal fin
  addTri([0, 0.11, 0.14], [0, 0.21, -0.10], [0, 0.08, -0.18], [1, 0, 0]);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Builds a gracefully tapered, slightly arched aquatic grass / reed blade (base at y=0, tip at y=1).
 */
function buildAquaticBladeGeometry(): THREE.BufferGeometry {
  const segs = 5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = 0.042 * (1 - t * 0.85);
    const bend = t * t * 0.14;
    positions.push(-w, t, bend);
    positions.push(w, t, bend);
    normals.push(0, 0.2, 0.98, 0, 0.2, 0.98);
    uvs.push(0, t, 1, t);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Lightweight, distance-culled underwater ecology diorama directly outside the
 * MUDA Xinglong Lake Bookstore's -1.08m submerged glass curtain wall:
 * - Soft-feathered pebble river shoal + submerged boulders
 * - Swaying underwater aquatic grass & pier-side lakeside reeds
 * - 11 gently cruising koi / silver lake fish with shader tail undulation
 * - Zero PointLights: soft animated riverbed caustic & night warm amber glass spill shader!
 */
export function createBookstoreEcology(): BookstoreEcologySystem {
  const spec = LANDMARK_PLACEMENTS.find((p) => p.id === 'bookstore');
  const [bx, bz] = lngLatToLocalXZ(spec?.lng ?? 104.07594, spec?.lat ?? 30.39666);
  const rotY = ((spec?.rotYDeg ?? 51.6) * Math.PI) / 180;

  const group = new THREE.Group();
  group.name = 'bookstore_underwater_ecology';
  group.position.set(bx, WATER_LEVEL_Y, bz);
  group.rotation.y = rotY;

  const anchorWorld = new THREE.Vector3(bx, WATER_LEVEL_Y, bz);
  const rnd = makeHash(2026);
  const disposables: { dispose: () => void }[] = [];

  // Shared shader uniforms
  const uTime = { value: 0 };
  const uNightGlow = { value: 0 };

  // =========================================================================
  // 1. SOFT-FEATHERED SUBMERGED RIVERBED SHOAL + CAUSTICS / NIGHT AMBER SPILL
  // =========================================================================
  // Sits at y = -1.16m directly outside NW lake glass (z_local = -5.55m -> -15.5m)
  const shoalGeo = new THREE.PlaneGeometry(46, 11.5, 24, 8);
  shoalGeo.rotateX(-Math.PI / 2);
  const shoalPos = shoalGeo.getAttribute('position');
  for (let i = 0; i < shoalPos.count; i++) {
    const x = shoalPos.getX(i);
    const z = shoalPos.getZ(i);
    // Slight natural riverbed undulation gently sloping deeper away from the glass
    const wave = Math.sin(x * 0.24) * 0.045 + Math.cos(z * 0.55) * 0.035;
    const slope = (z + 5.75) * 0.025; // slightly deeper further into lake (-z)
    shoalPos.setY(i, wave + slope);
  }
  shoalGeo.computeVertexNormals();
  disposables.push(shoalGeo);

  const shoalMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime,
      uNightGlow,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vLocal;
      void main() {
        vUv = uv;
        vLocal = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uNightGlow;
      varying vec2 vUv;
      varying vec3 vLocal;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float causticPattern(vec2 p, float t) {
        float c1 = sin(p.x * 2.1 + t * 1.15 + sin(p.y * 1.7 - t * 0.8));
        float c2 = cos(p.y * 2.4 - t * 0.95 + cos(p.x * 1.9 + t * 0.7));
        float v = abs(c1 + c2) * 0.5;
        return pow(clamp(1.0 - v, 0.0, 1.0), 3.2);
      }

      void main() {
        // vUv.y = 1 near glass (z ~ -5.55), vUv.y = 0 far into lake (z ~ -16.5)
        // Organic curved radial fade so NO rectangular plane edge ever appears underwater!
        float nx = (vUv.x - 0.5) * 2.02;
        float ny = (1.0 - vUv.y) * 1.10;
        float orgWarp = sin(vLocal.x * 0.24 + 0.7) * 0.08 + cos(vLocal.x * 0.53) * 0.05;
        float radial = length(vec2(nx * 0.96, ny + orgWarp));
        float nearSoft = smoothstep(1.0, 0.92, vUv.y);
        float mask = smoothstep(1.02, 0.22, radial) * (0.72 + 0.28 * nearSoft);
        if (mask < 0.01) discard;

        // Warm river-gravel bed blending seamlessly outward into natural Xinglong deep teal lakebed
        vec2 grid = vLocal.xz * 2.4;
        float grain = hash21(floor(grid));
        float innerShoal = smoothstep(0.95, 0.28, radial);
        vec3 deepBed = vec3(0.08, 0.22, 0.27);
        vec3 shallowBed = mix(vec3(0.22, 0.35, 0.33), vec3(0.38, 0.45, 0.38), grain * 0.65 + 0.25);
        vec3 bedDay = mix(deepBed, shallowBed, innerShoal);
        vec3 bedNight = vec3(0.03, 0.07, 0.09);
        vec3 col = mix(bedDay, bedNight, uNightGlow);

        // Daytime turquoise-gold solar caustics dancing on riverbed pebbles
        float caust = causticPattern(vLocal.xz * 0.55, uTime) * 0.55 +
                      causticPattern(vLocal.xz * 0.95 + 3.1, uTime * 1.25) * 0.45;
        col += vec3(0.30, 0.54, 0.48) * caust * (1.0 - uNightGlow * 0.78) * 0.36 * innerShoal;

        // Soft warm amber light spill pouring out of the submerged glass at dusk/night
        float nearGlass = pow(clamp(vUv.y, 0.0, 1.0), 2.35);
        float glassSpan = smoothstep(0.08, 0.22, vUv.x) * smoothstep(0.92, 0.78, vUv.x);
        float ripple = 0.88 + 0.12 * sin(vLocal.x * 0.9 + uTime * 1.8 + caust * 3.0);
        float spill = nearGlass * glassSpan * ripple;
        col += vec3(1.02, 0.68, 0.28) * spill * (0.10 + uNightGlow * 0.62);

        float alpha = mask * mix(0.58, 0.80, nearGlass) * mix(1.0, 0.78, uNightGlow);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  disposables.push(shoalMat);

  const shoalMesh = new THREE.Mesh(shoalGeo, shoalMat);
  shoalMesh.position.set(0, -1.20, -10.95);
  shoalMesh.renderOrder = 2;
  shoalMesh.frustumCulled = false;
  group.add(shoalMesh);

  // =========================================================================
  // 2. INSTANCED SUBMERGED RIVER PEBBLES & MOSSY BOULDERS
  // =========================================================================
  const pebbleGeo = new THREE.DodecahedronGeometry(0.24, 1);
  disposables.push(pebbleGeo);
  const pebbleMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.04,
  });
  disposables.push(pebbleMat);

  const PEBBLE_COUNT = 110;
  const pebbles = new THREE.InstancedMesh(pebbleGeo, pebbleMat, PEBBLE_COUNT);
  pebbles.castShadow = false;
  pebbles.receiveShadow = false;
  pebbles.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const pebblePalette = [0x6e7874, 0x868a7e, 0x576664, 0x9c9684, 0x4f6158];

  for (let i = 0; i < PEBBLE_COUNT; i++) {
    const x = (rnd() - 0.5) * 41.0;
    const z = -6.05 - Math.pow(rnd(), 1.35) * 6.4;
    const sx = 0.45 + rnd() * 1.65;
    const sy = 0.25 + rnd() * 0.55;
    const sz = 0.45 + rnd() * 1.55;
    dummy.position.set(x, -1.16 + sy * 0.08, z);
    dummy.rotation.set(rnd() * 0.5, rnd() * Math.PI * 2, rnd() * 0.5);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    pebbles.setMatrixAt(i, dummy.matrix);

    tmpColor.setHex(pebblePalette[Math.floor(rnd() * pebblePalette.length)]);
    tmpColor.offsetHSL(0, 0, (rnd() - 0.5) * 0.08);
    pebbles.setColorAt(i, tmpColor);
  }
  pebbles.instanceMatrix.needsUpdate = true;
  if (pebbles.instanceColor) pebbles.instanceColor.needsUpdate = true;
  group.add(pebbles);

  // =========================================================================
  // 3. SWAYING UNDERWATER AQUATIC GRASS + LAKESIDE PIER REEDS (1 InstancedMesh)
  // =========================================================================
  const bladeGeo = buildAquaticBladeGeometry();
  disposables.push(bladeGeo);

  const grassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });
  grassMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        varying float vBladeT;
      `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vBladeT = uv.y;
        float instSeed = instanceMatrix[3][0] * 0.73 + instanceMatrix[3][2] * 1.19;
        float sway = sin(uTime * 1.55 + instSeed) * 0.18 + cos(uTime * 0.92 + instSeed * 1.7) * 0.08;
        transformed.x += sway * uv.y * uv.y;
        transformed.z += cos(uTime * 1.25 + instSeed * 0.85) * 0.10 * uv.y * uv.y;
      `,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying float vBladeT;
      `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #include <color_fragment>
        diffuseColor.rgb *= mix(0.62, 1.18, vBladeT);
      `,
      );
  };
  disposables.push(grassMat);

  const UNDERWATER_CLUMPS = 26;
  const BLADES_PER_CLUMP = 8;
  const PIER_REEDS = 48;
  const TOTAL_BLADES = UNDERWATER_CLUMPS * BLADES_PER_CLUMP + PIER_REEDS;

  const aquaticGrass = new THREE.InstancedMesh(bladeGeo, grassMat, TOTAL_BLADES);
  aquaticGrass.castShadow = false;
  aquaticGrass.receiveShadow = false;
  aquaticGrass.frustumCulled = false;

  let bIdx = 0;
  // Underwater swaying Vallisneria / aquatic grass clusters framing the submerged glass
  for (let c = 0; c < UNDERWATER_CLUMPS; c++) {
    const cx = -18.5 + (c / (UNDERWATER_CLUMPS - 1)) * 37.0 + (rnd() - 0.5) * 1.2;
    const cz = -6.05 - rnd() * 4.8;
    for (let k = 0; k < BLADES_PER_CLUMP; k++) {
      const a = rnd() * Math.PI * 2;
      const rad = rnd() * 0.42;
      const h = 0.46 + rnd() * 0.46; // stays cleanly submerged below y = -0.15m!
      dummy.position.set(cx + Math.cos(a) * rad, -1.16, cz + Math.sin(a) * rad);
      dummy.rotation.set((rnd() - 0.5) * 0.18, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.18);
      dummy.scale.set(0.9 + rnd() * 0.6, h, 1.0);
      dummy.updateMatrix();
      aquaticGrass.setMatrixAt(bIdx, dummy.matrix);

      tmpColor.setHSL(0.36 + (rnd() - 0.5) * 0.06, 0.44 + rnd() * 0.14, 0.30 + rnd() * 0.14);
      aquaticGrass.setColorAt(bIdx, tmpColor);
      bIdx++;
    }
  }

  // Graceful above-water shoreline reeds flanking the SW & NE cantilevered pier pilings
  for (let r = 0; r < PIER_REEDS; r++) {
    const isEast = r >= PIER_REEDS / 2;
    const cx = (isEast ? 22.8 : -22.8) + (rnd() - 0.5) * 6.2;
    const cz = -3.4 - rnd() * 2.2;
    const h = 1.35 + rnd() * 0.95; // rises gracefully ~0.3..1.1m above waterline!
    dummy.position.set(cx, -1.05, cz);
    dummy.rotation.set((rnd() - 0.5) * 0.16, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.16);
    dummy.scale.set(0.85 + rnd() * 0.45, h, 1.0);
    dummy.updateMatrix();
    aquaticGrass.setMatrixAt(bIdx, dummy.matrix);

    tmpColor.setHSL(0.24 + (rnd() - 0.5) * 0.05, 0.34 + rnd() * 0.14, 0.36 + rnd() * 0.14);
    aquaticGrass.setColorAt(bIdx, tmpColor);
    bIdx++;
  }

  aquaticGrass.instanceMatrix.needsUpdate = true;
  if (aquaticGrass.instanceColor) aquaticGrass.instanceColor.needsUpdate = true;
  group.add(aquaticGrass);

  // =========================================================================
  // 4. ANIMATED CRUISING KOI & SILVER LAKE FISH (1 InstancedMesh, 11 Fish!)
  // =========================================================================
  const fishGeo = buildKoiGeometry();
  disposables.push(fishGeo);

  const fishMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.28,
    metalness: 0.12,
    emissive: new THREE.Color(0x3a2414),
    emissiveIntensity: 0.18,
  });
  fishMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
      `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        float tailMask = clamp((0.35 - position.z) / 1.0, 0.0, 1.0);
        float fishSeed = instanceMatrix[3][0] * 0.41 + instanceMatrix[3][2] * 0.77;
        float wiggle = sin(uTime * 6.4 - position.z * 6.5 + fishSeed) * 0.14 * tailMask * tailMask;
        transformed.x += wiggle;
      `,
      );
  };
  disposables.push(fishMat);

  const fishTracks: FishTrack[] = [
    { cx: -12.0, cz: -7.5, rx: 4.8, rz: 1.35, yBase: -0.44, yAmp: 0.08, speed: 0.24, phase: 0.2, scale: 0.78, figure8: true },
    { cx: -6.5, cz: -8.6, rx: 5.4, rz: 1.75, yBase: -0.58, yAmp: 0.10, speed: -0.20, phase: 1.5, scale: 0.88, figure8: false },
    { cx: -1.5, cz: -7.2, rx: 4.4, rz: 1.15, yBase: -0.36, yAmp: 0.07, speed: 0.28, phase: 2.8, scale: 0.72, figure8: true },
    { cx: 3.5, cz: -8.4, rx: 5.6, rz: 1.80, yBase: -0.62, yAmp: 0.11, speed: 0.19, phase: 4.1, scale: 0.94, figure8: false },
    { cx: 9.2, cz: -7.4, rx: 4.6, rz: 1.30, yBase: -0.42, yAmp: 0.08, speed: -0.25, phase: 5.2, scale: 0.82, figure8: true },
    { cx: 14.2, cz: -8.3, rx: 4.2, rz: 1.55, yBase: -0.54, yAmp: 0.09, speed: 0.22, phase: 0.9, scale: 0.76, figure8: false },
    { cx: -9.5, cz: -9.8, rx: 6.0, rz: 1.65, yBase: -0.72, yAmp: 0.09, speed: 0.18, phase: 3.4, scale: 0.84, figure8: false },
    { cx: 1.2, cz: -9.6, rx: 6.4, rz: 1.70, yBase: -0.68, yAmp: 0.09, speed: -0.21, phase: 2.1, scale: 0.90, figure8: true },
    { cx: 11.8, cz: -9.7, rx: 5.2, rz: 1.50, yBase: -0.74, yAmp: 0.08, speed: 0.23, phase: 4.9, scale: 0.74, figure8: false },
    { cx: -4.2, cz: -6.8, rx: 3.6, rz: 0.85, yBase: -0.34, yAmp: 0.06, speed: 0.31, phase: 5.8, scale: 0.64, figure8: true },
    { cx: 6.8, cz: -6.9, rx: 3.8, rz: 0.90, yBase: -0.38, yAmp: 0.06, speed: -0.29, phase: 1.1, scale: 0.68, figure8: true },
  ];

  // Classic Nishikigoi & shimmering Xinglong Lake carp palette
  const fishColors = [
    0xf25c2a, // vermilion Kohaku koi
    0xf6b83e, // golden Yamabuki koi
    0xfff3e0, // ivory platinum koi
    0xe84824, // deep crimson koi
    0xf4a236, // amber gold koi
    0xd8e4ea, // shimmering silver carp
    0xf06d34, // tangerine koi
    0xffeed4, // cream pearl koi
    0xe88e2e, // honey gold koi
    0xd0dee4, // silver-blue dace
    0xf25828, // coral koi
  ];

  const koiMesh = new THREE.InstancedMesh(fishGeo, fishMat, fishTracks.length);
  koiMesh.castShadow = false;
  koiMesh.receiveShadow = false;
  koiMesh.frustumCulled = false;

  for (let i = 0; i < fishTracks.length; i++) {
    tmpColor.setHex(fishColors[i % fishColors.length]);
    koiMesh.setColorAt(i, tmpColor);
  }
  if (koiMesh.instanceColor) koiMesh.instanceColor.needsUpdate = true;
  group.add(koiMesh);

  let lastWantedVisible = true;
  let inReflPass = false;

  const evalFishPos = (tr: FishTrack, t: number): [number, number, number] => {
    const a = t * tr.speed + tr.phase;
    const x = tr.cx + Math.cos(a) * tr.rx;
    const z = tr.figure8
      ? tr.cz + Math.sin(a * 2.0) * tr.rz * 0.72
      : tr.cz + Math.sin(a) * tr.rz;
    const y = tr.yBase + Math.sin(a * 1.7 + tr.phase) * tr.yAmp;
    return [x, y, z];
  };

  return {
    group,
    update(timeSec: number, solar: SolarState, cameraPos: THREE.Vector3) {
      // Distance cull cleanly outside ~260m so panorama & distant views pay ZERO cost!
      const dist = cameraPos.distanceTo(anchorWorld);
      lastWantedVisible = dist < 260;
      group.visible = lastWantedVisible && !inReflPass;
      if (!lastWantedVisible) return;

      uTime.value = timeSec;
      uNightGlow.value = solar.nightGlow;
      fishMat.emissiveIntensity = 0.14 + solar.nightGlow * 0.48;

      // Update cruising fish positions & smooth velocity-aligned yaw
      const dt = 0.08;
      for (let i = 0; i < fishTracks.length; i++) {
        const tr = fishTracks[i];
        const [x0, y0, z0] = evalFishPos(tr, timeSec);
        const [x1, y1, z1] = evalFishPos(tr, timeSec + dt);
        const dx = x1 - x0;
        const dy = y1 - y0;
        const dz = z1 - z0;
        const yaw = Math.atan2(dx, dz);
        const pitch = -Math.atan2(dy, Math.max(0.001, Math.hypot(dx, dz)));

        dummy.position.set(x0, y0, z0);
        dummy.rotation.set(pitch, yaw, 0, 'YXZ');
        dummy.scale.setScalar(tr.scale);
        dummy.updateMatrix();
        koiMesh.setMatrixAt(i, dummy.matrix);
      }
      koiMesh.instanceMatrix.needsUpdate = true;
    },
    setReflectionPassMode(inReflection: boolean) {
      inReflPass = inReflection;
      group.visible = lastWantedVisible && !inReflPass;
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
