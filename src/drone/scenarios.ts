import type { AirspaceZoneSpec, DroneRouteDef, SupervisionAlert, VertiportSpec } from './types';

export const VERTIPORTS: VertiportSpec[] = [
  {
    id: 'vp_unicorn',
    name: '科创生态岛起降巢',
    shortName: '科创岛巢',
    x: 1468,
    z: -28,
    bays: 4,
    occupiedBase: 2,
  },
  {
    id: 'vp_silicon',
    name: '硅立方智算起降巢',
    shortName: '硅立方巢',
    x: 1842,
    z: 1085,
    bays: 4,
    occupiedBase: 1,
  },
  {
    id: 'vp_north',
    name: '中建滨湖总部起降巢',
    shortName: '北岸总部巢',
    x: 162,
    z: -980,
    bays: 3,
    occupiedBase: 1,
  },
  {
    id: 'vp_planning',
    name: '规划厅西岸起降巢',
    shortName: '西岸规划巢',
    x: -825,
    z: 228,
    bays: 3,
    occupiedBase: 1,
  },
];

export const AIRSPACE_ZONES: AirspaceZoneSpec[] = [
  {
    id: 'zone_nfz_planning',
    name: '规划厅核心禁飞区',
    kind: 'nfz',
    x: -762,
    z: 180,
    radius: 195,
    ceilingM: 150,
    colorHex: '#dc2626',
    desc: '政务展示核心区 · 全天候禁止未报备航空器进入',
  },
  {
    id: 'zone_limit_north',
    name: '北岸幕墙 120m 限高区',
    kind: 'limit',
    x: -110,
    z: -1010,
    radius: 340,
    ceilingM: 120,
    colorHex: '#d97706',
    desc: '超高层建筑密集区 · 严格限高 120m 并开启防碰撞感知',
  },
  {
    id: 'zone_corridor_lake',
    name: '兴隆湖生态适飞区',
    kind: 'corridor',
    x: 45,
    z: -15,
    radius: 1080,
    ceilingM: 140,
    colorHex: '#0d9488',
    desc: '常态化巡检、物流与监测共享低空走廊（40–140m）',
  },
];

// 24h Chengdu Xinglong Lake low-altitude sortie distribution (00:00 .. 23:00)
export const HOURLY_FLIGHT_LOAD: number[] = [
  4, 3, 2, 2, 3, 6, 12, 22, 34, 46, 54, 49,
  44, 52, 61, 68, 63, 55, 42, 31, 24, 17, 11, 6,
];

export const INITIAL_ALERTS: SupervisionAlert[] = [
  {
    id: 'alt_seed_1',
    timeText: '15:24:18',
    severity: 'warn',
    zoneName: '北岸幕墙限高区',
    title: 'XL-03 接近 120m 限高边界',
    detail: '已自动下压巡航高度至 114m，航线恢复正常',
    droneId: 'xl-03',
    focusXZ: [-210, -980],
  },
  {
    id: 'alt_seed_2',
    timeText: '15:18:05',
    severity: 'info',
    zoneName: '兴隆长滩水域',
    title: '湖面阵风 4.2m/s 提示',
    detail: 'XL-04 开启抗风姿态补偿，图传链路稳定',
    droneId: 'xl-04',
    focusXZ: [192, -840],
  },
  {
    id: 'alt_seed_3',
    timeText: '15:09:42',
    severity: 'info',
    zoneName: '科创生态岛起降巢',
    title: 'XL-02 完成智算物流签收',
    detail: '硅立方→科创岛 8 分钟准点送达，已自动复飞',
    droneId: 'xl-02',
    focusXZ: [1450, 74],
  },
];

export const DRONE_ROUTES: DroneRouteDef[] = [
  {
    id: 'xl-01',
    callsign: 'XL-01',
    model: 'M350 RTK 巡检型',
    missionLabel: '环湖生态巡检',
    missionKind: 'patrol',
    colorHex: '#0ea5a4',
    homeVertiportId: 'vp_unicorn',
    cruiseSpeedMps: 15.2,
    closed: true,
    startPhase: 0.08,
    waypoints: [
      [1180, 74, -180],
      [780, 78, -680],
      [120, 76, -790],
      [-560, 72, -620],
      [-1040, 74, -140],
      [-860, 70, 380],
      [-260, 76, 620],
      [480, 80, 560],
      [1080, 76, 260],
    ],
  },
  {
    id: 'xl-02',
    callsign: 'XL-02',
    model: 'FC30 低空物流机',
    missionLabel: '科创岛↔硅立方物流',
    missionKind: 'logistics',
    colorHex: '#2563eb',
    homeVertiportId: 'vp_silicon',
    cruiseSpeedMps: 18.4,
    closed: true,
    startPhase: 0.25,
    waypoints: [
      [1468, 92, -28],
      [1585, 106, 290],
      [1720, 108, 720],
      [1842, 92, 1085],
      [1650, 98, 790],
      [1480, 96, 360],
    ],
  },
  {
    id: 'xl-03',
    callsign: 'XL-03',
    model: 'M30T 安防警用型',
    missionLabel: '北岸幕墙楼宇安防',
    missionKind: 'security',
    colorHex: '#4f46e5',
    homeVertiportId: 'vp_north',
    cruiseSpeedMps: 16.0,
    closed: true,
    startPhase: 0.52,
    waypoints: [
      [162, 114, -980],
      [-140, 118, -1090],
      [-460, 115, -960],
      [-260, 108, -760],
      [210, 110, -760],
      [420, 116, -930],
    ],
  },
  {
    id: 'xl-04',
    callsign: 'XL-04',
    model: 'M3E 客流热感型',
    missionLabel: '兴隆长滩客流监测',
    missionKind: 'monitor',
    colorHex: '#10b981',
    homeVertiportId: 'vp_north',
    cruiseSpeedMps: 11.8,
    closed: true,
    startPhase: 0.14,
    waypoints: [
      [190, 58, -810],
      [490, 64, -560],
      [340, 62, -260],
      [-40, 60, -410],
      [-210, 64, -710],
      [-20, 58, -850],
    ],
  },
  {
    id: 'xl-05',
    callsign: 'XL-05',
    model: 'S100 水质采样型',
    missionLabel: '东北支流水质采样',
    missionKind: 'survey',
    colorHex: '#0284c7',
    homeVertiportId: 'vp_unicorn',
    cruiseSpeedMps: 12.6,
    closed: true,
    startPhase: 0.67,
    waypoints: [
      [1265, 52, -110],
      [1150, 54, -440],
      [1480, 58, -620],
      [1820, 56, -420],
      [1680, 54, -120],
      [1420, 50, -40],
    ],
  },
  {
    id: 'xl-06',
    callsign: 'XL-06',
    model: 'M350 滨水礼宾巡航',
    missionLabel: '浮响书店-西岸巡航',
    missionKind: 'patrol',
    colorHex: '#0d9488',
    homeVertiportId: 'vp_planning',
    cruiseSpeedMps: 13.0,
    closed: true,
    startPhase: 0.41,
    waypoints: [
      [-985, 64, 260],
      [-1130, 68, -20],
      [-880, 66, -240],
      [-520, 62, -120],
      [-560, 66, 220],
      [-790, 62, 420],
    ],
  },
  {
    id: 'unk-99',
    callsign: 'UNK-99',
    model: '未登记民用多旋翼',
    missionLabel: '未备案黑飞目标',
    missionKind: 'rogue',
    colorHex: '#dc2626',
    homeVertiportId: 'vp_planning',
    cruiseSpeedMps: 17.5,
    closed: false,
    startPhase: 0,
    isRogue: true,
    waypoints: [
      [-1420, 84, 610],
      [-1120, 78, 430],
      [-850, 74, 240],
      [-735, 70, 175],
    ],
  },
];

export const PLAN_TREND_7D: { label: string; planned: number; executed: number }[] = [
  { label: '12-02', planned: 18, executed: 17 },
  { label: '12-03', planned: 24, executed: 23 },
  { label: '12-04', planned: 21, executed: 20 },
  { label: '12-05', planned: 29, executed: 28 },
  { label: '12-06', planned: 34, executed: 33 },
  { label: '12-07', planned: 31, executed: 30 },
  { label: '12-08', planned: 38, executed: 36 },
];

export const ALTITUDE_WIND_LAYERS: { altM: number; speedMps: number }[] = [
  { altM: 500, speedMps: 4.6 },
  { altM: 300, speedMps: 3.2 },
  { altM: 100, speedMps: 2.1 },
];

export const TODAY_TREND_SERIES = {
  flights: [12, 18, 22, 29, 36, 44, 52, 61],
  plans: [4, 7, 6, 11, 9, 14, 13, 18],
  duration: [8, 12, 17, 23, 30, 38, 46, 54],
};

export const CORE_KPI_RATES: {
  label: string;
  pct: number;
  valueText: string;
  sub: string;
}[] = [
  { label: '任务完成率', pct: 94.2, valueText: '94.2%', sub: '36 / 38 航次' },
  { label: '航线准点率', pct: 99.2, valueText: '99.2%', sub: '较昨日 +0.6%' },
  { label: 'AI 识别闭环', pct: 96.5, valueText: '96.5%', sub: '已处置 27 / 28' },
  { label: '空域利用率', pct: 89.0, valueText: '89.0%', sub: '15 / 19 活跃' },
];

// 5 weekday rows (Mon..Fri) x 16 recent weeks intensity levels (0..4)
export const HEATMAP_12W_MATRIX: number[][] = [
  [1, 2, 1, 3, 2, 2, 3, 4, 2, 3, 1, 3, 4, 3, 2, 4],
  [2, 1, 2, 2, 3, 4, 2, 3, 3, 2, 4, 3, 2, 4, 3, 3],
  [1, 3, 3, 2, 4, 3, 3, 2, 4, 3, 3, 2, 3, 3, 4, 4],
  [0, 2, 2, 3, 2, 3, 4, 3, 2, 4, 2, 4, 3, 2, 3, 4],
  [1, 1, 2, 1, 3, 2, 2, 3, 3, 2, 3, 3, 4, 3, 4, 3],
];

export const LINK_STORAGE_METRICS = {
  loadPct: 68.4,
  throughputText: '821 Mbps / 1.2G',
  miniLoads: [
    { label: '图传', val: '52%' },
    { label: '算力', val: '68%' },
    { label: '缓存', val: '69%' },
  ],
  capacities: [
    { label: '起降巢机位', usedText: '5 / 14 巢', pct: 36 },
    { label: '并发航线槽', usedText: '6 / 24 路', pct: 25 },
    { label: '影像存储库', usedText: '169 / 500 GB', pct: 34 },
  ],
};

export const UNIT_TASK_RANKING: {
  rank: number;
  unit: string;
  tag: string;
  tasks: number;
  pct: number;
  meta: string;
}[] = [
  { rank: 1, unit: '兴隆湖生态管委会', tag: '生态巡检', tasks: 18, pct: 96, meta: '18任务 · 54.2GB' },
  { rank: 2, unit: '科创岛低空物流中心', tag: '智算专线', tasks: 15, pct: 86, meta: '15任务 · 38.4GB' },
  { rank: 3, unit: '北岸天府警务安防', tag: '楼宇安防', tasks: 12, pct: 74, meta: '12任务 · 28.6GB' },
  { rank: 4, unit: '兴隆长滩文旅运营', tag: '客流监测', tasks: 10, pct: 62, meta: '10任务 · 21.0GB' },
  { rank: 5, unit: '锦江支流水务环保', tag: '水质采样', tasks: 8, pct: 50, meta: '8任务 · 15.8GB' },
];

export interface SplineSeriesSpec {
  id: 'sorties' | 'distance' | 'ai';
  label: string;
  avgText: string;
  peakText: string;
  dates: string[];
  current: number[];
  baseline: number[];
}

export const OUTPUT_SPLINE_SERIES: Record<SplineSeriesSpec['id'], SplineSeriesSpec> = {
  sorties: {
    id: 'sorties',
    label: '架次',
    avgText: '日均 48.2 架',
    peakText: '峰值 68 架',
    dates: ['12-02', '12-03', '12-04', '12-05', '12-06', '12-07', '12-08'],
    current: [34, 42, 39, 54, 49, 58, 68],
    baseline: [28, 33, 35, 41, 44, 46, 52],
  },
  distance: {
    id: 'distance',
    label: '里程',
    avgText: '日均 214 km',
    peakText: '峰值 296 km',
    dates: ['12-02', '12-03', '12-04', '12-05', '12-06', '12-07', '12-08'],
    current: [162, 188, 179, 232, 218, 256, 296],
    baseline: [140, 155, 160, 182, 190, 204, 226],
  },
  ai: {
    id: 'ai',
    label: 'AI识别',
    avgText: '日均 22.4 处',
    peakText: '峰值 31 处',
    dates: ['12-02', '12-03', '12-04', '12-05', '12-06', '12-07', '12-08'],
    current: [15, 19, 18, 25, 23, 27, 31],
    baseline: [12, 14, 15, 18, 19, 20, 23],
  },
};


export interface VertiportTelemetry {
  id: string;
  statusText: string;
  tone: 'ok' | 'info';
  batteryPct: number;
  tempC: number;
  windMps: number;
  todaySorties: number;
}

export const VERTIPORT_TELEMETRY: Record<string, VertiportTelemetry> = {
  vp_unicorn: {
    id: 'vp_unicorn',
    statusText: '在线',
    tone: 'ok',
    batteryPct: 98,
    tempC: 19,
    windMps: 2.1,
    todaySorties: 14,
  },
  vp_silicon: {
    id: 'vp_silicon',
    statusText: '作业中',
    tone: 'info',
    batteryPct: 86,
    tempC: 20,
    windMps: 2.4,
    todaySorties: 11,
  },
  vp_north: {
    id: 'vp_north',
    statusText: '在线',
    tone: 'ok',
    batteryPct: 94,
    tempC: 18,
    windMps: 2.8,
    todaySorties: 9,
  },
  vp_planning: {
    id: 'vp_planning',
    statusText: '待命',
    tone: 'info',
    batteryPct: 100,
    tempC: 18,
    windMps: 1.9,
    todaySorties: 6,
  },
};

export const SENSOR_FACILITY_STATS: { label: string; val: string }[] = [
  { label: '低空雷达', val: '4/4' },
  { label: '光电追踪', val: '6/6' },
  { label: '5G-A通感', val: '8/8' },
];

export interface AiInspectionEvent {
  id: string;
  category: string;
  zone: string;
  focusXZ: [number, number];
  confidence: string;
  timeText: string;
  statusText: string;
  tone: 'warn' | 'info' | 'ok';
}

export const AI_INSPECTION_EVENTS: AiInspectionEvent[] = [
  {
    id: 'ai-01',
    category: '水面漂浮物',
    zone: '东北支流断面',
    focusXZ: [1420, -180],
    confidence: '98%',
    timeText: '15:18',
    statusText: '已派单',
    tone: 'warn',
  },
  {
    id: 'ai-02',
    category: '岸线客流聚集',
    zone: '兴隆长滩东侧',
    focusXZ: [260, -640],
    confidence: '95%',
    timeText: '15:09',
    statusText: '已核实',
    tone: 'info',
  },
  {
    id: 'ai-03',
    category: '违停占道提醒',
    zone: '湖畔路北段',
    focusXZ: [-140, -920],
    confidence: '92%',
    timeText: '14:56',
    statusText: '已闭环',
    tone: 'ok',
  },
  {
    id: 'ai-04',
    category: '垂钓越界劝离',
    zone: '西南湿地湾',
    focusXZ: [-780, 310],
    confidence: '96%',
    timeText: '14:41',
    statusText: '已闭环',
    tone: 'ok',
  },
];

export const SECURITY_POSTURE_METRICS = {
  kpis: [
    { label: '净空覆盖', val: '100%', tone: 'ok' as const },
    { label: '频谱侦测', val: '正常', tone: 'ok' as const },
    { label: '本月驱离', val: '6架', tone: 'warn' as const },
    { label: '安全运行', val: '328天', tone: 'info' as const },
  ],
  logs: [
    { time: '15:21', tag: '广播', text: 'XL-02 科创岛→硅立方 物流航线切换 105m 通道' },
    { time: '15:14', tag: '侦测', text: '北岸雷达阵列自检通过 · 19 空域网格无异常' },
    { time: '15:02', tag: '审批', text: '锦江支流水务采样计划 #2026-084 自动放行' },
  ],
};
