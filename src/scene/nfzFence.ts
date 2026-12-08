import * as THREE from 'three';
import type { AirspaceZoneSpec } from '../drone/types';

export interface NfzFenceHandle {
  group: THREE.Group;
  update: (timeSec: number, isDark: boolean, rogueActive: boolean) => void;
  dispose: () => void;
}

interface FenceTheme {
  icon: 'ban' | 'warn';
  solid: string;
  bright: string;
  stripeFill: string;
  stripeBg: string;
  tickFill: string;
  wallTint: string;
  seamLine: string;
  ribbonBg: string;
  fpRgb: string;
  fpAlphaCenter: number;
  fpAlphaEdge: number;
  shieldRgbA: THREE.Vector3;
  shieldRgbB: THREE.Vector3;
  shieldScale: number;
  canvasW: number;
  segs: number;
  collarSegs: number;
  ringTube: number;
  outerOp: number;
  innerOpDay: number;
  innerOpDark: number;
  baseSpeed: number;
  pulseOnRogue: boolean;
}

const NFZ_THEME: FenceTheme = {
  icon: 'ban',
  solid: '#c80410',
  bright: '#e60c18',
  stripeFill: 'rgba(220, 17, 26, 0.90)',
  stripeBg: 'rgba(255, 242, 242, 0.36)',
  tickFill: 'rgba(235, 24, 34, 0.92)',
  wallTint: 'rgba(220, 20, 28, 0.08)',
  seamLine: 'rgba(220, 20, 28, 0.24)',
  ribbonBg: 'rgba(255, 248, 248, 0.54)',
  fpRgb: '220, 20, 28',
  fpAlphaCenter: 0.05,
  fpAlphaEdge: 0.62,
  shieldRgbA: new THREE.Vector3(0.86, 0.08, 0.12),
  shieldRgbB: new THREE.Vector3(1.0, 0.32, 0.34),
  shieldScale: 1.0,
  canvasW: 1024,
  segs: 96,
  collarSegs: 24,
  ringTube: 1.45,
  outerOp: 1.0,
  innerOpDay: 0.56,
  innerOpDark: 0.68,
  baseSpeed: 0.24,
  pulseOnRogue: true,
};

const LIMIT_THEME: FenceTheme = {
  icon: 'warn',
  solid: '#b44d00',
  bright: '#ea8c00',
  stripeFill: 'rgba(217, 119, 6, 0.90)',
  stripeBg: 'rgba(255, 251, 235, 0.48)',
  tickFill: 'rgba(234, 140, 0, 0.92)',
  wallTint: 'rgba(217, 119, 6, 0.06)',
  seamLine: 'rgba(180, 77, 0, 0.22)',
  ribbonBg: 'rgba(255, 251, 235, 0.64)',
  fpRgb: '217, 119, 6',
  fpAlphaCenter: 0.025,
  fpAlphaEdge: 0.48,
  shieldRgbA: new THREE.Vector3(0.88, 0.48, 0.03),
  shieldRgbB: new THREE.Vector3(1.0, 0.74, 0.16),
  shieldScale: 0.72,
  canvasW: 1280,
  segs: 112,
  collarSegs: 36,
  ringTube: 1.7,
  outerOp: 0.95,
  innerOpDay: 0.44,
  innerOpDark: 0.58,
  baseSpeed: 0.14,
  pulseOnRogue: false,
};

const FONT_STACK =
  '900 152px "Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", sans-serif';

function drawHazardBar(
  ctx: CanvasRenderingContext2D,
  w: number,
  y: number,
  h: number,
  slant: number,
  t: FenceTheme,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, y, w, h);
  ctx.clip();
  ctx.fillStyle = t.stripeBg;
  ctx.fillRect(0, y, w, h);
  ctx.fillStyle = t.stripeFill;
  const period = 64;
  for (let x = -period * 2; x < w + period * 2; x += period) {
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + period * 0.5, y + h);
    ctx.lineTo(x + period * 0.5 + slant * h, y);
    ctx.lineTo(x + slant * h, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = t.solid;
  ctx.fillRect(0, y, w, 6);
  ctx.fillRect(0, y + h - 6, w, 6);
}

function drawSeamTicks(
  ctx: CanvasRenderingContext2D,
  w: number,
  y: number,
  h: number,
  t: FenceTheme,
): void {
  ctx.fillStyle = t.bright;
  ctx.fillRect(0, y, w, 5);
  ctx.fillRect(0, y + h - 5, w, 5);
  ctx.fillStyle = t.tickFill;
  for (let x = 8; x < w; x += 64) {
    ctx.fillRect(x, y + 10, 42, h - 20);
  }
}

function drawBandIcon(
  ctx: CanvasRenderingContext2D,
  ix: number,
  cy: number,
  t: FenceTheme,
): void {
  ctx.strokeStyle = t.solid;
  ctx.fillStyle = t.solid;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (t.icon === 'ban') {
    const ir = 49;
    const dx = Math.cos(Math.PI * 0.25) * ir;
    ctx.lineWidth = 17;
    ctx.beginPath();
    ctx.arc(ix, cy, ir, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ix - dx, cy - dx);
    ctx.lineTo(ix + dx, cy + dx);
    ctx.stroke();
  } else {
    // Symmetric warning triangle (⚠) so flipped inner UVs look identical
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.moveTo(ix, cy - 50);
    ctx.lineTo(ix + 54, cy + 44);
    ctx.lineTo(ix - 54, cy + 44);
    ctx.closePath();
    ctx.stroke();
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.moveTo(ix, cy - 18);
    ctx.lineTo(ix, cy + 12);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ix, cy + 29, 7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function createBandTexture(
  dir: 'cw' | 'ccw',
  repeatX: number,
  t: FenceTheme,
  label: string,
): THREE.CanvasTexture {
  const w = t.canvasW;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = t.wallTint;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = t.seamLine;
  ctx.fillRect(0, 0, 4, h);
  ctx.fillRect(w * 0.5 - 1, 0, 2, h);

  if (dir === 'cw') {
    drawHazardBar(ctx, w, 0, 54, 0.85, t);
    drawSeamTicks(ctx, w, h - 38, 38, t);
  } else {
    drawSeamTicks(ctx, w, 0, 38, t);
    drawHazardBar(ctx, w, h - 54, 54, -0.85, t);
  }

  const cy = dir === 'cw' ? 256 : 226;
  const bandHalf = 104;
  ctx.fillStyle = t.ribbonBg;
  ctx.fillRect(0, cy - bandHalf, w, bandHalf * 2);
  ctx.fillStyle = t.solid;
  ctx.fillRect(0, cy - bandHalf, w, 7);
  ctx.fillRect(0, cy + bandHalf - 7, w, 7);

  drawBandIcon(ctx, w === 1024 ? 122 : 138, cy, t);

  ctx.font = FONT_STACK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.strokeStyle = t.solid;
  ctx.lineWidth = 8;
  ctx.fillStyle = t.solid;

  if (label.length === 4 && !/[0-9A-Z]/.test(label)) {
    const xs = w === 1024 ? [338, 502, 666, 830] : [396, 598, 800, 1002];
    for (let i = 0; i < 4; i++) {
      ctx.strokeText(label[i], xs[i], cy + 6);
      ctx.fillText(label[i], xs[i], cy + 6);
    }
  } else {
    const tx = w * 0.57;
    ctx.strokeText(label, tx, cy + 6);
    ctx.fillText(label, tx, cy + 6);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, 1);
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

function createSegmentedCollarGeo(
  innerR: number,
  outerR: number,
  segCount: number,
  duty: number,
): THREE.BufferGeometry {
  const sub = 2;
  const positions: number[] = [];
  const indices: number[] = [];
  const step = (Math.PI * 2) / segCount;
  const arc = step * duty;

  for (let s = 0; s < segCount; s++) {
    const a0 = s * step;
    const base = positions.length / 3;
    for (let k = 0; k <= sub; k++) {
      const a = a0 + (arc * k) / sub;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      positions.push(ca * innerR, 0, sa * innerR);
      positions.push(ca * outerR, 0, sa * outerR);
    }
    for (let k = 0; k < sub; k++) {
      const i = base + k * 2;
      indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createFootprintTexture(t: FenceTheme): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, half * 0.12, half, half, half);
  g.addColorStop(0.0, `rgba(${t.fpRgb}, ${t.fpAlphaCenter})`);
  g.addColorStop(0.72, `rgba(${t.fpRgb}, ${(t.fpAlphaCenter * 2.2).toFixed(3)})`);
  g.addColorStop(0.94, `rgba(${t.fpRgb}, ${(t.fpAlphaEdge * 0.55).toFixed(3)})`);
  g.addColorStop(1.0, `rgba(${t.fpRgb}, ${t.fpAlphaEdge})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createShieldMaterial(
  side: THREE.Side,
  opacityScale: number,
  t: FenceTheme,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: opacityScale },
      uColA: { value: t.shieldRgbA },
      uColB: { value: t.shieldRgbB },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColA;
      uniform vec3 uColB;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        float y = vUv.y;
        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - clamp(abs(dot(normalize(vWorldNormal), viewDir)), 0.0, 1.0), 1.45);
        float rim = exp(-y * 9.0) + exp(-(1.0 - y) * 9.0) + 0.7 * exp(-abs(y - 0.5) * 18.0);
        float pUp = 0.5 + fract(uTime * 0.28) * 0.5;
        float pDn = 0.5 - fract(uTime * 0.28) * 0.5;
        float scan = smoothstep(0.065, 0.0, abs(y - pUp)) * step(0.5, y)
                   + smoothstep(0.065, 0.0, abs(y - pDn)) * step(y, 0.5);
        float alpha = clamp((0.075 + rim * 0.14 + fresnel * 0.25 + scan * 0.16) * uIntensity, 0.0, 0.62);
        vec3 col = mix(uColA, uColB, fresnel * 0.4 + scan * 0.45);
        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side,
    toneMapped: false,
  });
}

function flipCylinderU(geo: THREE.CylinderGeometry): THREE.CylinderGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  uv.needsUpdate = true;
  return geo;
}

export function createNfzFence(zone: AirspaceZoneSpec): NfzFenceHandle {
  const isLimit = zone.kind === 'limit';
  const t = isLimit ? LIMIT_THEME : NFZ_THEME;
  const upperLabel = isLimit ? `限高 ${zone.ceilingM}M` : '禁止飞行';
  const lowerLabel = isLimit ? '谨慎飞行' : '禁止飞行';

  const group = new THREE.Group();
  group.name = `airspace_fence_${zone.id}`;
  group.position.set(zone.x, 0, zone.z);

  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const r = zone.radius;
  const wallH = zone.ceilingM;
  const baseY = 0.8;
  const gap = isLimit ? 2.8 : 3.2;
  const halfH = (wallH - gap) * 0.5;
  const segs = t.segs;
  const tileArc = isLimit ? halfH * (t.canvasW / 512) * 1.04 : 155;
  const tileCount = Math.max(4, Math.round((Math.PI * 2 * r) / tileArc));

  // 1. Ground radial warning footprint disc (renders above lake water renderOrder 10)
  const fpTex = createFootprintTexture(t);
  const fpGeo = new THREE.CircleGeometry(r, 72);
  fpGeo.rotateX(-Math.PI / 2);
  const fpMat = new THREE.MeshBasicMaterial({
    map: fpTex,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const fpMesh = new THREE.Mesh(fpGeo, fpMat);
  fpMesh.position.y = 0.62;
  fpMesh.renderOrder = 12;
  group.add(fpMesh);
  disposables.push(fpTex, fpGeo, fpMat);

  // 2. Translucent animated energy shield (inner BackSide then outer FrontSide)
  const shieldGeo = new THREE.CylinderGeometry(r - 0.85, r - 0.85, wallH, segs, 1, true);
  const shieldBackMat = createShieldMaterial(THREE.BackSide, 0.78 * t.shieldScale, t);
  const shieldFrontMat = createShieldMaterial(THREE.FrontSide, 1.0 * t.shieldScale, t);
  const shieldBack = new THREE.Mesh(shieldGeo, shieldBackMat);
  shieldBack.position.y = baseY + wallH * 0.5;
  shieldBack.renderOrder = 13;
  const shieldFront = new THREE.Mesh(shieldGeo, shieldFrontMat);
  shieldFront.position.y = baseY + wallH * 0.5;
  shieldFront.renderOrder = 14;
  group.add(shieldBack, shieldFront);
  disposables.push(shieldGeo, shieldBackMat, shieldFrontMat);

  // 3. Shared half-height cylinder geos (inner UV flipped so "禁止飞行" stays right-reading!)
  const outerGeo = new THREE.CylinderGeometry(r, r, halfH, segs, 1, true);
  const innerGeo = flipCylinderU(new THREE.CylinderGeometry(r - 0.45, r - 0.45, halfH, segs, 1, true));
  const cwTex = createBandTexture('cw', tileCount, t, upperLabel);
  const ccwTex = createBandTexture('ccw', tileCount, t, lowerLabel);

  const makeBandMat = (map: THREE.Texture, side: THREE.Side, opacity: number) =>
    new THREE.MeshBasicMaterial({
      map,
      transparent: true,
      opacity,
      side,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    });

  const upOuterMat = makeBandMat(cwTex, THREE.FrontSide, t.outerOp);
  const upInnerMat = makeBandMat(cwTex, THREE.BackSide, t.innerOpDay);
  const dnOuterMat = makeBandMat(ccwTex, THREE.FrontSide, t.outerOp);
  const dnInnerMat = makeBandMat(ccwTex, THREE.BackSide, t.innerOpDay);
  const collarMat = new THREE.MeshBasicMaterial({
    color: t.bright,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const topCollarGeo = createSegmentedCollarGeo(r - 4.4, r + 4.4, t.collarSegs, 0.56);
  const botCollarGeo = createSegmentedCollarGeo(r - 5.2, r + 5.2, t.collarSegs, 0.56);
  disposables.push(
    outerGeo, innerGeo, cwTex, ccwTex,
    upOuterMat, upInnerMat, dnOuterMat, dnInnerMat,
    collarMat, topCollarGeo, botCollarGeo,
  );

  // Upper half group -> rotates CLOCKWISE (顺时针, rotation.y = -phase viewed from +Y)
  const upperGroup = new THREE.Group();
  const upY = baseY + wallH - halfH * 0.5;
  const upIn = new THREE.Mesh(innerGeo, upInnerMat);
  const upOut = new THREE.Mesh(outerGeo, upOuterMat);
  const topCollar = new THREE.Mesh(topCollarGeo, collarMat);
  upIn.position.y = upY;
  upOut.position.y = upY;
  topCollar.position.y = baseY + wallH + 0.15;
  upIn.renderOrder = 13;
  upOut.renderOrder = 15;
  topCollar.renderOrder = 15;
  upperGroup.add(upIn, upOut, topCollar);

  // Lower half group -> rotates COUNTER-CLOCKWISE (逆时针, rotation.y = +phase viewed from +Y)
  const lowerGroup = new THREE.Group();
  const dnY = baseY + halfH * 0.5;
  const dnIn = new THREE.Mesh(innerGeo, dnInnerMat);
  const dnOut = new THREE.Mesh(outerGeo, dnOuterMat);
  const botCollar = new THREE.Mesh(botCollarGeo, collarMat);
  dnIn.position.y = dnY;
  dnOut.position.y = dnY;
  botCollar.position.y = baseY + 0.25;
  dnIn.renderOrder = 13;
  dnOut.renderOrder = 15;
  botCollar.renderOrder = 12;
  lowerGroup.add(dnIn, dnOut, botCollar);
  group.add(upperGroup, lowerGroup);

  // 4. Thick 3D solid perimeter rings (replaces 1px WebGL gl.LINES!)
  const ringMat = new THREE.MeshBasicMaterial({
    color: t.solid,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const topRingGeo = new THREE.TorusGeometry(r, t.ringTube, 8, segs);
  const midRingGeo = new THREE.TorusGeometry(r + 0.2, t.ringTube * 0.78, 8, segs);
  const botRingGeo = new THREE.TorusGeometry(r, t.ringTube * 0.92, 8, segs);
  topRingGeo.rotateX(Math.PI / 2);
  midRingGeo.rotateX(Math.PI / 2);
  botRingGeo.rotateX(Math.PI / 2);
  const topRing = new THREE.Mesh(topRingGeo, ringMat);
  const midRing = new THREE.Mesh(midRingGeo, ringMat);
  const botRing = new THREE.Mesh(botRingGeo, ringMat);
  topRing.position.y = baseY + wallH;
  midRing.position.y = baseY + wallH * 0.5;
  botRing.position.y = baseY + 0.35;
  topRing.renderOrder = 15;
  midRing.renderOrder = 15;
  botRing.renderOrder = 12;
  group.add(topRing, midRing, botRing);
  disposables.push(ringMat, topRingGeo, midRingGeo, botRingGeo);

  let lastTime = -1;
  let phase = 0;
  const stagger = Math.PI / tileCount;

  return {
    group,
    update(timeSec, isDark, rogueActive) {
      const dt = lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, timeSec - lastTime));
      lastTime = timeSec;
      const alertBoost = t.pulseOnRogue && rogueActive;
      phase += dt * (alertBoost ? 0.54 : t.baseSpeed);

      upperGroup.rotation.y = -phase;
      lowerGroup.rotation.y = phase + stagger;

      const pulse = alertBoost ? 0.5 + 0.5 * Math.sin(timeSec * 6.0) : 0.5 + 0.5 * Math.sin(timeSec * 2.2);
      const boost = ((isDark ? 1.25 : 1.0) + (alertBoost ? 0.35 + pulse * 0.45 : pulse * 0.14)) * t.shieldScale;
      shieldBackMat.uniforms.uTime.value = timeSec;
      shieldFrontMat.uniforms.uTime.value = timeSec;
      shieldBackMat.uniforms.uIntensity.value = 0.72 * boost;
      shieldFrontMat.uniforms.uIntensity.value = 1.0 * boost;

      const innerOp = (isDark ? t.innerOpDark : t.innerOpDay) + (alertBoost ? pulse * 0.18 : 0);
      upInnerMat.opacity = innerOp;
      dnInnerMat.opacity = innerOp;
      ringMat.opacity = alertBoost ? 0.78 + pulse * 0.22 : 0.94;
      collarMat.opacity = alertBoost ? 0.72 + pulse * 0.28 : 0.88 + pulse * 0.1;
      fpMat.opacity = alertBoost ? 0.85 + pulse * 0.15 : isDark ? 0.95 : 0.82;
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}

export const createAirspaceFence = createNfzFence;
