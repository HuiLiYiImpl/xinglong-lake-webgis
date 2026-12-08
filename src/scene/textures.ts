import * as THREE from 'three';
import type { CompoundStyleId } from '../geo/types';

export interface PbrTextureSet {
  map: THREE.Texture;
  normalMap?: THREE.Texture;
  bumpMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  metalnessMap?: THREE.Texture;
  emissiveMap?: THREE.Texture;
  dispose: () => void;
}

export interface ArchitecturalTextureLibrary {
  titaniumZinc: PbrTextureSet;
  titaniumZincScale: PbrTextureSet;
  bookstoreSignPlaque: PbrTextureSet;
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
  glowExhibit: PbrTextureSet;
  glowSandtable: PbrTextureSet;
  waterMirror: PbrTextureSet;
  beachSand: PbrTextureSet;
  greenwayTrack: PbrTextureSet;
  roadAvenue: PbrTextureSet;
  roadStreet: PbrTextureSet;
  roadCompoundAsphalt: PbrTextureSet;
  plazaPaver: PbrTextureSet;
  roofGravel: PbrTextureSet;
  roofWarm: PbrTextureSet;
  roofMetal: PbrTextureSet;
  roofTerra: PbrTextureSet;
  roofEquip: PbrTextureSet;
  podiumBase: PbrTextureSet;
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
  metal: HTMLCanvasElement | null = null,
): PbrTextureSet {
  const map = toTex(albedo, true, anisotropy, rx, ry);
  const normalMap = normal ? toTex(normal, false, anisotropy, rx, ry) : undefined;
  const bumpMap = bump ? toTex(bump, false, anisotropy, rx, ry) : undefined;
  const roughnessMap = rough ? toTex(rough, false, anisotropy, rx, ry) : undefined;
  const metalnessMap = metal ? toTex(metal, false, anisotropy, rx, ry) : undefined;
  const emissiveMap = emissive ? toTex(emissive, true, anisotropy, rx, ry) : undefined;
  return {
    map,
    normalMap,
    bumpMap,
    roughnessMap,
    metalnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      normalMap?.dispose();
      bumpMap?.dispose();
      roughnessMap?.dispose();
      metalnessMap?.dispose();
      emissiveMap?.dispose();
    },
  };
}

/**
 * Computes a seamless toroidal tangent-space normal map via 3x3 Sobel gradients
 * from a grayscale heightfield canvas (flat Uint8ClampedArray indexing for fast 1024px generation).
 */
function heightToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.6): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;
  const [nc, nCtx] = makeCanvas(w, h);
  const dstImg = nCtx.createImageData(w, h);
  const dst = dstImg.data;
  const scale = strength / 255;

  for (let y = 0; y < h; y++) {
    const yUp = (y === 0 ? h - 1 : y - 1) * w;
    const yMid = y * w;
    const yDn = (y === h - 1 ? 0 : y + 1) * w;

    for (let x = 0; x < w; x++) {
      const xL = x === 0 ? w - 1 : x - 1;
      const xR = x === w - 1 ? 0 : x + 1;

      const tl = src[(yUp + xL) << 2];
      const t = src[(yUp + x) << 2];
      const tr = src[(yUp + xR) << 2];
      const l = src[(yMid + xL) << 2];
      const r = src[(yMid + xR) << 2];
      const bl = src[(yDn + xL) << 2];
      const b = src[(yDn + x) << 2];
      const br = src[(yDn + xR) << 2];

      const dx = (tr + (r << 1) + br - (tl + (l << 1) + bl)) * scale;
      const dy = (bl + (b << 1) + br - (tl + (t << 1) + tr)) * scale;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + 1.0);

      const idx = (yMid + x) << 2;
      dst[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((invLen * 0.5 + 0.5) * 255);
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

/**
 * Continuous seam-free planar-slope UV mapping for steep doubly-curved roofs (e.g. MUDA bookstore),
 * preventing 45-degree box-projection flips while aligning diamond shingles cleanly along eaves & spine.
 */
export function applyRoofSlopeUVs(geometry: THREE.BufferGeometry, uvScale = 1.0): void {
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    uvs[i * 2] = x * uvScale;
    uvs[i * 2 + 1] = z * 1.18 * uvScale;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

/**
 * Exact 0..1 planar UV mapping for architectural signage plaques (auto-flips U on -Z faces
 * so lakeside plaques facing NW read cleanly left-to-right without horizontal mirroring).
 */
export function applySignPlaqueUVs(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  let norm = geometry.getAttribute('normal');
  if (!norm) {
    geometry.computeVertexNormals();
    norm = geometry.getAttribute('normal');
  }
  geometry.computeBoundingBox();
  const bb = geometry.boundingBox!;
  const spanX = Math.max(1e-4, bb.max.x - bb.min.x);
  const spanY = Math.max(1e-4, bb.max.y - bb.min.y);

  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nz = norm.getZ(i);
    const uRaw = (x - bb.min.x) / spanX;
    const vRaw = (y - bb.min.y) / spanY;
    // On -Z face (viewed from NW lake looking +Z), +X is screen-left so flip U
    uvs[i * 2] = nz < 0 ? 1 - uRaw : uRaw;
    uvs[i * 2 + 1] = vRaw;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

// 1A. MUDA Signature Diamond Fish-Scale Titanium-Zinc Shingles PBR (albedo + Sobel normal + shimmer roughness)
function buildTitaniumZincScale(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(109);

  // Neutral dark seam base
  a.fillStyle = '#4e555e';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#303030';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#b4b4b4';
  r.fillRect(0, 0, S, S);

  const cols = 8;
  const rows = 8;
  const tw = S / cols; // 64px wide diamond
  const th = S / rows; // 64px tall pitch

  // Deterministic per-cell tone/roughness table tiled toroidally so seams wrap seamlessly!
  const toneGrid: number[][] = [];
  const warmGrid: number[][] = [];
  const roughGrid: number[][] = [];
  for (let row = 0; row < rows; row++) {
    toneGrid[row] = [];
    warmGrid[row] = [];
    roughGrid[row] = [];
    for (let col = 0; col < cols; col++) {
      toneGrid[row][col] = 148 + Math.round((rnd() - 0.5) * 34);
      warmGrid[row][col] = Math.round((rnd() - 0.5) * 14);
      roughGrid[row][col] = 56 + Math.round(rnd() * 64); // 0.22..0.47 metallic shimmer variation
    }
  }

  // Paint overlapping diamond fish-scales (staggered half-tile per row, wrapped +-1 cell for seamless edges)
  for (let row = -1; row <= rows + 1; row++) {
    const rIdx = ((row % rows) + rows) % rows;
    const xOff = (rIdx % 2) * (tw * 0.5);
    const cy = row * th;

    for (let col = -1; col <= cols + 1; col++) {
      const cIdx = ((col % cols) + cols) % cols;
      const cx = col * tw + xOff;
      const base = toneGrid[rIdx][cIdx];
      const warm = warmGrid[rIdx][cIdx];
      const rg = roughGrid[rIdx][cIdx];

      const traceDiamond = (ctx: CanvasRenderingContext2D, pad: number) => {
        ctx.beginPath();
        ctx.moveTo(cx, cy - th * 0.94 + pad); // top vertex
        ctx.lineTo(cx + tw * 0.50 - pad, cy); // right vertex
        ctx.lineTo(cx, cy + th * 0.94 - pad); // bottom overlapping tip
        ctx.lineTo(cx - tw * 0.50 + pad, cy); // left vertex
        ctx.closePath();
      };

      // Subtle directional metallic sheen gradient across each titanium-zinc diamond
      const ag = a.createLinearGradient(cx - tw * 0.4, cy - th * 0.5, cx + tw * 0.4, cy + th * 0.7);
      const hi = Math.min(242, base + 22);
      const lo = Math.max(82, base - 24);
      ag.addColorStop(0, `rgb(${hi + warm},${hi + 4 + Math.round(warm * 0.5)},${hi + 11})`);
      ag.addColorStop(0.55, `rgb(${base + warm},${base + 5 + Math.round(warm * 0.4)},${base + 12})`);
      ag.addColorStop(1, `rgb(${lo + Math.round(warm * 0.5)},${lo + 4},${lo + 10})`);
      traceDiamond(a, 1.4);
      a.fillStyle = ag;
      a.fill();

      // Crisp double-lock zinc fold rim shadow + upper specular highlight
      traceDiamond(a, 1.4);
      a.strokeStyle = 'rgba(26,32,40,0.68)';
      a.lineWidth = 2.0;
      a.stroke();

      a.beginPath();
      a.moveTo(cx - tw * 0.44, cy);
      a.lineTo(cx, cy - th * 0.84);
      a.lineTo(cx + tw * 0.44, cy);
      a.strokeStyle = 'rgba(232,240,248,0.44)';
      a.lineWidth = 1.4;
      a.stroke();

      // Heightfield: pitched shingle ramp (lower tip raised above underlying row for authentic fish-scale overlap!)
      const hg = h.createLinearGradient(cx, cy - th * 0.85, cx, cy + th * 0.85);
      hg.addColorStop(0, '#727272');
      hg.addColorStop(0.75, '#d6d6d6');
      hg.addColorStop(1, '#f4f4f4');
      traceDiamond(h, 1.6);
      h.fillStyle = hg;
      h.fill();
      h.strokeStyle = '#242424';
      h.lineWidth = 2.2;
      h.stroke();

      // Per-shingle metallic roughness variation (catches sun glints like water ripples!)
      traceDiamond(r, 1.4);
      r.fillStyle = `rgb(${rg},${rg},${rg})`;
      r.fill();
      r.strokeStyle = '#d8d8d8';
      r.lineWidth = 1.8;
      r.stroke();
    }
  }

  // Fine brushed titanium-zinc micro-grain
  for (let i = 0; i < 2400; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const len = 10 + rnd() * 26;
    a.fillStyle = rnd() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(24,30,38,0.04)';
    a.fillRect(x, y, 1.1, len);
  }

  const nc = heightToNormalCanvas(hc, 3.1);
  return makeSet(ac, hc, rc, null, aniso, 0.24, 0.24, nc);
}

// 1B. Architectural Backlit Signage Plaque ("中信书店 · CITIC BOOKS" — brushed bronze + champagne-gold halo glow)
function buildBookstoreSignPlaque(aniso: number): PbrTextureSet {
  const W = 1024;
  const H = 256;
  const [ac, a] = makeCanvas(W, H);
  const [rc, r] = makeCanvas(W, H);
  const [ec, e] = makeCanvas(W, H);
  const rnd = makeHash(117);

  // Deep architectural brushed bronze plate backing
  const bg = a.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#222428');
  bg.addColorStop(0.5, '#2b2d32');
  bg.addColorStop(1, '#1d1f23');
  a.fillStyle = bg;
  a.fillRect(0, 0, W, H);

  // Subtle horizontal brushed bronze streaks
  for (let i = 0; i < 650; i++) {
    const y = rnd() * H;
    a.fillStyle = rnd() > 0.5 ? 'rgba(255,250,240,0.035)' : 'rgba(10,12,15,0.05)';
    a.fillRect(0, y, W, 1);
  }

  // Roughness: satin brushed bronze backing, smooth polished brass lettering
  r.fillStyle = '#8c8c8c';
  r.fillRect(0, 0, W, H);

  // Emissive: pitch black plate so ONLY the warm backlit letters & hairline accent glow!
  e.fillStyle = '#000000';
  e.fillRect(0, 0, W, H);

  // Delicate architectural hairline champagne-gold inset frame
  const drawFrame = (ctx: CanvasRenderingContext2D, stroke: string, width: number) => {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.strokeRect(18, 18, W - 36, H - 36);
  };
  drawFrame(a, '#c7a46c', 3);
  drawFrame(r, '#424242', 3);
  drawFrame(e, 'rgba(255, 206, 128, 0.42)', 3);

  // Refined vertical champagne divider bar between Chinese & English lockups
  a.fillStyle = '#c8a66e';
  a.fillRect(468, 56, 3, 144);
  e.fillStyle = 'rgba(255, 212, 138, 0.65)';
  e.fillRect(468, 56, 3, 144);

  const drawTypography = (
    ctx: CanvasRenderingContext2D,
    color: string,
    subColor: string,
    shadowBlur = 0,
    shadowColor = 'transparent',
  ) => {
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.shadowBlur = shadowBlur;
    ctx.shadowColor = shadowColor;

    // Left: 中信书店 (editorial serif weight)
    ctx.fillStyle = color;
    ctx.font = '600 84px "Songti SC", "SimSun", "STSong", "Noto Serif SC", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('中 信 书 店', 242, 130);

    // Right top: CITIC BOOKS (architectural wide-tracked sans)
    ctx.font = '600 50px "Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('C I T I C   B O O K S', 742, 108);

    // Right sub: XINGLONG LAKE · CHENGDU
    ctx.fillStyle = subColor;
    ctx.font = '500 22px "Inter", "Segoe UI", Arial, sans-serif';
    ctx.fillText('X I N G L O N G   L A K E', 742, 166);
    ctx.restore();
  };

  drawTypography(a, '#f2dfb8', '#cdb486');
  drawTypography(r, '#363636', '#4a4a4a');
  drawTypography(e, '#ffe6b0', '#e6b868', 16, 'rgba(255, 196, 104, 0.85)');

  const map = toTex(ac, true, aniso, 1, 1);
  const roughnessMap = toTex(rc, false, aniso, 1, 1);
  const emissiveMap = toTex(ec, true, aniso, 1, 1);
  for (const t of [map, roughnessMap, emissiveMap]) {
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
  }
  return {
    map,
    roughnessMap,
    emissiveMap,
    dispose() {
      map.dispose();
      roughnessMap.dispose();
      emissiveMap.dispose();
    },
  };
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

// 12B. Tianfu Planning Hall Panoramic Digital Masterplan Screen (for glow_exhibit)
function buildGlowExhibit(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(1123);

  const bgGrad = a.createLinearGradient(0, 0, 0, S);
  bgGrad.addColorStop(0, '#0a1f30');
  bgGrad.addColorStop(0.55, '#12384e');
  bgGrad.addColorStop(1, '#0c2436');
  a.fillStyle = bgGrad;
  a.fillRect(0, 0, S, S);
  e.fillStyle = bgGrad;
  e.fillRect(0, 0, S, S);

  // Subtle architectural planning grid
  a.strokeStyle = 'rgba(110, 224, 255, 0.14)';
  e.strokeStyle = 'rgba(110, 224, 255, 0.22)';
  a.lineWidth = 1;
  e.lineWidth = 1;
  for (let g = 32; g < S; g += 32) {
    a.beginPath();
    a.moveTo(0, g);
    a.lineTo(S, g);
    a.stroke();
    e.beginPath();
    e.moveTo(0, g);
    e.lineTo(S, g);
    e.stroke();

    a.beginPath();
    a.moveTo(g, 0);
    a.lineTo(g, S);
    a.stroke();
    e.beginPath();
    e.moveTo(g, 0);
    e.lineTo(g, S);
    e.stroke();
  }

  // Park-city skyline silhouettes in warm gold & cool cyan
  const horizonY = Math.round(S * 0.62);
  let sx = 12;
  while (sx < S - 20) {
    const bw = 10 + Math.round(rnd() * 18);
    const bh = 28 + Math.round(rnd() * 118);
    const isWarm = rnd() > 0.56;
    const fill = isWarm ? 'rgba(255, 212, 130, 0.72)' : 'rgba(112, 230, 255, 0.68)';
    const glow = isWarm ? 'rgba(255, 198, 96, 0.85)' : 'rgba(92, 218, 255, 0.82)';
    a.fillStyle = fill;
    a.fillRect(sx, horizonY - bh, bw, bh);
    e.fillStyle = glow;
    e.fillRect(sx, horizonY - bh, bw, bh);
    sx += bw + 4 + Math.round(rnd() * 8);
  }

  // Flowing waterfront contour ribbons
  for (let r = 0; r < 5; r++) {
    const baseY = horizonY + 18 + r * 26;
    const warmLine = r === 1 || r === 3;
    e.strokeStyle = warmLine ? 'rgba(255, 214, 128, 0.78)' : 'rgba(96, 232, 255, 0.75)';
    e.lineWidth = r === 1 ? 2.6 : 1.6;
    a.strokeStyle = e.strokeStyle;
    a.lineWidth = e.lineWidth;
    for (const ctx of [a, e]) {
      ctx.beginPath();
      for (let x = 0; x <= S; x += 16) {
        const y = baseY + Math.sin((x / S) * Math.PI * 2 + r * 0.7) * 14;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  // Minimalist side data bars & warm amber halo accents
  for (let k = 0; k < 6; k++) {
    const barY = 72 + k * 28;
    const barW = 42 + Math.round(rnd() * 68);
    const col = k % 2 === 0 ? '#74e8ff' : '#ffd27a';
    a.fillStyle = col;
    a.fillRect(24, barY, barW, 8);
    e.fillStyle = col;
    e.fillRect(24, barY, barW, 8);

    const rBarW = 36 + Math.round(rnd() * 64);
    a.fillRect(S - 24 - rBarW, barY, rBarW, 8);
    e.fillRect(S - 24 - rBarW, barY, rBarW, 8);
  }

  return makeSet(ac, null, null, ec, aniso, 0.055, 0.14);
}

// 12C. Tianfu Planning Hall Illuminated Masterplan Sandtable Map (for glow_sandtable)
function buildGlowSandtable(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(1139);

  a.fillStyle = '#13212c';
  a.fillRect(0, 0, S, S);
  e.fillStyle = '#0d1b26';
  e.fillRect(0, 0, S, S);

  // Fine urban parcel grid
  a.strokeStyle = 'rgba(92, 206, 232, 0.22)';
  e.strokeStyle = 'rgba(72, 198, 236, 0.30)';
  a.lineWidth = 1;
  e.lineWidth = 1;
  for (let g = 24; g < S; g += 24) {
    for (const ctx of [a, e]) {
      ctx.beginPath();
      ctx.moveTo(0, g);
      ctx.lineTo(S, g);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(g, 0);
      ctx.lineTo(g, S);
      ctx.stroke();
    }
  }

  // Organic glowing Xinglong Lake body + shoreline contour rings
  const drawLake = (ctx: CanvasRenderingContext2D, scale: number) => {
    ctx.beginPath();
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const th = (i / steps) * Math.PI * 2;
      const radX = (128 + 26 * Math.cos(3 * th + 0.4) + 14 * Math.sin(5 * th)) * scale;
      const radY = (94 + 22 * Math.sin(2 * th - 0.3) + 12 * Math.cos(4 * th)) * scale;
      const px = S * 0.5 + radX * Math.cos(th);
      const py = S * 0.5 + radY * Math.sin(th);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  };

  for (const ctx of [a, e]) {
    drawLake(ctx, 1.0);
    const lakeGrad = ctx.createRadialGradient(S * 0.5, S * 0.5, 16, S * 0.5, S * 0.5, 150);
    lakeGrad.addColorStop(0, '#5ef0e8');
    lakeGrad.addColorStop(0.65, '#1ca6be');
    lakeGrad.addColorStop(1, '#105c7a');
    ctx.fillStyle = lakeGrad;
    ctx.fill();

    // Soft glowing greenway & contour rings around lake
    ctx.strokeStyle = 'rgba(116, 244, 224, 0.72)';
    ctx.lineWidth = 3;
    drawLake(ctx, 1.12);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 206, 108, 0.85)';
    ctx.lineWidth = 2.5;
    drawLake(ctx, 1.24);
    ctx.stroke();
  }

  // Radial warm-gold arterial road veins & glowing parcel nodes
  for (let k = 0; k < 10; k++) {
    const ang = (k / 10) * Math.PI * 2 + 0.2;
    const x1 = S * 0.5 + Math.cos(ang) * 148;
    const y1 = S * 0.5 + Math.sin(ang) * 116;
    const x2 = S * 0.5 + Math.cos(ang) * 260;
    const y2 = S * 0.5 + Math.sin(ang) * 260;
    for (const ctx of [a, e]) {
      ctx.strokeStyle = k % 2 === 0 ? 'rgba(255, 202, 102, 0.78)' : 'rgba(104, 224, 255, 0.62)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  for (let i = 0; i < 42; i++) {
    const px = 28 + rnd() * (S - 56);
    const py = 28 + rnd() * (S - 56);
    const col = rnd() > 0.45 ? '#7aeaff' : '#ffd578';
    a.fillStyle = col;
    a.fillRect(px, py, 4, 4);
    e.fillStyle = col;
    e.fillRect(px, py, 4, 4);
  }

  return makeSet(ac, null, null, ec, aniso, 0.068, 0.095);
}

// 12D. Deep Obsidian Reflecting Pool Water (for water_mirror)
function buildWaterMirror(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);

  const aImg = a.createImageData(S, S);
  const hImg = h.createImageData(S, S);
  const rImg = r.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    const v = y / S;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const n = periodicFbm(u, v, 4, 2, 1409);
      const ripple =
        Math.sin((u * 3 + v * 1) * Math.PI * 2) * 0.5 +
        Math.sin((v * 4 - u * 2) * Math.PI * 2) * 0.5;
      const idx = (y * S + x) << 2;

      aImg.data[idx] = Math.round(13 + n * 6);
      aImg.data[idx + 1] = Math.round(34 + n * 10);
      aImg.data[idx + 2] = Math.round(45 + n * 12);
      aImg.data[idx + 3] = 255;

      const hv = Math.round(128 + ripple * 12 + (n - 0.5) * 14);
      hImg.data[idx] = hv;
      hImg.data[idx + 1] = hv;
      hImg.data[idx + 2] = hv;
      hImg.data[idx + 3] = 255;

      const rv = Math.round(16 + n * 14);
      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  a.putImageData(aImg, 0, 0);
  h.putImageData(hImg, 0, 0);
  r.putImageData(rImg, 0, 0);

  const nc = heightToNormalCanvas(hc, 0.55);
  return makeSet(ac, null, rc, null, aniso, 0.22, 0.22, nc);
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

// 15. Parametric 1024x1024 Full-PBR Architectural Compound Facade Builder (7 realistic Chengdu Tianfu styles!)
interface CompoundFacadeSpec {
  wallBg: string;
  spandrel: string;
  windowTop: string;
  windowBot: string;
  frameAccent: string;
  floors: number;
  cols: number;
  ribbon: boolean;
  metalSpandrel: boolean;
  litChance: number;
  warmRatio: number; // 1 = warm home amber, 0.35 = mixed modern office
  seed: number;
}

function buildCompoundFacade(aniso: number, cfg: CompoundFacadeSpec): PbrTextureSet {
  const S = 1024;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const [mc, m] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(cfg.seed);

  // Base matte wall albedo, elevated height, high roughness (~0.88), low dielectric metalness (~0.04)
  a.fillStyle = cfg.wallBg;
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#d4d4d4';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#e2e2e2';
  r.fillRect(0, 0, S, S);
  m.fillStyle = cfg.metalSpandrel ? '#2a2a2a' : '#0c0c0c';
  m.fillRect(0, 0, S, S);
  e.fillStyle = '#000000';
  e.fillRect(0, 0, S, S);

  // Subtle vertical cladding panel seams & fine architectural stone/stucco micro-grain across walls
  const panelStep = S / (cfg.cols * 2);
  for (let px = 0; px < S; px += panelStep) {
    a.fillStyle = 'rgba(42,48,58,0.065)';
    a.fillRect(Math.round(px), 0, 1.5, S);
    h.fillStyle = '#b4b4b4';
    h.fillRect(Math.round(px), 0, 1.5, S);
  }
  for (let i = 0; i < 4200; i++) {
    const gx = Math.floor(rnd() * S);
    const gy = Math.floor(rnd() * S);
    const bright = rnd() > 0.5;
    a.fillStyle = bright ? 'rgba(255,255,255,0.04)' : 'rgba(34,38,44,0.045)';
    a.fillRect(gx, gy, 2, 2);
    h.fillStyle = bright ? 'rgba(235,235,235,0.18)' : 'rgba(155,155,155,0.18)';
    h.fillRect(gx, gy, 2, 2);
  }

  const fh = S / cfg.floors;
  const cw = S / cfg.cols;

  const drawGlassPane = (
    wx: number,
    wy: number,
    ww: number,
    wh: number,
    hasBalconyRail: boolean,
  ) => {
    // Multi-stop architectural sky-reflection glass gradient (upper sky catch -> deeper interior tint)
    const g = a.createLinearGradient(wx, wy, wx, wy + wh);
    g.addColorStop(0, cfg.windowTop);
    g.addColorStop(0.45, cfg.windowBot);
    g.addColorStop(1, '#2d3d4e');
    a.fillStyle = g;
    a.fillRect(wx, wy, ww, wh);

    // Subtle per-pane glass reflection tint variation (like real Low-E glazing units)
    const paneTint = (rnd() - 0.5) * 18;
    a.fillStyle =
      paneTint > 0
        ? `rgba(215,236,252,${(paneTint / 160).toFixed(3)})`
        : `rgba(18,28,40,${(-paneTint / 150).toFixed(3)})`;
    a.fillRect(wx, wy, ww, wh);

    // Recessed window height + glossy glass roughness (~0.11..0.18) + reflective metalness (~0.34..0.50)
    h.fillStyle = '#484848';
    h.fillRect(wx, wy, ww, wh);
    const rv = 28 + Math.round(rnd() * 18);
    r.fillStyle = `rgb(${rv},${rv},${rv})`;
    r.fillRect(wx, wy, ww, wh);
    const mv = 88 + Math.round(rnd() * 38);
    m.fillStyle = `rgb(${mv},${mv},${mv})`;
    m.fillRect(wx, wy, ww, wh);

    // Interior ceiling soffit & subtle depth band
    a.fillStyle = 'rgba(210,224,236,0.16)';
    a.fillRect(wx + 2, wy + 3, ww - 4, Math.max(3, wh * 0.14));

    // Randomized venetian blinds / soft curtains in top 15%..45% of room window
    const blindRoll = rnd();
    if (blindRoll < 0.58) {
      const bh = wh * (0.16 + rnd() * 0.28);
      a.fillStyle = blindRoll < 0.30 ? 'rgba(228,224,214,0.30)' : 'rgba(184,196,208,0.24)';
      a.fillRect(wx + 2, wy + 2, ww - 4, bh);
      a.fillStyle = 'rgba(30,38,48,0.16)';
      for (let by = wy + 6; by < wy + bh; by += 5) {
        a.fillRect(wx + 2, by, ww - 4, 1);
      }
    } else if (blindRoll < 0.76) {
      // Side curtain drape silhouettes
      const drapeW = ww * (0.14 + rnd() * 0.10);
      a.fillStyle = 'rgba(218,212,202,0.22)';
      a.fillRect(wx + 2, wy + 2, drapeW, wh - 4);
      a.fillRect(wx + ww - drapeW - 2, wy + 2, drapeW, wh - 4);
    }

    // Occasional subtle interior room partition or furniture silhouette at lower half
    if (rnd() < 0.55) {
      const px0 = wx + ww * (0.12 + rnd() * 0.42);
      const pw0 = ww * (0.22 + rnd() * 0.26);
      a.fillStyle = 'rgba(16,24,34,0.24)';
      a.fillRect(px0, wy + wh * 0.54, pw0, wh * 0.44);
    }

    // Crisp recessed lintel shadow (top) & side jamb reveal shadow (left) for real 3D wall thickness
    const topSh = a.createLinearGradient(wx, wy, wx, wy + Math.max(8, wh * 0.18));
    topSh.addColorStop(0, 'rgba(12,18,26,0.52)');
    topSh.addColorStop(1, 'rgba(12,18,26,0)');
    a.fillStyle = topSh;
    a.fillRect(wx, wy, ww, Math.max(8, wh * 0.18));

    a.fillStyle = 'rgba(14,20,28,0.26)';
    a.fillRect(wx, wy, Math.max(3, ww * 0.045), wh);

    // Optional residential glass balcony guardrail strip at lower 26% of window bay
    if (hasBalconyRail) {
      const railY = wy + wh * 0.72;
      a.fillStyle = 'rgba(222,232,240,0.28)';
      a.fillRect(wx, railY, ww, wh * 0.28);
      a.fillStyle = 'rgba(240,245,250,0.62)';
      a.fillRect(wx, railY, ww, 2.5);
      h.fillStyle = '#c8c8c8';
      h.fillRect(wx, railY, ww, 3);
    }

    // Crisp aluminum/bronze center mullion & transom bar
    if (ww > 42) {
      const mx = Math.round(wx + ww * 0.5 - 1.5);
      a.fillStyle = cfg.frameAccent;
      a.fillRect(mx, wy, 3, wh);
      a.fillStyle = 'rgba(255,255,255,0.20)';
      a.fillRect(mx + 3, wy, 1, wh);
      h.fillStyle = '#a8a8a8';
      h.fillRect(mx, wy, 3, wh);
      r.fillStyle = '#707070';
      r.fillRect(mx, wy, 3, wh);
      m.fillStyle = '#686868';
      m.fillRect(mx, wy, 3, wh);
    }

    // Multi-temperature realistic night/dusk emissive interior (pure white material.emissive preserves hue!)
    if (rnd() < cfg.litChance) {
      const isWarm = rnd() < cfg.warmRatio;
      const bright = 0.52 + rnd() * 0.48;
      const topCol = isWarm
        ? rnd() > 0.45
          ? `rgba(255,222,158,${bright.toFixed(2)})`
          : `rgba(255,240,208,${bright.toFixed(2)})`
        : `rgba(220,238,255,${(bright * 0.94).toFixed(2)})`;
      const botCol = isWarm
        ? `rgba(242,172,94,${(bright * 0.72).toFixed(2)})`
        : `rgba(164,204,242,${(bright * 0.72).toFixed(2)})`;
      const eg = e.createLinearGradient(wx, wy + 3, wx, wy + wh - 3);
      eg.addColorStop(0, topCol);
      eg.addColorStop(0.28, topCol);
      eg.addColorStop(1, botCol);
      e.fillStyle = eg;
      e.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);

      // Venetian blind dimming on upper part of lit room
      if (blindRoll < 0.45) {
        e.fillStyle = 'rgba(18,14,10,0.44)';
        e.fillRect(wx + 3, wy + 3, ww - 6, wh * 0.28);
      }
      // Re-mask center mullion dark in emissive
      if (ww > 42) {
        e.fillStyle = '#000000';
        e.fillRect(Math.round(wx + ww * 0.5 - 1.5), wy, 3, wh);
      }
    }
  };

  for (let fl = 0; fl < cfg.floors; fl++) {
    const y = fl * fh;
    const spandrelH = fh * 0.31;

    // Floor slab spandrel band + architectural cornice drip-shadow & bright sill edge
    a.fillStyle = cfg.spandrel;
    a.fillRect(0, y, S, spandrelH);
    h.fillStyle = '#e6e6e6';
    h.fillRect(0, y, S, spandrelH * 0.45);
    if (cfg.metalSpandrel) {
      r.fillStyle = '#8e8e8e';
      r.fillRect(0, y, S, spandrelH);
      m.fillStyle = '#484848';
      m.fillRect(0, y, S, spandrelH);
    }

    // Subtle cornice highlight at top of spandrel & soft cast shadow immediately beneath it
    a.fillStyle = 'rgba(255,255,255,0.28)';
    a.fillRect(0, y, S, 3);
    a.fillStyle = 'rgba(26,34,44,0.16)';
    a.fillRect(0, y + spandrelH - 3, S, 5);
    h.fillStyle = '#848484';
    h.fillRect(0, y + spandrelH - 2, S, 3);

    const wy = y + spandrelH + 3;
    const wh = fh * 0.61;

    if (cfg.ribbon) {
      // Continuous horizontal architectural curtain-wall ribbon
      for (let c = 0; c < cfg.cols; c++) {
        const x = c * cw;
        drawGlassPane(x + 3, wy, cw - 5, wh, false);

        // Crisp vertical aluminum mullion post between panes
        a.fillStyle = cfg.frameAccent;
        a.fillRect(x, wy - 2, 4, wh + 4);
        a.fillStyle = 'rgba(255,255,255,0.24)';
        a.fillRect(x + 4, wy, 1.5, wh);
        h.fillStyle = '#bdbdbd';
        h.fillRect(x, wy - 2, 4, wh + 4);
        r.fillStyle = '#626262';
        r.fillRect(x, wy - 2, 4, wh + 4);
        m.fillStyle = '#787878';
        m.fillRect(x, wy - 2, 4, wh + 4);
      }
      // Continuous light aluminum sill rail below ribbon glass
      a.fillStyle = 'rgba(244,248,252,0.45)';
      a.fillRect(0, wy + wh, S, 3);
      h.fillStyle = '#efefef';
      h.fillRect(0, wy + wh, S, 3);
    } else {
      // Punched / framed architectural windows & recessed loggia bays
      const isRes = cfg.warmRatio >= 0.88;
      for (let c = 0; c < cfg.cols; c++) {
        const x = c * cw;
        const pad = Math.max(8, Math.round(cw * 0.11));
        const wx = x + pad;
        const ww = cw - pad * 2;

        // Crisp outer frame surround + projecting bottom stone/aluminum sill
        a.fillStyle = cfg.frameAccent;
        a.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
        h.fillStyle = '#9a9a9a';
        h.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);

        drawGlassPane(wx, wy, ww, wh, isRes && (c + fl) % 3 !== 0);

        // Bright projecting window sill ledge + micro-shadow under sill
        a.fillStyle = 'rgba(255,255,255,0.42)';
        a.fillRect(wx - 4, wy + wh + 2, ww + 8, 3.5);
        a.fillStyle = 'rgba(24,30,38,0.20)';
        a.fillRect(wx - 3, wy + wh + 5.5, ww + 6, 3);
        h.fillStyle = '#f2f2f2';
        h.fillRect(wx - 4, wy + wh + 2, ww + 8, 4);
      }
    }
  }

  const nc = heightToNormalCanvas(hc, 2.4);
  // Tile covers ~26m wide x 26m tall (~7.5-8 floors at ~3.3m/floor)
  return makeSet(ac, null, rc, ec, aniso, 0.038, 0.038, nc, mc);
}

// 15A-1. Light Cool-Grey Waterproof Membrane & Fine Ballast Gravel Flat Roof (512x512, ~11m tile)
function buildRoofGravel(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(2401);

  a.fillStyle = '#d0d6dc';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#dcdcdc';
  r.fillRect(0, 0, S, S);

  // Subtle toroidal drainage slope & weathering cloud patches
  for (let i = 0; i < 44; i++) {
    const cx = rnd() * S;
    const cy = rnd() * S;
    const rad = 28 + rnd() * 68;
    const dark = rnd() > 0.45;
    for (const [dx, dy] of wrapOffsets(cx, cy, rad + 2, S)) {
      const g = a.createRadialGradient(cx + dx, cy + dy, 2, cx + dx, cy + dy, rad);
      g.addColorStop(0, dark ? 'rgba(130,140,152,0.16)' : 'rgba(242,246,250,0.18)');
      g.addColorStop(1, 'rgba(208,214,220,0)');
      a.fillStyle = g;
      a.beginPath();
      a.arc(cx + dx, cy + dy, rad, 0, Math.PI * 2);
      a.fill();
    }
  }

  // Waterproof membrane roll seams (every 64px) + expansion cross-joints
  for (let y = 0; y < S; y += 64) {
    a.fillStyle = 'rgba(108,118,130,0.22)';
    a.fillRect(0, y, S, 2);
    a.fillStyle = 'rgba(245,248,252,0.25)';
    a.fillRect(0, y + 2, S, 1.5);
    h.fillStyle = '#5e5e5e';
    h.fillRect(0, y, S, 2);
  }
  for (let x = 0; x < S; x += 128) {
    a.fillStyle = 'rgba(116,126,138,0.18)';
    a.fillRect(x, 0, 2, S);
    h.fillStyle = '#686868';
    h.fillRect(x, 0, 2, S);
  }

  // Fine pale-grey ballast gravel aggregate speckle
  for (let i = 0; i < 18000; i++) {
    const x = Math.floor(rnd() * S);
    const y = Math.floor(rnd() * S);
    const sz = rnd() > 0.82 ? 2 : 1;
    const v = 166 + Math.floor(rnd() * 72);
    a.fillStyle = `rgba(${v},${v + 2},${v + 5},${(0.22 + rnd() * 0.24).toFixed(2)})`;
    a.fillRect(x, y, sz, sz);
    const hv = 96 + Math.floor(rnd() * 76);
    h.fillStyle = `rgb(${hv},${hv},${hv})`;
    h.fillRect(x, y, sz, sz);
  }

  const nc = heightToNormalCanvas(hc, 1.7);
  return makeSet(ac, null, rc, null, aniso, 0.09, 0.09, nc);
}

// 15A-2. Warm Alabaster-Beige Elastomeric Concrete & Terrace Roof (512x512, ~10m tile)
function buildRoofWarm(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(2402);

  a.fillStyle = '#ded8cd';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#8c8c8c';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#d6d6d6';
  r.fillRect(0, 0, S, S);

  // 4x4 concrete roof slab panels with warm tonal variation
  const n = 4;
  const cell = S / n;
  for (let ix = 0; ix < n; ix++) {
    for (let iy = 0; iy < n; iy++) {
      const shift = Math.round((rnd() - 0.5) * 14);
      a.fillStyle = `rgb(${222 + shift},${216 + shift},${204 + shift})`;
      a.fillRect(ix * cell + 2, iy * cell + 2, cell - 4, cell - 4);
      const rg = 204 + Math.round((rnd() - 0.5) * 24);
      r.fillStyle = `rgb(${rg},${rg},${rg})`;
      r.fillRect(ix * cell + 2, iy * cell + 2, cell - 4, cell - 4);
    }
  }
  // Crisp roof expansion joint grid
  a.fillStyle = 'rgba(130,122,110,0.34)';
  h.fillStyle = '#484848';
  for (let i = 0; i < n; i++) {
    a.fillRect(i * cell, 0, 2.5, S);
    a.fillRect(0, i * cell, S, 2.5);
    h.fillRect(i * cell, 0, 2.5, S);
    h.fillRect(0, i * cell, S, 2.5);
  }
  // Fine sunlit concrete aggregate grain
  for (let i = 0; i < 12000; i++) {
    const x = Math.floor(rnd() * S);
    const y = Math.floor(rnd() * S);
    const bright = rnd() > 0.5;
    a.fillStyle = bright ? 'rgba(255,252,244,0.16)' : 'rgba(136,128,114,0.14)';
    a.fillRect(x, y, 2, 1.5);
    h.fillStyle = bright ? '#a8a8a8' : '#747474';
    h.fillRect(x, y, 2, 1.5);
  }

  const nc = heightToNormalCanvas(hc, 1.6);
  return makeSet(ac, null, rc, null, aniso, 0.10, 0.10, nc);
}

// 15A-3. Bright Architectural Silver-Zinc Standing-Seam Metal Roof (512x512, ~8.5m tile)
function buildRoofMetal(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const [mc, m] = makeCanvas(S, S);
  const rnd = makeHash(2403);

  const cols = 16;
  const colW = S / cols;
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);
  m.fillStyle = '#9c9c9c';
  m.fillRect(0, 0, S, S);

  for (let c = 0; c < cols; c++) {
    const shade = 202 + Math.round((rnd() - 0.5) * 14);
    a.fillStyle = `rgb(${shade},${shade + 4},${shade + 9})`;
    a.fillRect(c * colW, 0, colW, S);
    const rg = 96 + Math.round((rnd() - 0.5) * 26);
    r.fillStyle = `rgb(${rg},${rg},${rg})`;
    r.fillRect(c * colW, 0, colW, S);
  }
  // Subtle brushed aluminum grain
  for (let i = 0; i < 2400; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const bright = rnd() > 0.5 ? 255 : 90;
    a.fillStyle = `rgba(${bright},${bright},${bright},0.04)`;
    a.fillRect(x, y, 1.2, 26 + rnd() * 64);
  }
  // Standing-seam ridges
  for (let c = 0; c < cols; c++) {
    const x = c * colW;
    a.fillStyle = 'rgba(84,96,110,0.38)';
    a.fillRect(x, 0, 2, S);
    a.fillStyle = 'rgba(246,250,255,0.52)';
    a.fillRect(x + 2, 0, 2, S);
    h.fillStyle = '#ececec';
    h.fillRect(x + 1, 0, 3, S);
    h.fillStyle = '#484848';
    h.fillRect(x + 4, 0, 1.5, S);
    m.fillStyle = '#c4c4c4';
    m.fillRect(x, 0, 3, S);
  }
  // Horizontal sheet lap seam
  for (let y = 0; y < S; y += 256) {
    a.fillStyle = 'rgba(92,102,116,0.22)';
    a.fillRect(0, y, S, 2);
    h.fillStyle = '#606060';
    h.fillRect(0, y, S, 2);
  }

  const nc = heightToNormalCanvas(hc, 2.0);
  return makeSet(ac, null, rc, null, aniso, 0.12, 0.12, nc, mc);
}

// 15A-4. Modern Sichuan Muted Warm Terracotta-Taupe Ceramic Roof Tiles (512x512, ~7m tile)
function buildRoofTerra(aniso: number): PbrTextureSet {
  const S = 512;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const rnd = makeHash(2404);

  const cols = 16;
  const rows = 12;
  const cw = S / cols;
  const rh = S / rows;

  a.fillStyle = '#bc9782';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#c8c8c8';
  r.fillRect(0, 0, S, S);

  for (let row = 0; row < rows; row++) {
    const y = row * rh;
    for (let col = 0; col < cols; col++) {
      const x = col * cw;
      const shift = Math.round((rnd() - 0.5) * 18);
      const rr = Math.min(245, Math.max(120, 188 + shift));
      const gg = Math.min(230, Math.max(100, 152 + Math.round(shift * 0.85)));
      const bb = Math.min(215, Math.max(88, 130 + Math.round(shift * 0.72)));

      const tg = a.createLinearGradient(x, y, x + cw, y);
      tg.addColorStop(0, `rgb(${rr - 16},${gg - 14},${bb - 12})`);
      tg.addColorStop(0.5, `rgb(${rr + 8},${gg + 7},${bb + 6})`);
      tg.addColorStop(1, `rgb(${rr - 18},${gg - 16},${bb - 14})`);
      a.fillStyle = tg;
      a.fillRect(x, y, cw, rh);

      const hg = h.createLinearGradient(x, y, x + cw, y);
      hg.addColorStop(0, '#585858');
      hg.addColorStop(0.5, '#d6d6d6');
      hg.addColorStop(1, '#505050');
      h.fillStyle = hg;
      h.fillRect(x, y, cw, rh);

      const rg = 186 + Math.round((rnd() - 0.5) * 28);
      r.fillStyle = `rgb(${rg},${rg},${rg})`;
      r.fillRect(x, y, cw, rh);
    }
    // Horizontal tile overlap shadow line
    a.fillStyle = 'rgba(62,42,32,0.34)';
    a.fillRect(0, y, S, 3);
    h.fillStyle = '#3c3c3c';
    h.fillRect(0, y, S, 3);
  }

  const nc = heightToNormalCanvas(hc, 2.2);
  return makeSet(ac, null, rc, null, aniso, 0.14, 0.14, nc);
}

// 15A-5. Light Brushed Aluminum Rooftop HVAC Louver / Equipment Housing (256x256)
function buildRoofEquip(aniso: number): PbrTextureSet {
  const S = 256;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const [mc, m] = makeCanvas(S, S);
  const rnd = makeHash(2405);

  a.fillStyle = '#c4ccd4';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#a0a0a0';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#888888';
  r.fillRect(0, 0, S, S);
  m.fillStyle = '#8c8c8c';
  m.fillRect(0, 0, S, S);

  // Clean horizontal aluminum ventilation louver slats + frame border
  for (let y = 16; y < S - 16; y += 12) {
    a.fillStyle = 'rgba(68,78,90,0.44)';
    a.fillRect(16, y, S - 32, 4);
    a.fillStyle = 'rgba(244,248,252,0.42)';
    a.fillRect(16, y + 4, S - 32, 2);
    h.fillStyle = '#444444';
    h.fillRect(16, y, S - 32, 4);
    h.fillStyle = '#dcdcdc';
    h.fillRect(16, y + 4, S - 32, 3);
    r.fillStyle = '#b4b4b4';
    r.fillRect(16, y, S - 32, 4);
  }
  a.strokeStyle = 'rgba(84,94,106,0.42)';
  a.lineWidth = 4;
  a.strokeRect(8, 8, S - 16, S - 16);

  for (let i = 0; i < 600; i++) {
    const shade = rnd() > 0.5 ? 255 : 60;
    a.fillStyle = `rgba(${shade},${shade},${shade},0.03)`;
    a.fillRect(rnd() * S, rnd() * S, 18, 1);
  }

  const nc = heightToNormalCanvas(hc, 2.0);
  return makeSet(ac, null, rc, null, aniso, 0.28, 0.28, nc, mc);
}

// 15A-6. Ground-Floor Architectural Stone Plinth & Retail/Lobby Storefront Glass (1024x1024)
function buildPodiumBase(aniso: number): PbrTextureSet {
  const S = 1024;
  const [ac, a] = makeCanvas(S, S);
  const [hc, h] = makeCanvas(S, S);
  const [rc, r] = makeCanvas(S, S);
  const [mc, m] = makeCanvas(S, S);
  const [ec, e] = makeCanvas(S, S);
  const rnd = makeHash(2406);

  // Warm neutral limestone/granite ground-floor surround
  a.fillStyle = '#cfc9be';
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#dadada';
  h.fillRect(0, 0, S, S);
  r.fillStyle = '#dcdcdc';
  r.fillRect(0, 0, S, S);
  m.fillStyle = '#121212';
  m.fillRect(0, 0, S, S);
  e.fillStyle = '#000000';
  e.fillRect(0, 0, S, S);

  // Ashlar stone joint grid across ground piers & lintel fascia
  const stoneRowH = S / 8;
  const stoneColW = S / 8;
  for (let ry = 0; ry < 8; ry++) {
    for (let cx = 0; cx < 8; cx++) {
      const sh = Math.round((rnd() - 0.5) * 14);
      a.fillStyle = `rgb(${206 + sh},${200 + sh},${189 + sh})`;
      a.fillRect(cx * stoneColW + 1, ry * stoneRowH + 1, stoneColW - 2, stoneRowH - 2);
    }
    a.fillStyle = 'rgba(72,68,62,0.22)';
    a.fillRect(0, ry * stoneRowH, S, 2);
    h.fillStyle = '#929292';
    h.fillRect(0, ry * stoneRowH, S, 2);
  }

  // Dark granite base kickplate along bottom 8%
  a.fillStyle = '#7e7b74';
  a.fillRect(0, S * 0.91, S, S * 0.09);
  h.fillStyle = '#e8e8e8';
  h.fillRect(0, S * 0.91, S, S * 0.09);

  // Architectural cornice fascia along top 16%
  a.fillStyle = '#dad5cb';
  a.fillRect(0, 0, S, S * 0.16);
  a.fillStyle = 'rgba(26,30,36,0.24)';
  a.fillRect(0, S * 0.16, S, 10);
  h.fillStyle = '#ececec';
  h.fillRect(0, 0, S, S * 0.16);

  // 4 tall recessed storefront / residential lobby glass bays with dark-bronze frames
  const bays = 4;
  const bayW = S / bays;
  const glassTop = Math.round(S * 0.19);
  const glassH = Math.round(S * 0.72);
  for (let b = 0; b < bays; b++) {
    const gx = Math.round(b * bayW + bayW * 0.12);
    const gw = Math.round(bayW * 0.76);

    // Bronze-charcoal architectural portal frame
    a.fillStyle = '#484a4f';
    a.fillRect(gx - 6, glassTop - 6, gw + 12, glassH + 6);
    h.fillStyle = '#989898';
    h.fillRect(gx - 6, glassTop - 6, gw + 12, glassH + 6);
    r.fillStyle = '#686868';
    r.fillRect(gx - 6, glassTop - 6, gw + 12, glassH + 6);
    m.fillStyle = '#727272';
    m.fillRect(gx - 6, glassTop - 6, gw + 12, glassH + 6);

    // Tall lobby glazing with warm interior tint & bright sky reflection
    const gg = a.createLinearGradient(gx, glassTop, gx, glassTop + glassH);
    gg.addColorStop(0, '#627c92');
    gg.addColorStop(0.45, '#3b4e5e');
    gg.addColorStop(1, '#26323e');
    a.fillStyle = gg;
    a.fillRect(gx, glassTop, gw, glassH);

    // Recessed glass depth, ultra-smooth specular & sky reflection metalness
    h.fillStyle = '#383838';
    h.fillRect(gx, glassTop, gw, glassH);
    r.fillStyle = '#202020';
    r.fillRect(gx, glassTop, gw, glassH);
    m.fillStyle = '#727272';
    m.fillRect(gx, glassTop, gw, glassH);

    // Subtle double glass entrance door & vertical transom mullions
    const subCols = 3;
    const subW = gw / subCols;
    for (let sc = 1; sc < subCols; sc++) {
      const mx = Math.round(gx + sc * subW);
      a.fillStyle = '#3c4046';
      a.fillRect(mx - 2, glassTop, 4, glassH);
      h.fillStyle = '#969696';
      h.fillRect(mx - 2, glassTop, 4, glassH);
    }
    const transY = glassTop + Math.round(glassH * 0.24);
    a.fillStyle = '#3c4046';
    a.fillRect(gx, transY, gw, 5);
    h.fillStyle = '#969696';
    h.fillRect(gx, transY, gw, 5);

    // Warm welcoming lobby / retail interior glow at dusk & night
    if (rnd() < 0.78) {
      const eg = e.createLinearGradient(gx, glassTop, gx, glassTop + glassH);
      eg.addColorStop(0, 'rgba(255,236,196,0.92)');
      eg.addColorStop(0.35, 'rgba(255,208,136,0.78)');
      eg.addColorStop(1, 'rgba(220,148,74,0.52)');
      e.fillStyle = eg;
      e.fillRect(gx + 4, glassTop + 4, gw - 8, glassH - 8);
      // Re-mask mullions dark in emissive
      e.fillStyle = '#000000';
      e.fillRect(gx, transY, gw, 5);
      for (let sc = 1; sc < subCols; sc++) {
        e.fillRect(Math.round(gx + sc * subW) - 2, glassTop, 4, glassH);
      }
    }
  }

  const nc = heightToNormalCanvas(hc, 2.2);
  // 1 tile = ~22m wide x ~4.5m tall ground floor storey
  return makeSet(ac, null, rc, ec, aniso, 0.045, 0.22, nc, mc);
}

function buildContextFacade(aniso: number): PbrTextureSet {
  return buildCompoundFacade(aniso, {
    wallBg: '#eaecef',
    spandrel: '#dce1e7',
    windowTop: '#8aa4ba',
    windowBot: '#536c82',
    frameAccent: '#6d7a88',
    floors: 8,
    cols: 8,
    ribbon: false,
    metalSpandrel: false,
    litChance: 0.36,
    warmRatio: 0.85,
    seed: 1414,
  });
}

function buildAllCompoundFacades(aniso: number): Record<CompoundStyleId, PbrTextureSet> {
  return {
    // 0. 浅瓷板式高层住宅 (Refined porcelain off-white + reflective Low-E balcony glazing)
    res_slab: buildCompoundFacade(aniso, {
      wallBg: '#eceff2',
      spandrel: '#dde2e8',
      windowTop: '#8da7bd',
      windowBot: '#526b80',
      frameAccent: '#657484',
      floors: 8,
      cols: 6,
      ribbon: false,
      metalSpandrel: false,
      litChance: 0.38,
      warmRatio: 0.92,
      seed: 2001,
    }),
    // 1. 暖香槟点式裙房塔楼 (Warm champagne travertine + bronze anodized mullions)
    res_point: buildCompoundFacade(aniso, {
      wallBg: '#e5ddd0',
      spandrel: '#d6ccb9',
      windowTop: '#7e97ab',
      windowBot: '#475d70',
      frameAccent: '#5d5044',
      floors: 8,
      cols: 6,
      ribbon: false,
      metalSpandrel: false,
      litChance: 0.40,
      warmRatio: 0.90,
      seed: 2002,
    }),
    // 2. 退台花园洋房 (Warm cream stone + muted bronze-sandstone belt courses)
    res_garden: buildCompoundFacade(aniso, {
      wallBg: '#e9e2d6',
      spandrel: '#d2c3af',
      windowTop: '#849cac',
      windowBot: '#4c6272',
      frameAccent: '#705d4c',
      floors: 7,
      cols: 6,
      ribbon: false,
      metalSpandrel: false,
      litChance: 0.36,
      warmRatio: 0.94,
      seed: 2003,
    }),
    // 3. 浅蓝灰现代科创办公园区 (Crisp horizontal Low-E ribbon glass + satin aluminum spandrels)
    tech_ribbon: buildCompoundFacade(aniso, {
      wallBg: '#dfe6ec',
      spandrel: '#e8eef3',
      windowTop: '#6b94b4',
      windowBot: '#395a76',
      frameAccent: '#465e74',
      floors: 7,
      cols: 10,
      ribbon: true,
      metalSpandrel: true,
      litChance: 0.44,
      warmRatio: 0.42,
      seed: 2004,
    }),
    // 4. 银灰退台独栋总部园区 (Brushed cool-silver aluminum + deep reflective ribbon curtain wall)
    tech_stepped: buildCompoundFacade(aniso, {
      wallBg: '#d6dde4',
      spandrel: '#c6d0da',
      windowTop: '#6084a2',
      windowBot: '#314c66',
      frameAccent: '#3c4d5e',
      floors: 7,
      cols: 8,
      ribbon: true,
      metalSpandrel: true,
      litChance: 0.42,
      warmRatio: 0.48,
      seed: 2005,
    }),
    // 5. 浅砂岩院落式科研院所 (Refined pale warm sandstone + rhythmic colonnade windows)
    research_courtyard: buildCompoundFacade(aniso, {
      wallBg: '#e2dcd1',
      spandrel: '#d3cab9',
      windowTop: '#7892a6',
      windowBot: '#455b6d',
      frameAccent: '#565c64',
      floors: 7,
      cols: 10,
      ribbon: false,
      metalSpandrel: false,
      litChance: 0.34,
      warmRatio: 0.58,
      seed: 2006,
    }),
    // 6. 川西现代暖陶土文教与医疗综合体 (Warm muted terracotta-cream masonry + campus windows)
    civic_terracotta: buildCompoundFacade(aniso, {
      wallBg: '#e0cfc0',
      spandrel: '#cbb098',
      windowTop: '#7c94a4',
      windowBot: '#495f6e',
      frameAccent: '#695140',
      floors: 6,
      cols: 8,
      ribbon: false,
      metalSpandrel: false,
      litChance: 0.30,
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
    titaniumZincScale: buildTitaniumZincScale(aniso),
    bookstoreSignPlaque: buildBookstoreSignPlaque(aniso),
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
    glowExhibit: buildGlowExhibit(aniso),
    glowSandtable: buildGlowSandtable(aniso),
    waterMirror: buildWaterMirror(aniso),
    beachSand: buildBeachSand(aniso),
    greenwayTrack: buildGreenwayTrack(aniso),
    roadAvenue: buildRoadAsphaltRibbon(aniso, true, 1501),
    roadStreet: buildRoadAsphaltRibbon(aniso, false, 1502),
    roadCompoundAsphalt: buildCompoundAsphalt(aniso),
    plazaPaver: buildPlazaPaver(aniso),
    roofGravel: buildRoofGravel(aniso),
    roofWarm: buildRoofWarm(aniso),
    roofMetal: buildRoofMetal(aniso),
    roofTerra: buildRoofTerra(aniso),
    roofEquip: buildRoofEquip(aniso),
    podiumBase: buildPodiumBase(aniso),
    contextFacade: buildContextFacade(aniso),
    compoundFacades: buildAllCompoundFacades(aniso),
    dispose() {
      this.titaniumZinc.dispose();
      this.titaniumZincScale.dispose();
      this.bookstoreSignPlaque.dispose();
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
      this.glowExhibit.dispose();
      this.glowSandtable.dispose();
      this.waterMirror.dispose();
      this.beachSand.dispose();
      this.greenwayTrack.dispose();
      this.roadAvenue.dispose();
      this.roadStreet.dispose();
      this.roadCompoundAsphalt.dispose();
      this.plazaPaver.dispose();
      this.roofGravel.dispose();
      this.roofWarm.dispose();
      this.roofMetal.dispose();
      this.roofTerra.dispose();
      this.roofEquip.dispose();
      this.podiumBase.dispose();
      this.contextFacade.dispose();
      for (const s of Object.values(this.compoundFacades)) s.dispose();
    },
  };

  return lib;
}
