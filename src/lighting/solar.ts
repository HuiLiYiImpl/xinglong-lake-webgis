import type { SolarState } from '../geo/types';

// Real Chengdu Xinglong Lake coordinates (30.40°N, 104.09°E), UTC+8 Beijing Time
const LAT_DEG = 30.4;
const LNG_DEG = 104.09;
const TZ_OFFSET = 8; // UTC+8
// Clear early-autumn Chengdu solar declination (Sept 22 / clear warm afternoon sun at 15:30)
const DAY_OF_YEAR = 258;

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerp3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * NOAA / Spencer solar position for Chengdu (30.40°N, 104.09°E, UTC+8).
 * Note: Because Chengdu sits ~16° west of 120°E Beijing standard meridian,
 * true solar noon occurs around ~13:00 CST and golden sunset around ~18:45–19:00 CST.
 */
export function computeChengduSolar(hours: number): SolarState {
  const gamma = ((2 * Math.PI) / 365) * (DAY_OF_YEAR - 1 + (hours - 12) / 24);

  // Equation of time (minutes)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  // Solar declination (radians)
  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  // True solar time (minutes)
  const timeOffset = eqTime + 4 * LNG_DEG - 60 * TZ_OFFSET;
  const trueSolarTime = hours * 60 + timeOffset;
  const hourAngleRad = ((trueSolarTime / 4) - 180) * DEG2RAD;
  const latRad = LAT_DEG * DEG2RAD;

  const sinAlt =
    Math.sin(latRad) * Math.sin(decl) +
    Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngleRad);
  const altRad = Math.asin(clamp(sinAlt, -1, 1));
  const altitudeDeg = altRad * RAD2DEG;

  const cosAlt = Math.max(Math.cos(altRad), 1e-4);
  const cosAz = clamp(
    (Math.sin(decl) - Math.sin(latRad) * sinAlt) / (Math.cos(latRad) * cosAlt),
    -1,
    1,
  );
  let azimuthDeg = Math.acos(cosAz) * RAD2DEG;
  if (hourAngleRad > 0) azimuthDeg = 360 - azimuthDeg;

  const azRad = azimuthDeg * DEG2RAD;

  // Convert (alt, az from North CW) -> Three.js local (+X East, +Y Up, +Z South)
  // For low/night sun, clamp directional key light elevation gently for soft moonlight rim
  const isMoon = altitudeDeg < -3;
  const effAltRad = isMoon ? 24 * DEG2RAD : Math.max(altitudeDeg, 4.5) * DEG2RAD;
  const effAzRad = isMoon ? (azimuthDeg + 150) * DEG2RAD : azRad;

  const sunDir: [number, number, number] = [
    Math.cos(effAltRad) * Math.sin(effAzRad),
    Math.sin(effAltRad),
    -Math.cos(effAltRad) * Math.cos(effAzRad),
  ];

  // Continuous atmospheric phase weights based on true solar altitude
  const dayW = smoothstep(-2, 18, altitudeDeg);
  const highDayW = smoothstep(14, 42, altitudeDeg);
  const goldenW = smoothstep(-5, 6, altitudeDeg) * (1 - smoothstep(10, 26, altitudeDeg));
  const blueW = smoothstep(-10, -2, altitudeDeg) * (1 - smoothstep(1, 9, altitudeDeg));
  const nightGlow = clamp(1 - smoothstep(-2, 13, altitudeDeg), 0, 1);

  // Sun / key light color & intensity
  let sunColor: [number, number, number] = [0.46, 0.62, 0.92]; // moonlight cool blue
  sunColor = lerp3(sunColor, [1.0, 0.56, 0.26], clamp(goldenW * 1.15, 0, 1));
  sunColor = lerp3(sunColor, [1.0, 0.95, 0.87], highDayW);
  const sunIntensity = isMoon
    ? 0.42
    : lerp(0.55, 2.75, dayW) + goldenW * 0.55;

  // Sky zenith, horizon, ground colors (used by procedural PMREM sky env & water Fresnel!)
  let skyZenith: [number, number, number] = [0.03, 0.06, 0.14]; // night indigo
  skyZenith = lerp3(skyZenith, [0.10, 0.20, 0.44], blueW);
  skyZenith = lerp3(skyZenith, [0.22, 0.40, 0.72], goldenW);
  skyZenith = lerp3(skyZenith, [0.24, 0.54, 0.88], highDayW);

  let skyHorizon: [number, number, number] = [0.06, 0.11, 0.22];
  skyHorizon = lerp3(skyHorizon, [0.26, 0.34, 0.58], blueW);
  skyHorizon = lerp3(skyHorizon, [0.98, 0.62, 0.38], clamp(goldenW * 1.1, 0, 1));
  skyHorizon = lerp3(skyHorizon, [0.76, 0.88, 0.97], highDayW);

  let skyGround: [number, number, number] = [0.04, 0.06, 0.09];
  skyGround = lerp3(skyGround, [0.24, 0.26, 0.28], goldenW * 0.8);
  skyGround = lerp3(skyGround, [0.64, 0.68, 0.70], dayW);

  const hemiSkyColor = lerp3(skyHorizon, skyZenith, 0.35);
  const hemiGroundColor = skyGround;
  const hemiIntensity = lerp(0.45, 1.15, dayW) + blueW * 0.18;

  // Masterplan Deep Prussian Navy-Teal Center -> Soft Silky Coastal Teal Shallows
  let waterDeep: [number, number, number] = [0.015, 0.055, 0.100];
  waterDeep = lerp3(waterDeep, [0.025, 0.108, 0.178], blueW);
  waterDeep = lerp3(waterDeep, [0.038, 0.150, 0.225], goldenW);
  waterDeep = lerp3(waterDeep, [0.044, 0.182, 0.272], dayW);

  let waterShallow: [number, number, number] = [0.036, 0.120, 0.162];
  waterShallow = lerp3(waterShallow, [0.074, 0.238, 0.292], blueW);
  waterShallow = lerp3(waterShallow, [0.102, 0.305, 0.352], goldenW);
  waterShallow = lerp3(waterShallow, [0.116, 0.348, 0.396], dayW);

  const exposure = lerp(0.88, 1.12, dayW) + goldenW * 0.08;
  const isDarkTheme = altitudeDeg < 4.0;

  return {
    hours,
    altitudeDeg,
    azimuthDeg,
    sunDir,
    sunIntensity,
    sunColor,
    hemiSkyColor,
    hemiGroundColor,
    hemiIntensity,
    skyZenith,
    skyHorizon,
    skyGround,
    waterDeep,
    waterShallow,
    nightGlow,
    exposure,
    isDarkTheme,
  };
}

export function formatTimeHHMM(hours: number): string {
  const clamped = clamp(hours, 0, 23.99);
  const h = Math.floor(clamped);
  const m = Math.round((clamped - h) * 60);
  const hh = m === 60 ? h + 1 : h;
  const mm = m === 60 ? 0 : m;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
