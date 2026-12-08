import * as THREE from 'three';

function hash2Periodic(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function periodicGradNoise(u: number, v: number, period: number, seed: number): number {
  const px = u * period;
  const py = v * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  // C2 quintic interpolation for silky derivative-free contours
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const gradDot = (gx: number, gy: number, dx: number, dy: number): number => {
    const ang = hash2Periodic(gx, gy, period, seed) * 6.28318530718;
    return Math.cos(ang) * dx + Math.sin(ang) * dy;
  };

  const va = gradDot(ix, iy, fx, fy);
  const vb = gradDot(ix + 1, iy, fx - 1, fy);
  const vc = gradDot(ix, iy + 1, fx, fy - 1);
  const vd = gradDot(ix + 1, iy + 1, fx - 1, fy - 1);

  const m0 = va + (vb - va) * ux;
  const m1 = vc + (vd - vc) * ux;
  return Math.max(0, Math.min(1, (m0 + (m1 - m0) * uy) * 0.72 + 0.5));
}

function periodicFbm4(u: number, v: number, baseFreq: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = baseFreq;
  for (let o = 0; o < 4; o++) {
    sum += amp * periodicGradNoise(u, v, freq, seed + o * 97);
    norm += amp;
    freq *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

let cachedNoiseTex: THREE.DataTexture | null = null;

/**
 * Shared 256x256 seamlessly tileable RGBA8 procedural noise LUT (~256 KB VRAM, <6 ms one-time build).
 * Replaces dozens of per-pixel runtime gradient noise / FBM octaves across cumulus clouds,
 * sky-dome clouds, lake mist, Tyndall beams, water clouds/shoals, and park/urban turf shaders:
 *   R = 4-octave periodic FBM (seed A, base freq 4)
 *   G = 4-octave periodic FBM (seed B, base freq 4, decorrelated for 1-tap domain warp)
 *   B = crisp multi-scale billow / ridge noise for cumulus edges & mist wisps
 *   A = smooth single-octave periodic gradient noise (freq 6) for streaks & cloud gaps
 */
export function getSharedNoiseTexture(): THREE.DataTexture {
  if (cachedNoiseTex) return cachedNoiseTex;

  const size = 256;
  const inv = 1 / size;
  const data = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const row = y * size * 4;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const o = row + x * 4;

      const fbmA = periodicFbm4(u, v, 4, 17);
      const fbmB = periodicFbm4(u + 0.37, v + 0.61, 4, 541);
      const r1 = 1 - Math.abs(periodicGradNoise(u, v, 6, 1213) * 2 - 1);
      const r2 = 1 - Math.abs(periodicGradNoise(u, v, 12, 2381) * 2 - 1);
      const billow = r1 * 0.66 + r2 * 0.34;
      const smooth = periodicGradNoise(u, v, 6, 4099);

      data[o] = Math.round(Math.max(0, Math.min(1, fbmA)) * 255);
      data[o + 1] = Math.round(Math.max(0, Math.min(1, fbmB)) * 255);
      data[o + 2] = Math.round(Math.max(0, Math.min(1, billow)) * 255);
      data[o + 3] = Math.round(Math.max(0, Math.min(1, smooth)) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedNoiseTex = tex;
  return tex;
}
