import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import { BOOKSTORE_UNDERWATER_CENTER } from '../geo/landmarks';
import type { SolarState, TributaryWaterData, XinglongGeoBundle } from '../geo/types';
import { getSharedNoiseTexture } from './noiseTex';
import { UNICORN_OCULUS_POOL, UNICORN_WATER_BASINS } from './unicornLandscape';

export const WATER_LEVEL_Y = 0.16;

const INF_DIST = 1e20;

/**
 * Exact 1D Felzenszwalb-Huttenlocher squared Euclidean distance transform (O(N)).
 */
function edt1d(f: Float32Array, d: Float32Array, v: Int32Array, z: Float32Array, n: number): void {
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

interface ShoreMapResult {
  texture: THREE.DataTexture;
  bounds: THREE.Vector4; // (minX, minZ, invSpanX, invSpanZ)
}

/**
 * Rasterizes Xinglong Lake (outer contour minus all 10 islands) to a 512x512 mask and computes
 * an exact Euclidean distance-to-shore field + smoothed inland wave normal in ~10 ms on CPU.
 *
 * Channels (RGBA8, LinearFilter):
 *   R = broad shore distance normalized to 110 m (smooth shallow-to-deep emerald bathymetry)
 *   G = inland normal X encoded [0..1]
 *   B = inland normal Z encoded [0..1]
 *   A = high-precision near-shore distance normalized to 14 m (crisp foam, beach feathering & caustics)
 */
function createLakeShoreDistanceMap(
  outerXZ: [number, number][],
  holesXZ: [number, number][][],
  res = 512,
): ShoreMapResult {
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

  const pad = 32;
  minX -= pad;
  maxX += pad;
  minZ -= pad;
  maxZ += pad;
  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;

  // Isotropic pixel meters so EDT distances have zero aspect distortion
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
    grid[i] = img[i * 4] > 127 ? INF_DIST : 0;
  }

  const f = new Float32Array(res);
  const d = new Float32Array(res);
  const v = new Int32Array(res);
  const z = new Float32Array(res + 1);

  for (let y = 0; y < res; y++) {
    const row = y * res;
    for (let x = 0; x < res; x++) f[x] = grid[row + x];
    edt1d(f, d, v, z, res);
    for (let x = 0; x < res; x++) grid[row + x] = d[x];
  }

  for (let x = 0; x < res; x++) {
    for (let y = 0; y < res; y++) f[y] = grid[y * res + x];
    edt1d(f, d, v, z, res);
    for (let y = 0; y < res; y++) grid[y * res + x] = Math.sqrt(d[y]) * metersPerPx;
  }

  const data = new Uint8Array(total * 4);
  for (let y = 0; y < res; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(res - 1, y + 1);
    for (let x = 0; x < res; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(res - 1, x + 1);
      const idx = y * res + x;
      const distM = grid[idx];

      const ddx = grid[y * res + xp] - grid[y * res + xm];
      const ddz = grid[yp * res + x] - grid[ym * res + x];
      const len = Math.hypot(ddx, ddz) || 1;
      const nx = -ddx / len;
      const nz = -ddz / len;

      data[idx * 4] = Math.min(255, Math.round((distM / 260.0) * 255));
      data[idx * 4 + 1] = Math.min(255, Math.max(0, Math.round((nx * 0.5 + 0.5) * 255)));
      data[idx * 4 + 2] = Math.min(255, Math.max(0, Math.round((nz * 0.5 + 0.5) * 255)));
      data[idx * 4 + 3] = Math.min(255, Math.round((distM / 14.0) * 255));
    }
  }

  const texture = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;

  return {
    texture,
    bounds: new THREE.Vector4(bMinX, bMinZ, invSpan, invSpan),
  };
}

/**
 * Rasterizes all Xinglong Lake scope tributaries (minus river islets) into a 512x512
 * Euclidean shore-distance field so flowing rivers get smooth bank bathymetry & foam.
 */
function createTributaryShoreDistanceMap(
  tributaries: TributaryWaterData[],
  res = 512,
): ShoreMapResult {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const trib of tributaries) {
    for (const [x, z] of trib.outer) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  }
  if (!Number.isFinite(minX)) {
    const empty = new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1, THREE.RGBAFormat);
    empty.needsUpdate = true;
    return { texture: empty, bounds: new THREE.Vector4(0, 0, 0.0001, 0.0001) };
  }

  const pad = 40;
  minX -= pad;
  maxX += pad;
  minZ -= pad;
  maxZ += pad;
  const maxSpan = Math.max(maxX - minX, maxZ - minZ);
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

  ctx.fillStyle = '#ffffff';
  for (const trib of tributaries) {
    if (trib.outer.length < 4) continue;
    ctx.beginPath();
    trib.outer.forEach(([x, z], i) => {
      const px = (x - bMinX) * invSpan * res;
      const py = (z - bMinZ) * invSpan * res;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    for (const hole of trib.holes) {
      if (hole.length < 4) continue;
      hole.forEach(([x, z], i) => {
        const px = (x - bMinX) * invSpan * res;
        const py = (z - bMinZ) * invSpan * res;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }

  const img = ctx.getImageData(0, 0, res, res).data;
  const total = res * res;
  const grid = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    grid[i] = img[i * 4] > 127 ? INF_DIST : 0;
  }

  const f = new Float32Array(res);
  const d = new Float32Array(res);
  const v = new Int32Array(res);
  const z = new Float32Array(res + 1);

  for (let y = 0; y < res; y++) {
    const row = y * res;
    for (let x = 0; x < res; x++) f[x] = grid[row + x];
    edt1d(f, d, v, z, res);
    for (let x = 0; x < res; x++) grid[row + x] = d[x];
  }
  for (let x = 0; x < res; x++) {
    for (let y = 0; y < res; y++) f[y] = grid[y * res + x];
    edt1d(f, d, v, z, res);
    for (let y = 0; y < res; y++) grid[y * res + x] = Math.sqrt(d[y]) * metersPerPx;
  }

  const data = new Uint8Array(total * 4);
  for (let y = 0; y < res; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(res - 1, y + 1);
    for (let x = 0; x < res; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(res - 1, x + 1);
      const idx = y * res + x;
      const distM = grid[idx];
      const ddx = grid[y * res + xp] - grid[y * res + xm];
      const ddz = grid[yp * res + x] - grid[ym * res + x];
      const len = Math.hypot(ddx, ddz) || 1;
      const nx = -ddx / len;
      const nz = -ddz / len;

      data[idx * 4] = Math.min(255, Math.round((distM / 72.0) * 255));
      data[idx * 4 + 1] = Math.min(255, Math.max(0, Math.round((nx * 0.5 + 0.5) * 255)));
      data[idx * 4 + 2] = Math.min(255, Math.max(0, Math.round((nz * 0.5 + 0.5) * 255)));
      data[idx * 4 + 3] = Math.min(255, Math.round((distM / 10.0) * 255));
    }
  }

  const texture = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;

  return {
    texture,
    bounds: new THREE.Vector4(bMinX, bMinZ, invSpan, invSpan),
  };
}

/**
 * Builds an exact OSM-clipped horizontal water surface mesh.
 */
function buildClippedPolygonGeo(
  outerXZ: [number, number][],
  holesXZ: [number, number][][],
  yLevel: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  outerXZ.forEach(([x, z], idx) => {
    if (idx === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  });

  for (const hole of holesXZ) {
    if (hole.length < 4) continue;
    const path = new THREE.Path();
    hole.forEach(([x, z], idx) => {
      if (idx === 0) path.moveTo(x, -z);
      else path.lineTo(x, -z);
    });
    shape.holes.push(path);
  }

  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yLevel, 0);
  geo.computeVertexNormals();
  return geo;
}

const WATER_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec4 vClipPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vec4 cp = projectionMatrix * viewMatrix * wp;
    vClipPos = cp;
    gl_Position = cp;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform vec3 uSkyZenith;
  uniform vec3 uSkyHorizon;
  uniform vec3 uWaterDeep;
  uniform vec3 uWaterShallow;
  uniform float uNightGlow;
  uniform vec2 uBookstoreXZ;
  uniform vec4 uShoreBounds; // (minX, minZ, invSpanX, invSpanZ)
  uniform sampler2D uShoreMap;
  uniform sampler2D uReflMap; // Real-time 3D planar mirror reflection texture (Linear HDR RGB + alpha coverage)
  uniform sampler2D uNoiseTex; // Shared 256x256 seamless noise LUT (cuts ~68 runtime normalizes/pixel!)
  uniform float uRaytrace;   // 0.0 = Standard, 1.0 = Real-time Ray-Traced Quality mode
  uniform float uPoolMode;   // 0.0 = Xinglong Lake, 1.0 = Silicon Cube Mirror Pool, 2.0 = Flowing Tributary River
  uniform vec2 uPoolCenter;  // Silicon Cube pool center XZ
  uniform vec2 uFlowDir;     // Unit downstream flow vector for flowing tributaries

  varying vec3 vWorldPos;
  varying vec4 vClipPos;

  // High-precision 2D hashes (zero repeating grid artifacts across 3 km lake!)
  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
  }

  // C2-continuous aperiodic 2D Quintic Gradient Noise returning vec3(value, dVal/dx, dVal/dy)
  // Completely eliminates periodic tiling & diagonal stripe patterns from any altitude or pitch!
  vec3 gnoiseD(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);

    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);

    vec2 ga = normalize(hash22(i + vec2(0.0, 0.0)) + vec2(1e-4, -1e-4));
    vec2 gb = normalize(hash22(i + vec2(1.0, 0.0)) + vec2(1e-4, -1e-4));
    vec2 gc = normalize(hash22(i + vec2(0.0, 1.0)) + vec2(1e-4, -1e-4));
    vec2 gd = normalize(hash22(i + vec2(1.0, 1.0)) + vec2(1e-4, -1e-4));

    float va = dot(ga, f - vec2(0.0, 0.0));
    float vb = dot(gb, f - vec2(1.0, 0.0));
    float vc = dot(gc, f - vec2(0.0, 1.0));
    float vd = dot(gd, f - vec2(1.0, 1.0));

    float k0 = va;
    float k1 = vb - va;
    float k2 = vc - va;
    float k3 = va - vb - vc + vd;

    float val = k0 + k1 * u.x + k2 * u.y + k3 * u.x * u.y;
    vec2 grad = ga
      + (gb - ga) * u.x
      + (gc - ga) * u.y
      + (ga - gb - gc + gd) * u.x * u.y
      + du * (vec2(k1, k2) + k3 * u.yx);

    return vec3(val, grad);
  }

  float vnoise(vec2 p) {
    return texture2D(uNoiseTex, p * 0.1667).a;
  }

  float fbmTex(vec2 p) {
    return texture2D(uNoiseTex, p * 0.25).r;
  }

  // True lacy cellular/Voronoi shallow-water solar caustics (organic refracted light webs)
  float voronoiEdge(vec2 p) {
    vec2 n = floor(p);
    vec2 f = fract(p);
    float md1 = 8.0;
    float md2 = 8.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 o = vec2(hash21(n + g), hash21(n + g + vec2(37.2, 91.5)));
        o = 0.5 + 0.42 * sin(uTime * 1.05 + 6.2831 * o);
        vec2 r = g + o - f;
        float d = dot(r, r);
        if (d < md1) {
          md2 = md1;
          md1 = d;
        } else if (d < md2) {
          md2 = d;
        }
      }
    }
    return sqrt(md2) - sqrt(md1);
  }

  float computeCaustics(vec2 p) {
    float e1 = voronoiEdge(p * 0.28 + vec2(uTime * 0.14, -uTime * 0.09));
    float e2 = voronoiEdge(p * 0.44 + vec2(-uTime * 0.11, uTime * 0.16) + 4.7);
    float web1 = smoothstep(0.16, 0.0, e1);
    float web2 = smoothstep(0.15, 0.0, e2);
    return clamp(web1 * 0.72 + web2 * 0.58 + web1 * web2 * 0.75, 0.0, 1.35);
  }

  // 100% Aperiodic 6-Octave Domain-Warped Inland-Lake & Flowing Tributary River Surface
  void evaluateWaterSurface(
    vec2 wp,
    float camDist,
    float nearDistM,
    vec2 shoreDir,
    out vec3 outNormal,
    out float outCrest,
    out float outWindPatch,
    out float outCurrentVar,
    out float outFlowStreak
  ) {
    float isPool = step(0.5, uPoolMode) * (1.0 - step(1.5, uPoolMode));
    float isRiver = step(1.5, uPoolMode);
    outFlowStreak = 0.0;

    // Organic domain-warped wind-gust sheets ("cat's-paws") & slow lake current tonal variation (LUT-accelerated!)
    vec2 warp = (texture2D(uNoiseTex, wp * 0.00055 + vec2(uTime * 0.0020, -uTime * 0.0013)).rg - 0.5) * 1.4;
    float gustField = fbmTex(wp * 0.0026 + warp * 0.95 + vec2(uTime * 0.011, -uTime * 0.007));
    outWindPatch = mix(0.28, 1.28, smoothstep(0.26, 0.74, gustField));
    outCurrentVar = texture2D(uNoiseTex, (wp * 0.0018 - warp * 0.65) * 0.25 + vec2(0.32, 0.71)).g;

    float calmPool = mix(1.0, 0.36, isPool);
    float shoreCalm = mix(0.55, 1.0, smoothstep(0.5, 14.0, nearDistM));

    // Smooth camera-distance LOD so top-down panoramas stay silky organic (no noisy bumps!)
    // while mid/close views reveal rich multi-scale liquid ripples
    float lodMid   = 1.0 - smoothstep(550.0, 2300.0, camDist);
    float lodFine  = 1.0 - smoothstep(170.0, 820.0, camDist);
    float lodMicro = 1.0 - smoothstep(45.0, 260.0, camDist);

    // Directional flowing river branch (Xinglong Lake Luxi River & Unicorn Island tributaries!)
    if (isRiver > 0.5) {
      // Smoothly bend flow vector around Unicorn Island east U-channel (x > 1200) so current follows channel curve
      vec2 flowDir = uFlowDir;
      if (wp.x > 1200.0) {
        float northBranch = 1.0 - smoothstep(-60.0, 240.0, wp.y);
        float southBranch = smoothstep(520.0, 780.0, wp.y);
        float eastCurve = smoothstep(1720.0, 1960.0, wp.x);
        vec2 fNorth = vec2(-0.86, 0.51); // NE -> SW into Xinglong Lake by Roadshow Pier
        vec2 fEast  = vec2(0.16, 0.98);  // flowing South around East Unicorn Island bend
        vec2 fSouth = vec2(-0.98, 0.18); // East -> West back into SE Xinglong Lake
        flowDir = mix(fNorth, fEast, eastCurve * (1.0 - northBranch * 0.45));
        flowDir = mix(flowDir, fSouth, southBranch);
        flowDir = normalize(flowDir);
      }
      vec2 perpDir = vec2(-flowDir.y, flowDir.x);

      // Bank-drag current speed: fastest in mid-channel, gentler near banks & islets
      float channelSpeed = mix(0.62, 1.18, smoothstep(0.5, 10.0, nearDistM));
      float along = dot(wp, flowDir);
      float across = dot(wp, perpDir);

      // Dual-phase continuous advection along downstream channel (silky, zero stretching or popping!)
      float phaseA = fract(uTime * 0.24);
      float phaseB = fract(uTime * 0.24 + 0.5);
      float wA = 1.0 - abs(phaseA * 2.0 - 1.0);
      float wB = 1.0 - wA;

      float driftA = phaseA * 46.0 * channelSpeed;
      float driftB = phaseB * 46.0 * channelSpeed;

      // Elongated downstream current streamlines (3.2x stretched along flow axis)
      vec2 flowA = vec2((along - driftA) * 0.048, across * 0.165);
      vec2 flowB = vec2((along - driftB) * 0.048 + 7.3, across * 0.165 - 4.1);
      vec3 r1A = gnoiseD(flowA);
      vec3 r1B = gnoiseD(flowB);
      vec3 r1 = r1A * wA + r1B * wB;

      // Faster mid-scale downstream ripples & wake eddies around islets
      vec2 fastP1 = vec2((along - uTime * 7.8 * channelSpeed) * 0.115, across * 0.28 + r1.x * 0.65);
      vec2 fastP2 = vec2((along - uTime * 11.4 * channelSpeed) * 0.24 + 13.1, across * 0.48 - uTime * 0.8);
      vec3 r2 = gnoiseD(fastP1);
      vec3 r3 = gnoiseD(fastP2);

      // Project channel-local (d/dalong, d/dacross) gradients back to world XZ (skip micro octave at far distance)
      vec2 gradLocal =
        vec2(r1.y * 0.048, r1.z * 0.165) * 0.72 +
        vec2(r2.y * 0.115, r2.z * 0.28) * (0.48 * mix(0.45, 1.0, lodMid)) +
        vec2(r3.y * 0.24, r3.z * 0.48) * (0.28 * mix(0.30, 1.0, lodFine));
      if (lodMicro > 0.005) {
        vec3 r4 = gnoiseD(vec2((along - uTime * 15.0 * channelSpeed) * 0.55, across * 0.92 + 5.7));
        gradLocal += vec2(r4.y * 0.55, r4.z * 0.92) * (0.14 * lodMicro);
      }

      vec2 worldGrad = (flowDir * gradLocal.x + perpDir * gradLocal.y) * 1.15;

      // Preserve animated near-bank & river-islet lapping ripples (0..6.5 m)
      float bankLapZone = 1.0 - smoothstep(0.3, 6.5, nearDistM);
      if (bankLapZone > 0.005) {
        float bPhaseVar = gnoiseD(wp * 0.075).x * 3.4;
        float bLapWave = cos(nearDistM * 2.15 + uTime * 2.35 + bPhaseVar);
        worldGrad += shoreDir * bLapWave * (0.068 * bankLapZone * mix(0.35, 1.0, lodFine));
      }

      outNormal = normalize(vec3(-worldGrad.x, 1.0, -worldGrad.y));
      outCrest = clamp(0.5 + 0.30 * r1.x + 0.26 * r2.x + 0.18 * r3.x, 0.0, 1.0);

      // Silky downstream current ribbon streaks clearly legible even from top-down aerial view!
      float ribbon1 = smoothstep(0.56, 0.92, (r1.x * 0.5 + 0.5) * 0.62 + (r2.x * 0.5 + 0.5) * 0.38);
      float ribbon2 = smoothstep(0.60, 0.94, r3.x * 0.5 + 0.5) * mix(0.45, 1.0, lodMid);
      outFlowStreak = clamp(ribbon1 * 0.75 + ribbon2 * 0.45, 0.0, 1.0) * smoothstep(0.2, 4.5, nearDistM);
      outWindPatch = mix(0.75, 1.15, ribbon1);
      outCurrentVar = clamp(0.45 + 0.35 * r1.x + 0.20 * r2.x, 0.0, 1.0);
      return;
    }

    // Local organic eddy warp via single LUT lookup (breaks any directional alignment into natural inland-lake ripples)
    vec2 eddyWarp = (texture2D(uNoiseTex, wp * 0.00233 + vec2(uTime * 0.010, -uTime * 0.0067)).rg - 0.5) * 9.5;
    vec2 pW = wp + eddyWarp;

    // 6 irrational-angle rotated aperiodic octaves with distance early-out (skips Octaves 4-6 when LOD weight == 0!)
    // Octave 1: Very gentle organic lake undulations (~55 m, subtle slope — never corduroy stripes!)
    mat2 R1 = mat2(0.940, -0.342, 0.342, 0.940);
    vec3 o1 = gnoiseD(R1 * (pW * 0.018) + vec2(uTime * 0.14, uTime * 0.08));
    vec2 totalGrad = (o1.yz * R1) * 0.030;

    // Octave 2: Irregular breezy wavelets (~24 m)
    mat2 R2 = mat2(-0.500, -0.866, 0.866, -0.500);
    vec3 o2 = gnoiseD(R2 * (pW * 0.042) + vec2(-uTime * 0.24, uTime * 0.19) + 11.3);
    totalGrad += (o2.yz * R2) * (0.052 * mix(0.45, 1.0, lodMid));

    // Octave 3: Interlocking wind chop (~11 m)
    mat2 R3 = mat2(-0.766, 0.643, -0.643, -0.766);
    vec3 o3 = gnoiseD(R3 * (pW * 0.092) + vec2(uTime * 0.38, -uTime * 0.31) + 29.1);
    totalGrad += (o3.yz * R3) * (0.064 * mix(0.28, 1.0, lodMid));

    // Octave 4: Crisp capillary breeze ripples (~4.8 m, close/mid only)
    float o4x = 0.0;
    if (lodFine > 0.005) {
      mat2 R4 = mat2(0.342, 0.940, -0.940, 0.342);
      vec3 o4 = gnoiseD(R4 * (wp * 0.21) + vec2(-uTime * 0.62, -uTime * 0.44) + 53.7);
      totalGrad += (o4.yz * R4) * (0.056 * lodFine);
      o4x = o4.x;
    }

    // Octaves 5 & 6: Fine sparkling close-up wavelets & micro-sheen (< 260m only!)
    if (lodMicro > 0.005) {
      mat2 R5 = mat2(0.866, -0.500, 0.500, 0.866);
      vec3 o5 = gnoiseD(R5 * (wp * 0.48) + vec2(uTime * 0.88, uTime * 0.65) + 77.2);
      totalGrad += (o5.yz * R5) * (0.040 * lodMicro);

      vec3 o6 = gnoiseD(wp * 1.05 + vec2(-uTime * 1.25, uTime * 0.92) + 101.4);
      totalGrad += o6.yz * (0.024 * lodMicro);
    }

    totalGrad *= outWindPatch * calmPool * shoreCalm;

    // Crisp animated shoreline lapping wavelets rolling toward the bank, islands & beach (0..12 m)
    float lapZone = (1.0 - smoothstep(0.3, 12.0, nearDistM)) * (1.0 - isPool);
    if (lapZone > 0.005) {
      float phaseVar = (vnoise(wp * 0.055) - 0.5) * 7.2;
      float lapWave = cos(nearDistM * 2.05 + uTime * 2.35 + phaseVar);
      totalGrad += shoreDir * lapWave * (0.078 * lapZone * mix(0.35, 1.0, lodFine));
    }

    outNormal = normalize(vec3(-totalGrad.x, 1.0, -totalGrad.y));
    outCrest = clamp(0.5 + 0.28 * o2.x + 0.24 * o3.x + 0.16 * o4x, 0.0, 1.0);
  }

  // Procedural reflected sky dome with soft drifting cumulus clouds + Mie solar glow
  // Tamed during bright midday so Xinglong Lake keeps its deep Prussian slate-teal masterplan identity
  vec3 sampleReflectedSky(vec3 R, vec3 L, float goldenW) {
    float ry = max(R.y, 0.002);
    float skyT = pow(clamp(ry, 0.0, 1.0), 0.52);
    vec3 sky = mix(uSkyHorizon, uSkyZenith, skyT);

    // Attenuate bright midday sky washout while keeping golden sunset & blue-hour richness
    float dayTame = mix(1.0, 0.42, (1.0 - goldenW) * (1.0 - uNightGlow));
    sky *= dayTame;

    vec2 cloudUV = R.xz / (ry + 0.18) * 0.52 + vec2(uTime * 0.004, -uTime * 0.002);
    float c1 = fbmTex(cloudUV * 1.25);
    float c2 = texture2D(uNoiseTex, (cloudUV * 2.6 - vec2(uTime * 0.006, 1.7)) * 0.25).g;
    float cloudMask = smoothstep(0.48, 0.80, c1 * 0.70 + c2 * 0.36) * smoothstep(0.04, 0.30, ry);

    vec3 cloudDay = mix(vec3(0.32, 0.42, 0.48), vec3(0.56, 0.62, 0.65), clamp(c2, 0.0, 1.0));
    vec3 cloudGold = mix(vec3(0.56, 0.30, 0.34), vec3(1.65, 0.90, 0.44), clamp(c2 + 0.22, 0.0, 1.0));
    vec3 cloudNight = vec3(0.04, 0.07, 0.14);
    vec3 cloudCol = mix(cloudDay, cloudGold, goldenW);
    cloudCol = mix(cloudCol, cloudNight, uNightGlow);

    sky = mix(sky, cloudCol, cloudMask * mix(0.38, 0.16, uNightGlow));

    float horizonGlow = pow(1.0 - clamp(ry, 0.0, 1.0), 2.4) * goldenW;
    sky += vec3(0.95, 0.46, 0.20) * horizonGlow * 0.52;

    float sunDot = max(dot(R, L), 0.0);
    float halo = pow(sunDot, 7.0) * 0.30 + pow(sunDot, 48.0) * 0.72;
    sky += uSunColor * halo * clamp(uSunIntensity * 0.40, 0.0, 1.25) * (1.0 - uNightGlow * 0.78);

    return sky;
  }

  void main() {
    float isPool = step(0.5, uPoolMode) * (1.0 - step(1.5, uPoolMode));
    float isRiver = step(1.5, uPoolMode);

    vec3 viewVec = uCamPos - vWorldPos;
    float camDist = length(viewVec);
    vec3 V = viewVec / max(camDist, 0.001);
    vec3 L = normalize(uSunDir);

    // 1. Smooth GPU Shore Distance & Inland Normal Lookup
    float broadDistM = 45.0;
    float nearDistM = 14.0;
    vec2 shoreDir = vec2(0.0, 1.0);

    if (isPool < 0.5) {
      vec2 suv = (vWorldPos.xz - uShoreBounds.xy) * uShoreBounds.zw;
      vec4 shoreSample = texture2D(uShoreMap, clamp(suv, 0.001, 0.999));
      broadDistM = shoreSample.r * mix(260.0, 72.0, isRiver);
      nearDistM = shoreSample.a * mix(14.0, 10.0, isRiver);
      shoreDir = shoreSample.gb * 2.0 - 1.0;
      float sLen = length(shoreDir);
      if (sLen > 0.01) shoreDir /= sLen;
    } else {
      vec2 rel = abs(vWorldPos.xz - uPoolCenter);
      float edgeDist = max(0.0, min(28.0 - rel.x, 26.0 - rel.y));
      broadDistM = edgeDist;
      nearDistM = min(14.0, edgeDist);
      shoreDir = normalize(vWorldPos.xz - uPoolCenter + vec2(0.001));
    }

    // 2. Aperiodic Multi-Octave Animated Water Normals + Flowing Tributary Streaks
    vec3 N;
    float waveCrest;
    float windPatch;
    float currentVar;
    float flowStreak;
    evaluateWaterSurface(vWorldPos.xz, camDist, nearDistM, shoreDir, N, waveCrest, windPatch, currentVar, flowStreak);

    float goldenW = clamp(1.0 - abs(L.y - 0.16) / 0.24, 0.0, 1.0) * (1.0 - uNightGlow);
    float dayStrength = clamp(uSunIntensity * 0.45, 0.05, 1.15);

    // 3. Silky-Soft Organic Shallow-to-Deep Bathymetry (asymptotic exponential decay — ZERO halo ring!)
    float macroShoal = fbmTex(vWorldPos.xz * 0.0032 + vec2(3.7, -5.2));
    float shoalVar = (macroShoal - 0.5) * mix(68.0, 14.0, isRiver) * smoothstep(3.0, 55.0, broadDistM) * (1.0 - isPool);
    float organicDistM = max(0.0, broadDistM + shoalVar);

    // Smooth asymptotic shallow factor (softest continuous feathering from shoreline across 0..260 m!)
    float shallowDecay = exp(-organicDistM / mix(105.0, 24.0, isRiver));
    float nearShelf = exp(-organicDistM / mix(26.0, 7.5, isRiver));
    float depthNorm = 1.0 - shallowDecay;
    float depthM = mix(0.32, mix(6.8, 4.0, isRiver), pow(depthNorm, 0.92));

    // North Shore Beach (兴隆长滩) warm sand shallows vs subtle coastal teal-jade shelf elsewhere
    float beachZone =
      smoothstep(10.0, 70.0, vWorldPos.x) *
      (1.0 - smoothstep(340.0, 410.0, vWorldPos.x)) *
      (1.0 - smoothstep(-770.0, -710.0, vWorldPos.z)) *
      (1.0 - isPool) * (1.0 - isRiver);

    vec3 pebbleBed = mix(vec3(0.056, 0.132, 0.148), vec3(0.34, 0.30, 0.20), beachZone * 0.76);
    vec3 bedLit = pebbleBed * (0.44 + 0.54 * dayStrength) * mix(1.0, 0.24, uNightGlow);

    // Soft Beer-Lambert absorption blended smoothly with shallow shelf (no hard outline!)
    vec3 absorb = exp(-depthM * vec3(0.65, 0.28, 0.24)) * (0.35 + 0.65 * nearShelf);
    float shallowBlend = clamp(shallowDecay * 0.78 + nearShelf * 0.22, 0.0, 1.0);
    vec3 deepScatter = mix(uWaterDeep, uWaterShallow, shallowBlend);
    // Natural wind-gust & deep-current tonal drift across the open lake basin
    float currentTone = mix(0.86, 1.12, clamp(currentVar * 0.65 + (1.15 - windPatch * 0.38) * 0.45, 0.0, 1.0));
    deepScatter *= currentTone;

    vec3 waterBody = mix(
      mix(deepScatter, bedLit, absorb * 0.46),
      mix(vec3(0.012, 0.048, 0.068), vec3(0.032, 0.092, 0.118), 1.0 - depthNorm),
      isPool
    );

    // Gentle backlit coastal teal subsurface softness (smoothly feathered across shallow shelf)
    float backSun = pow(max(dot(V, normalize(-L + vec3(0.0, 0.65, 0.0))), 0.0), 3.2);
    float shallowMask = shallowDecay;
    vec3 sssCol = vec3(0.022, 0.165, 0.185) * (backSun * 0.50 + waveCrest * 0.14) * (0.20 + 0.80 * shallowMask);
    waterBody += sssCol * dayStrength * (1.0 - uNightGlow * 0.85) * (1.0 - isPool * 0.65);

    // Crisp silky animated downstream current streaks on flowing tributaries (clearly legible top-down & oblique!)
    if (isRiver > 0.5) {
      vec3 streakCol = mix(vec3(0.045, 0.155, 0.195), vec3(0.18, 0.22, 0.18), goldenW * 0.45);
      waterBody += streakCol * flowStreak * (0.38 + 0.34 * dayStrength) * mix(1.0, 0.22, uNightGlow);
    }

    // 4. Crisp Voronoi Solar Caustics on Shallow Lakebed & Underwater Bookstore
    float distBook = length(vWorldPos.xz - uBookstoreXZ);
    float bookClear = (1.0 - smoothstep(15.0, 32.0, distBook)) * (1.0 - isPool) * (1.0 - isRiver);
    float shallowCausticMask = (1.0 - smoothstep(0.5, 13.0, nearDistM)) * (1.0 - smoothstep(140.0, 560.0, camDist));
    float causticZone = clamp(shallowCausticMask * 0.58 + bookClear * 1.15, 0.0, 1.2) * (1.0 - isPool);
    if (causticZone > 0.01) {
      vec2 refractedXZ = vWorldPos.xz + N.xz * (1.8 + depthM * 0.55);
      float caust = computeCaustics(refractedXZ);
      vec3 caustTint = mix(vec3(0.10, 0.32, 0.36), uSunColor * 0.48, 0.40);
      waterBody += caustTint * caust * causticZone * dayStrength * (1.0 - uNightGlow * 0.78);
    }

    if (bookClear > 0.01) {
      float bookWarm = (1.0 - smoothstep(4.0, 19.0, distBook)) * (0.22 + 0.85 * uNightGlow + 0.35 * goldenW);
      float rippleMod = 0.78 + 0.24 * gnoiseD(vWorldPos.xz * 0.45 + vec2(uTime * 0.8, -uTime * 0.6)).x;
      waterBody += vec3(1.15, 0.68, 0.26) * bookWarm * rippleMod * 0.40;
    }

    // 5. Physical Schlick Fresnel + Sky/Cloud Reflections + Real-Time 3D Planar Mirror Reflections!
    float cosTheta = clamp(dot(N, V), 0.0, 1.0);
    float F0 = mix(0.020, 0.055, isPool) + uRaytrace * mix(0.025, 0.135, isPool);
    float fresnel = F0 + (1.0 - F0) * pow(1.0 - cosTheta, mix(5.0, 3.8, uRaytrace));

    vec3 R = reflect(-V, N);
    if (R.y < 0.02) R.y = 0.02;
    vec3 skyRefl = sampleReflectedSky(normalize(R), L, goldenW);

    float treeReflZone = (1.0 - smoothstep(2.0, mix(28.0, 14.0, isRiver), broadDistM)) * (1.0 - smoothstep(0.08, 0.50, R.y)) * (1.0 - isPool);
    treeReflZone *= (1.0 - beachZone * 0.75);
    vec3 envRefl = skyRefl;
    if (treeReflZone > 0.005) {
      float treeVar = 0.72 + 0.45 * vnoise(vWorldPos.xz * 0.055 + N.xz * 2.5);
      vec3 forestRefl = mix(vec3(0.022, 0.068, 0.048), vec3(0.045, 0.105, 0.062), treeVar) * mix(1.0, 0.16, uNightGlow);
      envRefl = mix(skyRefl, forestRefl, treeReflZone * mix(0.62, 0.18, uRaytrace));
    }

    // Real-time 3D Planar Reflection sampling (wave-perturbed + vertical night light-column shimmer!)
    float planarCoverage = 0.0;
    vec3 planarNightGlow = vec3(0.0);
    if (uRaytrace > 0.01 && vClipPos.w > 0.001) {
      vec2 ndc = vClipPos.xy / vClipPos.w;
      vec2 baseUV = vec2(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
      float edgeFade =
        smoothstep(0.0, 0.032, baseUV.x) *
        smoothstep(1.0, 0.968, baseUV.x) *
        smoothstep(0.0, 0.038, baseUV.y) *
        smoothstep(1.0, 0.962, baseUV.y);

      float distScale = mix(0.042, 0.018, smoothstep(90.0, 1250.0, camDist)) * mix(0.75, 1.12, windPatch);
      float distortAmt = mix(distScale, 0.008, isPool);
      vec2 rippleOff = vec2(N.x * distortAmt, N.z * distortAmt * mix(1.22, 0.85, isPool));

      vec2 uv0 = clamp(baseUV + rippleOff, vec2(0.002), vec2(0.998));
      vec4 s0 = texture2D(uReflMap, uv0);

      // Subtle glossy water multi-tap reflection filter (creates natural vertical liquid shimmer!)
      float vSpread = mix(0.0045 + 0.0065 * uNightGlow, 0.0020, isPool);
      vec4 s1 = texture2D(uReflMap, clamp(uv0 + vec2(0.0018, vSpread), vec2(0.002), vec2(0.998)));
      vec4 s2 = texture2D(uReflMap, clamp(uv0 + vec2(-0.0018, -vSpread), vec2(0.002), vec2(0.998)));
      vec4 s3 = texture2D(uReflMap, clamp(uv0 + vec2(N.x * 0.008, vSpread * 2.1), vec2(0.002), vec2(0.998)));

      float wSum = s0.a * 0.44 + s1.a * 0.22 + s2.a * 0.22 + s3.a * 0.12;
      vec3 reflRGB = (s0.rgb * s0.a * 0.44 + s1.rgb * s1.a * 0.22 + s2.rgb * s2.a * 0.22 + s3.rgb * s3.a * 0.12) / max(wSum, 1e-4);
      planarCoverage = smoothstep(0.06, 0.72, wSum) * edgeFade * uRaytrace;

      // Blend real 3D reflected buildings, landmarks, bridges, sailboats & colorful trees seamlessly onto lake & rivers!
      envRefl = mix(envRefl, reflRGB * mix(1.04, 1.14, isPool), planarCoverage * mix(0.92, 0.98, isPool));

      // Shimmering HDR liquid light columns from illuminated towers, Bookstore & Silicon Cube at dusk/night!
      float reflLuma = dot(reflRGB, vec3(0.2126, 0.7152, 0.0722));
      float brightHit = smoothstep(0.45, 1.45, reflLuma);
      planarNightGlow = reflRGB * brightHit * planarCoverage * (0.22 * goldenW + 0.68 * uNightGlow) * (0.65 + 0.55 * waveCrest);
    }

    // 6. Dual-Lobe Crisp Sun Glitter Sparkles (enhanced diamond ray-traced glint + flowing river sparkles!)
    vec3 H = normalize(L + V);
    float ndh = max(dot(N, H), 0.0);
    float obliqueBoost = mix(0.35, 1.0, 1.0 - pow(clamp(V.y, 0.0, 1.0), 1.6));
    float specBroad = pow(ndh, 48.0) * (0.18 + 0.14 * uRaytrace * goldenW) * obliqueBoost;
    float specCrisp = pow(ndh, 320.0) * (3.6 + 1.4 * uRaytrace + 1.1 * isRiver);
    float specDiamond = pow(ndh, 1300.0) * (8.5 + 4.5 * uRaytrace);
    float waveSunRim = pow(max(dot(N, L), 0.0), 4.0) * pow(1.0 - cosTheta, 2.4) * (0.20 + 0.78 * goldenW) * waveCrest;
    float specBoost = mix(1.0, 1.85, goldenW) * mix(0.68, 1.32, windPatch);
    vec3 sunSpec = uSunColor * (specBroad + specCrisp + specDiamond + waveSunRim) * specBoost * clamp(uSunIntensity * 0.50, 0.04, 1.85);

    // 7. Dusk & Night Shimmering Waterfront Architectural Light Reflections (blended with real planar light streaks!)
    vec3 nightRefl = planarNightGlow;
    if (uNightGlow > 0.02) {
      float shoreLit = pow(1.0 - smoothstep(0.0, 28.0, broadDistM), 1.45);
      float streak = pow(clamp(abs(N.x * 5.2 + N.z * 4.4), 0.0, 1.0), 2.2);
      float cityBand = vnoise(vWorldPos.xz * 0.022 + vec2(0.0, uTime * 0.09));
      vec3 warmAmber = vec3(1.55, 0.84, 0.30);
      vec3 coolCyan = vec3(0.34, 0.88, 1.25);
      vec3 lightCol = mix(warmAmber, coolCyan, smoothstep(0.58, 0.86, cityBand) * 0.48);
      nightRefl += lightCol * shoreLit * uNightGlow * (0.018 + 0.52 * streak) * mix(1.0, 0.48, planarCoverage) * mix(1.0, 0.75, isPool);
    }

    // Separate restrained open-sky Fresnel (keeps deep Prussian-teal body!) from vivid real 3D planar reflections
    float skyBaseMin = mix(0.03, 0.24, isPool);
    float skyReflCap = mix(mix(0.34, 0.62, goldenW + uNightGlow * 0.6), 0.94, isPool);
    float reflWeight = clamp(fresnel * mix(0.52, 0.96, isPool), skyBaseMin, skyReflCap);
    // Keep 3D architecture, pier, bridges, sailboats & trees reflected crisply in Raytrace mode!
    reflWeight = max(reflWeight, planarCoverage * mix(0.36 + 0.26 * (1.0 - V.y), 0.72, isPool));
    reflWeight *= (1.0 - bookClear * 0.62);

    vec3 col = mix(waterBody, envRefl, reflWeight) + sunSpec + nightRefl;

    // 8. Delicate Animated Shoreline Lapping Ripples & Foam Lace (early-out skips open lake interior!)
    if (isPool < 0.5 && nearDistM < 7.5) {
      float foamNoise = fbmTex(vWorldPos.xz * 0.22 + vec2(uTime * 0.14, -uTime * 0.11));
      float lapPhase = sin(nearDistM * 2.25 + uTime * 2.25 + foamNoise * 3.6);
      float shoreLine = (1.0 - smoothstep(0.0, mix(2.5, 1.7, isRiver), nearDistM)) * smoothstep(0.28, 0.72, foamNoise + 0.24);
      float lapRibbon = (1.0 - smoothstep(0.3, mix(7.2, 4.2, isRiver), nearDistM)) * smoothstep(0.50, 0.94, lapPhase) * smoothstep(0.32, 0.70, foamNoise + 0.10);
      float foamMask = clamp(shoreLine * 0.62 + lapRibbon * (0.44 + beachZone * 0.36), 0.0, 0.82);
      foamMask *= mix(0.36, 1.0, 1.0 - smoothstep(260.0, 1300.0, camDist));
      vec3 foamCol = mix(vec3(0.76, 0.89, 0.90), vec3(0.98, 0.85, 0.70), goldenW) * mix(1.0, 0.22, uNightGlow);
      col = mix(col, foamCol, foamMask * 0.68);
    }

    // 9. Depth-Based Opacity + Smooth Shore Feathering + Bookstore Underwater Transparency
    float alpha = mix(0.97, 0.88, pow(shallowMask, 1.25) * 0.45);
    alpha *= mix(0.55, 1.0, smoothstep(0.0, 1.35, nearDistM));
    alpha = mix(alpha, 0.94, isPool);
    alpha = mix(alpha, 0.24, bookClear);

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface DynamicWaterSystem {
  group: THREE.Group;
  update: (timeSec: number, solar: SolarState, cameraPos: THREE.Vector3) => void;
  setReflection: (texture: THREE.Texture, enabled: boolean) => void;
  dispose: () => void;
}

export function createXinglongWater(bundle: XinglongGeoBundle): DynamicWaterSystem {
  const group = new THREE.Group();
  group.name = 'xinglong_water_system';

  const outerXZ = bundle.lake.outer.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
  const holesXZ = bundle.lake.holes.map((ring) =>
    ring.map(([lng, lat]) => lngLatToLocalXZ(lng, lat)),
  );

  const [bx, bz] = lngLatToLocalXZ(
    BOOKSTORE_UNDERWATER_CENTER[0],
    BOOKSTORE_UNDERWATER_CENTER[1],
  );

  const shoreMap = createLakeShoreDistanceMap(outerXZ, holesXZ, 512);

  let poolGeo: THREE.BufferGeometry | null = null;
  let poolCenter = new THREE.Vector2(0, 0);
  if (bundle.lake.siliconPool.length >= 4) {
    const poolXZ = bundle.lake.siliconPool.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));
    let cx = 0;
    let cz = 0;
    for (const [px, pz] of poolXZ) {
      cx += px;
      cz += pz;
    }
    poolCenter.set(cx / poolXZ.length, cz / poolXZ.length);
    poolGeo = buildClippedPolygonGeo(poolXZ, [], WATER_LEVEL_Y + 0.06);
  }

  const fallbackReflTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  fallbackReflTex.needsUpdate = true;

  const sharedNoiseTex = getSharedNoiseTexture();

  const createWaterMaterial = (
    poolMode: number,
    mapInfo: ShoreMapResult = shoreMap,
    flowDir: [number, number] = [-0.85, 0.52],
  ) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: true,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3(0, 400, 600) },
        uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.5).normalize() },
        uSunColor: { value: new THREE.Color().setRGB(1.0, 0.94, 0.84, THREE.SRGBColorSpace) },
        uSunIntensity: { value: 2.2 },
        uSkyZenith: { value: new THREE.Color().setRGB(0.24, 0.54, 0.88, THREE.SRGBColorSpace) },
        uSkyHorizon: { value: new THREE.Color().setRGB(0.76, 0.88, 0.97, THREE.SRGBColorSpace) },
        uWaterDeep: { value: new THREE.Color().setRGB(0.06, 0.215, 0.295, THREE.SRGBColorSpace) },
        uWaterShallow: { value: new THREE.Color().setRGB(0.115, 0.335, 0.385, THREE.SRGBColorSpace) },
        uNightGlow: { value: 0.0 },
        uBookstoreXZ: { value: new THREE.Vector2(bx, bz) },
        uShoreBounds: { value: mapInfo.bounds.clone() },
        uShoreMap: { value: mapInfo.texture },
        uReflMap: { value: fallbackReflTex },
        uNoiseTex: { value: sharedNoiseTex },
        uRaytrace: { value: 0.0 },
        uPoolMode: { value: poolMode },
        uPoolCenter: { value: poolCenter.clone() },
        uFlowDir: { value: new THREE.Vector2(flowDir[0], flowDir[1]).normalize() },
      },
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
    });

  const lakeMat = createWaterMaterial(0.0, shoreMap);
  const lakeGeo = buildClippedPolygonGeo(outerXZ, holesXZ, WATER_LEVEL_Y);
  const lakeMesh = new THREE.Mesh(lakeGeo, lakeMat);
  lakeMesh.name = 'xinglong_lake_surface';
  lakeMesh.renderOrder = 10;
  lakeMesh.frustumCulled = false;
  group.add(lakeMesh);

  const allMats: THREE.ShaderMaterial[] = [lakeMat];
  const planarMats: THREE.ShaderMaterial[] = [lakeMat];
  const extraGeos: THREE.BufferGeometry[] = [];
  const extraTextures: THREE.Texture[] = [];

  if (poolGeo) {
    const poolMat = createWaterMaterial(1.0, shoreMap);
    const poolMesh = new THREE.Mesh(poolGeo, poolMat);
    poolMesh.name = 'silicon_reflecting_pool';
    poolMesh.renderOrder = 10;
    poolMesh.frustumCulled = false;
    group.add(poolMesh);
    allMats.push(poolMat);
    planarMats.push(poolMat);
  }

  // Unicorn Island Zaha Mirror Lagoons (planar-reflective water at WATER_LEVEL_Y + 0.06)
  for (const basin of UNICORN_WATER_BASINS) {
    if (basin.outer.length < 4) continue;
    const bGeo = buildClippedPolygonGeo(basin.outer, basin.holes ?? [], WATER_LEVEL_Y + 0.06);
    const bMat = createWaterMaterial(1.0, shoreMap);
    let cx = 0;
    let cz = 0;
    for (const [px, pz] of basin.outer) {
      cx += px;
      cz += pz;
    }
    bMat.uniforms.uPoolCenter.value.set(cx / basin.outer.length, cz / basin.outer.length);
    const bMesh = new THREE.Mesh(bGeo, bMat);
    bMesh.name = basin.name;
    bMesh.renderOrder = 10;
    bMesh.frustumCulled = false;
    group.add(bMesh);
    extraGeos.push(bGeo);
    allMats.push(bMat);
    planarMats.push(bMat);
  }

  // Pavilion 2 Elevated Central Oculus Mirror Pool (y = 1.42m; sky/Fresnel reflective without y=0.16 planar parallax)
  if (UNICORN_OCULUS_POOL.outer.length >= 4) {
    const oGeo = buildClippedPolygonGeo(UNICORN_OCULUS_POOL.outer, UNICORN_OCULUS_POOL.holes ?? [], 1.42);
    const oMat = createWaterMaterial(1.0, shoreMap);
    oMat.uniforms.uPoolCenter.value.set(1450.2, 74.1);
    const oMesh = new THREE.Mesh(oGeo, oMat);
    oMesh.name = UNICORN_OCULUS_POOL.name;
    oMesh.renderOrder = 11;
    oMesh.frustumCulled = false;
    group.add(oMesh);
    extraGeos.push(oGeo);
    allMats.push(oMat);
  }

  // Animated Flowing Tributaries within the Xinglong Lake 3D scene (Luxi River East Loop around Unicorn Island + local branches)
  const tributaries = bundle.lake.tributaries ?? [];
  if (tributaries.length > 0) {
    const tribShoreMap = createTributaryShoreDistanceMap(tributaries, 512);
    extraTextures.push(tribShoreMap.texture);
    tributaries.forEach((trib, idx) => {
      if (trib.outer.length < 4) return;
      const tGeo = buildClippedPolygonGeo(trib.outer, trib.holes ?? [], WATER_LEVEL_Y - 0.01);
      const tMat = createWaterMaterial(2.0, tribShoreMap, trib.flow);
      const tMesh = new THREE.Mesh(tGeo, tMat);
      tMesh.name = `xinglong_tributary_${idx}`;
      tMesh.renderOrder = 10;
      tMesh.frustumCulled = false;
      group.add(tMesh);
      extraGeos.push(tGeo);
      allMats.push(tMat);
      planarMats.push(tMat);
    });
  }

  return {
    group,
    update(timeSec, solar, cameraPos) {
      for (const m of allMats) {
        m.uniforms.uTime.value = timeSec;
        m.uniforms.uCamPos.value.copy(cameraPos);
        m.uniforms.uSunDir.value.set(...solar.sunDir).normalize();
        m.uniforms.uSunColor.value.setRGB(...solar.sunColor, THREE.SRGBColorSpace);
        m.uniforms.uSunIntensity.value = solar.sunIntensity;
        m.uniforms.uSkyZenith.value.setRGB(...solar.skyZenith, THREE.SRGBColorSpace);
        m.uniforms.uSkyHorizon.value.setRGB(...solar.skyHorizon, THREE.SRGBColorSpace);
        m.uniforms.uWaterDeep.value.setRGB(...solar.waterDeep, THREE.SRGBColorSpace);
        m.uniforms.uWaterShallow.value.setRGB(...solar.waterShallow, THREE.SRGBColorSpace);
        m.uniforms.uNightGlow.value = solar.nightGlow;
      }
    },
    setReflection(texture: THREE.Texture, enabled: boolean) {
      for (const m of planarMats) {
        m.uniforms.uReflMap.value = enabled ? texture : fallbackReflTex;
        m.uniforms.uRaytrace.value = enabled ? 1.0 : 0.0;
      }
    },
    dispose() {
      lakeGeo.dispose();
      poolGeo?.dispose();
      for (const g of extraGeos) g.dispose();
      for (const m of allMats) m.dispose();
      for (const t of extraTextures) t.dispose();
      shoreMap.texture.dispose();
      fallbackReflTex.dispose();
    },
  };
}
