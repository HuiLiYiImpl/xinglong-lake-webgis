import {
  AIRSPACE_ZONES,
  ALTITUDE_WIND_LAYERS,
  CORE_KPI_RATES,
  HEATMAP_12W_MATRIX,
  LINK_STORAGE_METRICS,
  OUTPUT_SPLINE_SERIES,
  TODAY_TREND_SERIES,
  UNIT_TASK_RANKING,
  type SplineSeriesSpec,
} from '../drone/scenarios';
import type {
  DroneFlightState,
  DroneMissionKind,
  DroneSimulationSnapshot,
  SupervisionAlert,
} from '../drone/types';
import {
  createAiEventsCard,
  createPlanTrendCard,
  createSecurityLogCard,
  createVertiportStatusCard,
} from './extraCards';
import {
  buildAirframeDonutSvg,
  buildDetentCompassSvg,
  buildHeatmapSvg,
  buildMiniSparkSvg,
  buildSemiGaugeSvg,
  buildSmoothAreaSplineSvg,
  buildTideRingSvg,
  createLeafTabs,
  createOdometer,
  type OdometerHandle,
} from './moments';

export interface DashboardCallbacks {
  onSelectDrone: (droneId: string | null, focusCamera: boolean) => void;
  onToggleTrackDrone: (droneId: string) => void;
  onFocusDrone: (droneId: string) => void;
  onTriggerRTH: (droneId: string) => void;
  onTriggerRogueDrill: () => void;
  onDispatchIntercept: () => void;
  onClearRogueDrill: () => void;
  onFocusXZ: (xz: [number, number], zoom?: number) => void;
  onToggleCollapsed: (collapsed: boolean) => void;
}

export interface DashboardController {
  update: (snapshot: DroneSimulationSnapshot, trackingDroneId: string | null) => void;
  setCollapsed: (collapsed: boolean) => void;
  setCurrentHour: (hour: number) => void;
  dispose: () => void;
}

const STATE_META: Record<
  DroneFlightState,
  { label: string; tone: 'ok' | 'warn' | 'danger' | 'info' }
> = {
  cruising: { label: '巡航', tone: 'ok' },
  rth: { label: '返航', tone: 'info' },
  charging: { label: '补能', tone: 'info' },
  intercepting: { label: '拦截', tone: 'warn' },
  intruding: { label: '入侵', tone: 'danger' },
  escorted: { label: '驱离', tone: 'warn' },
};

const MISSION_TAG: Record<DroneMissionKind, string> = {
  patrol: '巡检',
  logistics: '物流',
  security: '安防',
  monitor: '监测',
  survey: '采样',
  rogue: '黑飞',
};

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function formatFullDateTime(): { date: string; week: string; time: string; hm: string } {
  const d = new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const da = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return {
    date: `${y}-${mo}-${da}`,
    week: WEEKDAYS[d.getDay()],
    time: `${hh}:${mm}:${ss}`,
    hm: `${hh}:${mm}`,
  };
}

export function createDroneDashboard(
  root: HTMLElement,
  _initialHour: number,
  callbacks: DashboardCallbacks,
): DashboardController {
  let collapsed = false;
  let rightMidTab: 'fleet' | 'rank' | 'todo' = 'fleet';
  let splineTab: SplineSeriesSpec['id'] = 'sorties';
  let lastSnapshot: DroneSimulationSnapshot | null = null;
  let lastTrackingId: string | null = null;
  let lastAlertSig = '';
  let lastDetailKey = '';
  let lastMidKey = '';
  let lastDanger: boolean | null = null;
  let lastCritDanger: boolean | null = null;
  let lastTodayFlights = -1;

  interface FleetRowRefs {
    btn: HTMLButtonElement;
    midEl: HTMLSpanElement;
    batBar: HTMLElement;
    stateEl: HTMLSpanElement;
    lastMid: string;
    lastBat: number;
    lastState: DroneFlightState | null;
    lastSel: boolean;
  }
  const fleetRowPool = new Map<string, FleetRowRefs>();

  interface TelemetryRefs {
    droneId: string;
    stateEl: HTMLSpanElement;
    coordsEl: HTMLDivElement;
    needleEl: SVGGElement | null;
    altEl: HTMLElement;
    speedEl: HTMLElement;
    batEl: HTMLElement;
    hdgEl: HTMLElement;
    sigEl: HTMLElement;
    progEl: HTMLElement;
    trackBtn: HTMLButtonElement;
    rthBtn: HTMLButtonElement;
    lastState: DroneFlightState | null;
    lastRot: number;
    lastTrack: boolean;
    lastCanRth: boolean;
  }
  let telRefs: TelemetryRefs | null = null;

  // ==================== 1. Sculpted Full-Width Command Header Bar ====================
  const dt0 = formatFullDateTime();
  const header = document.createElement('header');
  header.className = 'uav-header';
  header.innerHTML = `
    <div class="hd-wing hd-left">
      <span class="signal-dot is-ok" data-role="hd-signal" aria-hidden="true"></span>
      <span class="hd-region">四川省成都市 · 兴隆湖</span>
      <span class="hd-badge" data-role="hd-status">空域常态运行</span>
    </div>
    <div class="uav-crest">
      <div class="crest-blur" aria-hidden="true"></div>
      <svg class="crest-svg" viewBox="0 0 680 58" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="hdHullFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--hd-fill-top)"/>
            <stop offset="100%" stop-color="var(--hd-fill-bot)"/>
          </linearGradient>
          <linearGradient id="hdAccentLine" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="var(--hd-line-edge)" stop-opacity="0.35"/>
            <stop offset="18%" stop-color="var(--hd-accent)" stop-opacity="0.72"/>
            <stop offset="50%" stop-color="var(--hd-accent)" stop-opacity="0.95"/>
            <stop offset="82%" stop-color="var(--hd-accent)" stop-opacity="0.72"/>
            <stop offset="100%" stop-color="var(--hd-line-edge)" stop-opacity="0.35"/>
          </linearGradient>
          <linearGradient id="hdCrown" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stop-color="var(--hd-accent)" stop-opacity="0"/>
            <stop offset="50%" stop-color="var(--hd-accent)" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="var(--hd-accent)" stop-opacity="0"/>
          </linearGradient>
          <linearGradient id="hdInnerStroke" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--hd-accent)" stop-opacity="0.16"/>
            <stop offset="100%" stop-color="var(--hd-accent)" stop-opacity="0.72"/>
          </linearGradient>
        </defs>
        <path class="crest-hull" d="M 0,0 L 680,0 L 680,35.5 L 650,35.5 C 620,35.5 604,40.5 584,47.5 L 566,53 C 556,55.5 546,56 534,56 L 146,56 C 134,56 124,55.5 114,53 L 96,47.5 C 76,40.5 60,35.5 30,35.5 L 0,35.5 Z" fill="url(#hdHullFill)"/>
        <rect x="130" y="0" width="420" height="3.5" fill="url(#hdCrown)"/>
        <line x1="0" y1="2.5" x2="680" y2="2.5" stroke="var(--hd-line-edge)" stroke-width="0.9" stroke-opacity="0.55"/>
        <path d="M 74,0 L 116,47.5 M 606,0 L 564,47.5" fill="none" stroke="var(--hd-line-edge)" stroke-width="1" stroke-opacity="0.55"/>
        <path d="M 96,0 L 136,47 C 141,52 147,53.5 155,53.5 L 525,53.5 C 533,53.5 539,52 544,47 L 584,0" fill="none" stroke="url(#hdInnerStroke)" stroke-width="1.35"/>
        <path d="M 111,35 L 125,50.5 M 569,35 L 555,50.5" fill="none" stroke="var(--hd-accent)" stroke-width="2.4" stroke-linecap="round" stroke-opacity="0.72"/>
        <g class="crest-bars" fill="var(--hd-accent)">
          <polygon points="44,10 80,10 83.5,13.5 47.5,13.5" fill-opacity="0.88"/>
          <polygon points="53,18 86,18 89.5,21.5 56.5,21.5" fill-opacity="0.54"/>
          <polygon points="62,26 92,26 95.5,29.5 65.5,29.5" fill-opacity="0.28"/>
          <polygon points="636,10 600,10 596.5,13.5 632.5,13.5" fill-opacity="0.88"/>
          <polygon points="627,18 594,18 590.5,21.5 623.5,21.5" fill-opacity="0.54"/>
          <polygon points="618,26 588,26 584.5,29.5 614.5,29.5" fill-opacity="0.28"/>
        </g>
        <path d="M 0,35.5 L 30,35.5 C 60,35.5 76,40.5 96,47.5 L 114,53 C 124,55.5 134,56 146,56 L 534,56 C 546,56 556,55.5 566,53 L 584,47.5 C 604,40.5 620,35.5 650,35.5 L 680,35.5" fill="none" stroke="url(#hdAccentLine)" stroke-width="1.4"/>
        <polygon class="crest-notch" points="254,56 262,52.5 418,52.5 426,56" fill="var(--hd-accent)" fill-opacity="0.82"/>
      </svg>
      <h1 class="crest-title">兴隆湖低空飞行综合监管服务平台</h1>
    </div>
    <div class="hd-wing hd-right">
      <span class="hd-datetime" data-role="hd-dt">${dt0.date}<em>${dt0.week}</em><b>${dt0.time}</b></span>
      <button type="button" class="hd-action-btn" data-role="collapse">收起侧栏</button>
    </div>
  `;

  const hdSignal = header.querySelector('[data-role="hd-signal"]') as HTMLElement;
  const hdStatus = header.querySelector('[data-role="hd-status"]') as HTMLElement;
  const hdDt = header.querySelector('[data-role="hd-dt"]') as HTMLElement;
  const collapseBtn = header.querySelector('[data-role="collapse"]') as HTMLButtonElement;
  collapseBtn.addEventListener('click', () => {
    setCollapsed(!collapsed);
    callbacks.onToggleCollapsed(collapsed);
  });

  // ==================== 2. Top-Center 5-KPI Floating Ribbon (Odometer) ====================
  const ribbon = document.createElement('div');
  ribbon.className = 'uav-kpi-ribbon';

  interface RibbonItem {
    key: 'flying' | 'airspace' | 'alerts' | 'critical' | 'offline';
    btn: HTMLButtonElement;
    odo: OdometerHandle;
  }
  const ribbonSpecs: {
    key: RibbonItem['key'];
    label: string;
    init: string;
    unit: string;
    icon: string;
  }[] = [
    {
      key: 'flying',
      label: '飞行中',
      init: '6',
      unit: '架',
      icon: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7l3 3-3 3M16 7l-3 3 3 3M7 10h6"/><circle cx="10" cy="10" r="2"/></svg>`,
    },
    {
      key: 'airspace',
      label: '可用空域',
      init: '15',
      unit: '个',
      icon: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><polygon points="10,2.8 16.8,6.7 16.8,13.3 10,17.2 3.2,13.3 3.2,6.7"/></svg>`,
    },
    {
      key: 'alerts',
      label: '实时告警',
      init: '1',
      unit: '条',
      icon: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M10 3.5l7 12.2H3L10 3.5z"/><path d="M10 8.2v3.6M10 13.8v.4"/></svg>`,
    },
    {
      key: 'critical',
      label: '严重告警',
      init: '0',
      unit: '条',
      icon: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="10" r="7"/><path d="M10 6.5v4.2M10 13.5v.4"/></svg>`,
    },
    {
      key: 'offline',
      label: '离线监控',
      init: '0',
      unit: '台',
      icon: `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="4.5" width="14" height="9.5" rx="2"/><path d="M7.5 16.5h5"/></svg>`,
    },
  ];

  const ribbonItems = new Map<RibbonItem['key'], RibbonItem>();
  for (const sp of ribbonSpecs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'rk-pill';
    btn.innerHTML = `<span class="rk-icon">${sp.icon}</span><span class="rk-body"><span class="rk-lbl">${sp.label}</span><span class="rk-val-row"><span data-odo-slot></span><em class="rk-unit">${sp.unit}</em></span></span>`;
    const odo = createOdometer(sp.init);
    btn.querySelector('[data-odo-slot]')!.replaceWith(odo.el);
    btn.addEventListener('click', () => {
      if (sp.key === 'flying') {
        midTabs.setActive('fleet');
        rightMidTab = 'fleet';
        if (lastSnapshot) renderRightMid(lastSnapshot);
      } else if (sp.key === 'airspace') {
        callbacks.onFocusXZ([45, -15], 14.3);
      } else if (sp.key === 'critical') {
        callbacks.onFocusXZ([-762, 180], 15.8);
      } else if (sp.key === 'alerts' && lastSnapshot?.alerts[0]) {
        callbacks.onFocusXZ(lastSnapshot.alerts[0].focusXZ, 16.0);
      }
    });
    ribbon.appendChild(btn);
    ribbonItems.set(sp.key, { key: sp.key, btn, odo });
  }

  // ==================== 3. Left Floating Rail (4 High-Density Chart Cards) ====================
  const leftRail = document.createElement('aside');
  leftRail.className = 'uav-rail uav-rail-left';

  // Left Card 1: 今日态势与核心指标 (3 mini sparklines + 2x2 core progress KPI tiles)
  const coreTilesHtml = CORE_KPI_RATES.map(
    (c) => `<div class="ck-cell">
      <div class="ck-top"><span>${c.label}</span><b>${c.valueText}</b></div>
      <div class="ck-bar"><i style="width:${c.pct}%"></i></div>
      <div class="ck-sub">${c.sub}</div>
    </div>`,
  ).join('');

  const todayCard = document.createElement('section');
  todayCard.className = 'uav-card';
  todayCard.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>今日态势 · 核心指标</span>
      <span class="card-sub">较昨日对比</span>
    </div>
    <div class="today-tri">
      <div class="tri-cell">
        <span class="tri-lbl">飞行架次</span>
        <div class="tri-val"><b data-today="flights">418</b><em>架</em></div>
        <span class="tri-delta is-up">+12% 较昨日</span>
        ${buildMiniSparkSvg(TODAY_TREND_SERIES.flights, 'spFlights')}
      </div>
      <div class="tri-cell">
        <span class="tri-lbl">计划申请</span>
        <div class="tri-val"><b>38</b><em>项</em></div>
        <span class="tri-delta is-up">+5 较昨日</span>
        ${buildMiniSparkSvg(TODAY_TREND_SERIES.plans, 'spPlans')}
      </div>
      <div class="tri-cell">
        <span class="tri-lbl">飞行时长</span>
        <div class="tri-val"><b>54.6</b><em>h</em></div>
        <span class="tri-delta is-up">+9% 较昨日</span>
        ${buildMiniSparkSvg(TODAY_TREND_SERIES.duration, 'spDur')}
      </div>
    </div>
    <div class="core-kpi-grid">${coreTilesHtml}</div>
  `;
  const todayFlightsEl = todayCard.querySelector('[data-today="flights"]') as HTMLElement;

  // Left Card 2: 空域态势 (Tide Ring 89% + 3 breakdowns + horizontal usage bar)
  const airspaceCard = document.createElement('section');
  airspaceCard.className = 'uav-card';
  airspaceCard.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>空域态势</span>
      <span class="card-sub">点击聚焦</span>
    </div>
    <div class="as-main">
      ${buildTideRingSvg(89, '空域总数')}
      <div class="as-list">
        <button type="button" class="as-row" data-zone-idx="0">
          <i class="as-sq tone-bg-danger"></i><span>管制空域</span><b>17</b>
        </button>
        <button type="button" class="as-row" data-zone-idx="1">
          <i class="as-sq tone-bg-warn"></i><span>监视空域</span><b>2</b>
        </button>
        <button type="button" class="as-row" data-zone-idx="2">
          <i class="as-sq tone-bg-ok"></i><span>报告空域</span><b>0</b>
        </button>
      </div>
    </div>
    <div class="as-usage">
      <div class="as-seg-bar" aria-hidden="true">
        <i style="width:78%" class="seg-ok"></i>
        <i style="width:8%" class="seg-warn"></i>
        <i style="width:14%" class="seg-muted"></i>
      </div>
      <div class="as-legend">
        <span><i class="dot-ok"></i>可用 <b>15</b></span>
        <span><i class="dot-warn"></i>受限 <b>1</b></span>
        <span><i class="dot-muted"></i>关闭 <b>2</b></span>
        <span><i class="dot-dim"></i>待生效 <b>0</b></span>
      </div>
    </div>
  `;
  airspaceCard.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-zone-idx]');
    if (!btn) return;
    const z = AIRSPACE_ZONES[Number(btn.dataset.zoneIdx) || 0];
    if (z) callbacks.onFocusXZ([z.x, z.z], z.kind === 'corridor' ? 14.3 : 16.0);
  });

  // Left Card 3: 每日架次热力图 (近12周 · GitHub-style Matrix)
  const heatmapCard = document.createElement('section');
  heatmapCard.className = 'uav-card';
  heatmapCard.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>每日架次热力图</span>
      <span class="card-sub">近12周 · 日均 40.7</span>
    </div>
    ${buildHeatmapSvg(HEATMAP_12W_MATRIX)}
    <div class="hm-foot">
      <span>高峰日 12-08 · <b>68架</b></span>
      <span class="hm-swatches">少<i class="hm-lvl-0"></i><i class="hm-lvl-1"></i><i class="hm-lvl-2"></i><i class="hm-lvl-3"></i><i class="hm-lvl-4"></i>多</span>
    </div>
  `;

  // Left Card 4: 链路负荷与资源水位 (180° Semi-Circular Gauge + 3 Capacity Bars)
  const gaugeCard = document.createElement('section');
  gaugeCard.className = 'uav-card';
  const miniPillsHtml = LINK_STORAGE_METRICS.miniLoads
    .map((m) => `<span>${m.label} <b>${m.val}</b></span>`)
    .join('');
  const capBarsHtml = LINK_STORAGE_METRICS.capacities
    .map(
      (c) => `<div class="cap-row">
      <div class="cap-meta"><span>${c.label}</span><b>${c.usedText}</b></div>
      <div class="cap-bar"><i style="width:${c.pct}%"></i></div>
    </div>`,
    )
    .join('');
  gaugeCard.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>链路负荷与资源水位</span>
      <span class="card-sub">在线健康</span>
    </div>
    <div class="gauge-grid">
      <div class="gauge-left">
        ${buildSemiGaugeSvg(LINK_STORAGE_METRICS.loadPct, LINK_STORAGE_METRICS.throughputText)}
        <div class="sg-pills">${miniPillsHtml}</div>
      </div>
      <div class="cap-bars">${capBarsHtml}</div>
    </div>
  `;

  const planTrendCard = createPlanTrendCard();
  const vertiportCard = createVertiportStatusCard(callbacks.onFocusXZ);

  leftRail.append(
    todayCard,
    airspaceCard,
    planTrendCard,
    heatmapCard,
    vertiportCard,
    gaugeCard,
  );

  // ==================== 4. Right Floating Rail (4 Reference Cards) ====================
  const rightRail = document.createElement('aside');
  rightRail.className = 'uav-rail uav-rail-right';

  // Right Card 1: 实时告警 + Rogue Drill Controls
  const alertCard = document.createElement('section');
  alertCard.className = 'uav-card uav-card-alerts';
  alertCard.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>实时告警<span class="card-count" data-role="alert-count">0</span></span>
      <div class="drill-actions" data-role="drill-actions"></div>
    </div>
    <div class="scroll-list alert-list" data-role="alert-list"></div>
  `;
  const alertCountEl = alertCard.querySelector('[data-role="alert-count"]') as HTMLElement;
  const drillActionsEl = alertCard.querySelector('[data-role="drill-actions"]') as HTMLElement;
  const alertListEl = alertCard.querySelector('[data-role="alert-list"]') as HTMLElement;

  // Right Card 2: 气象实况 (Temperature/Wind/Humidity + 500m/300m/100m Altitude Wind Speeds)
  const weatherCard = document.createElement('section');
  weatherCard.className = 'uav-card';
  const windRowsHtml = ALTITUDE_WIND_LAYERS.map((w) => {
    const pct = Math.min(100, Math.round((w.speedMps / 8) * 100));
    return `<div class="wind-row">
      <div class="wind-meta"><b>${w.speedMps.toFixed(1)} <em>m/s</em></b><span>${w.altM}米</span></div>
      <div class="wind-bar"><i style="width:${pct}%"></i></div>
    </div>`;
  }).join('');
  weatherCard.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>气象实况</span>
      <span class="card-sub" data-role="wx-time">更新 ${dt0.hm}</span>
    </div>
    <div class="wx-grid">
      <div class="wx-left">
        <div class="wx-now">
          <svg class="wx-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="10" cy="10" r="3.6"/>
            <path d="M10 3.5V5M10 15v1.5M3.5 10H5M15 10h1.5M5.4 5.4l1.1 1.1M13.5 13.5l1.1 1.1"/>
            <path d="M10.5 18.5h7.2a2.8 2.8 0 0 0 .3-5.6A4 4 0 0 0 10.3 12a3.2 3.2 0 0 0 .2 6.5Z" fill="var(--c-surface-2)"/>
          </svg>
          <span class="wx-temp">多云 <b>18°</b></span>
        </div>
        <div class="wx-facts">
          <div><span>风向</span><b>东南</b></div>
          <div><span>风力</span><b>&lt;3级</b></div>
          <div><span>区域</span><b>兴隆湖</b></div>
          <div><span>湿度</span><b>62%</b></div>
        </div>
      </div>
      <div class="wx-right">
        <div class="wx-right-title">高度层风速</div>
        ${windRowsHtml}
      </div>
    </div>
  `;
  const wxTimeEl = weatherCard.querySelector('[data-role="wx-time"]') as HTMLElement;

  // Right Card 3: 在飞编队 <-> 部门排行 <-> 待办 (3-Tab Leaf Tabs)
  const midCard = document.createElement('section');
  midCard.className = 'uav-card uav-card-mid';
  const midHead = document.createElement('div');
  midHead.className = 'card-head';
  const midTabs = createLeafTabs(
    [
      { id: 'fleet', label: '在飞编队' },
      { id: 'rank', label: '部门排行' },
      { id: 'todo', label: '待办' },
    ],
    'fleet',
    (id) => {
      rightMidTab = id as 'fleet' | 'rank' | 'todo';
      if (lastSnapshot) renderRightMid(lastSnapshot);
    },
    true,
  );
  const midBadge = document.createElement('span');
  midBadge.className = 'card-sub';
  midBadge.textContent = '6 在线';
  midHead.append(midTabs.el, midBadge);

  const midBody = document.createElement('div');
  midBody.className = 'scroll-list mid-body';
  midCard.append(midHead, midBody);

  // Right Card 4: 航线趋势与飞行态势 / Single-Drone Telemetry Dynamic Card
  const bottomCard = document.createElement('section');
  bottomCard.className = 'uav-card uav-card-flight';
  const bottomHead = document.createElement('div');
  bottomHead.className = 'card-head';
  const bottomTitle = document.createElement('span');
  bottomTitle.className = 'card-title';
  bottomTitle.innerHTML = `<i class="hd-bar"></i>趋势与飞行态势`;
  const bottomHeadRight = document.createElement('div');
  bottomHeadRight.className = 'detail-head-right';
  const splineTabs = createLeafTabs(
    [
      { id: 'sorties', label: '架次' },
      { id: 'distance', label: '里程' },
      { id: 'ai', label: 'AI' },
    ],
    'sorties',
    (id) => {
      splineTab = id as SplineSeriesSpec['id'];
      lastDetailKey = '';
      if (lastSnapshot) renderFlightOrTelemetry(lastSnapshot, lastTrackingId);
    },
    true,
  );
  bottomHeadRight.appendChild(splineTabs.el);
  bottomHead.append(bottomTitle, bottomHeadRight);

  const bottomBody = document.createElement('div');
  bottomBody.className = 'flight-body';
  bottomCard.append(bottomHead, bottomBody);

  const aiEventsCard = createAiEventsCard(callbacks.onFocusXZ);
  const secLogCard = createSecurityLogCard();

  rightRail.append(
    alertCard,
    weatherCard,
    midCard,
    bottomCard,
    aiEventsCard,
    secLogCard,
  );
  root.append(header, ribbon, leftRail, rightRail);

  // Event delegation for alerts, fleet/todo, and single-drone telemetry controls
  alertListEl.addEventListener('click', (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-alert-id]');
    if (!row || !lastSnapshot) return;
    const alt = lastSnapshot.alerts.find((a) => a.id === row.dataset.alertId);
    if (!alt) return;
    if (alt.droneId) callbacks.onSelectDrone(alt.droneId, true);
    else callbacks.onFocusXZ(alt.focusXZ, 16.2);
  });

  midBody.addEventListener('click', (e) => {
    const droneRow = (e.target as HTMLElement).closest<HTMLElement>('[data-drone-id]');
    if (droneRow?.dataset.droneId) {
      callbacks.onSelectDrone(droneRow.dataset.droneId, true);
      return;
    }
    const todoRow = (e.target as HTMLElement).closest<HTMLElement>('[data-todo-focus]');
    if (todoRow?.dataset.todoFocus === 'nfz') {
      callbacks.onFocusXZ([-762, 180], 15.8);
    } else if (todoRow?.dataset.todoFocus === 'unicorn') {
      callbacks.onFocusXZ([1450, 74], 16.1);
    }
  });

  bottomBody.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    const act = btn.dataset.action;
    const id = btn.dataset.id ?? '';
    if (act === 'track' && id) callbacks.onToggleTrackDrone(id);
    else if (act === 'focus' && id) callbacks.onFocusDrone(id);
    else if (act === 'rth' && id) callbacks.onTriggerRTH(id);
  });

  function renderDrillButtons(status: DroneSimulationSnapshot['rogueStatus']): void {
    drillActionsEl.innerHTML = '';
    if (status === 'idle') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drill-btn is-trigger';
      btn.textContent = '演练：黑飞侵入';
      btn.addEventListener('click', () => callbacks.onTriggerRogueDrill());
      drillActionsEl.appendChild(btn);
    } else if (status === 'intruding') {
      const iBtn = document.createElement('button');
      iBtn.type = 'button';
      iBtn.className = 'drill-btn is-danger';
      iBtn.textContent = '派机拦截';
      iBtn.addEventListener('click', () => callbacks.onDispatchIntercept());
      const cBtn = document.createElement('button');
      cBtn.type = 'button';
      cBtn.className = 'drill-btn';
      cBtn.textContent = '解除';
      cBtn.addEventListener('click', () => callbacks.onClearRogueDrill());
      drillActionsEl.append(iBtn, cBtn);
    } else {
      const cBtn = document.createElement('button');
      cBtn.type = 'button';
      cBtn.className = 'drill-btn';
      cBtn.textContent = status === 'intercepting' ? '拦截中 · 解除' : '驱离中 · 重置';
      cBtn.addEventListener('click', () => callbacks.onClearRogueDrill());
      drillActionsEl.appendChild(cBtn);
    }
  }

  function renderAlerts(
    alerts: SupervisionAlert[],
    status: DroneSimulationSnapshot['rogueStatus'],
  ): void {
    const sig = `${status}|${alerts.map((a) => `${a.id}:${a.severity}`).join(',')}`;
    if (sig === lastAlertSig) return;
    lastAlertSig = sig;
    renderDrillButtons(status);
    const visibleAlerts = alerts.slice(0, 5);
    alertCountEl.textContent = String(visibleAlerts.length);
    alertListEl.innerHTML = visibleAlerts
      .map(
        (a) => `<button type="button" class="alert-item sev-${a.severity}" data-alert-id="${a.id}" title="${a.title} — ${a.detail}">
        <div class="al-head">
          <span class="signal-dot is-${a.severity === 'critical' ? 'danger' : a.severity === 'warn' ? 'warn' : 'info'}"></span>
          <span class="al-zone">${a.zoneName}</span>
          <span class="al-time">${a.timeText}</span>
        </div>
        <div class="al-title">${a.title}</div>
      </button>`,
      )
      .join('');
  }

  function renderRightMid(snap: DroneSimulationSnapshot): void {
    if (rightMidTab === 'rank') {
      if (lastMidKey === 'rank') return;
      lastMidKey = 'rank';
      fleetRowPool.clear();
      midBadge.textContent = '5 单位 · 63 任务';
      midBody.innerHTML = `<div class="rank-list">${UNIT_TASK_RANKING.map(
        (u) => `<div class="rank-row">
          <div class="rk-head">
            <span class="rk-num">${u.rank}</span>
            <span class="rk-unit-name">${u.unit}</span>
            <span class="fr-tag">${u.tag}</span>
            <span class="rk-meta">${u.meta}</span>
          </div>
          <div class="rank-bar"><i style="width:${u.pct}%"></i></div>
        </div>`,
      ).join('')}</div>`;
      return;
    }

    if (rightMidTab === 'todo') {
      const pendingAlerts = snap.activeAlertCount;
      const key = `todo:${pendingAlerts}`;
      if (lastMidKey === key) return;
      lastMidKey = key;
      fleetRowPool.clear();
      midBadge.textContent = `${2 + pendingAlerts} 条待办`;
      midBody.innerHTML = `<div class="todo-grid">
        <button type="button" class="todo-cell" data-todo-focus="unicorn">
          <div class="td-val"><b>2</b><em>项</em></div>
          <span>飞行计划待审批</span>
        </button>
        <button type="button" class="todo-cell" data-todo-focus="unicorn">
          <div class="td-val"><b>0</b><em>处</em></div>
          <span>设施未办理报备</span>
        </button>
        <button type="button" class="todo-cell" data-todo-focus="nfz">
          <div class="td-val"><b>0</b><em>台</em></div>
          <span>监控设备待处置</span>
        </button>
        <button type="button" class="todo-cell${pendingAlerts > 1 ? ' is-warn' : ''}" data-todo-focus="nfz">
          <div class="td-val"><b>${pendingAlerts}</b><em>条</em></div>
          <span>告警待处置</span>
        </button>
      </div>`;
      return;
    }

    const activeDrones = snap.drones.filter((d) => d.active);
    const idsKey = `fleet:${activeDrones.map((d) => d.id).join(',')}`;
    if (lastMidKey !== idsKey) {
      lastMidKey = idsKey;
      fleetRowPool.clear();
      midBadge.textContent = `${activeDrones.length} 在线`;
      const frag = document.createDocumentFragment();
      for (const d of activeDrones) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `fleet-row${d.missionKind === 'rogue' ? ' is-rogue' : ''}`;
        btn.dataset.droneId = d.id;
        btn.innerHTML = `<span class="fr-left"><i class="fi-dot" style="background:${d.colorHex}"></i><strong class="fr-code">${d.callsign}</strong><span class="fr-tag">${MISSION_TAG[d.missionKind]}</span></span><span class="fr-mid"></span><span class="fr-bat"><i></i></span><span class="fi-state"></span>`;
        const refs: FleetRowRefs = {
          btn,
          midEl: btn.querySelector('.fr-mid') as HTMLSpanElement,
          batBar: btn.querySelector('.fr-bat i') as HTMLElement,
          stateEl: btn.querySelector('.fi-state') as HTMLSpanElement,
          lastMid: '',
          lastBat: -1,
          lastState: null,
          lastSel: false,
        };
        fleetRowPool.set(d.id, refs);
        frag.appendChild(btn);
      }
      midBody.replaceChildren(frag);
    }

    // Incremental in-place patching (zero innerHTML rebuild or scrollTop forced layout!)
    for (const d of activeDrones) {
      const refs = fleetRowPool.get(d.id);
      if (!refs) continue;
      const isSel = d.id === snap.selectedDroneId;
      if (isSel !== refs.lastSel) {
        refs.btn.classList.toggle('is-selected', isSel);
        refs.lastSel = isSel;
      }
      const midText = `${Math.round(d.y)}m · ${d.speedMps.toFixed(1)}m/s`;
      if (midText !== refs.lastMid) {
        refs.midEl.textContent = midText;
        refs.lastMid = midText;
      }
      const bat = Math.round(d.batteryPct);
      if (bat !== refs.lastBat) {
        refs.batBar.style.width = `${bat}%`;
        refs.lastBat = bat;
      }
      if (d.state !== refs.lastState) {
        const st = STATE_META[d.state];
        refs.stateEl.className = `fi-state tone-${st.tone}`;
        refs.stateEl.textContent = st.label;
        refs.lastState = d.state;
      }
    }
  }

  function renderFlightOrTelemetry(
    snap: DroneSimulationSnapshot,
    trackingId: string | null,
  ): void {
    const sel = snap.selectedDroneId
      ? snap.drones.find((d) => d.id === snap.selectedDroneId && d.active) ?? null
      : null;

    if (sel) {
      const st = STATE_META[sel.state];
      const isTracking = trackingId === sel.id;
      const canRth = !sel.id.startsWith('unk') && sel.state !== 'rth' && sel.state !== 'charging';
      const detailKey = `sel:${sel.id}`;

      if (lastDetailKey !== detailKey || !telRefs || telRefs.droneId !== sel.id) {
        lastDetailKey = detailKey;
        bottomTitle.innerHTML = `<i class="hd-bar"></i>${sel.callsign} 单机遥测`;
        bottomHeadRight.innerHTML = `<button type="button" class="detail-back-btn" data-role="detail-close">返回态势</button>`;
        bottomHeadRight.querySelector('[data-role="detail-close"]')?.addEventListener('click', () => {
          callbacks.onSelectDrone(null, false);
        });

        bottomBody.innerHTML = `
          <div class="tel-compact-top">
            <div class="tel-id-block">
              <div class="tel-badges">
                <span class="fr-tag">${MISSION_TAG[sel.missionKind]}</span>
                <span class="fi-state tone-${st.tone}" data-tel="state">${st.label}</span>
              </div>
              <div class="tel-mission">${sel.missionLabel}</div>
              <div class="tel-model" data-tel="coords"></div>
            </div>
            ${buildDetentCompassSvg(sel.headingDeg)}
          </div>
          <div class="tel-grid">
            <div class="tel-cell"><span>高度</span><strong data-tel="alt"></strong></div>
            <div class="tel-cell"><span>地速</span><strong data-tel="speed"></strong></div>
            <div class="tel-cell"><span>电量</span><strong data-tel="bat"></strong></div>
            <div class="tel-cell"><span>航向</span><strong data-tel="hdg"></strong></div>
            <div class="tel-cell"><span>图传</span><strong data-tel="sig"></strong></div>
            <div class="tel-cell"><span>进度</span><strong data-tel="prog"></strong></div>
          </div>
          <div class="tel-actions">
            <button type="button" class="tel-btn" data-action="track" data-id="${sel.id}"></button>
            <button type="button" class="tel-btn" data-action="focus" data-id="${sel.id}">定位</button>
            <button type="button" class="tel-btn" data-action="rth" data-id="${sel.id}">一键返航</button>
          </div>
        `;
        telRefs = {
          droneId: sel.id,
          stateEl: bottomBody.querySelector('[data-tel="state"]') as HTMLSpanElement,
          coordsEl: bottomBody.querySelector('[data-tel="coords"]') as HTMLDivElement,
          needleEl: bottomBody.querySelector('.cmp-needle') as SVGGElement | null,
          altEl: bottomBody.querySelector('[data-tel="alt"]') as HTMLElement,
          speedEl: bottomBody.querySelector('[data-tel="speed"]') as HTMLElement,
          batEl: bottomBody.querySelector('[data-tel="bat"]') as HTMLElement,
          hdgEl: bottomBody.querySelector('[data-tel="hdg"]') as HTMLElement,
          sigEl: bottomBody.querySelector('[data-tel="sig"]') as HTMLElement,
          progEl: bottomBody.querySelector('[data-tel="prog"]') as HTMLElement,
          trackBtn: bottomBody.querySelector('[data-action="track"]') as HTMLButtonElement,
          rthBtn: bottomBody.querySelector('[data-action="rth"]') as HTMLButtonElement,
          lastState: sel.state,
          lastRot: Math.round(sel.headingDeg),
          lastTrack: !isTracking,
          lastCanRth: !canRth,
        };
      }

      if (sel.state !== telRefs.lastState) {
        telRefs.stateEl.className = `fi-state tone-${st.tone}`;
        telRefs.stateEl.textContent = st.label;
        telRefs.lastState = sel.state;
      }
      telRefs.coordsEl.textContent = `${sel.lng.toFixed(4)}°E · ${sel.lat.toFixed(4)}°N`;
      const rot = Math.round(sel.headingDeg);
      if (rot !== telRefs.lastRot && telRefs.needleEl) {
        telRefs.needleEl.setAttribute('transform', `rotate(${rot} 28 28)`);
        telRefs.lastRot = rot;
      }
      telRefs.altEl.textContent = `${sel.y.toFixed(0)}m`;
      telRefs.speedEl.textContent = `${sel.speedMps.toFixed(1)}m/s`;
      telRefs.batEl.textContent = `${Math.round(sel.batteryPct)}%`;
      telRefs.hdgEl.textContent = `${rot}°`;
      telRefs.sigEl.textContent = `${sel.signalPct}%`;
      telRefs.progEl.textContent = `${Math.round(sel.progress * 100)}%`;

      if (isTracking !== telRefs.lastTrack) {
        telRefs.trackBtn.classList.toggle('is-active', isTracking);
        telRefs.trackBtn.textContent = isTracking ? '追踪中' : '视角追踪';
        telRefs.lastTrack = isTracking;
      }
      if (canRth !== telRefs.lastCanRth) {
        telRefs.rthBtn.classList.toggle('is-disabled', !canRth);
        telRefs.rthBtn.disabled = !canRth;
        telRefs.lastCanRth = canRth;
      }
      return;
    }

    telRefs = null;

    const flyingCount = snap.drones.filter((d) => d.active && d.state !== 'charging').length;
    const chargingCount = snap.drones.filter((d) => d.active && d.state === 'charging').length;
    const multiCount = Math.max(0, snap.activeCount - 2);
    const fixedCount = snap.activeCount >= 2 ? 1 : 0;
    const vtolCount = snap.activeCount >= 1 ? 1 : 0;
    const key = `flight:${splineTab}:${snap.activeCount}:${flyingCount}:${chargingCount}`;
    if (key === lastDetailKey) return;
    lastDetailKey = key;

    const sp = OUTPUT_SPLINE_SERIES[splineTab];
    bottomTitle.innerHTML = `<i class="hd-bar"></i>趋势与飞行态势`;
    bottomHeadRight.innerHTML = '';
    bottomHeadRight.appendChild(splineTabs.el);
    splineTabs.refresh();

    const totalSafe = Math.max(1, multiCount + vtolCount + fixedCount);
    const pMulti = Math.round((multiCount / totalSafe) * 100);
    const pVtol = Math.round((vtolCount / totalSafe) * 100);
    const pFixed = Math.max(0, 100 - pMulti - pVtol);

    bottomBody.innerHTML = `
      <div class="spline-block">
        <div class="spline-meta">
          <span>${sp.avgText}</span>
          <span><b>${sp.peakText}</b></span>
        </div>
        ${buildSmoothAreaSplineSvg(sp.dates, sp.current, sp.baseline, `spArea_${sp.id}`)}
      </div>
      <div class="ft-divider"></div>
      <div class="ft-main">
        ${buildAirframeDonutSvg(multiCount, fixedCount, vtolCount)}
        <div class="ft-legend">
          <div class="ft-row"><i class="as-sq af-dot-1"></i><span>多旋翼</span><em>${pMulti}%</em><b>${multiCount}</b></div>
          <div class="ft-row"><i class="as-sq af-dot-2"></i><span>复合翼</span><em>${pVtol}%</em><b>${vtolCount}</b></div>
          <div class="ft-row"><i class="as-sq af-dot-3"></i><span>固定翼</span><em>${pFixed}%</em><b>${fixedCount}</b></div>
        </div>
      </div>
      <div class="ft-strip">
        <span><i class="dot-ok"></i>飞行中 <b>${flyingCount}</b></span>
        <span><i class="dot-warn"></i>悬停/补能 <b>${chargingCount}</b></span>
        <span><i class="dot-dim"></i>信号丢失 <b>0</b></span>
      </div>
    `;
  }

  function setCollapsed(next: boolean): void {
    collapsed = next;
    root.classList.toggle('is-rails-collapsed', collapsed);
    document.body.classList.toggle('is-rails-collapsed', collapsed);
    collapseBtn.textContent = collapsed ? '展开侧栏' : '收起侧栏';
  }

  let lastClockDate = dt0.date;
  let lastClockHm = dt0.hm;
  const hdWeekEl = hdDt.querySelector('em') as HTMLElement | null;
  const hdTimeEl = hdDt.querySelector('b') as HTMLElement | null;
  const hdDateNode = hdDt.firstChild;

  const clockTimer = window.setInterval(() => {
    if (document.hidden) return;
    const dt = formatFullDateTime();
    if (dt.date !== lastClockDate) {
      lastClockDate = dt.date;
      if (hdDateNode) hdDateNode.textContent = dt.date;
      if (hdWeekEl) hdWeekEl.textContent = dt.week;
    }
    if (hdTimeEl) hdTimeEl.textContent = dt.time;
    if (dt.hm !== lastClockHm) {
      lastClockHm = dt.hm;
      wxTimeEl.textContent = `更新 ${dt.hm}`;
    }
  }, 1000);

  return {
    update(snapshot, trackingDroneId) {
      lastSnapshot = snapshot;
      lastTrackingId = trackingDroneId;

      const isDanger =
        snapshot.rogueStatus === 'intruding' || snapshot.rogueStatus === 'intercepting';
      const criticalCount = snapshot.alerts.filter((a) => a.severity === 'critical').length;

      if (isDanger !== lastDanger) {
        lastDanger = isDanger;
        hdSignal.className = `signal-dot ${isDanger ? 'is-danger' : 'is-ok'}`;
        hdStatus.classList.toggle('is-danger', isDanger);
        hdStatus.textContent = isDanger ? '一级预警 · 禁飞区入侵' : '空域常态运行';
      }

      ribbonItems.get('flying')?.odo.setValue(String(snapshot.activeCount));
      ribbonItems.get('alerts')?.odo.setValue(String(snapshot.activeAlertCount));
      const critItem = ribbonItems.get('critical');
      if (critItem) {
        critItem.odo.setValue(String(criticalCount));
        const critDanger = criticalCount > 0;
        if (critDanger !== lastCritDanger) {
          lastCritDanger = critDanger;
          critItem.btn.classList.toggle('is-danger', critDanger);
        }
      }

      if (snapshot.todayFlights !== lastTodayFlights) {
        lastTodayFlights = snapshot.todayFlights;
        todayFlightsEl.textContent = String(snapshot.todayFlights);
      }
      renderAlerts(snapshot.alerts, snapshot.rogueStatus);
      renderRightMid(snapshot);
      renderFlightOrTelemetry(snapshot, lastTrackingId);
    },
    setCollapsed,
    setCurrentHour() {
      // Current solar hour synced via bottom dock
    },
    dispose() {
      window.clearInterval(clockTimer);
    },
  };
}
