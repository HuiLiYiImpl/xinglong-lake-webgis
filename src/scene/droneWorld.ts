import * as THREE from 'three';
import { AIRSPACE_ZONES, VERTIPORTS } from '../drone/scenarios';
import { TRAIL_CAPACITY, type DroneSimulationEngine } from '../drone/simulation';
import {
  DEFAULT_DRONE_LAYERS,
  type DroneLayerVisibility,
  type ProjectedDroneTag,
} from '../drone/types';
import type { BasemapMode, SolarState } from '../geo/types';
import { createAirspaceFence, type NfzFenceHandle } from './nfzFence';

export interface DroneWorldSystem {
  group: THREE.Group;
  setLayerVisibility: (vis: Partial<DroneLayerVisibility>) => void;
  setReflectionPassMode: (inPass: boolean) => void;
  setDepthPassMode: (inPass: boolean) => void;
  update: (
    timeSec: number,
    solar: SolarState,
    basemap: BasemapMode,
    cameraPos: THREE.Vector3,
  ) => void;
  projectDroneTags: (
    camera: THREE.Camera,
    viewportW: number,
    viewportH: number,
  ) => ProjectedDroneTag[];
  dispose: () => void;
}

function createVertiportTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;

  ctx.clearRect(0, 0, size, size);
  // Slate circular deck
  ctx.beginPath();
  ctx.arc(half, half, half - 8, 0, Math.PI * 2);
  ctx.fillStyle = '#1d2b38';
  ctx.fill();

  // Subtle architectural outer ring
  ctx.beginPath();
  ctx.arc(half, half, half - 18, 0, Math.PI * 2);
  ctx.strokeStyle = '#2dd4bf';
  ctx.lineWidth = 8;
  ctx.stroke();

  // Inner dashed ring
  ctx.save();
  ctx.setLineDash([12, 10]);
  ctx.beginPath();
  ctx.arc(half, half, half - 42, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(226, 245, 244, 0.45)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();

  // Crisp H mark
  ctx.fillStyle = '#f1f9f9';
  ctx.fillRect(half - 44, half - 52, 16, 104);
  ctx.fillRect(half + 28, half - 52, 16, 104);
  ctx.fillRect(half - 32, half - 9, 64, 18);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

interface DroneVisualRig {
  id: string;
  root: THREE.Group;
  bodyGroup: THREE.Group;
  rotors: THREE.Mesh[];
  strobeMat: THREE.MeshBasicMaterial;
  selectRing: THREE.Mesh;
  dropLine: THREE.Line;
  dropPositions: Float32Array;
  groundRing: THREE.Mesh;
  routeLine: THREE.Line;
  routeMat: THREE.LineBasicMaterial;
  trailLine: THREE.Line;
  trailPositions: Float32Array;
  trailColors: Float32Array;
  baseColor: THREE.Color;
}

function buildDroneMeshRig(
  colorHex: string,
  sharedGeos: {
    body: THREE.BufferGeometry;
    arm: THREE.BufferGeometry;
    motor: THREE.BufferGeometry;
    rotorDisc: THREE.BufferGeometry;
    gimbal: THREE.BufferGeometry;
    led: THREE.BufferGeometry;
    selectRing: THREE.BufferGeometry;
  },
  bodyMat: THREE.MeshStandardMaterial,
  rotorMat: THREE.MeshBasicMaterial,
  disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[],
): {
  bodyGroup: THREE.Group;
  rotors: THREE.Mesh[];
  strobeMat: THREE.MeshBasicMaterial;
  selectRing: THREE.Mesh;
} {
  const bodyGroup = new THREE.Group();
  bodyGroup.rotation.order = 'YXZ';
  const hull = new THREE.Mesh(sharedGeos.body, bodyMat);
  hull.castShadow = true;
  bodyGroup.add(hull);

  const accentMat = new THREE.MeshStandardMaterial({
    color: colorHex,
    emissive: colorHex,
    emissiveIntensity: 0.45,
    roughness: 0.35,
    metalness: 0.2,
  });
  const strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const redLedMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
  const greenLedMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
  const ringMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  disposables.push(accentMat, strobeMat, redLedMat, greenLedMat, ringMat);

  const canopy = new THREE.Mesh(sharedGeos.gimbal, accentMat);
  canopy.position.set(0, 0.38, 0);
  bodyGroup.add(canopy);

  const gimbal = new THREE.Mesh(sharedGeos.gimbal, bodyMat);
  gimbal.scale.set(0.65, 0.65, 0.75);
  gimbal.position.set(0, -0.42, -0.55);
  bodyGroup.add(gimbal);

  const armOffsets: [number, number, number][] = [
    [-1.45, 0.08, -1.45],
    [1.45, 0.08, -1.45],
    [-1.45, 0.08, 1.45],
    [1.45, 0.08, 1.45],
  ];
  const rotors: THREE.Mesh[] = [];
  armOffsets.forEach(([ax, ay, az], idx) => {
    const arm = new THREE.Mesh(sharedGeos.arm, bodyMat);
    arm.position.set(ax * 0.5, ay, az * 0.5);
    arm.rotation.y = Math.atan2(ax, az);
    bodyGroup.add(arm);

    const motor = new THREE.Mesh(sharedGeos.motor, bodyMat);
    motor.position.set(ax, ay + 0.16, az);
    bodyGroup.add(motor);

    const disc = new THREE.Mesh(sharedGeos.rotorDisc, rotorMat);
    disc.position.set(ax, ay + 0.34, az);
    bodyGroup.add(disc);
    rotors.push(disc);

    const led = new THREE.Mesh(
      sharedGeos.led,
      idx === 0 || idx === 2 ? redLedMat : greenLedMat,
    );
    led.position.set(ax * 1.04, ay - 0.08, az * 1.04);
    bodyGroup.add(led);
  });

  const tailStrobe = new THREE.Mesh(sharedGeos.led, strobeMat);
  tailStrobe.scale.setScalar(1.35);
  tailStrobe.position.set(0, 0.18, 1.35);
  bodyGroup.add(tailStrobe);

  const selectRing = new THREE.Mesh(sharedGeos.selectRing, ringMat);
  selectRing.rotation.x = -Math.PI / 2;
  selectRing.visible = false;
  bodyGroup.add(selectRing);

  return { bodyGroup, rotors, strobeMat, selectRing };
}

interface ZoneVisual {
  id: string;
  kind: 'nfz' | 'limit' | 'corridor';
  wallMat: THREE.MeshBasicMaterial;
  ringMat: THREE.LineBasicMaterial;
  baseWallOpacity: number;
  baseRingOpacity: number;
}

export function createDroneWorld(engine: DroneSimulationEngine): DroneWorldSystem {
  const group = new THREE.Group();
  group.name = 'drone_supervision_world';

  const dronesGroup = new THREE.Group();
  const routesGroup = new THREE.Group();
  const dropGroup = new THREE.Group();
  const zonesGroup = new THREE.Group();
  const vertiportsGroup = new THREE.Group();
  group.add(vertiportsGroup, zonesGroup, routesGroup, dropGroup, dronesGroup);

  const disposables: (THREE.BufferGeometry | THREE.Material | THREE.Texture)[] = [];
  const layers: DroneLayerVisibility = { ...DEFAULT_DRONE_LAYERS };

  const sharedGeos = {
    body: new THREE.BoxGeometry(1.15, 0.48, 1.85),
    arm: new THREE.BoxGeometry(0.18, 0.14, 2.05),
    motor: new THREE.CylinderGeometry(0.24, 0.28, 0.34, 8),
    rotorDisc: new THREE.CircleGeometry(0.95, 16),
    gimbal: new THREE.SphereGeometry(0.42, 10, 8),
    led: new THREE.SphereGeometry(0.16, 6, 6),
    selectRing: new THREE.RingGeometry(2.6, 3.2, 28),
    groundRing: new THREE.RingGeometry(2.8, 3.6, 24),
  };
  sharedGeos.rotorDisc.rotateX(-Math.PI / 2);
  sharedGeos.groundRing.rotateX(-Math.PI / 2);
  disposables.push(...Object.values(sharedGeos));

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x263442,
    roughness: 0.42,
    metalness: 0.55,
  });
  const rotorMat = new THREE.MeshBasicMaterial({
    color: 0xdce7f2,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  disposables.push(bodyMat, rotorMat);

  // 1. Build 3D drone rigs, vertical drop-lines, planned route corridors & fading flown trails
  const rigs: DroneVisualRig[] = [];
  const projectedTags: ProjectedDroneTag[] = [];

  for (const rt of engine.runtimes) {
    const baseColor = new THREE.Color(rt.def.colorHex);
    const { bodyGroup, rotors, strobeMat, selectRing } = buildDroneMeshRig(
      rt.def.colorHex,
      sharedGeos,
      bodyMat,
      rotorMat,
      disposables,
    );
    const root = new THREE.Group();
    root.name = `uav_${rt.def.id}`;
    root.add(bodyGroup);
    dronesGroup.add(root);

    // Vertical altitude drop-line to ground + ground footprint ring
    const dropPositions = new Float32Array(6);
    const dropGeo = new THREE.BufferGeometry();
    dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPositions, 3));
    const dropMat = new THREE.LineBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const dropLine = new THREE.Line(dropGeo, dropMat);
    dropLine.frustumCulled = false;
    dropGroup.add(dropLine);

    const groundRingMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const groundRing = new THREE.Mesh(sharedGeos.groundRing, groundRingMat);
    groundRing.position.y = 0.35;
    dropGroup.add(groundRing);

    // Planned 3D spline route line
    const routeGeo = new THREE.BufferGeometry().setFromPoints(rt.sampledPoints);
    const routeMat = new THREE.LineBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: rt.def.isRogue ? 0.55 : 0.30,
      depthWrite: false,
    });
    const routeLine = new THREE.Line(routeGeo, routeMat);
    routeLine.frustumCulled = false;
    routesGroup.add(routeLine);

    // Dynamic vertex-colored fading flown trail
    const trailPositions = new Float32Array(TRAIL_CAPACITY * 3);
    const trailColors = new Float32Array(TRAIL_CAPACITY * 3);
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
    trailGeo.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));
    const trailMat = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    trailLine.frustumCulled = false;
    routesGroup.add(trailLine);

    disposables.push(dropGeo, dropMat, groundRingMat, routeGeo, routeMat, trailGeo, trailMat);

    rigs.push({
      id: rt.def.id,
      root,
      bodyGroup,
      rotors,
      strobeMat,
      selectRing,
      dropLine,
      dropPositions,
      groundRing,
      routeLine,
      routeMat,
      trailLine,
      trailPositions,
      trailColors,
      baseColor,
    });

    projectedTags.push({
      id: rt.def.id,
      callsign: rt.def.callsign,
      altitudeM: Math.round(rt.position.y),
      missionKind: rt.def.missionKind,
      state: rt.state,
      colorHex: rt.def.colorHex,
      selected: false,
      x: 0,
      y: 0,
      visible: false,
    });
  }

  // 2. Build 3D semi-transparent Airspace Geofences (NFZ / Altitude Limit / Corridor)
  const zoneVisuals: ZoneVisual[] = [];
  const nfzFences: NfzFenceHandle[] = [];
  for (const z of AIRSPACE_ZONES) {
    if (z.kind === 'nfz' || z.kind === 'limit') {
      const fence = createAirspaceFence(z);
      zonesGroup.add(fence.group);
      nfzFences.push(fence);
      continue;
    }
    const col = new THREE.Color(z.colorHex);
    const wallH = 18;
    const baseWallOpacity = 0.032;
    const baseRingOpacity = 0.34;

    const wallGeo = new THREE.CylinderGeometry(z.radius, z.radius, wallH, 56, 1, true);
    const wallMat = new THREE.MeshBasicMaterial({
      color: col,
      transparent: true,
      opacity: baseWallOpacity,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const wall = new THREE.Mesh(wallGeo, wallMat);
    wall.position.set(z.x, wallH * 0.5 + 0.4, z.z);
    zonesGroup.add(wall);

    const ringPts: THREE.Vector3[] = [];
    for (let s = 0; s <= 64; s++) {
      const a = (s / 64) * Math.PI * 2;
      ringPts.push(new THREE.Vector3(Math.cos(a) * z.radius, 0, Math.sin(a) * z.radius));
    }
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    const ringMat = new THREE.LineBasicMaterial({
      color: col,
      transparent: true,
      opacity: baseRingOpacity,
      depthWrite: false,
    });
    const topRing = new THREE.Line(ringGeo, ringMat);
    topRing.position.set(z.x, wallH + 0.4, z.z);
    const botRing = new THREE.Line(ringGeo, ringMat);
    botRing.position.set(z.x, 0.8, z.z);
    zonesGroup.add(topRing, botRing);

    disposables.push(wallGeo, wallMat, ringGeo, ringMat);
    zoneVisuals.push({
      id: z.id,
      kind: z.kind,
      wallMat,
      ringMat,
      baseWallOpacity,
      baseRingOpacity,
    });
  }

  // 3. Build 4 Ground Landmark Vertiports (H-pad + outer pulse ring)
  const vpTex = createVertiportTexture();
  const vpGeo = new THREE.CircleGeometry(14.5, 28);
  vpGeo.rotateX(-Math.PI / 2);
  const vpMat = new THREE.MeshBasicMaterial({
    map: vpTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const vpHaloGeo = new THREE.RingGeometry(15.2, 17.4, 32);
  vpHaloGeo.rotateX(-Math.PI / 2);
  const vpHaloMat = new THREE.MeshBasicMaterial({
    color: 0x2dd4bf,
    transparent: true,
    opacity: 0.46,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  disposables.push(vpTex, vpGeo, vpMat, vpHaloGeo, vpHaloMat);

  const vpHalos: THREE.Mesh[] = [];
  for (const vp of VERTIPORTS) {
    const pad = new THREE.Mesh(vpGeo, vpMat);
    pad.position.set(vp.x, 0.34, vp.z);
    const halo = new THREE.Mesh(vpHaloGeo, vpHaloMat);
    halo.position.set(vp.x, 0.38, vp.z);
    vertiportsGroup.add(pad, halo);
    vpHalos.push(halo);
  }

  const projVec = new THREE.Vector3();
  const fadeBg = new THREE.Color();

  function syncLayerVis(): void {
    routesGroup.visible = layers.routes;
    zonesGroup.visible = layers.zones;
    vertiportsGroup.visible = layers.vertiports;
  }

  let savedRoutesVis = true;
  let savedZonesVis = true;
  let savedDropVis = true;
  let savedVpVis = true;

  return {
    group,
    setLayerVisibility(vis) {
      Object.assign(layers, vis);
      syncLayerVis();
    },
    setReflectionPassMode(inPass) {
      if (inPass) {
        savedRoutesVis = routesGroup.visible;
        savedZonesVis = zonesGroup.visible;
        savedDropVis = dropGroup.visible;
        savedVpVis = vertiportsGroup.visible;
        routesGroup.visible = false;
        zonesGroup.visible = false;
        dropGroup.visible = false;
        vertiportsGroup.visible = false;
      } else {
        routesGroup.visible = savedRoutesVis;
        zonesGroup.visible = savedZonesVis;
        dropGroup.visible = savedDropVis;
        vertiportsGroup.visible = savedVpVis;
      }
    },
    setDepthPassMode(inPass) {
      if (inPass) {
        savedRoutesVis = routesGroup.visible;
        savedZonesVis = zonesGroup.visible;
        savedDropVis = dropGroup.visible;
        routesGroup.visible = false;
        zonesGroup.visible = false;
        dropGroup.visible = false;
      } else {
        routesGroup.visible = savedRoutesVis;
        zonesGroup.visible = savedZonesVis;
        dropGroup.visible = savedDropVis;
      }
    },
    update(timeSec, solar, basemap, cameraPos) {
      const selectedId = engine.getSelectedDroneId();
      const rogueActive = engine.getRogueStatus() !== 'idle';
      const isDark = solar.isDarkTheme || basemap === 'dark';
      fadeBg.setHex(isDark ? 0x0c1926 : 0xeaf2f6);

      // Gentle breathing halo on vertiport landing pads
      const vpPulse = 1 + Math.sin(timeSec * 2.2) * 0.08;
      for (const h of vpHalos) h.scale.setScalar(vpPulse);
      vpHaloMat.opacity = (isDark ? 0.62 : 0.42) + Math.sin(timeSec * 2.2) * 0.14;

      // Counter-rotating NFZ fences ("禁止飞行": upper CW, lower CCW)
      for (const f of nfzFences) f.update(timeSec, isDark, rogueActive);

      // Airspace zone pulse (limit & corridor zones)
      for (const zv of zoneVisuals) {
        if (zv.kind === 'nfz' && rogueActive) {
          const p = 0.5 + 0.5 * Math.sin(timeSec * 5.6);
          zv.wallMat.opacity = 0.14 + p * 0.18;
          zv.ringMat.opacity = 0.72 + p * 0.28;
        } else {
          const darkBoost = isDark ? 1.35 : 1.0;
          zv.wallMat.opacity = zv.baseWallOpacity * darkBoost;
          zv.ringMat.opacity = Math.min(0.95, zv.baseRingOpacity * darkBoost);
        }
      }

      const strobeOn = Math.sin(timeSec * 11.0) > 0.45;

      for (let i = 0; i < engine.runtimes.length; i++) {
        const rt = engine.runtimes[i];
        const rig = rigs[i];
        const active = rt.active;
        const isSelected = selectedId === rt.def.id;

        rig.root.visible = active;
        rig.dropLine.visible = active;
        rig.groundRing.visible = active;
        rig.trailLine.visible = active;
        rig.routeLine.visible = active || !rt.def.isRogue;

        // Route emphasis: selected route shines crisply; unselected routes stay architectural & restrained
        if (selectedId) {
          rig.routeMat.opacity = isSelected ? 0.92 : isDark ? 0.22 : 0.18;
        } else {
          rig.routeMat.opacity = rt.def.isRogue ? 0.72 : isDark ? 0.52 : 0.44;
        }

        if (!active) continue;

        // Position + dynamic scale (crisp readability from panorama zoom down to close-up)
        rig.root.position.copy(rt.position);
        const camDist = cameraPos.distanceTo(rt.position);
        const dynScale = Math.max(1.35, Math.min(4.6, camDist * 0.0022));
        rig.root.scale.setScalar(dynScale);

        // Heading & forward flight pitch tilt
        const yawRad = (-rt.headingDeg * Math.PI) / 180;
        rig.bodyGroup.rotation.set(rt.speedMps > 2 ? -0.14 : 0, yawRad, 0);

        for (let r = 0; r < rig.rotors.length; r++) {
          rig.rotors[r].rotation.y = timeSec * (r % 2 === 0 ? 32 : -32);
        }
        rig.strobeMat.color.setHex(strobeOn ? 0xffffff : 0x556270);
        rig.selectRing.visible = isSelected || rt.def.isRogue === true;
        if (rig.selectRing.visible) {
          const s = 1 + Math.sin(timeSec * 4.5) * 0.12;
          rig.selectRing.scale.setScalar(s);
        }

        // Update vertical drop-line & ground footprint ring
        rig.dropPositions[0] = rt.position.x;
        rig.dropPositions[1] = rt.position.y - 1.5;
        rig.dropPositions[2] = rt.position.z;
        rig.dropPositions[3] = rt.position.x;
        rig.dropPositions[4] = 0.35;
        rig.dropPositions[5] = rt.position.z;
        (rig.dropLine.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

        rig.groundRing.position.set(rt.position.x, 0.36, rt.position.z);
        const gScale = Math.max(1.0, Math.min(2.6, camDist * 0.0014));
        rig.groundRing.scale.setScalar(gScale);

        // Update fading flown trail ribbon
        const len = rt.trail.length;
        rig.trailLine.geometry.setDrawRange(0, len);
        for (let k = 0; k < len; k++) {
          const pt = rt.trail[k];
          const t = len > 1 ? k / (len - 1) : 1;
          const fade = t * t;
          const idx3 = k * 3;
          rig.trailPositions[idx3] = pt.x;
          rig.trailPositions[idx3 + 1] = pt.y;
          rig.trailPositions[idx3 + 2] = pt.z;
          rig.trailColors[idx3] = fadeBg.r + (rig.baseColor.r - fadeBg.r) * fade;
          rig.trailColors[idx3 + 1] = fadeBg.g + (rig.baseColor.g - fadeBg.g) * fade;
          rig.trailColors[idx3 + 2] = fadeBg.b + (rig.baseColor.b - fadeBg.b) * fade;
        }
        (rig.trailLine.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        (rig.trailLine.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
      }
    },
    projectDroneTags(camera, viewportW, viewportH) {
      const selectedId = engine.getSelectedDroneId();
      for (let i = 0; i < engine.runtimes.length; i++) {
        const rt = engine.runtimes[i];
        const out = projectedTags[i];
        out.altitudeM = Math.round(rt.position.y);
        out.state = rt.state;
        out.selected = selectedId === rt.def.id;

        if (!rt.active || !layers.droneTags) {
          out.visible = false;
          continue;
        }
        projVec.set(rt.position.x, rt.position.y + 8, rt.position.z).project(camera);
        out.visible =
          projVec.z >= -1 &&
          projVec.z <= 1 &&
          projVec.x >= -1.04 &&
          projVec.x <= 1.04 &&
          projVec.y >= -1.04 &&
          projVec.y <= 1.04;
        out.x = (projVec.x * 0.5 + 0.5) * viewportW;
        out.y = (-projVec.y * 0.5 + 0.5) * viewportH;
      }
      return projectedTags;
    },
    dispose() {
      for (const f of nfzFences) f.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
