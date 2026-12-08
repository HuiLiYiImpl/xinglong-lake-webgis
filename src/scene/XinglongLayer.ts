import maplibregl from 'maplibre-gl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { lngLatToLocalXZ, syncThreeCamera } from '../geo/coords';
import { LANDMARK_PLACEMENTS } from '../geo/landmarks';
import {
  DEFAULT_ATMOSPHERE_SETTINGS,
  type AtmosphereSettings,
  type BasemapMode,
  type SolarState,
  type XinglongGeoBundle,
} from '../geo/types';
import type { DroneSimulationEngine } from '../drone/simulation';
import type { DroneLayerVisibility, ProjectedDroneTag } from '../drone/types';
import { AtmospherePipeline } from './atmospherePipeline';
import { createAtmosphereWorld, type AtmosphereWorldSystem } from './atmosphereWorld';
import { createBookstoreEcology, type BookstoreEcologySystem } from './bookstoreEcology';
import { createContextWorld, type ContextWorldSystem } from './contextWorld';
import { createDroneWorld, type DroneWorldSystem } from './droneWorld';
import { createMaterialRegistry, upgradeLandmarkMaterials, type MaterialRegistry } from './materials';
import { RealTimeRaytracePipeline } from './raytracePipeline';
import { ProceduralSkyEnv } from './skyEnv';
import { createArchitecturalTextureLibrary, type ArchitecturalTextureLibrary } from './textures';
import { createXinglongWater, WATER_LEVEL_Y, type DynamicWaterSystem } from './water';

export interface ProjectedLabel {
  id: string;
  name: string;
  presetId: string;
  x: number;
  y: number;
  visible: boolean;
}

export class XinglongThreeLayer implements maplibregl.CustomLayerInterface {
  readonly id = 'xinglong-3d-layer';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private glContext: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private fillLight: THREE.DirectionalLight;
  private lakeBounceLight: THREE.DirectionalLight;

  private skyEnv: ProceduralSkyEnv | null = null;
  private raytracePipeline: RealTimeRaytracePipeline | null = null;
  private atmospherePipeline: AtmospherePipeline | null = null;
  private atmosphereWorld: AtmosphereWorldSystem | null = null;
  private texLib: ArchitecturalTextureLibrary | null = null;
  private water: DynamicWaterSystem;
  private bookstoreEcology: BookstoreEcologySystem;
  private contextWorld: ContextWorldSystem | null = null;
  private droneEngine: DroneSimulationEngine | null = null;
  private droneWorld: DroneWorldSystem | null = null;
  private lastFrameTime = performance.now();
  private bundle: XinglongGeoBundle;
  private materials: MaterialRegistry;
  private landmarksGroup: THREE.Group;

  private solar: SolarState;
  private basemap: BasemapMode;
  private raytraceEnabled = true;
  private atmosphereSettings: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE_SETTINGS };
  private startTime = performance.now();
  private modelsLoaded = false;

  // On-demand 2048 shadow map caching + interaction throttling
  private shadowDirty = true;
  private shadowPendingSettle = false;
  private lastShadowTargetX = Number.NaN;
  private lastShadowTargetZ = Number.NaN;
  private lastShadowExtent = Number.NaN;
  private lastShadowTime = -1;

  // Frame-cadence caches for planar reflection & atmosphere depth passes
  private frameCounter = 0;
  private reflDirty = true;
  private reflPendingSettle = false;
  private depthDirty = true;
  private lastReflFrame = -100;
  private lastDepthFrame = -100;
  private lastCamX = Number.NaN;
  private lastCamY = Number.NaN;
  private lastCamZ = Number.NaN;
  private lastTargetX = Number.NaN;
  private lastTargetZ = Number.NaN;
  private lastBufW = 0;
  private lastBufH = 0;
  private cachedClientW = 0;
  private cachedClientH = 0;

  // Background-tab render pause & zero-allocation label projection buffers
  private visibilityBound = false;
  private readonly onVisibilityChange = () => {
    if (!document.hidden) {
      this.map?.triggerRepaint();
    }
  };
  private readonly onMapResize = () => {
    if (!this.map) return;
    const canvas = this.map.getCanvas();
    this.cachedClientW = canvas.clientWidth;
    this.cachedClientH = canvas.clientHeight;
    this.reflDirty = true;
    this.depthDirty = true;
  };
  private readonly projVec = new THREE.Vector3();
  private readonly projectedLabels: ProjectedLabel[] = [];

  private labelAnchors: {
    id: string;
    name: string;
    presetId: string;
    pos: THREE.Vector3;
  }[] = [];
  private onLabelsUpdate?: (labels: ProjectedLabel[]) => void;
  private onDroneTagsUpdate?: (tags: ProjectedDroneTag[]) => void;
  private onLandmarksLoaded?: () => void;

  constructor(
    bundle: XinglongGeoBundle,
    initialSolar: SolarState,
    initialBasemap: BasemapMode,
    onLabelsUpdate?: (labels: ProjectedLabel[]) => void,
    onLandmarksLoaded?: () => void,
    droneEngine?: DroneSimulationEngine,
    onDroneTagsUpdate?: (tags: ProjectedDroneTag[]) => void,
  ) {
    this.solar = initialSolar;
    this.basemap = initialBasemap;
    this.onLabelsUpdate = onLabelsUpdate;
    this.onLandmarksLoaded = onLandmarksLoaded;
    this.droneEngine = droneEngine ?? null;
    this.onDroneTagsUpdate = onDroneTagsUpdate;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera();

    // Primary Chengdu Sun DirectionalLight with dynamic camera-focused PCFSoft shadows (2048 balanced vs 4096)
    this.sunLight = new THREE.DirectionalLight(0xfff1dc, 2.4);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.radius = 2.4;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.03;
    this.sunLight.shadow.camera.near = 20;
    this.sunLight.shadow.camera.far = 3600;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Atmospheric sky/ground hemisphere bounce
    this.hemiLight = new THREE.HemisphereLight(0xb8d8f4, 0x6f7a78, 0.95);
    this.scene.add(this.hemiLight);

    // Subtle cool sky bounce opposite the sun so shadowed curtain walls stay readable
    this.fillLight = new THREE.DirectionalLight(0x88b4e6, 0.35);
    this.scene.add(this.fillLight);

    // Multi-bounce GI indirect lake-surface bounce light (illuminates overhanging eaves, bridges & glass undersides in Raytrace mode)
    this.lakeBounceLight = new THREE.DirectionalLight(0x6ac4be, 0.38);
    this.lakeBounceLight.position.set(0, -320, 0);
    this.scene.add(this.lakeBounceLight);
    this.scene.add(this.lakeBounceLight.target);

    this.bundle = bundle;
    this.materials = createMaterialRegistry();
    this.water = createXinglongWater(bundle);
    this.bookstoreEcology = createBookstoreEcology();
    this.landmarksGroup = new THREE.Group();
    this.landmarksGroup.name = 'forma_landmarks';

    this.scene.add(this.water.group);
    this.scene.add(this.bookstoreEcology.group);
    this.scene.add(this.landmarksGroup);

    // Precompute 3D label anchors for the minimalist landmark pills
    for (const item of LANDMARK_PLACEMENTS) {
      if (!item.labelName) continue;
      const [x, z] = lngLatToLocalXZ(item.lng, item.lat);
      this.labelAnchors.push({
        id: item.id,
        name: item.labelName,
        presetId: item.presetId,
        pos: new THREE.Vector3(x, (item.labelHeight ?? 20) + 4, z),
      });
      this.projectedLabels.push({
        id: item.id,
        name: item.labelName,
        presetId: item.presetId,
        x: 0,
        y: 0,
        visible: false,
      });
    }
  }

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    this.map = map;

    if (!this.renderer || this.glContext !== gl) {
      this.glContext = gl;
      this.renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      this.renderer.autoClear = false;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = this.solar.exposure;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.shadowDirty = true;

      if (!this.visibilityBound) {
        this.visibilityBound = true;
        document.addEventListener('visibilitychange', this.onVisibilityChange);
        map.on('resize', this.onMapResize);
      }
      const initCanvas = map.getCanvas();
      this.cachedClientW = initCanvas.clientWidth;
      this.cachedClientH = initCanvas.clientHeight;
      this.reflDirty = true;
      this.depthDirty = true;

      this.skyEnv?.dispose();
      this.skyEnv = new ProceduralSkyEnv(this.renderer);

      this.raytracePipeline?.dispose();
      this.raytracePipeline = new RealTimeRaytracePipeline(this.renderer);

      this.atmospherePipeline?.dispose();
      this.atmospherePipeline = new AtmospherePipeline(this.renderer);

      if (!this.atmosphereWorld) {
        this.atmosphereWorld = createAtmosphereWorld(this.bundle);
        this.scene.add(this.atmosphereWorld.group);
      }

      if (!this.texLib) {
        this.texLib = createArchitecturalTextureLibrary(this.renderer);
      }
      if (!this.contextWorld) {
        this.contextWorld = createContextWorld(this.bundle, this.texLib);
        this.scene.add(this.contextWorld.group);
      }
      if (!this.droneWorld && this.droneEngine) {
        this.droneWorld = createDroneWorld(this.droneEngine);
        this.scene.add(this.droneWorld.group);
      }
      this.contextWorld.setRaytraceMode(this.raytraceEnabled);
      this.water.setReflection(this.raytracePipeline.reflectionTexture, this.raytraceEnabled);
    }

    this.applySolarAndTheme(true);

    if (!this.modelsLoaded) {
      this.modelsLoaded = true;
      void this.loadAllLandmarks();
    }
  }

  private async loadAllLandmarks(): Promise<void> {
    const loader = new GLTFLoader();
    const envMap = this.scene.environment;

    await Promise.all(
      LANDMARK_PLACEMENTS.map(async (spec) => {
        try {
          const gltf = await loader.loadAsync(spec.modelUrl);
          const root = gltf.scene;
          root.name = `landmark_${spec.id}`;

          const [x, z] = lngLatToLocalXZ(spec.lng, spec.lat);
          // Bookstore sits right on waterline datum so its -1.08m glass plunges beneath WATER_LEVEL_Y
          const yElev = spec.id === 'bookstore' ? WATER_LEVEL_Y : spec.elevation;
          root.position.set(x, yElev, z);
          root.rotation.y = (spec.rotYDeg * Math.PI) / 180;

          upgradeLandmarkMaterials(root, this.materials, envMap, this.texLib);
          this.landmarksGroup.add(root);
        } catch (err) {
          console.error(`[Forma] Failed to load ${spec.modelUrl}:`, err);
        }
      }),
    );

    this.shadowDirty = true;
    this.reflDirty = true;
    this.depthDirty = true;
    this.applySolarAndTheme(false);
    this.onLandmarksLoaded?.();
    this.map?.triggerRepaint();
  }

  setSolar(solar: SolarState): void {
    this.solar = solar;
    this.shadowDirty = true;
    this.reflDirty = true;
    this.applySolarAndTheme(false);
    this.map?.triggerRepaint();
  }

  setBasemap(basemap: BasemapMode): void {
    this.basemap = basemap;
    this.shadowDirty = true;
    this.reflDirty = true;
    this.depthDirty = true;
    this.contextWorld?.updateTheme(this.solar, this.basemap);
    this.map?.triggerRepaint();
  }

  setRaytrace(enabled: boolean): void {
    if (this.raytraceEnabled === enabled) return;
    this.raytraceEnabled = enabled;
    this.shadowDirty = true;
    this.reflDirty = true;

    const targetSize = enabled ? 2048 : 1024;
    if (this.sunLight.shadow.mapSize.x !== targetSize) {
      this.sunLight.shadow.mapSize.set(targetSize, targetSize);
      this.sunLight.shadow.map?.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sunLight.shadow.radius = enabled ? 2.4 : 1.8;
    this.sunLight.shadow.bias = enabled ? -0.00035 : -0.00055;
    this.sunLight.shadow.normalBias = enabled ? 0.03 : 0.045;

    this.contextWorld?.setRaytraceMode(enabled);
    if (this.raytracePipeline) {
      this.water.setReflection(
        enabled ? this.raytracePipeline.reflectionTexture : this.raytracePipeline.fallbackTexture,
        enabled,
      );
    }
    this.applySolarAndTheme(false);
    this.map?.triggerRepaint();
  }

  setAtmosphere(partial: Partial<AtmosphereSettings>): void {
    const wasEnabled = this.atmosphereSettings.enabled;
    this.atmosphereSettings = { ...this.atmosphereSettings, ...partial };
    if (!wasEnabled && this.atmosphereSettings.enabled) {
      this.depthDirty = true;
    }
    this.map?.triggerRepaint();
  }

  getAtmosphere(): AtmosphereSettings {
    return { ...this.atmosphereSettings };
  }

  setDroneLayers(vis: Partial<DroneLayerVisibility>): void {
    this.droneWorld?.setLayerVisibility(vis);
    this.map?.triggerRepaint();
  }

  private applySolarAndTheme(forceEnv: boolean): void {
    const s = this.solar;
    const g = s.nightGlow;
    const goldenW = Math.max(0, 1 - Math.abs(s.altitudeDeg - 10) / 15) * (1 - g);

    this.sunLight.color.setRGB(...s.sunColor);
    this.sunLight.intensity = s.sunIntensity * (this.raytraceEnabled ? 1.06 : 1.0);

    this.hemiLight.color.setRGB(...s.hemiSkyColor);
    this.hemiLight.groundColor.setRGB(...s.hemiGroundColor);
    this.hemiLight.intensity = s.hemiIntensity;

    this.fillLight.position.set(-s.sunDir[0] * 800, 500, -s.sunDir[2] * 800);
    this.fillLight.color.setRGB(...s.skyHorizon);
    this.fillLight.intensity = (0.22 + (1 - g) * 0.25) * (this.raytraceEnabled ? 1.24 : 1.0);

    // Multi-bounce indirect lake/ground GI light active in Raytrace mode
    this.lakeBounceLight.position.set(-s.sunDir[0] * 260, -340, -s.sunDir[2] * 260);
    if (g > 0.35) {
      this.lakeBounceLight.color.setRGB(0.18, 0.44, 0.68);
    } else if (goldenW > 0.25) {
      this.lakeBounceLight.color.setRGB(
        0.42 + goldenW * 0.56,
        0.72 - goldenW * 0.14,
        0.68 - goldenW * 0.36,
      );
    } else {
      this.lakeBounceLight.color.setRGB(0.40, 0.76, 0.74);
    }
    this.lakeBounceLight.intensity = this.raytraceEnabled ? 0.36 * (1 - g * 0.55) + goldenW * 0.22 : 0.0;

    if (this.renderer) {
      this.renderer.toneMappingExposure = s.exposure * (this.raytraceEnabled ? 1.03 : 1.0);
    }

    if (this.skyEnv) {
      const env = this.skyEnv.update(s, forceEnv);
      this.scene.environment = env;
      this.materials.updateLighting(s, env, this.raytraceEnabled);
    }

    this.contextWorld?.updateTheme(s, this.basemap);
  }

  render(
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    args: maplibregl.CustomRenderMethodInput,
  ): void {
    if (!this.renderer || !this.map) return;

    // Keep Three.js viewport strictly locked to MapLibre's live GL framebuffer size without touching canvas.width
    const bufW = gl.drawingBufferWidth;
    const bufH = gl.drawingBufferHeight;
    if (bufW > 0 && bufH > 0) {
      this.renderer.setViewport(0, 0, bufW, bufH);
    }

    // MapLibre v5 passes { defaultProjectionData: { mainMatrix } }, v4 passes matrix array directly
    const matrix =
      (args as unknown as { defaultProjectionData?: { mainMatrix: Float64Array | number[] } })
        ?.defaultProjectionData?.mainMatrix ?? (args as unknown as ArrayLike<number>);
    if (!matrix) return;

    const { targetLocal, cameraDistance } = syncThreeCamera(this.map, matrix, this.camera);

    // Update animated emerald ripples, gliding lake sailboats, flowing traffic, drones & world mist/clouds
    const nowMs = performance.now();
    const dtSec = Math.min(0.05, Math.max(0, (nowMs - this.lastFrameTime) * 0.001));
    this.lastFrameTime = nowMs;
    const timeSec = (nowMs - this.startTime) * 0.001;
    const zoom = this.map.getZoom();
    const pitch = this.map.getPitch();
    this.frameCounter += 1;

    if (bufW !== this.lastBufW || bufH !== this.lastBufH) {
      this.lastBufW = bufW;
      this.lastBufH = bufH;
      this.reflDirty = true;
      this.depthDirty = true;
      const canvas = this.map.getCanvas();
      this.cachedClientW = canvas.clientWidth;
      this.cachedClientH = canvas.clientHeight;
    }

    const camMoved =
      !Number.isFinite(this.lastCamX) ||
      Math.abs(this.camera.position.x - this.lastCamX) > 0.08 ||
      Math.abs(this.camera.position.y - this.lastCamY) > 0.08 ||
      Math.abs(this.camera.position.z - this.lastCamZ) > 0.08 ||
      Math.abs(targetLocal.x - this.lastTargetX) > 0.08 ||
      Math.abs(targetLocal.z - this.lastTargetZ) > 0.08;
    this.lastCamX = this.camera.position.x;
    this.lastCamY = this.camera.position.y;
    this.lastCamZ = this.camera.position.z;
    this.lastTargetX = targetLocal.x;
    this.lastTargetZ = targetLocal.z;

    // Dynamic target-focused 2048 shadow frustum with on-demand caching + interaction throttling:
    // Re-renders immediately on state change or camera settle, throttled to ~9Hz during active pan/zoom,
    // and ~4.5Hz in close-up zoom (zoom >= 16.5) for moving cars/boats.
    const halfExtent = Math.max(130, Math.min(2200, cameraDistance * 0.72));
    const frustumMoved =
      !Number.isFinite(this.lastShadowTargetX) ||
      Math.hypot(targetLocal.x - this.lastShadowTargetX, targetLocal.z - this.lastShadowTargetZ) >
        Math.max(3.5, halfExtent * 0.012) ||
      Math.abs(halfExtent - this.lastShadowExtent) > Math.max(3.5, halfExtent * 0.016);
    const shadowElapsed = timeSec - this.lastShadowTime;
    const movingShadowDue = frustumMoved && shadowElapsed > 0.11;
    if (frustumMoved && !movingShadowDue) {
      this.shadowPendingSettle = true;
    }
    const settleShadowDue = !camMoved && this.shadowPendingSettle;
    const closeDynamicTick = !camMoved && zoom >= 16.5 && shadowElapsed > 0.22;

    if (this.shadowDirty || movingShadowDue || settleShadowDue || closeDynamicTick) {
      const sunDist = Math.max(700, halfExtent * 1.45);
      const [sx, sy, sz] = this.solar.sunDir;

      this.sunLight.target.position.set(targetLocal.x, 0, targetLocal.z);
      this.sunLight.position.set(
        targetLocal.x + sx * sunDist,
        Math.max(90, sy * sunDist),
        targetLocal.z + sz * sunDist,
      );
      this.sunLight.target.updateMatrixWorld();

      const sc = this.sunLight.shadow.camera;
      sc.left = -halfExtent;
      sc.right = halfExtent;
      sc.top = halfExtent;
      sc.bottom = -halfExtent;
      sc.near = Math.max(20, sunDist - halfExtent * 1.8);
      sc.far = sunDist + halfExtent * 2.2;
      sc.updateProjectionMatrix();

      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
      this.shadowPendingSettle = false;
      this.lastShadowTargetX = targetLocal.x;
      this.lastShadowTargetZ = targetLocal.z;
      this.lastShadowExtent = halfExtent;
      this.lastShadowTime = timeSec;
    }

    this.water.update(timeSec, this.solar, this.camera.position);
    this.bookstoreEcology.update(timeSec, this.solar, this.camera.position);
    this.contextWorld?.updateAnimation(timeSec);
    if (this.droneEngine && this.droneWorld) {
      this.droneEngine.step(dtSec);
      this.droneWorld.update(timeSec, this.solar, this.basemap, this.camera.position);
    }
    this.atmosphereWorld?.update(
      timeSec,
      this.solar,
      this.basemap,
      this.camera.position,
      zoom,
      this.atmosphereSettings,
    );

    // Pass 1 (Raytrace Mode): Real-Time 3D Planar Water Mirror Reflection across y = WATER_LEVEL_Y
    // Cadence optimization: every 2nd frame while dragging (with immediate snap on settle),
    // every 4th frame when camera is stationary (~75% GPU savings on idle views!).
    if (this.raytraceEnabled && this.raytracePipeline && bufW > 0 && bufH > 0) {
      const sinceRefl = this.frameCounter - this.lastReflFrame;
      const shouldUpdateRefl =
        this.reflDirty ||
        (!camMoved && this.reflPendingSettle) ||
        (camMoved ? sinceRefl >= 2 : sinceRefl >= 4);

      if (shouldUpdateRefl) {
        this.raytracePipeline.renderPlanarReflection(
          this.renderer,
          gl,
          this.scene,
          this.camera,
          WATER_LEVEL_Y,
          bufW,
          bufH,
          () => {
            this.water.group.visible = false;
            this.bookstoreEcology.setReflectionPassMode(true);
            this.contextWorld?.setReflectionPassMode(true);
            this.atmosphereWorld?.setReflectionPassMode(true);
            this.droneWorld?.setReflectionPassMode(true);
          },
          () => {
            this.water.group.visible = true;
            this.bookstoreEcology.setReflectionPassMode(false);
            this.contextWorld?.setReflectionPassMode(false);
            this.atmosphereWorld?.setReflectionPassMode(false);
            this.droneWorld?.setReflectionPassMode(false);
          },
        );
        this.reflDirty = false;
        this.reflPendingSettle = false;
        this.lastReflFrame = this.frameCounter;
      } else if (camMoved) {
        this.reflPendingSettle = true;
      }
      this.water.setReflection(this.raytracePipeline.reflectionTexture, true);
    }

    // Pass 2: Main 3D scene cleanly into shared MapLibre WebGL context without wiping basemap tiles
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);

    // Pass 3 (Raytrace Mode at Golden Sunset / Blue Hour / Night): Selective Quarter-Res HDR Additive Bloom
    // Keep tree canopies visible to occlude greenway lights & windows behind trees, skip dark shrubs/trunks/turf!
    if (this.raytraceEnabled && this.raytracePipeline && bufW > 0 && bufH > 0) {
      const g = this.solar.nightGlow;
      const goldenW = Math.max(0, 1 - Math.abs(this.solar.altitudeDeg - 10) / 14) * (1 - g);
      const bloomIntensity = Math.min(0.42, g * 0.38 + goldenW * 0.18);
      if (bloomIntensity > 0.04) {
        const threshold = g > 0.25 ? 0.96 : 1.24;
        let prevAtmoVis = false;
        this.raytracePipeline.renderSelectiveBloom(
          this.renderer,
          gl,
          this.scene,
          this.camera,
          bufW,
          bufH,
          threshold,
          bloomIntensity,
          () => {
            this.water.group.visible = false;
            this.contextWorld?.setBloomPassMode(true);
            if (this.atmosphereWorld) {
              prevAtmoVis = this.atmosphereWorld.group.visible;
              this.atmosphereWorld.group.visible = false;
            }
          },
          () => {
            this.water.group.visible = true;
            this.contextWorld?.setBloomPassMode(false);
            if (this.atmosphereWorld) {
              this.atmosphereWorld.group.visible = prevAtmoVis;
            }
          },
        );
      }
    }

    // Pass 4 (Decoupled from Raytrace): Unified Low-Res Atmospheric Fog, Dual-Mode Tyndall & Depth-Aware DoF
    // Reuse static 3D depthRT when camera is stationary (refresh every 12 frames or immediately on move/change)
    if (this.atmosphereSettings.enabled && this.atmospherePipeline && bufW > 0 && bufH > 0) {
      const needDepth =
        this.depthDirty || camMoved || this.frameCounter - this.lastDepthFrame >= 12;
      let prevAtmoVis = false;
      this.atmospherePipeline.render(
        this.renderer,
        gl,
        this.scene,
        this.camera,
        bufW,
        bufH,
        {
          timeSec,
          solar: this.solar,
          basemap: this.basemap,
          zoom,
          pitch,
          focusDistance: cameraDistance,
          settings: this.atmosphereSettings,
          skipDepthRender: !needDepth,
        },
        () => {
          this.water.group.visible = false;
          this.contextWorld?.setDepthPassMode(true);
          this.droneWorld?.setDepthPassMode(true);
          if (this.atmosphereWorld) {
            prevAtmoVis = this.atmosphereWorld.group.visible;
            this.atmosphereWorld.group.visible = false;
          }
        },
        () => {
          this.water.group.visible = true;
          this.contextWorld?.setDepthPassMode(false);
          this.droneWorld?.setDepthPassMode(false);
          if (this.atmosphereWorld) {
            this.atmosphereWorld.group.visible = prevAtmoVis;
          }
        },
      );
      if (needDepth) {
        this.depthDirty = false;
        this.lastDepthFrame = this.frameCounter;
      }
    }

    // Project minimalist 3D landmark name tags & drone tags using cached viewport size (zero layout reads!)
    const viewW = this.cachedClientW || this.map.getCanvas().clientWidth;
    const viewH = this.cachedClientH || this.map.getCanvas().clientHeight;
    if (this.onLabelsUpdate) {
      for (let i = 0; i < this.labelAnchors.length; i++) {
        const a = this.labelAnchors[i];
        const out = this.projectedLabels[i];
        this.projVec.copy(a.pos).project(this.camera);
        out.visible =
          this.projVec.z >= -1 &&
          this.projVec.z <= 1 &&
          this.projVec.x >= -1.05 &&
          this.projVec.x <= 1.05 &&
          this.projVec.y >= -1.05 &&
          this.projVec.y <= 1.05;
        out.x = (this.projVec.x * 0.5 + 0.5) * viewW;
        out.y = (-this.projVec.y * 0.5 + 0.5) * viewH;
      }
      this.onLabelsUpdate(this.projectedLabels);
    }

    if (this.droneWorld && this.onDroneTagsUpdate) {
      const tags = this.droneWorld.projectDroneTags(this.camera, viewW, viewH);
      this.onDroneTagsUpdate(tags);
    }

    // Continuous smooth animation when tab is visible; pause GPU work automatically in background tabs
    if (!document.hidden) {
      this.map.triggerRepaint();
    }
  }

  onRemove(): void {
    // Keep scene & loaded GLBs warm across basemap setStyle swaps; full cleanup via destroy()
  }

  destroy(): void {
    if (this.visibilityBound) {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
      this.map?.off('resize', this.onMapResize);
      this.visibilityBound = false;
    }
    this.skyEnv?.dispose();
    this.raytracePipeline?.dispose();
    this.atmospherePipeline?.dispose();
    this.atmosphereWorld?.dispose();
    this.texLib?.dispose();
    this.water.dispose();
    this.bookstoreEcology.dispose();
    this.contextWorld?.dispose();
    this.droneWorld?.dispose();
    this.renderer?.dispose();
  }
}
