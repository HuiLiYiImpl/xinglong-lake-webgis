import * as THREE from 'three';
import { localXZToLngLat } from '../geo/coords';
import { DRONE_ROUTES, INITIAL_ALERTS, VERTIPORTS } from './scenarios';
import type {
  AlertSeverity,
  DroneFlightState,
  DroneRouteDef,
  DroneSimulationSnapshot,
  DroneTelemetry,
  RogueDrillStatus,
  SupervisionAlert,
  VertiportSpec,
} from './types';

export const TRAIL_CAPACITY = 48;

export interface SimulatedDroneRuntime {
  def: DroneRouteDef;
  curve: THREE.CatmullRomCurve3;
  curveLength: number;
  sampledPoints: THREE.Vector3[];
  active: boolean;
  state: DroneFlightState;
  phase: number;
  position: THREE.Vector3;
  prevPosition: THREE.Vector3;
  velocity: THREE.Vector3;
  headingDeg: number;
  speedMps: number;
  climbMps: number;
  batteryPct: number;
  signalPct: number;
  targetVertiportId: string | null;
  chargeTimer: number;
  trail: THREE.Vector3[];
  trailAccumDist: number;
}

function formatNowHHMMSS(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function headingFromXZ(vx: number, vz: number, fallback: number): number {
  if (vx * vx + vz * vz < 0.04) return fallback;
  // +X East (90°), -Z North (0°)
  const rad = Math.atan2(vx, -vz);
  return ((rad * 180) / Math.PI + 360) % 360;
}

export class DroneSimulationEngine {
  readonly runtimes: SimulatedDroneRuntime[] = [];
  private readonly runtimeMap = new Map<string, SimulatedDroneRuntime>();
  private selectedDroneId: string | null = null;
  private speedMultiplier = 1;
  private rogueStatus: RogueDrillStatus = 'idle';
  private alerts: SupervisionAlert[] = INITIAL_ALERTS.map((a) => ({ ...a }));
  private alertSeq = 100;
  private todayFlights = 418;
  private elapsedSec = 0;

  constructor() {
    for (let i = 0; i < DRONE_ROUTES.length; i++) {
      const def = DRONE_ROUTES[i];
      const pts = def.waypoints.map(([x, y, z]) => new THREE.Vector3(x, y, z));
      const curve = new THREE.CatmullRomCurve3(pts, def.closed, 'catmullrom', 0.45);
      const curveLength = Math.max(10, curve.getLength());
      const sampleCount = def.closed ? 140 : 72;
      const sampledPoints = curve.getPoints(sampleCount);

      const startPos = curve.getPointAt(def.startPhase);
      const aheadPos = curve.getPointAt((def.startPhase + 0.01) % 1);
      const heading = headingFromXZ(aheadPos.x - startPos.x, aheadPos.z - startPos.z, 0);

      const rt: SimulatedDroneRuntime = {
        def,
        curve,
        curveLength,
        sampledPoints,
        active: !def.isRogue,
        state: def.isRogue ? 'intruding' : 'cruising',
        phase: def.startPhase,
        position: startPos.clone(),
        prevPosition: startPos.clone(),
        velocity: new THREE.Vector3(),
        headingDeg: heading,
        speedMps: def.cruiseSpeedMps,
        climbMps: 0,
        batteryPct: def.isRogue ? 64 : 68 + ((i * 11) % 24),
        signalPct: def.isRogue ? 71 : 94 + (i % 5),
        targetVertiportId: null,
        chargeTimer: 0,
        trail: [],
        trailAccumDist: 0,
      };
      this.seedTrail(rt);
      this.runtimes.push(rt);
      this.runtimeMap.set(def.id, rt);
    }
  }

  private seedTrail(rt: SimulatedDroneRuntime): void {
    rt.trail.length = 0;
    if (!rt.active) return;
    const stepPhase = 0.0045;
    for (let k = TRAIL_CAPACITY - 1; k >= 0; k--) {
      const p = rt.def.closed
        ? (((rt.phase - k * stepPhase) % 1) + 1) % 1
        : Math.max(0, rt.phase - k * stepPhase);
      rt.trail.push(rt.curve.getPointAt(p));
    }
  }

  private pushAlert(
    severity: AlertSeverity,
    zoneName: string,
    title: string,
    detail: string,
    focusXZ: [number, number],
    droneId?: string,
  ): void {
    this.alertSeq += 1;
    this.alerts.unshift({
      id: `alt_${this.alertSeq}`,
      timeText: formatNowHHMMSS(),
      severity,
      zoneName,
      title,
      detail,
      droneId,
      focusXZ,
    });
    if (this.alerts.length > 14) {
      this.alerts.length = 14;
    }
  }

  private findNearestVertiport(x: number, z: number): VertiportSpec {
    let best = VERTIPORTS[0];
    let bestD = Infinity;
    for (const vp of VERTIPORTS) {
      const d = Math.hypot(vp.x - x, vp.z - z);
      if (d < bestD) {
        bestD = d;
        best = vp;
      }
    }
    return best;
  }

  setSpeed(mult: number): void {
    this.speedMultiplier = mult;
  }

  getSpeed(): number {
    return this.speedMultiplier;
  }

  selectDrone(id: string | null): void {
    if (id && !this.runtimeMap.has(id)) {
      this.selectedDroneId = null;
      return;
    }
    this.selectedDroneId = id;
  }

  getSelectedDroneId(): string | null {
    return this.selectedDroneId;
  }

  getRogueStatus(): RogueDrillStatus {
    return this.rogueStatus;
  }

  getDronePosition(id: string): [number, number, number] | null {
    const rt = this.runtimeMap.get(id);
    if (!rt || !rt.active) return null;
    return [rt.position.x, rt.position.y, rt.position.z];
  }

  triggerRTH(droneId: string): boolean {
    const rt = this.runtimeMap.get(droneId);
    if (!rt || !rt.active || rt.def.isRogue) return false;
    if (rt.state === 'rth' || rt.state === 'charging') return false;
    const vp = this.findNearestVertiport(rt.position.x, rt.position.z);
    rt.state = 'rth';
    rt.targetVertiportId = vp.id;
    this.pushAlert(
      'info',
      vp.name,
      `${rt.def.callsign} 启动一键返航 (RTH)`,
      `已规划直飞航线返回${vp.shortName}自动补能`,
      [vp.x, vp.z],
      rt.def.id,
    );
    return true;
  }

  triggerRogueDrill(): void {
    const rogue = this.runtimeMap.get('unk-99');
    if (!rogue) return;
    const startPos = rogue.curve.getPointAt(0);
    rogue.active = true;
    rogue.state = 'intruding';
    rogue.phase = 0;
    rogue.position.copy(startPos);
    rogue.prevPosition.copy(startPos);
    rogue.trail.length = 0;
    rogue.trail.push(startPos.clone());
    rogue.trailAccumDist = 0;
    rogue.batteryPct = 66;
    this.rogueStatus = 'intruding';
    this.selectedDroneId = rogue.def.id;
    this.pushAlert(
      'critical',
      '规划厅核心禁飞区',
      '一级告警：未备案目标 UNK-99 侵入',
      '西南方向低空逼近禁飞区边界，建议立即派机拦截驱离',
      [startPos.x, startPos.z],
      rogue.def.id,
    );
  }

  dispatchIntercept(): boolean {
    const rogue = this.runtimeMap.get('unk-99');
    const sec = this.runtimeMap.get('xl-03');
    if (!rogue || !rogue.active || !sec) return false;
    if (this.rogueStatus !== 'intruding') return false;
    sec.active = true;
    sec.state = 'intercepting';
    sec.targetVertiportId = null;
    this.rogueStatus = 'intercepting';
    this.pushAlert(
      'warn',
      '规划厅核心禁飞区',
      '已指派 XL-03 高速前出拦截',
      '北岸安防机已偏航加速抵近 UNK-99 执行声光驱离',
      [rogue.position.x, rogue.position.z],
      sec.def.id,
    );
    return true;
  }

  clearRogueDrill(): void {
    const rogue = this.runtimeMap.get('unk-99');
    const sec = this.runtimeMap.get('xl-03');
    if (rogue) {
      rogue.active = false;
      rogue.state = 'intruding';
      rogue.trail.length = 0;
    }
    if (sec && sec.state === 'intercepting') {
      sec.state = 'cruising';
    }
    if (this.selectedDroneId === 'unk-99') {
      this.selectedDroneId = null;
    }
    this.rogueStatus = 'idle';
    // Archive resolved drill alerts to info so KPI active alert count returns cleanly to baseline
    for (const alt of this.alerts) {
      if (alt.droneId === 'unk-99' || alt.title.includes('UNK-99') || alt.title.includes('前出拦截')) {
        alt.severity = 'info';
      }
    }
  }

  private moveToward(
    pos: THREE.Vector3,
    tx: number,
    ty: number,
    tz: number,
    speed: number,
    dt: number,
  ): number {
    const dx = tx - pos.x;
    const dy = ty - pos.y;
    const dz = tz - pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 1e-3) return 0;
    const step = Math.min(dist, speed * dt);
    const k = step / dist;
    pos.x += dx * k;
    pos.y += dy * k;
    pos.z += dz * k;
    return dist - step;
  }

  step(realDtSec: number): void {
    const dt = Math.min(0.05, Math.max(0, realDtSec)) * this.speedMultiplier;
    if (dt <= 0) return;
    this.elapsedSec += dt;

    const rogue = this.runtimeMap.get('unk-99');

    for (const rt of this.runtimes) {
      if (!rt.active) continue;
      rt.prevPosition.copy(rt.position);

      if (rt.state === 'cruising') {
        const dPhase = (rt.def.cruiseSpeedMps * 2.2 * dt) / rt.curveLength;
        rt.phase = rt.def.closed ? (rt.phase + dPhase) % 1 : Math.min(1, rt.phase + dPhase);
        const target = rt.curve.getPointAt(rt.phase);
        // Smooth blend back onto spline (useful right after RTH or intercept)
        const distToCurve = rt.position.distanceTo(target);
        if (distToCurve > 14) {
          this.moveToward(rt.position, target.x, target.y, target.z, rt.def.cruiseSpeedMps * 2.6, dt);
        } else {
          rt.position.lerp(target, Math.min(1, dt * 6));
        }
        rt.batteryPct = Math.max(24, rt.batteryPct - dt * 0.09);
        if (rt.batteryPct <= 26) rt.batteryPct = 88;
      } else if (rt.state === 'rth') {
        const vp = VERTIPORTS.find((v) => v.id === rt.targetVertiportId) ?? VERTIPORTS[0];
        const horizDist = Math.hypot(vp.x - rt.position.x, vp.z - rt.position.z);
        const targetY = horizDist > 26 ? Math.max(36, rt.position.y * 0.995) : 3.2;
        const rem = this.moveToward(rt.position, vp.x, targetY, vp.z, rt.def.cruiseSpeedMps * 2.4, dt);
        if (horizDist < 4 && rem < 2.2) {
          rt.state = 'charging';
          rt.chargeTimer = 4.5;
        }
      } else if (rt.state === 'charging') {
        rt.batteryPct = Math.min(100, rt.batteryPct + dt * 18);
        rt.chargeTimer -= dt;
        if (rt.chargeTimer <= 0 && rt.batteryPct >= 99) {
          rt.batteryPct = 100;
          rt.state = 'cruising';
          rt.targetVertiportId = null;
          this.todayFlights += 1;
        }
      } else if (rt.state === 'intruding') {
        // Approach NFZ core and circle menacingly near Planning Hall until intercepted
        if (rt.phase < 0.98) {
          const dPhase = (rt.def.cruiseSpeedMps * 2.1 * dt) / rt.curveLength;
          rt.phase = Math.min(1, rt.phase + dPhase);
          rt.position.copy(rt.curve.getPointAt(rt.phase));
        } else {
          const orbitAng = this.elapsedSec * 0.65;
          const ox = -762 + Math.cos(orbitAng) * 115;
          const oz = 180 + Math.sin(orbitAng) * 115;
          this.moveToward(rt.position, ox, 68, oz, 26, dt);
        }
      } else if (rt.state === 'escorted') {
        const rem = this.moveToward(rt.position, -1520, 88, 720, 44, dt);
        if (rem < 12) {
          rt.active = false;
          rt.trail.length = 0;
          if (this.selectedDroneId === rt.def.id) this.selectedDroneId = null;
          this.rogueStatus = 'idle';
        }
      } else if (rt.state === 'intercepting') {
        if (!rogue || !rogue.active || rogue.state === 'escorted') {
          rt.state = 'cruising';
        } else {
          const dist = this.moveToward(
            rt.position,
            rogue.position.x + 12,
            rogue.position.y + 6,
            rogue.position.z - 10,
            52,
            dt,
          );
          if (dist < 42) {
            rogue.state = 'escorted';
            this.rogueStatus = 'escorted';
            rt.state = 'cruising';
            this.pushAlert(
              'info',
              '规划厅核心禁飞区',
              '处置完成：UNK-99 已被驱离出境',
              'XL-03 已解除拦截状态并自动返航恢复北岸安防巡检',
              [rogue.position.x, rogue.position.z],
              rt.def.id,
            );
          }
        }
      }

      // Update live kinematics & trail ring buffer
      const invDt = 1 / Math.max(0.001, dt);
      rt.velocity.subVectors(rt.position, rt.prevPosition).multiplyScalar(invDt);
      const rawHoriz = Math.hypot(rt.velocity.x, rt.velocity.z);
      rt.speedMps = rt.state === 'charging' ? 0 : Math.min(28, rawHoriz / 2.2);
      rt.climbMps = Math.max(-6, Math.min(6, rt.velocity.y / 2.2));
      rt.headingDeg = headingFromXZ(rt.velocity.x, rt.velocity.z, rt.headingDeg);
      rt.signalPct = rt.def.isRogue
        ? 68 + Math.round(Math.sin(this.elapsedSec * 2.4) * 6)
        : 93 + Math.round(Math.sin(this.elapsedSec * 0.9 + rt.phase * 10) * 4);

      const moveDist = rt.position.distanceTo(rt.prevPosition);
      rt.trailAccumDist += moveDist;
      if (rt.trail.length === 0 || rt.trailAccumDist >= 12) {
        rt.trailAccumDist = 0;
        rt.trail.push(rt.position.clone());
        if (rt.trail.length > TRAIL_CAPACITY) rt.trail.shift();
      } else {
        rt.trail[rt.trail.length - 1].copy(rt.position);
      }
    }
  }

  getSnapshot(): DroneSimulationSnapshot {
    const drones: DroneTelemetry[] = [];
    const vertiportOccupancy: Record<string, number> = {};
    for (const vp of VERTIPORTS) vertiportOccupancy[vp.id] = vp.occupiedBase;

    let activeCount = 0;
    for (const rt of this.runtimes) {
      if (rt.active) activeCount += 1;
      if (rt.state === 'charging' && rt.targetVertiportId) {
        vertiportOccupancy[rt.targetVertiportId] =
          (vertiportOccupancy[rt.targetVertiportId] ?? 0) + 1;
      }
      const [lng, lat] = localXZToLngLat(rt.position.x, rt.position.z);
      drones.push({
        id: rt.def.id,
        callsign: rt.def.callsign,
        model: rt.def.model,
        missionLabel: rt.def.missionLabel,
        missionKind: rt.def.missionKind,
        colorHex: rt.def.colorHex,
        active: rt.active,
        state: rt.state,
        x: rt.position.x,
        y: rt.position.y,
        z: rt.position.z,
        lng,
        lat,
        speedMps: rt.speedMps,
        climbMps: rt.climbMps,
        headingDeg: rt.headingDeg,
        batteryPct: rt.batteryPct,
        signalPct: rt.signalPct,
        progress: rt.phase,
        targetVertiportId: rt.targetVertiportId,
      });
    }

    const activeAlertCount = this.alerts.filter((a) => a.severity !== 'info').length;
    return {
      drones,
      selectedDroneId: this.selectedDroneId,
      speedMultiplier: this.speedMultiplier,
      rogueStatus: this.rogueStatus,
      activeCount,
      todayFlights: this.todayFlights,
      onTimeRate: this.rogueStatus === 'idle' ? 99.2 : 98.4,
      activeAlertCount,
      alerts: this.alerts,
      vertiportOccupancy,
    };
  }
}
