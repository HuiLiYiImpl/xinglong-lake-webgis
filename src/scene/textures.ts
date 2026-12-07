import * as THREE from 'three';
import type { CompoundStyleId } from '../geo/types';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap?: THREE.Texture;
  bumpMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  emissiveMap?: THREE.Texture;
  dispose: () => void;
}

export interface ArchitecturalTextureLibrary {
  titaniumZinc: PbrTextureSet;
  pearlAluminum: PbrTextureSet;
  darkMetal: PbrTextureSet;
  silverMetal: PbrTextureSet;
  iridescentBlue: PbrTextureSet;
  iridescentViolet: PbrTextureSet;
  woodCedar: PbrTextureSet;
  woodTeak: PbrTextureSet;
  stoneLight: PbrTextureSet;
  concreteDark: PbrTextureSet;
  turfGarden: PbrTextureSet;
  parkMeadow: PbrTextureSet;
  glassCurtain: PbrTextureSet;
  glowOffice: PbrTextureSet;
  glowBookshelf: PbrTextureSet;
  glowServerCyan: PbrTextureSet;
  beachSand: PbrTextureSet;
  greenwayTrack: PbrTextureSet;
  roadAvenue: PbrTextureSet;
  roadStreet: PbrTextureSet;
  roadCompoundAsphalt: PbrTextureSet;
  plazaPaver: PbrTextureSet;
  contextFacade: PbrTextureSet;
  compoundFacades: Record<CompoundStyleId, PbrTextureSet>;
  dispose: () => void;
}

function makeHash(seed: number): () => number {
  let s = (seed * 1664525 + 1013904223) >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function toTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, anisotropy);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeSet(
  albedo: HTMLCanvasElement,
  bump: HTMLCanvasElement | null,
  rough: HTMLCanvasElement | null,
  emissive: HTMLCanvasElement | null,
  anisotropy: number,
  rx = 1,
  ry = 1,
  normal: HTMLCanvasElement | null = null,
): PbrTextureSet {
  const map = toTex(albedo, true, anisotropy, rx, ry);
  const normalMap = normal ? toTex(normal, false, anisotropy, rx, ry) : undefined;
  const bumpMap = bump ? toTex(bump, false, anisotropy, rx, ry) : undefined;
  const roughnessMap = rough ? toTex(rough, false, anisotropy, rx, ry) : undefined;
  const emissiveMap = emissive ? toTex(emissive, true, anisotropy, rx, ry) : undefined;
  return {
    map,
    normalMap,
    bumpMap,
    roughnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      normalMap?.dispose();
      bumpMap?.dispose();
      roughnessMap?.dispose();
      emissiveMap?.dispose();
    },
  };
}

/**
 * Computes a seamless toroidal tangent-space normal map via 3x3 Sobel gradients
 * from a grayscale heightfield canvas.
 */
function heightToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.6): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;
  const [nc, nCtx] = makeCanvas(w, h);
  const dstImg = nCtx.createImageData(w, h);
  const dst = dstImg.data;

  const sampleH = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  nCtx.putImageData(dstImg, 0, 0);
  return nc;
}

/**
 * Deterministic periodic 2D hash-grid value noise (toroidally seamless across [0, period)).
 */
function periodicValue2D(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);

  const hash = (ix: number, iy: number): number => {
    const px = ((ix % period) + period) % period;
    const py = ((iy % period) + period) % period;
    let h = (px * 374761393 + py * 668265263 + seed * 1442695041) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };

  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * periodicValue2D(u * p, v * p, p, seed + o * 97);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function wrapOffsets(x: number, y: number, margin: number, size: number): [number, number][] {
  const xs = [0];
  const ys = [0];
  if (x < margin) xs.push(size);
  else if (x > size - margin) xs.push(-size);
  if (y < margin) ys.push(size);
  else if (y > size - margin) ys.push(-size);
  const out: [number, number][] = [];
  for (const dx of xs) {
    for (const dy of ys) out.push([dx, dy]);
  }
  return out;
}

/**
 * Generates seamless box-projected world-metric UVs (1 UV unit = 1 real meter!)
 * directly on any BufferGeometry (crucial for Forma GLB meshes & extruded shapes).
 */
export function applyMetricBoxUVs(geometry: THREE.BufferGeometry, uvScale = 1.0): void {
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  let norm = geometry.getAttribute('normal');
  if (!norm) {
    geometry.computeVertexNormals();
    norm = geometry.getAttribute('normal');
  }

  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));

    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      // Horizontal roof / floor / terrace
      u = x * uvScale;
      v = z * uvScale;
    } else if (nx >= ny && nx >= nz) {
      // East / West vertical facade
      u = z * uvScale;
      v = y * uvScale;
    } else {
      // North / South vertical facade
      u = x * uvScale;
      v = y * uvScale;
    }
    uvs[i * 2] = u;
    uvs[i * 2 + 1] = v;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

// 1. Standing-seam brushed titanium-zinc metal roof (4m x 4m tile -> 0.25 repeat)
function buildTitaniumZinc(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(101);

  const cols = 8;
  const colW = S / cols;
  for (let c = 0; c < cols; c++) {
    const shade = 136 + Math.round((rnd() - 0.5) * 18);
    a.fillStyle = `rgb(${shade}, ${shade + 6}, ${shade + 13})`;
    a.fillRect(c * colW, 0, colW, S);

    const rg = 84 + Math.round((rnd() - 0.5) * 22);
    r.fillStyle = `rgb(${rg},${rg},${rg})`;
    r.fillRect(c * colW, 0, colW, S);
  }
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);

  // Fine brushed metallic longitudinal streaks
  for (let i = 0; i < 1600; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const h = 30 + rnd() * 90;
    const bright = rnd() > 0.5 ? 255 : 40;
    a.fillStyle = `rgba(${bright},${bright},${bright},0.035)`;
    a.fillRect(x, y, 1.2, h);
    r.fillStyle = `rgba(${bright},${bright},${bright},0.05)`;
    r.fillRect(x, y, 1.5, h);
  }

  // Crisp standing-seam ridges & horizontal panel overlap joints
  for (let c = 0; c < cols; c++) {
    const x = c * colW;
    a.fillStyle = 'rgba(35,40,48,0.55)';
    a.fillRect(x, 0, 3, S);
    a.fillStyle = 'rgba(220,230,242,0.45)';
    a.fillRect(x + 3, 0, 2, S);

    b.fillStyle = '#f2f2f2';
    b.fillRect(x + 1, 0, 4, S);
    b.fillStyle = '#383838';
    b.fillRect(x + 5, 0, 2, S);

    r.fillStyle = '#303030';
    r.fillRect(x, 0, 4, S);
  }

  for (let row = 0; row < 2; row++) {
    const y = row * (S / 2);
    a.fillStyle = 'rgba(40,46,54,0.22)';
    a.fillRect(0, y, S, 2);
    b.fillStyle = '#555555';
    b.fillRect(0, y, S, 2);
  }

  return makeSet(ac, bc, rc, null, aniso, 0.22, 0.22);
}

// 2. Pearl-white Alucobond architectural aluminum panel grid (6m x 6m tile)
function buildPearlAluminum(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(202);

  const nx = 4, ny = 8;
  const pw = S / nx, ph = S / ny;
  b.fillStyle = '#c8c8c8';
  b.fillRect(0, 0, S, S);

  for (let ix = 0; ix < nx; ix++) {
    for (let iy = 0; iy < ny; iy++) {
      const v = 232 + Math.round((rnd() - 0.5) * 10);
      a.fillStyle = `rgb(${v},${v + 2},${Math.min(255, v + 5)})`;
      a.fillRect(ix * pw, iy * ph, pw, ph);

      const rg = 76 + Math.round((rnd() - 0.5) * 18);
      r.fillStyle = `rgb(${rg},${rg},${rg})`;
      r.fillRect(ix * pw, iy * ph, pw, ph);
    }
  }

  // Subtle satin micro-grain
  for (let i = 0; i < 1200; i++) {
    a.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(120,130,145,0.025)';
    a.fillRect(rnd() * S, rnd() * S, 24, 1);
  }

  // Crisp architectural recessed expansion joints
  a.fillStyle = 'rgba(72,82,96,0.34)';
  b.fillStyle = '#383838';
  r.fillStyle = '#d8d8d8';
  for (let ix = 0; ix < nx; ix++) {
    a.fillRect(ix * pw, 0, 2, S);
    b.fillRect(ix * pw, 0, 2, S);
    r.fillRect(ix * pw, 0, 2, S);
  }
  for (let iy = 0; iy < ny; iy++) {
    a.fillRect(0, iy * ph, S, 2);
    b.fillRect(0, iy * ph, S, 2);
    r.fillRect(0, iy * ph, S, 2);
  }

  return makeSet(ac, bc, rc, null, aniso, 0.16, 0.16);
}

// 3. Brushed architectural dark bronze / silver mullion metal
function buildAnodizedMetal(aniso: number, baseRgb: [number, number, number], seed: number): PbrTextureSet {
  const S = 256;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(seed);

  a.fillStyle = `rgb(${baseRgb[0]},${baseRgb[1]},${baseRgb[2]})`;
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#585858';
  r.fillRect(0, 0, S, S);

  for (let i = 0; i < 900; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const bright = rnd() > 0.5 ? 255 : 0;
    a.fillStyle = `rgba(${bright},${bright},${bright},0.05)`;
    a.fillRect(x, y, 1, 20 + rnd() * 50);
    b.fillStyle = `rgba(${bright},${bright},${bright},0.08)`;
    b.fillRect(x, y, 1, 20 + rnd() * 50);
    r.fillStyle = `rgba(${bright},${bright},${bright},0.07)`;
    r.fillRect(x, y, 1.5, 25 + rnd() * 50);
  }
  return makeSet(ac, bc, rc, null, aniso, 0.4, 0.4);
}

// 4. Silicon Cube Iridescent Dichroic Faceted Micro-Cassette Aluminum Matrix
function buildIridescentMatrix(
  aniso: number,
  pal: [string, string, string, string],
  seed: number,
): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(seed);

  const cols = 16, rows = 16;
  const cw = S / cols, ch = S / rows;

  e.fillStyle = '#040812';
  e.fillRect(0, 0, S, S);
  b.fillStyle = '#909090';
  b.fillRect(0, 0, S, S);

  for (let ix = 0; ix < cols; ix++) {
    for (let iy = 0; iy < rows; iy++) {
      const x = ix * cw;
      const y = iy * ch;
      const grad = a.createLinearGradient(x, y, x + cw, y + ch);
      const c0 = pal[Math.floor(rnd() * pal.length)];
      const c1 = pal[Math.floor(rnd() * pal.length)];
      grad.addColorStop(0, c0);
      grad.addColorStop(1, c1);
      a.fillStyle = grad;
      a.fillRect(x + 1, y + 1, cw - 2, ch - 2);

      // Subtle beveled aluminum cassette shading
      a.strokeStyle = 'rgba(8,14,28,0.55)';
      a.lineWidth = 2;
      a.strokeRect(x + 1, y + 1, cw - 2, ch - 2);

      // Micro perforated metallic vents on alternating cassettes
      if ((ix + iy) % 2 === 0) {
        a.fillStyle = 'rgba(255,255,255,0.14)';
        for (let py = y + 6; py < y + ch - 4; py += 5) {
          a.fillRect(x + 4, py, cw - 8, 1.2);
        }
      }

      // Roughness variation for sparkling metallic angle shifts
      const rv = 36 + Math.round(rnd() * 44);
      r.fillStyle = `rgb(${rv},${rv},${rv})`;
      r.fillRect(x + 1, y + 1, cw - 2, ch - 2);

      // Bump cassette bevel + deep seams
      b.fillStyle = '#d4d4d4';
      b.fillRect(x + 2, y + 2, cw - 4, ch - 4);
      b.strokeStyle = '#202020';
      b.lineWidth = 2;
      b.strokeRect(x + 1, y + 1, cw - 2, ch - 2);

      // Subtle glowing fiber-optic data pixel strips at night
      if (rnd() > 0.72) {
        e.fillStyle = rnd() > 0.5 ? 'rgba(64,216,255,0.55)' : 'rgba(128,112,255,0.45)';
        e.fillRect(x + 4, y + ch * 0.42, cw - 8, 3);
      }
    }
  }

  return makeSet(ac, bc, rc, ec, aniso, 0.25, 0.25);
}

// 5. Architectural Warm Cedar / Waterfront Teak Wood Planks
function buildWoodPlanks(
  aniso: number,
  base: [number, number, number],
  plankCount: number,
  seed: number,
  repeat: number,
): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(seed);

  const ph = S / plankCount;
  b.fillStyle = '#b4b4b4';
  b.fillRect(0, 0, S, S);

  for (let p = 0; p < plankCount; p++) {
    const y0 = p * ph;
    const tone = (rnd() - 0.5) * 26;
    const rr = Math.max(0, Math.min(255, Math.round(base[0] + tone)));
    const gg = Math.max(0, Math.min(255, Math.round(base[1] + tone * 0.85)));
    const bb = Math.max(0, Math.min(255, Math.round(base[2] + tone * 0.65)));
    a.fillStyle = `rgb(${rr},${gg},${bb})`;
    a.fillRect(0, y0, S, ph);

    const rg = 152 + Math.round((rnd() - 0.5) * 34);
    r.fillStyle = `rgb(${rg},${rg},${rg})`;
    r.fillRect(0, y0, S, ph);

    // Organic longitudinal wood grain waves
    for (let g = 0; g < 18; g++) {
      const gy = y0 + (g / 18) * ph;
      const dark = rnd() > 0.45;
      a.strokeStyle = dark ? 'rgba(42,22,8,0.14)' : 'rgba(255,228,185,0.08)';
      a.lineWidth = 0.8 + rnd() * 1.4;
      a.beginPath();
      a.moveTo(0, gy);
      const amp = 1.2 + rnd() * 2.4;
      const phase = rnd() * Math.PI * 2;
      for (let x = 0; x <= S; x += 32) {
        a.lineTo(x, gy + Math.sin((x / S) * Math.PI * 4 + phase) * amp);
      }
      a.stroke();

      b.strokeStyle = dark ? 'rgba(90,90,90,0.22)' : 'rgba(215,215,215,0.16)';
      b.lineWidth = 1;
      b.stroke();
    }

    // Dark plank gap seam & staggered end butt-joint
    a.fillStyle = 'rgba(26,15,8,0.68)';
    a.fillRect(0, y0, S, 2.2);
    b.fillStyle = '#222222';
    b.fillRect(0, y0, S, 2.5);
    r.fillStyle = '#e5e5e5';
    r.fillRect(0, y0, S, 2.5);

    const bx = Math.round(((p * 173 + 64) % S));
    a.fillRect(bx, y0, 2, ph);
    b.fillRect(bx, y0, 2, ph);
  }

  return makeSet(ac, bc, rc, null, aniso, repeat, repeat);
}

// 6. Architectural Travertine / Pale Granite Limestone Blocks
function buildTravertineStone(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(505);

  const rows = 8, cols = 4;
  const rh = S / rows, cw = S / cols;
  b.fillStyle = '#b0b0b0';
  b.fillRect(0, 0, S, S);

  for (let row = 0; row < rows; row++) {
    const offset = (row % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * cw + offset;
      const y = row * rh;
      const v = 208 + Math.round((rnd() - 0.5) * 16);
      a.fillStyle = `rgb(${v + 4},${v + 2},${v - 4})`;
      a.fillRect(x, y, cw, rh);

      const rg = 178 + Math.round((rnd() - 0.5) * 28);
      r.fillStyle = `rgb(${rg},${rg},${rg})`;
      r.fillRect(x, y, cw, rh);

      a.strokeStyle = 'rgba(95,90,82,0.34)';
      a.lineWidth = 2;
      a.strokeRect(x, y, cw, rh);

      b.strokeStyle = '#3c3c3c';
      b.lineWidth = 2.2;
      b.strokeRect(x, y, cw, rh);
    }
  }

  // Sedimentary travertine pores & mineral veins
  for (let i = 0; i < 2400; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const w = 3 + rnd() * 14;
    a.fillStyle = rnd() > 0.5 ? 'rgba(130,122,108,0.09)' : 'rgba(255,252,244,0.10)';
    a.fillRect(x, y, w, 1.4);
    b.fillStyle = rnd() > 0.5 ? 'rgba(60,60,60,0.12)' : 'rgba(220,220,220,0.10)';
    b.fillRect(x, y, w, 1.4);
  }

  return makeSet(ac, bc, rc, null, aniso, 0.25, 0.25);
}

// 7. Board-formed dark architectural basalt concrete
function buildDarkConcrete(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(606);

  a.fillStyle = '#3c4148';
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#c4c4c4';
  r.fillRect(0, 0, S, S);

  // Subtle architectural panel formwork seams + tie-rod dimples
  const nx = 4, ny = 4;
  const pw = S / nx, ph = S / ny;
  for (let ix = 0; ix < nx; ix++) {
    for (let iy = 0; iy < ny; iy++) {
      const shade = 56 + Math.round((rnd() - 0.5) * 14);
      a.fillStyle = `rgb(${shade},${shade + 4},${shade + 9})`;
      a.fillRect(ix * pw + 1, iy * ph + 1, pw - 2, ph - 2);
      // Tie-rod holes
      for (const [dx, dy] of [[0.22, 0.25], [0.78, 0.25], [0.22, 0.75], [0.78, 0.75]]) {
        a.fillStyle = 'rgba(16,18,22,0.55)';
        a.beginPath();
        a.arc(ix * pw + pw * dx, iy * ph + ph * dy, 2.6, 0, Math.PI * 2);
        a.fill();
        b.fillStyle = '#262626';
        b.beginPath();
        b.arc(ix * pw + pw * dx, iy * ph + ph * dy, 3.0, 0, Math.PI * 2);
        b.fill();
      }
    }
  }
  for (let i = 0; i < 3200; i++) {
    const shade = rnd() > 0.5 ? 255 : 0;
    a.fillStyle = `rgba(${shade},${shade},${shade},0.035)`;
    a.fillRect(rnd() * S, rnd() * S, 2.5, 2.5);
    b.fillStyle = `rgba(${shade},${shade},${shade},0.07)`;
    b.fillRect(rnd() * S, rnd() * S, 2.5, 2.5);
  }
  return makeSet(ac, bc, rc, null, aniso, 0.25, 0.25);
}

// 8. Seamless Architectural Rooftop & Manicured Botanical Turf (olive-sage masterplan palette)
function buildBotanicalTurf(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(707);

  // Seamless periodic multi-octave botanical olive-sage base
  const aImg = a.createImageData(S, S);
  const bImg = b.createImageData(S, S);
  const rImg = r.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const macro = periodicFbm(u, v, 4, 4, 701);
      const grain = periodicFbm(u, v, 16, 3, 733);
      const mow = 0.5 + 0.5 * Math.sin(u * Math.PI * 8);
      const t = macro * 0.65 + grain * 0.35;

      // Refined Field Operations olive-chartreuse <-> lush botanical sage range
      const red = Math.round(92 + t * 52 + mow * 8);
      const grn = Math.round(124 + t * 54 + mow * 8);
      const blu = Math.round(68 + t * 24 + mow * 3);
      const hVal = Math.round(96 + grain * 86 + (macro - 0.5) * 32);
      const rVal = Math.round(212 + (1 - grain) * 32 - mow * 8);

      const idx = (y * S + x) * 4;
      aImg.data[idx] = Math.min(255, Math.max(0, red));
      aImg.data[idx + 1] = Math.min(255, Math.max(0, grn));
      aImg.data[idx + 2] = Math.min(255, Math.max(0, blu));
      aImg.data[idx + 3] = 255;

      bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = Math.min(255, Math.max(0, hVal));
      bImg.data[idx + 3] = 255;

      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = Math.min(255, Math.max(165, rVal));
      rImg.data[idx + 3] = 255;
    }
  }
  a.putImageData(aImg, 0, 0);
  b.putImageData(bImg, 0, 0);
  r.putImageData(rImg, 0, 0);

  // Soft seamless botanical clover / moss dapples
  for (let i = 0; i < 85; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rad = 16 + rnd() * 44;
    const sunlit = rnd() > 0.46;
    for (const [dx, dy] of wrapOffsets(x, y, rad + 2, S)) {
      const gx = x + dx;
      const gy = y + dy;
      const g = a.createRadialGradient(gx, gy, 1, gx, gy, rad);
      g.addColorStop(0, sunlit ? 'rgba(168,190,104,0.22)' : 'rgba(54,88,52,0.22)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      a.fillStyle = g;
      a.beginPath();
      a.arc(gx, gy, rad, 0, Math.PI * 2);
      a.fill();
    }
  }

  // Clustered natural multi-directional grass tufts (toroidally wrapped)
  a.lineCap = 'round';
  b.lineCap = 'round';
  for (let t = 0; t < 1800; t++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const blades = 4 + Math.floor(rnd() * 4);
    const tone = rnd();
    const col =
      tone > 0.65
        ? `rgba(${148 + Math.round(rnd() * 34)},${174 + Math.round(rnd() * 28)},${86 + Math.round(rnd() * 24)},0.46)`
        : tone > 0.25
          ? `rgba(${86 + Math.round(rnd() * 36)},${124 + Math.round(rnd() * 32)},${62 + Math.round(rnd() * 22)},0.48)`
          : `rgba(${48 + Math.round(rnd() * 24)},${76 + Math.round(rnd() * 24)},${44 + Math.round(rnd() * 18)},0.44)`;
    const hShade = tone > 0.5 ? 196 + Math.round(rnd() * 48) : 64 + Math.round(rnd() * 56);
    const offs = wrapOffsets(cx, cy, 10, S);

    for (let k = 0; k < blades; k++) {
      const ang = rnd() * Math.PI * 2;
      const len = 3.2 + rnd() * 4.8;
      const ex = Math.cos(ang) * len;
      const ey = Math.sin(ang) * len;
      for (const [dx, dy] of offs) {
        a.strokeStyle = col;
        a.lineWidth = 0.9 + rnd() * 0.7;
        a.beginPath();
        a.moveTo(cx + dx, cy + dy);
        a.lineTo(cx + dx + ex, cy + dy + ey);
        a.stroke();

        b.strokeStyle = `rgba(${hShade},${hShade},${hShade},0.55)`;
        b.lineWidth = 1.2;
        b.beginPath();
        b.moveTo(cx + dx, cy + dy);
        b.lineTo(cx + dx + ex, cy + dy + ey);
        b.stroke();
      }
    }
  }

  const nc = heightToNormalCanvas(bc, 2.2);
  return makeSet(ac, bc, rc, null, aniso, 0.14, 0.14, nc);
}

// 8B. High-Resolution 1024x1024 Seamless Parkland & Wetland Meadow PBR Suite
//     Designed for multi-scale anti-tiling rendering across Xinglong Lake Waterfront Park & Islands
function buildParkMeadow(aniso: number): PbrTextureSet {
  const S = 1024;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(777);

  // Layer 1: Seamless pixel-level periodic fBM botanical ground albedo + height + roughness
  const aImg = a.createImageData(S, S);
  const bImg = b.createImageData(S, S);
  const rImg = r.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const macro = periodicFbm(u, v, 4, 4, 811);
      const clump = periodicFbm(u, v, 12, 3, 853);
      const micro = periodicValue2D(u * 64, v * 64, 64, 887);
      const dryDrift = periodicFbm(u + 0.37, v + 0.19, 6, 3, 919);

      // Neutral-balanced sunlit olive-sage masterplan turf (biome shader modulates wetland vs sunlit meadow)
      let red = 104 + macro * 42 + clump * 24 + (dryDrift - 0.5) * 26 + (micro - 0.5) * 16;
      let grn = 132 + macro * 40 + clump * 26 + (dryDrift - 0.5) * 14 + (micro - 0.5) * 18;
      let blu = 74 + macro * 18 + clump * 12 - (dryDrift - 0.5) * 10 + (micro - 0.5) * 10;

      // Subtle peat/soil humus darkening in micro-troughs
      const soilMask = Math.max(0, 0.34 - clump) * 1.4;
      red = red * (1 - soilMask) + 84 * soilMask;
      grn = grn * (1 - soilMask) + 88 * soilMask;
      blu = blu * (1 - soilMask) + 56 * soilMask;

      const hVal = 104 + (clump - 0.5) * 76 + (micro - 0.5) * 60 + (macro - 0.5) * 24;
      const rVal = 206 + (1 - clump) * 34 + soilMask * 26 - (micro - 0.5) * 16;

      const idx = (y * S + x) * 4;
      aImg.data[idx] = Math.min(255, Math.max(0, Math.round(red)));
      aImg.data[idx + 1] = Math.min(255, Math.max(0, Math.round(grn)));
      aImg.data[idx + 2] = Math.min(255, Math.max(0, Math.round(blu)));
      aImg.data[idx + 3] = 255;

      const hv = Math.min(255, Math.max(0, Math.round(hVal)));
      bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = hv;
      bImg.data[idx + 3] = 255;

      const rv = Math.min(248, Math.max(175, Math.round(rVal)));
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  a.putImageData(aImg, 0, 0);
  b.putImageData(bImg, 0, 0);
  r.putImageData(rImg, 0, 0);

  // Layer 2: Soft organic botanical rosettes, mossy patches & sunlit chartreuse meadow clearings
  for (let i = 0; i < 280; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rad = 14 + rnd() * 48;
    const kind = rnd();
    const fill =
      kind < 0.36
        ? 'rgba(176,198,96,0.28)' // crisp sunlit olive-chartreuse meadow tuft
        : kind < 0.74
          ? 'rgba(38,68,40,0.30)' // rich deep moss / shaded thatch hollow
          : 'rgba(136,144,76,0.22)'; // warm dry-meadow sedge patch
    for (const [dx, dy] of wrapOffsets(x, y, rad + 2, S)) {
      const gx = x + dx;
      const gy = y + dy;
      const g = a.createRadialGradient(gx, gy, 2, gx, gy, rad);
      g.addColorStop(0, fill);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      a.fillStyle = g;
      a.beginPath();
      a.arc(gx, gy, rad, 0, Math.PI * 2);
      a.fill();
    }
  }

  // Layer 3: Subtle organic soil & humus micro-specks beneath the blades
  for (let i = 0; i < 5200; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rad = 0.9 + rnd() * 2.1;
    a.fillStyle = rnd() > 0.4 ? 'rgba(52,50,32,0.24)' : 'rgba(30,48,28,0.26)';
    b.fillStyle = 'rgba(34,34,34,0.45)';
    for (const [dx, dy] of wrapOffsets(x, y, 4, S)) {
      a.fillRect(x + dx, y + dy, rad, rad);
      b.fillRect(x + dx, y + dy, rad, rad);
    }
  }

  // Layer 4: 6,800 natural multi-blade radial grass & sedge tufts (~40,000 crisp micro-blades!)
  a.lineCap = 'round';
  b.lineCap = 'round';
  r.lineCap = 'round';
  for (let t = 0; t < 6800; t++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const bladeCount = 5 + Math.floor(rnd() * 4);
    const kind = rnd();
    const windBias = (rnd() - 0.5) * 0.75;
    const offs = wrapOffsets(cx, cy, 13, S);

    // Rich shaded root core under each tuft for unmistakable close-up turf depth
    for (const [dx, dy] of offs) {
      a.fillStyle = 'rgba(28,46,26,0.34)';
      a.beginPath();
      a.arc(cx + dx, cy + dy, 2.6, 0, Math.PI * 2);
      a.fill();
    }

    for (let k = 0; k < bladeCount; k++) {
      const ang = (k / bladeCount) * Math.PI * 2 + (rnd() - 0.5) * 0.85 + windBias;
      const len = 3.5 + rnd() * 7.2;
      const ex = Math.cos(ang) * len;
      const ey = Math.sin(ang) * len;

      let strokeCol: string;
      let hCol: string;
      let rCol: string;
      if (kind < 0.35) {
        // Crisp sunlit warm olive-chartreuse blade tips
        const rr = 154 + Math.round(rnd() * 38);
        const gg = 178 + Math.round(rnd() * 32);
        const bb = 78 + Math.round(rnd() * 24);
        strokeCol = `rgba(${rr},${gg},${bb},0.62)`;
        hCol = 'rgba(232,232,232,0.68)';
        rCol = 'rgba(172,172,172,0.48)';
      } else if (kind < 0.76) {
        // Rich botanical sage-moss mid grass
        const rr = 72 + Math.round(rnd() * 34);
        const gg = 108 + Math.round(rnd() * 34);
        const bb = 52 + Math.round(rnd() * 20);
        strokeCol = `rgba(${rr},${gg},${bb},0.62)`;
        hCol = 'rgba(182,182,182,0.56)';
        rCol = 'rgba(202,202,202,0.42)';
      } else if (kind < 0.92) {
        // Deep shaded forest-moss understory tufts
        const rr = 34 + Math.round(rnd() * 22);
        const gg = 62 + Math.round(rnd() * 24);
        const bb = 38 + Math.round(rnd() * 16);
        strokeCol = `rgba(${rr},${gg},${bb},0.58)`;
        hCol = 'rgba(66,66,66,0.54)';
        rCol = 'rgba(236,236,236,0.50)';
      } else {
        // Fine golden dry-meadow wild-oat wisps
        const rr = 186 + Math.round(rnd() * 28);
        const gg = 178 + Math.round(rnd() * 24);
        const bb = 102 + Math.round(rnd() * 22);
        strokeCol = `rgba(${rr},${gg},${bb},0.52)`;
        hCol = 'rgba(238,238,238,0.58)';
        rCol = 'rgba(218,218,218,0.44)';
      }

      const lw = 0.95 + rnd() * 0.95;
      for (const [dx, dy] of offs) {
        a.strokeStyle = strokeCol;
        a.lineWidth = lw;
        a.beginPath();
        a.moveTo(cx + dx, cy + dy);
        a.lineTo(cx + dx + ex, cy + dy + ey);
        a.stroke();

        b.strokeStyle = hCol;
        b.lineWidth = lw * 1.15;
        b.beginPath();
        b.moveTo(cx + dx, cy + dy);
        b.lineTo(cx + dx + ex, cy + dy + ey);
        b.stroke();

        r.strokeStyle = rCol;
        r.lineWidth = lw * 1.1;
        r.beginPath();
        r.moveTo(cx + dx, cy + dy);
        r.lineTo(cx + dx + ex, cy + dy + ey);
        r.stroke();
      }
    }
  }

  // Layer 5: Delicate architectural stipple highlights (pale meadow clover / silvery dew flecks)
  for (let i = 0; i < 820; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rad = 0.9 + rnd() * 1.6;
    a.fillStyle = rnd() > 0.35 ? 'rgba(212,222,154,0.34)' : 'rgba(234,230,188,0.30)';
    for (const [dx, dy] of wrapOffsets(x, y, 4, S)) {
      a.beginPath();
      a.arc(x + dx, y + dy, rad, 0, Math.PI * 2);
      a.fill();
    }
  }

  const nc = heightToNormalCanvas(bc, 3.4);
  return makeSet(ac, bc, rc, null, aniso, 1.0, 1.0, nc);
}

// 9. Unitized Architectural Glass Curtain Wall micro-pane variation & silicone joints (6m x 8m tile)
function buildGlassCurtain(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(808);

  const nx = 4, ny = 2; // 1.5m wide x 4.0m tall architectural glass modules
  const pw = S / nx, ph = S / ny;
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);

  for (let ix = 0; ix < nx; ix++) {
    for (let iy = 0; iy < ny; iy++) {
      // Very subtle per-pane sky tint & wave distortion (like real curtain wall glass!)
      const tint = Math.round((rnd() - 0.5) * 16);
      const grad = a.createLinearGradient(ix * pw, iy * ph, ix * pw, (iy + 1) * ph);
      grad.addColorStop(0, `rgb(${215 + tint},${236 + tint},${246})`);
      grad.addColorStop(0.55, `rgb(${194 + tint},${222 + tint},${236})`);
      grad.addColorStop(1, `rgb(${176 + tint},${208 + tint},${226})`);
      a.fillStyle = grad;
      a.fillRect(ix * pw, iy * ph, pw, ph);

      // Smooth glossy glass center (low roughness ~0.04..0.09)
      const rv = 12 + Math.round(rnd() * 14);
      r.fillStyle = `rgb(${rv},${rv},${rv})`;
      r.fillRect(ix * pw, iy * ph, pw, ph);

      // Subtle pillowy wind-deflection bump per glass pane for realistic reflections
      const bg = b.createRadialGradient(
        ix * pw + pw * 0.5,
        iy * ph + ph * 0.5,
        8,
        ix * pw + pw * 0.5,
        iy * ph + ph * 0.5,
        Math.max(pw, ph) * 0.65,
      );
      bg.addColorStop(0, '#969696');
      bg.addColorStop(1, '#727272');
      b.fillStyle = bg;
      b.fillRect(ix * pw, iy * ph, pw, ph);
    }
  }

  // Crisp structural silicone seams & subtle transom lines
  a.fillStyle = 'rgba(26,38,48,0.62)';
  b.fillStyle = '#202020';
  r.fillStyle = '#c0c0c0';
  for (let ix = 0; ix < nx; ix++) {
    a.fillRect(ix * pw, 0, 4, S);
    b.fillRect(ix * pw, 0, 4, S);
    r.fillRect(ix * pw, 0, 4, S);
  }
  for (let iy = 0; iy < ny; iy++) {
    a.fillRect(0, iy * ph, S, 6);
    b.fillRect(0, iy * ph, S, 6);
    r.fillRect(0, iy * ph, S, 6);
  }

  return makeSet(ac, bc, rc, null, aniso, 0.16, 0.125);
}

// 10. Interior Architectural Office Windows / Blinds / Ceiling Light Grid (for glow_warm_ivory)
function buildGlowOffice(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(909);

  const cols = 8, rows = 4; // 8 rooms wide x 4 floors tall per tile
  const cw = S / cols, ch = S / rows;

  a.fillStyle = '#2b3440';
  a.fillRect(0, 0, S, S);
  e.fillStyle = '#080b12';
  e.fillRect(0, 0, S, S);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      const y = r * ch;
      const lit = rnd();

      // Floor slab spandrel band at bottom of each floor
      a.fillStyle = '#384352';
      a.fillRect(x, y + ch * 0.80, cw, ch * 0.20);

      if (lit > 0.28) {
        // Warm illuminated architectural office interior with bright ceiling strip + venetian blind gradient
        const warmShift = rnd();
        const topCol = warmShift > 0.35 ? '#fff1cf' : '#e6f2ff';
        const botCol = warmShift > 0.35 ? '#f5b868' : '#a8c8e8';
        const g = e.createLinearGradient(x, y + 4, x, y + ch * 0.80);
        g.addColorStop(0, topCol);
        g.addColorStop(0.22, topCol);
        g.addColorStop(1, botCol);

        e.fillStyle = g;
        e.fillRect(x + 4, y + 4, cw - 8, ch * 0.74);
        a.fillStyle = g;
        a.fillRect(x + 4, y + 4, cw - 8, ch * 0.74);

        // Acoustic ceiling troffer light dots & interior partition silhouette
        if (rnd() > 0.45) {
          const blindH = ch * (0.15 + rnd() * 0.25);
          e.fillStyle = 'rgba(42,32,24,0.45)';
          e.fillRect(x + 4, y + 4, cw - 8, blindH);
        }
        e.fillStyle = 'rgba(20,24,32,0.55)';
        e.fillRect(x + cw * 0.5, y + ch * 0.46, cw * 0.36, ch * 0.32); // desk/furniture silhouette
      } else {
        // Dim unlit room for realistic checkerboard skyline depth
        a.fillStyle = '#253140';
        a.fillRect(x + 4, y + 4, cw - 8, ch * 0.74);
        e.fillStyle = '#141c28';
        e.fillRect(x + 4, y + 4, cw - 8, ch * 0.74);
      }

      // Vertical interior partition mullions
      a.fillStyle = '#1e2530';
      a.fillRect(x, y, 4, ch);
      e.fillStyle = '#05070c';
      e.fillRect(x, y, 4, ch);
    }
  }

  return makeSet(ac, null, null, ec, aniso, 0.08, 0.0625);
}

// 11. Warm Illuminated Bookstore / Exhibition Timber & Bookshelf Back-Lighting (for glow_warm_amber)
function buildGlowBookshelf(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(1010);

  a.fillStyle = '#d49a54';
  a.fillRect(0, 0, S, S);
  e.fillStyle = '#ffbe66';
  e.fillRect(0, 0, S, S);

  const shelves = 8;
  const sh = S / shelves;
  for (let row = 0; row < shelves; row++) {
    const y = row * sh;
    // Warm recessed LED cove wash at top of each bookshelf tier
    const grad = e.createLinearGradient(0, y, 0, y + sh);
    grad.addColorStop(0, '#fff4d4');
    grad.addColorStop(0.35, '#ffca74');
    grad.addColorStop(1, '#c87e34');
    e.fillStyle = grad;
    e.fillRect(0, y + 5, S, sh - 8);
    a.fillStyle = grad;
    a.fillRect(0, y + 5, S, sh - 8);

    // Individual varied book spines silhouetted against warm cove light
    let bx = 4;
    while (bx < S - 8) {
      const bw = 6 + Math.round(rnd() * 10);
      const bh = sh * (0.48 + rnd() * 0.30);
      const palette = ['#6d3c28', '#3c4e62', '#8f5f38', '#485b4c', '#7c4545', '#b48a54'];
      const col = palette[Math.floor(rnd() * palette.length)];
      a.fillStyle = col;
      a.fillRect(bx, y + sh - 5 - bh, bw - 1, bh);
      e.fillStyle = 'rgba(85,48,22,0.52)';
      e.fillRect(bx, y + sh - 5 - bh, bw - 1, bh);
      bx += bw + (rnd() > 0.85 ? 10 : 1);
    }

    // Thick birch horizontal shelf planks
    a.fillStyle = '#8b6036';
    a.fillRect(0, y + sh - 5, S, 6);
    e.fillStyle = '#5a3618';
    e.fillRect(0, y + sh - 5, S, 6);
  }

  return makeSet(ac, null, null, ec, aniso, 0.22, 0.28);
}

// 12. High-Tech Cyan Supercomputer Data Light Matrix (for glow_cool_cyan)
function buildGlowServerCyan(aniso: number): PbrTextureSet {
  const S = 256;
  const [ac, a] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(1111);

  a.fillStyle = '#4ad2ff';
  a.fillRect(0, 0, S, S);
  e.fillStyle = '#1898e8';
  e.fillRect(0, 0, S, S);

  for (let y = 0; y < S; y += 8) {
    for (let x = 0; x < S; x += 16) {
      const v = rnd();
      if (v > 0.3) {
        e.fillStyle = v > 0.7 ? '#b8f6ff' : '#40d0ff';
        e.fillRect(x + 2, y + 2, 12, 4);
      } else {
        e.fillStyle = '#0d365c';
        e.fillRect(x + 2, y + 2, 12, 4);
      }
    }
  }
  return makeSet(ac, null, null, ec, aniso, 0.4, 0.4);
}

// 13. North Shore Rippled Champagne Coastal Beach Sand (兴隆长滩)
function buildBeachSand(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(1212);

  a.fillStyle = '#e2d7b5';
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#ececec';
  r.fillRect(0, 0, S, S);

  // Wind-rippled champagne coastal sand dunes
  for (let y = 0; y < S; y += 2) {
    const wave = Math.sin((y / S) * Math.PI * 24) * 0.5 + 0.5;
    const tint = Math.round((wave - 0.5) * 16);
    a.fillStyle = `rgb(${226 + tint},${215 + tint},${180 + tint})`;
    a.fillRect(0, y, S, 2);
    const bv = Math.round(98 + wave * 60);
    b.fillStyle = `rgb(${bv},${bv},${bv})`;
    b.fillRect(0, y, S, 2);
  }
  // Fine sand grain sparkle
  for (let i = 0; i < 6500; i++) {
    const x = rnd() * S, y = rnd() * S;
    a.fillStyle = rnd() > 0.5 ? 'rgba(255,250,235,0.22)' : 'rgba(154,142,106,0.16)';
    a.fillRect(x, y, 2, 2);
  }
  const nc = heightToNormalCanvas(bc, 1.8);
  return makeSet(ac, bc, rc, null, aniso, 0.08, 0.08, nc);
}

// 14. Waterfront Golden-Ochre Architectural Greenway Promenade Spine (参考大师规划金赭石滨水绿道)
function buildGreenwayTrack(aniso: number): PbrTextureSet {
  const S = 256;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const rnd = makeHash(1313);

  a.fillStyle = '#c8a53a';
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);

  // Fine sunlit sandstone-ochre mineral aggregate speckles
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * S, y = rnd() * S;
    a.fillStyle = rnd() > 0.5 ? 'rgba(248,232,164,0.18)' : 'rgba(116,92,30,0.16)';
    a.fillRect(x, y, 2, 2);
    b.fillStyle = rnd() > 0.5 ? '#969696' : '#686868';
    b.fillRect(x, y, 2, 2);
  }
  // Crisp warm limestone-alabaster side curbs & soft ivory cycling lane dashes
  a.fillStyle = '#e5e0d4';
  a.fillRect(0, 0, S, 18);
  a.fillRect(0, S - 18, S, 18);
  a.fillStyle = 'rgba(128,116,86,0.35)';
  a.fillRect(0, 18, S, 2);
  a.fillRect(0, S - 20, S, 2);
  a.fillStyle = 'rgba(254,250,236,0.82)';
  for (let x = 10; x < S; x += 48) {
    a.fillRect(x, S * 0.5 - 3, 24, 6);
  }
  const nc = heightToNormalCanvas(bc, 1.4);
  return makeSet(ac, bc, null, null, aniso, 0.12, 0.25, nc);
}

// 15. Parametric Architectural Compound Facade Builder (7 distinct harmonious Chengdu styles!)
interface CompoundFacadeSpec {
  wallBg: string;
  spandrel: string;
  windowFill: string;
  frameAccent: string;
  floors: number;
  cols: number;
  ribbon: boolean;
  litChance: number;
  warmRatio: number; // 1 = warm home amber, 0.35 = mixed modern office
  seed: number;
}

function buildCompoundFacade(aniso: number, cfg: CompoundFacadeSpec): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [bc, b] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(cfg.seed);

  a.fillStyle = cfg.wallBg;
  a.fillRect(0, 0, S, S);
  b.fillStyle = '#c8c8c8';
  b.fillRect(0, 0, S, S);
  r.fillStyle = '#d8d8d8';
  r.fillRect(0, 0, S, S);
  e.fillStyle = '#000000';
  e.fillRect(0, 0, S, S);

  const fh = S / cfg.floors;
  const cw = S / cfg.cols;

  for (let fl = 0; fl < cfg.floors; fl++) {
    const y = fl * fh;
    // Floor spandrel band / architectural cornice line
    a.fillStyle = cfg.spandrel;
    a.fillRect(0, y, S, fh * 0.32);
    b.fillStyle = '#dedede';
    b.fillRect(0, y, S, fh * 0.14);

    if (cfg.ribbon) {
      // Continuous horizontal curtain-wall ribbon window (tech / corporate parks)
      a.fillStyle = cfg.windowFill;
      a.fillRect(0, y + fh * 0.34, S, fh * 0.58);
      b.fillStyle = '#5c5c5c';
      b.fillRect(0, y + fh * 0.34, S, fh * 0.58);
      r.fillStyle = '#363636';
      r.fillRect(0, y + fh * 0.34, S, fh * 0.58);

      for (let c = 0; c < cfg.cols; c++) {
        const x = c * cw;
        a.fillStyle = cfg.frameAccent;
        a.fillRect(x, y + fh * 0.34, 3, fh * 0.58);
        b.fillStyle = '#9a9a9a';
        b.fillRect(x, y + fh * 0.34, 3, fh * 0.58);

        if (rnd() < cfg.litChance) {
          const isWarm = rnd() < cfg.warmRatio;
          const bright = 0.5 + rnd() * 0.5;
          e.fillStyle = isWarm
            ? `rgba(255, ${Math.round(206 + rnd() * 32)}, ${Math.round(138 + rnd() * 42)}, ${bright.toFixed(2)})`
            : `rgba(215, 236, 255, ${(bright * 0.92).toFixed(2)})`;
          e.fillRect(x + 4, y + fh * 0.38, cw - 6, fh * 0.48);
        }
      }
    } else {
      // Punched / framed architectural windows & recessed loggia bays
      for (let c = 0; c < cfg.cols; c++) {
        const x = c * cw;
        const pad = Math.max(4, Math.round(cw * 0.11));
        const wx = x + pad;
        const ww = cw - pad * 2;
        const wy = y + fh * 0.35;
        const wh = fh * 0.56;

        // Subtle architectural frame surround
        a.fillStyle = cfg.frameAccent;
        a.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);
        a.fillStyle = cfg.windowFill;
        a.fillRect(wx, wy, ww, wh);

        b.fillStyle = '#545454';
        b.fillRect(wx, wy, ww, wh);
        r.fillStyle = '#444444';
        r.fillRect(wx, wy, ww, wh);

        // Fine vertical mullion center bar on wider windows
        if (ww > 28) {
          a.fillStyle = cfg.frameAccent;
          a.fillRect(wx + ww * 0.5 - 1, wy, 2, wh);
        }

        if (rnd() < cfg.litChance) {
          const isWarm = rnd() < cfg.warmRatio;
          const bright = 0.48 + rnd() * 0.52;
          e.fillStyle = isWarm
            ? `rgba(255, ${Math.round(198 + rnd() * 38)}, ${Math.round(124 + rnd() * 44)}, ${bright.toFixed(2)})`
            : `rgba(220, 238, 255, ${(bright * 0.88).toFixed(2)})`;
          e.fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
        }
      }
    }
  }

  // Subtle vertical stone/stucco panel seams
  for (let i = 0; i < 600; i++) {
    const shade = rnd() > 0.5 ? 255 : 0;
    a.fillStyle = `rgba(${shade},${shade},${shade},0.025)`;
    a.fillRect(rnd() * S, rnd() * S, 2, 18);
  }

  // Tile covers ~26m wide x 26m tall (~7.5-8 floors at ~3.3m/floor)
  return makeSet(ac, bc, rc, ec, aniso, 0.038, 0.038);
}

function buildContextFacade(aniso: number): PbrTextureSet {
  return buildCompoundFacade(aniso, {
    wallBg: '#eef1f4',
    spandrel: '#e2e6eb',
    windowFill: '#c7d2dc',
    frameAccent: '#9aa6b4',
    floors: 8,
    cols: 8,
    ribbon: false,
    litChance: 0.34,
    warmRatio: 0.85,
    seed: 1414,
  });
}

function buildAllCompoundFacades(aniso: number): Record<CompoundStyleId, PbrTextureSet> {
  return {
    // 0. 浅瓷板式高层住宅 (Bright porcelain white + cool slate balcony glass)
    res_slab: buildCompoundFacade(aniso, {
      wallBg: '#f3f5f7',
      spandrel: '#e4e8ee',
      windowFill: '#9fb4c6',
      frameAccent: '#708090',
      floors: 8,
      cols: 6,
      ribbon: false,
      litChance: 0.36,
      warmRatio: 0.92,
      seed: 2001,
    }),
    // 1. 暖香槟点式裙房塔楼 (Warm champagne travertine + dark bronze mullions)
    res_point: buildCompoundFacade(aniso, {
      wallBg: '#ebe4d6',
      spandrel: '#ddd3c0',
      windowFill: '#7f93a4',
      frameAccent: '#5e5042',
      floors: 8,
      cols: 6,
      ribbon: false,
      litChance: 0.38,
      warmRatio: 0.90,
      seed: 2002,
    }),
    // 2. 退台花园洋房 (Warm cream stone + muted bronze-terracotta accents)
    res_garden: buildCompoundFacade(aniso, {
      wallBg: '#efe9de',
      spandrel: '#d6c6b2',
      windowFill: '#8ba0ad',
      frameAccent: '#786250',
      floors: 7,
      cols: 6,
      ribbon: false,
      litChance: 0.34,
      warmRatio: 0.94,
      seed: 2003,
    }),
    // 3. 浅蓝灰现代科创办公园区 (Crisp horizontal ribbon glass + pearl aluminum bands)
    tech_ribbon: buildCompoundFacade(aniso, {
      wallBg: '#e4ebf0',
      spandrel: '#eef3f7',
      windowFill: '#648aa6',
      frameAccent: '#486278',
      floors: 7,
      cols: 10,
      ribbon: true,
      litChance: 0.42,
      warmRatio: 0.42,
      seed: 2004,
    }),
    // 4. 银灰退台独栋总部园区 (Brushed cool-silver aluminum + sleek dark ribbon glass)
    tech_stepped: buildCompoundFacade(aniso, {
      wallBg: '#dce2e8',
      spandrel: '#cbd4de',
      windowFill: '#56748e',
      frameAccent: '#364454',
      floors: 7,
      cols: 8,
      ribbon: true,
      litChance: 0.40,
      warmRatio: 0.48,
      seed: 2005,
    }),
    // 5. 浅砂岩院落式科研院所 (Refined pale warm sandstone + vertical colonnade windows)
    research_courtyard: buildCompoundFacade(aniso, {
      wallBg: '#e8e2d8',
      spandrel: '#dad2c4',
      windowFill: '#758a9c',
      frameAccent: '#585c62',
      floors: 7,
      cols: 10,
      ribbon: false,
      litChance: 0.30,
      warmRatio: 0.60,
      seed: 2006,
    }),
    // 6. 川西现代暖陶土文教与医疗综合体 (Warm muted terracotta-cream masonry + rhythmic campus windows)
    civic_terracotta: buildCompoundFacade(aniso, {
      wallBg: '#e6d6c4',
      spandrel: '#d1b59a',
      windowFill: '#7c909e',
      frameAccent: '#6b4f3d',
      floors: 6,
      cols: 8,
      ribbon: false,
      litChance: 0.28,
      warmRatio: 0.85,
      seed: 2007,
    }),
  };
}

// 15B. Multi-Lane Municipal Boulevard Asphalt PBR (fine crushed-stone aggregate, longitudinal tire-wear tracks,
//      granite curbs, solid shoulder lines, dashed lane dividers + Sobel normal map + sheen roughness map!)
function buildRoadAsphaltRibbon(aniso: number, multiLane: boolean, seed: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(seed);

  // Base bituminous slate asphalt (clean neutral graphite so material color tint controls day/night look)
  a.fillStyle = '#5c646e';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#7e7e7e';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#d4d4d4'; // ~0.83 base roughness
  r.fillRect(0, 0, S, S);

  // Subtle organic asphalt paving-pass longitudinal bands & patchy weathering
  for (let i = 0; i < 42; i++) {
    const bx = rnd() * S;
    const bw = 18 + rnd() * 56;
    const tone = rnd() > 0.5 ? 10 : -9;
    a.fillStyle = tone > 0 ? `rgba(180,190,202,${0.04 + rnd() * 0.04})` : `rgba(30,36,44,${0.05 + rnd() * 0.05})`;
    a.fillRect(bx, 0, bw, S);
  }

  // Longitudinal tire-wear wheel tracks (slightly darker, smoother lower roughness ~0.48 so sun & headlights gleam!)
  const wheelUs = multiLane
    ? [0.16, 0.27, 0.44, 0.56, 0.73, 0.84]
    : [0.22, 0.36, 0.64, 0.78];
  for (const wu of wheelUs) {
    const cx = wu * S;
    const halfW = multiLane ? 18 : 24;
    const ag = a.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    ag.addColorStop(0, 'rgba(34,40,48,0)');
    ag.addColorStop(0.5, 'rgba(34,40,48,0.22)');
    ag.addColorStop(1, 'rgba(34,40,48,0)');
    a.fillStyle = ag;
    a.fillRect(cx - halfW, 0, halfW * 2, S);

    const rg = r.createLinearGradient(cx - halfW, 0, cx + halfW, 0);
    rg.addColorStop(0, 'rgba(122,122,122,0)');
    rg.addColorStop(0.5, 'rgba(118,118,118,0.85)'); // lower roughness (~0.48) along polished wheel path
    rg.addColorStop(1, 'rgba(122,122,122,0)');
    r.fillStyle = rg;
    r.fillRect(cx - halfW, 0, halfW * 2, S);
  }

  // Dense multi-scale crushed mineral aggregate speckle (quartz light flecks + basalt dark chips + tactile grit!)
  for (let i = 0; i < 24000; i++) {
    const x = Math.floor(rnd() * S);
    const y = Math.floor(rnd() * S);
    const sz = rnd() > 0.86 ? 2 : 1;
    const v = 64 + Math.floor(rnd() * 68);
    a.fillStyle = `rgba(${v},${v + 4},${v + 9},${0.26 + rnd() * 0.28})`;
    a.fillRect(x, y, sz, sz);

    const hv = 88 + Math.floor(rnd() * 84);
    h.fillStyle = `rgb(${hv},${hv},${hv})`;
    h.fillRect(x, y, sz, sz);
  }

  // Subtle bituminous joint tar-seams along driving direction
  for (const seamU of multiLane ? [0.35, 0.65] : [0.5]) {
    const sx = seamU * S;
    a.fillStyle = 'rgba(28,33,40,0.28)';
    a.fillRect(sx - 1.5, 0, 3, S);
    h.fillStyle = '#484848';
    h.fillRect(sx - 1, 0, 2, S);
  }

  // Crisp granite sidewalk curbs along both outer edges (u in [0..0.045] and [0.955..1.0])
  const curbW = Math.round(S * 0.044);
  for (const cx0 of [0, S - curbW]) {
    a.fillStyle = '#cdd3da';
    a.fillRect(cx0, 0, curbW, S);
    h.fillStyle = '#e0e0e0';
    h.fillRect(cx0, 0, curbW, S);
    r.fillStyle = '#e2e2e2';
    r.fillRect(cx0, 0, curbW, S);
    // Individual granite curb block joints every ~1.5 m
    for (let y = 0; y < S; y += 42) {
      a.fillStyle = 'rgba(72,80,90,0.45)';
      a.fillRect(cx0, y, curbW, 2);
      h.fillStyle = '#505050';
      h.fillRect(cx0, y, curbW, 2);
    }
    // Inner gutter shadow line right beside curb
    const gutterX = cx0 === 0 ? curbW : S - curbW - 5;
    a.fillStyle = 'rgba(26,32,40,0.44)';
    a.fillRect(gutterX, 0, 5, S);
    h.fillStyle = '#383838';
    h.fillRect(gutterX, 0, 4, S);
  }

  // Solid crisp white shoulder edge lines (subtle aggregate wear so they look painted onto real asphalt)
  const edgeW = Math.max(4, Math.round(S * 0.013));
  for (const ex of [Math.round(S * 0.064), Math.round(S * 0.936) - edgeW]) {
    a.fillStyle = 'rgba(236,241,247,0.88)';
    a.fillRect(ex, 0, edgeW, S);
    r.fillStyle = '#b4b4b4';
    r.fillRect(ex, 0, edgeW, S);
  }

  // Dashed white lane dividers (2 crisp lane dashes per 512px tile => ~4.5m dash / 4.5m gap at 18m repeat)
  const dashUs = multiLane ? [0.355, 0.645] : [0.5];
  const dashW = Math.max(4, Math.round(S * (multiLane ? 0.012 : 0.015)));
  for (const du of dashUs) {
    const dx = Math.round(du * S - dashW * 0.5);
    for (const y0 of [24, 280]) {
      a.fillStyle = 'rgba(240,244,249,0.90)';
      a.fillRect(dx, y0, dashW, 132);
      r.fillStyle = '#b0b0b0';
      r.fillRect(dx, y0, dashW, 132);
    }
  }

  const nc = heightToNormalCanvas(hc, 2.3);
  return makeSet(ac, hc, rc, null, aniso, 1, 1, nc);
}

// 15C. Seamless Fine-Aggregate Urban Asphalt PBR (for 4,046 internal compound drives — all-direction tileable!)
function buildCompoundAsphalt(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(1523);

  a.fillStyle = '#626a74';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#cfcfcf';
  r.fillRect(0, 0, S, S);

  // Organic subtle bituminous cloud patches (wrapped toroidally for zero tile seams)
  for (let i = 0; i < 64; i++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const rad = 28 + rnd() * 68;
    const dark = rnd() > 0.45;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        const px = cx + ox, py = cy + oy;
        if (px < -rad || px > S + rad || py < -rad || py > S + rad) continue;
        const g = a.createRadialGradient(px, py, 2, px, py, rad);
        g.addColorStop(0, dark ? 'rgba(34,40,48,0.16)' : 'rgba(168,176,186,0.12)');
        g.addColorStop(1, 'rgba(98,106,116,0)');
        a.fillStyle = g;
        a.beginPath();
        a.arc(px, py, rad, 0, Math.PI * 2);
        a.fill();

        const rg = r.createRadialGradient(px, py, 2, px, py, rad);
        rg.addColorStop(0, dark ? 'rgba(130,130,130,0.45)' : 'rgba(225,225,225,0.35)');
        rg.addColorStop(1, 'rgba(200,200,200,0)');
        r.fillStyle = rg;
        r.beginPath();
        r.arc(px, py, rad, 0, Math.PI * 2);
        r.fill();
      }
    }
  }

  // Dense crushed mineral stone aggregate speckle
  for (let i = 0; i < 26000; i++) {
    const x = Math.floor(rnd() * S);
    const y = Math.floor(rnd() * S);
    const sz = rnd() > 0.85 ? 2 : 1;
    const v = 68 + Math.floor(rnd() * 72);
    a.fillStyle = `rgba(${v},${v + 4},${v + 8},${0.28 + rnd() * 0.28})`;
    a.fillRect(x, y, sz, sz);

    const hv = 84 + Math.floor(rnd() * 92);
    h.fillStyle = `rgb(${hv},${hv},${hv})`;
    h.fillRect(x, y, sz, sz);
  }

  const nc = heightToNormalCanvas(hc, 2.2);
  return makeSet(ac, hc, rc, null, aniso, 0.16, 0.16, nc);
}

// 15D. Running-Bond Architectural Granite Plaza & Walkway Paver Blocks PBR (for plazas, walkways & park trails!)
function buildPlazaPaver(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(1607);

  // Recessed warm-grey mortar joint backdrop
  a.fillStyle = '#9b978e';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#383838';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#e8e8e8';
  r.fillRect(0, 0, S, S);

  const rows = 12;
  const cols = 6;
  const bh = S / rows;
  const bw = S / cols;
  const gap = 3;

  for (let row = 0; row < rows; row++) {
    const offset = row % 2 === 1 ? bw * 0.5 : 0;
    for (let col = -1; col <= cols; col++) {
      const x = col * bw + offset;
      const y = row * bh;
      // Subtle natural warm/cool granite tonal shift per block
      const base = 204 + Math.floor((rnd() - 0.5) * 26);
      const warm = Math.floor((rnd() - 0.45) * 10);
      a.fillStyle = `rgb(${base + warm},${base + Math.round(warm * 0.6)},${base - Math.round(warm * 0.4)})`;
      a.fillRect(x + gap * 0.5, y + gap * 0.5, bw - gap, bh - gap);

      const hv = 195 + Math.floor((rnd() - 0.5) * 24);
      h.fillStyle = `rgb(${hv},${hv},${hv})`;
      h.fillRect(x + gap * 0.5 + 1, y + gap * 0.5 + 1, bw - gap - 2, bh - gap - 2);

      const rv = 174 + Math.floor(rnd() * 44);
      r.fillStyle = `rgb(${rv},${rv},${rv})`;
      r.fillRect(x + gap * 0.5, y + gap * 0.5, bw - gap, bh - gap);
    }
  }

  // Fine natural granite mineral crystal grain across blocks
  for (let i = 0; i < 16000; i++) {
    const x = Math.floor(rnd() * S);
    const y = Math.floor(rnd() * S);
    const dark = rnd() > 0.45;
    a.fillStyle = dark ? 'rgba(90,88,84,0.16)' : 'rgba(252,250,245,0.20)';
    a.fillRect(x, y, 2, 1);
  }

  const nc = heightToNormalCanvas(hc, 2.5);
  return makeSet(ac, hc, rc, null, aniso, 0.24, 0.24, nc);
}

export function createArchitecturalTextureLibrary(
  renderer: THREE.WebGLRenderer,
): ArchitecturalTextureLibrary {
  const aniso = renderer.capabilities.getMaxAnisotropy();

  const lib: ArchitecturalTextureLibrary = {
    titaniumZinc: buildTitaniumZinc(aniso),
    pearlAluminum: buildPearlAluminum(aniso),
    darkMetal: buildAnodizedMetal(aniso, [44, 47, 52], 301),
    silverMetal: buildAnodizedMetal(aniso, [196, 204, 214], 302),
    iridescentBlue: buildIridescentMatrix(
      aniso,
      ['#1a5ec4', '#2272d4', '#1680b8', '#2a4fb8'],
      401,
    ),
    iridescentViolet: buildIridescentMatrix(
      aniso,
      ['#483cc6', '#6044cc', '#2c64c8', '#3c40b2'],
      402,
    ),
    woodCedar: buildWoodPlanks(aniso, [176, 128, 82], 12, 501, 0.35),
    woodTeak: buildWoodPlanks(aniso, [142, 98, 62], 16, 502, 0.32),
    stoneLight: buildTravertineStone(aniso),
    concreteDark: buildDarkConcrete(aniso),
    turfGarden: buildBotanicalTurf(aniso),
    parkMeadow: buildParkMeadow(aniso),
    glassCurtain: buildGlassCurtain(aniso),
    glowOffice: buildGlowOffice(aniso),
    glowBookshelf: buildGlowBookshelf(aniso),
    glowServerCyan: buildGlowServerCyan(aniso),
    beachSand: buildBeachSand(aniso),
    greenwayTrack: buildGreenwayTrack(aniso),
    roadAvenue: buildRoadAsphaltRibbon(aniso, true, 1501),
    roadStreet: buildRoadAsphaltRibbon(aniso, false, 1502),
    roadCompoundAsphalt: buildCompoundAsphalt(aniso),
    plazaPaver: buildPlazaPaver(aniso),
    contextFacade: buildContextFacade(aniso),
    compoundFacades: buildAllCompoundFacades(aniso),
    dispose() {
      this.titaniumZinc.dispose();
      this.pearlAluminum.dispose();
      this.darkMetal.dispose();
      this.silverMetal.dispose();
      this.iridescentBlue.dispose();
      this.iridescentViolet.dispose();
      this.woodCedar.dispose();
      this.woodTeak.dispose();
      this.stoneLight.dispose();
      this.concreteDark.dispose();
      this.turfGarden.dispose();
      this.parkMeadow.dispose();
      this.glassCurtain.dispose();
      this.glowOffice.dispose();
      this.glowBookshelf.dispose();
      this.glowServerCyan.dispose();
      this.beachSand.dispose();
      this.greenwayTrack.dispose();
      this.roadAvenue.dispose();
      this.roadStreet.dispose();
      this.roadCompoundAsphalt.dispose();
      this.plazaPaver.dispose();
      this.contextFacade.dispose();
      for (const s of Object.values(this.compoundFacades)) s.dispose();
    },
  };

  return lib;
}
