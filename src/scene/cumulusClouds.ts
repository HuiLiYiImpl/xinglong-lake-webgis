import * as THREE from 'three';
import type { AtmosphereSettings, BasemapMode, SolarState } from '../geo/types';
import { CUMULUS_FRAG, CUMULUS_VERT } from './cloudShaders';
import { getSharedNoiseTexture } from './noiseTex';

export interface CumulusCloudLayer {
  group: THREE.Group;
  update: (
    timeSec: number,
    solar: SolarState,
    basemap: BasemapMode,
    cameraPos: THREE.Vector3,
    settings: AtmosphereSettings,
  ) => void;
  dispose: () => void;
}

interface PuffTemplate {
  baseX: number;
  baseY: number;
  baseZ: number;
  heightNorm: number;
  sizeX: number;
  sizeY: number;
  rotZ: number;
  seed: number;
  speedMult: number;
}

const HALF_DOMAIN = 4800;
const FULL_DOMAIN = HALF_DOMAIN * 2;
const WIND_VX = 8.5;
const WIND_VZ = -4.2;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function generateCumulusPuffs(): PuffTemplate[] {
  const rnd = createRng(20260419);
  const puffs: PuffTemplate[] = [];

  const emitCluster = (
    cx: number,
    cy: number,
    cz: number,
    spanX: number,
    spanZ: number,
    turretH: number,
    puffCount: number,
  ) => {
    const yaw = rnd() * Math.PI * 2;
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);

    for (let i = 0; i < puffCount; i++) {
      const isBase = i < Math.ceil(puffCount * 0.52);
      const isCrown = !isBase && i < Math.ceil(puffCount * 0.86);

      // Tight overlapping puff cluster so individual puffs fuse seamlessly into one billowing cumulus cloud
      const lx = (rnd() - 0.5) * spanX * (isCrown ? 0.36 : 0.66);
      const lz = (rnd() - 0.5) * spanZ * (isCrown ? 0.38 : 0.66);
      const wx = cx + lx * cosY - lz * sinY;
      const wz = cz + lx * sinY + lz * cosY;

      let dy: number;
      let heightNorm: number;
      let sizeX: number;
      let sizeY: number;

      if (isBase) {
        dy = rnd() * 20;
        heightNorm = 0.08 + rnd() * 0.26;
        sizeX = spanX * (0.64 + rnd() * 0.28);
        sizeY = sizeX * (0.58 + rnd() * 0.16);
      } else if (isCrown) {
        dy = turretH * (0.45 + rnd() * 0.55);
        heightNorm = 0.62 + rnd() * 0.38;
        sizeX = spanX * (0.52 + rnd() * 0.26);
        sizeY = sizeX * (0.72 + rnd() * 0.18);
      } else {
        dy = turretH * (0.18 + rnd() * 0.36);
        heightNorm = 0.30 + rnd() * 0.32;
        sizeX = spanX * (0.46 + rnd() * 0.22);
        sizeY = sizeX * (0.58 + rnd() * 0.16);
      }

      const seed = rnd() * 100.0;
      const fracSeed = (seed * 0.37) - Math.floor(seed * 0.37);
      puffs.push({
        baseX: wx,
        baseY: cy + dy,
        baseZ: wz,
        heightNorm,
        sizeX,
        sizeY,
        rotZ: (rnd() - 0.5) * 0.9,
        seed,
        speedMult: 0.84 + fracSeed * 0.28,
      });
    }
  };

  // Tier 1: 14 basin-perimeter & high scenic cumulus formations (5-6 lush overlapping puffs each -> lower overdraw)
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + (rnd() - 0.5) * 0.28;
    const rad = 1350 + rnd() * 1350;
    const cx = Math.cos(ang) * rad;
    const cz = Math.sin(ang) * rad;
    const cy = 380 + rnd() * 150;
    const spanX = 360 + rnd() * 230;
    const spanZ = spanX * (0.58 + rnd() * 0.32);
    const turretH = 54 + rnd() * 42;
    emitCluster(cx, cy, cz, spanX, spanZ, turretH, 5 + Math.floor(rnd() * 2));
  }

  // Tier 2: 20 outer scenic horizon cumulus banks (lush distant skyline backdrop)
  for (let i = 0; i < 20; i++) {
    const ang = (i / 20) * Math.PI * 2 + (rnd() - 0.5) * 0.22;
    const rad = 2500 + rnd() * 2100;
    const cx = Math.cos(ang) * rad;
    const cz = Math.sin(ang) * rad;
    const cy = 340 + rnd() * 280;
    const spanX = 520 + rnd() * 390;
    const spanZ = spanX * (0.52 + rnd() * 0.34);
    const turretH = 72 + rnd() * 58;
    emitCluster(cx, cy, cz, spanX, spanZ, turretH, 6 + Math.floor(rnd() * 2));
  }

  return puffs;
}

function wrapDomain(v: number): number {
  const m = ((v + HALF_DOMAIN) % FULL_DOMAIN + FULL_DOMAIN) % FULL_DOMAIN;
  return m - HALF_DOMAIN;
}

export function createCumulusCloudLayer(): CumulusCloudLayer {
  const group = new THREE.Group();
  group.name = 'cumulus_clouds_3d';

  const templates = generateCumulusPuffs();
  const count = templates.length;

  const baseGeo = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = baseGeo.index;
  geo.attributes.position = baseGeo.attributes.position;
  geo.attributes.uv = baseGeo.attributes.uv;
  baseGeo.dispose();

  const posArray = new Float32Array(count * 4);
  const styleArray = new Float32Array(count * 4);
  const posAttr = new THREE.InstancedBufferAttribute(posArray, 4);
  const styleAttr = new THREE.InstancedBufferAttribute(styleArray, 4);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  styleAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aPuffPos', posAttr);
  geo.setAttribute('aPuffStyle', styleAttr);
  geo.instanceCount = count;

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    toneMapped: true,
    uniforms: {
      uNoiseTex: { value: getSharedNoiseTexture() },
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
      uSunColor: { value: new THREE.Color(1.0, 0.95, 0.87) },
      uSkyHorizon: { value: new THREE.Color(0.76, 0.88, 0.97) },
      uNightGlow: { value: 0 },
      uGoldenW: { value: 0 },
      uBlueW: { value: 0 },
      uCloudIntensity: { value: 1.0 },
      uDarkBasemap: { value: 0 },
      uSatBasemap: { value: 0 },
      uPositronBasemap: { value: 1 },
    },
    vertexShader: CUMULUS_VERT,
    fragmentShader: CUMULUS_FRAG,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'cumulus_puffs_instanced';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.renderOrder = 18;
  group.add(mesh);

  const distSq = new Float32Array(count);
  const order = new Array<number>(count);
  for (let i = 0; i < count; i++) order[i] = i;
  let lastSortCamX = Number.NaN;
  let lastSortCamY = Number.NaN;
  let lastSortCamZ = Number.NaN;
  let lastSortTime = -10;

  return {
    group,
    update(timeSec, solar, basemap, cameraPos, settings) {
      const visible = settings.enabled && settings.cloudIntensity > 0.005;
      group.visible = visible;
      if (!visible) return;

      const cx = cameraPos.x;
      const cy = cameraPos.y;
      const cz = cameraPos.z;

      // Re-sort & re-upload instance buffers only when camera shifts > 18m or every 0.65s
      // (Wind drift itself runs smoothly at 60fps directly inside CUMULUS_VERT!)
      const dCamX = cx - lastSortCamX;
      const dCamY = cy - lastSortCamY;
      const dCamZ = cz - lastSortCamZ;
      const needSort =
        !Number.isFinite(lastSortCamX) ||
        dCamX * dCamX + dCamY * dCamY + dCamZ * dCamZ > 324 ||
        timeSec - lastSortTime > 0.65;

      if (needSort) {
        lastSortCamX = cx;
        lastSortCamY = cy;
        lastSortCamZ = cz;
        lastSortTime = timeSec;

        for (let i = 0; i < count; i++) {
          const t = templates[i];
          const wx = wrapDomain(t.baseX + timeSec * WIND_VX * t.speedMult);
          const wz = wrapDomain(t.baseZ + timeSec * WIND_VZ * t.speedMult);
          const dx = wx - cx;
          const dy = t.baseY - cy;
          const dz = wz - cz;
          distSq[i] = dx * dx + dy * dy + dz * dz;
        }

        // Sort back-to-front (descending distance) for artifact-free soft volumetric alpha layering
        order.sort((a, b) => distSq[b] - distSq[a]);

        for (let i = 0; i < count; i++) {
          const idx = order[i];
          const t = templates[idx];
          const o = i * 4;
          posArray[o] = t.baseX;
          posArray[o + 1] = t.baseY;
          posArray[o + 2] = t.baseZ;
          posArray[o + 3] = t.heightNorm;

          styleArray[o] = t.sizeX;
          styleArray[o + 1] = t.sizeY;
          styleArray[o + 2] = t.rotZ;
          styleArray[o + 3] = t.seed;
        }
        posAttr.needsUpdate = true;
        styleAttr.needsUpdate = true;
      }

      const goldenW =
        Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 15) * (1 - solar.nightGlow);
      const blueLow = Math.max(0, Math.min(1, (solar.altitudeDeg + 9) / 8));
      const blueHigh = Math.max(0, Math.min(1, (solar.altitudeDeg - 1) / 8));
      const blueW =
        blueLow * blueLow * (3 - 2 * blueLow) * (1 - blueHigh * blueHigh * (3 - 2 * blueHigh));

      const u = mat.uniforms;
      u.uTime.value = timeSec;
      u.uSunDir.value.set(...solar.sunDir).normalize();
      u.uSunColor.value.setRGB(...solar.sunColor, THREE.SRGBColorSpace);
      u.uSkyHorizon.value.setRGB(...solar.skyHorizon, THREE.SRGBColorSpace);
      u.uNightGlow.value = solar.nightGlow;
      u.uGoldenW.value = goldenW;
      u.uBlueW.value = blueW;
      u.uCloudIntensity.value = settings.cloudIntensity;
      u.uDarkBasemap.value = basemap === 'dark' ? 1.0 : 0.0;
      u.uSatBasemap.value = basemap === 'satellite' ? 1.0 : 0.0;
      u.uPositronBasemap.value = basemap === 'positron' ? 1.0 : 0.0;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
