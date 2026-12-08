/**
 * Tactile UI micro-interaction primitives inspired by guanmo-ai/ui-moments:
 * - Odometer rolling numerals (mechanical digit drums)
 * - Leaf Tabs (spring-sliding capsule indicator)
 * - Ink Switch (elastic pill toggle)
 * - Precision monochrome-first SVG gauges (Tide Ring, Detent Dial, Mini Spark, 7D Bars, Airframe Donut)
 */

export interface OdometerHandle {
  el: HTMLSpanElement;
  setValue: (next: string) => void;
}

export function createOdometer(initialValue: string): OdometerHandle {
  const el = document.createElement('span');
  el.className = 'uav-odometer';
  let current = '';

  function setValue(next: string): void {
    if (next === current) return;
    const prev = current;
    current = next;

    // Rebuild slots cleanly only when string shape/length changes
    if (prev.length !== next.length || el.children.length !== next.length) {
      el.innerHTML = '';
      for (let i = 0; i < next.length; i++) {
        const ch = next[i];
        if (ch >= '0' && ch <= '9') {
          const slot = document.createElement('span');
          slot.className = 'odo-slot';
          const rail = document.createElement('span');
          rail.className = 'odo-rail';
          rail.textContent = '0\n1\n2\n3\n4\n5\n6\n7\n8\n9';
          rail.style.transform = `translate3d(0, -${Number(ch) * 10}%, 0)`;
          slot.appendChild(rail);
          el.appendChild(slot);
        } else {
          const sep = document.createElement('span');
          sep.className = 'odo-sep';
          sep.textContent = ch;
          el.appendChild(sep);
        }
      }
      return;
    }

    for (let i = 0; i < next.length; i++) {
      const ch = next[i];
      const child = el.children[i] as HTMLElement | undefined;
      if (!child) continue;
      if (ch >= '0' && ch <= '9' && child.classList.contains('odo-slot')) {
        const rail = child.firstElementChild as HTMLElement | null;
        if (rail) rail.style.transform = `translate3d(0, -${Number(ch) * 10}%, 0)`;
      } else {
        child.textContent = ch;
      }
    }
  }

  setValue(initialValue);
  return { el, setValue };
}

export interface LeafTabsHandle {
  el: HTMLDivElement;
  setActive: (id: string) => void;
  getActive: () => string;
  refresh: () => void;
}

export function createLeafTabs(
  items: { id: string; label: string }[],
  initialId: string,
  onChange: (id: string) => void,
  compact = false,
): LeafTabsHandle {
  let activeId = initialId;
  const el = document.createElement('div');
  el.className = `leaf-tabs${compact ? ' is-compact' : ''}`;
  el.setAttribute('role', 'tablist');

  const indicator = document.createElement('span');
  indicator.className = 'leaf-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  el.appendChild(indicator);

  const buttons = new Map<string, HTMLButtonElement>();

  function syncIndicator(): void {
    const btn = buttons.get(activeId);
    if (!btn) return;
    const w = btn.offsetWidth;
    const x = btn.offsetLeft;
    if (w > 0) {
      indicator.style.width = `${w}px`;
      indicator.style.transform = `translate3d(${x}px, 0, 0)`;
      indicator.style.opacity = '1';
    }
  }

  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `leaf-tab${item.id === activeId ? ' is-active' : ''}`;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(item.id === activeId));
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      if (item.id === activeId) return;
      setActive(item.id);
      onChange(item.id);
    });
    buttons.set(item.id, btn);
    el.appendChild(btn);
  }

  function setActive(id: string): void {
    if (!buttons.has(id)) return;
    activeId = id;
    for (const [k, b] of buttons) {
      const on = k === id;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    }
    requestAnimationFrame(syncIndicator);
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => syncIndicator());
    ro.observe(el);
  }
  requestAnimationFrame(syncIndicator);
  void document.fonts?.ready.then(() => requestAnimationFrame(syncIndicator));

  return {
    el,
    setActive,
    getActive: () => activeId,
    refresh: () => requestAnimationFrame(syncIndicator),
  };
}

export interface InkSwitchHandle {
  el: HTMLLabelElement;
  setChecked: (checked: boolean) => void;
}

export function createInkSwitch(
  label: string,
  initialChecked: boolean,
  onChange: (checked: boolean) => void,
): InkSwitchHandle {
  let checked = initialChecked;
  const el = document.createElement('label');
  el.className = 'ink-switch-row';

  const txt = document.createElement('span');
  txt.className = 'ink-switch-label';
  txt.textContent = label;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `ink-switch${checked ? ' is-on' : ''}`;
  btn.setAttribute('role', 'switch');
  btn.setAttribute('aria-checked', String(checked));
  btn.innerHTML = `<span class="ink-thumb"></span>`;

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    checked = !checked;
    setChecked(checked);
    onChange(checked);
  });

  function setChecked(next: boolean): void {
    checked = next;
    btn.classList.toggle('is-on', next);
    btn.setAttribute('aria-checked', String(next));
  }

  el.append(txt, btn);
  return { el, setChecked };
}

export function buildMiniSparkSvg(values: number[], gradId: string): string {
  const w = 78;
  const h = 26;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(1, max - min);
  const stepX = w / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => {
    const x = i * stepX;
    const y = h - 3 - ((v - min) / span) * (h - 7);
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;
  const [lx, ly] = pts[pts.length - 1];
  return `<svg class="mini-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--c-fg)" stop-opacity="0.22" />
        <stop offset="100%" stop-color="var(--c-fg)" stop-opacity="0.01" />
      </linearGradient>
    </defs>
    <path d="${area}" fill="url(#${gradId})" />
    <path d="${line}" fill="none" stroke="var(--c-fg)" stroke-opacity="0.72" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
    <circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="2.1" fill="var(--c-fg)" />
  </svg>`;
}

export function buildTideRingSvg(pct: number, centerSub: string): string {
  const r = 34;
  const circ = 2 * Math.PI * r;
  const clamped = Math.max(0, Math.min(100, pct));
  const dash = ((100 - clamped) / 100) * circ;
  const ticks: string[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r0 = 40;
    const r1 = i % 6 === 0 ? 44 : 42.5;
    ticks.push(
      `<line x1="${(48 + Math.cos(a) * r0).toFixed(1)}" y1="${(48 + Math.sin(a) * r0).toFixed(1)}" x2="${(48 + Math.cos(a) * r1).toFixed(1)}" y2="${(48 + Math.sin(a) * r1).toFixed(1)}" class="tide-tick" />`,
    );
  }
  return `<svg class="tide-ring" viewBox="0 0 96 96" aria-hidden="true">
    <g>${ticks.join('')}</g>
    <circle cx="48" cy="48" r="${r}" class="tide-track" />
    <circle cx="48" cy="48" r="${r}" class="tide-arc" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${dash.toFixed(1)}" transform="rotate(-90 48 48)" />
    <text x="48" y="47" text-anchor="middle" class="tide-pct">${clamped}%</text>
    <text x="48" y="60" text-anchor="middle" class="tide-sub">${centerSub}</text>
  </svg>`;
}

export function buildPlanTrend7dSvg(
  days: { label: string; planned: number; executed: number }[],
): string {
  const w = 302;
  const h = 132;
  const padL = 22;
  const padR = 6;
  const padT = 15;
  const padB = 18;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const maxVal = Math.max(...days.map((d) => Math.max(d.planned, d.executed)), 10);
  const ceilMax = Math.ceil(maxVal / 10) * 10;
  const colW = innerW / days.length;

  const gridLines = [0, 0.5, 1]
    .map((f) => {
      const y = padT + innerH * (1 - f);
      const val = Math.round(ceilMax * f);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" class="bar-grid" />
        <text x="${padL - 4}" y="${(y + 3).toFixed(1)}" text-anchor="end" class="bar-tick">${val}</text>`;
    })
    .join('');

  const bars = days
    .map((d, i) => {
      const cx = padL + i * colW + colW * 0.5;
      const hP = (d.planned / ceilMax) * innerH;
      const hE = (d.executed / ceilMax) * innerH;
      const yP = padT + innerH - hP;
      const yE = padT + innerH - hE;
      const labelY = Math.max(9, Math.min(yP, yE) - 3);
      return `<g class="bar-col">
        <title>${d.label}：计划 ${d.planned} 架 / 执行 ${d.executed} 架</title>
        <rect x="${(cx - 11.2).toFixed(1)}" y="${yP.toFixed(1)}" width="10" height="${hP.toFixed(1)}" rx="2.5" class="bar-planned" />
        <rect x="${(cx + 1.2).toFixed(1)}" y="${yE.toFixed(1)}" width="10" height="${hE.toFixed(1)}" rx="2.5" class="bar-executed" />
        <text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" class="bar-val">${d.executed}</text>
        <text x="${cx.toFixed(1)}" y="${h - 4}" text-anchor="middle" class="bar-tick">${d.label}</text>
      </g>`;
    })
    .join('');

  return `<svg class="trend-bars" viewBox="0 0 ${w} ${h}" role="img" aria-label="7日计划与执行对比柱图">${gridLines}${bars}</svg>`;
}

export function buildAirframeDonutSvg(multi: number, fixed: number, vtol: number): string {
  const total = Math.max(1, multi + fixed + vtol);
  const r = 28;
  const circ = 2 * Math.PI * r;
  const segs = [
    { val: multi, cls: 'af-seg-1' },
    { val: fixed, cls: 'af-seg-2' },
    { val: vtol, cls: 'af-seg-3' },
  ];
  let offset = 0;
  const arcs = segs
    .map((s) => {
      const len = (s.val / total) * circ;
      const gap = len > 4 ? 2.6 : 0;
      const arc = `<circle cx="38" cy="38" r="${r}" class="af-arc ${s.cls}" stroke-dasharray="${Math.max(0, len - gap).toFixed(1)} ${circ.toFixed(1)}" stroke-dashoffset="${(-offset).toFixed(1)}" transform="rotate(-90 38 38)" />`;
      offset += len;
      return arc;
    })
    .join('');

  return `<svg class="af-donut" viewBox="0 0 76 76" aria-hidden="true">
    <circle cx="38" cy="38" r="${r}" class="tide-track" />
    ${arcs}
    <text x="38" y="37" text-anchor="middle" class="af-num">${multi + fixed + vtol}</text>
    <text x="38" y="48" text-anchor="middle" class="af-sub">在飞</text>
  </svg>`;
}

export function buildDetentCompassSvg(headingDeg: number): string {
  const rot = Math.round(headingDeg);
  const ticks: string[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const major = i % 6 === 0;
    const r0 = major ? 20.5 : 22.2;
    const r1 = 25;
    ticks.push(
      `<line x1="${(28 + Math.cos(a) * r0).toFixed(1)}" y1="${(28 + Math.sin(a) * r0).toFixed(1)}" x2="${(28 + Math.cos(a) * r1).toFixed(1)}" y2="${(28 + Math.sin(a) * r1).toFixed(1)}" class="${major ? 'det-tick-major' : 'det-tick'}" />`,
    );
  }
  return `<svg class="uav-compass" viewBox="0 0 56 56" aria-hidden="true">
    <circle cx="28" cy="28" r="25.5" class="cmp-ring" />
    <g>${ticks.join('')}</g>
    <text x="28" y="13" text-anchor="middle" class="cmp-n">N</text>
    <g transform="rotate(${rot} 28 28)" class="cmp-needle">
      <polygon points="28,11 31.4,28 28,24.8 24.6,28" fill="var(--c-fg)" />
      <polygon points="28,45 30.6,29 28,31.4 25.4,29" fill="var(--c-fg-3)" fill-opacity="0.45" />
    </g>
    <circle cx="28" cy="28" r="2.4" fill="var(--c-fg)" />
  </svg>`;
}

export function buildHeatmapSvg(matrix: number[][]): string {
  const rowLabels = ['周一', '周二', '周三', '周四', '周五'];
  const cols = matrix[0]?.length ?? 16;
  const rows = matrix.length;
  const labelW = 24;
  const cell = 12;
  const gap = 3;
  const w = labelW + cols * (cell + gap);
  const h = rows * (cell + gap) + 2;

  const rects: string[] = [];
  for (let r = 0; r < rows; r++) {
    const y = r * (cell + gap) + 1;
    rects.push(
      `<text x="0" y="${y + cell - 2.5}" class="hm-lbl">${rowLabels[r] ?? ''}</text>`,
    );
    for (let c = 0; c < cols; c++) {
      const lvl = Math.max(0, Math.min(4, matrix[r][c] ?? 0));
      const x = labelW + c * (cell + gap);
      const count = lvl === 0 ? 12 : 18 + lvl * 12;
      rects.push(
        `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2.5" class="hm-cell hm-lvl-${lvl}"><title>${rowLabels[r]} · 第${c + 1}周：${count} 架次</title></rect>`,
      );
    }
  }
  return `<svg class="hm-svg" viewBox="0 0 ${w} ${h}" aria-label="近12周每日架次热力图">${rects.join('')}</svg>`;
}

export function buildSemiGaugeSvg(pct: number, subLabel: string): string {
  const cx = 62;
  const cy = 56;
  const r = 42;
  const clamped = Math.max(0, Math.min(100, pct));
  const halfCirc = Math.PI * r;
  const dash = ((100 - clamped) / 100) * halfCirc;

  const ticks: string[] = [];
  for (let i = 0; i <= 16; i++) {
    const a = Math.PI + (i / 16) * Math.PI;
    const major = i % 4 === 0;
    const r0 = major ? 47.5 : 49;
    const r1 = 52;
    ticks.push(
      `<line x1="${(cx + Math.cos(a) * r0).toFixed(1)}" y1="${(cy + Math.sin(a) * r0).toFixed(1)}" x2="${(cx + Math.cos(a) * r1).toFixed(1)}" y2="${(cy + Math.sin(a) * r1).toFixed(1)}" class="${major ? 'det-tick-major' : 'det-tick'}" />`,
    );
  }

  const endAng = Math.PI + (clamped / 100) * Math.PI;
  const dotX = cx + Math.cos(endAng) * r;
  const dotY = cy + Math.sin(endAng) * r;

  return `<svg class="semi-gauge" viewBox="0 0 124 68" aria-hidden="true">
    <defs>
      <linearGradient id="sgArcGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="var(--tone-ok)" />
        <stop offset="68%" stop-color="var(--tone-warn)" />
        <stop offset="100%" stop-color="var(--tone-danger)" />
      </linearGradient>
    </defs>
    <g>${ticks.join('')}</g>
    <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" class="sg-track" />
    <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" class="sg-arc" stroke="url(#sgArcGrad)" stroke-dasharray="${halfCirc.toFixed(1)}" stroke-dashoffset="${dash.toFixed(1)}" />
    <circle cx="${dotX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="3.4" fill="var(--c-fg)" stroke="var(--c-bg)" stroke-width="1.5" />
    <text x="${cx}" y="${cy - 8}" text-anchor="middle" class="sg-val">${clamped.toFixed(1)}%</text>
    <text x="${cx}" y="${cy + 6}" text-anchor="middle" class="sg-sub">${subLabel}</text>
  </svg>`;
}

function catmullPath(pts: [number, number][]): string {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return d;
}

export function buildSmoothAreaSplineSvg(
  dates: string[],
  current: number[],
  baseline: number[],
  gradId: string,
): string {
  const w = 302;
  const h = 76;
  const padL = 24;
  const padR = 8;
  const padT = 9;
  const padB = 15;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;
  const maxVal = Math.max(...current, ...baseline, 10);
  const ceilMax = Math.ceil(maxVal / 10) * 10;
  const stepX = innerW / Math.max(1, dates.length - 1);

  const toPts = (arr: number[]): [number, number][] =>
    arr.map((v, i) => [padL + i * stepX, padT + innerH * (1 - v / ceilMax)]);

  const curPts = toPts(current);
  const basePts = toPts(baseline);
  const curD = catmullPath(curPts);
  const baseD = catmullPath(basePts);
  const areaD = `${curD} L${(padL + innerW).toFixed(1)},${(padT + innerH).toFixed(1)} L${padL},${(padT + innerH).toFixed(1)} Z`;

  const grid = [0, 0.5, 1]
    .map((f) => {
      const y = padT + innerH * (1 - f);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" class="bar-grid" />
        <text x="${padL - 4}" y="${(y + 3).toFixed(1)}" text-anchor="end" class="bar-tick">${Math.round(ceilMax * f)}</text>`;
    })
    .join('');

  const xTicks = dates
    .map((lb, i) =>
      i % 2 === 0
        ? `<text x="${(padL + i * stepX).toFixed(1)}" y="${h - 3}" text-anchor="middle" class="bar-tick">${lb}</text>`
        : '',
    )
    .join('');

  let peakIdx = 0;
  for (let i = 1; i < current.length; i++) if (current[i] > current[peakIdx]) peakIdx = i;

  const nodes = curPts
    .map(([x, y], i) =>
      i === peakIdx
        ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" class="sp-node-halo" /><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" class="sp-node-peak" />`
        : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2" class="sp-node" />`,
    )
    .join('');

  return `<svg class="spline-svg" viewBox="0 0 ${w} ${h}" aria-hidden="true">
    <defs>
      <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--tone-ok)" stop-opacity="0.28" />
        <stop offset="100%" stop-color="var(--tone-ok)" stop-opacity="0.01" />
      </linearGradient>
    </defs>
    ${grid}
    <path d="${areaD}" fill="url(#${gradId})" />
    <path d="${baseD}" class="sp-line-base" />
    <path d="${curD}" class="sp-line-cur" />
    ${nodes}
    ${xTicks}
  </svg>`;
}
