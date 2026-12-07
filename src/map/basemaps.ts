import type maplibregl from 'maplibre-gl';
import type { BasemapMode } from '../geo/types';

const OPENFREEMAP_POSITRON = 'https://tiles.openfreemap.org/styles/positron';
const OPENFREEMAP_DARK = 'https://tiles.openfreemap.org/styles/dark';

const SATELLITE_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'esri-satellite': {
      type: 'raster',
      tiles: [
        'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Tiles &copy; Esri',
    },
  },
  layers: [
    {
      id: 'esri-satellite-layer',
      type: 'raster',
      source: 'esri-satellite',
      paint: {
        'raster-saturation': -0.05,
        'raster-contrast': 0.04,
      },
    },
  ],
};

export function getBasemapStyle(mode: BasemapMode): string | maplibregl.StyleSpecification {
  if (mode === 'satellite') return SATELLITE_STYLE;
  if (mode === 'dark') return OPENFREEMAP_DARK;
  return OPENFREEMAP_POSITRON;
}

/**
 * Generates a seamless 192x192 architectural landscape stipple-grain pattern for
 * far-field MapLibre green polygons (parks, meadows, river greenbelts, woodlands)
 * so outer green spaces harmonize seamlessly with the 3D textured waterfront park.
 */
function buildBasemapGreenPattern(
  variant: 'meadow' | 'wood',
): { width: number; height: number; data: Uint8Array } {
  const S = 192;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;

  // Curated Field Operations sunlit olive-sage (meadow) vs deeper botanical spruce-sage (woodland)
  ctx.fillStyle = variant === 'wood' ? '#8eae75' : '#b7ce8b';
  ctx.fillRect(0, 0, S, S);

  let seed = variant === 'wood' ? 9127 : 4831;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Soft toroidally wrapped organic botanical tone patches (fine gouache-stipple masterplan scale)
  const patchCount = variant === 'wood' ? 76 : 58;
  for (let i = 0; i < patchCount; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const rad = 6 + rnd() * 14;
    const col =
      variant === 'wood'
        ? rnd() > 0.45
          ? 'rgba(54,94,62,0.28)'
          : 'rgba(132,162,92,0.22)'
        : rnd() > 0.48
          ? 'rgba(136,166,86,0.24)'
          : 'rgba(196,212,134,0.22)';
    for (const dx of [-S, 0, S]) {
      for (const dy of [-S, 0, S]) {
        const gx = x + dx;
        const gy = y + dy;
        if (gx + rad < 0 || gx - rad > S || gy + rad < 0 || gy - rad > S) continue;
        const g = ctx.createRadialGradient(gx, gy, 1, gx, gy, rad);
        g.addColorStop(0, col);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(gx, gy, rad, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Fine architectural gouache-stipple grass & canopy grain
  const dotCount = variant === 'wood' ? 2400 : 1900;
  for (let i = 0; i < dotCount; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 0.8 + rnd() * 1.6;
    if (variant === 'wood') {
      ctx.fillStyle = rnd() > 0.45 ? 'rgba(54,92,64,0.26)' : 'rgba(164,190,118,0.24)';
    } else {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(104,138,76,0.22)' : 'rgba(214,226,158,0.24)';
    }
    ctx.fillRect(x, y, r, r);
  }

  const imgData = ctx.getImageData(0, 0, S, S);
  return { width: S, height: S, data: new Uint8Array(imgData.data.buffer) };
}

/**
 * Enhances the loaded vector basemap style (OpenFreeMap Positron / Dark) to match the
 * refined architectural waterfront masterplan palette:
 * - Clean alabaster/warm-white architectural land canvas
 * - Deep coastal Prussian-teal outer rivers & canals harmonizing with Xinglong Lake
 * - Seamless botanical stipple-textured fill-pattern on all far-field parks, meadows & woodlands
 * - Softened third-party labels and crisp minimalist far-field 3D extrusions
 */
export function enhanceBasemapLayers(
  map: maplibregl.Map,
  mode: BasemapMode,
  exclusions: GeoJSON.FeatureCollection,
): void {
  if (mode === 'satellite') return;

  const style = map.getStyle();
  if (!style || !style.sources?.openmaptiles) return;

  const isDark = mode === 'dark';

  // Register seamless botanical stipple patterns for Positron far-field green spaces
  if (!isDark) {
    if (!map.hasImage('masterplan-meadow-pat')) {
      map.addImage('masterplan-meadow-pat', buildBasemapGreenPattern('meadow'), { pixelRatio: 2 });
    }
    if (!map.hasImage('masterplan-wood-pat')) {
      map.addImage('masterplan-wood-pat', buildBasemapGreenPattern('wood'), { pixelRatio: 2 });
    }
  }

  for (const layer of style.layers) {
    const id = layer.id.toLowerCase();
    const srcLayer = 'source-layer' in layer ? String(layer['source-layer'] || '').toLowerCase() : '';

    try {
      if (layer.type === 'background') {
        map.setPaintProperty(layer.id, 'background-color', isDark ? '#0e151d' : '#f5f6f3');
      } else if (layer.type === 'fill') {
        if (srcLayer === 'water' || id === 'water' || id.startsWith('water_')) {
          map.setPaintProperty(layer.id, 'fill-color', isDark ? '#0b1c28' : '#1f5063');
        } else if (id === 'building' || srcLayer === 'building') {
          map.setPaintProperty(layer.id, 'fill-color', isDark ? '#1a2430' : '#e4e7e8');
          map.setPaintProperty(layer.id, 'fill-opacity', isDark ? 0.35 : 0.55);
        } else {
          const isNonGreen =
            id.includes('ice') || id.includes('glacier') || id.includes('sand') || id.includes('rock');
          const isWood = id.includes('wood') || id.includes('forest');
          const isGreen =
            !isNonGreen &&
            (srcLayer === 'park' ||
              srcLayer === 'landcover' ||
              id.includes('park') ||
              id.includes('grass') ||
              id.includes('wood') ||
              id.includes('forest') ||
              id.includes('meadow') ||
              id.includes('wetland') ||
              id.includes('green'));
          if (isGreen) {
            if (isDark) {
              map.setPaintProperty(layer.id, 'fill-color', isWood ? '#132620' : '#182e26');
              map.setPaintProperty(layer.id, 'fill-opacity', 0.85);
            } else {
              map.setPaintProperty(
                layer.id,
                'fill-pattern',
                isWood ? 'masterplan-wood-pat' : 'masterplan-meadow-pat',
              );
              map.setPaintProperty(layer.id, 'fill-opacity', isWood ? 0.88 : 0.84);
            }
          }
        }
      } else if (layer.type === 'line') {
        if (srcLayer === 'waterway' || id.includes('waterway') || id.includes('river')) {
          map.setPaintProperty(layer.id, 'line-color', isDark ? '#142d3e' : '#2d6478');
        }
      } else if (layer.type === 'symbol') {
        if (id.includes('poi') || id.includes('housenumber') || id.includes('shield')) {
          map.setLayoutProperty(layer.id, 'visibility', 'none');
        } else {
          map.setPaintProperty(layer.id, 'text-opacity', isDark ? 0.48 : 0.52);
        }
      }
    } catch {
      // Skip any layer whose paint schema doesn't support a given property
    }
  }

  // Keep distant far-field skyline skyscrapers (>55m, e.g. Tianfu CBD far north of the lake)
  // while letting our UV-textured, hero-excluded Three.js contextWorld own all lakeside buildings cleanly!
  if (!map.getLayer('far-osm-buildings-3d')) {
    map.addLayer(
      {
        id: 'far-osm-buildings-3d',
        type: 'fill-extrusion',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 12.8,
        filter: ['>', ['coalesce', ['get', 'render_height'], ['get', 'height'], 0], 55],
        paint: {
          'fill-extrusion-color': isDark ? '#1d2734' : '#e1e5e7',
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], ['get', 'height'], 60],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': isDark ? 0.72 : 0.82,
        },
      },
      map.getLayer('xinglong-3d-layer') ? 'xinglong-3d-layer' : undefined,
    );
  }
  void exclusions;
}
