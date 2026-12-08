import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type { BasemapMode, SolarState, XinglongGeoBundle } from '../geo/types';
import type { ArchitecturalTextureLibrary } from './textures';

export interface UrbanGreenbeltTurfSystem {
  mesh: THREE.Mesh;
  updateTheme: (solar: SolarState, basemap: BasemapMode) => void;
  dispose: () => void;
}

const MASK_MIN_X = -2680;
const MASK_MAX_X = 2680;
const MASK_MIN_Z = -2010;
const MASK_MAX_Z = 2010;
const MASK_SPAN_X = MASK_MAX_X - MASK_MIN_X;
const MASK_SPAN_Z = MASK_MAX_Z - MASK_MIN_Z;
const MASK_W = 2048;
const MASK_H = 1536;

const TREE_GRASS_RADIUS_M = 8.2;
const SHRUB_GRASS_RADIUS_M = 5.6;
const TREE_PEAK = 0.88;
const SHRUB_PEAK = 0.74;

/**
 * Rasterizes a tight, crisp organic greenbelt coverage mask from all non-park trees & shrubs,
 * automatically punching out Xinglong Lake water, tributaries, mirror pool & beach.
 */
function buildUrbanGreenbeltMask(
  bundle: XinglongGeoBundle,
  outsidePlants: [number, number, number, boolean][],
): THREE.DataTexture {
  const total = MASK_W * MASK_H;
  const covBuf = new Float32Array(total);
  const shadeBuf = new Float32Array(total);
  const invSpanX = 1 / MASK_SPAN_X;
  const invSpanZ = 1 / MASK_SPAN_Z;
  const metersPerPxX = MASK_SPAN_X / (MASK_W - 1);
  const metersPerPxZ = MASK_SPAN_Z / (MASK_H - 1);

  for (let i = 0; i < outsidePlants.length; i++) {
    const [x, z, scale, isShrub] = outsidePlants[i];
    const fx = (x - MASK_MIN_X) * invSpanX * (MASK_W - 1);
    const fz = (z - MASK_MIN_Z) * invSpanZ * (MASK_H - 1);
    if (fx < 0 || fx >= MASK_W || fz < 0 || fz >= MASK_H) continue;

    const scaleMul = 0.90 + Math.min(0.22, Math.max(0, (scale - 0.85) * 0.30));
    const rM = (isShrub ? SHRUB_GRASS_RADIUS_M : TREE_GRASS_RADIUS_M) * scaleMul;
    const invR2 = 1 / (rM * rM);
    const peak = isShrub ? SHRUB_PEAK : TREE_PEAK;

    const rx = Math.ceil(rM / metersPerPxX);
    const rz = Math.ceil(rM / metersPerPxZ);
    const x0 = Math.max(0, Math.floor(fx) - rx);
    const x1 = Math.min(MASK_W - 1, Math.ceil(fx) + rx);
    const y0 = Math.max(0, Math.floor(fz) - rz);
    const y1 = Math.min(MASK_H - 1, Math.ceil(fz) + rz);

    for (let gy = y0; gy <= y1; gy++) {
      const dzM = (gy - fz) * metersPerPxZ;
      const dz2 = dzM * dzM;
      const gRow = gy * MASK_W;
      for (let gx = x0; gx <= x1; gx++) {
        const dxM = (gx - fx) * metersPerPxX;
        const d2 = (dxM * dxM + dz2) * invR2;
        if (d2 < 1.0) {
          const oneMinus = 1.0 - d2;
          const val = oneMinus * oneMinus * peak;
          const idx = gRow + gx;
          // Screen union keeps adjacent trees from bloating outward into solid carpets
          covBuf[idx] = 1 - (1 - covBuf[idx]) * (1 - val);
          const nextShade = shadeBuf[idx] + val * 0.95;
          shadeBuf[idx] = nextShade > 1.45 ? 1.45 : nextShade;
        }
      }
    }
  }

  // Build water & beach exclusion canvas so grass never bleeds beneath shallow water or beach sand
  const canvas = document.createElement('canvas');
  canvas.width = MASK_W;
  canvas.height = MASK_H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, MASK_W, MASK_H);

  const toCanvasX = (wx: number) => (wx - MASK_MIN_X) * invSpanX * MASK_W;
  const toCanvasY = (wz: number) => (wz - MASK_MIN_Z) * invSpanZ * MASK_H;

  const tracePoly = (pts: [number, number][]) => {
    if (pts.length < 3) return;
    pts.forEach(([x, z], idx) => {
      const cx = toCanvasX(x);
      const cy = toCanvasY(z);
      if (idx === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    });
    ctx.closePath();
  };

  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 6;
  ctx.lineJoin = 'round';

  // 1. Xinglong Lake water (outer minus islands)
  const lakeOuterXZ = bundle.lake.outer.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
  const lakeHolesXZ = bundle.lake.holes.map((ring) =>
    ring.map(([lng, lat]) => lngLatToLocalXZ(lng, lat)),
  );
  ctx.beginPath();
  tracePoly(lakeOuterXZ);
  for (const hole of lakeHolesXZ) tracePoly(hole);
  ctx.fill('evenodd');
  ctx.stroke();

  // 2. Flowing tributary river channels (outer minus river islets)
  for (const trib of bundle.lake.tributaries ?? []) {
    if (trib.outer.length < 4) continue;
    ctx.beginPath();
    tracePoly(trib.outer);
    for (const hole of trib.holes ?? []) tracePoly(hole);
    ctx.fill('evenodd');
    ctx.stroke();
  }

  // 3. Silicon Cube mirror pool
  if (bundle.lake.siliconPool.length >= 4) {
    const poolXZ = bundle.lake.siliconPool.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
    ctx.beginPath();
    tracePoly(poolXZ);
    ctx.fill();
    ctx.stroke();
  }

  // 4. North Shore sandy beach
  if (bundle.beach.length >= 4) {
    ctx.beginPath();
    tracePoly(bundle.beach);
    ctx.fill();
    ctx.stroke();
  }

  const exclImg = ctx.getImageData(0, 0, MASK_W, MASK_H).data;
  const texData = new Uint8Array(total * 4);
  for (let i = 0; i < total; i++) {
    const allowed = exclImg[i * 4] > 127 ? 1 : 0;
    const rawCov = allowed ? covBuf[i] : 0;
    const rawShade = allowed ? shadeBuf[i] : 0;
    // R = feathered lawn coverage [0..1], G = dense tree-canopy shade factor [0..1]
    const cov = Math.min(255, Math.max(0, Math.round(Math.min(1, rawCov) * 255)));
    const canopyShade = Math.min(255, Math.max(0, Math.round(Math.min(1, rawShade / 1.35) * 255)));
    texData[i * 4] = cov;
    texData[i * 4 + 1] = canopyShade;
    texData[i * 4 + 2] = 0;
    texData[i * 4 + 3] = 255;
  }

  const texture = new THREE.DataTexture(texData, MASK_W, MASK_H, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Single-draw-call multi-scale PBR manicured urban lawn & greenbelt ground layer (y = 0.022).
 * Automatically sits cleanly underneath all paved public/compound roads (0.05..0.10), curbs (0.072),
 * granite plazas (0.08), waterfront park lawns (0.045), buildings, and water (0.16),
 * and hides automatically on Satellite basemap to preserve real aerial orthophotography.
 */
export function createUrbanGreenbeltTurf(
  bundle: XinglongGeoBundle,
  outsidePlants: [number, number, number, boolean][],
  texLib: ArchitecturalTextureLibrary | null,
): UrbanGreenbeltTurfSystem {
  const maskTex = buildUrbanGreenbeltMask(bundle, outsidePlants);

  const uniforms = {
    uGreenMask: { value: maskTex },
    uMaskBounds: {
      value: new THREE.Vector4(MASK_MIN_X, MASK_MIN_Z, 1 / MASK_SPAN_X, 1 / MASK_SPAN_Z),
    },
    uTurfFineScale: { value: 1.0 / 11.5 },
    uTurfMacroScale: { value: 1.0 / 39.0 },
    uNightGlow: { value: 0.0 },
    uGoldenW: { value: 0.0 },
    uDarkBasemap: { value: 0.0 },
  };

  const set = texLib?.parkMeadow ?? texLib?.turfGarden ?? null;

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.93,
    metalness: 0.0,
    map: set?.map ?? null,
    normalMap: set?.normalMap ?? null,
    normalScale: new THREE.Vector2(0.88, 0.88),
    roughnessMap: set?.roughnessMap ?? null,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: 2,
    polygonOffsetUnits: 2,
  });

  material.customProgramCacheKey = () => 'urban_greenbelt_turf_v2';

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTurfWorldPos;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vTurfWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec3 vTurfWorldPos;
        uniform sampler2D uGreenMask;
        uniform vec4 uMaskBounds;
        uniform float uTurfFineScale;
        uniform float uTurfMacroScale;
        uniform float uNightGlow;
        uniform float uGoldenW;
        uniform float uDarkBasemap;

        float utHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float utNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(utHash(i), utHash(i + vec2(1.0, 0.0)), u.x),
            mix(utHash(i + vec2(0.0, 1.0)), utHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float utFbm(vec2 p) {
          float v = 0.0;
          float a = 0.52;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 3; i++) {
            v += a * utNoise(p);
            p = rot * p * 2.05 + vec2(13.7, 29.1);
            a *= 0.48;
          }
          return v;
        }
        `,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec2 wp = vTurfWorldPos.xz;
        vec2 mUv = (wp - uMaskBounds.xy) * uMaskBounds.zw;
        vec2 maskSample = texture2D(uGreenMask, clamp(mUv, 0.001, 0.999)).rg;
        float edgeNoise = (utNoise(wp * 0.34) - 0.5) * 0.11;
        float lawnAlpha = smoothstep(0.24, 0.70, maskSample.r + edgeNoise);
        if (lawnAlpha < 0.01) discard;

        vec2 uvFine = wp * uTurfFineScale;
        const mat2 TURF_ROT = mat2(0.798635, -0.601815, 0.601815, 0.798635);
        vec2 uvMacro = (TURF_ROT * wp) * uTurfMacroScale + vec2(0.27, 0.61);

        float blendNoise = utFbm(wp * 0.020);
        float meadowMacro = utFbm(wp * 0.0058 + vec2(3.4, -6.1));
        float meadowMeso = utFbm(wp * 0.019 + vec2(-7.2, 4.8));

        // Manicured urban courtyard & roadside greenbelt palette (slightly calmer & cleaner than lakeside wetland park)
        vec3 colUrbanMid   = vec3(0.088, 0.172, 0.048); // clean architectural urban sage-meadow lawn
        vec3 colUrbanSun   = vec3(0.162, 0.248, 0.064); // sunlit trimmed courtyard lawn clearing
        vec3 colUrbanShade = vec3(0.048, 0.112, 0.038); // cool dappled under-canopy shade

        float sunlitW = smoothstep(0.42, 0.76, meadowMacro * 0.68 + meadowMeso * 0.32);
        float canopyShadeW = smoothstep(0.35, 0.92, maskSample.g) * 0.42;

        vec3 lawnCol = mix(colUrbanMid, colUrbanSun, sunlitW * 0.68);
        lawnCol = mix(lawnCol, colUrbanShade, canopyShadeW);

        // Subtle manicured lawn mowing stripes & botanical grass-blade grain
        float mowPhase = sin((wp.x * 0.866 + wp.y * 0.500) * 0.58);
        lawnCol *= 1.0 + mowPhase * (0.045 * (1.0 - canopyShadeW));
        float microClump = utNoise(wp * 0.44) * 0.55 + utNoise(wp * 1.18) * 0.45;
        lawnCol *= 0.89 + microClump * 0.24;

        #ifdef USE_MAP
          vec3 texFine = texture2D(map, uvFine).rgb;
          vec3 texMacro = texture2D(map, uvMacro).rgb;
          vec3 texBlended = mix(texFine, texMacro, 0.34 + 0.20 * smoothstep(0.24, 0.76, blendNoise));
          const vec3 AVG_MEADOW_LIN = vec3(0.185, 0.285, 0.072);
          vec3 detailRatio = clamp(texBlended / AVG_MEADOW_LIN, vec3(0.42), vec3(1.78));
          detailRatio = pow(detailRatio, vec3(1.26));
          lawnCol *= mix(vec3(1.0), detailRatio, 0.90);
        #endif

        // Solar & basemap theme adaptation (Golden Sunset warmth / Night / Dark Basemap)
        lawnCol *= mix(vec3(1.0), vec3(1.08, 1.01, 0.88), uGoldenW * 0.42);
        vec3 nightCol = lawnCol * vec3(0.19, 0.26, 0.30) + vec3(0.007, 0.013, 0.015);
        lawnCol = mix(lawnCol, nightCol, uNightGlow * 0.88);
        vec3 darkMapCol = lawnCol * vec3(0.22, 0.31, 0.28) + vec3(0.008, 0.015, 0.015);
        lawnCol = mix(lawnCol, darkMapCol, uDarkBasemap * (1.0 - uNightGlow * 0.55));

        diffuseColor.rgb *= lawnCol;
        diffuseColor.a = lawnAlpha;
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 nUvFine = vTurfWorldPos.xz * uTurfFineScale;
          const mat2 N_ROT = mat2(0.798635, -0.601815, 0.601815, 0.798635);
          const mat2 N_INV_ROT = mat2(0.798635, 0.601815, -0.601815, 0.798635);
          vec2 nUvMacro = (N_ROT * vTurfWorldPos.xz) * uTurfMacroScale + vec2(0.27, 0.61);
          vec3 mapNFine = texture2D(normalMap, nUvFine).xyz * 2.0 - 1.0;
          vec3 mapNMacro = texture2D(normalMap, nUvMacro).xyz * 2.0 - 1.0;
          mapNMacro.xy = N_INV_ROT * mapNMacro.xy;
          vec3 mapN = normalize(mix(mapNFine, mapNMacro, 0.38));
          mapN.xy *= normalScale;
          normal = normalize(tbn * mapN);
        #endif
        `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `
        float roughnessFactor = roughness;
        #ifdef USE_ROUGHNESSMAP
          vec2 rUvFine = vTurfWorldPos.xz * uTurfFineScale;
          const mat2 R_ROT = mat2(0.798635, -0.601815, 0.601815, 0.798635);
          vec2 rUvMacro = (R_ROT * vTurfWorldPos.xz) * uTurfMacroScale + vec2(0.27, 0.61);
          float rFine = texture2D(roughnessMap, rUvFine).g;
          float rMacro = texture2D(roughnessMap, rUvMacro).g;
          roughnessFactor *= mix(rFine, rMacro, 0.40);
        #endif
        `,
      );
  };

  const geo = new THREE.PlaneGeometry(MASK_SPAN_X, MASK_SPAN_Z, 1, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0.022, 0);

  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'urban_greenbelt_turf';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  return {
    mesh,
    updateTheme(solar: SolarState, basemap: BasemapMode) {
      mesh.visible = basemap !== 'satellite';
      const g = solar.nightGlow;
      const goldenW = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 16) * (1 - g);
      uniforms.uNightGlow.value = g;
      uniforms.uGoldenW.value = goldenW;
      uniforms.uDarkBasemap.value = basemap === 'dark' ? 1.0 : 0.0;
    },
    dispose() {
      geo.dispose();
      material.dispose();
      maskTex.dispose();
    },
  };
}
