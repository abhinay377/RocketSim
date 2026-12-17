/* RocketSim frontend: controls, API calls, results and the 3D engine view. */
import { EngineView } from './engine3d.js';
import { chart, PALETTE } from './charts.js';

const $ = id => document.getElementById(id);
const fmt = (x, d = 1) => x == null || Number.isNaN(x) ? '—'
  : Number(x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SCALE_H = 7.2;                                    // km, matches the backend atmosphere
const pAtAlt = km => 101.325 * Math.exp(-km / SCALE_H);

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${path} returned ${r.status}: ${(await r.text()).slice(0, 160)}`);
  return r.json();
}
function setStatus(text, kind = '') {
  const el = $('status'); el.className = 'status ' + kind; el.lastElementChild.textContent = text;
}

/* ------------------------------------------------------------------ controls */
const GROUPS = [
  { id: 'engine', tabs: ['engine', 'ascent', 'ml'], title: t => t === 'ascent' ? 'Stage 1 engine' : 'Engine design', controls: [
    { id: 'propellant', type: 'select', label: 'Propellant' },
    { id: 'pc', label: 'Chamber pressure', min: 50, max: 300, step: 1, value: 150, unit: 'bar', dec: 0 },
    { id: 'of', label: 'Mixture ratio (O/F)', min: 1.8, max: 3.6, step: 0.01, value: 2.6, unit: '', dec: 2 },
    { id: 'eps', label: 'Expansion ratio', min: 5, max: 80, step: 0.5, value: 16, unit: ': 1', dec: 1 },
    { id: 'dt', label: 'Throat diameter', min: 0.10, max: 0.50, step: 0.005, value: 0.20, unit: 'm', dec: 3 },
    { id: 'thr', label: 'Throttle', min: 40, max: 100, step: 1, value: 100, unit: '%', dec: 0 },
  ] },
  { id: 'ambient', tabs: ['engine'], title: () => 'Operating condition', controls: [
    { id: 'pamb', label: 'Ambient pressure', min: 0, max: 110, step: 0.5, value: 101.3, unit: 'kPa', dec: 1 },
    { type: 'chips', target: 'pamb', items: [['Sea level', 101.325], ['5 km', pAtAlt(5)], ['10 km', pAtAlt(10)], ['30 km', pAtAlt(30)], ['Vacuum', 0]] },
  ] },
  { id: 'vehicle', tabs: ['ascent'], title: () => 'Vehicle', controls: [
    { id: 'pay', label: 'Payload', min: 0, max: 60000, step: 100, value: 22800, unit: 'kg', dec: 0 },
    { id: 'd1', label: 'Stage 1 dry mass', min: 5000, max: 60000, step: 100, value: 22000, unit: 'kg', dec: 0 },
    { id: 'p1', label: 'Stage 1 propellant', min: 50000, max: 600000, step: 500, value: 395000, unit: 'kg', dec: 0 },
    { id: 'n1', label: 'Stage 1 engines', min: 1, max: 12, step: 1, value: 9, unit: '', dec: 0 },
    { id: 'd2', label: 'Stage 2 dry mass', min: 500, max: 15000, step: 100, value: 4000, unit: 'kg', dec: 0 },
    { id: 'p2', label: 'Stage 2 propellant', min: 5000, max: 150000, step: 500, value: 92000, unit: 'kg', dec: 0 },
    { id: 's2t', label: 'Stage 2 throat diameter', min: 0.10, max: 0.40, step: 0.005, value: 0.26, unit: 'm', dec: 3 },
  ] },
  { id: 'guidance', tabs: ['ascent'], title: () => 'Pitch program', controls: [
    { id: 'kick', label: 'Vertical rise before pitch-over', min: 4, max: 40, step: 1, value: 14, unit: 's', dec: 0 },
    { id: 'tau', label: 'Pitch-over time constant', min: 40, max: 220, step: 5, value: 120, unit: 's', dec: 0 },
    { id: 'thinf', label: 'Final flight-path angle', min: 0, max: 30, step: 1, value: 0, unit: '°', dec: 0 },
  ] },
  { id: 'site', tabs: ['ascent', 'orbit'], title: () => 'Launch site', controls: [
    { id: 'lat', label: 'Latitude', min: -60, max: 60, step: 0.1, value: 28.5, unit: '°', dec: 1 },
    { id: 'lon', label: 'Longitude', min: -180, max: 180, step: 0.1, value: -80.6, unit: '°', dec: 1, only: 'orbit' },
  ] },
  { id: 'orbit', tabs: ['orbit'], title: () => 'Target orbit', controls: [
    { id: 'inc', label: 'Inclination', min: 0, max: 110, step: 0.1, value: 51.6, unit: '°', dec: 1 },
    { id: 'raan', label: 'Right ascension of node', min: 0, max: 360, step: 0.5, value: 0, unit: '°', dec: 1 },
    { id: 'gmst', label: 'Sidereal time at epoch', min: 0, max: 360, step: 0.5, value: 0, unit: '°', dec: 1 },
    { id: 'alt', label: 'Altitude', min: 160, max: 2000, step: 10, value: 400, unit: 'km', dec: 0 },
    { id: 'hours', label: 'Search period', min: 12, max: 168, step: 6, value: 48, unit: 'h', dec: 0 },
  ] },
  { id: 'parts', tabs: ['parts'], title: () => 'Fleet and duty', controls: [
    { id: 'rth', label: 'Reliability threshold', min: 0.80, max: 0.99, step: 0.01, value: 0.90, unit: '', dec: 2 },
    { id: 'duty', label: 'Operating hours per engine', min: 0, max: 500, step: 1, value: 40, unit: 'h', dec: 0 },
    { id: 'fleet', label: 'Engines in fleet', min: 1, max: 100, step: 1, value: 9, unit: '', dec: 0 },
  ] },
];
const S = {};                                           // current parameter values by control id
const CTL = {};                                         // control metadata by id
const OF_RANGE = {};                                    // per-propellant mixture-ratio slider range
let PROPS = {};

function pct(c, v) { return ((v - c.min) / (c.max - c.min) * 100).toFixed(1) + '%'; }
function setControl(id, v, { silent = false } = {}) {
  const c = CTL[id]; v = Math.min(c.max, Math.max(c.min, +v));
  S[id] = v; $(id).value = v; $(id + '_n').value = v.toFixed(c.dec);
  $(id).style.setProperty('--p', pct(c, v));
  if (!silent) onControl(id);
}
function makeControl(c, group) {
  const wrap = document.createElement('div');
  if (c.type === 'select') {
    wrap.className = 'ctl'; wrap.innerHTML = `<label for="${c.id}">${c.label}</label><select id="${c.id}"></select>`;
    return wrap;
  }
  if (c.type === 'chips') {
    wrap.className = 'chips'; wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-label', 'Ambient presets');
    wrap.innerHTML = c.items.map(([l, v], i) => `<button type="button" class="chip" data-i="${i}" aria-pressed="false">${l}</button>`).join('');
    wrap.addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) setControl(c.target, c.items[+b.dataset.i][1]); });
    return wrap;
  }
  CTL[c.id] = { ...c, group: group.id };
  wrap.className = 'ctl'; if (c.only) wrap.dataset.only = c.only;
  wrap.innerHTML = `<div class="row"><label for="${c.id}">${c.label}</label>
    <span class="num"><input type="number" id="${c.id}_n" step="any" min="${c.min}" max="${c.max}" aria-label="${c.label} value"><i>${c.unit}</i></span></div>
    <input type="range" id="${c.id}" min="${c.min}" max="${c.max}" step="${c.step}" value="${c.value}">`;
  return wrap;
}
function buildControls() {
  const host = $('controls');
  for (const g of GROUPS) {
    const sec = document.createElement('section'); sec.dataset.group = g.id; sec.dataset.for = g.tabs.join(' ');
    sec.innerHTML = `<h3></h3>`; g.controls.forEach(c => sec.appendChild(makeControl(c, g)));
    host.appendChild(sec);
  }
  for (const id in CTL) {
    const c = CTL[id];
    $(id).addEventListener('input', () => setControl(id, $(id).value));
    const n = $(id + '_n');
    n.addEventListener('input', () => { const v = parseFloat(n.value); if (Number.isFinite(v) && v >= c.min && v <= c.max) { S[id] = v; $(id).value = v; $(id).style.setProperty('--p', pct(c, v)); onControl(id); } });
    n.addEventListener('change', () => setControl(id, Number.isFinite(parseFloat(n.value)) ? n.value : S[id]));
    setControl(id, c.value, { silent: true });
  }
}

/* ------------------------------------------------------------------ state, tabs */
const state = { tab: 'engine' };
const last = {};                                        // last data per tab
const stale = { ascent: true, orbit: true, parts: true, ml: true };
let view = null;

function setTab(t) {
  state.tab = t;
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
  document.querySelectorAll('.controls section').forEach(sec => {
    const g = GROUPS.find(x => x.id === sec.dataset.group);
    sec.hidden = !g.tabs.includes(t); sec.firstElementChild.textContent = g.title(t);
    sec.querySelectorAll('.ctl[data-only]').forEach(el => { el.hidden = el.dataset.only !== t; });
  });
  $('stage').className = 'stage ' + (t === 'engine' ? 'mode-engine' : 'mode-other');
  $('results').dataset.view = '';
  if (t === 'engine') { renderEngine(); if (view) { view.resize(); } }
  else if (t === 'ascent') last.ascent && !stale.ascent ? renderAscent(last.ascent) : runAscent();
  else if (t === 'orbit') last.orbit && !stale.orbit ? renderWindows(last.orbit) : runWindows();
  else if (t === 'parts') last.parts && !stale.parts ? renderParts(last.parts) : runParts();
  else if (t === 'ml') runMl();
}
document.querySelectorAll('.tab').forEach((b, i, all) => {
  b.addEventListener('click', () => setTab(b.dataset.tab));
  b.addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const n = all[(i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length]; n.focus(); setTab(n.dataset.tab);
  });
});

const debounced = (fn, ms) => { let h; return (...a) => { clearTimeout(h); h = setTimeout(() => fn(...a), ms); }; };
const scheduleEngine = debounced(() => refreshEngine(), 110);
const scheduleSweep = debounced(() => refreshSweep(), 280);
const scheduleAscent = debounced(() => runAscent(), 380);
const scheduleWindows = debounced(() => runWindows(), 220);
const scheduleParts = debounced(() => runParts(), 120);
const scheduleMl = debounced(() => runMl(), 350);

function onControl(id) {
  const g = CTL[id]?.group;
  if (g === 'engine' || g === 'ambient') {
    if (id === 'propellant') return;
    pushDesign(); scheduleEngine(); scheduleSweep();
    stale.ascent = true; stale.ml = true;
    if (state.tab === 'ascent') scheduleAscent(); if (state.tab === 'ml') scheduleMl();
    document.querySelectorAll('.chip').forEach(b => { const it = GROUPS[1].controls[1].items[+b.dataset.i]; b.setAttribute('aria-pressed', Math.abs(it[1] - S.pamb) < 0.06); });
  } else if (g === 'vehicle') { stale.ascent = true; if (state.tab === 'ascent') scheduleAscent(); }
  else if (g === 'site') { stale.ascent = stale.orbit = true; if (state.tab === 'ascent') scheduleAscent(); if (state.tab === 'orbit') scheduleWindows(); }
  else if (g === 'orbit') { stale.orbit = true; if (state.tab === 'orbit') scheduleWindows(); }
  else if (g === 'parts') { stale.parts = true; if (state.tab === 'parts') scheduleParts(); }
}

/* ------------------------------------------------------------------ engine */
function engineBody() {
  return { propellant: S.propellant, pc_bar: S.pc, of: S.of, eps: S.eps, throat_d_m: S.dt, throttle: S.thr / 100, p_amb_kpa: S.pamb };
}
function designForView() {
  const m = PROPS[S.propellant] || {};
  return { propellant: S.propellant, pc: S.pc, of: S.of, eps: S.eps, dt: S.dt, thr: S.thr / 100, pamb: S.pamb, ofOpt: m.of_opt, ofWidth: m.of_width };
}
function pushDesign() { if (view) view.setDesign(designForView()); }

let seqEngine = 0, seqSweep = 0;
async function refreshEngine() {
  const seq = ++seqEngine;
  try {
    const d = await api('/api/engine', engineBody());
    if (seq !== seqEngine) return;
    last.engine = d; setStatus('Online', 'ok');
    view?.setPerf(d.physics); updateReadout(d.physics); updateCalloutText(d.physics);
    if (state.tab === 'engine') renderEngine();
  } catch (e) { fail(e); }
}
async function refreshSweep() {
  const seq = ++seqSweep;
  try {
    const d = await api('/api/engine-sweep', engineBody());
    if (seq !== seqSweep) return;
    last.sweep = d; if (state.tab === 'engine') renderAltChart();
  } catch (e) { fail(e); }
}
function fail(e) {
  const offline = /Failed to fetch|NetworkError|Load failed/i.test(e.message);
  setStatus(offline ? 'Backend not reachable' : 'Request failed', 'bad');
  const msg = offline ? 'The backend is not running. Start it with <b>uvicorn server:app --port 8000</b> from the backend folder.' : esc(e.message);
  if (!$('results').dataset.view) $('results').innerHTML = `<p class="empty"><b>Something went wrong.</b> ${msg}</p>`;
}

function updateReadout(p) {
  const item = (v, u, l) => `<div><b>${v}<i>${u}</i></b><span>${l}</span></div>`;
  $('readout').innerHTML = item(fmt(p.thrust_sl_kN, 0), 'kN', 'Thrust, sea level') + item(fmt(p.thrust_vac_kN, 0), 'kN', 'Thrust, vacuum') +
    item(fmt(p.isp_vac_s, 0), 's', 'Specific impulse, vacuum') + item(fmt(p.pc_bar, 0), 'bar', 'Chamber pressure') +
    item(fmt(p.chamber_temp_K, 0), 'K', 'Chamber temperature') + item(fmt(p.mdot_kgs, 0), 'kg/s', 'Propellant flow');
}
function updateCalloutText(p) {
  if (!view) return;
  const exitD = 2 * Math.sqrt(p.exit_area_m2 / Math.PI), throatD = 2 * Math.sqrt(p.throat_area_m2 / Math.PI);
  view.setCalloutText({
    head: ['Injector head', `${fmt(p.pc_bar, 0)} bar chamber pressure`],
    chamber: ['Combustion chamber', `${fmt(p.chamber_temp_K, 0)} K at O/F ${fmt(S.of, 2)}`],
    throat: ['Throat', `Ø ${fmt(throatD * 1000, 0)} mm, Mach 1`],
    exit: ['Nozzle exit', `Ø ${fmt(exitD * 1000, 0)} mm, Mach ${fmt(p.exit_mach, 2)}`],
    pump: ['Turbopump', `${fmt(p.mdot_kgs, 0)} kg/s total flow`],
    lox: ['Oxidiser feed line', 'Cryogenic, frost-covered'],
    gimbal: ['Gimbal mount', 'Two-axis actuators'],
  });
  view.updateDynamics();
}

function renderEngine() {
  const R = $('results');
  if (R.dataset.view !== 'engine') {
    R.dataset.view = 'engine';
    R.innerHTML = `<div class="rgrid">
      <section class="block"><h3>Performance</h3><dl class="kv" id="kv"></dl></section>
      <section class="block"><h3>Thrust and specific impulse by altitude</h3><div id="chAlt"></div>
        <p class="note">Same engine at every ambient pressure from sea level to vacuum, using the atmosphere model the ascent simulation uses.</p></section>
      <section class="block"><h3>Nozzle condition</h3><div id="noz"></div><h3 style="margin-top:22px">Surrogate check</h3><div id="sur"></div></section>
    </div>`;
  }
  const d = last.engine; if (!d) { $('kv').innerHTML = '<p class="note">Waiting for the solver…</p>'; return; }
  const p = d.physics, s = d.surrogate;
  const row = (k, v, u) => `<div><dt>${k}</dt><dd>${v}${u ? `<i>${u}</i>` : ''}</dd></div>`;
  const exitD = 2 * Math.sqrt(p.exit_area_m2 / Math.PI);
  $('kv').innerHTML = `<span class="sep">Thrust and efficiency</span>` +
    row('Thrust, vacuum', fmt(p.thrust_vac_kN, 1), 'kN') + row('Thrust, sea level', fmt(p.thrust_sl_kN, 1), 'kN') +
    row('Thrust at ambient pressure', fmt(p.thrust_amb_kN, 1), 'kN') + row('Specific impulse, vacuum', fmt(p.isp_vac_s, 1), 's') +
    row('Specific impulse, sea level', fmt(p.isp_sl_s, 1), 's') +
    `<span class="sep">Flow and combustion</span>` +
    row('Propellant flow', fmt(p.mdot_kgs, 1), 'kg/s') + row('Exhaust velocity', fmt(p.exhaust_velocity_ms, 0), 'm/s') +
    row('Characteristic velocity (c*)', fmt(p.c_star_ms, 0), 'm/s') + row('Chamber temperature', fmt(p.chamber_temp_K, 0), 'K') +
    `<span class="sep">Nozzle</span>` +
    row('Exit Mach number', fmt(p.exit_mach, 2), '') + row('Exit pressure', fmt(p.exit_pressure_bar, 3), 'bar') +
    row('Exit diameter', fmt(exitD, 3), 'm') + row('Exit area', fmt(p.exit_area_m2, 3), 'm²');

  const pamb = S.pamb, pe = p.exit_pressure_bar * 100;      // kPa
  const ratio = pamb > 0.01 ? pe / pamb : Infinity;
  const pos = Number.isFinite(ratio) ? Math.min(1, Math.max(0, (Math.log2(ratio) + 2) / 4)) : 1;
  const text = p.nozzle_state.charAt(0).toUpperCase() + p.nozzle_state.slice(1);
  $('noz').innerHTML = `<p style="margin:0 0 2px">${esc(text)}.</p>
    <div class="ratio" role="img" aria-label="Exit pressure relative to ambient pressure"><i style="left:${(pos * 100).toFixed(1)}%"></i>
      <span style="left:0">Overexpanded</span><span style="left:50%;transform:translateX(-50%)">Matched</span><span style="right:0">Underexpanded</span></div>
    <p class="note" style="margin-top:0">Exit pressure ${fmt(pe, 1)} kPa against ${fmt(pamb, 1)} kPa ambient${Number.isFinite(ratio) ? ` (ratio ${fmt(ratio, 2)})` : ' (vacuum)'}.</p>`;

  if (!s) $('sur').innerHTML = `<p class="note" style="margin-top:0">The surrogate was trained on LOX / RP-1 only. Select that propellant to compare it with the physics model.</p>`;
  else {
    const line = (name, phys, sur, unit) => `<tr><td>${name}</td><td class="n">${fmt(phys, 1)}</td><td class="n">${fmt(sur.surrogate, 1)}</td><td class="n">${fmt(100 * Math.abs(sur.surrogate - phys) / phys, 2)}%</td><td class="n">±${fmt(sur.uncertainty, 2)}</td></tr>`;
    $('sur').innerHTML = `<table><tr><th>Output</th><th class="n">Physics</th><th class="n">Surrogate</th><th class="n">Difference</th><th class="n">Spread</th></tr>` +
      line('Vacuum thrust (kN)', p.thrust_vac_kN, s.thrust_vac_kN) + line('Vacuum Isp (s)', p.isp_vac_s, s.isp_vac_s) + `</table>` +
      (s.in_domain ? '' : `<p class="note warn">This design is outside the training range, so the surrogate is extrapolating.</p>`);
  }
  renderAltChart();
}
function renderAltChart() {
  const el = $('chAlt'); if (!el || !last.sweep) return;
  const pts = last.sweep.points, marks = [];
  if (S.pamb > 0.01) marks.push({ x: Math.max(0, -SCALE_H * Math.log(S.pamb / 101.325)), label: 'Current', color: '#6b7787' });
  chart(el, { title: 'Thrust and Isp by altitude', height: 236, xLabel: 'Altitude (km)', xMin: 0, xMax: 100, left: { label: 'Thrust (kN)', zero: true }, right: { label: 'Isp (s)' },
    series: [{ name: 'Thrust', axis: 'left', pts: pts.map(q => [q.alt_km, q.thrust_kN]), color: PALETTE[0], fmt: v => fmt(v, 1) + ' kN' },
      { name: 'Specific impulse', axis: 'right', pts: pts.map(q => [q.alt_km, q.isp_s]), color: PALETTE[1], fmt: v => fmt(v, 1) + ' s' }],
    marks, xFmt: x => fmt(x, 1) + ' km' });
}

/* ------------------------------------------------------------------ ascent */
function ascentBody() {
  const eng = { propellant: S.propellant, pc_bar: S.pc, of: S.of, eps: S.eps, throat_d_m: S.dt, throttle: S.thr / 100, p_amb_kpa: 101.325 };
  return { payload_kg: S.pay, lat_deg: S.lat, kick_s: S.kick, tau_s: S.tau, theta_inf_deg: S.thinf, stages: [
    { name: 'Stage 1', dry_kg: S.d1, prop_kg: S.p1, engines: Math.round(S.n1), engine: eng, engine_mass_kg: 470 },
    { name: 'Stage 2', dry_kg: S.d2, prop_kg: S.p2, engines: 1, engine: { propellant: 'lox_rp1', pc_bar: 97, of: 2.6, eps: 165, throat_d_m: S.s2t, throttle: 1, p_amb_kpa: 0 }, engine_mass_kg: 470 },
  ] };
}
let seqAscent = 0;
async function runAscent() {
  const seq = ++seqAscent; setStatus('Simulating ascent', 'busy');
  try {
    const r = await api('/api/ascent', ascentBody());
    if (seq !== seqAscent) return;
    last.ascent = r; stale.ascent = false; setStatus('Online', 'ok');
    if (state.tab === 'ascent') renderAscent(r);
  } catch (e) { fail(e); }
}
const STATUS_TEXT = { orbit: ['Orbit reached', 'ok'], suborbital: ['Suborbital', 'warn'], crashed: ['Vehicle lost before burnout', 'warn'], burnout: ['Burnout', 'amber'], running: ['Time limit reached', 'amber'] };
function stat(label, v, u = '') { return `<div><dt>${label}</dt><dd>${v}${u ? `<i>${u}</i>` : ''}</dd></div>`; }
function renderAscent(r) {
  const R = $('results'); R.dataset.view = 'ascent';
  const [stxt, scls] = STATUS_TEXT[r.status] || [r.status, 'amber'], o = r.orbit;
  const s = r.series;
  R.innerHTML = `<div class="status-line"><h3>Ascent result</h3><span class="pill ${scls}">${stxt}</span>
      <span class="note" style="margin:0">Planar ascent integrated with fourth-order Runge–Kutta, to main engine cutoff.</span></div>
    <dl class="stats">${stat('Liftoff mass', fmt(r.liftoff_mass_kg / 1000, 1), 't')}${stat('Thrust-to-weight', fmt(r.twr_liftoff, 2))}${stat('Ideal delta-v', fmt(r.ideal_dv_ms / 1000, 2), 'km/s')}
      ${stat('Cutoff altitude', fmt(r.meco.alt_km, 1), 'km')}${stat('Cutoff speed', fmt(r.meco.speed_ms / 1000, 2), 'km/s')}${stat('Maximum dynamic pressure', fmt(r.max_q.q_kPa, 1), 'kPa')}</dl>
    ${o ? `<dl class="stats">${stat('Perigee', fmt(o.perigee_km, 0), 'km')}${stat('Apogee', fmt(o.apogee_km, 0), 'km')}${stat('Period', fmt(o.period_min, 1), 'min')}
      ${r.circularisation_dv_ms != null ? stat('Circularisation burn at apogee', fmt(r.circularisation_dv_ms, 0), 'm/s') : ''}</dl>` : ''}
    <div class="cols2"><div><h4>Altitude and speed</h4><div id="c1"></div></div><div><h4>Dynamic pressure and acceleration</h4><div id="c2"></div></div></div>
    <div class="cols2"><div><h4>Flight path</h4><div id="c3"></div></div>
      <div><h4>Stage events</h4><table><tr><th>Stage</th><th class="n">Burn time</th><th class="n">Cutoff at</th><th class="n">Altitude</th><th class="n">Speed</th></tr>
      ${r.stage_events.map((e, i) => `<tr><td>Stage ${e.stage}</td><td class="n">${fmt(r.stage_burn_times_s[i], 0)} s</td><td class="n">T+${fmt(e.t_s, 0)} s</td><td class="n">${fmt(e.alt_km, 1)} km</td><td class="n">${fmt(e.speed_ms, 0)} m/s</td></tr>`).join('')}</table>
      <p class="note">Stage 1 uses the engine from the left panel. Stage 2 is a single vacuum engine (97 bar, expansion ratio 165) with the throat set on the left. A slower pitch-over keeps a vehicle with low liftoff thrust-to-weight from sinking back into the atmosphere.</p></div></div>`;
  const marks = [...r.stage_events.map(e => ({ x: e.t_s, label: `Stage ${e.stage} cutoff`, color: '#6b7787' })), { x: r.max_q.t_s, label: 'Max-Q', color: '#b86a12', dash: '2 3' }];
  chart($('c1'), { title: 'Altitude and speed', xLabel: 'Time since liftoff (s)', xFmt: x => 'T+' + fmt(x, 0) + ' s', marks, xMin: 0, left: { label: 'Altitude (km)', zero: true }, right: { label: 'Speed (km/s)', zero: true },
    series: [{ name: 'Altitude', axis: 'left', pts: s.map(p => [p.t, p.alt_km]), fmt: v => fmt(v, 1) + ' km' }, { name: 'Speed', axis: 'right', pts: s.map(p => [p.t, p.speed_ms / 1000]), fmt: v => fmt(v, 2) + ' km/s' }] });
  chart($('c2'), { title: 'Dynamic pressure and acceleration', xLabel: 'Time since liftoff (s)', xFmt: x => 'T+' + fmt(x, 0) + ' s', marks, xMin: 0, left: { label: 'Dynamic pressure (kPa)', zero: true }, right: { label: 'Thrust acceleration (g)', zero: true },
    series: [{ name: 'Dynamic pressure', axis: 'left', pts: s.map(p => [p.t, p.q_kPa]), fmt: v => fmt(v, 1) + ' kPa' }, { name: 'Thrust acceleration', axis: 'right', color: PALETTE[2], pts: s.map(p => [p.t, p.thrust_kN * 1000 / (p.mass_kg * 9.80665)]), fmt: v => fmt(v, 2) + ' g' }] });
  chart($('c3'), { title: 'Altitude against downrange distance', xLabel: 'Downrange distance (km)', xFmt: x => fmt(x, 0) + ' km downrange', xMin: 0, left: { label: 'Altitude (km)', zero: true },
    series: [{ name: 'Trajectory', pts: s.map(p => [p.downrange_km, p.alt_km]), fmt: v => fmt(v, 1) + ' km altitude', color: PALETTE[3] }], legend: false, height: 230 });
}

/* ------------------------------------------------------------------ launch windows */
let seqWin = 0;
async function runWindows() {
  const seq = ++seqWin; setStatus('Computing windows', 'busy');
  try {
    const r = await api('/api/launch-windows', { lat_deg: S.lat, lon_deg: S.lon, inc_deg: S.inc, raan_deg: S.raan, gmst0_deg: S.gmst, alt_km: S.alt, hours: S.hours });
    if (seq !== seqWin) return;
    last.orbit = r; stale.orbit = false; setStatus('Online', 'ok');
    if (state.tab === 'orbit') renderWindows(r);
  } catch (e) { fail(e); }
}
function renderWindows(r) {
  const R = $('results'); R.dataset.view = 'orbit';
  if (!r.reachable) { R.innerHTML = `<h3>Launch windows</h3><p class="empty"><b>This orbit cannot be reached directly.</b> ${esc(r.message)} Raise the inclination to at least ${fmt(Math.abs(S.lat), 1)}° or move the launch site toward the equator.</p>`; return; }
  const w = r.windows, hours = S.hours, first = w[0];
  const W = Math.max(480, Math.round($('results').clientWidth - 64)), H = 86, X = h => 20 + h / hours * (W - 40);
  let ticks = ''; const step = hours <= 48 ? 6 : hours <= 96 ? 12 : 24;
  for (let h = 0; h <= hours; h += step) ticks += `<line x1="${X(h)}" x2="${X(h)}" y1="46" y2="54" stroke="#8693a3"/><text x="${X(h)}" y="70" text-anchor="middle" font-size="11.5" fill="#566273">${h} h</text>`;
  const marks = w.map(q => { const c = q.pass === 'ascending' ? PALETTE[0] : PALETTE[1];
    return `<g><title>${q.pass}, opens in ${fmt(q.time_h, 2)} h</title><line x1="${X(q.time_h)}" x2="${X(q.time_h)}" y1="20" y2="50" stroke="${c}" stroke-width="3"/><circle cx="${X(q.time_h)}" cy="18" r="4.5" fill="${c}"/></g>`; }).join('');
  R.innerHTML = `<div class="status-line"><h3>Launch windows</h3><span class="note" style="margin:0">Next ${hours} hours. A window opens when the launch site crosses the target orbital plane.</span></div>
    ${first ? `<dl class="stats">${stat('First window opens in', fmt(first.time_h, 2), 'h')}${stat('Circular orbit speed', fmt(first.required_inertial_speed_ms / 1000, 2), 'km/s')}${stat('Free speed from Earth rotation', fmt(first.earth_rotation_boost_ms, 0), 'm/s')}${stat('Windows found', w.length)}</dl>` : ''}
    <div class="chart" style="margin:14px 0 4px"><div class="legend" style="margin-left:0"><span style="--c:${PALETTE[0]}">Ascending pass (northbound)</span><span style="--c:${PALETTE[1]}">Descending pass (southbound)</span></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Launch window timeline"><line x1="20" x2="${W - 20}" y1="50" y2="50" stroke="#aab4c0"/>${ticks}${marks}</svg></div>
    ${w.length ? `<table style="max-width:880px"><tr><th>Pass</th><th class="n">Opens in</th><th class="n">Inertial azimuth</th><th class="n">Launch azimuth, Earth frame</th></tr>
      ${w.slice(0, 14).map(q => `<tr><td>${q.pass === 'ascending' ? 'Ascending' : 'Descending'}</td><td class="n">${fmt(q.time_h, 2)} h</td><td class="n">${fmt(q.inertial_azimuth_deg, 1)}°</td><td class="n">${fmt(q.earth_azimuth_deg, 1)}°</td></tr>`).join('')}</table>`
      : `<p class="empty">No window falls inside this search period. Extend the search period.</p>`}
    <p class="note">Times assume the site's sidereal position at the epoch you set. The model is two-body geometry, not a precision ephemeris. Each pass recurs once per sidereal day.</p>`;
}

/* ------------------------------------------------------------------ spare parts */
let seqParts = 0;
async function runParts() {
  const seq = ++seqParts;
  try {
    const r = await api('/api/parts', { threshold: S.rth, duty_h: S.duty, engines: Math.round(S.fleet) });
    if (seq !== seqParts) return;
    last.parts = r; stale.parts = false; setStatus('Online', 'ok');
    if (state.tab === 'parts') renderParts(r);
  } catch (e) { fail(e); }
}
const PART_STATUS = { 'replace now': ['Replace now', 'warn'], 'within margin': ['Close to threshold', 'amber'], ok: ['Within life', 'ok'] };
function renderParts(r) {
  const R = $('results'); R.dataset.view = 'parts';
  const rows = r.parts.map(p => { const [t, c] = PART_STATUS[p.status] || [p.status, '']; const rp = 100 * p.reliability_at_duty;
    return `<tr><td>${esc(p.name)}</td><td class="n">${fmt(p.beta, 1)}</td><td class="n">${fmt(p.eta_h, 0)} h</td><td class="n">${fmt(p.replace_at_h, 0)} h</td>
      <td class="n"><span class="rbar"><i style="width:${rp}%"></i></span>${fmt(rp, 1)}%</td><td class="n">${fmt(p.expected_failures_fleet, 2)}</td><td class="n"><b>${p.spares_recommended}</b></td><td class="${c}" style="padding-left:18px">${t}</td></tr>`; }).join('');
  R.innerHTML = `<div class="status-line"><h3>Spare parts</h3><span class="note" style="margin:0">Weibull reliability: ${fmt(r.duty_h, 0)} operating hours per engine, ${r.engines} engines, replacement threshold ${fmt(100 * r.threshold, 0)}%.</span></div>
    <div style="max-width:900px"><h4>Reliability against operating hours</h4><div id="cRel"></div></div>
    <h4>Replacement plan</h4>
    <table><tr><th>Part</th><th class="n">Shape</th><th class="n">Scale</th><th class="n">Replace at</th><th class="n">Reliability at duty</th><th class="n">Fleet failures expected</th><th class="n">Spares</th><th style="padding-left:18px">Status</th></tr>${rows}</table>
    <p class="note">Shape above 1 means wear-out, below 1 means infant mortality. Spares cover the expected fleet failures plus two standard deviations. The Weibull parameters are typical engineering orders of magnitude, not vendor data. Replace them with your own test or field data before procurement.</p>`;
  const pts = p => { const a = []; for (let i = 0; i <= 140; i++) { const t = Math.pow(10, Math.log10(10) + (Math.log10(30000) - 1) * i / 140); a.push([t, 100 * Math.exp(-Math.pow(t / p.eta_h, p.beta))]); } return a; };
  chart($('cRel'), { title: 'Reliability against operating hours', height: 270, xLog: true, xMin: 10, xMax: 30000, xLabel: 'Operating hours (log scale)', xFmt: x => fmt(x, 0) + ' h', left: { label: 'Reliability (%)', min: 0, max: 100, fmt: v => v + '' },
    series: r.parts.map((p, i) => ({ name: p.name, pts: pts(p), color: PALETTE[i % PALETTE.length], fmt: v => fmt(v, 1) + '%' })),
    hlines: [{ y: 100 * r.threshold, axis: 'left', label: `Threshold ${fmt(100 * r.threshold, 0)}%` }], marks: r.duty_h >= 10 ? [{ x: r.duty_h, label: 'Planned duty', color: '#2a3340', dash: '2 3' }] : [] });
}

/* ------------------------------------------------------------------ surrogate */
let seqMl = 0;
async function runMl() {
  const seq = ++seqMl; setStatus('Comparing surrogate', 'busy');
  try {
    const m = await api('/api/ml/metrics');
    let sweep = null;
    if (S.propellant === 'lox_rp1') {
      const xs = []; for (let i = 0; i <= 20; i++) xs.push(50 + i * 12.5);
      const res = await Promise.all(xs.map(pc => api('/api/engine', { ...engineBody(), pc_bar: pc, p_amb_kpa: 0 })));
      sweep = xs.map((pc, i) => ({ pc, p: res[i].physics, s: res[i].surrogate }));
    }
    if (seq !== seqMl) return;
    last.ml = { m, sweep }; stale.ml = false; setStatus('Online', 'ok');
    if (state.tab === 'ml') renderMl(last.ml);
  } catch (e) { fail(e); }
}
const TARGET_NAME = { thrust_vac_kN: 'Vacuum thrust (kN)', isp_vac_s: 'Vacuum specific impulse (s)' };
function renderMl({ m, sweep }) {
  const R = $('results'); R.dataset.view = 'ml';
  const rows = Object.entries(m.metrics).map(([k, v]) => `<tr><td>${TARGET_NAME[k] || k}</td><td class="n">${v.r2.toFixed(5)}</td><td class="n">${fmt(v.mape_pct, 3)}%</td><td class="n">${fmt(v.p95_error_pct, 3)}%</td><td class="n">${fmt(v.mean_uncertainty, 2)}</td></tr>`).join('');
  const bd = m.bounds, B = (k, u = '') => `${bd[k][0]} to ${bd[k][1]}${u}`;
  R.innerHTML = `<div class="status-line"><h3>Surrogate model</h3><span class="note" style="margin:0">A neural network ensemble trained to reproduce the ${esc(m.propellant)} physics model, with a spread that estimates its own uncertainty.</span></div>
    <dl class="stats">${stat('Ensemble members', m.ensemble_size)}${stat('Training designs', fmt(m.n_train, 0))}${stat('Held-out test designs', fmt(m.n_test, 0))}${stat('Training time', fmt(m.train_seconds, 1), 's')}</dl>
    <div class="cols2"><div><h4>Accuracy on held-out designs</h4>
      <table><tr><th>Output</th><th class="n">R²</th><th class="n">Mean error</th><th class="n">95th percentile</th><th class="n">Mean spread</th></tr>${rows}</table>
      <h4>Training range</h4><table><tr><td>Chamber pressure</td><td class="n">${B('pc_bar', ' bar')}</td></tr><tr><td>Mixture ratio</td><td class="n">${B('of')}</td></tr><tr><td>Expansion ratio</td><td class="n">${B('eps')}</td></tr><tr><td>Throat diameter</td><td class="n">${B('throat_d_m', ' m')}</td></tr></table>
      <p class="note">Outside this range the network extrapolates and should not be trusted. The engine panel flags this.</p></div>
      <div id="mlCharts">${sweep ? '<h4>Vacuum thrust across chamber pressure</h4><div id="mlA"></div>' : `<p class="empty"><b>Select LOX / RP-1 to see a live comparison.</b> The surrogate only covers that propellant.</p>`}</div></div>
    ${sweep ? '<div class="cols2"><div><h4>Vacuum specific impulse across chamber pressure</h4><div id="mlB"></div></div><div><p class="note" style="margin-top:34px">Other design parameters are taken from the left panel. The shaded band is two standard deviations of the ensemble, so a wide band marks designs the model is unsure about.</p></div></div>' : ''}`;
  if (!sweep) return;
  const mk = (key, unit, d) => ({ left: { label: unit, zero: true }, height: 230, xLabel: 'Chamber pressure (bar)', xFmt: x => fmt(x, 0) + ' bar',
    series: [{ name: 'Physics model', pts: sweep.map(q => [q.pc, q.p[key]]), color: PALETTE[0], fmt: v => fmt(v, d) },
      { name: 'Surrogate', dash: true, pts: sweep.map(q => [q.pc, q.s[key].surrogate]), color: PALETTE[1], fmt: v => fmt(v, d),
        band: sweep.map(q => [q.pc, q.s[key].surrogate - 2 * q.s[key].uncertainty, q.s[key].surrogate + 2 * q.s[key].uncertainty]) }] });
  chart($('mlA'), { title: 'Vacuum thrust, physics against surrogate', ...mk('thrust_vac_kN', 'Vacuum thrust (kN)', 1) });
  chart($('mlB'), { title: 'Vacuum Isp, physics against surrogate', ...mk('isp_vac_s', 'Vacuum Isp (s)', 1) });
}

/* ------------------------------------------------------------------ propellants, 3D, boot */
function applyPropellant(key) {
  const m = PROPS[key]; if (!m) return;
  const half = 1.5 * m.of_width, lo = Math.max(1.0, +(m.of_opt - half).toFixed(1)), hi = Math.min(8.0, +(m.of_opt + half).toFixed(1));
  Object.assign(CTL.of, { min: lo, max: hi }); $('of').min = lo; $('of').max = hi; $('of_n').min = lo; $('of_n').max = hi;
  S.propellant = key; $('propellant').value = key;
  setControl('of', m.of_opt, { silent: true });
}
function initView() {
  try {
    view = new EngineView($('viewport'), $('viewport'));
    window.rocketsim = { view };                       // handy for debugging in the console
    const opts = { section: true, labels: window.innerWidth >= 760, gimbal: false, rotate: false };
    document.querySelectorAll('#toolbar [data-opt]').forEach(b => b.setAttribute('aria-pressed', opts[b.dataset.opt]));
    view.opts = { ...view.opts, ...opts }; view.overlayRoot.style.display = opts.labels ? '' : 'none';
  } catch (e) {
    console.error(e); view = null;
    const f = $('fallback'); f.hidden = false;
    f.innerHTML = '<p><b>The 3D view could not start.</b><br>Your browser or graphics driver did not provide WebGL 2. The analysis below still works.</p>';
    $('toolbar').hidden = true;
  }
  $('toolbar').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !view) return;
    if (b.dataset.action === 'reset') { view.resetView(); view.frameCamera(true); return; }
    const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); view.setOptions({ [b.dataset.opt]: on });
  });
}

async function boot() {
  buildControls();
  setTab('engine');
  try {
    const list = await api('/api/propellants');
    PROPS = Object.fromEntries(list.map(p => [p.key, p]));
    $('propellant').innerHTML = list.map(p => `<option value="${p.key}">${esc(p.label)}</option>`).join('');
    $('propellant').addEventListener('change', () => { applyPropellant($('propellant').value); pushDesign(); scheduleEngine(); scheduleSweep(); stale.ascent = stale.ml = true;
      if (state.tab === 'ascent') scheduleAscent(); if (state.tab === 'ml') scheduleMl(); });
    applyPropellant(list[0].key);
    initView();
    if (view) { view.setOptions({ section: true, labels: view.opts.labels }); updateCalloutText({ pc_bar: S.pc, chamber_temp_K: 3500, exit_area_m2: Math.PI * Math.pow(S.dt / 2, 2) * S.eps, throat_area_m2: Math.PI * Math.pow(S.dt / 2, 2), exit_mach: 3, mdot_kgs: 0 }); pushDesign(); }
    setStatus('Online', 'ok');
    refreshEngine(); refreshSweep();
  } catch (e) { fail(e); }
}
boot();
