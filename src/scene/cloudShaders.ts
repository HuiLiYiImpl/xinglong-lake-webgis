export const CUMULUS_VERT = /* glsl */ `
  attribute vec4 aPuffPos;   // xyz = world position, w = normalized height in cluster (0 base .. 1 crown)
  attribute vec4 aPuffStyle; // x = sizeX, y = sizeY, z = rotZ, w = seed

  varying vec2 vLocalPos;
  varying vec3 vWorldPos;
  varying float vHeightNorm;
  varying float vSeed;
  varying vec3 vCamRight;
  varying vec3 vCamUp;
  varying vec3 vCamFwd;

  void main() {
    // Extract active camera basis from viewMatrix (works identically for main & mirrored reflection cameras)
    vec3 camRight = normalize(vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
    vec3 camUp    = normalize(vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]));
    vec3 camFwd   = normalize(cross(camUp, camRight));

    float c = cos(aPuffStyle.z);
    float s = sin(aPuffStyle.z);
    vec2 rotLocal = vec2(
      position.x * c - position.y * s,
      position.x * s + position.y * c
    );
    vec2 scaled = rotLocal * aPuffStyle.xy;

    vec3 worldPos = aPuffPos.xyz + camRight * scaled.x + camUp * scaled.y;

    vLocalPos = position.xy * 2.0;
    vWorldPos = worldPos;
    vHeightNorm = aPuffPos.w;
    vSeed = aPuffStyle.w;
    vCamRight = camRight;
    vCamUp = camUp;
    vCamFwd = camFwd;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const CLOUD_NOISE_GLSL = /* glsl */ `
  vec2 cHash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy) * 2.0 - 1.0;
  }

  float cGnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    float va = dot(normalize(cHash22(i + vec2(0.0, 0.0)) + 1e-4), f - vec2(0.0, 0.0));
    float vb = dot(normalize(cHash22(i + vec2(1.0, 0.0)) + 1e-4), f - vec2(1.0, 0.0));
    float vc = dot(normalize(cHash22(i + vec2(0.0, 1.0)) + 1e-4), f - vec2(0.0, 1.0));
    float vd = dot(normalize(cHash22(i + vec2(1.0, 1.0)) + 1e-4), f - vec2(1.0, 1.0));
    return mix(mix(va, vb, u.x), mix(vc, vd, u.x), u.y) * 0.5 + 0.5;
  }

  float cFbm4(vec2 p) {
    float v = 0.0;
    float a = 0.50;
    mat2 rot = mat2(0.78, -0.625, 0.625, 0.78);
    for (int i = 0; i < 4; i++) {
      v += a * cGnoise(p);
      p = rot * p * 2.03 + vec2(13.7, 29.1);
      a *= 0.50;
    }
    return v;
  }
`;

export const CUMULUS_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uSkyHorizon;
  uniform float uNightGlow;
  uniform float uGoldenW;
  uniform float uBlueW;
  uniform float uCloudIntensity;
  uniform float uDarkBasemap;
  uniform float uSatBasemap;
  uniform float uPositronBasemap;

  varying vec2 vLocalPos;
  varying vec3 vWorldPos;
  varying float vHeightNorm;
  varying float vSeed;
  varying vec3 vCamRight;
  varying vec3 vCamUp;
  varying vec3 vCamFwd;

  ${CLOUD_NOISE_GLSL}

  void main() {
    float r = length(vLocalPos);
    if (r > 0.98 || uCloudIntensity < 0.005) discard;

    // Three.js built-in cameraPosition stays accurate in both main & planar reflection passes
    vec3 toFrag = vWorldPos - cameraPosition;
    float camDist = length(toFrag);
    vec3 rayDir = toFrag / max(camDist, 1e-3);

    float nearCamFade = smoothstep(200.0, 560.0, camDist);
    float edgeWrapFade = 1.0 - smoothstep(3750.0, 4750.0, max(abs(vWorldPos.x), abs(vWorldPos.z)));
    if (nearCamFade * edgeWrapFade < 0.005) discard;

    // Multi-scale domain-warped FBM carved by radial falloff -> genuine scalloped cauliflower edges (zero oval disc look!)
    vec2 seedOff = vec2(vSeed * 19.7, vSeed * 11.3);
    vec2 p = vLocalPos * 2.15 + seedOff;
    vec2 evolve = vec2(uTime * 0.025, -uTime * 0.012);
    vec2 warp = vec2(
      cFbm4(p * 0.72 + evolve),
      cFbm4(p * 0.72 - evolve * 0.75 + vec2(6.4, 14.2))
    ) - 0.5;
    float baseFbm = cFbm4(p + warp * 1.15 + evolve * 0.45);
    float fineFbm = cFbm4(p * 2.35 - warp * 0.85 + vec2(15.3, 4.7));
    float billow = 1.0 - abs(cGnoise(p * 1.65 + warp * 0.65) * 2.0 - 1.0);
    float shapeNoise = baseFbm * 0.56 + fineFbm * 0.26 + billow * 0.18;

    // Carve irregular cumulus silhouette: noise directly displaces radial contour
    float borderGuard = 1.0 - smoothstep(0.76, 0.98, r);
    float cloudField = shapeNoise * 1.18 - r * 0.96 + 0.12;
    float density = smoothstep(0.05, 0.44, cloudField) * borderGuard;
    if (density < 0.008) discard;

    // 3D spherical-puff world-space normal + cluster vertical self-shadowing + internal lobe shading
    vec3 sunDir = normalize(uSunDir);
    float nz = sqrt(max(0.08, 1.0 - min(0.92, dot(vLocalPos, vLocalPos))));
    vec3 nWorld = normalize(
      vCamRight * (vLocalPos.x * 1.15) +
      vCamUp * (vLocalPos.y * 1.15) -
      vCamFwd * nz
    );
    float sunWrap = clamp(dot(nWorld, sunDir) * 0.50 + 0.52, 0.0, 1.0);
    float topLight = clamp(vHeightNorm * 0.62 + (vLocalPos.y * 0.5 + 0.5) * 0.38, 0.0, 1.0);
    float lobeRelief = (fineFbm - 0.5) * 0.32 + (billow - 0.5) * 0.20;
    float lit = clamp(sunWrap * 0.46 + topLight * 0.54 + lobeRelief, 0.0, 1.0);

    float sunDot = max(dot(rayDir, sunDir), 0.0);
    float silverLining = pow(sunDot, 5.0) * (1.0 - density * 0.58) * (1.0 - uNightGlow * 0.85);

    // 4-phase Chengdu solar color grading
    vec3 dayBase = mix(vec3(0.66, 0.75, 0.86), vec3(0.60, 0.71, 0.84), uPositronBasemap);
    vec3 dayTop  = vec3(1.12, 1.10, 1.07);
    vec3 dayCol  = mix(dayBase, dayTop, smoothstep(0.16, 0.82, lit)) + uSunColor * silverLining * 0.42;

    vec3 goldBase = vec3(0.42, 0.33, 0.46);
    vec3 goldTop  = vec3(1.38, 0.82, 0.44);
    vec3 goldCol  = mix(goldBase, goldTop, smoothstep(0.14, 0.82, lit)) + vec3(1.50, 0.84, 0.42) * silverLining * 0.68;

    vec3 blueBase = vec3(0.18, 0.24, 0.40);
    vec3 blueTop  = vec3(0.78, 0.60, 0.66);
    vec3 blueCol  = mix(blueBase, blueTop, smoothstep(0.18, 0.86, lit)) + vec3(0.96, 0.62, 0.50) * silverLining * 0.45;

    vec3 nightCol = mix(vec3(0.06, 0.10, 0.20), vec3(0.17, 0.25, 0.40), smoothstep(0.22, 0.86, lit));

    vec3 col = mix(dayCol, goldCol, uGoldenW);
    col = mix(col, blueCol, uBlueW * 0.78);
    col = mix(col, nightCol, uNightGlow);
    col = mix(col, uSkyHorizon, 0.06 * (1.0 - uNightGlow));
    col = mix(col, col * vec3(0.58, 0.68, 0.88), uDarkBasemap * (1.0 - uNightGlow) * 0.42);
    col *= mix(1.0, 0.96, uSatBasemap * (1.0 - uNightGlow));

    float nightAlpha = mix(1.0, 0.54, uNightGlow);
    float alpha = pow(density, 0.82) * nearCamFade * edgeWrapFade * nightAlpha * 0.78 * clamp(uCloudIntensity, 0.0, 1.5);
    alpha = clamp(alpha, 0.0, 0.88);
    if (alpha < 0.005) discard;

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
