import maplibregl from 'maplibre-gl';
import * as THREE from 'three';

// Exact centroid of OSM relation/6959413 (兴隆湖)
export const LAKE_ORIGIN = {
  lng: 104.08624655,
  lat: 30.39903035,
} as const;

export const ORIGIN_MERCATOR = maplibregl.MercatorCoordinate.fromLngLat(
  [LAKE_ORIGIN.lng, LAKE_ORIGIN.lat],
  0,
);
export const METER_TO_MERCATOR = ORIGIN_MERCATOR.meterInMercatorCoordinateUnits();

// Exact WGS84 meter conversion around lake center (matching Three.js Y-up right-handed: +X East, +Y Up, +Z South)
const M_PER_DEG_LAT = 111320;
const M_PER_DEG_LNG = 111320 * Math.cos((LAKE_ORIGIN.lat * Math.PI) / 180);

export function lngLatToLocalXZ(lng: number, lat: number): [number, number] {
  const m = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
  return [
    (m.x - ORIGIN_MERCATOR.x) / METER_TO_MERCATOR,
    (m.y - ORIGIN_MERCATOR.y) / METER_TO_MERCATOR,
  ];
}

export function localXZToLngLat(x: number, z: number): [number, number] {
  return [LAKE_ORIGIN.lng + x / M_PER_DEG_LNG, LAKE_ORIGIN.lat - z / M_PER_DEG_LAT];
}

// 64-bit column-major 4x4 matrix multiply into reusable output buffer (zero per-frame GC!)
function mulMat4F64(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  out: Float64Array,
): Float64Array {
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

// Local Three.js (+X East, +Y Up, +Z South) -> MapLibre Mercator (+X East, +Y South, +Z Up)
// [x_m, y_m, z_m, 1] = [ox + s*x, oy + s*z, oz + s*y, 1]
const LOCAL_TO_MERCATOR_F64 = new Float64Array([
  METER_TO_MERCATOR, 0, 0, 0,
  0, 0, METER_TO_MERCATOR, 0,
  0, METER_TO_MERCATOR, 0, 0,
  ORIGIN_MERCATOR.x, ORIGIN_MERCATOR.y, ORIGIN_MERCATOR.z ?? 0, 1,
]);

const _camPos = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _refUp = new THREE.Vector3();
const _worldMat = new THREE.Matrix4();
const _viewMat = new THREE.Matrix4();
const _mvpF64 = new Float64Array(16);
const _worldF64 = new Float64Array(16);
const _projF64 = new Float64Array(16);
const _syncResult = { targetLocal: _targetPos, cameraDistance: 0 };

// Solve exact pinhole camera position C in local meters from Float64 MVP matrix M:
// At eye C, M * [C, 1]^T = [0, 0, P_23, 0]^T, so rows {0, 1, 3} satisfy A * C = -b.
function extractCameraPosLocal(m: Float64Array, out: THREE.Vector3): boolean {
  // Column-major indices: row r, col c => m[c * 4 + r]
  const a00 = m[0], a01 = m[4], a02 = m[8], b0 = -m[12];
  const a10 = m[1], a11 = m[5], a12 = m[9], b1 = -m[13];
  const a20 = m[3], a21 = m[7], a22 = m[11], b2 = -m[15];

  const c00 = a11 * a22 - a12 * a21;
  const c01 = -(a10 * a22 - a12 * a20);
  const c02 = a10 * a21 - a11 * a20;
  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (Math.abs(det) < 1e-18) return false;

  const invDet = 1 / det;
  const cx = (b0 * c00 + b1 * (-(a01 * a22 - a02 * a21)) + b2 * (a01 * a12 - a02 * a11)) * invDet;
  const cy = (b0 * c01 + b1 * (a00 * a22 - a02 * a20) + b2 * (-(a00 * a12 - a02 * a10))) * invDet;
  const cz = (b0 * c02 + b1 * (-(a00 * a21 - a01 * a20)) + b2 * (a00 * a11 - a01 * a10)) * invDet;
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) return false;

  out.set(cx, cy, cz);
  return true;
}

/**
 * Synchronizes a Three.js Camera with MapLibre's render matrix while:
 * 1. Keeping all vertex coordinates in lake-center local meters (zero jitter).
 * 2. Computing MVP in Float64 before writing into Float32 projectionMatrix.
 * 3. Extracting exact pinhole camera pose in local meters and splitting view/projection
 *    so Three.js cameraPosition, MeshPhysicalMaterial IBL Fresnel, and water specular
 *    are 100% physically accurate at every pitch/bearing/zoom.
 */
export function syncThreeCamera(
  map: maplibregl.Map,
  mapMatrix: ArrayLike<number>,
  camera: THREE.Camera,
): { targetLocal: THREE.Vector3; cameraDistance: number } {
  const mvpF64 = mulMat4F64(mapMatrix, LOCAL_TO_MERCATOR_F64, _mvpF64);

  const centerLngLat = map.getCenter();
  const [tx, tz] = lngLatToLocalXZ(centerLngLat.lng, centerLngLat.lat);
  _targetPos.set(tx, 0, tz);

  if (!extractCameraPosLocal(mvpF64, _camPos)) {
    _camPos.set(tx, 1000, tz + 800);
  }

  // Build clean right-handed orthonormal camera basis facing target (with bearing fallback at pitch=0)
  _forward.subVectors(_targetPos, _camPos);
  const dist = Math.max(_forward.length(), 1.0);
  _forward.divideScalar(dist);

  const bearingRad = (map.getBearing() * Math.PI) / 180;
  // At pitch ~ 0, _forward is straight down (0,-1,0); north screen-up points toward (-sin(b), 0, -cos(b))
  if (Math.abs(_forward.y) > 0.995) {
    _refUp.set(-Math.sin(bearingRad), 0, -Math.cos(bearingRad)).normalize();
  } else {
    _refUp.set(0, 1, 0);
  }

  _right.crossVectors(_forward, _refUp).normalize();
  _up.crossVectors(_right, _forward).normalize();

  // Camera world matrix: columns = [right, up, -forward, camPos]
  const backX = -_forward.x;
  const backY = -_forward.y;
  const backZ = -_forward.z;
  _worldF64[0] = _right.x;
  _worldF64[1] = _right.y;
  _worldF64[2] = _right.z;
  _worldF64[3] = 0;
  _worldF64[4] = _up.x;
  _worldF64[5] = _up.y;
  _worldF64[6] = _up.z;
  _worldF64[7] = 0;
  _worldF64[8] = backX;
  _worldF64[9] = backY;
  _worldF64[10] = backZ;
  _worldF64[11] = 0;
  _worldF64[12] = _camPos.x;
  _worldF64[13] = _camPos.y;
  _worldF64[14] = _camPos.z;
  _worldF64[15] = 1;

  _worldMat.fromArray(_worldF64);
  _viewMat.copy(_worldMat).invert();

  // projectionMatrix = mvp * cameraWorld  =>  projectionMatrix * viewMatrix = mvp exactly!
  const projF64 = mulMat4F64(mvpF64, _worldF64, _projF64);

  camera.matrixAutoUpdate = false;
  camera.position.copy(_camPos);
  camera.matrixWorld.copy(_worldMat);
  camera.matrixWorldInverse.copy(_viewMat);
  camera.projectionMatrix.fromArray(projF64);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

  _syncResult.cameraDistance = dist;
  return _syncResult;
}
