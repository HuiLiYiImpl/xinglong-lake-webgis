export type DroneMissionKind =
  | 'patrol'
  | 'logistics'
  | 'security'
  | 'monitor'
  | 'survey'
  | 'rogue';

export type DroneFlightState =
  | 'cruising'
  | 'rth'
  | 'charging'
  | 'intercepting'
  | 'intruding'
  | 'escorted';

export type AlertSeverity = 'info' | 'warn' | 'critical';

export type RogueDrillStatus = 'idle' | 'intruding' | 'intercepting' | 'escorted';

export interface VertiportSpec {
  id: string;
  name: string;
  shortName: string;
  x: number;
  z: number;
  bays: number;
  occupiedBase: number;
}

export interface AirspaceZoneSpec {
  id: string;
  name: string;
  kind: 'nfz' | 'limit' | 'corridor';
  x: number;
  z: number;
  radius: number;
  ceilingM: number;
  colorHex: string;
  desc: string;
}

export interface DroneRouteDef {
  id: string;
  callsign: string;
  model: string;
  missionLabel: string;
  missionKind: DroneMissionKind;
  colorHex: string;
  homeVertiportId: string;
  cruiseSpeedMps: number;
  closed: boolean;
  startPhase: number;
  waypoints: [number, number, number][]; // [x, altitudeY, z] in local meters
  isRogue?: boolean;
}

export interface DroneTelemetry {
  id: string;
  callsign: string;
  model: string;
  missionLabel: string;
  missionKind: DroneMissionKind;
  colorHex: string;
  active: boolean;
  state: DroneFlightState;
  x: number;
  y: number;
  z: number;
  lng: number;
  lat: number;
  speedMps: number;
  climbMps: number;
  headingDeg: number;
  batteryPct: number;
  signalPct: number;
  progress: number;
  targetVertiportId: string | null;
}

export interface SupervisionAlert {
  id: string;
  timeText: string;
  severity: AlertSeverity;
  zoneName: string;
  title: string;
  detail: string;
  droneId?: string;
  focusXZ: [number, number];
}

export interface DroneLayerVisibility {
  routes: boolean;
  zones: boolean;
  vertiports: boolean;
  droneTags: boolean;
}

export const DEFAULT_DRONE_LAYERS: DroneLayerVisibility = {
  routes: true,
  zones: true,
  vertiports: true,
  droneTags: true,
};

export interface ProjectedDroneTag {
  id: string;
  callsign: string;
  altitudeM: number;
  missionKind: DroneMissionKind;
  state: DroneFlightState;
  colorHex: string;
  selected: boolean;
  x: number;
  y: number;
  visible: boolean;
}

export interface DroneSimulationSnapshot {
  drones: DroneTelemetry[];
  selectedDroneId: string | null;
  speedMultiplier: number;
  rogueStatus: RogueDrillStatus;
  activeCount: number;
  todayFlights: number;
  onTimeRate: number;
  activeAlertCount: number;
  alerts: SupervisionAlert[];
  vertiportOccupancy: Record<string, number>;
}
