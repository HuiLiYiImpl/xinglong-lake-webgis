import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import './ui/dashboard.css';
import maplibregl from 'maplibre-gl';
import { DroneSimulationEngine } from './drone/simulation';
import { localXZToLngLat } from './geo/coords';
import { CAMERA_PRESETS } from './geo/landmarks';
import {
  DEFAULT_ATMOSPHERE_SETTINGS,
  type AtmosphereSettings,
  type BasemapMode,
  type SolarState,
  type XinglongGeoBundle,
} from './geo/types';
import { computeChengduSolar } from './lighting/solar';
import { enhanceBasemapLayers, getBasemapStyle, syncBasemapSolarTint } from './map/basemaps';
import { XinglongThreeLayer } from './scene/XinglongLayer';
import { createDroneDashboard } from './ui/dashboard';
import { createSceneDock } from './ui/sceneDock';

function rgbToHex([r, g, b]: [number, number, number]): string {
  const c = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

let lastSkyKey = '';

function applyMapAtmosphere(
  map: maplibregl.Map,
  solar: SolarState,
  basemap: BasemapMode,
  atmosphere: AtmosphereSettings,
  zoom: number,
  force = false,
): void {
  const zBucket = Math.round(zoom * 6);
  const key = `${solar.hours.toFixed(2)}|${basemap}|${atmosphere.enabled ? 1 : 0}|${atmosphere.fogIntensity.toFixed(2)}|${zBucket}`;
  if (!force && key === lastSkyKey) return;
  lastSkyKey = key;

  const highAltW = smoothstep(17.2, 14.8, zoom);
  const fogScale = atmosphere.enabled ? Math.min(1.35, atmosphere.fogIntensity) : 0;
  const goldenW = Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 15) * (1 - solar.nightGlow);

  // Enrich horizon & distant fog tint so MapLibre sky seamlessly marries with our 3D aerial haze
  let horizonRgb: [number, number, number] = [...solar.skyHorizon];
  let fogRgb: [number, number, number] = [...solar.skyHorizon];

  if (atmosphere.enabled) {
    if (goldenW > 0.1) {
      horizonRgb = mixRgb(horizonRgb, [1.0, 0.72, 0.48], goldenW * 0.34);
      fogRgb = mixRgb(fogRgb, [0.96, 0.68, 0.46], goldenW * 0.40);
    } else if (solar.nightGlow > 0.45) {
      fogRgb = mixRgb(fogRgb, [0.09, 0.14, 0.24], 0.45);
    } else if (basemap === 'positron') {
      fogRgb = mixRgb(fogRgb, [0.85, 0.91, 0.95], 0.36);
    } else if (basemap === 'satellite') {
      fogRgb = mixRgb(fogRgb, [0.72, 0.84, 0.93], 0.28);
    } else if (basemap === 'dark') {
      fogRgb = mixRgb(fogRgb, [0.12, 0.18, 0.28], 0.55);
    }
  }

  const skyHorizonBlend = atmosphere.enabled
    ? Math.min(0.84, 0.52 + 0.16 * highAltW * Math.min(1.0, fogScale))
    : 0.52;
  const horizonFogBlend = atmosphere.enabled
    ? Math.min(0.92, 0.70 + 0.18 * highAltW * Math.min(1.0, fogScale))
    : 0.72;
  const baseGroundBlend = solar.isDarkTheme ? 0.55 : 0.75;
  const fogGroundBlend = atmosphere.enabled
    ? Math.max(0.28, baseGroundBlend - 0.26 * highAltW * Math.min(1.15, fogScale))
    : baseGroundBlend;

  try {
    map.setSky({
      'sky-color': rgbToHex(solar.skyZenith),
      'horizon-color': rgbToHex(horizonRgb),
      'fog-color': rgbToHex(fogRgb),
      'sky-horizon-blend': skyHorizonBlend,
      'horizon-fog-blend': horizonFogBlend,
      'fog-ground-blend': fogGroundBlend,
    });
  } catch {
    // Ignore if style hasn't finished initializing sky
  }
}

async function bootstrap(): Promise<void> {
  // Default first-screen setup: 15:30 Chengdu warm afternoon sun + OpenFreeMap Positron matte white
  let currentHours = 15.5;
  let currentBasemap: BasemapMode = 'positron';
  let currentSolar = computeChengduSolar(currentHours);
  let currentAtmosphere: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE_SETTINGS };

  const mapContainer = document.getElementById('map')!;
  mapContainer.classList.add('is-loading');

  const geoBundle: XinglongGeoBundle = await (await fetch('./geo/xinglong.json')).json();

  const initialCam = CAMERA_PRESETS[0];
  const map = new maplibregl.Map({
    container: 'map',
    style: getBasemapStyle(currentBasemap),
    center: initialCam.center,
    zoom: initialCam.zoom,
    pitch: initialCam.pitch,
    bearing: initialCam.bearing,
    maxPitch: 80,
    minZoom: 12.6,
    maxZoom: 20.5,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
    canvasContextAttributes: { antialias: true },
    attributionControl: { compact: true },
  });

  const hudRoot = document.getElementById('hud-root')!;
  const labelsLayer = document.getElementById('labels-layer')!;
  const dashboardRoot = document.getElementById('dashboard-root')!;

  const droneEngine = new DroneSimulationEngine();
  let trackingDroneId: string | null = null;
  let lastTrackFrameMs = performance.now();
  let followCamRafId = 0;

  const stopTracking = () => {
    if (!trackingDroneId) return;
    trackingDroneId = null;
    if (followCamRafId) {
      cancelAnimationFrame(followCamRafId);
      followCamRafId = 0;
    }
    syncDashboard();
  };

  const startFollowCam = (droneId: string) => {
    trackingDroneId = droneId;
    lastTrackFrameMs = performance.now();
    if (!followCamRafId) {
      followCamRafId = requestAnimationFrame(stepFollowCam);
    }
    syncDashboard();
  };

  const flyToXZ = (xz: [number, number], zoom = 16.3, duration = 1200) => {
    stopTracking();
    const [lng, lat] = localXZToLngLat(xz[0], xz[1]);
    map.flyTo({
      center: [lng, lat],
      zoom: Math.max(map.getZoom(), zoom),
      pitch: Math.max(map.getPitch(), 58),
      duration,
      essential: true,
      curve: 1.25,
    });
  };

  const focusDrone = (droneId: string, enableTrack = false) => {
    const pos = droneEngine.getDronePosition(droneId);
    if (!pos) return;
    const [lng, lat] = localXZToLngLat(pos[0], pos[2]);
    trackingDroneId = null;
    map.flyTo({
      center: [lng, lat],
      zoom: Math.max(16.15, Math.min(17.2, map.getZoom() < 15.8 ? 16.35 : map.getZoom())),
      pitch: 60,
      duration: 1050,
      essential: true,
      curve: 1.2,
    });
    if (enableTrack) {
      map.once('moveend', () => {
        if (droneEngine.getSelectedDroneId() === droneId) {
          startFollowCam(droneId);
        }
      });
    }
  };

  const dock = createSceneDock(hudRoot, labelsLayer, currentHours, currentBasemap, {
    onSelectPreset(presetId) {
      stopTracking();
      const p = CAMERA_PRESETS.find((item) => item.id === presetId);
      if (!p) return;
      map.flyTo({
        center: p.center,
        zoom: p.zoom,
        pitch: p.pitch,
        bearing: p.bearing,
        duration: p.duration ?? 1800,
        essential: true,
        curve: 1.35,
      });
    },
    onTimeChange(hours) {
      currentHours = hours;
      currentSolar = computeChengduSolar(hours);
      threeLayer.setSolar(currentSolar);
      dashboard.setCurrentHour(hours);
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom());
      syncBasemapSolarTint(map, currentBasemap, currentSolar);

      // Auto-sync vector basemap between daytime Positron and twilight/night Dark seamlessly
      // (Preserves Satellite mode if the user explicitly selected Esri satellite imagery)
      if (!currentSolar.isDarkTheme && currentBasemap === 'dark') {
        currentBasemap = 'positron';
        dock.setBasemap('positron');
        threeLayer.setBasemap('positron');
        map.setStyle(getBasemapStyle('positron'), { diff: false });
      } else if (currentSolar.isDarkTheme && currentBasemap === 'positron') {
        currentBasemap = 'dark';
        dock.setBasemap('dark');
        threeLayer.setBasemap('dark');
        map.setStyle(getBasemapStyle('dark'), { diff: false });
      }
      dock.setDarkTheme(currentBasemap === 'dark' || currentSolar.isDarkTheme);
    },
    onBasemapChange(mode) {
      if (mode === currentBasemap) return;
      currentBasemap = mode;
      threeLayer.setBasemap(mode);
      dock.setDarkTheme(mode === 'dark' || currentSolar.isDarkTheme);
      map.setStyle(getBasemapStyle(mode), { diff: false });
    },
    onToggleRaytrace(enabled) {
      threeLayer.setRaytrace(enabled);
    },
    onAtmosphereChange(settings) {
      currentAtmosphere = { ...settings };
      threeLayer.setAtmosphere(currentAtmosphere);
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom(), true);
    },
    onToggleLabels() {
      map.triggerRepaint();
    },
    onDroneLayersChange(layers) {
      threeLayer.setDroneLayers(layers);
    },
    onSpeedChange(speed) {
      droneEngine.setSpeed(speed);
      syncDashboard();
    },
    onTogglePureMode(pure) {
      dashboard.setCollapsed(pure);
    },
    onClickDroneTag(droneId) {
      droneEngine.selectDrone(droneId);
      focusDrone(droneId, false);
      syncDashboard();
    },
    onEscapeClear() {
      stopTracking();
      droneEngine.selectDrone(null);
      syncDashboard();
    },
    onZoomIn() {
      map.zoomIn({ duration: 280 });
    },
    onZoomOut() {
      map.zoomOut({ duration: 280 });
    },
    onResetNorth() {
      map.easeTo({ bearing: 0, duration: 500 });
    },
    onToggle3D() {
      const nextPitch = map.getPitch() > 15 ? 0 : 58;
      map.easeTo({ pitch: nextPitch, duration: 520 });
    },
    onToggleFullscreen() {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.();
      } else {
        void document.exitFullscreen?.();
      }
    },
  });

  const dashboard = createDroneDashboard(dashboardRoot, currentHours, {
    onSelectDrone(droneId, shouldFocus) {
      droneEngine.selectDrone(droneId);
      if (!droneId) {
        stopTracking();
      } else if (shouldFocus) {
        focusDrone(droneId, false);
      }
      syncDashboard();
    },
    onToggleTrackDrone(droneId) {
      if (trackingDroneId === droneId) {
        stopTracking();
      } else {
        droneEngine.selectDrone(droneId);
        focusDrone(droneId, true);
        syncDashboard();
      }
    },
    onFocusDrone(droneId) {
      focusDrone(droneId, false);
    },
    onTriggerRTH(droneId) {
      droneEngine.triggerRTH(droneId);
      syncDashboard();
    },
    onTriggerRogueDrill() {
      droneEngine.triggerRogueDrill();
      flyToXZ([-820, 220], 15.6, 1200);
      syncDashboard();
    },
    onDispatchIntercept() {
      droneEngine.dispatchIntercept();
      syncDashboard();
    },
    onClearRogueDrill() {
      stopTracking();
      droneEngine.clearRogueDrill();
      syncDashboard();
    },
    onFocusXZ(xz, zoom) {
      flyToXZ(xz, zoom ?? 16.4, 1200);
    },
    onToggleCollapsed(collapsed) {
      dock.setPureMode(collapsed);
    },
  });

  function syncDashboard(): void {
    if (trackingDroneId && !droneEngine.getDronePosition(trackingDroneId)) {
      trackingDroneId = null;
    }
    dashboard.update(droneEngine.getSnapshot(), trackingDroneId);
  }

  // On-demand Follow-Cam loop (runs rAF ONLY while actively tracking a drone) & 2Hz telemetry refresh
  const stepFollowCam = () => {
    followCamRafId = 0;
    if (!trackingDroneId) return;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTrackFrameMs) * 0.001));
    lastTrackFrameMs = now;
    if (!document.hidden) {
      const pos = droneEngine.getDronePosition(trackingDroneId);
      if (pos) {
        const [tx, ty] = localXZToLngLat(pos[0], pos[2]);
        const cur = map.getCenter();
        const k = 1 - Math.exp(-dt * 4.5);
        map.jumpTo({ center: [cur.lng + (tx - cur.lng) * k, cur.lat + (ty - cur.lat) * k] });
      } else {
        trackingDroneId = null;
        return;
      }
    }
    followCamRafId = requestAnimationFrame(stepFollowCam);
  };
  window.setInterval(() => {
    if (!document.hidden) syncDashboard();
  }, 400);
  syncDashboard();

  map.on('dragstart', stopTracking);
  map.on('wheel', stopTracking);
  map.on('touchstart', stopTracking);
  map.on('rotate', () => dock.setBearing(map.getBearing()));
  map.on('pitch', () => dock.setIs3D(map.getPitch() > 15));
  dock.setBearing(map.getBearing());
  dock.setIs3D(map.getPitch() > 15);

  let styleReady = false;
  let modelsReady = false;
  const revealMapCanvas = () => {
    mapContainer.classList.remove('is-loading');
  };
  const tryReveal = () => {
    if (styleReady && modelsReady) {
      requestAnimationFrame(revealMapCanvas);
    }
  };
  // Safety timer guarantees first screen never stays hidden on slow tile networks
  window.setTimeout(revealMapCanvas, 1600);

  const threeLayer = new XinglongThreeLayer(
    geoBundle,
    currentSolar,
    currentBasemap,
    (labels) => dock.updateLabels(labels),
    () => {
      modelsReady = true;
      tryReveal();
    },
    droneEngine,
    (tags) => dock.updateDroneTags(tags),
  );

  dock.setDarkTheme(currentSolar.isDarkTheme);

  const mountSceneOnStyle = () => {
    enhanceBasemapLayers(map, currentBasemap, geoBundle.exclusions, geoBundle.lake);
    if (!map.getLayer(threeLayer.id)) {
      map.addLayer(threeLayer);
    }
    applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom(), true);
    syncBasemapSolarTint(map, currentBasemap, currentSolar, true);
    threeLayer.setBasemap(currentBasemap);
    threeLayer.setSolar(currentSolar);
    threeLayer.setAtmosphere(currentAtmosphere);
    styleReady = true;
    tryReveal();
  };

  map.on('style.load', mountSceneOnStyle);
  map.on('styledata', () => {
    if (!map.getLayer(threeLayer.id) && map.isStyleLoaded()) {
      mountSceneOnStyle();
    }
  });
  map.on('zoom', () => {
    if (map.isStyleLoaded()) {
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom());
    }
  });

  // Expose minimal debug handle on window for automated verification
  (window as unknown as Record<string, unknown>).__xinglong = {
    map,
    flyTo: (id: string) => {
      stopTracking();
      const p = CAMERA_PRESETS.find((item) => item.id === id);
      if (p) {
        dock.setActivePreset(id);
        map.jumpTo({ center: p.center, zoom: p.zoom, pitch: p.pitch, bearing: p.bearing });
      }
    },
    setCamera: (opts: {
      center?: [number, number];
      zoom?: number;
      pitch?: number;
      bearing?: number;
    }) => {
      stopTracking();
      map.jumpTo({
        center: opts.center ?? map.getCenter(),
        zoom: opts.zoom ?? map.getZoom(),
        pitch: opts.pitch ?? map.getPitch(),
        bearing: opts.bearing ?? map.getBearing(),
      });
    },
    setTime: (h: number) => {
      currentHours = h;
      currentSolar = computeChengduSolar(h);
      dock.setHours(h);
      dashboard.setCurrentHour(h);
      threeLayer.setSolar(currentSolar);
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom(), true);
      syncBasemapSolarTint(map, currentBasemap, currentSolar, true);
      dock.setDarkTheme(currentBasemap === 'dark' || currentSolar.isDarkTheme);
    },
    setBasemap: (m: BasemapMode) => {
      currentBasemap = m;
      dock.setBasemap(m);
      threeLayer.setBasemap(m);
      dock.setDarkTheme(m === 'dark' || currentSolar.isDarkTheme);
      map.setStyle(getBasemapStyle(m), { diff: false });
    },
    setRaytrace: (enabled: boolean) => {
      dock.setRaytrace(enabled);
      threeLayer.setRaytrace(enabled);
    },
    setAtmosphere: (partial: Partial<AtmosphereSettings>) => {
      currentAtmosphere = { ...currentAtmosphere, ...partial };
      dock.setAtmosphere(currentAtmosphere);
      threeLayer.setAtmosphere(currentAtmosphere);
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom(), true);
    },
    getAtmosphere: () => ({ ...currentAtmosphere }),
    selectDrone: (id: string | null) => {
      droneEngine.selectDrone(id);
      if (id) focusDrone(id, false);
      syncDashboard();
    },
    triggerRogueDrill: () => {
      droneEngine.triggerRogueDrill();
      syncDashboard();
    },
    dispatchIntercept: () => {
      droneEngine.dispatchIntercept();
      syncDashboard();
    },
    clearRogueDrill: () => {
      droneEngine.clearRogueDrill();
      syncDashboard();
    },
    triggerRTH: (id: string) => {
      droneEngine.triggerRTH(id);
      syncDashboard();
    },
  };
}

void bootstrap();
