import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type { BasemapMode, SolarState, XinglongGeoBundle } from '../geo/types';
import type { ArchitecturalTextureLibrary } from './textures';

const INF_DIST = 1e20;

function edt1d(
  f: Float32Array,
  d: Float32Array,
  v: Int32Array,
  z: Float32Array,
  n: number,
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF_DIST;
  z[1] = INF_DIST;

  for (let q = 1; q < n; q++) {
    let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF_DIST;
  }

  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const diff = q - v[k];
    d[q] = diff * diff + f[v[k]];
  }
}

export interface LandShoreDistanceMap {
  texture: THREE.DataTexture;
  bounds: THREE.Vector4; // (minX, minZ, invSpanX, invSpanZ)
  dispose: () => void;
}

/**
 * Rasterizes Xinglong Lake water mask (outer contour minus all 10 islands) and runs an
 * exact O(N) 2D Euclidean Distance Transform from water pixels outward into land & islands.
 *
 * Channels (RGBA8, LinearFilter, ClampToEdge):
 *   R = land distance to water normalized to 48 m (riparian wetland -> botanical lawn gradient)
 *   G = near-water damp bank distance normalized to 9 m (subtle shoreline sedge/moist bank edge)
 */
export function createLandShoreDistanceMap(
  bundle: XinglongGeoBundle,
  res = 512,
): LandShoreDistanceMap {
  const outerXZ = bundle.lake.outer.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
  const holesXZ = bundle.lake.holes.map((ring) => ring.map(([lng, lat]) => lngLatToLocalXZ(lng, lat)));

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of outerXZ) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const pad = 80;
  minX -= pad;
  maxX += pad;
  minZ -= pad;
  maxZ += pad;

  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  const maxSpan = Math.max(spanX, spanZ);
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const bMinX = cx - maxSpan * 0.5;
  const bMinZ = cz - maxSpan * 0.5;
  const invSpan = 1 / maxSpan;
  const metersPerPx = maxSpan / res;

  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, res, res);

  ctx.beginPath();
  outerXZ.forEach(([x, z], i) => {
    const px = (x - bMinX) * invSpan * res;
    const py = (z - bMinZ) * invSpan * res;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();

  for (const hole of holesXZ) {
    if (hole.length < 4) continue;
    hole.forEach(([x, z], i) => {
      const px = (x - bMinX) * invSpan * res;
      const py = (z - bMinZ) * invSpan * res;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
  }

  ctx.fillStyle = '#ffffff';
  ctx.fill('evenodd');

  const img = ctx.getImageData(0, 0, res, res).data;
  const total = res * res;
  const grid = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    // Water pixels (>127) have distance 0; all land & island pixels get INF_DIST
    grid[i] = img[i * 4] > 127 ? 0 : INF_DIST;
  }

  // Exact separable 2D EDT (columns then rows)
  const f = new Float32Array(res);
  const d = new Float32Array(res);
  const v = new Int32Array(res);
  const z = new Float32Array(res + 1);

  for (let x = 0; x < res; x++) {
    for (let y = 0; y < res; y++) f[y] = grid[y * res + x];
    edt1d(f, d, v, z, res);
    for (let y = 0; y < res; y++) grid[y * res + x] = d[y];
  }
  for (let y = 0; y < res; y++) {
    const rowOff = y * res;
    for (let x = 0; x < res; x++) f[x] = grid[rowOff + x];
    edt1d(f, d, v, z, res);
    for (let x = 0; x < res; x++) grid[rowOff + x] = Math.sqrt(d[x]) * metersPerPx;
  }

  const data = new Uint8Array(total * 4);
  for (let i = 0; i < total; i++) {
    const distM = grid[i];
    const r = Math.min(255, Math.max(0, Math.round((distM / 48.0) * 255)));
    const g = Math.min(255, Math.max(0, Math.round((distM / 9.0) * 255)));
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }

  const texture = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  return {
    texture,
    bounds: new THREE.Vector4(bMinX, bMinZ, invSpan, invSpan),
    dispose() {
      texture.dispose();
    },
  };
}

export interface MasterplanTurfOptions {
  /** Fine tile span in real meters (default 13.5m -> ~1.3 cm/texel grass blade clarity). */
  fineTileMeters?: number;
  /** Rotated macro anti-tiling span in real meters (default 47.0m). */
  macroTileMeters?: number;
  /** 0 = waterfront park lawn (broad meadow + riparian shore); 0.35 = lush wetland lake island. */
  islandBias?: number;
  /** Normal relief scale (default 0.68). */
  normalStrength?: number;
}

export interface MasterplanTurfHandle {
  material: THREE.MeshStandardMaterial;
  updateTheme: (solar: SolarState, basemap: BasemapMode) => void;
  dispose: () => void;
}

/**
 * Multi-Scale Anti-Tiling Architectural Landscape Masterplan Turf Material:
 * - Preserves full Three.js PBR lighting, PCFSoft shadows, ACES Filmic tone mapping,
 *   hemisphere bounce, PMREM environment, AND real-time planar water reflections!
 * - Blends crisp 1024px seamless meadow texture across two rotated metric octaves
 *   (zero tiling grid from panorama altitude, crisp grass tufts & micro-relief up close).
 * - Modulates world-space botanical zones inspired by Field Operations waterfront masterplans:
 *   deep coastal spruce-teal riparian marshes -> lush botanical sage turf -> sunlit chartreuse meadows.
 */
export function createMasterplanTurfMaterial(
  texLib: ArchitecturalTextureLibrary | null,
  shoreMap: LandShoreDistanceMap | null,
  options: MasterplanTurfOptions = {},
): MasterplanTurfHandle {
  const fineTile = options.fineTileMeters ?? 10.5;
  const macroTile = options.macroTileMeters ?? 36.0;
  const islandBias = options.islandBias ?? 0.0;
  const normalStrength = options.normalStrength ?? 0.95;

  const fallbackShore =
    shoreMap === null
      ? (() => {
          const t = new THREE.DataTexture(new Uint8Array([255, 255, 0, 255]), 1, 1, THREE.RGBAFormat);
          t.needsUpdate = true;
          return t;
        })()
      : null;

  const uniforms = {
    uLandShoreMap: { value: shoreMap ? shoreMap.texture : fallbackShore! },
    uLandShoreBounds: {
      value: shoreMap ? shoreMap.bounds.clone() : new THREE.Vector4(0, 0, 0.0001, 0.0001),
    },
    uTurfFineScale: { value: 1.0 / fineTile },
    uTurfMacroScale: { value: 1.0 / macroTile },
    uIslandBias: { value: islandBias },
    uNightGlow: { value: 0.0 },
    uGoldenW: { value: 0.0 },
    uDarkBasemap: { value: 0.0 },
  };

  const set = texLib?.parkMeadow ?? texLib?.turfGarden ?? null;

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xffffff),
    roughness: 0.92,
    metalness: 0.0,
    map: set?.map ?? null,
    normalMap: set?.normalMap ?? null,
    normalScale: new THREE.Vector2(normalStrength, normalStrength),
    roughnessMap: set?.roughnessMap ?? null,
  });

  material.customProgramCacheKey = () => `masterplan_turf_v1_${islandBias > 0.1 ? 'island' : 'park'}`;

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
        uniform sampler2D uLandShoreMap;
        uniform vec4 uLandShoreBounds;
        uniform float uTurfFineScale;
        uniform float uTurfMacroScale;
        uniform float uIslandBias;
        uniform float uNightGlow;
        uniform float uGoldenW;
        uniform float uDarkBasemap;

        float turfHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }

        float turfNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(turfHash(i), turfHash(i + vec2(1.0, 0.0)), u.x),
            mix(turfHash(i + vec2(0.0, 1.0)), turfHash(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float turfFbm(vec2 p) {
          float v = 0.0;
          float a = 0.5;
          mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
          for (int i = 0; i < 4; i++) {
            v += a * turfNoise(p);
            p = rot * p * 2.03 + vec2(13.7, 29.1);
            a *= 0.5;
          }
          return v;
        }
        `,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec2 wp = vTurfWorldPos.xz;
        vec2 uvFine = wp * uTurfFineScale;
        // Rotated ~37 deg incommensurate macro octave completely breaks up repeating tile grids
        const mat2 TURF_ROT = mat2(0.798635, -0.601815, 0.601815, 0.798635);
        vec2 uvMacro = (TURF_ROT * wp) * uTurfMacroScale + vec2(0.31, 0.73);

        float detailMixNoise = turfFbm(wp * 0.022);
        float turfBlendW = smoothstep(0.24, 0.76, detailMixNoise);

        // Multi-scale macro landscape zoning (sunlit open meadows vs shaded woodland floor vs marsh)
        float meadowMacro = turfFbm(wp * 0.0052 + vec2(4.2, -2.7));
        float meadowMeso = turfFbm(wp * 0.0175 + vec2(-8.1, 5.4));
        float marshVeins = 1.0 - abs(turfFbm(wp * 0.036 + vec2(1.9, 6.3)) * 2.0 - 1.0);
        marshVeins = smoothstep(0.58, 0.94, marshVeins);

        // Exact Euclidean distance to Xinglong Lake shoreline (0 = water edge, 1 = >=48m inland)
        vec2 shoreUv = (wp - uLandShoreBounds.xy) * uLandShoreBounds.zw;
        vec2 shoreSample = texture2D(uLandShoreMap, clamp(shoreUv, 0.0, 1.0)).rg;
        float shoreBroad = shoreSample.r;
        float shoreFine = shoreSample.g;

        // Organic meandering shoreline wetland band width (14..32m inland, wider on islands)
        float shoreNoise = (meadowMeso - 0.5) * 0.30;
        float riparianMask = 1.0 - smoothstep(0.06, 0.56 + uIslandBias * 0.34, shoreBroad + shoreNoise);
        float dampBankMask = 1.0 - smoothstep(0.0, 0.78, shoreFine + (meadowMeso - 0.5) * 0.25);

        // Curated Field Operations / Architectural Landscape Masterplan palette (ACES-calibrated Linear RGB)
        // Calibrated for Chengdu afternoon sun irradiance (~3.2x) so lawns stay lush & saturated without pastel wash-out
        vec3 colDampBank     = vec3(0.015, 0.056, 0.036); // deep cool coastal spruce-teal marsh rim
        vec3 colRiparian     = vec3(0.028, 0.095, 0.050); // lush coastal marshland sage-teal
        vec3 colMarshVein    = vec3(0.018, 0.072, 0.048); // dark tidal sedge channel vein
        vec3 colBotanicalMid = vec3(0.074, 0.148, 0.036); // rich botanical olive-sage turf
        vec3 colWoodShade    = vec3(0.032, 0.082, 0.028); // deep mossy woodland understory
        vec3 colSunlitMeadow = vec3(0.186, 0.272, 0.052); // warm sunlit chartreuse-olive meadow
        vec3 colWarmOchre    = vec3(0.285, 0.312, 0.086); // delicate dry-meadow golden-ochre drift

        // Compose inland park meadow hierarchy: deep mossy shade <-> lush sage <-> sunlit chartreuse clearing
        float sunlitMask = smoothstep(0.42, 0.76, meadowMacro * 0.70 + meadowMeso * 0.30 - uIslandBias * 0.22);
        float shadeMask = smoothstep(0.52, 0.84, 1.0 - meadowMacro * 0.62 - meadowMeso * 0.38);
        float ochreDrift = smoothstep(0.60, 0.88, meadowMacro * 0.55 + detailMixNoise * 0.45) * (1.0 - riparianMask);

        vec3 biomeCol = mix(colBotanicalMid, colSunlitMeadow, sunlitMask);
        biomeCol = mix(biomeCol, colWoodShade, shadeMask * 0.62);
        biomeCol = mix(biomeCol, colWarmOchre, ochreDrift * 0.38);

        // Blend coastal riparian marshland + organic sedge creek veins near the shoreline & on islands
        vec3 marshCol = mix(colRiparian, colMarshVein, marshVeins * 0.65);
        biomeCol = mix(biomeCol, marshCol, riparianMask * (0.80 + uIslandBias * 0.14));
        biomeCol = mix(biomeCol, colDampBank, dampBankMask * 0.72);

        // Subtle architectural lawn mowing-contour rhythm on broad sunlit open lawns
        float mowPhase = sin((wp.x * 0.766 + wp.y * 0.643) * 0.48);
        float mowMask = sunlitMask * (1.0 - riparianMask) * (1.0 - shadeMask) * 0.065;
        biomeCol *= 1.0 + mowPhase * mowMask;

        // World-space micro-stipple botanical variation (keeps crisp tactile granularity across all zoom levels)
        float microClump = turfNoise(wp * 0.42) * 0.55 + turfNoise(wp * 1.15) * 0.45;
        biomeCol *= 0.86 + microClump * 0.30;

        #ifdef USE_MAP
          vec3 texFine = texture2D(map, uvFine).rgb;
          vec3 texMacro = texture2D(map, uvMacro).rgb;
          vec3 texBlended = mix(texFine, texMacro, 0.32 + 0.20 * turfBlendW);
          // High-clarity ratio modulation so every grass tuft, clover cluster & soil grain reads crisply
          const vec3 AVG_MEADOW_LIN = vec3(0.185, 0.285, 0.072);
          vec3 detailRatio = clamp(texBlended / AVG_MEADOW_LIN, vec3(0.36), vec3(1.88));
          detailRatio = pow(detailRatio, vec3(1.38));
          biomeCol *= mix(vec3(1.0), detailRatio, 0.94);
        #endif

        // Smooth solar & basemap theme adaptation (Golden Sunset warmth / Blue Hour & Night / Dark Basemap)
        biomeCol *= mix(vec3(1.0), vec3(1.08, 1.01, 0.88), uGoldenW * 0.42);
        vec3 nightCol = biomeCol * vec3(0.20, 0.27, 0.31) + vec3(0.008, 0.015, 0.017);
        biomeCol = mix(biomeCol, nightCol, uNightGlow * 0.86);
        vec3 darkMapCol = biomeCol * vec3(0.24, 0.33, 0.30) + vec3(0.009, 0.018, 0.017);
        biomeCol = mix(biomeCol, darkMapCol, uDarkBasemap * (1.0 - uNightGlow * 0.55));

        diffuseColor.rgb *= biomeCol;
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        /* glsl */ `
        #ifdef USE_NORMALMAP_TANGENTSPACE
          vec2 nUvFine = vTurfWorldPos.xz * uTurfFineScale;
          const mat2 N_ROT = mat2(0.798635, -0.601815, 0.601815, 0.798635);
          const mat2 N_INV_ROT = mat2(0.798635, 0.601815, -0.601815, 0.798635);
          vec2 nUvMacro = (N_ROT * vTurfWorldPos.xz) * uTurfMacroScale + vec2(0.31, 0.73);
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
          vec2 rUvMacro = (R_ROT * vTurfWorldPos.xz) * uTurfMacroScale + vec2(0.31, 0.73);
          float rFine = texture2D(roughnessMap, rUvFine).g;
          float rMacro = texture2D(roughnessMap, rUvMacro).g;
          roughnessFactor *= mix(rFine, rMacro, 0.40);
        #endif
        // Subtle damp sheen along immediate 0..6m shoreline bank
        vec2 rShoreUv = (vTurfWorldPos.xz - uLandShoreBounds.xy) * uLandShoreBounds.zw;
        float rShoreFine = texture2D(uLandShoreMap, clamp(rShoreUv, 0.0, 1.0)).g;
        float wetRim = 1.0 - smoothstep(0.0, 0.65, rShoreFine);
        roughnessFactor = clamp(roughnessFactor - wetRim * 0.14, 0.62, 0.98);
        `,
      );
  };

  return {
    material,
    updateTheme(solar: SolarState, basemap: BasemapMode) {
      const g = solar.nightGlow;
      const goldenW = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 16) * (1 - g);
      uniforms.uNightGlow.value = g;
      uniforms.uGoldenW.value = goldenW;
      uniforms.uDarkBasemap.value = basemap === 'dark' ? 1.0 : 0.0;
    },
    dispose() {
      material.dispose();
      fallbackShore?.dispose();
    },
  };
}
