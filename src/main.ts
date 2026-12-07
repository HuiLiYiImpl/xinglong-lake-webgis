import 'maplibre-gl/dist/maplibre-gl.css';
import './style.css';
import maplibregl from 'maplibre-gl';
import { CAMERA_PRESETS } from './geo/landmarks';
import type { BasemapMode, SolarState, XinglongGeoBundle } from './geo/types';
import { computeChengduSolar } from './lighting/solar';
import { enhanceBasemapLayers, getBasemapStyle } from './map/basemaps';
import { XinglongThreeLayer } from './scene/XinglongLayer';
import { createMinimalHud } from './ui/hud';

function rgbToHex([r, g, b]: [number, number, number]): string {
  const c = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function applyMapAtmosphere(map: maplibregl.Map, solar: SolarState): void {
  try {
    map.setSky({
      'sky-color': rgbToHex(solar.skyZenith),
      'horizon-color': rgbToHex(solar.skyHorizon),
      'fog-color': rgbToHex(solar.skyHorizon),
      'sky-horizon-blend': 0.52,
      'horizon-fog-blend': 0.72,
      'fog-ground-blend': solar.isDarkTheme ? 0.55 : 0.75,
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
      applyMapAtmosphere(map, currentSolar);

      // Auto-sync vector basemap between daytime Positron and nighttime Dark when crossing dusk/night
      // (Preserves Satellite mode if the user explicitly selected Esri satellite imagery)
      if (!currentSolar.isDarkTheme && currentBasemap === 'dark') {
        currentBasemap = 'positron';
        hud.setBasemap('positron');
        threeLayer.setBasemap('positron');
        map.setStyle(getBasemapStyle('positron'), { diff: false });
      } else if (hours >= 20.0 && currentBasemap === 'positron') {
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
    onToggleLabels() {
      map.triggerRepaint();
    },
  });

  const threeLayer = new XinglongThreeLayer(
    geoBundle,
    currentSolar,
    currentBasemap,
    (labels) => hud.updateLabels(labels),
  );

  hud.setDarkTheme(currentSolar.isDarkTheme);

  const mountSceneOnStyle = () => {
    enhanceBasemapLayers(map, currentBasemap, geoBundle.exclusions);
    if (!map.getLayer(threeLayer.id)) {
      map.addLayer(threeLayer);
    }
    applyMapAtmosphere(map, currentSolar);
    threeLayer.setBasemap(currentBasemap);
    threeLayer.setSolar(currentSolar);
  };

  map.on('style.load', mountSceneOnStyle);
  map.on('styledata', () => {
    if (!map.getLayer(threeLayer.id) && map.isStyleLoaded()) {
      mountSceneOnStyle();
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
    setTime: (h: number) => {
      currentHours = h;
      currentSolar = computeChengduSolar(h);
      hud.setHours(h);
      threeLayer.setSolar(currentSolar);
      applyMapAtmosphere(map, currentSolar);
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
  };
}

void bootstrap();
