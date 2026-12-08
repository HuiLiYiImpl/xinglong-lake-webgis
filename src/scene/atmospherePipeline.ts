import * as THREE from 'three';
import type { AtmosphereSettings, BasemapMode, SolarState } from '../geo/types';

export interface AtmosphereRenderParams {
  timeSec: number;
  solar: SolarState;
  basemap: BasemapMode;
  zoom: number;
  pitch: number;
  focusDistance: number;
  settings: AtmosphereSettings;
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Vertex-interpolated homogeneous far-plane ray (mathematically exact for any 4x4 projective matrix,
// eliminating all per-pixel mat4 * vec4 inverse-projection calls across Tyndall, DoF & Composite!)
const RAY_FULLSCREEN_VERT = /* glsl */ `
  uniform vec4 uFarOrigin;
  uniform vec4 uFarDX;
  uniform vec4 uFarDY;
  varying vec2 vUv;
  varying vec4 vWorldFar;
  void main() {
    vUv = uv;
    vWorldFar = uFarOrigin + uFarDX * uv.x + uFarDY * uv.y;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Pass A: Half-res linear distance + world elevation + skyline occluder mask (supports InstancedMesh!)
const DEPTH_OCCLUDER_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 localPos = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      localPos = instanceMatrix * localPos;
    #endif
    vec4 wp = modelMatrix * localPos;
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const DEPTH_OCCLUDER_FRAG = /* glsl */ `
  uniform vec3 uCamPos;
  uniform float uSqrtDepth;
  varying vec3 vWorldPos;

  void main() {
    float dist = length(vWorldPos - uCamPos);
    float distN = clamp(dist / 12000.0, 0.0, 1.0);
    if (uSqrtDepth > 0.5) {
      distN = sqrt(distN);
    }
    float elevN = clamp((vWorldPos.y + 10.0) / 260.0, 0.0, 1.0);
    // Elevated buildings, towers, landmarks & canopies occlude crepuscular skyline rays
    float occ = smoothstep(2.2, 10.0, vWorldPos.y);
    gl_FragColor = vec4(distN, elevN, 1.0, occ);
  }
`;

// Shared zero-matrix world-ray + ground-plane reconstruction (bridges Three.js 3D & MapLibre basemap seamlessly)
const RECONSTRUCT_GLSL = /* glsl */ `
  void reconstructPixel(
    vec2 uv,
    vec4 worldFar,
    out vec3 rayDir,
    out vec3 worldPos,
    out float dist,
    out float isSky,
    out float occ
  ) {
    rayDir = normalize(worldFar.xyz / worldFar.w - uCamPos);

    vec4 ds = texture2D(uDepthTex, uv);
    occ = ds.a;
    if (ds.b > 0.5) {
      float dN = uSqrtDepth > 0.5 ? (ds.r * ds.r) : ds.r;
      dist = dN * 12000.0;
      worldPos = uCamPos + rayDir * dist;
      isSky = 0.0;
    } else {
      // Smooth continuous ground intersection all the way to the true horizon (zero distance-ring seam!)
      isSky = smoothstep(-0.012, 0.004, rayDir.y);
      if (rayDir.y < -0.0004) {
        float tGround = -uCamPos.y / rayDir.y;
        dist = clamp(tGround, 0.0, 32000.0);
        worldPos = uCamPos + rayDir * dist;
      } else {
        dist = 32000.0;
        worldPos = uCamPos + rayDir * dist;
      }
    }
  }
`;

// Pass C: Half-res Dual-Mode Tyndall (World-Space Volumetric Cloud-Gap Sunbeams + Skyline Crepuscular Rays)
const TYNDALL_FRAG = /* glsl */ `
  uniform sampler2D uDepthTex;
  uniform mat4 uViewProj;
  uniform vec3 uCamPos;
  uniform vec3 uCamForward;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform float uSunIntensity;
  uniform float uNightGlow;
  uniform float uGoldenW;
  uniform float uZoom;
  uniform float uTime;
  uniform float uSqrtDepth;
  uniform float uTyndallIntensity;
  varying vec2 vUv;
  varying vec4 vWorldFar;

  ${RECONSTRUCT_GLSL}

  float ign(vec2 px) {
    return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
  }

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

  // Painterly drifting cloud-gap transmission mask producing distinct diagonal sun shafts
  // Evaluates in a coordinate frame aligned perpendicular to sunDir so beams have crisp ribbon structure!
  float sampleCloudGap(vec3 P, vec3 sunDir, float t) {
    // Project onto sun-orthogonal basis so parallel shafts stay sharp from every camera angle
    vec3 sunRight = normalize(cross(vec3(0.0, 1.0, 0.0), sunDir));
    vec3 sunUp = cross(sunDir, sunRight);
    vec2 ortho = vec2(dot(P, sunRight), dot(P, sunUp));

    vec2 drift = vec2(t * 0.016, -t * 0.007);
    // Elongated primary sun-shaft bundles + secondary crisp curtain streaks
    float macroBreak = gnoise(ortho * vec2(0.00115, 0.00058) + drift);
    float fineStreak = gnoise(ortho * vec2(0.0029, 0.00072) - drift * 1.15 + vec2(9.3, 4.7));
    float shaftBand = macroBreak * 0.62 + fineStreak * 0.42;
    // High-contrast sculpted shaft bundles so bright ribbons stand out cleanly against calm air gaps
    return pow(smoothstep(0.45, 0.80, shaftBand), 1.55);
  }

  float hgPhase(float cosTheta, float g) {
    float g2 = g * g;
    float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.08);
    return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
  }

  void main() {
    if (uTyndallIntensity < 0.005) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 rayDir;
    vec3 worldPos;
    float hitDist;
    float isSky;
    float occ;
    reconstructPixel(vUv, vWorldFar, rayDir, worldPos, hitDist, isSky, occ);

    vec3 sunDir = normalize(uSunDir);
    float highAltW = smoothstep(17.35, 15.10, uZoom);
    float jitter = ign(gl_FragCoord.xy);

    // -----------------------------------------------------------------------
    // Mode 1: World-Space Volumetric Cloud-Gap Sunbeams (clearly legible at ANY bearing!)
    // -----------------------------------------------------------------------
    vec3 volShaft = vec3(0.0);
    float ry = abs(rayDir.y) < 1e-4 ? (rayDir.y < 0.0 ? -1e-4 : 1e-4) : rayDir.y;
    float tLow = (1.0 - uCamPos.y) / ry;
    float tHigh = (520.0 - uCamPos.y) / ry;
    float tMin = max(20.0, min(tLow, tHigh));
    float tMax = min(hitDist, min(5200.0, max(tLow, tHigh)));

    // Keep slab valid when camera itself is inside y in [1, 520]
    if (uCamPos.y >= 1.0 && uCamPos.y <= 520.0) {
      tMin = 20.0;
      tMax = min(hitDist, min(4600.0, max(tLow, tHigh) > 20.0 ? max(tLow, tHigh) : 4600.0));
    }

    if (tMax > tMin + 15.0) {
      const int STEPS = 12;
      float dt = (tMax - tMin) / float(STEPS);
      float cosTheta = dot(rayDir, sunDir);
      // Anisotropic forward scatter + generous side-scatter floor so default North panorama shows clear diagonal beams
      float phase = clamp(hgPhase(cosTheta, 0.56) * 2.1, 0.0, 2.1) + 0.58;

      float dayAccum = 0.0;
      float nightUrbanAccum = 0.0;
      float moonAccum = 0.0;

      for (int i = 0; i < STEPS; i++) {
        float t = tMin + (float(i) + jitter) * dt;
        vec3 P = uCamPos + rayDir * t;
        if (P.y < 0.5 || P.y > 540.0) continue;

        float gap = sampleCloudGap(P, sunDir, uTime);

        // Vertical aerosol density catching sunbeams cleanly from 10m..380m above Xinglong Lake
        float hDens = exp(-max(P.y - 12.0, 0.0) / 240.0) * smoothstep(0.5, 18.0, P.y);
        // Gentle scenic framing over Xinglong Lake basin & surrounding skyline
        float basinEnv = exp(-dot(P.xz, P.xz) / (3000.0 * 3000.0)) * 0.72 + 0.28;
        float distAtten = 1.0 - smoothstep(3200.0, 5600.0, t);

        float stepNorm = dt / 620.0;
        dayAccum += gap * hDens * basinEnv * distAtten * stepNorm;

        // Nighttime subtle urban low-altitude glow + faint cool moonlight veil
        if (uNightGlow > 0.05) {
          float lowUrban = exp(-max(P.y - 2.0, 0.0) / 38.0) * exp(-dot(P.xz, P.xz) / (1500.0 * 1500.0));
          nightUrbanAccum += lowUrban * distAtten * stepNorm;
          moonAccum += gap * hDens * 0.42 * distAtten * stepNorm;
        }
      }

      float dayWeight = (1.0 - uNightGlow) * mix(0.22, 1.0, highAltW);
      vec3 beamTint = mix(
        mix(vec3(1.0, 0.96, 0.86), uSunColor * 1.05, 0.50),
        vec3(1.32, 0.74, 0.34),
        uGoldenW
      );
      float dayStrength = mix(0.52, 1.08, uGoldenW) * clamp(uSunIntensity * 0.48, 0.24, 1.25);
      volShaft += beamTint * dayAccum * phase * dayStrength * dayWeight;

      if (uNightGlow > 0.05) {
        float nightAlt = mix(0.15, 1.0, highAltW);
        // Delicate cool silver-indigo moonlight beams + subtle warm lakeside light bounce
        vec3 moonCol = vec3(0.20, 0.36, 0.68) * moonAccum * 0.22;
        vec3 urbanCol = vec3(0.52, 0.30, 0.14) * nightUrbanAccum * 0.14;
        volShaft += (moonCol + urbanCol) * uNightGlow * nightAlt;
      }
    }

    // -----------------------------------------------------------------------
    // Mode 2: Screen-Space Skyline Crepuscular Radial Rays (facing / oblique to sun)
    // -----------------------------------------------------------------------
    vec3 crepShaft = vec3(0.0);
    float sunFacing = dot(normalize(uCamForward), sunDir);
    if (sunFacing > -0.05 && uNightGlow < 0.92) {
      vec4 sunClip = uViewProj * vec4(uCamPos + sunDir * 10000.0, 1.0);
      if (sunClip.w > 0.001) {
        vec2 sunUV = (sunClip.xy / sunClip.w) * 0.5 + 0.5;
        float sunDistEdge = length(sunUV - vec2(0.5));
        float sunOnFrame = 1.0 - smoothstep(0.95, 1.95, sunDistEdge);
        float facingW = smoothstep(-0.02, 0.48, sunFacing) * sunOnFrame * (1.0 - uNightGlow * 0.88);

        if (facingW > 0.005) {
          const int RADIAL_STEPS = 20;
          vec2 toSun = sunUV - vUv;
          float radDist = length(toSun);
          // Organic cloud-break angular streaks fanning from the sun + real 3D building occluders
          float ang = atan(toSun.y, toSun.x);
          float streak1 = gnoise(vec2(ang * 5.2 + uTime * 0.025, 1.7));
          float streak2 = gnoise(vec2(ang * 11.5 - uTime * 0.018, 6.4));
          float radialCloudBreak = mix(0.32, 1.35, pow(smoothstep(0.32, 0.78, streak1 * 0.65 + streak2 * 0.38), 1.3));

          vec2 delta = toSun * (0.78 / float(RADIAL_STEPS));
          vec2 sUv = vUv + delta * jitter;
          float illumDecay = 1.0;
          float radialSum = 0.0;

          for (int i = 0; i < RADIAL_STEPS; i++) {
            sUv += delta;
            float inBounds =
              step(0.0, sUv.x) * step(sUv.x, 1.0) * step(0.0, sUv.y) * step(sUv.y, 1.0);
            vec4 ds = texture2D(uDepthTex, clamp(sUv, 0.001, 0.999));
            // Open sky gaps between skyscrapers transmit shafts cleanly while towers carve shadow rays!
            float trans = (1.0 - ds.a) * inBounds;
            radialSum += trans * illumDecay;
            illumDecay *= 0.925;
          }

          radialSum /= float(RADIAL_STEPS);
          float sunCone = exp(-radDist * 1.45);
          float skyBias = mix(0.52, 1.0, clamp(isSky + (1.0 - occ) * 0.45, 0.0, 1.0));
          vec3 crepCol = mix(uSunColor * 1.05, vec3(1.38, 0.72, 0.30), uGoldenW * 0.90);
          float crepGain = mix(0.48, 1.15, uGoldenW) * mix(0.58, 1.0, highAltW);
          crepShaft = crepCol * radialSum * radialCloudBreak * sunCone * skyBias * facingW * crepGain;
        }
      }
    }

    gl_FragColor = vec4((volShaft + crepShaft) * uTyndallIntensity, 1.0);
  }
`;

// Smooth separable 5-tap Gaussian blur for velvety dithering-free Tyndall rays
const TYNDALL_BLUR_FRAG = /* glsl */ `
  uniform sampler2D uSource;
  uniform vec2 uStep;
  varying vec2 vUv;

  void main() {
    vec3 sum = texture2D(uSource, vUv).rgb * 0.28;
    sum += texture2D(uSource, clamp(vUv + uStep * 1.2, 0.001, 0.999)).rgb * 0.22;
    sum += texture2D(uSource, clamp(vUv - uStep * 1.2, 0.001, 0.999)).rgb * 0.22;
    sum += texture2D(uSource, clamp(vUv + uStep * 2.6, 0.001, 0.999)).rgb * 0.14;
    sum += texture2D(uSource, clamp(vUv - uStep * 2.6, 0.001, 0.999)).rgb * 0.14;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

// Pass D1: 60% Resolution Depth-Protected Vogel Disc Bokeh Blur (Zero mat4 multiplies per tap!)
const DOF_BLUR_FRAG = /* glsl */ `
  uniform sampler2D uColorTex;
  uniform sampler2D uDepthTex;
  uniform vec4 uFarOrigin;
  uniform vec4 uFarDX;
  uniform vec4 uFarDY;
  uniform vec3 uCamPos;
  uniform vec2 uTexelSize;
  uniform float uFocusDist;
  uniform float uZoom;
  uniform float uSqrtDepth;
  uniform float uDofIntensity;
  varying vec2 vUv;
  varying vec4 vWorldFar;

  ${RECONSTRUCT_GLSL}

  float computeSignedCoC(float dist, float isSky, float highAltW) {
    float f = max(uFocusDist, 45.0);
    float farStart = f * mix(1.26, 1.32, highAltW);
    float farEnd   = f * mix(2.75, 2.95, highAltW);
    float farCoC = smoothstep(farStart, farEnd, dist);
    if (isSky > 0.5) {
      farCoC = mix(farCoC, 0.72, isSky);
    }

    float nearStart = f * 0.70;
    float nearEnd   = f * 0.28;
    float nearWeight = mix(0.10, 0.62, highAltW);
    float nearCoC = smoothstep(nearStart, nearEnd, dist) * nearWeight;

    return farCoC > nearCoC ? farCoC : -nearCoC;
  }

  // Ultra-fast tap depth lookup: 3D pixels read depthRT directly; ground/sky uses 2 vector MADs!
  void sampleTapDepth(vec2 uv, out float dist, out float isSky) {
    vec4 ds = texture2D(uDepthTex, uv);
    if (ds.b > 0.5) {
      float dN = uSqrtDepth > 0.5 ? (ds.r * ds.r) : ds.r;
      dist = dN * 12000.0;
      isSky = 0.0;
    } else {
      vec4 tapFar = uFarOrigin + uFarDX * uv.x + uFarDY * uv.y;
      vec3 sRay = normalize(tapFar.xyz / tapFar.w - uCamPos);
      isSky = smoothstep(-0.012, 0.004, sRay.y);
      dist = sRay.y < -0.0004 ? clamp(-uCamPos.y / sRay.y, 0.0, 32000.0) : 32000.0;
    }
  }

  void main() {
    vec3 rayDir;
    vec3 worldPos;
    float centerDist;
    float isSky;
    float occ;
    reconstructPixel(vUv, vWorldFar, rayDir, worldPos, centerDist, isSky, occ);

    float highAltW = smoothstep(17.35, 15.20, uZoom);
    float centerCoC = computeSignedCoC(centerDist, isSky, highAltW);
    float absCoC = abs(centerCoC);

    vec3 centerCol = texture2D(uColorTex, vUv).rgb;
    if (uDofIntensity < 0.005 || absCoC < 0.025) {
      gl_FragColor = vec4(centerCol, absCoC);
      return;
    }

    // Restrained optical bokeh radius (cinematic architectural lens, not heavy toy blur)
    float maxRadiusPx = mix(2.5, 4.3, highAltW) * clamp(uDofIntensity, 0.0, 1.5);
    float radius = absCoC * maxRadiusPx;

    vec3 acc = centerCol * 0.35;
    float wSum = 0.35;

    const float GOLDEN_ANGLE = 2.39996323;
    const int TAPS = 12;

    for (int i = 0; i < TAPS; i++) {
      float fi = float(i) + 0.5;
      float r = sqrt(fi / float(TAPS)) * radius;
      float theta = fi * GOLDEN_ANGLE;
      vec2 offset = vec2(cos(theta), sin(theta)) * r * uTexelSize;
      vec2 sUv = clamp(vUv + offset, vec2(0.002), vec2(0.998));

      float sDist;
      float sSky;
      sampleTapDepth(sUv, sDist, sSky);
      float sCoC = computeSignedCoC(sDist, sSky, highAltW);

      // Edge protection: prevent sharp closer foreground buildings from bleeding into far background
      float w = 1.0;
      if (centerCoC > 0.0 && sDist < centerDist * 0.86) {
        w *= smoothstep(0.08, 0.45, abs(sCoC));
      }
      // Subtle bokeh highlight weighting for creamy sunlit water/window highlights
      vec3 sCol = texture2D(uColorTex, sUv).rgb;
      float luma = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
      w *= (1.0 + smoothstep(0.75, 1.0, luma) * 0.22);

      acc += sCol * w;
      wSum += w;
    }

    gl_FragColor = vec4(acc / max(wSum, 1e-4), absCoC);
  }
`;

// Pass D2: Full-Screen Unified Atmospheric Composite (DoF + Aerial Perspective Fog + Tyndall + Mie Halo + Filmic Vignette)
const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D uColorTex;
  uniform sampler2D uDofTex;
  uniform sampler2D uDepthTex;
  uniform sampler2D uTyndallTex;
  uniform vec3 uCamPos;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform vec3 uSkyZenith;
  uniform float uSunIntensity;
  uniform float uNightGlow;
  uniform float uGoldenW;
  uniform float uBlueW;
  uniform float uZoom;
  uniform float uFocusDist;
  uniform float uSqrtDepth;
  uniform float uDarkBasemap;
  uniform float uSatBasemap;
  uniform float uFogIntensity;
  uniform float uCloudIntensity;
  uniform float uDofIntensity;
  uniform float uTyndallIntensity;
  uniform float uTime;
  varying vec2 vUv;
  varying vec4 vWorldFar;

  ${RECONSTRUCT_GLSL}

  vec2 skyHash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
  }

  float skyNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float va = dot(normalize(skyHash22(i + vec2(0.0, 0.0)) + 1e-4), f - vec2(0.0, 0.0));
    float vb = dot(normalize(skyHash22(i + vec2(1.0, 0.0)) + 1e-4), f - vec2(1.0, 0.0));
    float vc = dot(normalize(skyHash22(i + vec2(0.0, 1.0)) + 1e-4), f - vec2(0.0, 1.0));
    float vd = dot(normalize(skyHash22(i + vec2(1.0, 1.0)) + 1e-4), f - vec2(1.0, 1.0));
    return mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y) * 0.5 + 0.5;
  }

  float skyFbm3(vec2 p) {
    float v = 0.0;
    float a = 0.52;
    mat2 rot = mat2(0.76, -0.65, 0.65, 0.76);
    for (int i = 0; i < 3; i++) {
      v += a * skyNoise(p);
      p = rot * p * 2.04 + vec2(11.3, 27.7);
      a *= 0.48;
    }
    return v;
  }

  float computeAbsCoC(float dist, float isSky, float highAltW) {
    float f = max(uFocusDist, 45.0);
    float farCoC = smoothstep(f * mix(1.26, 1.32, highAltW), f * mix(2.75, 2.95, highAltW), dist);
    if (isSky > 0.5) farCoC = mix(farCoC, 0.72, isSky);
    float nearCoC = smoothstep(f * 0.70, f * 0.28, dist) * mix(0.10, 0.62, highAltW);
    return max(farCoC, nearCoC);
  }

  void main() {
    vec3 rayDir;
    vec3 worldPos;
    float dist;
    float isSky;
    float occ;
    reconstructPixel(vUv, vWorldFar, rayDir, worldPos, dist, isSky, occ);

    float highAltW = smoothstep(17.35, 15.15, uZoom);

    // 1. Sample crisp full-res backbuffer & depth-protected half-res bokeh
    vec3 sharpSrgb = texture2D(uColorTex, vUv).rgb;
    vec4 dofSample = texture2D(uDofTex, vUv);

    vec3 sharpLin = pow(max(sharpSrgb, vec3(0.0)), vec3(2.2));
    vec3 dofLin   = pow(max(dofSample.rgb, vec3(0.0)), vec3(2.2));

    float fullCoC = computeAbsCoC(dist, isSky, highAltW);
    // Use min-biased CoC blend near sharp foreground silhouettes to avoid any blur bleed
    float coc = mix(fullCoC, min(fullCoC, dofSample.a), 0.35);
    float dofBlend = smoothstep(0.05, 0.82, coc) * clamp(uDofIntensity, 0.0, 1.5);
    dofBlend = clamp(dofBlend, 0.0, 0.92);

    vec3 col = mix(sharpLin, dofLin, dofBlend);

    // 1.5 Infinite-Distance Curved-Ceiling Procedural Sky-Dome Clouds (Cumulus + High Cirrus)
    //     Renders strictly on sky pixels (never far-plane clipped at any zoom 12.6..20.5) before horizon fog & Tyndall!
    vec3 sunDir = normalize(uSunDir);
    float sunDot = max(dot(rayDir, sunDir), 0.0);
    float mieWarm = pow(sunDot, 5.0);

    if (isSky > 0.005 && uCloudIntensity > 0.005 && rayDir.y > -0.005) {
      float skyElev = max(rayDir.y, 0.0);
      vec2 skyP = rayDir.xz / (skyElev + 0.155);
      vec2 drift1 = vec2(uTime * 0.0065, -uTime * 0.0032);
      vec2 drift2 = vec2(uTime * 0.0038, -uTime * 0.0020);

      // Layer 1: puffy domain-warped sky cumulus with directional sun-offset self-shadow
      vec2 p1 = skyP * 0.42 + drift1;
      vec2 w1 = vec2(
        skyFbm3(p1 * 0.85 + vec2(3.1, 7.4)),
        skyFbm3(p1 * 0.85 + vec2(12.6, 4.9))
      ) - 0.5;
      float c1 = skyFbm3(p1 + w1 * 1.15);
      float cDetail = skyNoise(p1 * 3.1 - w1 * 0.65);
      float cumu = smoothstep(0.46, 0.80, c1 * 0.78 + cDetail * 0.24);

      vec2 sunOff = normalize(sunDir.xz + vec2(1e-4)) * 0.14;
      float cSun = skyFbm3(p1 + w1 * 1.15 + sunOff);
      float lit = clamp((c1 - cSun) * 2.8 + 0.52, 0.0, 1.0);

      // Layer 2: delicate stretched high-altitude cirrus wisps
      vec2 p2 = skyP * vec2(0.18, 0.52) + drift2 + vec2(6.5, 2.1);
      float cir = smoothstep(0.54, 0.86, skyFbm3(p2)) * 0.36;

      float horizonFade = smoothstep(0.0, 0.075, skyElev) * (1.0 - smoothstep(0.68, 0.98, skyElev) * 0.35);
      float cloudCov = clamp((cumu * 0.78 + cir * (1.0 - cumu * 0.6)) * horizonFade * clamp(uCloudIntensity, 0.0, 1.5), 0.0, 0.88);

      if (cloudCov > 0.004) {
        vec3 horizonLin = pow(max(uSkyHorizon, vec3(0.0)), vec3(2.2));
        vec3 sunLin = pow(max(uSunColor, vec3(0.0)), vec3(2.2));
        float silver = pow(sunDot, 5.0) * (1.0 - cumu * 0.48) * (1.0 - uNightGlow * 0.88);

        vec3 dayBase = vec3(0.38, 0.49, 0.66);
        vec3 dayTop  = vec3(0.96, 0.95, 0.92);
        vec3 dayCol  = mix(dayBase, dayTop, lit) + sunLin * silver * 0.42;

        vec3 goldBase = vec3(0.22, 0.13, 0.20);
        vec3 goldTop  = vec3(1.18, 0.52, 0.20);
        vec3 goldCol  = mix(goldBase, goldTop, lit) + vec3(1.35, 0.62, 0.22) * silver * 0.75;

        vec3 blueBase = vec3(0.045, 0.068, 0.155);
        vec3 blueTop  = vec3(0.46, 0.28, 0.34);
        vec3 blueCol  = mix(blueBase, blueTop, lit) + vec3(0.72, 0.32, 0.22) * silver * 0.45;

        vec3 nightCol = mix(vec3(0.008, 0.014, 0.036), vec3(0.028, 0.048, 0.095), lit);

        vec3 cloudCol = mix(dayCol, goldCol, uGoldenW);
        cloudCol = mix(cloudCol, blueCol, uBlueW * 0.78);
        cloudCol = mix(cloudCol, nightCol, uNightGlow);
        cloudCol = mix(cloudCol, horizonLin, (1.0 - smoothstep(0.02, 0.18, skyElev)) * 0.45);

        float nightTame = mix(1.0, 0.58, uNightGlow);
        col = mix(col, cloudCol, cloudCov * isSky * nightTame);
      }
    }

    // 2. Layer 1: Aerial Perspective Height Fog + Mie Sunward Warm Scatter
    // Anchored relative to uFocusDist so Xinglong Lake & focal landmarks stay vibrant & crisp,
    // while mid-far city & horizon dissolve smoothly into the sky with ZERO cutoff ring!

    if (uFogIntensity > 0.005) {
      float fRef = max(uFocusDist, 180.0);
      // Keep the focal lake & primary architecture crisp (only ~4-8% airy breath), build haze strongly beyond focus!
      float fogStart = fRef * mix(0.95, 0.88, highAltW);
      float effectiveDist = max(0.0, dist - fogStart);

      // Gentle ambient air depth across the basin + exponential far-field horizon fade
      float altDensity = mix(0.18, 1.0, highAltW);
      float baseBeta = mix(0.00014, 0.00019, uGoldenW) * mix(1.0, 0.78, uNightGlow);
      float heightAtten = exp(-max(worldPos.y, 0.0) / 145.0) * 0.74 + 0.26;

      float farFog = 1.0 - exp(-effectiveDist * baseBeta * heightAtten * altDensity * uFogIntensity);
      // Subtle airy veil on distant-side panorama (capped so center lake retains full emerald/golden clarity!)
      float nearAir = smoothstep(fRef * 0.45, fRef * 1.15, dist) * 0.065 * altDensity * min(1.0, uFogIntensity);
      float groundFog = clamp(nearAir + farFog * 0.82, 0.0, 0.84 * min(1.12, uFogIntensity));

      // Smooth horizon atmospheric veil so distant ground seamlessly melts into MapLibre sky with ZERO edge!
      float horizonProximity = exp(-abs(rayDir.y) * 16.0);
      float skyHorizonVeil = exp(-max(rayDir.y, 0.0) * 18.0) * 0.62 * altDensity * min(1.0, uFogIntensity);
      float fogFactor = mix(groundFog, skyHorizonVeil, isSky);
      // Ensure the immediate horizon line blends continuously across isSky 0 -> 1
      fogFactor = max(fogFactor, horizonProximity * 0.42 * altDensity * min(1.0, uFogIntensity) * smoothstep(2600.0, 9000.0, dist));

      // Basemap-aware & solar-aware aerial fog color (in linear space!)
      vec3 horizonLin = pow(max(uSkyHorizon, vec3(0.0)), vec3(2.2));
      vec3 sunLin     = pow(max(uSunColor, vec3(0.0)), vec3(2.2));

      vec3 dayFog = mix(horizonLin, vec3(0.62, 0.76, 0.88), 0.34);
      vec3 satFog = mix(horizonLin, vec3(0.42, 0.58, 0.74), 0.40);
      dayFog = mix(dayFog, satFog, uSatBasemap);

      // Clean luminous sunset mist (avoids muddy beige!)
      vec3 goldFog = mix(vec3(0.76, 0.38, 0.22), horizonLin, 0.48);
      // Deep crisp midnight indigo at night (avoids flat gray washout!)
      vec3 nightFog = mix(
        vec3(0.005, 0.011, 0.032),
        vec3(0.022, 0.020, 0.030),
        exp(-max(worldPos.y, 0.0) / 50.0) * 0.45
      );

      vec3 fogCol = mix(dayFog, goldFog, uGoldenW);
      fogCol = mix(fogCol, nightFog, uNightGlow);
      if (uDarkBasemap > 0.5 && uNightGlow < 0.5) {
        fogCol = mix(fogCol, vec3(0.018, 0.038, 0.072), 0.68);
      }

      // Forward Mie solar scatter warms the distant horizon toward the sun
      fogCol += sunLin * mieWarm * mix(0.24, 0.68, uGoldenW) * (1.0 - uNightGlow * 0.90);

      col = mix(col, fogCol, fogFactor);
    }

    // 3. Dual-Mode Tyndall Shafts + Soft Sunward Mie Atmospheric Halo (with white-roof highlight guard!)
    vec3 shafts = texture2D(uTyndallTex, vUv).rgb;
    if (uTyndallIntensity > 0.005) {
      float horizonProximity = exp(-abs(rayDir.y - max(sunDir.y * 0.32, 0.02)) * 3.8);
      float sunHalo = pow(sunDot, 8.0) * 0.16 + pow(sunDot, 32.0) * 0.28;
      vec3 haloCol = pow(max(uSunColor, vec3(0.0)), vec3(2.2))
        * sunHalo
        * horizonProximity
        * mix(0.40, 1.05, uGoldenW)
        * (1.0 - uNightGlow * 0.92)
        * clamp(uSunIntensity * 0.48, 0.15, 1.2)
        * min(1.25, uTyndallIntensity);

      vec3 totalLight = shafts + haloCol * mix(0.45, 1.0, highAltW);
      // White-roof highlight guard prevents sunlit white building rooftops from clipping while keeping air/lake luminous
      float srcLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float roofGuard = mix(1.0 - smoothstep(0.58, 0.98, srcLuma) * 0.56, 1.0, isSky);
      col += (totalLight * roofGuard) / (vec3(1.0) + col * 0.74);
    }

    // 4. Subtle Foreground Solar Ambient Grade (harmonizes Golden Hour / Blue Hour foreground ground with 3D lighting)
    col *= mix(vec3(1.0), vec3(1.045, 0.975, 0.885), uGoldenW * (1.0 - isSky) * 0.36);
    col *= mix(vec3(1.0), vec3(0.86, 0.92, 1.06), uBlueW * (1.0 - isSky) * 0.30);

    // 5. Filmic Micro-Grade & Restrained Optical Vignette
    vec2 centered = (vUv - 0.5) * 1.42;
    float vigStrength = mix(0.085, 0.145, max(uGoldenW, uNightGlow)) * mix(0.55, 1.0, highAltW);
    float vignette = 1.0 - smoothstep(0.58, 1.42, length(centered)) * vigStrength;
    col *= vignette;

    // Gentle S-curve tonal polish (keeps architectural shadows airy & highlights creamy)
    col = clamp(col, vec3(0.0), vec3(1.0));
    vec3 srgb = pow(col, vec3(1.0 / 2.2));
    vec3 polished = srgb * srgb * (3.0 - 2.0 * srgb);
    srgb = mix(srgb, polished, 0.065);

    gl_FragColor = vec4(srgb, 1.0);
  }
`;

export class AtmospherePipeline {
  private useHalfFloat: boolean;
  private sceneCopyRT: THREE.WebGLRenderTarget;
  private depthRT: THREE.WebGLRenderTarget;
  private tyndallRT: THREE.WebGLRenderTarget;
  private tyndallBlurRT: THREE.WebGLRenderTarget;
  private dofRT: THREE.WebGLRenderTarget;

  private quadScene: THREE.Scene;
  private quadCam: THREE.OrthographicCamera;
  private quadGeo: THREE.PlaneGeometry;
  private quadMesh: THREE.Mesh;

  private depthOverrideMat: THREE.ShaderMaterial;
  private tyndallMat: THREE.ShaderMaterial;
  private tyndallBlurMat: THREE.ShaderMaterial;
  private dofMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;

  private viewProjMat = new THREE.Matrix4();
  private invViewProjMat = new THREE.Matrix4();
  private farOrigin = new THREE.Vector4();
  private farRight = new THREE.Vector4();
  private farTop = new THREE.Vector4();
  private farDX = new THREE.Vector4();
  private farDY = new THREE.Vector4();
  private camForward = new THREE.Vector3();
  private tyndallTexel = new THREE.Vector2(1 / 480, 1 / 300);
  private dofTexel = new THREE.Vector2(1 / 640, 1 / 400);

  private lastBufW = 0;
  private lastBufH = 0;
  private sceneCopyInitialized = false;

  constructor(renderer: THREE.WebGLRenderer) {
    const gl = renderer.getContext();
    const isWebGL2 = renderer.capabilities.isWebGL2;
    this.useHalfFloat =
      isWebGL2 &&
      Boolean(
        gl.getExtension('EXT_color_buffer_float') ||
          gl.getExtension('EXT_color_buffer_half_float'),
      );

    const hdrType = this.useHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;

    this.sceneCopyRT = new THREE.WebGLRenderTarget(640, 400, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    // NearestFilter on depthRT eliminates interpolated edge depth halos around 3D skyscrapers!
    this.depthRT = new THREE.WebGLRenderTarget(480, 300, {
      type: hdrType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    const tyndallOpts: THREE.RenderTargetOptions = {
      type: hdrType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    };
    this.tyndallRT = new THREE.WebGLRenderTarget(480, 300, tyndallOpts);
    this.tyndallBlurRT = new THREE.WebGLRenderTarget(480, 300, tyndallOpts);

    this.dofRT = new THREE.WebGLRenderTarget(576, 360, {
      type: THREE.UnsignedByteType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
    });

    this.quadScene = new THREE.Scene();
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quadGeo = new THREE.PlaneGeometry(2, 2);

    const sqrtDepthFlag = this.useHalfFloat ? 0.0 : 1.0;

    this.depthOverrideMat = new THREE.ShaderMaterial({
      uniforms: {
        uCamPos: { value: new THREE.Vector3() },
        uSqrtDepth: { value: sqrtDepthFlag },
      },
      vertexShader: DEPTH_OCCLUDER_VERT,
      fragmentShader: DEPTH_OCCLUDER_FRAG,
      side: THREE.FrontSide,
      depthTest: true,
      depthWrite: true,
      toneMapped: false,
    });

    this.tyndallMat = new THREE.ShaderMaterial({
      uniforms: {
        uDepthTex: { value: this.depthRT.texture },
        uViewProj: { value: new THREE.Matrix4() },
        uFarOrigin: { value: new THREE.Vector4() },
        uFarDX: { value: new THREE.Vector4() },
        uFarDY: { value: new THREE.Vector4() },
        uCamPos: { value: new THREE.Vector3() },
        uCamForward: { value: new THREE.Vector3(0, 0, -1) },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
        uSunColor: { value: new THREE.Color(1, 0.95, 0.87) },
        uSunIntensity: { value: 2.2 },
        uNightGlow: { value: 0 },
        uGoldenW: { value: 0 },
        uZoom: { value: 14.12 },
        uTime: { value: 0 },
        uSqrtDepth: { value: sqrtDepthFlag },
        uTyndallIntensity: { value: 1.0 },
      },
      vertexShader: RAY_FULLSCREEN_VERT,
      fragmentShader: TYNDALL_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.tyndallBlurMat = new THREE.ShaderMaterial({
      uniforms: {
        uSource: { value: this.tyndallRT.texture },
        uStep: { value: new THREE.Vector2(1 / 480, 0) },
      },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: TYNDALL_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.dofMat = new THREE.ShaderMaterial({
      uniforms: {
        uColorTex: { value: this.sceneCopyRT.texture },
        uDepthTex: { value: this.depthRT.texture },
        uFarOrigin: { value: new THREE.Vector4() },
        uFarDX: { value: new THREE.Vector4() },
        uFarDY: { value: new THREE.Vector4() },
        uCamPos: { value: new THREE.Vector3() },
        uTexelSize: { value: new THREE.Vector2(1 / 640, 1 / 400) },
        uFocusDist: { value: 1800 },
        uZoom: { value: 14.12 },
        uSqrtDepth: { value: sqrtDepthFlag },
        uDofIntensity: { value: 1.0 },
      },
      vertexShader: RAY_FULLSCREEN_VERT,
      fragmentShader: DOF_BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      uniforms: {
        uColorTex: { value: this.sceneCopyRT.texture },
        uDofTex: { value: this.dofRT.texture },
        uDepthTex: { value: this.depthRT.texture },
        uTyndallTex: { value: this.tyndallRT.texture },
        uFarOrigin: { value: new THREE.Vector4() },
        uFarDX: { value: new THREE.Vector4() },
        uFarDY: { value: new THREE.Vector4() },
        uCamPos: { value: new THREE.Vector3() },
        uSunDir: { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
        uSunColor: { value: new THREE.Color(1, 0.95, 0.87) },
        uSkyHorizon: { value: new THREE.Color(0.76, 0.88, 0.97) },
        uSkyZenith: { value: new THREE.Color(0.24, 0.54, 0.88) },
        uSunIntensity: { value: 2.2 },
        uNightGlow: { value: 0 },
        uGoldenW: { value: 0 },
        uBlueW: { value: 0 },
        uZoom: { value: 14.12 },
        uFocusDist: { value: 1800 },
        uSqrtDepth: { value: sqrtDepthFlag },
        uDarkBasemap: { value: 0 },
        uSatBasemap: { value: 0 },
        uFogIntensity: { value: 1.0 },
        uCloudIntensity: { value: 1.0 },
        uDofIntensity: { value: 1.0 },
        uTyndallIntensity: { value: 1.0 },
        uTime: { value: 0 },
      },
      vertexShader: RAY_FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      transparent: false,
      toneMapped: false,
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.compositeMat);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  private ensureSize(bufW: number, bufH: number): void {
    if (bufW === this.lastBufW && bufH === this.lastBufH) return;
    this.lastBufW = bufW;
    this.lastBufH = bufH;

    this.sceneCopyRT.setSize(bufW, bufH);
    this.sceneCopyInitialized = false;

    const dw = Math.max(320, Math.min(960, Math.round(bufW * 0.5)));
    const dh = Math.max(200, Math.min(600, Math.round(bufH * 0.5)));
    this.depthRT.setSize(dw, dh);

    const tw = Math.max(320, Math.min(800, Math.round(bufW * 0.5)));
    const th = Math.max(200, Math.min(500, Math.round(bufH * 0.5)));
    this.tyndallRT.setSize(tw, th);
    this.tyndallBlurRT.setSize(tw, th);
    this.tyndallTexel.set(1 / tw, 1 / th);

    const bw = Math.max(384, Math.min(1152, Math.round(bufW * 0.6)));
    const bh = Math.max(240, Math.min(720, Math.round(bufH * 0.6)));
    this.dofRT.setSize(bw, bh);
    this.dofTexel.set(1 / bw, 1 / bh);
    this.dofMat.uniforms.uTexelSize.value.copy(this.dofTexel);
  }

  render(
    renderer: THREE.WebGLRenderer,
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    bufW: number,
    bufH: number,
    params: AtmosphereRenderParams,
    beforeDepthPass?: () => void,
    afterDepthPass?: () => void,
  ): void {
    if (!params.settings.enabled || bufW <= 0 || bufH <= 0) return;
    this.ensureSize(bufW, bufH);

    const prevFBO = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    // 1. Ensure sceneCopyRT's WebGLTexture is allocated at exact bufW x bufH before copyTexSubImage2D
    if (!this.sceneCopyInitialized) {
      renderer.resetState();
      renderer.setRenderTarget(this.sceneCopyRT);
      renderer.clear(true, false, false);
      renderer.setRenderTarget(null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFBO);
      this.sceneCopyInitialized = true;
    }

    // 2. Pass B: Snapshot live composited MapLibre basemap + Three.js framebuffer into sceneCopyRT
    const copyProps = renderer.properties.get(this.sceneCopyRT.texture) as {
      __webglTexture?: WebGLTexture;
    };
    const copyGlTex = copyProps.__webglTexture;
    if (!copyGlTex) return;

    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFBO);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, copyGlTex);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, bufW, bufH);
    gl.bindTexture(gl.TEXTURE_2D, null);
    renderer.resetState();

    // Precompute exact homogeneous far-plane basis vectors (zero per-pixel matrix multiplies!)
    this.viewProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.invViewProjMat.copy(this.viewProjMat).invert();
    this.farOrigin.set(-1, -1, 1, 1).applyMatrix4(this.invViewProjMat);
    this.farRight.set(1, -1, 1, 1).applyMatrix4(this.invViewProjMat);
    this.farTop.set(-1, 1, 1, 1).applyMatrix4(this.invViewProjMat);
    this.farDX.subVectors(this.farRight, this.farOrigin);
    this.farDY.subVectors(this.farTop, this.farOrigin);

    const mw = camera.matrixWorld.elements;
    this.camForward.set(-mw[8], -mw[9], -mw[10]).normalize();

    const { solar, basemap, zoom, focusDistance, timeSec, settings } = params;
    const goldenW =
      Math.max(0, 1 - Math.abs(solar.altitudeDeg - 10) / 15) * (1 - solar.nightGlow);
    const blueLow = Math.max(0, Math.min(1, (solar.altitudeDeg - -9) / 8));
    const blueHigh = Math.max(0, Math.min(1, (solar.altitudeDeg - 1) / 8));
    const blueW =
      blueLow * blueLow * (3 - 2 * blueLow) * (1 - blueHigh * blueHigh * (3 - 2 * blueHigh));
    const isDark = basemap === 'dark' ? 1.0 : 0.0;
    const isSat = basemap === 'satellite' ? 1.0 : 0.0;

    // 3. Pass A: Half-res 3D linear distance & skyline occluder pass
    const prevOverride = scene.overrideMaterial;
    this.depthOverrideMat.uniforms.uCamPos.value.copy(camera.position);

    beforeDepthPass?.();
    renderer.shadowMap.autoUpdate = false;
    scene.overrideMaterial = this.depthOverrideMat;
    renderer.resetState();
    renderer.setRenderTarget(this.depthRT);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);
    scene.overrideMaterial = prevOverride;
    afterDepthPass?.();

    // 4. Pass C: Dual-Mode Tyndall (Volumetric Cloud-Gap Sunbeams + Skyline Crepuscular Rays) + Smooth Blur
    if (settings.tyndallIntensity > 0.005) {
      const tu = this.tyndallMat.uniforms;
      tu.uViewProj.value.copy(this.viewProjMat);
      tu.uFarOrigin.value.copy(this.farOrigin);
      tu.uFarDX.value.copy(this.farDX);
      tu.uFarDY.value.copy(this.farDY);
      tu.uCamPos.value.copy(camera.position);
      tu.uCamForward.value.copy(this.camForward);
      tu.uSunDir.value.set(...solar.sunDir).normalize();
      tu.uSunColor.value.setRGB(...solar.sunColor);
      tu.uSunIntensity.value = solar.sunIntensity;
      tu.uNightGlow.value = solar.nightGlow;
      tu.uGoldenW.value = goldenW;
      tu.uZoom.value = zoom;
      tu.uTime.value = timeSec;
      tu.uTyndallIntensity.value = settings.tyndallIntensity;

      this.quadMesh.material = this.tyndallMat;
      renderer.setRenderTarget(this.tyndallRT);
      renderer.clear(true, false, false);
      renderer.render(this.quadScene, this.quadCam);

      // Separable 5-tap blur (H -> V) to dissolve IGN jitter into butter-smooth shafts
      this.quadMesh.material = this.tyndallBlurMat;
      this.tyndallBlurMat.uniforms.uSource.value = this.tyndallRT.texture;
      this.tyndallBlurMat.uniforms.uStep.value.set(this.tyndallTexel.x, 0);
      renderer.setRenderTarget(this.tyndallBlurRT);
      renderer.clear(true, false, false);
      renderer.render(this.quadScene, this.quadCam);

      this.tyndallBlurMat.uniforms.uSource.value = this.tyndallBlurRT.texture;
      this.tyndallBlurMat.uniforms.uStep.value.set(0, this.tyndallTexel.y);
      renderer.setRenderTarget(this.tyndallRT);
      renderer.clear(true, false, false);
      renderer.render(this.quadScene, this.quadCam);
    } else {
      renderer.setRenderTarget(this.tyndallRT);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);
    }

    // 5. Pass D1: 60% Resolution Depth-Protected Auto-Focus Bokeh Blur
    const du = this.dofMat.uniforms;
    du.uFarOrigin.value.copy(this.farOrigin);
    du.uFarDX.value.copy(this.farDX);
    du.uFarDY.value.copy(this.farDY);
    du.uCamPos.value.copy(camera.position);
    du.uFocusDist.value = focusDistance;
    du.uZoom.value = zoom;
    du.uDofIntensity.value = settings.dofIntensity;

    this.quadMesh.material = this.dofMat;
    renderer.setRenderTarget(this.dofRT);
    renderer.clear(true, false, false);
    renderer.render(this.quadScene, this.quadCam);

    // 6. Pass D2: Full-Screen Unified Composite straight onto MapLibre's live framebuffer
    renderer.setRenderTarget(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFBO);
    renderer.setViewport(0, 0, bufW, bufH);
    renderer.resetState();

    const cu = this.compositeMat.uniforms;
    cu.uFarOrigin.value.copy(this.farOrigin);
    cu.uFarDX.value.copy(this.farDX);
    cu.uFarDY.value.copy(this.farDY);
    cu.uCamPos.value.copy(camera.position);
    cu.uSunDir.value.set(...solar.sunDir).normalize();
    cu.uSunColor.value.setRGB(...solar.sunColor);
    cu.uSkyHorizon.value.setRGB(...solar.skyHorizon);
    cu.uSkyZenith.value.setRGB(...solar.skyZenith);
    cu.uSunIntensity.value = solar.sunIntensity;
    cu.uNightGlow.value = solar.nightGlow;
    cu.uGoldenW.value = goldenW;
    cu.uBlueW.value = blueW;
    cu.uZoom.value = zoom;
    cu.uFocusDist.value = focusDistance;
    cu.uDarkBasemap.value = isDark;
    cu.uSatBasemap.value = isSat;
    cu.uFogIntensity.value = settings.fogIntensity;
    cu.uCloudIntensity.value = settings.cloudIntensity;
    cu.uDofIntensity.value = settings.dofIntensity;
    cu.uTyndallIntensity.value = settings.tyndallIntensity;
    cu.uTime.value = timeSec;

    this.quadMesh.material = this.compositeMat;
    renderer.render(this.quadScene, this.quadCam);

    // Cleanly restore MapLibre GL state
    gl.bindFramebuffer(gl.FRAMEBUFFER, prevFBO);
    renderer.setViewport(0, 0, bufW, bufH);
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.resetState();
  }

  dispose(): void {
    this.sceneCopyRT.dispose();
    this.depthRT.dispose();
    this.tyndallRT.dispose();
    this.tyndallBlurRT.dispose();
    this.dofRT.dispose();
    this.quadGeo.dispose();
    this.depthOverrideMat.dispose();
    this.tyndallMat.dispose();
    this.tyndallBlurMat.dispose();
    this.dofMat.dispose();
    this.compositeMat.dispose();
  }
}
