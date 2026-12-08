import { CAMERA_PRESETS } from '../geo/landmarks';
import {
  DEFAULT_ATMOSPHERE_SETTINGS,
  type AtmosphereSettings,
  type BasemapMode,
} from '../geo/types';
import { formatTimeHHMM } from '../lighting/solar';
import type { ProjectedLabel } from '../scene/XinglongLayer';

export interface HudCallbacks {
  onSelectPreset: (presetId: string) => void;
  onTimeChange: (hours: number) => void;
  onBasemapChange: (mode: BasemapMode) => void;
  onToggleRaytrace: (enabled: boolean) => void;
  onAtmosphereChange: (settings: AtmosphereSettings) => void;
  onToggleLabels: (visible: boolean) => void;
}

const TIME_PRESETS = [
  { id: 'day', label: '晴昼', hours: 14.25 },
  { id: 'golden', label: '黄金日落', hours: 18.2 },
  { id: 'blue', label: '蓝调', hours: 19.25 },
  { id: 'night', label: '夜景', hours: 21.25 },
] as const;

const BASEMAP_OPTIONS: { id: BasemapMode; label: string }[] = [
  { id: 'positron', label: '浅白' },
  { id: 'satellite', label: '卫星' },
  { id: 'dark', label: '暗色' },
];

export interface HudController {
  setActivePreset: (presetId: string) => void;
  setHours: (hours: number) => void;
  setBasemap: (mode: BasemapMode) => void;
  setRaytrace: (enabled: boolean) => void;
  setAtmosphere: (settings: AtmosphereSettings) => void;
  setDarkTheme: (dark: boolean) => void;
  updateLabels: (labels: ProjectedLabel[]) => void;
  toggleHidden: () => void;
}

/**
 * Ultra-Pure Minimalist Mode:
 * - Zero metric cards, zero telemetry overlays, zero descriptive paragraphs.
 * - Single adaptive day/night frosted floating mini console at bottom center.
 * - Optional minimalist landmark name tags + 'H' key hides 100% of UI.
 */
export function createMinimalHud(
  hudRoot: HTMLElement,
  labelsLayer: HTMLElement,
  initialHours: number,
  initialBasemap: BasemapMode,
  callbacks: HudCallbacks,
): HudController {
  let labelsVisible = true;
  let raytraceEnabled = true;
  let atmoSettings: AtmosphereSettings = { ...DEFAULT_ATMOSPHERE_SETTINGS };
  let atmoPopoverOpen = false;
  let uiHidden = false;
  let activePreset = 'panorama';
  let activeBasemap: BasemapMode = initialBasemap;

  const dock = document.createElement('div');
  dock.className = 'mini-dock';
  dock.setAttribute('role', 'toolbar');
  dock.setAttribute('aria-label', '兴隆湖视角与光影控台');

  // Row 1: 7 smooth fly-to camera buttons (Panorama + 6 Landmarks)
  const rowCameras = document.createElement('div');
  rowCameras.className = 'dock-row dock-cameras';

  const camButtons = new Map<string, HTMLButtonElement>();
  for (const preset of CAMERA_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-btn${preset.id === activePreset ? ' is-active' : ''}`;
    btn.textContent = preset.label;
    btn.addEventListener('click', () => {
      setActivePreset(preset.id);
      callbacks.onSelectPreset(preset.id);
    });
    camButtons.set(preset.id, btn);
    rowCameras.appendChild(btn);
  }

  // Row 2: Time slider (05:30-23:00) + 4 quick solar slots + Basemap toggle + Labels toggle
  const rowControls = document.createElement('div');
  rowControls.className = 'dock-row dock-controls';

  const timeWrap = document.createElement('div');
  timeWrap.className = 'ctrl-group ctrl-time';

  const timeText = document.createElement('span');
  timeText.className = 'time-readout';
  timeText.textContent = formatTimeHHMM(initialHours);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'time-slider';
  slider.min = '5.5';
  slider.max = '23.0';
  slider.step = '0.05';
  slider.value = String(initialHours);
  slider.setAttribute('aria-label', '成都时间');
  slider.addEventListener('input', () => {
    const h = parseFloat(slider.value);
    timeText.textContent = formatTimeHHMM(h);
    syncTimePresetActive(h);
    callbacks.onTimeChange(h);
  });

  timeWrap.appendChild(timeText);
  timeWrap.appendChild(slider);

  const sep1 = document.createElement('span');
  sep1.className = 'dock-sep';

  const slotWrap = document.createElement('div');
  slotWrap.className = 'ctrl-group';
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
    slotWrap.appendChild(btn);
  }

  const sep2 = document.createElement('span');
  sep2.className = 'dock-sep';

  const mapWrap = document.createElement('div');
  mapWrap.className = 'ctrl-group';
  const mapButtons = new Map<BasemapMode, HTMLButtonElement>();
  for (const bm of BASEMAP_OPTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `chip-btn${bm.id === activeBasemap ? ' is-active' : ''}`;
    btn.textContent = bm.label;
    btn.addEventListener('click', () => {
      setBasemap(bm.id);
      callbacks.onBasemapChange(bm.id);
    });
    mapButtons.set(bm.id, btn);
    mapWrap.appendChild(btn);
  }

  const sep3 = document.createElement('span');
  sep3.className = 'dock-sep';

  const fxWrap = document.createElement('div');
  fxWrap.className = 'ctrl-group';

  const raytraceBtn = document.createElement('button');
  raytraceBtn.type = 'button';
  raytraceBtn.className = 'chip-btn is-active';
  raytraceBtn.textContent = '光追';
  raytraceBtn.title = '切换实时光追画质（3D湖面倒影 · 4096软阴影 · 幕墙高反 · 日落/夜景辉光）';
  raytraceBtn.addEventListener('click', () => {
    raytraceEnabled = !raytraceEnabled;
    raytraceBtn.classList.toggle('is-active', raytraceEnabled);
    callbacks.onToggleRaytrace(raytraceEnabled);
  });

  // Minimalist split-pill Atmosphere toggle + collapsible micro-tuning popover
  const atmoAnchor = document.createElement('div');
  atmoAnchor.className = 'atmo-control';

  const atmoBtn = document.createElement('button');
  atmoBtn.type = 'button';
  atmoBtn.className = 'chip-btn atmo-main is-active';
  atmoBtn.textContent = '氛围';
  atmoBtn.title = '切换电影级大气氛围（高空雾气 · 立体云朵 · 真景深 · 双模丁达尔光束）';

  const atmoCaret = document.createElement('button');
  atmoCaret.type = 'button';
  atmoCaret.className = 'atmo-caret';
  atmoCaret.textContent = '▴';
  atmoCaret.setAttribute('aria-label', '展开大气氛围微调面板');
  atmoCaret.setAttribute('aria-expanded', 'false');
  atmoCaret.title = '展开雾气 / 云朵 / 景深 / 丁达尔微调';

  const atmoPopover = document.createElement('div');
  atmoPopover.className = 'atmo-popover';
  atmoPopover.setAttribute('role', 'dialog');
  atmoPopover.setAttribute('aria-label', '大气氛围微调');

  const popHead = document.createElement('div');
  popHead.className = 'atmo-popover-head';
  const popTitle = document.createElement('span');
  popTitle.className = 'atmo-popover-title';
  popTitle.textContent = '大气氛围';
  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'atmo-reset';
  resetBtn.textContent = '重置';
  popHead.append(popTitle, resetBtn);
  atmoPopover.appendChild(popHead);

  type AtmoSliderKey = 'fogIntensity' | 'cloudIntensity' | 'dofIntensity' | 'tyndallIntensity';
  const sliderSpecs: { key: AtmoSliderKey; label: string }[] = [
    { key: 'fogIntensity', label: '雾气' },
    { key: 'cloudIntensity', label: '云朵' },
    { key: 'dofIntensity', label: '景深' },
    { key: 'tyndallIntensity', label: '丁达尔' },
  ];

  const atmoSliders = new Map<
    AtmoSliderKey,
    { input: HTMLInputElement; readout: HTMLSpanElement }
  >();

  function emitAtmosphere(): void {
    syncAtmosphereUI();
    callbacks.onAtmosphereChange({ ...atmoSettings });
  }

  function syncAtmosphereUI(): void {
    atmoBtn.classList.toggle('is-active', atmoSettings.enabled);
    atmoCaret.classList.toggle('is-active', atmoSettings.enabled);
    for (const spec of sliderSpecs) {
      const pair = atmoSliders.get(spec.key);
      if (!pair) continue;
      const val = atmoSettings[spec.key];
      pair.input.value = String(val);
      pair.readout.textContent = `${Math.round(val * 100)}%`;
    }
  }

  function setAtmoPopoverOpen(open: boolean): void {
    atmoPopoverOpen = open;
    atmoPopover.classList.toggle('is-open', open);
    atmoCaret.classList.toggle('is-open', open);
    atmoCaret.setAttribute('aria-expanded', String(open));
  }

  for (const spec of sliderSpecs) {
    const row = document.createElement('label');
    row.className = 'atmo-row';

    const nameEl = document.createElement('span');
    nameEl.className = 'atmo-label';
    nameEl.textContent = spec.label;

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'time-slider atmo-slider';
    input.min = '0';
    input.max = '1.5';
    input.step = '0.05';
    input.value = String(atmoSettings[spec.key]);

    const readout = document.createElement('span');
    readout.className = 'atmo-val';
    readout.textContent = `${Math.round(atmoSettings[spec.key] * 100)}%`;

    input.addEventListener('input', () => {
      atmoSettings[spec.key] = parseFloat(input.value);
      if (!atmoSettings.enabled) {
        atmoSettings.enabled = true;
      }
      emitAtmosphere();
    });

    atmoSliders.set(spec.key, { input, readout });
    row.append(nameEl, input, readout);
    atmoPopover.appendChild(row);
  }

  atmoBtn.addEventListener('click', () => {
    atmoSettings.enabled = !atmoSettings.enabled;
    emitAtmosphere();
  });

  atmoCaret.addEventListener('click', (e) => {
    e.stopPropagation();
    setAtmoPopoverOpen(!atmoPopoverOpen);
  });

  resetBtn.addEventListener('click', () => {
    atmoSettings = { ...DEFAULT_ATMOSPHERE_SETTINGS };
    emitAtmosphere();
  });

  document.addEventListener('pointerdown', (e) => {
    if (!atmoPopoverOpen) return;
    const target = e.target as Node;
    if (!atmoAnchor.contains(target) && !atmoPopover.contains(target)) {
      setAtmoPopoverOpen(false);
    }
  });

  atmoAnchor.append(atmoBtn, atmoCaret);

  const labelBtn = document.createElement('button');
  labelBtn.type = 'button';
  labelBtn.className = 'chip-btn is-active';
  labelBtn.textContent = '标签';
  labelBtn.title = '切换地标名称标签 (按 H 隐藏全部界面)';
  labelBtn.addEventListener('click', () => {
    labelsVisible = !labelsVisible;
    labelBtn.classList.toggle('is-active', labelsVisible);
    labelsLayer.classList.toggle('is-hidden', !labelsVisible || uiHidden);
    callbacks.onToggleLabels(labelsVisible);
  });

  fxWrap.append(raytraceBtn, atmoAnchor, labelBtn);
  rowControls.append(timeWrap, sep1, slotWrap, sep2, mapWrap, sep3, fxWrap);
  dock.append(rowCameras, rowControls, atmoPopover);
  hudRoot.appendChild(dock);

  // Label DOM element pool with display priority, collision avoidance & zero-thrash DOM caching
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

  interface LabelPoolEntry {
    el: HTMLButtonElement;
    width: number;
    lastX: number;
    lastY: number;
    lastVis: boolean;
  }

  const labelPool = new Map<string, LabelPoolEntry>();
  const placedBoxes: [number, number, number, number][] = [];
  const NUDGE_OFFSETS = [0, -25, 25, -48, 48];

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
    activeBasemap = mode;
    for (const [id, btn] of mapButtons) {
      btn.classList.toggle('is-active', id === mode);
    }
  }

  function setRaytrace(enabled: boolean): void {
    raytraceEnabled = enabled;
    raytraceBtn.classList.toggle('is-active', enabled);
  }

  function setAtmosphere(settings: AtmosphereSettings): void {
    atmoSettings = { ...settings };
    syncAtmosphereUI();
  }

  function setDarkTheme(dark: boolean): void {
    document.body.classList.toggle('theme-dark', dark);
  }

  function updateLabels(labels: ProjectedLabel[]): void {
    if (!labelsVisible || uiHidden) return;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ordered = labels
      .slice()
      .sort((a, b) => (LABEL_PRIORITY[a.id] ?? 99) - (LABEL_PRIORITY[b.id] ?? 99));

    placedBoxes.length = 0;

    for (let i = 0; i < ordered.length; i++) {
      const item = ordered[i];
      let entry = labelPool.get(item.id);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'landmark-tag';
        el.textContent = item.name;
        el.addEventListener('click', () => {
          setActivePreset(item.presetId);
          callbacks.onSelectPreset(item.presetId);
        });
        labelsLayer.appendChild(el);
        entry = {
          el,
          // Tight deterministic pill width estimate avoids forced layout reflows
          width: Math.round(item.name.length * 11.5 + 28),
          lastX: Number.NaN,
          lastY: Number.NaN,
          lastVis: false,
        };
        labelPool.set(item.id, entry);
      }

      let show = false;
      let finalX = item.x;
      let finalY = item.y;

      if (item.visible) {
        const halfW = entry.width * 0.5 + 4;
        const h = 23;
        for (let k = 0; k < NUDGE_OFFSETS.length; k++) {
          const candY = item.y + NUDGE_OFFSETS[k];
          const x0 = finalX - halfW;
          const x1 = finalX + halfW;
          const y0 = candY - h - 3;
          const y1 = candY + 3;

          if (x0 < 8 || x1 > vw - 8 || y0 < 8 || y1 > vh - 86) continue;

          let hit = false;
          for (let j = 0; j < placedBoxes.length; j++) {
            const b = placedBoxes[j];
            if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) {
              hit = true;
              break;
            }
          }
          if (!hit) {
            placedBoxes.push([x0, y0, x1, y1]);
            finalY = candY;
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
          Math.abs(finalX - entry.lastX) > 0.35 ||
          Math.abs(finalY - entry.lastY) > 0.35)
      ) {
        entry.el.style.transform = `translate3d(${finalX.toFixed(1)}px, ${finalY.toFixed(1)}px, 0) translate(-50%, -100%)`;
        entry.lastX = finalX;
        entry.lastY = finalY;
      }
    }
  }

  function toggleHidden(): void {
    uiHidden = !uiHidden;
    if (uiHidden) setAtmoPopoverOpen(false);
    hudRoot.classList.toggle('is-hidden', uiHidden);
    labelsLayer.classList.toggle('is-hidden', uiHidden || !labelsVisible);
  }

  // 'H' shortcut hides / restores all UI cleanly; 'Escape' closes atmosphere popover
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && atmoPopoverOpen) {
      setAtmoPopoverOpen(false);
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

  return {
    setActivePreset,
    setHours,
    setBasemap,
    setRaytrace,
    setAtmosphere,
    setDarkTheme,
    updateLabels,
    toggleHidden,
  };
}
