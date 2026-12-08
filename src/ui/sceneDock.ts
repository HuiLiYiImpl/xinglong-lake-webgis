import {
  DEFAULT_DRONE_LAYERS,
  type DroneLayerVisibility,
  type ProjectedDroneTag,
} from '../drone/types';
import { CAMERA_PRESETS } from '../geo/landmarks';
import {
  DEFAULT_ATMOSPHERE_SETTINGS,
  type AtmosphereSettings,
  type BasemapMode,
} from '../geo/types';
import { formatTimeHHMM } from '../lighting/solar';
import type { ProjectedLabel } from '../scene/XinglongLayer';
import { createInkSwitch, createLeafTabs } from './moments';

export interface SceneDockCallbacks {
  onSelectPreset: (presetId: string) => void;
  onTimeChange: (hours: number) => void;
  onBasemapChange: (mode: BasemapMode) => void;
  onToggleRaytrace: (enabled: boolean) => void;
  onAtmosphereChange: (settings: AtmosphereSettings) => void;
  onToggleLabels: (visible: boolean) => void;
  onDroneLayersChange: (layers: DroneLayerVisibility) => void;
  onSpeedChange: (speed: number) => void;
  onTogglePureMode: (pure: boolean) => void;
  onClickDroneTag: (droneId: string) => void;
  onEscapeClear: () => void;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onResetNorth?: () => void;
  onToggle3D?: () => void;
  onToggleFullscreen?: () => void;
}

export interface SceneDockController {
  setActivePreset: (presetId: string) => void;
  setHours: (hours: number) => void;
  setBasemap: (mode: BasemapMode) => void;
  setRaytrace: (enabled: boolean) => void;
  setAtmosphere: (settings: AtmosphereSettings) => void;
  setDarkTheme: (dark: boolean) => void;
  setPureMode: (pure: boolean) => void;
  setSpeed: (speed: number) => void;
  setBearing: (bearingDeg: number) => void;
  setIs3D: (is3D: boolean) => void;
  updateLabels: (labels: ProjectedLabel[]) => void;
  updateDroneTags: (tags: ProjectedDroneTag[]) => void;
  toggleHidden: () => void;
}

const TIME_PRESETS = [
  { id: 'day', label: '晴昼', hours: 14.25 },
  { id: 'golden', label: '日落', hours: 18.2 },
  { id: 'blue', label: '蓝调', hours: 19.25 },
  { id: 'night', label: '夜景', hours: 21.25 },
] as const;

const BASEMAP_OPTIONS: { id: BasemapMode; label: string }[] = [
  { id: 'positron', label: '浅白' },
  { id: 'satellite', label: '卫星' },
  { id: 'dark', label: '暗色' },
];

export function createSceneDock(
  hudRoot: HTMLElement,
  labelsLayer: HTMLElement,
  initialHours: number,
  initialBasemap: BasemapMode,
  callbacks: SceneDockCallbacks,
): SceneDockController {
  let labelsVisible = true;
  let atmoSettings: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE_SETTINGS };
  let droneLayers: DroneLayerVisibility = { ...DEFAULT_DRONE_LAYERS };
  let pureMode = false;
  let uiHidden = false;
  let scenePopoverOpen = false;
  let layerPopoverOpen = false;
  let activePreset = 'panorama';

  // ==================== 1. Right-Inner Floating Vertical Map Tool Rail ====================
  const mapTools = document.createElement('div');
  mapTools.className = 'uav-map-tools';
  mapTools.setAttribute('aria-label', '地图工具条');

  const mkToolBtn = (title: string, html: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mt-btn';
    b.title = title;
    b.innerHTML = html;
    b.addEventListener('click', onClick);
    return b;
  };

  // Layer Switch Popover (5 ui-moments Ink Switches)
  const layerPop = document.createElement('div');
  layerPop.className = 'mt-layer-popover';
  layerPop.setAttribute('role', 'dialog');
  layerPop.setAttribute('aria-label', '空域与地图图层');
  layerPop.innerHTML = `<div class="sp-head">空域与地图图层</div>`;
  layerPop.addEventListener('pointerdown', (e) => e.stopPropagation());

  const swRoutes = createInkSwitch('3D 航线与尾迹', droneLayers.routes, (on) => {
    droneLayers.routes = on;
    callbacks.onDroneLayersChange({ ...droneLayers });
  });
  const swZones = createInkSwitch('低空电子围栏', droneLayers.zones, (on) => {
    droneLayers.zones = on;
    callbacks.onDroneLayersChange({ ...droneLayers });
  });
  const swVp = createInkSwitch('地标起降巢', droneLayers.vertiports, (on) => {
    droneLayers.vertiports = on;
    callbacks.onDroneLayersChange({ ...droneLayers });
  });
  const swTags = createInkSwitch('无人机浮标', droneLayers.droneTags, (on) => {
    droneLayers.droneTags = on;
    callbacks.onDroneLayersChange({ ...droneLayers });
  });
  const swLandmarks = createInkSwitch('地标名称标签', labelsVisible, (on) => {
    labelsVisible = on;
    callbacks.onToggleLabels(on);
  });
  layerPop.append(swRoutes.el, swZones.el, swVp.el, swTags.el, swLandmarks.el);

  const layerBtn = mkToolBtn(
    '空域与图层管理',
    `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 3L3 6.8 10 10.6 17 6.8 10 3Z"/><path d="M3 10.3L10 14.1 17 10.3"/><path d="M3 13.7L10 17.5 17 13.7"/></svg>`,
    () => setLayerPopoverOpen(!layerPopoverOpen),
  );
  layerBtn.addEventListener('pointerdown', (e) => e.stopPropagation());

  const compassBtn = mkToolBtn(
    '重置正北方向',
    `<svg class="mt-compass-svg" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="7.6" stroke="currentColor" stroke-opacity="0.28" stroke-width="1.2"/><polygon points="10,3.2 12.2,10 10,8.7 7.8,10" fill="#dc2626"/><polygon points="10,16.8 12.2,10 10,11.3 7.8,10" fill="currentColor" fill-opacity="0.55"/></svg>`,
    () => callbacks.onResetNorth?.(),
  );
  const compassSvg = compassBtn.querySelector('.mt-compass-svg') as SVGElement;

  const homeBtn = mkToolBtn(
    '返回全景视角',
    `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 9.2L10 3.8l6.5 5.4"/><path d="M5.5 8.5v7.2h9V8.5"/></svg>`,
    () => {
      setActivePreset('panorama');
      callbacks.onSelectPreset('panorama');
    },
  );
  const zoomInBtn = mkToolBtn(
    '放大',
    `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M10 4.5v11M4.5 10h11"/></svg>`,
    () => callbacks.onZoomIn?.(),
  );
  const zoomOutBtn = mkToolBtn(
    '缩小',
    `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4.5 10h11"/></svg>`,
    () => callbacks.onZoomOut?.(),
  );
  const dimBtn = mkToolBtn('切换 3D / 2D 倾角', `<span class="mt-text">3D</span>`, () =>
    callbacks.onToggle3D?.(),
  );
  const fsBtn = mkToolBtn(
    '全屏切换',
    `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3.5 7.2V3.5h3.7M16.5 7.2V3.5h-3.7M3.5 12.8v3.7h3.7M16.5 12.8v3.7h-3.7"/></svg>`,
    () => callbacks.onToggleFullscreen?.(),
  );

  const mkMtSep = () => {
    const s = document.createElement('span');
    s.className = 'mt-sep';
    return s;
  };
  mapTools.append(
    layerBtn,
    compassBtn,
    mkMtSep(),
    homeBtn,
    zoomInBtn,
    zoomOutBtn,
    mkMtSep(),
    dimBtn,
    fsBtn,
    layerPop,
  );
  hudRoot.appendChild(mapTools);

  // ==================== 2. Ultra-Slim Bottom-Center Micro-Capsule ====================
  const dock = document.createElement('div');
  dock.className = 'mini-dock uav-dock';
  dock.setAttribute('role', 'toolbar');
  dock.setAttribute('aria-label', '仿真倍速与场景光影控台');

  const row = document.createElement('div');
  row.className = 'dock-row';

  const speedTabs = createLeafTabs(
    [
      { id: '0', label: '暂停' },
      { id: '1', label: '1x' },
      { id: '2', label: '2x' },
    ],
    '1',
    (id) => callbacks.onSpeedChange(Number(id)),
    true,
  );

  const sepA = document.createElement('span');
  sepA.className = 'dock-sep';

  const sceneBtn = document.createElement('button');
  sceneBtn.type = 'button';
  sceneBtn.className = 'chip-btn scene-trigger';
  sceneBtn.textContent = '场景与光影 ▴';
  sceneBtn.setAttribute('aria-expanded', 'false');

  const sepB = document.createElement('span');
  sepB.className = 'dock-sep';

  const pureBtn = document.createElement('button');
  pureBtn.type = 'button';
  pureBtn.className = 'chip-btn';
  pureBtn.textContent = '纯享';
  pureBtn.title = '收起左右侧栏专注 3D 视口（按 H 隐藏全部 UI）';
  pureBtn.addEventListener('click', () => {
    setPureMode(!pureMode);
    callbacks.onTogglePureMode(pureMode);
  });

  row.append(speedTabs.el, sepA, sceneBtn, sepB, pureBtn);

  // Collapsible Scene & Lighting Popover (100% existing features preserved)
  const popover = document.createElement('div');
  popover.className = 'scene-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', '场景视角与光影氛围');
  popover.addEventListener('pointerdown', (e) => e.stopPropagation());

  const mkSection = (title: string): HTMLElement => {
    const sec = document.createElement('div');
    sec.className = 'sp-section';
    const head = document.createElement('div');
    head.className = 'sp-head';
    head.textContent = title;
    sec.appendChild(head);
    return sec;
  };

  // Section 1: 7 Landmark Camera Presets
  const camSec = mkSection('地标视角');
  const camGrid = document.createElement('div');
  camGrid.className = 'sp-chip-grid';
  const camButtons = new Map<string, HTMLButtonElement>();
  for (const preset of CAMERA_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn${preset.id === activePreset ? ' is-active' : ''}`;
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      setActivePreset(preset.id);
      callbacks.onSelectPreset(preset.id);
    });
    camButtons.set(preset.id, btn);
    camGrid.appendChild(btn);
  }
  camSec.appendChild(camGrid);

  // Section 2: Solar Time Slider + 4 Quick Slots
  const timeSec = mkSection('成都时段与光照');
  const timeRow = document.createElement('div');
  timeRow.className = 'sp-time-row';
  const timeText = document.createElement('span');
  timeText.className = 'time-readout';
  timeText.textContent = formatTimeHHMM(initialHours);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'time-slider sp-full-slider';
  slider.min = '5.5';
  slider.max = '23.0';
  slider.step = '0.05';
  slider.value = String(initialHours);
  slider.addEventListener('input', () => {
    const h = parseFloat(slider.value);
    timeText.textContent = formatTimeHHMM(h);
    syncTimePresetActive(h);
    callbacks.onTimeChange(h);
  });
  timeRow.append(timeText, slider);

  const slotRow = document.createElement('div');
  slotRow.className = 'sp-row-even';
  const timeButtons = new Map<string, HTMLButtonElement>();
  for (const tp of TIME_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip-btn';
    btn.textContent = tp.label;
    btn.addEventListener('click', () => {
      setHours(tp.hours);
      callbacks.onTimeChange(tp.hours);
    });
    timeButtons.set(tp.id, btn);
    slotRow.appendChild(btn);
  }
  timeSec.append(timeRow, slotRow);

  // Section 3: Basemap + Ink Switch Render Controls
  const mapSec = mkSection('底图与渲染引擎');
  const mapRow = document.createElement('div');
  mapRow.className = 'sp-row-even';
  const mapButtons = new Map<BasemapMode, HTMLButtonElement>();
  for (const bm of BASEMAP_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn${bm.id === initialBasemap ? ' is-active' : ''}`;
    btn.textContent = bm.label;
    btn.addEventListener('click', () => {
      setBasemap(bm.id);
      callbacks.onBasemapChange(bm.id);
    });
    mapButtons.set(bm.id, btn);
    mapRow.appendChild(btn);
  }
  const swRaytrace = createInkSwitch('实时光追倒影', true, (on) => callbacks.onToggleRaytrace(on));
  const swAtmo = createInkSwitch('高空大气与丁达尔', atmoSettings.enabled, (on) => {
    atmoSettings.enabled = on;
    emitAtmosphere();
  });
  mapSec.append(mapRow, swRaytrace.el, swAtmo.el);

  // Section 4: Atmosphere 4 Sliders (雾气 / 云朵 / 景深 / 丁达尔) + Reset
  const atmoSec = document.createElement('div');
  atmoSec.className = 'sp-section';
  const atmoHead = document.createElement('div');
  atmoHead.className = 'sp-head sp-head-split';
  const atmoTitle = document.createElement('span');
  atmoTitle.textContent = '氛围微调';
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'atmo-reset';
  resetBtn.textContent = '重置';
  resetBtn.addEventListener('click', () => {
    atmoSettings = { ...DEFAULT_ATMOSPHERE_SETTINGS };
    emitAtmosphere();
  });
  atmoHead.append(atmoTitle, resetBtn);
  atmoSec.appendChild(atmoHead);

  type AtmoSliderKey = 'fogIntensity' | 'cloudIntensity' | 'dofIntensity' | 'tyndallIntensity';
  const sliderSpecs: { key: AtmoSliderKey; label: string }[] = [
    { key: 'fogIntensity', label: '雾气' },
    { key: 'cloudIntensity', label: '云朵' },
    { key: 'dofIntensity', label: '景深' },
    { key: 'tyndallIntensity', label: '丁达尔' },
  ];
  const atmoSliders = new Map<AtmoSliderKey, { input: HTMLInputElement; readout: HTMLSpanElement }>();
  for (const spec of sliderSpecs) {
    const r = document.createElement('label');
    r.className = 'atmo-row';
    const lbl = document.createElement('span');
    lbl.className = 'atmo-label';
    lbl.textContent = spec.label;
    const inp = document.createElement('input');
    inp.type = 'range';
    inp.className = 'time-slider atmo-slider';
    inp.min = '0';
    inp.max = '1.5';
    inp.step = '0.05';
    inp.value = String(atmoSettings[spec.key]);
    const valEl = document.createElement('span');
    valEl.className = 'atmo-val';
    valEl.textContent = `${Math.round(atmoSettings[spec.key] * 100)}%`;
    inp.addEventListener('input', () => {
      atmoSettings[spec.key] = parseFloat(inp.value);
      if (!atmoSettings.enabled) atmoSettings.enabled = true;
      emitAtmosphere();
    });
    atmoSliders.set(spec.key, { input: inp, readout: valEl });
    r.append(lbl, inp, valEl);
    atmoSec.appendChild(r);
  }

  popover.append(camSec, timeSec, mapSec, atmoSec);
  dock.append(row, popover);
  hudRoot.appendChild(dock);

  function setScenePopoverOpen(open: boolean): void {
    scenePopoverOpen = open;
    if (open) setLayerPopoverOpen(false);
    popover.classList.toggle('is-open', open);
    sceneBtn.classList.toggle('is-active', open);
    sceneBtn.setAttribute('aria-expanded', String(open));
  }

  function setLayerPopoverOpen(open: boolean): void {
    layerPopoverOpen = open;
    if (open) setScenePopoverOpen(false);
    layerPop.classList.toggle('is-open', open);
    layerBtn.classList.toggle('is-active', open);
  }

  sceneBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
  sceneBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setScenePopoverOpen(!scenePopoverOpen);
  });

  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (scenePopoverOpen && !sceneBtn.contains(t) && !popover.contains(t)) {
      setScenePopoverOpen(false);
    }
    if (layerPopoverOpen && !layerBtn.contains(t) && !layerPop.contains(t)) {
      setLayerPopoverOpen(false);
    }
  });

  function emitAtmosphere(): void {
    syncAtmosphereUI();
    callbacks.onAtmosphereChange({ ...atmoSettings });
  }

  function syncAtmosphereUI(): void {
    swAtmo.setChecked(atmoSettings.enabled);
    for (const spec of sliderSpecs) {
      const pair = atmoSliders.get(spec.key);
      if (!pair) continue;
      const val = atmoSettings[spec.key];
      pair.input.value = String(val);
      pair.readout.textContent = `${Math.round(val * 100)}%`;
    }
  }

  function syncTimePresetActive(h: number): void {
    for (const tp of TIME_PRESETS) {
      const btn = timeButtons.get(tp.id);
      if (btn) btn.classList.toggle('is-active', Math.abs(h - tp.hours) < 0.28);
    }
  }

  function setActivePreset(presetId: string): void {
    activePreset = presetId;
    for (const [id, btn] of camButtons) {
      btn.classList.toggle('is-active', id === presetId);
    }
  }

  function setHours(hours: number): void {
    slider.value = String(hours);
    timeText.textContent = formatTimeHHMM(hours);
    syncTimePresetActive(hours);
  }

  function setBasemap(mode: BasemapMode): void {
    for (const [id, btn] of mapButtons) {
      btn.classList.toggle('is-active', id === mode);
    }
  }

  function setRaytrace(enabled: boolean): void {
    swRaytrace.setChecked(enabled);
  }

  function setAtmosphere(settings: AtmosphereSettings): void {
    atmoSettings = { ...settings };
    syncAtmosphereUI();
  }

  function setDarkTheme(dark: boolean): void {
    document.body.classList.toggle('theme-dark', dark);
  }

  function setPureMode(pure: boolean): void {
    pureMode = pure;
    pureBtn.classList.toggle('is-active', pure);
    pureBtn.textContent = pure ? '大屏' : '纯享';
    document.body.classList.toggle('is-rails-collapsed', pure);
  }

  function setSpeed(next: number): void {
    speedTabs.setActive(String(next));
  }

  function setBearing(bearingDeg: number): void {
    compassSvg.style.transform = `rotate(${(-bearingDeg).toFixed(1)}deg)`;
  }

  function setIs3D(is3D: boolean): void {
    const txt = dimBtn.querySelector('.mt-text');
    if (txt) txt.textContent = is3D ? '3D' : '2D';
    dimBtn.classList.toggle('is-active', is3D);
  }

  // Unified collision-avoiding screen-space pools for Landmarks + Drone Callsign Tags
  const LABEL_PRIORITY: Record<string, number> = {
    bookstore: 1,
    unicorn_island: 2,
    silicon_cube: 3,
    jingrong_towers: 4,
    zhongjian_hq: 5,
    planning_hall: 6,
    roadshow_pier: 7,
    beach_pavilion: 8,
  };
  interface TagPoolEntry {
    el: HTMLButtonElement;
    subEl?: HTMLSpanElement;
    width: number;
    lastX: number;
    lastY: number;
    lastVis: boolean;
    lastText?: string;
    lastSel?: boolean;
  }
  const landmarkPool = new Map<string, TagPoolEntry>();
  const droneTagPool = new Map<string, TagPoolEntry>();
  // Flat reusable AABB buffer [x0, y0, x1, y1, ...] (zero per-frame array allocations!)
  const placedBoxes = new Float32Array(256);
  let placedCount = 0;
  const orderedLabelsBuf: ProjectedLabel[] = [];
  const sortedTagsBuf: ProjectedDroneTag[] = [];
  const NUDGE = [0, -24, 24, -46, 46];
  const boundsBuf: [number, number, number, number] = [0, 0, 0, 0];

  let cachedVW = window.innerWidth;
  let cachedVH = window.innerHeight;
  window.addEventListener(
    'resize',
    () => {
      cachedVW = window.innerWidth;
      cachedVH = window.innerHeight;
    },
    { passive: true },
  );

  function safeBounds(): [number, number, number, number] {
    const vw = cachedVW;
    const vh = cachedVH;
    const railsOpen = !pureMode && !uiHidden && vw >= 1060;
    const padL = railsOpen ? 348 : 14;
    const padR = railsOpen ? 392 : 60;
    const padTop = uiHidden ? 10 : pureMode ? 72 : 132;
    const padBot = uiHidden ? 10 : 66;
    boundsBuf[0] = padL;
    boundsBuf[1] = padTop;
    boundsBuf[2] = vw - padR;
    boundsBuf[3] = vh - padBot;
    return boundsBuf;
  }

  function tryPlaceBox(x0: number, y0: number, x1: number, y1: number): boolean {
    const limit = placedCount * 4;
    for (let i = 0; i < limit; i += 4) {
      if (
        x0 < placedBoxes[i + 2] &&
        x1 > placedBoxes[i] &&
        y0 < placedBoxes[i + 3] &&
        y1 > placedBoxes[i + 1]
      ) {
        return false;
      }
    }
    if (limit + 3 < placedBoxes.length) {
      placedBoxes[limit] = x0;
      placedBoxes[limit + 1] = y0;
      placedBoxes[limit + 2] = x1;
      placedBoxes[limit + 3] = y1;
      placedCount += 1;
    }
    return true;
  }

  const compareLabelPriority = (a: ProjectedLabel, b: ProjectedLabel) =>
    (LABEL_PRIORITY[a.id] ?? 99) - (LABEL_PRIORITY[b.id] ?? 99);

  const compareDronePriority = (a: ProjectedDroneTag, b: ProjectedDroneTag) => {
    const pa = (a.missionKind === 'rogue' ? 2 : 0) + (a.selected ? 1 : 0);
    const pb = (b.missionKind === 'rogue' ? 2 : 0) + (b.selected ? 1 : 0);
    return pb - pa;
  };

  function updateLabels(labels: ProjectedLabel[]): void {
    placedCount = 0;
    const bounds = safeBounds();
    const minX = bounds[0], minY = bounds[1], maxX = bounds[2], maxY = bounds[3];
    if (orderedLabelsBuf.length !== labels.length) {
      orderedLabelsBuf.length = labels.length;
      for (let i = 0; i < labels.length; i++) orderedLabelsBuf[i] = labels[i];
      orderedLabelsBuf.sort(compareLabelPriority);
    }

    for (let i = 0; i < orderedLabelsBuf.length; i++) {
      const item = orderedLabelsBuf[i];
      let entry = landmarkPool.get(item.id);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'landmark-tag';
        el.style.display = 'none';
        el.textContent = item.name;
        el.addEventListener('click', () => {
          setActivePreset(item.presetId);
          callbacks.onSelectPreset(item.presetId);
        });
        labelsLayer.appendChild(el);
        entry = {
          el,
          width: Math.round(item.name.length * 11.2 + 26),
          lastX: Number.NaN,
          lastY: Number.NaN,
          lastVis: false,
        };
        landmarkPool.set(item.id, entry);
      }

      let show = false;
      let finalY = item.y;
      if (labelsVisible && !uiHidden && item.visible) {
        const halfW = entry.width * 0.5 + 4;
        for (let n = 0; n < NUDGE.length; n++) {
          const cy = item.y + NUDGE[n];
          const x0 = item.x - halfW;
          const x1 = item.x + halfW;
          const y0 = cy - 24;
          const y1 = cy + 2;
          if (x0 < minX || x1 > maxX || y0 < minY || y1 > maxY) continue;
          if (tryPlaceBox(x0, y0, x1, y1)) {
            finalY = cy;
            show = true;
            break;
          }
        }
      }

      if (show !== entry.lastVis) {
        entry.el.style.display = show ? 'inline-flex' : 'none';
        entry.lastVis = show;
      }
      if (
        show &&
        (!Number.isFinite(entry.lastX) ||
          Math.abs(item.x - entry.lastX) > 0.35 ||
          Math.abs(finalY - entry.lastY) > 0.35)
      ) {
        entry.el.style.transform = `translate3d(${item.x.toFixed(1)}px, ${finalY.toFixed(1)}px, 0) translate(-50%, -100%)`;
        entry.lastX = item.x;
        entry.lastY = finalY;
      }
    }
  }

  function updateDroneTags(tags: ProjectedDroneTag[]): void {
    const bounds = safeBounds();
    const minX = bounds[0], minY = bounds[1], maxX = bounds[2], maxY = bounds[3];
    sortedTagsBuf.length = tags.length;
    for (let i = 0; i < tags.length; i++) sortedTagsBuf[i] = tags[i];
    sortedTagsBuf.sort(compareDronePriority);

    for (let i = 0; i < sortedTagsBuf.length; i++) {
      const tag = sortedTagsBuf[i];
      let entry = droneTagPool.get(tag.id);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = `drone-tag${tag.missionKind === 'rogue' ? ' is-rogue' : ''}`;
        el.style.display = 'none';
        el.style.setProperty('--drone-accent', tag.colorHex);
        const dot = document.createElement('span');
        dot.className = 'drone-tag-dot';
        const code = document.createElement('span');
        code.className = 'drone-tag-code';
        code.textContent = tag.callsign;
        const alt = document.createElement('span');
        alt.className = 'drone-tag-alt';
        el.append(dot, code, alt);
        el.addEventListener('click', () => callbacks.onClickDroneTag(tag.id));
        labelsLayer.appendChild(el);
        entry = {
          el,
          subEl: alt,
          width: 88,
          lastX: Number.NaN,
          lastY: Number.NaN,
          lastVis: false,
        };
        droneTagPool.set(tag.id, entry);
      }

      let show = false;
      let finalY = tag.y;
      if (!uiHidden && droneLayers.droneTags && tag.visible) {
        const halfW = entry.width * 0.5 + 4;
        for (let n = 0; n < NUDGE.length; n++) {
          const cy = tag.y + NUDGE[n];
          const x0 = tag.x - halfW;
          const x1 = tag.x + halfW;
          const y0 = cy - 24;
          const y1 = cy + 2;
          if (x0 < minX || x1 > maxX || y0 < minY || y1 > maxY) continue;
          if (tryPlaceBox(x0, y0, x1, y1)) {
            finalY = cy;
            show = true;
            break;
          }
        }
      }

      if (show !== entry.lastVis) {
        entry.el.style.display = show ? 'inline-flex' : 'none';
        entry.lastVis = show;
      }
      if (!show) continue;

      const altStr = `${tag.altitudeM}m`;
      if (altStr !== entry.lastText && entry.subEl) {
        entry.subEl.textContent = altStr;
        entry.lastText = altStr;
      }
      if (tag.selected !== entry.lastSel) {
        entry.el.classList.toggle('is-selected', tag.selected);
        entry.lastSel = tag.selected;
      }
      if (
        !Number.isFinite(entry.lastX) ||
        Math.abs(tag.x - entry.lastX) > 0.35 ||
        Math.abs(finalY - entry.lastY) > 0.35
      ) {
        entry.el.style.transform = `translate3d(${tag.x.toFixed(1)}px, ${finalY.toFixed(1)}px, 0) translate(-50%, -100%)`;
        entry.lastX = tag.x;
        entry.lastY = finalY;
      }
    }
  }

  function toggleHidden(): void {
    uiHidden = !uiHidden;
    if (uiHidden) {
      setScenePopoverOpen(false);
      setLayerPopoverOpen(false);
    }
    hudRoot.classList.toggle('is-hidden', uiHidden);
    labelsLayer.classList.toggle('is-hidden', uiHidden);
    document.body.classList.toggle('ui-all-hidden', uiHidden);
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (scenePopoverOpen) setScenePopoverOpen(false);
      else if (layerPopoverOpen) setLayerPopoverOpen(false);
      else callbacks.onEscapeClear();
      return;
    }
    if (
      e.key.toLowerCase() === 'h' &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      document.activeElement?.tagName !== 'INPUT'
    ) {
      toggleHidden();
    }
  });

  syncTimePresetActive(initialHours);
  syncAtmosphereUI();
  setIs3D(true);

  return {
    setActivePreset,
    setHours,
    setBasemap,
    setRaytrace,
    setAtmosphere,
    setDarkTheme,
    setPureMode,
    setSpeed,
    setBearing,
    setIs3D,
    updateLabels,
    updateDroneTags,
    toggleHidden,
  };
}
