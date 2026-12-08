export type BasemapMode = 'positron' | 'satellite' | 'dark';

export interface AtmosphereSettings {
  enabled: boolean;
  fogIntensity: number; // 0.0 .. 1.5 (default 1.0)
  cloudIntensity: number; // 0.0 .. 1.5 (default 1.0)
  dofIntensity: number; // 0.0 .. 1.5 (default 1.0)
  tyndallIntensity: number; // 0.0 .. 1.5 (default 1.0)
}

export const DEFAULT_ATMOSPHERE_SETTINGS: AtmosphereSettings = {
  enabled: true,
  fogIntensity: 1.0,
  cloudIntensity: 1.0,
  dofIntensity: 1.0,
  tyndallIntensity: 1.0,
};

export type CompoundStyleId =
  | 'res_slab'
  | 'res_point'
  | 'res_garden'
  | 'tech_ribbon'
  | 'tech_stepped'
  | 'research_courtyard'
  | 'civic_terracotta';

export interface OsmBuildingData {
  id: number;
  name: string;
  h: number;
  style: CompoundStyleId;
  pts: [number, number][];
}

export interface ContextBuildingData {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  rotY: number;
  style: CompoundStyleId;
  role: 'main' | 'ancillary';
}

export interface BridgeData {
  id: number;
  name: string;
  width: number;
  coords: [number, number][];
}

export interface TributaryWaterData {
  outer: [number, number][]; // local XZ meters
  holes: [number, number][][]; // river islets inside this tributary (local XZ meters)
  flow: [number, number]; // unit downstream flow vector in XZ
}

export interface RoadBridgeData {
  width: number;
  kind: 'road' | 'foot';
  pts: [number, number][]; // local XZ meters
}

export interface XinglongGeoBundle {
  meta: {
    osmRelation: number;
    origin: { lng: number; lat: number };
    greenwayLengthM: number;
    generatedAt: string;
  };
  lake: {
    outer: [number, number][];
    holes: [number, number][][];
    siliconPool: [number, number][];
    tributaries?: TributaryWaterData[];
    tributaryIslands?: [number, number][][];
  };
  greenway: [number, number][][];
  bridges: BridgeData[];
  roadBridges?: RoadBridgeData[];
  beach: [number, number][];
  exclusions: GeoJSON.FeatureCollection;
  osmBuildings: OsmBuildingData[];
  contextBuildings: ContextBuildingData[];
  // Internal compound roads: [x1, z1, x2, z2, width, kind] (kind 0 = asphalt drive, 1 = stone walkway)
  compoundRoads?: [number, number, number, number, number, number][];
  // Compound courtyard stone plazas: [cx, cz, w, d, rotY]
  compoundPlazas?: [number, number, number, number, number][];
  // Authentic Xinglong Lake Waterfront Park (兴隆湖湿地公园) features
  park?: WaterfrontParkData;
  // Living urban roadscape: animated traffic splines, crosswalks, streetlights, compound gate arches & parked cars
  roadscape?: RoadscapeData;
  // Packed dense vegetation array: [x, z, scale, kind]
  // kind: 0 = broadleaf, 1 = conifer, 2 = golden ginkgo, 3 = shrub, 4 = crimson/amber maple, 5 = pink sakura/blossom
  vegetation: [number, number, number, number][];
}

export interface PublicRoadRibbonData {
  // 0=trunk, 1=primary, 2=secondary, 3=tertiary, 4=local/residential
  cls: number;
  width: number;
  bridge?: number;
  pts: [number, number][];
}

export interface RoadscapeData {
  // Real OSM paved municipal road ribbons rendered with UV-aligned PBR asphalt + lane markings + curbs
  publicRoads?: PublicRoadRibbonData[];
  // Major avenue polylines for animated 3D traffic flow: { laneOffset, speed, pts: [x, z][] }
  trafficPaths: { laneOffset: number; speed: number; pts: [number, number][] }[];
  // Intersection zebra crosswalks: [x, z, rotY, width]
  crosswalks: [number, number, number, number][];
  // Municipal boulevard streetlights: [x, z, rotY, dualArm]
  streetlights: [number, number, number, number][];
  // Compound entrance architectural gate canopies: [x, z, rotY, width]
  gateArches: [number, number, number, number][];
  // Parked cars along compound internal lanes: [x, z, rotY, colorIdx]
  parkedCars: [number, number, number, number][];
}

export interface SportsCourtData {
  sport: string;
  pts: [number, number][];
}

export interface WaterfrontParkData {
  // Exact Xinglong Lake Wetland Park outer boundary (way 836845520, XZ local meters)
  wetlandRing: [number, number][];
  // Tianfu Science City Mountain Park & protected park turf polygons (XZ local meters)
  extraParkTurfs: [number, number][][];
  // Real OSM park strolling trails & lakeside wooden boardwalks: { kind: 0=stone trail, 1=teak boardwalk, pts }
  trails: { kind: number; pts: [number, number][] }[];
  // Cantilevered teak waterfront viewing decks: [x, z, rotY, w, d]
  viewingDecks: [number, number, number, number, number][];
  // Multi-tier stepped stone waterfront sunset terraces: [x, z, rotY, w, d]
  steppedTerraces?: [number, number, number, number, number][];
  // Lakeside circular plazas + glazed cedar shade café pavilions: [x, z, rotY, plazaRadius]
  pavilions: [number, number, number, number][];
  // Sunlit Chengdu lakeside glamping canopies / picnic tents: [x, z, rotY, scale, style]
  canopies: [number, number, number, number, number][];
  // Colorful lakeside outdoor basketball / skate courts: [x, z, rotY, w, d, style]
  lakesideCourts?: [number, number, number, number, number, number][];
  // Full 3D oval athletic running tracks + striped soccer pitches + bleachers: [cx, cz, rotY, width, length]
  athleticFields?: [number, number, number, number, number][];
  // Sculpted lakeside kids playground zones: [x, z, radius]
  playgrounds?: [number, number, number][];
  // Waterfront reed marsh clusters: [x, z, scale]
  reeds: [number, number, number][];
  // Seasonal flowerbeds & Pink Muhly Grass (粉黛乱子草) clusters: [x, z, scale, palette]
  flowers: [number, number, number, number][];
  // Floating water-lily / lotus pad clusters with pink blooms: [x, z, scale]
  lotusPads?: [number, number, number][];
  // Natural granite lakeside boulders: [x, z, scale, rotY]
  boulders?: [number, number, number, number][];
  // Sailing boats gently gliding on Xinglong Lake: [cx, cz, rx, rz, phase, speed]
  sailboats?: [number, number, number, number, number, number][];
  // Colorful kayaks/paddleboards in sheltered bays: [x, z, rotY, colorIdx]
  kayaks?: [number, number, number, number][];
  // Architectural lakeside greenway lamp posts: [x, z, rotY]
  lamps: [number, number, number][];
  // Real OSM sports courts & running track
  sportsCourts: SportsCourtData[];
}

export interface LandmarkModelPlacement {
  id: string;
  modelUrl: string;
  lng: number;
  lat: number;
  elevation: number;
  rotYDeg: number; // CCW around +Y Up (0 => Forma +X points East, +Y points North)
  labelName?: string;
  labelHeight?: number;
  presetId: string;
}

export interface CameraPreset {
  id: string;
  label: string;
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  duration?: number;
}

export interface SolarState {
  hours: number; // 5.5 .. 23.0
  altitudeDeg: number;
  azimuthDeg: number; // 0 = North, 90 = East, 180 = South, 270 = West
  sunDir: [number, number, number]; // Unit vector in Three.js (+X East, +Y Up, +Z South)
  sunIntensity: number;
  sunColor: [number, number, number];
  hemiSkyColor: [number, number, number];
  hemiGroundColor: [number, number, number];
  hemiIntensity: number;
  skyZenith: [number, number, number];
  skyHorizon: [number, number, number];
  skyGround: [number, number, number];
  waterDeep: [number, number, number];
  waterShallow: [number, number, number];
  nightGlow: number; // 0 (bright day) .. 1 (full night)
  exposure: number;
  isDarkTheme: boolean;
}
