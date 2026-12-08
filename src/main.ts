import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import maplibregl from 'maplibre-gl';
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
import { createMinimalHud } from './ui/hud';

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
    canvasContextAttributes: { antialias: true },
    attributionControl: { compact: true },
  });

  const hudRoot = document.getElementById('hud-root')!;
  const labelsLayer = document.getElementById('labels-layer')!;

  const hud = createMinimalHud(hudRoot, labelsLayer, currentHours, currentBasemap, {
    onSelectPreset(presetId) {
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
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom());
      syncBasemapSolarTint(map, currentBasemap, currentSolar);

      // Auto-sync vector basemap between daytime Positron and twilight/night Dark seamlessly
      // (Preserves Satellite mode if the user explicitly selected Esri satellite imagery)
      if (!currentSolar.isDarkTheme && currentBasemap === 'dark') {
        currentBasemap = 'positron';
        hud.setBasemap('positron');
        threeLayer.setBasemap('positron');
        map.setStyle(getBasemapStyle('positron'), { diff: false });
      } else if (currentSolar.isDarkTheme && currentBasemap === 'positron') {
        currentBasemap = 'dark';
        hud.setBasemap('dark');
        threeLayer.setBasemap('dark');
        map.setStyle(getBasemapStyle('dark'), { diff: false });
      }
      hud.setDarkTheme(currentBasemap === 'dark' || currentSolar.isDarkTheme);
    },
    onBasemapChange(mode) {
      if (mode === currentBasemap) return;
      currentBasemap = mode;
      threeLayer.setBasemap(mode);
      hud.setDarkTheme(mode === 'dark' || currentSolar.isDarkTheme);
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
  });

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
    (labels) => hud.updateLabels(labels),
    () => {
      modelsReady = true;
      tryReveal();
    },
  );

  hud.setDarkTheme(currentSolar.isDarkTheme);

  const mountSceneOnStyle = () => {
    enhanceBasemapLayers(map, currentBasemap, geoBundle.exclusions);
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
      const p = CAMERA_PRESETS.find((item) => item.id === id);
      if (p) {
        hud.setActivePreset(id);
        map.jumpTo({ center: p.center, zoom: p.zoom, pitch: p.pitch, bearing: p.bearing });
      }
    },
    setCamera: (opts: {
      center?: [number, number];
      zoom?: number;
      pitch?: number;
      bearing?: number;
    }) => {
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
      hud.setHours(h);
      threeLayer.setSolar(currentSolar);
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom(), true);
      syncBasemapSolarTint(map, currentBasemap, currentSolar, true);
      hud.setDarkTheme(currentBasemap === 'dark' || currentSolar.isDarkTheme);
    },
    setBasemap: (m: BasemapMode) => {
      currentBasemap = m;
      hud.setBasemap(m);
      threeLayer.setBasemap(m);
      hud.setDarkTheme(m === 'dark' || currentSolar.isDarkTheme);
      map.setStyle(getBasemapStyle(m), { diff: false });
    },
    setRaytrace: (enabled: boolean) => {
      hud.setRaytrace(enabled);
      threeLayer.setRaytrace(enabled);
    },
    setAtmosphere: (partial: Partial<AtmosphereSettings>) => {
      currentAtmosphere = { ...currentAtmosphere, ...partial };
      hud.setAtmosphere(currentAtmosphere);
      threeLayer.setAtmosphere(currentAtmosphere);
      applyMapAtmosphere(map, currentSolar, currentBasemap, currentAtmosphere, map.getZoom(), true);
    },
    getAtmosphere: () => ({ ...currentAtmosphere }),
  };
}

void bootstrap();
