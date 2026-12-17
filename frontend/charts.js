/* Small dependency-free SVG line charts with dual axes, markers, uncertainty bands and a hover read-out. */
const NS = 'http://www.w3.org/2000/svg';
export const PALETTE = ['#2a5a8a', '#b86a12', '#2b8a7a', '#7a4f8c', '#a8432b', '#5c6b7c'];

function niceStep(span, count) {
  const raw = span / count, mag = Math.pow(10, Math.floor(Math.log10(raw))), e = raw / mag;
  return (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mag;
}
export function niceDomain(min, max, count = 5) {
  if (min === max) { max = min + 1; }
  const step = niceStep(max - min, count);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, ticks = [];
  for (let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}
function logTicks(lo, hi) {
  const out = []; for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) out.push(Math.pow(10, e)); return out;
}
const fmtTick = v => Math.abs(v) >= 10000 ? (v / 1000).toLocaleString('en-US') + 'k' : (+v.toPrecision(6)).toLocaleString('en-US');

/**
 * spec = {
 *   height, xLabel, xLog, xMin, xMax, xFmt(x),
 *   left:  { label, min, max, zero, fmt },
 *   right: { label, min, max, zero, fmt },
 *   series: [{ name, color, axis:'left'|'right', pts:[[x,y]...], dash, fmt, band:[[x,lo,hi]...] }],
 *   marks: [{ x, label, color, dash }],
 *   hlines: [{ y, axis, label }]
 * }
 */
export function chart(el, spec) {
  const W = Math.max(320, Math.round(el.clientWidth || 760)), H = spec.height || 250;
  el._spec = spec;
  const pad = { l: 52, r: spec.right ? 54 : 14, t: 14, b: 38 };
  const pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const all = spec.series.flatMap(s => s.pts);
  if (!all.length) { el.innerHTML = '<p class="note">No data to plot.</p>'; return; }
  const xs = all.map(p => p[0]);
  let xmin = spec.xMin ?? Math.min(...xs), xmax = spec.xMax ?? Math.max(...xs);
  if (spec.xLog) { xmin = Math.max(xmin, 1e-9); }
  const xt = spec.xLog ? logTicks(xmin, xmax) : niceDomain(xmin, xmax, 6).ticks;
  if (!spec.xLog && spec.xMin == null && spec.xMax == null) { xmin = Math.min(xmin, xt[0]); xmax = Math.max(xmax, xt[xt.length - 1]); }
  const X = x => pad.l + (spec.xLog ? (Math.log10(x) - Math.log10(xmin)) / (Math.log10(xmax) - Math.log10(xmin)) : (x - xmin) / (xmax - xmin)) * pw;
  const unX = px => { const f = (px - pad.l) / pw; return spec.xLog ? Math.pow(10, Math.log10(xmin) + f * (Math.log10(xmax) - Math.log10(xmin))) : xmin + f * (xmax - xmin); };

  const axisDomain = (cfg, key) => {
    const ys = spec.series.filter(s => (s.axis || 'left') === key).flatMap(s => [...s.pts.map(p => p[1]), ...(s.band || []).flatMap(b => [b[1], b[2]])]);
    if (!ys.length) return null;
    let lo = cfg.min ?? Math.min(...ys), hi = cfg.max ?? Math.max(...ys);
    if (cfg.zero) lo = Math.min(0, lo);
    const d = niceDomain(lo, hi, 5);
    return { lo: cfg.min ?? d.lo, hi: cfg.max ?? d.hi, ticks: d.ticks.filter(t => t >= (cfg.min ?? d.lo) - 1e-9 && t <= (cfg.max ?? d.hi) + 1e-9) };
  };
  const dom = { left: axisDomain(spec.left || {}, 'left'), right: spec.right ? axisDomain(spec.right, 'right') : null };
  const Y = (v, a) => { const d = dom[a || 'left']; return pad.t + ph - (v - d.lo) / (d.hi - d.lo || 1) * ph; };

  let g = '';
  for (const t of dom.left.ticks) g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(t, 'left')}" y2="${Y(t, 'left')}" stroke="#e1e6eb"/>`;
  for (const t of xt) if (t >= xmin && t <= xmax) g += `<line y1="${pad.t}" y2="${pad.t + ph}" x1="${X(t)}" x2="${X(t)}" stroke="#eef1f4"/>`;
  g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + ph}" y2="${pad.t + ph}" stroke="#aab4c0"/>`;
  const lf = spec.left?.fmt || fmtTick, rf = spec.right?.fmt || fmtTick;
  for (const t of dom.left.ticks) g += `<text x="${pad.l - 8}" y="${Y(t, 'left') + 4}" text-anchor="end" font-size="11.5" fill="#566273">${lf(t)}</text>`;
  if (dom.right) for (const t of dom.right.ticks) g += `<text x="${W - pad.r + 8}" y="${Y(t, 'right') + 4}" font-size="11.5" fill="#566273">${rf(t)}</text>`;
  for (const t of xt) if (t >= xmin && t <= xmax) g += `<text x="${X(t)}" y="${pad.t + ph + 16}" text-anchor="middle" font-size="11.5" fill="#566273">${(spec.xTickFmt || fmtTick)(t)}</text>`;
  if (spec.xLabel) g += `<text x="${pad.l + pw / 2}" y="${H - 6}" text-anchor="middle" font-size="12" fill="#566273">${spec.xLabel}</text>`;
  if (spec.left?.label) g += `<text transform="translate(13 ${pad.t + ph / 2}) rotate(-90)" text-anchor="middle" font-size="12" fill="#566273">${spec.left.label}</text>`;
  if (spec.right?.label) g += `<text transform="translate(${W - 12} ${pad.t + ph / 2}) rotate(90)" text-anchor="middle" font-size="12" fill="#566273">${spec.right.label}</text>`;

  for (const h of spec.hlines || []) {
    const y = Y(h.y, h.axis); g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" stroke="${h.color || '#a8432b'}" stroke-dasharray="5 4"/>` +
      (h.label ? `<text x="${W - pad.r - 4}" y="${y - 5}" text-anchor="end" font-size="11.5" fill="${h.color || '#a8432b'}">${h.label}</text>` : '');
  }
  for (const m of spec.marks || []) {
    if (m.x < xmin || m.x > xmax) continue; const x = X(m.x), c = m.color || '#6b7787';
    g += `<line x1="${x}" x2="${x}" y1="${pad.t}" y2="${pad.t + ph}" stroke="${c}" stroke-dasharray="${m.dash ?? '4 4'}"/>` +
      (m.label ? `<text transform="translate(${x - 5} ${pad.t + 6}) rotate(-90)" text-anchor="end" font-size="11.5" fill="${c}">${m.label}</text>` : '');
  }
  spec.series.forEach((s, i) => {
    s.color = s.color || PALETTE[i % PALETTE.length]; const a = s.axis || 'left';
    if (s.band) g += `<path d="M${s.band.map(b => `${X(b[0])},${Y(b[2], a)}`).join('L')}L${s.band.slice().reverse().map(b => `${X(b[0])},${Y(b[1], a)}`).join('L')}Z" fill="${s.color}" opacity=".16"/>`;
    g += `<path d="M${s.pts.map(p => `${X(p[0]).toFixed(1)},${Y(p[1], a).toFixed(1)}`).join('L')}" fill="none" stroke="${s.color}" stroke-width="2.1" stroke-linejoin="round" ${s.dash ? 'stroke-dasharray="6 4"' : ''}/>`;
  });
  g += `<line class="xh" y1="${pad.t}" y2="${pad.t + ph}" stroke="#2a3340" stroke-width="1" opacity="0"/>`;
  spec.series.forEach((s, i) => { g += `<circle class="hd" data-i="${i}" r="3.8" fill="${s.color}" stroke="#fff" stroke-width="1.5" opacity="0"/>`; });
  g += `<rect class="hit" x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="transparent"/>`;

  const legend = spec.series.length > 1 || spec.legend
    ? `<div class="legend">${spec.series.map(s => `<span class="${s.dash ? 'dash' : ''}" style="--c:${s.color}">${s.name}</span>`).join('')}</div>` : '';
  el.classList.add('chart'); el._w = W;
  el.innerHTML = `${legend}<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${spec.title || 'Chart'}">${g}</svg><div class="tip"></div>`;

  const svg = el.querySelector('svg'), tip = el.querySelector('.tip'), xh = svg.querySelector('.xh'), dots = [...svg.querySelectorAll('.hd')];
  const near = (pts, x) => { let lo = 0, hi = pts.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; pts[m][0] < x ? lo = m : hi = m; } return Math.abs(pts[lo][0] - x) < Math.abs(pts[hi][0] - x) ? pts[lo] : pts[hi]; };
  const hide = () => { tip.style.opacity = 0; xh.setAttribute('opacity', 0); dots.forEach(d => d.setAttribute('opacity', 0)); };
  svg.querySelector('.hit').addEventListener('mousemove', ev => {
    const r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) / r.width * W, x = unX(sx);
    const rows = spec.series.map((s, i) => { const p = near(s.pts, x), a = s.axis || 'left';
      dots[i].setAttribute('cx', X(p[0])); dots[i].setAttribute('cy', Y(p[1], a)); dots[i].setAttribute('opacity', 1);
      return { s, p }; });
    const px = X(rows[0].p[0]); xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('opacity', .35);
    tip.innerHTML = `<b>${(spec.xFmt || fmtTick)(rows[0].p[0])}</b><br>` + rows.map(({ s, p }) => `<i style="--c:${s.color}"></i>${s.name}: ${(s.fmt || fmtTick)(p[1])}`).join('<br>');
    const rel = (px / W) * r.width, tw = tip.offsetWidth;
    tip.style.left = Math.min(r.width - tw - 4, Math.max(4, rel + 14)) + 'px'; tip.style.top = '28px'; tip.style.opacity = 1;
  });
  svg.querySelector('.hit').addEventListener('mouseleave', hide);
}

/* Redraw charts whose container width changed (the SVG is drawn at its real pixel width so text stays legible). */
let _rt;
window.addEventListener('resize', () => { clearTimeout(_rt); _rt = setTimeout(() => {
  document.querySelectorAll('.chart').forEach(el => { if (el._spec && el.isConnected && Math.abs(el.clientWidth - (el._w || 0)) > 8) chart(el, el._spec); });
}, 150); });
