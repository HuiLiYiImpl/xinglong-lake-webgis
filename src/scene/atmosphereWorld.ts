import * as THREE from 'three';
import { lngLatToLocalXZ } from '../geo/coords';
import type {
  AtmosphereSettings,
  BasemapMode,
  SolarState,
  XinglongGeoBundle,
} from '../geo/types';
import { WATER_LEVEL_Y } from './water';

export interface AtmosphereWorldSystem {
  group: THREE.Group;
  update: (
    timeSec: number,
    solar: SolarState,
    basemap: BasemapMode,
    cameraPos: THREE.Vector3,
    zoom: number,
    settings: AtmosphereSettings,
  ) => void;
  dispose: () => void;
}

interface LakeMistMaskResult {
  texture: THREE.DataTexture;
  bounds: THREE.Vector4; // (minX, minZ, invSpanX, invSpanZ)
}

/**
 * Rasterizes a softly blurred 256x256 affinity field around Xinglong Lake & its riparian belt
 * so low-altitude mist concentrates organically over the water, bays, islands, and lakeside woods.
 */
function createLakeMistAffinityMask(bundle: XinglongGeoBundle, res = 256): LakeMistMaskResult {
  const outerXZ = bundle.lake.outer.map(([lng, lat]) => lngLatToLocalXZ(lng, lat));

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of outerXZ) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const pad = 950;
  minX -= pad;
  maxX += pad;
  minZ -= pad;
  maxZ += pad;
  const maxSpan = Math.max(maxX - minX, maxZ - minZ);
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const bMinX = cx - maxSpan * 0.5;
  const bMinZ = cz - maxSpan * 0.5;
  const invSpan = 1 / maxSpan;

  const canvas = document.createElement('canvas');
  canvas.width = res;
  canvas.height = res;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, res, res);

  const traceLake = () => {
    ctx.beginPath();
    outerXZ.forEach(([x, z], i) => {
      const px = (x - bMinX) * invSpan * res;
      const py = (z - bMinZ) * invSpan * res;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
  };

  // Broad riparian wetland aura + focused over-water core
  ctx.save();
  ctx.filter = 'blur(26px)';
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  traceLake();
  ctx.fill();

  ctx.filter = 'blur(12px)';
  ctx.fillStyle = 'rgba(255,255,255,0.72)';
  traceLake();
  ctx.fill();
  ctx.restore();

  const img = ctx.getImageData(0, 0, res, res).data;
  const data = new Uint8Array(res * res * 4);
  for (let i = 0; i < res * res; i++) {
    const v = img[i * 4];
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }

  const texture = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;

  return {
    texture,
    bounds: new THREE.Vector4(bMinX, bMinZ, invSpan, invSpan),
  };
}

const WORLD_PLANE_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const NOISE_GLSL = /* glsl */ `
  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
  }

  float gnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

    float va = dot(normalize(hash22(i + vec2(0.0, 0.0)) + 1e-4), f - vec2(0.0, 0.0));
    float vb = dot(normalize(hash22(i + vec2(1.0, 0.0)) + 1e-4), f - vec2(1.0, 0.0));
    float vc = dot(normalize(hash22(i + vec2(0.0, 1.0)) + 1e-4), f - vec2(0.0, 1.0));
    float vd = dot(normalize(hash22(i + vec2(1.0, 1.0)) + 1e-4), f - vec2(1.0, 1.0));

    return mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y) * 0.5 + 0.5;
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.754, -0.656, 0.656, 0.754);
    for (int i = 0; i < 3; i++) {
      v += a * gnoise(p);
      p = rot * p * 2.04 + vec2(17.3, 31.9);
      a *= 0.48;
    }
    return v;
  }
`;

const LAKE_MIST_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform float uNightGlow;
  uniform float uGoldenW;
  uniform float uZoom;
  uniform float uFogIntensity;
  uniform float uLayerIndex;
  uniform float uDarkBasemap;
  uniform float uSatBasemap;
  uniform sampler2D uLakeMask;
  uniform vec4 uLakeBounds;

  varying vec3 vWorldPos;

  ${NOISE_GLSL}

  void main() {
    vec3 toFrag = vWorldPos - uCamPos;
    float camDist = length(toFrag);
    vec3 rayDir = toFrag / max(camDist, 1e-3);

    // Smooth altitude visibility: rich at panorama/mid-high altitude, cleanly fades out in close-ups
    float altWeight = smoothstep(17.35, 15.25, uZoom);
    if (altWeight < 0.005 || uFogIntensity < 0.005) discard;

    // Lake + riparian affinity mask so mist organically hugs Xinglong Lake bays, islands & shore parks
    vec2 mUv = (vWorldPos.xz - uLakeBounds.xy) * uLakeBounds.zw;
    float inBounds =
      step(0.0, mUv.x) * step(mUv.x, 1.0) * step(0.0, mUv.y) * step(mUv.y, 1.0);
    float lakeAffinity = texture2D(uLakeMask, clamp(mUv, 0.002, 0.998)).r * inBounds;
    float radialFade = 1.0 - smoothstep(1200.0, 2450.0, length(vWorldPos.xz));
    float spatialMask = mix(0.24, 1.0, lakeAffinity) * radialFade;

    // Domain-warped drifting mist ribbons with subtle layer parallax
    vec2 drift = vec2(uTime * (0.011 + uLayerIndex * 0.003), -uTime * (0.0065 + uLayerIndex * 0.002));
    vec2 p = vWorldPos.xz * (0.00145 + uLayerIndex * 0.00022) + vec2(uLayerIndex * 4.7, -uLayerIndex * 3.1);
    vec2 warp = vec2(
      fbm3(p * 0.85 + drift * 0.7),
      fbm3(p * 0.85 - drift * 0.6 + vec2(9.2, 5.4))
    ) - 0.5;
    float n1 = fbm3(p + warp * 1.15 + drift);
    float n2 = fbm3(p * 2.15 - warp * 0.75 + drift * 1.45 + vec2(14.1, 8.3));
    float wisp = pow(smoothstep(0.46, 0.84, n1 * 0.68 + n2 * 0.34), 1.25);

    // Prevent harsh plane slicing close to camera & soften straight-down view slightly
    float nearFade = smoothstep(105.0, 420.0, camDist);
    float obliqueBoost = mix(0.68, 1.18, clamp(1.0 - abs(rayDir.y), 0.0, 1.0));
    float layerWeight = mix(0.088, 0.056, uLayerIndex * 0.5);

    // Mie forward scatter warms the mist toward the sun
    float sunDot = max(dot(rayDir, normalize(uSunDir)), 0.0);
    float mie = pow(sunDot, 4.0);

    vec3 dayMist = mix(uSkyHorizon, vec3(0.96, 0.99, 1.0), 0.38);
    dayMist = mix(dayMist, uSunColor * 1.08, mie * 0.42);
    vec3 goldenMist = mix(vec3(0.96, 0.76, 0.56), vec3(1.22, 0.78, 0.44), 0.35 + mie * 0.55);
    vec3 nightCityMist = mix(
      vec3(0.03, 0.07, 0.16),
      vec3(0.34, 0.21, 0.11),
      clamp(lakeAffinity * 0.65 + (1.0 - uLayerIndex * 0.4) * 0.20, 0.0, 1.0)
    );

    vec3 col = mix(dayMist, goldenMist, uGoldenW);
    col = mix(col, nightCityMist, uNightGlow);

    // Subtle basemap harmony (satellite avoids milky washout, dark matches indigo night)
    col *= mix(1.0, 0.84, uSatBasemap * (1.0 - uNightGlow));
    col = mix(col, col * vec3(0.60, 0.72, 0.92), uDarkBasemap * (1.0 - uNightGlow) * 0.48);

    float nightTame = mix(1.0, 0.52, uNightGlow);
    float alpha =
      wisp *
      spatialMask *
      nearFade *
      obliqueBoost *
      altWeight *
      layerWeight *
      nightTame *
      clamp(uFogIntensity, 0.0, 1.5);
    alpha = clamp(alpha, 0.0, 0.18);
    if (alpha < 0.002) discard;

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const HIGH_CLOUD_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform float uNightGlow;
  uniform float uGoldenW;
  uniform float uZoom;
  uniform float uFogIntensity;
  uniform float uLayerIndex;
  uniform float uPlaneY;

  varying vec3 vWorldPos;

  ${NOISE_GLSL}

  void main() {
    // Only visible at high altitude (zoom <= 14.85) AND cleanly fades before camera approaches cloud elevation
    float zoomFade = smoothstep(14.85, 13.45, uZoom);
    float camClearance = smoothstep(uPlaneY + 95.0, uPlaneY + 260.0, uCamPos.y);
    float master = zoomFade * camClearance * clamp(uFogIntensity, 0.0, 1.5);
    if (master < 0.005) discard;

    vec3 toFrag = vWorldPos - uCamPos;
    float camDist = length(toFrag);
    vec3 rayDir = toFrag / max(camDist, 1e-3);

    // Keep central Xinglong Lake landmark core gently clearer while framing aerial perimeter with cloud wisps
    float rDist = length(vWorldPos.xz);
    float centerOpening = mix(0.46, 1.0, smoothstep(350.0, 1500.0, rDist));
    float outerFade = 1.0 - smoothstep(2900.0, 5200.0, rDist);
    float nearCamFade = smoothstep(180.0, 560.0, camDist);

    // Elongated wispy cirrus/cumulus-fractus ribbons drifting smoothly across Chengdu basin
    vec2 drift = vec2(uTime * (0.0075 + uLayerIndex * 0.0028), -uTime * 0.0042);
    vec2 p = vWorldPos.xz * vec2(0.00052, 0.00078) + vec2(uLayerIndex * 7.3, uLayerIndex * 3.9);
    vec2 warp = vec2(
      fbm3(p * 0.9 + drift * 0.65),
      fbm3(p * 0.9 - drift * 0.55 + vec2(5.1, 11.4))
    ) - 0.5;
    float c1 = fbm3(p + warp * 1.35 + drift);
    float c2 = fbm3(p * 2.35 - warp * 0.6 + drift * 1.4 + vec2(8.7, 2.9));
    float cloud = smoothstep(0.50, 0.84, c1 * 0.70 + c2 * 0.34);

    // Directional solar rim highlights along sunlit cloud edges
    vec2 sunOff = normalize(uSunDir.xz + vec2(1e-4)) * 0.14;
    float cSun = fbm3(p + warp * 1.35 + drift + sunOff);
    float rim = clamp((c1 - cSun) * 2.6 + 0.5, 0.0, 1.0);
    float sunDot = max(dot(rayDir, normalize(uSunDir)), 0.0);

    vec3 dayCloud = mix(vec3(0.84, 0.90, 0.96), vec3(1.05, 1.03, 0.98), rim * 0.65 + pow(sunDot, 5.0) * 0.35);
    vec3 goldCloud = mix(vec3(0.76, 0.52, 0.56), vec3(1.38, 0.86, 0.50), rim * 0.72 + pow(sunDot, 3.5) * 0.45);
    vec3 nightCloud = mix(vec3(0.05, 0.09, 0.18), vec3(0.14, 0.21, 0.34), rim * 0.55);

    vec3 col = mix(dayCloud, goldCloud, uGoldenW);
    col = mix(col, nightCloud, uNightGlow);
    col = mix(col, uSkyHorizon, 0.12);

    float alpha =
      cloud *
      centerOpening *
      outerFade *
      nearCamFade *
      master *
      mix(0.18, 0.13, uLayerIndex) *
      mix(1.0, 0.52, uNightGlow);
    alpha = clamp(alpha, 0.0, 0.22);
    if (alpha < 0.002) discard;

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createAtmosphereWorld(bundle: XinglongGeoBundle): AtmosphereWorldSystem {
  const group = new THREE.Group();
  group.name = 'xinglong_atmosphere_world';

  const maskInfo = createLakeMistAffinityMask(bundle, 256);

  const mistGeo = new THREE.PlaneGeometry(5200, 5200, 1, 1);
  mistGeo.rotateX(-Math.PI / 2);

  const mistHeights = [WATER_LEVEL_Y + 3.5, WATER_LEVEL_Y + 11.0, WATER_LEVEL_Y + 22.0];
  const mistMats: THREE.ShaderMaterial[] = [];

  mistHeights.forEach((y, idx) => {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.FrontSide,
      toneMapped: true,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3(0, 800, 1200) },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
        uSunColor: { value: new THREE.Color(1.0, 0.95, 0.87) },
        uSkyHorizon: { value: new THREE.Color(0.76, 0.88, 0.97) },
        uNightGlow: { value: 0 },
        uGoldenW: { value: 0 },
        uZoom: { value: 14.12 },
        uFogIntensity: { value: 1.0 },
        uLayerIndex: { value: idx },
        uDarkBasemap: { value: 0 },
        uSatBasemap: { value: 0 },
        uLakeMask: { value: maskInfo.texture },
        uLakeBounds: { value: maskInfo.bounds.clone() },
      },
      vertexShader: WORLD_PLANE_VERT,
      fragmentShader: LAKE_MIST_FRAG,
    });
    mistMats.push(mat);

    const mesh = new THREE.Mesh(mistGeo, mat);
    mesh.name = `lake_mist_layer_${idx}`;
    mesh.position.set(0, y, 0);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 16;
    group.add(mesh);
  });

  const cloudGeo = new THREE.PlaneGeometry(11000, 11000, 1, 1);
  cloudGeo.rotateX(-Math.PI / 2);

  const cloudHeights = [390, 480];
  const cloudMats: THREE.ShaderMaterial[] = [];
  const cloudMeshes: THREE.Mesh[] = [];

  cloudHeights.forEach((y, idx) => {
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: true,
      uniforms: {
        uTime: { value: 0 },
        uCamPos: { value: new THREE.Vector3(0, 1200, 1600) },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
        uSunColor: { value: new THREE.Color(1.0, 0.95, 0.87) },
        uSkyHorizon: { value: new THREE.Color(0.76, 0.88, 0.97) },
        uNightGlow: { value: 0 },
        uGoldenW: { value: 0 },
        uZoom: { value: 14.12 },
        uFogIntensity: { value: 1.0 },
        uLayerIndex: { value: idx },
        uPlaneY: { value: y },
      },
      vertexShader: WORLD_PLANE_VERT,
      fragmentShader: HIGH_CLOUD_FRAG,
    });
    cloudMats.push(mat);

    const mesh = new THREE.Mesh(cloudGeo, mat);
    mesh.name = `high_cloud_veil_${idx}`;
    mesh.position.set(0, y, 0);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 18;
    group.add(mesh);
    cloudMeshes.push(mesh);
  });

  return {
    group,
    update(timeSec, solar, basemap, cameraPos, zoom, settings) {
      const active = settings.enabled && settings.fogIntensity > 0.005;
      group.visible = active;
      if (!active) return;

      const goldenW =
        Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 15) * (1 - solar.nightGlow);
      const isDark = basemap === 'dark' ? 1.0 : 0.0;
      const isSat = basemap === 'satellite' ? 1.0 : 0.0;

      for (const m of mistMats) {
        m.uniforms.uTime.value = timeSec;
        m.uniforms.uCamPos.value.copy(cameraPos);
        m.uniforms.uSunDir.value.set(...solar.sunDir).normalize();
        m.uniforms.uSunColor.value.setRGB(...solar.sunColor, THREE.SRGBColorSpace);
        m.uniforms.uSkyHorizon.value.setRGB(...solar.skyHorizon, THREE.SRGBColorSpace);
        m.uniforms.uNightGlow.value = solar.nightGlow;
        m.uniforms.uGoldenW.value = goldenW;
        m.uniforms.uZoom.value = zoom;
        m.uniforms.uFogIntensity.value = settings.fogIntensity;
        m.uniforms.uDarkBasemap.value = isDark;
        m.uniforms.uSatBasemap.value = isSat;
      }

      const showClouds = zoom < 14.9 && cameraPos.y > 490;
      cloudMeshes.forEach((mesh, idx) => {
        mesh.visible = showClouds;
        if (!showClouds) return;
        const m = cloudMats[idx];
        m.uniforms.uTime.value = timeSec;
        m.uniforms.uCamPos.value.copy(cameraPos);
        m.uniforms.uSunDir.value.set(...solar.sunDir).normalize();
        m.uniforms.uSunColor.value.setRGB(...solar.sunColor, THREE.SRGBColorSpace);
        m.uniforms.uSkyHorizon.value.setRGB(...solar.skyHorizon, THREE.SRGBColorSpace);
        m.uniforms.uNightGlow.value = solar.nightGlow;
        m.uniforms.uGoldenW.value = goldenW;
        m.uniforms.uZoom.value = zoom;
        m.uniforms.uFogIntensity.value = settings.fogIntensity;
      });
    },
    dispose() {
      mistGeo.dispose();
      cloudGeo.dispose();
      maskInfo.texture.dispose();
      for (const m of mistMats) m.dispose();
      for (const m of cloudMats) m.dispose();
    },
  };
}
