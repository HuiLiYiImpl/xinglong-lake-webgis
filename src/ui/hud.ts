import { CAMERA_PRESETS } from '../geo/landmarks';
import type { BasemapMode } from '../geo/types';
import { formatTimeHHMM } from '../lighting/solar';
import type { ProjectedLabel } from '../scene/XinglongLayer';

export interface HudCallbacks {
  onSelectPreset: (presetId: string) => void;
  onTimeChange: (hours: number) => void;
  onBasemapChange: (mode: BasemapMode) => void;
  onToggleRaytrace: (enabled: boolean) => void;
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

  fxWrap.append(raytraceBtn, labelBtn);
  rowControls.append(timeWrap, sep1, slotWrap, sep2, mapWrap, sep3, fxWrap);
  dock.append(rowCameras, rowControls);
  hudRoot.appendChild(dock);

  // Label DOM element pool
  const labelEls = new Map<string, HTMLButtonElement>();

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

  function setDarkTheme(dark: boolean): void {
    document.body.classList.toggle('theme-dark', dark);
  }

  function updateLabels(labels: ProjectedLabel[]): void {
    if (!labelsVisible || uiHidden) return;
    for (const item of labels) {
      let el = labelEls.get(item.id);
      if (!el) {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'landmark-tag';
        el.textContent = item.name;
        el.addEventListener('click', () => {
          setActivePreset(item.presetId);
          callbacks.onSelectPreset(item.presetId);
        });
        labelEls.set(item.id, el);
        labelsLayer.appendChild(el);
      }
      if (item.visible) {
        el.style.display = 'inline-flex';
        el.style.transform = `translate3d(${item.x.toFixed(1)}px, ${item.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
      } else {
        el.style.display = 'none';
      }
    }
  }

  function toggleHidden(): void {
    uiHidden = !uiHidden;
    hudRoot.classList.toggle('is-hidden', uiHidden);
    labelsLayer.classList.toggle('is-hidden', uiHidden || !labelsVisible);
  }

  // 'H' shortcut hides / restores all UI cleanly
  window.addEventListener('keydown', (e) => {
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

  return {
    setActivePreset,
    setHours,
    setBasemap,
    setRaytrace,
    setDarkTheme,
    updateLabels,
    toggleHidden,
  };
}
