// OBD Dash – browser version. Talks to the display over Web Bluetooth using the
// same GATT protocol as the Android app (see firmware/src/config.h).
// Open with ?demo to try it without a display.
'use strict';

const UUID = n => `7a1e000${n}-3c2b-4d5e-9f10-0b0d0a5e0001`;
const SVC = UUID(1);
const C = { live: UUID(2), cfg: UUID(3), cmd: UUID(4), evt: UUID(5), scan: UUID(6), dtc: UUID(7), ff: UUID(9), info: UUID(8), ota: UUID('a'), cpid: UUID('b'), acts: UUID('c'), mon: UUID('d') };
const STATES = ['No adapter found', 'Searching for adapter', 'Connecting to adapter', 'Starting ELM327',
  'Connected to car', 'Car not answering (ignition off?)', "Can't reach the adapter – is the display in the car?"];
const LY_GEAR = 4, LY_REV = 5;
const DEMO = new URLSearchParams(location.search).has('demo');

const $ = id => document.getElementById(id);
const enc = new TextEncoder(), dec = new TextDecoder();
const clone = o => JSON.parse(JSON.stringify(o));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let dev = null, ch = {}, cfg = null, draft = null, info = {}, values = {}, state = 0, gear = null, gearHint = 0, ev = null;
const extraVals = {};   // "all values" packets: id -> [value, time]
let custom = [];            // custom PIDs on the display
let evtWaiters = [];
const PIDS = {};
function rebuildPids() {
  for (const k of Object.keys(PIDS)) delete PIDS[k];
  for (const p of DATA.pids) PIDS[p.id] = p;
  for (const c of custom)
    PIDS[c.id] = { id: c.id, name: c.n, label: c.l, unit: c.u, qty: 'none', min: c.mn, max: c.mx, warn: c.w ?? null, warnLow: null, dec: c.d, pid: 0, group: 'Your car (custom)' };
}
rebuildPids();

// ------------------------------------------------------------------ helpers
let errTimer;
function showError(msg) {
  const e = $('error');
  e.textContent = msg; e.classList.toggle('hidden', !msg);
  clearTimeout(errTimer);
  if (msg) errTimer = setTimeout(() => e.classList.add('hidden'), 8000);
}
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2800);
}
function convert(p, v, imp) {
  if (!imp || v == null) return v;
  switch (p.qty) {
    case 'speed': case 'dist': return v * 0.621371;
    case 'temp': return v * 9 / 5 + 32;
    case 'press': return v * 0.145038;
  }
  return v;
}
function unitFor(p, imp) {
  if (!imp) return p.unit;
  return { speed: 'mph', temp: '°F', press: 'psi', dist: 'mi' }[p.qty] || p.unit;
}
const fmt = (p, v, imp) => v == null ? '--' : convert(p, v, imp).toFixed(p.dec);
const frac = (p, v) => v == null ? 0 : Math.max(0, Math.min(1, (v - p.min) / (p.max - p.min)));
const isWarn = (p, v) => v != null && ((p.warn != null && v >= p.warn) || (p.warnLow != null && v <= p.warnLow));
const hexColor = n => '#' + n.toString(16).padStart(6, '0');
const gearText = g => g == null || g < 0 ? '–' : g === 0 ? 'N' : String(g);

async function readJson(c) { return JSON.parse(dec.decode(await c.readValue())); }
async function writeJson(c, obj) { await c.writeValueWithResponse(enc.encode(JSON.stringify(obj))); }
const cmd = obj => DEMO ? Promise.resolve() : writeJson(ch.cmd, obj);

function waitEvent(match, ms) {
  return new Promise((resolve, reject) => {
    const w = { match, resolve };
    evtWaiters.push(w);
    setTimeout(() => { evtWaiters = evtWaiters.filter(x => x !== w); reject(new Error('timeout')); }, ms);
  });
}

// ------------------------------------------------------------------ round display preview (mirrors display.cpp)
function revColor(t) {
  const st = [[0, 32, 224, 96], [0.55, 156, 232, 32], [0.72, 255, 208, 0], [0.86, 255, 112, 0], [0.95, 255, 32, 32]];
  if (t <= 0) t = 0;
  for (let i = 1; i < st.length; i++) if (t <= st[i][0]) {
    const u = (t - st[i - 1][0]) / (st[i][0] - st[i - 1][0]);
    return `rgb(${[1, 2, 3].map(k => Math.round(st[i - 1][k] + (st[i][k] - st[i - 1][k]) * u)).join(',')})`;
  }
  return 'rgb(255,32,32)';
}
function drawDash(canvas, c, vals, g, gh) {
  const S = canvas.width, k = S / 240, x = canvas.getContext('2d');
  const pal = DATA.palettes[c.th] || DATA.palettes[0];
  const accent = c.ac ? hexColor(c.ac) : pal.accent;
  x.setTransform(k, 0, 0, k, 0, 0);
  x.clearRect(0, 0, 240, 240);
  x.save(); x.beginPath(); x.arc(120, 120, 120, 0, 7); x.clip();
  x.fillStyle = pal.bg; x.fillRect(0, 0, 240, 240);
  const arc = (r0, r1, a0, a1, col) => {
    if (a1 - a0 < 0.5) return;
    x.beginPath(); x.strokeStyle = col; x.lineWidth = r1 - r0;
    x.arc(120, 120, (r0 + r1) / 2, a0 * Math.PI / 180, a1 * Math.PI / 180); x.stroke();
  };
  const text = (s, tx, ty, size, col, bold) => {
    x.fillStyle = col; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `${bold ? 700 : 400} ${size}px system-ui, sans-serif`; x.fillText(s, tx, ty);
  };
  const revBar = (r0, r1, f, redFrom, segs = 30) => {
    const step = 270 / segs, gap = step * 0.22;
    for (let i = 0; i < segs; i++) {
      const s0 = 135 + i * step, pos = (i + 0.5) / segs, lit = pos <= f + 0.5 / segs;
      arc(r0, r1, s0 + gap / 2, s0 + step - gap / 2, lit ? revColor(pos / redFrom) : pos >= redFrom ? '#401010' : pal.dim);
    }
  };
  const imp = !!c.u, n = DATA.layouts[c.ly]?.slots || 1;
  const sl = [0, 1, 2, 3].map(i => {
    const p = PIDS[(c.p || [])[i]];
    if (!p) return { used: false, label: '', unit: '', text: '--', f: 0, warn: false };
    const v = vals[p.id];
    return { used: true, id: p.id, label: p.label, unit: unitFor(p, imp), text: fmt(p, v, imp), f: frac(p, v), warn: isWarn(p, v), max: p.max };
  });
  const red = c.sl ? c.sl : 6500, rpm = vals['0C'] ?? 0, kmh = vals['0D'] ?? 0;
  const spdTxt = `${Math.round(imp ? kmh * 0.621371 : kmh)} ${imp ? 'mph' : 'km/h'}`;
  switch (c.ly) {
    case 1:
      arc(106, 116, 110, 250, pal.dim); arc(106, 116, 110, 110 + 140 * sl[0].f, sl[0].warn ? pal.warn : accent);
      arc(106, 116, -70, 70, pal.dim); arc(106, 116, 70 - 140 * sl[1].f, 70, sl[1].warn ? pal.warn : pal.accent2);
      text(sl[0].label, 120, 44, 13, pal.dim); text(sl[0].text, 120, 80, 34, pal.fg, 1); text(sl[0].unit, 120, 107, 12, accent);
      text(sl[1].unit, 120, 137, 12, pal.accent2); text(sl[1].text, 120, 165, 34, pal.fg, 1); text(sl[1].label, 120, 200, 13, pal.dim);
      break;
    case 2: {
      const st = [190, 280, 100, 10], cx = [80, 160, 80, 160], cy = [84, 84, 156, 156];
      for (let i = 0; i < 4; i++) {
        const col = sl[i].warn ? pal.warn : i % 2 ? pal.accent2 : accent;
        arc(108, 116, st[i], st[i] + 70, pal.dim); arc(108, 116, st[i], st[i] + 70 * sl[i].f, col);
        if (!sl[i].used) continue;
        text(sl[i].label, cx[i], cy[i] - 24, 11, pal.dim); text(sl[i].text, cx[i], cy[i], 18, pal.fg, 1); text(sl[i].unit, cx[i], cy[i] + 20, 9, col);
      }
      break;
    }
    case 3:
      arc(110, 116, 0, 360, pal.dim); arc(110, 116, 270, 270 + 360 * sl[0].f, sl[0].warn ? pal.warn : accent);
      text(sl[0].label, 120, 66, 13, pal.dim); text(sl[0].text, 120, 120, sl[0].text.length > 4 ? 52 : 70, pal.fg, 1); text(sl[0].unit, 120, 172, 13, accent);
      break;
    case LY_GEAR: {
      const max = c.sl ? c.sl + 1000 : 7000;
      revBar(102, 117, Math.min(1, rpm / max), red / max);
      text(`${Math.round(rpm)} rpm`, 120, 44, 12, pal.dim);
      text(gearText(g ?? 3), 120, 108, 92, gh > 0 ? pal.warn : pal.fg, 1);
      text(spdTxt, 120, 168, 18, pal.accent2, 1);
      if (sl[0].used) text(`${sl[0].label} ${sl[0].text}${sl[0].unit}`, 120, 196, 11, pal.dim);
      break;
    }
    case LY_REV: {
      const max = red + 1000;
      revBar(96, 118, Math.min(1, rpm / max), red / max, 36);
      for (let i = 0; i <= Math.floor(max / 1000); i++) {
        const a = (135 + 270 * i * 1000 / max) * Math.PI / 180;
        text(String(i), 120 + Math.cos(a) * 84, 120 + Math.sin(a) * 84, 9, i * 1000 >= red ? pal.warn : pal.dim);
      }
      text(String(Math.round(rpm)), 120, 108, 40, rpm >= red ? pal.warn : revColor(rpm / red), 1);
      text('RPM', 120, 142, 11, pal.dim);
      if (c.gi) text(gearText(g ?? 3), 120, 66, 24, pal.fg, 1);
      text(spdTxt, 120, 170, 17, pal.accent2, 1);
      if (sl[0].used && sl[0].id !== '0C') text(`${sl[0].label} ${sl[0].text}${sl[0].unit}`, 120, 196, 11, pal.dim);
      break;
    }
    default:
      if (sl[0].id === '0C') revBar(102, 117, sl[0].f, Math.max(0.3, Math.min(1, red / sl[0].max)));
      else { arc(104, 116, 135, 405, pal.dim); arc(104, 116, 135, 135 + 270 * sl[0].f, sl[0].warn ? pal.warn : accent); }
      text(sl[0].label, 120, 62, 13, pal.dim); text(sl[0].text, 120, 112, sl[0].text.length > 4 ? 40 : 48, pal.fg, 1);
      text(sl[0].unit, 120, 150, 13, pal.dim);
      if (n > 1 && sl[1].used) { text(sl[1].label, 120, 178, 9, pal.dim); text(`${sl[1].text} ${sl[1].unit}`, 120, 198, 17, pal.accent2, 1); }
  }
  if (c.gi && c.ly !== LY_GEAR && c.ly !== LY_REV) {
    x.fillStyle = pal.dim; x.beginPath(); x.arc(120, 24, 12, 0, 7); x.fill();
    text(gearText(g ?? 3), 120, 25, 14, pal.fg, 1);
  }
  x.restore();
}
const SAMPLE = { '0C': 3200, '0D': 88, '05': 90, '04': 42, '11': 23, '0F': 31, '0B': 140, BS: 45, '10': 18.5, '2F': 64, '5E': 6.4, '5C': 96, '42': 14.1, RV: 14.2 };
function sizeCanvas(cv, css) {
  const r = Math.min(3, window.devicePixelRatio || 1);
  cv.width = cv.height = Math.round(css * r); cv.style.width = cv.style.height = css + 'px';
}

// ------------------------------------------------------------------ landing
(function landing() {
  $('siteUrl').textContent = location.href.replace(/[#?].*$/, '');
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!navigator.bluetooth && !DEMO) {
    $(ios ? 'iosNote' : 'noBtNote').classList.remove('hidden');
    $('connectBtn').disabled = true;
  }
  $('connectBtn').onclick = DEMO ? startDemo : connect;
  $('disconnectBtn').onclick = () => DEMO ? location.assign(location.pathname) : dev?.gatt.disconnect();
  const hero = $('heroDial');
  sizeCanvas(hero, 170);
  drawDash(hero, { th: 0, ly: LY_REV, p: ['05'], sl: 6500, gi: 1, u: 0, ac: 0 }, { '0C': 4700, '0D': 88, '05': 90 }, 3, 0);
  if (DEMO) addEventListener('DOMContentLoaded', startDemo);
})();
function openTab(t) {
  if (!$('tabs').querySelector(`[data-tab="${t}"]`)) return;
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === t);
  for (const p of document.querySelectorAll('[data-pane]')) p.classList.toggle('hidden', p.dataset.pane !== t);
  if (t === 'display') drawPreview();
  allValues(t === 'live');
}
// Live tab open: the display reads every supported value in turn (firmware 1.7+).
let allTimer = null;
function allValues(on) {
  clearInterval(allTimer); allTimer = null;
  if (!on || !dev) return;
  const ping = () => { if (dev?.gatt.connected && pf.phase === 'off') cmd({ c: 'all' }).catch(() => {}); };
  ping(); allTimer = setInterval(ping, 5000);
}

// ------------------------------------------------------------------ connect
async function connect() {
  try {
    dev = await navigator.bluetooth.requestDevice({ filters: [{ services: [SVC] }] });
    dev.addEventListener('gattserverdisconnected', onDisconnected);
    const server = await dev.gatt.connect();
    const svc = await server.getPrimaryService(SVC);
    for (const [k, u] of Object.entries(C)) {
      try { ch[k] = await svc.getCharacteristic(u); } catch { ch[k] = null; }   // newer ones need newer firmware
    }
    showApp(dev.name || 'OBD-Dash');
    ch.live.addEventListener('characteristicvaluechanged', e => onLive(e.target.value));
    await ch.live.startNotifications();
    ch.evt.addEventListener('characteristicvaluechanged', e => onEvent(dec.decode(e.target.value)));
    await ch.evt.startNotifications();
    cfg = await readJson(ch.cfg);
    draft = clone(cfg);
    await readInfo();
    await readCustom();
    await readActs();
    buildDisplay();
    allValues(!document.querySelector('[data-pane="live"]').classList.contains('hidden'));
    checkUpdate();
  } catch (e) {
    if (e.name !== 'NotFoundError') showError('Could not connect: ' + e.message);   // NotFound = cancelled
  }
}

function showApp(name) {
  $('landing').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('devName').textContent = name;
  window.scrollTo(0, 0);
}

function onDisconnected() {
  allValues(false);
  $('dot').className = 'dot';
  $('app').classList.add('hidden');
  $('landing').classList.remove('hidden');
  $('connectBtn').textContent = 'Reconnect';
  ch = {}; values = {};
  onDisconnectMore();
  toast('Display disconnected');
}

async function readInfo() {
  try { info = await readJson(ch.info); } catch { info = {}; }
  renderInfo();
}

async function readCustom() {
  custom = [];
  if (ch.cpid) {
    try {
      for (let i = 0; i < 12; i++) {
        await writeJson(ch.cpid, { sel: i });
        const j = await readJson(ch.cpid);
        if (j.n == null) break;
        custom.push(j);
        if (custom.length >= (j.of || 0)) break;
      }
    } catch (e) { console.warn('custom read', e); }
  }
  rebuildPids();
  renderCustom();
}

// ------------------------------------------------------------------ demo (?demo)
function startDemo() {
  showApp('OBD-Dash (demo)');
  cfg = { th: 0, ly: 0, p: ['0C', '0D', '05', 'RV'], w: ['0F', '42'], ac: 0, br: 200, u: 0, sl: 6000, sp: 0, sv: 1, gi: 1, ng: 6, sh: 0, rl: 0 };
  draft = clone(cfg);
  info = { fw: '1.4.0', name: 'OBDBLE', addr: '81:23:45:67:89:ba', proto: 'ISO 15765-4 (CAN 11/500)', ecu: true, vin: 'WVWZZZ1KZAW123456', role: 0, extras: 1, fuel: 4 };
  custom = [{ i: 0, id: 'X0', n: 'Transmission oil temperature', l: 'TRANS', u: '°C', q: '221310', h: '7E1', f: 'A-40', mn: 0, mx: 150, d: 0 }];
  rebuildPids();
  renderInfo(); renderCustom(); buildDisplay();
  demoMore();
  manifest = { fw: '1.4.0', notes: 'Demo' }; renderUpdate();
  openTab(location.hash.slice(1) || 'live');
  let t = 0;
  setInterval(() => {
    t += 0.25;
    const rpm = 2200 + 2600 * (0.5 + 0.5 * Math.sin(t / 2));
    onLiveData({ s: 4, v: { '0C': rpm, '0D': rpm / 38, '05': 90, RV: 14.1, '0F': 31, '42': 14.2, X0: 74 }, g: 3, gh: rpm > 4600 ? 1 : 0 });
  }, 250);
}

// ------------------------------------------------------------------ live
function onLive(dv) {
  try { onLiveData(JSON.parse(dec.decode(dv))); } catch { /* partial packet */ }
}
function onLiveData(j) {
  if (j.p) { values['0D'] = j.p[1]; if (j.p[2] >= 0) values['0C'] = j.p[2]; perfSample(j.p); }
  else if (j.x) { const now = Date.now(); for (const [k, v] of Object.entries(j.x)) { extraVals[k] = [v, now]; values[k] = v; } }
  else {
    const now = Date.now(), keep = {};
    for (const [k, [v, t]] of Object.entries(extraVals)) { if (now - t > 25000) delete extraVals[k]; else keep[k] = v; }
    state = j.s ?? 0; values = { ...keep, ...(j.v || {}) }; gear = j.g ?? null; gearHint = j.gh ?? 0; ev = j.ev ?? null; afterLive();
  }
  renderLive();
  if (!$('displayPane').classList.contains('hidden')) drawPreview();
}

function onEvent(e) {
  for (const w of evtWaiters.slice()) if (w.match(e)) { evtWaiters = evtWaiters.filter(x => x !== w); w.resolve(e); }
  if (e === 'info') readInfo();
  if (e === 'cfg') readJson(ch.cfg).then(c => { cfg = c; if (!dirty()) { draft = clone(c); buildDisplay(); } });
  if (e === 'dtc') readCodes();
  if (e === 'cpid') readCustom();
  if (e === 'scan') readScan();
  if (e === 'act' || e === 'act:err') readActs(e);
  if (e === 'ff') readFF();
  if (e.startsWith('mon:')) busEvent(e);
}

function renderLive() {
  const ready = state === 4;
  $('dot').className = 'dot ' + (ready ? 'ok' : (state === 0 || state === 6) ? '' : 'mid');
  const extra = info.role === 1;
  $('status').textContent = extra && !info.linked ? 'Looking for the main display' : (STATES[state] || '');
  renderAdapterStatus();

  const imp = !!cfg?.u;
  const n = (DATA.layouts[cfg?.ly] || {}).slots || 0;
  const ids = [];
  for (const id of [...(cfg?.p || []).slice(0, n), ...(cfg?.w || []), ...Object.keys(values)])
    if (PIDS[id] && !ids.includes(id)) ids.push(id);

  const tiles = $('tiles');
  if (tiles.dataset.ids !== ids.join()) {
    tiles.dataset.ids = ids.join();
    tiles.innerHTML = ids.map(id => `<div class="tile" id="t-${id}"><div class="n" title="${esc(PIDS[id].name)}">${esc(PIDS[id].name)}</div>
      <div class="v">--</div><div class="u"></div><div class="ns hidden">Not on this car</div><div class="bar2"><i></i></div></div>`).join('');
  }
  for (const id of ids) {
    const p = PIDS[id], v = values[id], t = $('t-' + id);
    t.querySelector('.v').textContent = fmt(p, v, imp);
    t.querySelector('.u').textContent = unitFor(p, imp);
    const bar = t.querySelector('i');
    bar.style.width = frac(p, v) * 100 + '%';
    bar.style.background = id === '0C' ? revColor(frac(p, v) * p.max / (cfg?.sl || 6500)) : '';
    t.classList.toggle('warn', isWarn(p, v));
    t.querySelector('.ns').classList.toggle('hidden', v != null || supports(p.pid) || !info.sup);
  }
  $('liveEmpty').classList.toggle('hidden', Object.keys(values).length > 0);
  const hy = info.hy === 1;
  $('gearCard').classList.toggle('hidden', !hy && gear == null);
  $('gearCard').firstElementChild.textContent = hy ? (ev === 1 ? 'Electric only' : ev === 0 ? 'Engine running' : 'Hybrid') : 'Gear';
  $('gearNow').textContent = hy ? (ev === 1 ? 'EV' : 'HV') : gearText(gear);
  $('gearHint').textContent = gearHint > 0 ? '⬆' : gearHint < 0 ? '⬇' : '';
  $('gearNow').style.color = hy ? (ev === 1 ? '#20e060' : '') : gearHint > 0 ? 'var(--warn)' : '';
}

// ------------------------------------------------------------------ tabs
$('tabs').addEventListener('click', e => {
  const t = e.target.closest('button')?.dataset.tab; if (t) openTab(t);
});

// ------------------------------------------------------------------ display settings
// buildDisplay() creates the controls once; syncDisplay() only updates states, so
// open dropdowns and sliders are never rebuilt under your finger.
const dirty = () => draft && cfg && JSON.stringify(draft) !== JSON.stringify(cfg);
const SLOT_NAMES = { 0: ['Main gauge', 'Small value'], 1: ['Top', 'Bottom'], 2: ['Top left', 'Top right', 'Bottom left', 'Bottom right'],
  3: ['Main value'], 4: ['Small value under the speed'], 5: ['Small value under the speed'] };

function pidOptions(sel) {
  const groups = {};
  for (const p of Object.values(PIDS)) (groups[p.group] ||= []).push(p);
  let h = `<option value="">— none —</option>`;
  for (const [g, ps] of Object.entries(groups))
    h += `<optgroup label="${esc(g)}">` + ps.map(p => `<option value="${p.id}"${p.id === sel ? ' selected' : ''}>${esc(p.name)}${supports(p.pid) ? '' : ' – not on this car'}</option>`).join('') + '</optgroup>';
  return h;
}

function buildDisplay() {
  if (!draft) return;
  $('presets').innerHTML = DATA.presets.map((p, i) =>
    `<button class="preset" data-i="${i}"><canvas></canvas><b>${esc(p.name)}</b><small>${esc(p.blurb)}</small></button>`).join('');
  [...$('presets').querySelectorAll('canvas')].forEach((cv, i) => {
    const p = DATA.presets[i];
    sizeCanvas(cv, 76);
    drawDash(cv, { th: p.palette, ly: p.layout, p: p.slots, u: draft.u, sl: 6000, gi: p.layout === LY_GEAR ? 1 : 0, ac: 0 }, SAMPLE, 3, 0);
  });
  $('layouts').innerHTML = DATA.layouts.map((l, i) => `<button class="chip" data-ly="${i}">${esc(l.title)}</button>`).join('');
  $('palette').innerHTML = DATA.palettes.map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join('');
  $('numGears').innerHTML = [4, 5, 6, 7, 8].map(g => `<option value="${g}">${g}</option>`).join('');
  buildSlots();
  syncDisplay();
}

function buildSlots() {
  const n = DATA.layouts[draft.ly]?.slots || 1;
  const names = SLOT_NAMES[draft.ly] || [];
  $('slots').innerHTML = Array.from({ length: n }, (_, i) =>
    `<label class="field">${names[i] || 'Value ' + (i + 1)}<select data-slot="${i}">${pidOptions(draft.p[i])}</select></label>`).join('');
}

function drawPreview() {
  if (!draft) return;
  const cv = $('preview');
  if (!cv.dataset.sized) {          // fixed sharp resolution; CSS decides the on-screen size
    cv.width = cv.height = Math.round(300 * Math.min(3, Math.max(2, window.devicePixelRatio || 1)));
    cv.dataset.sized = 1;
  }
  const live = values['0C'] != null || values['0D'] != null;
  const rpm = +$('rpmSim').value;
  const sim = { ...SAMPLE, '0C': rpm, '0D': Math.round(rpm / 36) };
  drawDash(cv, draft, live ? { ...SAMPLE, ...values } : sim, live ? gear : 3,
    live ? gearHint : (draft.sh && rpm >= draft.sh ? 1 : 0));
  $('rpmTry').classList.toggle('hidden', live);
  const pal = DATA.palettes[draft.th]?.name || '', ly = DATA.layouts[draft.ly]?.title || '';
  $('previewTitle').textContent = `${pal} · ${ly}`;
  $('previewNote').textContent = dirty() ? 'Not sent yet – tap “Send to display”' : live ? 'Live from your car' : 'Sample values';
}
$('rpmSim').addEventListener('input', e => { e.stopPropagation(); drawPreview(); });
$('rpmSim').addEventListener('change', e => e.stopPropagation());
// shrink the pinned preview once you scroll into the settings (phones)
addEventListener('scroll', () => {
  const st = $('stage');
  if (!st || st.offsetParent === null) return;
  const on = scrollY > 140;
  if (on !== st.classList.contains('compact')) st.classList.toggle('compact', on);
}, { passive: true });

function syncDisplay() {
  const d = draft, imp = !!d.u;
  for (const b of $('presets').children) {
    const p = DATA.presets[+b.dataset.i];
    b.classList.toggle('on', p.palette === d.th && p.layout === d.ly);
  }
  for (const b of $('layouts').children) b.classList.toggle('on', +b.dataset.ly === d.ly);
  $('layoutDesc').textContent = DATA.layouts[d.ly]?.description || '';
  $('palette').value = d.th;
  const pal = DATA.palettes[d.th] || DATA.palettes[0];
  $('accents').innerHTML = DATA.accents.map(a => `<button data-ac="${a}" class="${a === (d.ac || 0) ? 'on' : ''}"
    style="background:${a === 0 ? pal.accent : hexColor(a)}" aria-label="${a === 0 ? 'Theme default' : hexColor(a)}">${a === 0 ? '★' : ''}</button>`).join('');
  $('bright').value = d.br;

  $('shiftOn').checked = d.sl > 0; $('shiftRow').classList.toggle('hidden', !d.sl);
  $('shiftRpm').value = d.sl || 6000; $('shiftVal').textContent = d.sl + ' rpm';
  $('speedOn').checked = d.sp > 0; $('speedRow').classList.toggle('hidden', !d.sp);
  $('speedLimit').value = d.sp || 120;
  $('speedVal').textContent = imp ? Math.round(d.sp * 0.621371) + ' mph' : d.sp + ' km/h';
  $('autoSleep').checked = !!d.sv; $('imperial').checked = imp;
  $('sweepOn').checked = d.ns !== 0;

  $('gearInd').checked = !!d.gi || d.ly === LY_GEAR; $('gearInd').disabled = d.ly === LY_GEAR;
  $('numGears').value = d.ng || 6;
  $('hintOn').checked = d.sh > 0; $('hintRow').classList.toggle('hidden', !d.sh);
  $('shiftHint').value = d.sh || 3000; $('hintVal').textContent = d.sh + ' rpm';
  $('hintDesc').textContent = d.sh ? `Up-arrow at ${d.sh} rpm, down-arrow below 1250 rpm` : 'Off';

  for (const b of $('roleSeg').children) b.classList.toggle('on', +b.dataset.role === (d.rl || 0));
  $('roleDesc').textContent = (cfg?.rl || 0) === 1
    ? (info.linked ? 'Extra – connected to the main display' : 'Extra – looking for the main display')
    : `Main – ${info.extras || 0} extra display(s) connected`;
  $('saveBar').classList.toggle('hidden', !dirty());
  drawPreview();
}

$('displayPane').addEventListener('change', onDisplayInput);
$('displayPane').addEventListener('input', e => { if (e.target.type === 'range') onDisplayInput(e); });
function onDisplayInput(e) {
  const t = e.target, d = draft; if (!d) return;
  if (t.dataset.slot != null) d.p[+t.dataset.slot] = t.value;
  else switch (t.id) {
    case 'palette': d.th = +t.value; break;
    case 'bright': d.br = +t.value; break;
    case 'shiftOn': d.sl = t.checked ? 6000 : 0; break;
    case 'shiftRpm': d.sl = +t.value; break;
    case 'speedOn': d.sp = t.checked ? 120 : 0; break;
    case 'speedLimit': d.sp = +t.value; break;
    case 'autoSleep': d.sv = t.checked ? 1 : 0; break;
    case 'sweepOn': d.ns = t.checked ? 1 : 0; break;
    case 'imperial': d.u = t.checked ? 1 : 0; break;
    case 'gearInd': d.gi = t.checked ? 1 : 0; break;
    case 'numGears': d.ng = +t.value; break;
    case 'hintOn': d.sh = t.checked ? 3000 : 0; break;
    case 'shiftHint': d.sh = +t.value; break;
    default: return;
  }
  syncDisplay();
}
$('displayPane').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !draft) return;
  if (b.dataset.ac != null) { draft.ac = +b.dataset.ac; syncDisplay(); }
  else if (b.dataset.ly != null) { draft.ly = +b.dataset.ly; if (draft.ly === LY_GEAR) draft.gi = 1; buildSlots(); syncDisplay(); }
  else if (b.dataset.i != null) {
    const p = DATA.presets[+b.dataset.i];
    Object.assign(draft, { th: p.palette, ly: p.layout, p: [...p.slots], ac: 0 });
    if (p.layout === LY_GEAR) draft.gi = 1;
    buildSlots(); syncDisplay();
  } else if (b.dataset.role != null) {
    const r = +b.dataset.role;
    if (r === (cfg.rl || 0)) return;
    const msg = r === 1
      ? 'Make this an EXTRA display?\n\nIt stops talking to the car and shows values from your main display. It restarts and appears as "OBD-Dash-XXXX".'
      : 'Make this the MAIN display?\n\nIt connects to the OBD adapter itself. Only one display should be main.';
    if (confirm(msg)) { draft.rl = r; save(); }
  }
});

async function save() {
  try {
    $('saveBtn').disabled = true;
    if (!DEMO) await writeJson(ch.cfg, draft);
    cfg = clone(draft);
    syncDisplay();
    toast('Sent to the display');
  } catch (e) { showError('Could not send: ' + e.message); }
  finally { $('saveBtn').disabled = false; }
}
$('saveBtn').onclick = save;
$('discardBtn').onclick = () => { draft = clone(cfg); buildSlots(); syncDisplay(); };

// ------------------------------------------------------------------ car
const FUEL = { 1: 'Petrol', 2: 'Methanol', 3: 'Ethanol', 4: 'Diesel', 5: 'LPG', 6: 'CNG', 7: 'Propane', 8: 'Electric' };
function renderInfo() {
  const extra = info.role === 1;
  $('extraNote').classList.toggle('hidden', !extra);
  for (const id of ['codesCard', 'customCard', 'adapterCard', 'rdyCard', 'perfTab', 'svcCard', 'toyCard']) $(id).classList.toggle('hidden', extra);
  const fuel = info.fuel ? (FUEL[info.fuel] || (info.fuel >= 0x11 && info.fuel <= 0x16 ? 'Hybrid' : 'Bi-fuel')) : '';
  const rows = extra
    ? [['Display firmware', info.fw], ['Role', 'Extra display'], ['Main display', info.linked ? 'connected' : 'not found']]
    : [['VIN', info.vin], ['Fuel', fuel], ['Protocol', info.proto], ['Adapter', info.name && `${info.name}${info.wifi ? ' (Wi-Fi)' : ''}`],
       ['Car answering', info.ecu ? 'yes' : 'no'], ['Values this car reports', supportedCount()], ['Calibration ID', info.cal],
       ['Display firmware', info.fw], ['Extra displays', info.extras]];
  $('info').innerHTML = rows.filter(r => r[1] !== undefined && r[1] !== '').map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
  $('fwNow').textContent = info.fw || '?';
  renderAdapter(); renderReadiness(); renderGears(); renderWatch(); renderService(); renderToyota(); renderBus();
  if (draft) syncDisplay();
  renderUpdate();
}

async function readCodes() {
  try {
    const j = await readJson(ch.dtc);
    if (j.rdy) { info.rdy = j.rdy; renderReadiness(); }
    if (!j.ok) { $('codes').innerHTML = `<p class="muted">${esc(j.err || 'Could not read codes')}</p>`; return; }
    const all = [...(j.codes || []).map(c => [c, 'stored']), ...(j.pend || []).map(c => [c, 'pending']), ...(j.perm || []).map(c => [c, 'permanent'])];
    $('codes').innerHTML = all.length
      ? all.map(([c, k]) => `<div class="code"><b>${esc(c)}</b><span>${DATA.dtc[c] ? esc(DATA.dtc[c]) : descCategory(c)} <small>· ${k}</small></span></div>`).join('')
      : '<p class="muted">✅ No fault codes.</p>';
  } catch (e) { $('codes').textContent = 'Read failed: ' + e.message; }
}
function descCategory(c) {
  const sys = { P: 'Powertrain', B: 'Body', C: 'Chassis', U: 'Network' }[c[0]] || '';
  return `${sys} code${c[1] === '0' || c[1] === '2' ? '' : ' (manufacturer-specific)'} – <a target="_blank" rel="noopener" href="https://www.google.com/search?q=${encodeURIComponent(c)}+obd+code">look it up</a>`;
}
$('readCodes').onclick = async () => { $('codes').innerHTML = '<p class="muted">Reading… (up to 20 s)</p>'; await cmd({ c: 'dtc' }); };
$('clearCodes').onclick = async () => {
  if (!confirm('Clear all fault codes and turn off the check-engine light?\n\nOnly do this with the engine off and ignition on. Readiness monitors reset too.')) return;
  $('codes').innerHTML = '<p class="muted">Clearing…</p>';
  await cmd({ c: 'clr' });
};

// custom values (manufacturer PIDs) -------------------------------------------
function renderCustom() {
  $('customCard').classList.toggle('hidden', !ch.cpid && !DEMO || info.role === 1);
  $('customList').innerHTML = custom.length
    ? custom.map((c, i) => `<div class="code"><b>${esc(c.l)}</b><span>${esc(c.n)}<br><small>${esc(c.q)}${c.h ? ' @ ' + esc(c.h) : ''} · ${esc(c.f)} ${esc(c.u)}</small></span>
        <button class="btn ghost small" data-del="${i}">Delete</button></div>`).join('')
    : '<p class="muted">None yet.</p>';
  if (draft) buildSlots();
}
$('customList').addEventListener('click', async e => {
  const i = e.target.dataset?.del; if (i == null) return;
  if (!confirm('Delete this value from the display?')) return;
  if (DEMO) { custom.splice(+i, 1); rebuildPids(); renderCustom(); return; }
  await writeJson(ch.cpid, { i: +i, del: 1 });
});
function parseTorque(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const f = []; let cur = '', q = false;
    for (const ch2 of line) { if (ch2 === '"') q = !q; else if (ch2 === ',' && !q) { f.push(cur.trim()); cur = ''; } else cur += ch2; }
    f.push(cur.trim());
    if (f.length < 4 || (/^name$/i.test(f[0]) && /pid/i.test(f[2]))) continue;
    const req = f[2].replace(/^0x/i, '').replace(/\s/g, ''), hdr = (f[7] || '').replace(/\s/g, '');
    if (!/^([0-9a-f]{2}){1,6}$/i.test(req) || (hdr && !/^[0-9a-f]{3}$|^[0-9a-f]{6}$|^[0-9a-f]{8}$/i.test(hdr))) continue;
    const fo = f[3].toUpperCase();
    out.push({ n: f[0].slice(0, 27), l: (f[1] || f[0]).toUpperCase().slice(0, 9), q: req.toUpperCase(), f: fo, mn: +f[4] || 0, mx: +f[5] || 100,
      u: (f[6] || '').slice(0, 7), h: hdr.toUpperCase(), d: fo.includes('/') ? 1 : 0 });
  }
  return out;
}
$('importBtn').onclick = async () => {
  const list = parseTorque($('importText').value);
  if (!list.length) { showError('No usable lines found. Format: Name, Short name, Mode+PID, Formula, Min, Max, Unit, Header'); return; }
  const free = 12 - custom.length;
  let added = 0, failed = 0;
  for (const p of list.slice(0, free)) {
    if (DEMO) { custom.push({ ...p, id: 'X' + custom.length.toString(16).toUpperCase() }); added++; continue; }
    try {
      const ok = waitEvent(e => e.startsWith('cpid'), 5000);
      await writeJson(ch.cpid, { i: custom.length + added, ...p });
      if ((await ok) === 'cpid') added++; else failed++;
    } catch { failed++; }
  }
  if (DEMO) { rebuildPids(); renderCustom(); } else await readCustom();
  $('importText').value = '';
  toast(`Added ${added}${failed ? `, ${failed} rejected` : ''}${list.length > free ? `, ${list.length - free} over the limit of 12` : ''}`);
};

// adapter ---------------------------------------------------------------------
$('wifiBtn').onclick = async () => {
  const s = $('wifiSsid').value.trim() || 'WiFi_OBDII';
  if (!confirm(`Use the Wi-Fi adapter "${s}"? The display restarts and joins its network.`)) return;
  await cmd({ c: 'wifi', s, p: $('wifiPass').value, h: $('wifiHost').value.trim(), o: 35000 });
  toast('Display restarting…');
};
$('bleBtn').onclick = async () => { await cmd({ c: 'forget' }); toast('Back to Bluetooth adapters – the display searches again'); };

// ------------------------------------------------------------------ firmware update
let manifest = null;
async function checkUpdate() {
  try { manifest = await (await fetch('manifest.json', { cache: 'no-store' })).json(); } catch { manifest = null; }
  renderUpdate();
}
function newer(a, b) {
  const p = v => String(v || '').split(/[.+-]/).map(x => parseInt(x) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
function renderUpdate() {
  $('fwLatest').textContent = manifest ? manifest.fw : 'unavailable';
  $('fwNotes').textContent = manifest?.notes || '';
  const can = manifest && ch.ota && newer(manifest.fw, info.fw);
  $('fwBtn').disabled = !can;
  $('fwBtn').textContent = !ch.ota && !DEMO ? 'Needs a one-time USB update to 1.2' : can ? `Update to ${manifest.fw}` : 'Up to date';
}
$('fwBtn').onclick = async () => {
  if (!confirm('Update the display now? Takes about 3 minutes – keep this page open.')) return;
  const bar = $('fwBar'), stage = $('fwStage');
  $('fwProg').classList.remove('hidden'); $('fwBtn').disabled = true;
  try {
    stage.textContent = 'Downloading…';
    const bin = new Uint8Array(await (await fetch('firmware.bin', { cache: 'no-store' })).arrayBuffer());
    if (bin.length !== manifest.fw_size || bin[0] !== 0xE9) throw new Error('download incomplete');
    stage.textContent = 'Starting…';
    const ready = waitEvent(e => e === 'ota:ready' || e.startsWith('ota:err'), 15000);
    await cmd({ c: 'ota_begin', size: bin.length, md5: manifest.fw_md5 });
    const r = await ready; if (r !== 'ota:ready') throw new Error(r.slice(8));
    const CH = 240;
    for (let off = 0; off < bin.length; off += CH) {
      await ch.ota.writeValueWithResponse(bin.slice(off, off + CH));
      if ((off / CH) % 20 === 0) { bar.value = off / bin.length; stage.textContent = `Sending ${Math.round(off / bin.length * 100)}%`; }
    }
    bar.value = 1; stage.textContent = 'Checking…';
    const done = waitEvent(e => e === 'ota:ok' || e.startsWith('ota:err'), 30000);
    await cmd({ c: 'ota_end' });
    const d = await done; if (d !== 'ota:ok') throw new Error(d.slice(8));
    stage.textContent = `✅ Updated to ${manifest.fw}. The display restarts now – reconnect in a few seconds.`;
  } catch (e) {
    try { await cmd({ c: 'ota_abort' }); } catch { }
    stage.textContent = '❌ Update failed: ' + e.message + '. The display keeps its old firmware; try again.';
    $('fwBtn').disabled = false;
  }
};
