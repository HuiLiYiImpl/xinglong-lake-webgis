import {
  AI_INSPECTION_EVENTS,
  PLAN_TREND_7D,
  SECURITY_POSTURE_METRICS,
  SENSOR_FACILITY_STATS,
  VERTIPORTS,
  VERTIPORT_TELEMETRY,
} from '../drone/scenarios';
import { buildPlanTrend7dSvg } from './moments';

type FocusXZFn = (xz: [number, number], zoom?: number) => void;

export function createPlanTrendCard(): HTMLElement {
  const totalPlanned = PLAN_TREND_7D.reduce((s, d) => s + d.planned, 0);
  const totalExec = PLAN_TREND_7D.reduce((s, d) => s + d.executed, 0);
  const rate = ((totalExec / Math.max(1, totalPlanned)) * 100).toFixed(1);

  const card = document.createElement('section');
  card.className = 'uav-card uav-card-plan';
  card.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>7日计划与执行</span>
      <span class="trend-legend">
        <span><i class="lg-p"></i>计划 <em>${totalPlanned}</em></span>
        <span><i class="lg-e"></i>执行 <em>${totalExec}</em></span>
      </span>
    </div>
    <div class="plan-bars-wrap">
      ${buildPlanTrend7dSvg(PLAN_TREND_7D)}
    </div>
    <div class="hm-foot">
      <span>周履约率 <b>${rate}%</b></span>
      <span>峰值 12-08 · <b>38架</b></span>
    </div>
  `;
  return card;
}

export function createVertiportStatusCard(onFocusXZ: FocusXZFn): HTMLElement {
  const card = document.createElement('section');
  card.className = 'uav-card uav-card-vp';

  const rowsHtml = VERTIPORTS.map((vp) => {
    const tel = VERTIPORT_TELEMETRY[vp.id];
    const tone = tel?.tone ?? 'ok';
    const bat = tel?.batteryPct ?? 95;
    const sorties = tel?.todaySorties ?? 8;
    const statusText = tel?.statusText ?? '在线';
    const tempC = tel?.tempC ?? 18;
    const windMps = tel?.windMps ?? 2.0;
    return `<button type="button" class="vp-row" data-vp-id="${vp.id}" title="${vp.name} · 气温 ${tempC}°C · 风速 ${windMps.toFixed(1)}m/s">
      <span class="vp-left">
        <span class="signal-dot is-${tone}" aria-hidden="true"></span>
        <strong class="vp-name">${vp.shortName}</strong>
        <span class="fr-tag">${vp.occupiedBase}/${vp.bays} 机位</span>
      </span>
      <span class="vp-meta">${sorties}架 · ${bat}%</span>
      <span class="fr-bat" aria-hidden="true"><i style="width:${bat}%"></i></span>
      <span class="fi-state tone-${tone}">${statusText}</span>
    </button>`;
  }).join('');

  const sensorHtml = SENSOR_FACILITY_STATS.map(
    (s) => `<span><i class="dot-ok"></i>${s.label} <b>${s.val}</b></span>`,
  ).join('');

  card.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>起降机巢与感知设施</span>
      <span class="card-sub">4 巢在线</span>
    </div>
    <div class="vp-list">${rowsHtml}</div>
    <div class="ft-strip">${sensorHtml}</div>
  `;

  card.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-vp-id]');
    if (!btn) return;
    const vp = VERTIPORTS.find((v) => v.id === btn.dataset.vpId);
    if (vp) onFocusXZ([vp.x, vp.z], 16.2);
  });

  return card;
}

export function createAiEventsCard(onFocusXZ: FocusXZFn): HTMLElement {
  const card = document.createElement('section');
  card.className = 'uav-card uav-card-ai';

  const rowsHtml = AI_INSPECTION_EVENTS.map(
    (ev) => `<button type="button" class="ai-row" data-ai-id="${ev.id}" title="${ev.category} · ${ev.zone}（置信度 ${ev.confidence}）">
      <span class="ai-left">
        <span class="fr-tag">${ev.category}</span>
        <span class="ai-zone">${ev.zone}</span>
      </span>
      <span class="ai-conf">${ev.confidence} · ${ev.timeText}</span>
      <span class="fi-state tone-${ev.tone}">${ev.statusText}</span>
    </button>`,
  ).join('');

  card.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>AI 巡检识别事件</span>
      <span class="card-sub">今日 28 处 · 96.5%</span>
    </div>
    <div class="ai-list">${rowsHtml}</div>
  `;

  card.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-ai-id]');
    if (!btn) return;
    const ev = AI_INSPECTION_EVENTS.find((item) => item.id === btn.dataset.aiId);
    if (ev) onFocusXZ(ev.focusXZ, 16.0);
  });

  return card;
}

export function createSecurityLogCard(): HTMLElement {
  const card = document.createElement('section');
  card.className = 'uav-card uav-card-sec';

  const kpisHtml = SECURITY_POSTURE_METRICS.kpis
    .map(
      (k) => `<div class="sec-kpi">
      <span>${k.label}</span>
      <b class="tone-${k.tone}">${k.val}</b>
    </div>`,
    )
    .join('');

  const logsHtml = SECURITY_POSTURE_METRICS.logs
    .map(
      (l) => `<div class="sec-log-row" title="${l.time} [${l.tag}] ${l.text}">
      <span class="sec-time">${l.time}</span>
      <span class="fr-tag">${l.tag}</span>
      <span class="sec-text">${l.text}</span>
    </div>`,
    )
    .join('');

  card.innerHTML = `
    <div class="card-head">
      <span class="card-title"><i class="hd-bar"></i>空防反制与调度日志</span>
      <span class="card-sub">UTM 联防在线</span>
    </div>
    <div class="sec-kpi-grid">${kpisHtml}</div>
    <div class="sec-logs">${logsHtml}</div>
    <div class="sec-foot">
      <span><i class="dot-ok"></i>UTM-Link <b>14ms</b></span>
      <span>北斗差分 <b>RTK 锁定</b></span>
    </div>
  `;

  return card;
}
