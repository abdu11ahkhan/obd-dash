// OBD Dash website – adapter selection, freeze frame, readiness, watch list,
// alerts, performance timing and trip recording. Shares globals with app.js.
'use strict';

const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('obd.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('obd.' + k, JSON.stringify(v)); return true; } catch { return false; } },
};

// Supported-PID bitmap from the display ("sup": hex, bit 0x80 of byte 0 = PID 01).
function supports(pid) {
  const s = info.sup || '';
  if (!pid) return true;
  const i = pid - 1, at = Math.floor(i / 8) * 2;
  if (s.length < at + 2) return true;
  return (parseInt(s.substr(at, 2), 16) & (0x80 >> (i % 8))) !== 0;
}
function supportedCount() {
  if (!info.sup) return undefined;
  const std = DATA.pids.filter(p => p.pid);
  return `${std.filter(p => supports(p.pid)).length} of ${std.length}`;
}

// ================================================================== OBD adapter
let scanList = null, scanning = false, scanTimer;
const sameAddr = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

async function readScan() {
  try { scanList = DEMO ? scanList : await readJson(ch.scan); } catch { scanList = []; }
  scanning = false; clearTimeout(scanTimer);
  renderAdapter();
}

function renderAdapterStatus() {
  const ext = info.role === 1;
  $('adStatus').textContent = STATES[state] || '–';
  $('adDot').className = 'dot ' + (state === 4 ? 'ok' : (state === 0 || state === 6) ? '' : 'mid');
  const tips = {
    0: 'No adapter found. Plug it into the OBD port (under the steering wheel), turn the ignition on and tap “Find adapters”.',
    5: 'The adapter works but the car isn\'t answering. Turn the ignition fully on (or start the engine).',
    6: 'The display can\'t reach the adapter. Put the display in the car within a couple of metres of the adapter, and close other apps that may be connected to it – an adapter accepts only one connection.',
  };
  const tip = ext ? '' : (tips[state] || '');
  $('adTip').textContent = tip; $('adTip').classList.toggle('hidden', !tip);
  const lt = $('liveTip');
  const showLive = !ext && cfg && (state === 0 || state === 6);
  lt.classList.toggle('hidden', !showLive);
  if (showLive) lt.innerHTML = `${esc(tips[state])} <a href="#" id="toAdapter">Adapter settings</a>`;
}
document.addEventListener('click', e => {
  if (e.target.id === 'toAdapter') { e.preventDefault(); openTab('car'); $('adapterCard').scrollIntoView({ behavior: 'smooth' }); }
});

function bars(rssi) {
  const n = rssi > -65 ? 4 : rssi > -75 ? 3 : rssi > -85 ? 2 : 1;
  return `<span class="sig">${[5, 8, 11, 14].map((h, i) => `<i style="height:${h}px" class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;
}

function renderAdapter() {
  renderAdapterStatus();
  $('adCurrent').innerHTML = info.name
    ? `${esc(info.name)}${info.wifi ? ' <span class="badge">Wi-Fi</span>' : ''}<br><small class="muted">${esc(info.wifi ? (info.host || 'automatic IP') : info.addr)}</small>`
    : 'Auto-detect <small class="muted">– picks the nearest OBD adapter</small>';
  $('adFind').disabled = scanning;
  $('adFind').textContent = scanning ? 'Searching… (5 s)' : 'Find adapters';
  if (info.wifi) $('wifiSsid').value ||= info.ssid || '';
  const L = $('adList');
  if (scanning) { L.innerHTML = '<p class="muted" style="margin:10px 0 0">The display is looking for Bluetooth devices nearby…</p>'; return; }
  if (!scanList) { L.innerHTML = ''; return; }
  const list = [...scanList].sort((a, b) => (b.o - a.o) || (b.r - a.r));
  if (!list.length) {
    L.innerHTML = '<p class="tip">Nothing found. Is the adapter plugged in with the ignition on, and the display close to it? Some adapters only advertise for a short time after being plugged in.</p>';
    return;
  }
  L.innerHTML = list.map(d => {
    const inUse = sameAddr(d.a, info.addr) && !info.wifi;
    return `<div class="adRow"><div class="nm"><b>${esc(d.n)}${d.o ? '<span class="badge acc">OBD</span>' : ''}${inUse ? '<span class="badge ok">in use</span>' : ''}</b>
      <small>${bars(d.r)}${esc(d.a)} · ${d.r} dBm</small></div>
      ${inUse ? '' : `<button class="btn ${d.o ? '' : 'ghost'} small" data-use="${esc(d.a)}" data-t="${d.t}" data-n="${esc(d.n)}">Use</button>`}</div>`;
  }).join('') + (list.some(d => d.o) ? '' : '<p class="tip">No device here looks like an OBD adapter. If yours has an unusual name, tap “Use” next to it.</p>');
}

$('adFind').onclick = async () => {
  scanning = true; scanList = []; renderAdapter();
  try { await cmd({ c: 'scan' }); } catch (e) { showError('Could not start the search: ' + e.message); }
  if (DEMO) setTimeout(() => {
    scanList = [{ n: 'OBDBLE', a: '81:23:45:67:89:ba', t: 0, r: -62, o: true }, { n: 'Vgate iCar Pro', a: 'c4:aa:10:22:33:44', t: 0, r: -80, o: true },
      { n: 'D_7A12552802401CD6', a: '38:18:2b:81:62:d6', t: 0, r: -93, o: false }];
    readScan();
  }, 1500);
  scanTimer = setTimeout(() => { if (scanning) { scanning = false; renderAdapter(); } }, 15000);
};
$('adList').addEventListener('click', async e => {
  const b = e.target.closest('[data-use]'); if (!b) return;
  await cmd({ c: 'use', a: b.dataset.use, t: +b.dataset.t, n: b.dataset.n });
  if (DEMO) { info.name = b.dataset.n; info.addr = b.dataset.use; info.wifi = false; renderAdapter(); }
  toast(`Connecting to ${b.dataset.n}…`);
});
$('adReconnect').onclick = async () => { await cmd({ c: 'reconnect' }); toast('Reconnecting to the adapter…'); };
$('adAuto').onclick = async () => {
  await cmd({ c: 'forget' });
  if (DEMO) { info.name = ''; renderAdapter(); }
  toast('Auto-detect: the display picks the nearest OBD adapter');
};

// ================================================================== freeze frame
async function readFF() {
  try {
    const j = DEMO ? { ok: true, dtc: 'P0171', v: { '0C': 2450, '0D': 72, '05': 88, '04': 61, '06': 12.5 } } : await readJson(ch.ff);
    if (!j.ok) { $('ff').innerHTML = `<p class="muted">${esc(j.err || 'No freeze frame stored')}</p>`; return; }
    const rows = Object.entries(j.v || {}).map(([id, v]) => {
      const p = PIDS[id];
      return p ? `<tr><td>${esc(p.name)}</td><td>${fmt(p, v, !!cfg?.u)} ${esc(unitFor(p, !!cfg?.u))}</td></tr>` : '';
    }).join('');
    $('ff').innerHTML = `<h4 style="margin:12px 0 4px">Freeze frame${j.dtc ? ` – stored with ${esc(j.dtc)}` : ''}</h4>
      <p class="muted" style="margin:0 0 6px">The engine's state at the moment the fault was stored.</p><table class="tbl">${rows}</table>`;
  } catch (e) { $('ff').textContent = 'Read failed: ' + e.message; }
}
$('readFF').onclick = async () => {
  $('ff').innerHTML = '<p class="muted">Reading freeze frame…</p>';
  if (DEMO) return setTimeout(readFF, 600);
  if (!ch.ff) { $('ff').innerHTML = '<p class="muted">Needs display firmware 1.1 or newer.</p>'; return; }
  await cmd({ c: 'ff' });
};

// ================================================================== emissions readiness
function renderReadiness() {
  const hex = info.rdy || '';
  if (hex.length < 8) { $('rdy').innerHTML = '<p class="muted">Available once the car is connected.</p>'; return; }
  const b = [0, 1, 2, 3].map(i => parseInt(hex.substr(i * 2, 2), 16));
  const mil = (b[0] & 0x80) !== 0, count = b[0] & 0x7f, diesel = (b[1] & 0x08) !== 0;
  const spark = ['Catalyst', 'Heated catalyst', 'Evaporative system', 'Secondary air', '', 'O2 sensor', 'O2 sensor heater', 'EGR / VVT'];
  const dsl = ['NMHC catalyst', 'NOx / SCR', '', 'Boost pressure', '', 'Exhaust gas sensor', 'Particulate filter', 'EGR / VVT'];
  const mons = [];
  ['Misfire', 'Fuel system', 'Components'].forEach((n, i) => { if (b[1] & (1 << i)) mons.push([n, !(b[1] & (1 << (i + 4)))]); });
  (diesel ? dsl : spark).forEach((n, i) => { if (n && (b[2] & (1 << i))) mons.push([n, !(b[3] & (1 << i))]); });
  const inc = mons.filter(m => !m[1]).length, pass = !mil && inc <= 1;
  $('rdy').innerHTML = `<p style="margin:0 0 8px"><b style="color:${pass ? 'var(--ok)' : 'var(--warn)'}">${pass ? '✅ Likely to pass an emissions test' : '⚠ Not ready for an emissions test'}</b><br>
    <span class="muted">Check-engine light ${mil ? '<b style="color:var(--warn)">ON</b>' : 'off'} · ${count} stored code${count === 1 ? '' : 's'} · ${inc} monitor${inc === 1 ? '' : 's'} incomplete</span></p>
    ${mons.map(([n, ok]) => `<div class="mon"><span>${n}</span><span style="color:${ok ? 'var(--ok)' : 'var(--warn)'}">${ok ? 'Complete' : 'Incomplete'}</span></div>`).join('')}
    <p class="muted">Incomplete monitors finish by themselves after a few days of normal mixed driving.</p>`;
}

// ================================================================== gears
function renderGears() {
  const r = (info.gear && info.gear.r) || [];
  const n = (draft || cfg)?.ng || 6, got = r.filter(x => x > 0).length;
  $('gearLearn').textContent = info.gear?.m ? 'Set by hand in the app' : got ? `${got} of ${n} learned – keeps improving as you drive` : 'Drive a little in each gear';
}
$('gearReset').onclick = async () => {
  if (!confirm('Forget the learned gear ratios and learn them again while you drive?')) return;
  await cmd({ c: 'gears', reset: 1 });
  toast('Learning gears again');
};

// ================================================================== watch list
function renderWatch() {
  if (!cfg) return;
  const w = cfg.w || [];
  $('watchChips').innerHTML = w.length
    ? w.map(id => `<button class="chip" data-unwatch="${id}">${esc(PIDS[id]?.name || id)}<span class="x">✕</span></button>`).join('')
    : '<span class="muted">Nothing extra yet.</span>';
  const opts = Object.values(PIDS).filter(p => !w.includes(p.id) && !(cfg.p || []).includes(p.id));
  $('watchAdd').innerHTML = `<option value="">${w.length >= 8 ? 'Up to 8 values' : 'Choose…'}</option>` +
    opts.map(p => `<option value="${p.id}">${esc(p.name)}${supports(p.pid) ? '' : ' – not on this car'}</option>`).join('');
  $('watchAdd').disabled = w.length >= 8;
  $('alertsOn').checked = store.get('alerts', false);
}
async function setWatch(w) {
  const c = clone(cfg); c.w = w.slice(0, 8);
  try { if (!DEMO) await writeJson(ch.cfg, c); } catch (e) { showError('Could not send: ' + e.message); return; }
  cfg.w = c.w; if (draft) draft.w = [...c.w];
  renderWatch(); renderLive();
}
$('watchAdd').onchange = e => { if (e.target.value) setWatch([...(cfg.w || []), e.target.value]); };
$('watchChips').addEventListener('click', e => {
  const b = e.target.closest('[data-unwatch]'); if (b) setWatch((cfg.w || []).filter(x => x !== b.dataset.unwatch));
});

// ================================================================== alerts
const warnSince = {}, lastFired = {};
let audioCtx = null;
$('alertsOn').onchange = async e => {
  store.set('alerts', e.target.checked);
  if (e.target.checked) {
    if ('Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission(); } catch { } }
    try { audioCtx ||= new (window.AudioContext || window.webkitAudioContext)(); } catch { }
  }
};
function beep() {
  if (!audioCtx) return;
  const o = audioCtx.createOscillator(), g = audioCtx.createGain();
  o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(audioCtx.destination);
  o.start(); o.stop(audioCtx.currentTime + 0.35);
}
function checkAlerts() {
  const now = Date.now(), active = [];
  for (const [id, v] of Object.entries(values)) {
    const p = PIDS[id]; if (!p) continue;
    if (!isWarn(p, v)) { delete warnSince[id]; continue; }
    warnSince[id] ||= now;
    if (now - warnSince[id] < 3000) continue;                // ignore short spikes
    const msg = `${p.name}: ${fmt(p, v, !!cfg?.u)} ${unitFor(p, !!cfg?.u)}`;
    active.push(msg);
    if (store.get('alerts', false) && now - (lastFired[id] || 0) > 120000) {
      lastFired[id] = now;
      beep(); navigator.vibrate?.([300, 150, 300]);
      if ('Notification' in window && Notification.permission === 'granted') { try { new Notification('OBD Dash warning', { body: msg, tag: id }); } catch { } }
    }
  }
  $('alertBanner').classList.toggle('hidden', !active.length);
  $('alertBanner').textContent = active.length ? '⚠ ' + active.join(' · ') : '';
}

// ================================================================== performance timing
const LAUNCH = [20, 40, 60, 80, 100, 120, 140, 160, 180, 200].map(v => [`0–${v} km/h`, v]).concat([['0–60 mph', 96.5604]]);
const ROLLING = [[20, 40], [40, 60], [60, 100], [80, 120], [100, 150], [100, 200]];
const DISTS = [['1/8 mile', 201.168], ['1/4 mile', 402.336], ['1000 m', 1000]];
const pf = { phase: 'off', test: 'launch', brakeFrom: 100, win: [], prev: null, t0: null, times: {}, extras: {}, dist: 0, vmax: 0, peakG: 0, peakHp: 0,
  roll: {}, rollMax: 0, rollBest: {}, hz: 0, hzN: 0, hzT: 0, g: 0, hp: 0 };
$('pfMass').value = store.get('mass', 1400);
$('pfMass').onchange = e => store.set('mass', Math.max(500, +e.target.value || 1400));

function pfReset() { Object.assign(pf, { t0: null, times: {}, extras: {}, dist: 0, vmax: 0, peakG: 0, peakHp: 0, elapsed: 0 }); }
async function pfStart(test) {
  pf.test = test; pf.brakeFrom = +$('pfBrakeFrom').value; pfReset(); pf.rollBest = {};
  pf.phase = test === 'launch' ? 'waitStop' : 'brakeWait';
  try { await cmd({ c: 'perf', on: 1 }); } catch (e) { showError('Could not start: ' + e.message); }
  if (DEMO) demoPerf();
  renderPerf();
}
async function pfStop() {
  pf.phase = 'off';
  try { if (ch.cmd || DEMO) await cmd({ c: 'perf', on: 0 }); } catch { }
  renderPerf();
}
$('pfLaunch').onclick = () => pfStart('launch');
$('pfBrake').onclick = () => pfStart('brake');
$('pfStop').onclick = pfStop;

const interp = (a, b, v) => b[1] === a[1] ? b[0] : a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]);
function slope(w) {
  if (w.length < 3) return 0;
  const t0 = w[0][0]; let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of w) { const x = (p[0] - t0) / 1000; sx += x; sy += p[1]; sxx += x * x; sxy += x * p[1]; }
  const n = w.length, d = n * sxx - sx * sx;
  return Math.abs(d) < 1e-9 ? 0 : (n * sxy - sx * sy) / d;
}

function perfSample(p) {
  if (pf.phase === 'off') return;
  const s = [p[0], p[1]], prev = pf.prev; pf.prev = s;
  pf.hzN++;
  if (s[0] - pf.hzT >= 1000) { pf.hz = pf.hzN * 1000 / Math.max(1, s[0] - pf.hzT); pf.hzN = 0; pf.hzT = s[0]; }
  pf.win.push(s); while (pf.win.length > 2 && s[0] - pf.win[0][0] > 600) pf.win.shift();
  const a = slope(pf.win) / 3.6, v = s[1] / 3.6, m = store.get('mass', 1400);
  pf.g = a / 9.81;
  pf.hp = Math.max(0, (m * a * v + 0.5 * 1.2 * 0.7 * v ** 3 + 0.012 * m * 9.81 * v) / 745.7);
  if (prev) rolling(prev, s);
  const secs = t => (t - pf.t0) / 1000;
  switch (pf.phase) {
    case 'waitStop': if (s[1] === 0) { pf.phase = 'armed'; pfReset(); } break;
    case 'armed':
      if (s[1] > 0 && prev) { pf.t0 = (prev[0] + s[0]) / 2; pf.phase = 'running'; } else break;
    // fall through
    case 'running':
      if (!prev) break;
      if (pf.test === 'brake') { brakeStep(prev, s, secs); break; }
      runStep(prev, s, secs);
      break;
    case 'brakeWait': if (s[1] >= pf.brakeFrom + 3) pf.phase = 'brakeArmed'; break;
    case 'brakeArmed':
      if (prev && prev[1] >= pf.brakeFrom && s[1] < pf.brakeFrom) { pfReset(); pf.t0 = interp(prev, s, pf.brakeFrom); pf.phase = 'running'; brakeStep(prev, s, secs); }
      break;
  }
  renderPerf();
}
function runStep(prev, s, secs) {
      pf.elapsed = secs(s[0]);
      const d0 = pf.dist;
      pf.dist += (prev[1] + s[1]) / 2 / 3.6 * (s[0] - prev[0]) / 1000;
      pf.vmax = Math.max(pf.vmax, s[1]); pf.peakG = Math.max(pf.peakG, pf.g);
      if (pf.elapsed > 0.5) pf.peakHp = Math.max(pf.peakHp, pf.hp);
      for (const [l, to] of LAUNCH) if (!(l in pf.times) && prev[1] < to && s[1] >= to) pf.times[l] = secs(interp(prev, s, to));
      for (const [l, dist] of DISTS) if (!(l in pf.times) && d0 < dist && pf.dist >= dist) {
        const f = (dist - d0) / (pf.dist - d0);
        pf.times[l] = secs(prev[0] + (s[0] - prev[0]) * f);
        pf.extras[l + ' trap speed'] = prev[1] + (s[1] - prev[1]) * f;
      }
      if (s[1] < pf.vmax - 4 || (s[1] === 0 && pf.elapsed > 1) || pf.elapsed > 120) finishRun();
}
function brakeStep(a, b, secs) {
  pf.elapsed = secs(b[0]);
  pf.dist += (a[1] + b[1]) / 2 / 3.6 * (b[0] - a[0]) / 1000;
  pf.peakG = Math.max(pf.peakG, -pf.g);
  if (b[1] === 0) { pf.times[`${pf.brakeFrom}–0 km/h`] = pf.elapsed; pf.extras['Braking distance m'] = pf.dist; finishRun(); }
  else if (b[1] > a[1] + 3 || pf.elapsed > 20) pf.phase = 'brakeWait';
}
function rolling(a, b) {
  if (b[1] < pf.rollMax - 2) { pf.roll = {}; pf.rollMax = b[1]; return; }
  pf.rollMax = Math.max(pf.rollMax, b[1]);
  if (b[1] <= a[1]) return;
  for (let k = Math.floor(a[1]) + 1; k <= b[1]; k++) pf.roll[k] ??= interp(a, b, k);
  for (const [f, t] of ROLLING) {
    const t0 = pf.roll[f], t1 = pf.roll[t];
    if (t0 == null || t1 == null || a[1] >= t) continue;
    const l = `${f}–${t} km/h`, sec = (t1 - t0) / 1000;
    if (!(l in pf.rollBest) || sec < pf.rollBest[l]) {
      pf.rollBest[l] = sec;
      cmd({ c: 'msg', a: l, b: sec.toFixed(2) + ' s', ms: 4000 }).catch(() => { });
    }
  }
}
function finishRun() {
  const brake = pf.test === 'brake';
  if (Object.keys(pf.times).length) {
    if (!brake) { pf.extras['Peak power hp (est.)'] = pf.peakHp; pf.extras['Top speed km/h'] = pf.vmax; }
    pf.extras[brake ? 'Peak braking G' : 'Peak G'] = pf.peakG;
    const h = store.get('perf', []);
    h.unshift({ date: Date.now(), kind: brake ? 'brake' : 'launch', times: pf.times, extras: pf.extras });
    store.set('perf', h.slice(0, 30));
    const key = brake ? `${pf.brakeFrom}–0 km/h` : pf.times['0–100 km/h'] != null ? '0–100 km/h' : Object.keys(pf.times).pop();
    if (pf.times[key] != null) cmd({ c: 'msg', a: key, b: pf.times[key].toFixed(2) + ' s', ms: 8000 }).catch(() => { });
    toast('Run saved');
  }
  pf.lastTimes = pf.times; pf.lastExtras = pf.extras;
  pf.phase = brake ? 'brakeWait' : 'waitStop';
}
const PHASES = { off: 'Choose a test', waitStop: 'Come to a full stop', armed: 'Ready – accelerate!', running: 'Timing…',
  brakeWait: () => `Get above ${pf.brakeFrom} km/h`, brakeArmed: 'Brake hard now!' };
function renderPerf() {
  const imp = !!cfg?.u, sp = values['0D'] ?? pf.prev?.[1] ?? 0;
  $('pfSpeed').textContent = Math.round(imp ? sp * 0.621371 : sp);
  $('pfUnit').textContent = imp ? 'mph' : 'km/h';
  const ph = PHASES[pf.phase];
  $('pfPhase').textContent = typeof ph === 'function' ? ph() : ph;
  $('pfTime').textContent = (pf.elapsed || 0).toFixed(2) + ' s';
  $('pfDist').textContent = Math.round(pf.dist) + ' m';
  $('pfG').textContent = pf.g.toFixed(2);
  $('pfHp').textContent = Math.round(pf.hp) + ' hp';
  const on = pf.phase !== 'off';
  for (const id of ['pfLaunch', 'pfBrake', 'pfBrakeFrom']) $(id).classList.toggle('hidden', on);
  $('pfStop').classList.toggle('hidden', !on);
  $('pfRate').textContent = on ? `${pf.hz.toFixed(1)} speed readings per second${pf.hz && pf.hz < 5 ? ' – low, times will be rough' : ''}` : '';
  const t = Object.keys(pf.times).length ? pf.times : pf.lastTimes, x = Object.keys(pf.times).length ? pf.extras : pf.lastExtras;
  if (t && Object.keys(t).length)
    $('pfTimes').innerHTML = `<table class="tbl">${Object.entries(t).map(([k, v]) => `<tr><td>${k}</td><td>${v.toFixed(2)} s</td></tr>`).join('')}
      ${Object.entries(x || {}).map(([k, v]) => `<tr><td>${k}</td><td>${v.toFixed(k.includes('G') ? 2 : 0)}</td></tr>`).join('')}</table>`;
  const r = Object.entries(pf.rollBest);
  if (r.length) $('pfRolling').innerHTML = `<table class="tbl">${r.map(([k, v]) => `<tr><td>${k}</td><td>${v.toFixed(2)} s</td></tr>`).join('')}</table>`;
}
function renderHistory() {
  const h = store.get('perf', []);
  $('pfHistory').innerHTML = h.length ? `<table class="tbl">${h.map(r => {
    const k = r.kind === 'brake' ? Object.keys(r.times)[0] : r.times['0–100 km/h'] != null ? '0–100 km/h' : Object.keys(r.times).pop();
    return `<tr><td>${new Date(r.date).toLocaleString()}<br><small class="muted">${k}</small></td><td>${r.times[k].toFixed(2)} s</td></tr>`;
  }).join('')}</table><button class="btn ghost small" id="pfClear" style="margin-top:8px">Clear history</button>` : '<p class="muted">No runs yet.</p>';
}
document.addEventListener('click', e => {
  if (e.target.id === 'pfClear' && confirm('Delete all saved runs?')) { store.set('perf', []); renderHistory(); }
});

// ================================================================== trips
let rec = null, geoId = null, lastPos = null, wakeLock = null;
$('recBtn').onclick = () => rec ? stopRec() : startRec();
async function startRec() {
  rec = { start: Date.now(), rows: [], last: 0 };
  lastPos = null;
  if ($('recGps').checked && navigator.geolocation)
    geoId = navigator.geolocation.watchPosition(p => { lastPos = p.coords; }, () => toast('GPS not available – recording without it'),
      { enableHighAccuracy: true, maximumAge: 2000 });
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { }
  renderRec();
}
function stopRec() {
  if (geoId != null) navigator.geolocation.clearWatch(geoId);
  geoId = null; wakeLock?.release?.(); wakeLock = null;
  if (rec && rec.rows.length > 5) {
    const trips = store.get('trips', []);
    trips.unshift(summarize(rec));
    while (trips.length && !store.set('trips', trips.slice(0, 20))) trips.pop();   // drop oldest if storage is full
    toast('Trip saved');
  } else if (rec) toast('Trip too short – not saved');
  rec = null; renderRec(); renderTrips();
}
function summarize(r) {
  let dist = 0, vmax = 0, moving = 0;
  for (let i = 1; i < r.rows.length; i++) {
    const v = r.rows[i]['0D'] ?? r.rows[i].gps_kmh ?? 0, dt = (r.rows[i].t - r.rows[i - 1].t) / 1000;
    if (dt < 10) dist += v / 3.6 * dt;
    vmax = Math.max(vmax, v); if (v > 2) moving += dt;
  }
  return { start: r.start, end: r.rows[r.rows.length - 1].t, dist, vmax, avg: moving ? dist / moving * 3.6 : 0, rows: r.rows.slice(0, 7200) };
}
function afterLive() {
  checkAlerts();
  if (rec && Date.now() - rec.last >= 1000) {
    rec.last = Date.now();
    const row = { t: rec.last, ...values };
    if (gear != null) row.gear = gear;
    if (lastPos) { row.lat = +lastPos.latitude.toFixed(6); row.lon = +lastPos.longitude.toFixed(6); if (lastPos.speed != null) row.gps_kmh = +(lastPos.speed * 3.6).toFixed(1); }
    rec.rows.push(row);
    if (rec.rows.length % 5 === 0) renderRec();
  }
  if (pf.phase === 'off' && !document.querySelector('[data-pane="perf"]').classList.contains('hidden')) renderPerf();
}
function renderRec() {
  $('recBtn').textContent = rec ? 'Stop and save' : 'Start recording';
  $('recBtn').classList.toggle('danger', !!rec);
  $('recInfo').textContent = rec ? `● Recording – ${Math.round((Date.now() - rec.start) / 1000)} s, ${rec.rows.length} rows${lastPos ? ', GPS ok' : ''}` : '';
}
function renderTrips() {
  const trips = store.get('trips', []), imp = !!cfg?.u, k = imp ? 0.621371 : 1, du = imp ? 'mi' : 'km', su = imp ? 'mph' : 'km/h';
  $('tripList').innerHTML = trips.length ? trips.map((t, i) => `<div class="adRow"><div class="nm"><b>${new Date(t.start).toLocaleString()}</b>
      <small>${Math.round((t.end - t.start) / 60000)} min · ${(t.dist / 1000 * k).toFixed(1)} ${du} · avg ${Math.round(t.avg * k)} ${su} · max ${Math.round(t.vmax * k)} ${su}</small></div>
      <button class="btn ghost small" data-csv="${i}">CSV</button><button class="btn ghost small" data-del-trip="${i}">✕</button></div>`).join('')
    : '<p class="muted">No trips yet.</p>';
}
$('tripList').addEventListener('click', e => {
  const trips = store.get('trips', []);
  const c = e.target.dataset.csv, d = e.target.dataset.delTrip;
  if (c != null) {
    const rows = trips[+c].rows, cols = [...new Set(rows.flatMap(Object.keys))];
    const head = cols.map(id => id === 't' ? 'time' : PIDS[id] ? `${PIDS[id].name} (${PIDS[id].unit})` : id);
    const csv = [head.join(','), ...rows.map(r => cols.map(k => k === 't' ? new Date(r.t).toISOString() : r[k] ?? '').join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `obd-trip-${new Date(trips[+c].start).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  if (d != null && confirm('Delete this trip?')) { trips.splice(+d, 1); store.set('trips', trips); renderTrips(); }
});

// ================================================================== lifecycle
function onDisconnectMore() {
  if (rec) stopRec();
  pf.phase = 'off'; renderPerf();
  scanList = null; scanning = false;
  bus.on = false; if (typeof renderBus === 'function') renderBus();
}
$('tabs').addEventListener('click', e => {
  const t = e.target.closest('button')?.dataset.tab;
  if (t === 'perf') { renderPerf(); renderHistory(); }
  if (t === 'trips') { renderRec(); renderTrips(); }
});
let demoPerfTimer = null;
function demoPerf() {
  clearInterval(demoPerfTimer);
  let t = 0;
  demoPerfTimer = setInterval(() => {
    if (pf.phase === 'off') { clearInterval(demoPerfTimer); return; }
    t += 0.1;
    const v = t < 1.5 ? 0 : pf.test === 'brake' ? Math.max(0, t < 6 ? 110 : 110 - (t - 6) * 35) : 210 * (1 - Math.exp(-(t - 1.5) / 11));
    onLiveData({ p: [Math.round(t * 1000), Math.round(v * 10) / 10, 1500 + v * 30] });
  }, 100);
}
function demoMore() {
  info.rdy = '00076500'; info.sup = 'BE1FA813FED00000'; info.gear = { r: [130, 72, 50, 38, 31, 0], m: false };
  info.odo = 98450; info.sint = 10000; info.sdue = 99100; info.vin = 'SB1ZS3JE50E123456';
  acts = [{ n: 'Lock doors at 15 km/h', t: 1, a: 15, h: '750', e: '40', q: '(your command here)', on: 1, r: 'OK' }];
  renderActs(); demoBus();
  renderInfo(); renderPerf(); renderHistory(); renderTrips();
}

// ================================================================== service reminder
const fmtKm = v => `${Math.round(v).toLocaleString('en-US')} km`;
function renderService() {
  if (info.odo == null) return;                       // firmware older than 1.6
  const odo = info.odo, due = info.sdue || 0, iv = info.sint || 0, on = iv > 0 && due > 0, left = due - odo;
  const col = !on ? 'var(--dim)' : left <= 0 ? 'var(--warn)' : left < 1000 ? '#ffa000' : 'var(--ok)';
  const pct = on ? Math.max(0, Math.min(1, 1 - left / iv)) * 100 : 0;
  const opts = [0, 5000, 7500, 10000, 15000, 20000];
  $('svcBody').innerHTML = `
    <p class="muted" style="margin-top:0">The display counts the kilometres you drive and shows “SERVICE in … km” on start-up when a service is close.</p>
    ${on ? `<p class="svcBig" style="color:${col}">${left <= 0 ? `Service due now (${fmtKm(-left)} over)` : `Next service in ${fmtKm(left)}`}</p>
      <div class="svcBar"><i style="width:${pct}%;background:${col}"></i></div><p class="muted" style="margin:0 0 6px">Due at ${fmtKm(due)}</p>` : ''}
    <label class="field">Odometer ${odo ? `<small>(${fmtKm(odo)}, counted by the display)</small>` : '<small>– enter the reading from your dashboard</small>'}
      <span class="inl"><input type="number" id="svOdo" min="0" placeholder="e.g. 98450" value="${odo || ''}"><button class="btn ghost small" id="svOdoSet">Set</button></span></label>
    <label class="field">Service every<select id="svInt">${opts.map(k => `<option value="${k}"${k === iv ? ' selected' : ''}>${k ? fmtKm(k) : 'Off'}</option>`).join('')}
      ${opts.includes(iv) ? '' : `<option value="${iv}" selected>${fmtKm(iv)}</option>`}<option value="-1">Other…</option></select></label>
    ${iv ? `<label class="field">Next service at<span class="inl"><input type="number" id="svDue" min="0" value="${due || ''}"><button class="btn ghost small" id="svDueSet">Set</button></span></label>
      <button class="btn" id="svDone" style="margin-top:8px">Service done today</button>` : ''}`;
}
document.addEventListener('click', async e => {
  const id = e.target.id;
  if (id === 'svOdoSet') { const v = +$('svOdo').value; if (v >= 0) { await svc({ odo: v }); toast('Odometer set'); } }
  if (id === 'svDueSet') { const v = +$('svDue').value; if (v > 0) { await svc({ due: v }); toast('Next service set'); } }
  if (id === 'svDone' && confirm(`Service done? The next one will be due at ${fmtKm((info.odo || 0) + (info.sint || 0))}.`)) { await svc({ done: 1 }); toast('Service logged'); }
});
document.addEventListener('change', async e => {
  if (e.target.id !== 'svInt') return;
  let v = +e.target.value;
  if (v === -1) { v = parseInt(prompt('Service interval in km', '12000') || ''); if (!(v > 0)) { renderService(); return; } }
  await svc({ int: v });
  if (v > 0 && !info.sdue) await svc({ done: 1 });     // start counting from now
});
async function svc(o) {
  try { await cmd({ c: 'svc', ...o }); } catch (err) { showError('Could not send: ' + err.message); return; }
  if (DEMO) {
    if (o.odo != null) info.odo = o.odo;
    if (o.int != null) info.sint = o.int;
    if (o.due != null) info.sdue = o.due;
    if (o.done) info.sdue = info.sint ? info.odo + info.sint : 0;
    renderService();
  }
}

// ================================================================== Toyota tips
const TOYOTA_WMI = ['SB1', 'NMT', 'VNK', 'MR0', 'MR1', 'MR2', 'AHT', '6T1', '8AJ', '9BR', 'TW1', '4T1', '4T3', '4T4', '5TD', '5TF', '5TE', '2T1', '2T2', '2T3'];
function renderToyota() {
  const v = info.vin || '';
  if (v.startsWith('JT') || TOYOTA_WMI.includes(v.slice(0, 3))) $('toyDetails').open = true;
}

// ================================================================== car commands
let acts = [], actEdit = null;
const TRIG = ['Run by hand', 'Automatic above {a} km/h', 'Automatic at engine start', 'Automatic after {a} s stopped'];
async function readActs(ev) {
  if (ev === 'act:err') showError('The display rejected these values');
  if (!DEMO) {
    acts = [];
    if (ch.acts) {
      try {
        for (let i = 0; i < 6; i++) {
          await writeJson(ch.acts, { sel: i });
          const j = await readJson(ch.acts);
          if (j.n == null) break;
          acts.push(j);
          if (acts.length >= (j.of || 0)) break;
        }
      } catch (err) { console.warn('acts read', err); }
    }
  }
  renderActs();
}
function renderActs() {
  $('actCard').classList.toggle('hidden', (!ch.acts && !DEMO) || info.role === 1);
  $('actList').innerHTML = acts.length ? acts.map((a, i) => `<div class="adRow"><div class="nm"><b>${esc(a.n)}</b>
      <small>${TRIG[a.t].replace('{a}', a.a)}${a.t && !a.on ? ' (paused)' : ''}${a.r ? ` · last: ${esc(a.r)}` : ''}</small></div>
      <button class="btn small" data-run="${i}">Run</button><button class="btn ghost small" data-edit="${i}">Edit</button><button class="btn ghost small" data-delact="${i}">✕</button></div>`).join('')
    : '<p class="muted">No commands yet.</p>';
  $('actForm').classList.toggle('hidden', acts.length >= 6 && actEdit == null);
}
function actFormSync() {
  const t = +$('acTrig').value;
  $('acArgRow').classList.toggle('hidden', t !== 1 && t !== 3);
  $('acArgLabel').textContent = t === 1 ? 'Speed (km/h)' : 'Stopped for (seconds)';
}
$('acTrig').onchange = e => { e.stopPropagation(); actFormSync(); };
actFormSync();
function actValidate(a) {
  if (!a.n.trim()) return 'Give it a name';
  if (a.h && !/^([0-9A-F]{3}|[0-9A-F]{6}|[0-9A-F]{8})$/.test(a.h)) return 'Header must be 3, 6 or 8 hex digits (e.g. 750)';
  if (a.e && !/^[0-9A-F]{2}$/.test(a.e)) return 'Sub-address must be 2 hex digits (e.g. 40)';
  const toks = a.q.split(/[\s,;]+/).filter(Boolean);
  if (!toks.length) return 'Enter at least one command';
  for (const t of toks) if (!/^W\d{1,4}$/.test(t) && !/^([0-9A-F]{2}){1,12}$/.test(t)) return `"${t}" is not a hex request (like 3011008000) or a wait (W500)`;
  if (a.q.length > 79) return 'Commands are too long (79 characters max)';
  if (a.t === 1 && (a.a < 5 || a.a > 200)) return 'Speed must be 5–200 km/h';
  if (a.t === 3 && (a.a < 1 || a.a > 300)) return 'Wait must be 1–300 seconds';
  return null;
}
$('acSave').onclick = async () => {
  const a = { n: $('acName').value.trim(), t: +$('acTrig').value, a: +$('acArg').value || 0, h: $('acHdr').value.trim().toUpperCase(),
    e: $('acCea').value.trim().toUpperCase(), q: $('acCmds').value.trim().toUpperCase().replace(/[\s,;]+/g, ' '), on: $('acOn').checked ? 1 : 0 };
  const err = actValidate(a);
  if (err) { showError(err); return; }
  const i = actEdit ?? acts.length;
  if (DEMO) { acts[i] = { ...a, r: '' }; }
  else {
    try {
      const ok = waitEvent(e => e.startsWith('act'), 5000);
      await writeJson(ch.acts, { i, ...a });
      if ((await ok) !== 'act') { showError('The display rejected these values'); return; }
    } catch (e) { showError('Not saved: ' + e.message); return; }
  }
  actEdit = null; $('actForm').open = false; $('actFormTitle').textContent = 'Add command';
  $('acName').value = $('acCmds').value = '';
  renderActs(); toast('Saved to the display');
};
$('acCancel').onclick = () => { actEdit = null; $('actForm').open = false; $('actFormTitle').textContent = 'Add command'; };
$('actList').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.run != null) {
    const i = +b.dataset.run;
    if (DEMO) { acts[i].r = 'OK'; renderActs(); toast(`Sent “${acts[i].n}”`); return; }
    await writeJson(ch.acts, { run: i }); toast(`Sending “${acts[i].n}”…`);
  } else if (b.dataset.edit != null) {
    const a = acts[actEdit = +b.dataset.edit];
    $('acName').value = a.n; $('acTrig').value = a.t; $('acArg').value = a.a; $('acHdr').value = a.h; $('acCea').value = a.e;
    $('acCmds').value = a.q; $('acOn').checked = !!a.on; actFormSync();
    $('actFormTitle').textContent = 'Edit command'; $('actForm').open = true; $('actForm').scrollIntoView({ behavior: 'smooth' });
  } else if (b.dataset.delact != null && confirm('Delete this command from the display?')) {
    const i = +b.dataset.delact;
    if (DEMO) { acts.splice(i, 1); renderActs(); } else await writeJson(ch.acts, { i, del: 1 });
  }
});

// ================================================================== bus recorder
// The adapter listens (ATMA) and the display streams "ms ID bytes" lines.
const BUS_FILTERS = [
  ['700', '700', 'Tool requests and module answers on 11-bit IDs 700–7FF. Best start.'],
  ['750', '7F7', 'Where Toyota keeps lock, light and comfort settings (usually).'],
  ['', '', 'All traffic. Cheap adapters overflow on a busy bus: expect gaps.'],
  ['', '', 'Hex: 3 digits (11-bit) or 8 (29-bit).'],
];
const SVCS = { 0x01: 'OBD: current data', 0x02: 'OBD: freeze frame', 0x03: 'OBD: read codes', 0x04: 'OBD: clear codes', 0x09: 'OBD: vehicle info',
  0x10: 'start session', 0x11: 'ECU reset', 0x14: 'clear codes', 0x18: 'read codes', 0x19: 'read codes', 0x1A: 'read ECU id',
  0x21: 'read data (local id)', 0x22: 'read data (id)', 0x23: 'read memory', 0x27: 'security access', 0x28: 'communication control',
  0x2E: 'WRITE data (id)', 0x2F: 'IO control', 0x30: 'IO control (local id)', 0x31: 'routine', 0x3B: 'WRITE data (local id)',
  0x3D: 'WRITE memory', 0x3E: 'tester present', 0x85: 'DTC setting' };
const CHANGING = new Set([0x2E, 0x2F, 0x30, 0x31, 0x3B, 0x3D, 0x11, 0x14, 0x04]);
const NRC = { 0x10: 'general reject', 0x11: 'not supported', 0x12: 'sub-function not supported', 0x13: 'wrong length', 0x22: 'conditions not correct',
  0x31: 'out of range', 0x33: 'security access denied', 0x35: 'invalid key', 0x78: 'busy, answer follows', 0x7E: 'not in this session', 0x7F: 'not in this session' };
const hx = v => v.toString(16).toUpperCase().padStart(2, '0');

// Same decoding as the app (lib/models/can_frame.dart).
function busParse(line) {
  const t = line.trim().split(/\s+/), ms = parseInt(t[0]) || 0, rest = t.slice(1);
  if (!rest.length || rest[0] === '#' || rest[0] === '!') return { ms, note: rest.join(' ') };
  const idn = rest[0].length === 2 && rest.length >= 5 ? 4 : 1;
  const bytes = [];
  for (const h of rest.slice(idn)) { if (!/^[0-9A-F]{2}$/i.test(h)) return { ms, note: rest.join(' ') }; bytes.push(parseInt(h, 16)); }
  const f = { ms, id: rest.slice(0, idn).join(''), bytes, what: '', chg: false, ref: false };
  let tp = null;
  for (const off of [0, 1]) {
    if (bytes.length <= off) break;
    const pci = bytes[off], type = pci >> 4;
    if (type === 0 && (pci & 15) > 0 && off + 1 + (pci & 15) <= bytes.length) { tp = { type, s: off + 1 }; break; }
    if (type === 1 && bytes.length >= off + 3) { tp = { type, s: off + 2 }; break; }
    if (type === 2 || type === 3) { tp = { type, s: off + 1 }; break; }
  }
  if (!tp) return f;
  if (tp.type === 2) { f.what = 'continued'; return f; }
  if (tp.type === 3) { f.what = 'flow control'; return f; }
  const sid = bytes[tp.s], more = tp.type === 1 ? ' (long)' : '';
  f.chg = CHANGING.has(sid);
  if (sid === 0x7F && bytes.length > tp.s + 2) {
    f.ref = true;
    f.what = `REFUSED ${SVCS[bytes[tp.s + 1]] || 'service'}: ${NRC[bytes[tp.s + 2]] || 'code ' + hx(bytes[tp.s + 2])}`;
  } else if (SVCS[sid]) f.what = SVCS[sid] + more;
  else if (sid >= 0x40 && SVCS[sid - 0x40]) f.what = 'OK: ' + SVCS[sid - 0x40] + more;
  return f;
}

const bus = { on: false, lines: [], frames: 0, full: 0, marks: 0, started: null, filter: '', last: '0', timer: null };
function busAdd(l) {
  bus.lines.push(l.startsWith('#') ? `${bus.last} ${l}` : l);
  if (bus.lines.length > 100000) bus.lines.splice(0, 10000);
}
function onBusData(v) {
  for (const line of dec.decode(v).split('\n')) {
    if (!line) continue;
    const sp = line.indexOf(' ');
    if (sp > 0) bus.last = line.slice(0, sp);
    if (line.includes('BUFFER FULL')) bus.full++; else if (!line.includes(' ! ')) bus.frames++;
    busAdd(line);
  }
  bus.timer ??= setTimeout(() => { bus.timer = null; renderBus(); }, 250);
}
function busEvent(e) {
  if (e === 'mon:on') bus.on = true;
  if (e === 'mon:off') bus.on = false;
  renderBus();
}
function renderBus() {
  $('busCard').classList.toggle('hidden', (!ch.mon && !DEMO) || info.role === 1);
  const f = +$('busFilter').value;
  $('busHelp').textContent = BUS_FILTERS[f][2];
  $('busCustom').classList.toggle('hidden', f !== 3);
  $('busSetup').classList.toggle('hidden', bus.on);
  $('busStart').textContent = bus.on ? 'Stop' : 'Start recording';
  $('busStart').classList.toggle('danger', bus.on);
  $('busMark').classList.toggle('hidden', !bus.on);
  $('busPaused').classList.toggle('hidden', !bus.on);
  const dur = bus.started ? Math.round((Date.now() - bus.started) / 1000) : null;
  $('busStats').innerHTML = [['Frames', bus.frames], ['Marks', bus.marks], ['Overflows', bus.full, bus.full > 0],
    ['Time', dur == null ? '–' : `${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, '0')}`]]
    .map(([k, v, bad]) => `<div class="${bad ? 'bad' : ''}"><small>${k}</small><b>${v}</b></div>`).join('')
    + (bus.full ? '<p class="muted" style="color:var(--warn);width:100%;margin:2px 0 0">The adapter could not keep up and dropped frames. Use a narrower filter.</p>' : '');
  const only = $('busOnly').checked, out = [];
  for (let i = bus.lines.length - 1; i >= 0 && out.length < 400; i--) {
    const f = busParse(bus.lines[i]);
    if (only && !f.note && !f.chg && !f.ref) continue;
    const t = (f.ms / 1000).toFixed(3);
    if (f.note != null) {
      const mark = f.note.includes('MARK');
      out.push(`<div class="${mark ? 'mark' : 'bnote'}">${t}  ${esc(f.note.replace(/^# /, ''))}</div>`);
    } else {
      out.push(`<div class="f ${f.ref ? 'ref' : f.chg ? 'chg' : ''}"><span class="t">${t}</span>  <b>${f.id}</b>  ${f.bytes.map(hx).join(' ')}${f.what ? `<i>${esc(f.what)}</i>` : ''}</div>`);
    }
  }
  $('busLog').innerHTML = out.join('') || `<p class="muted">${bus.on ? 'Listening… nothing yet.' : 'No recording yet.'}</p>`;
}
$('busFilter').onchange = e => { e.stopPropagation(); renderBus(); };
$('busOnly').onchange = e => { e.stopPropagation(); renderBus(); };
let busNotifying = false;
$('busStart').onclick = async () => {
  const b = $('busStart');
  b.disabled = true;
  try {
    if (bus.on) {
      if (!DEMO) {
        const done = waitEvent(e => e === 'mon:off', 15000).catch(() => '');
        await cmd({ c: 'mon', on: 0 });
        await done;
      }
      bus.on = false; busAdd('# recording stopped');
    } else {
      let [fi, mk] = BUS_FILTERS[+$('busFilter').value];
      if (+$('busFilter').value === 3) {
        fi = $('busId').value.trim().toUpperCase(); mk = $('busMask').value.trim().toUpperCase();
        const ok = /^([0-9A-F]{3}|[0-9A-F]{8})$/;
        if (!ok.test(fi) || !ok.test(mk) || fi.length !== mk.length) throw new Error('ID and mask must both be 3 or both 8 hex digits');
      }
      if (!DEMO) {
        if (!busNotifying) {
          ch.mon.addEventListener('characteristicvaluechanged', e => onBusData(e.target.value));
          busNotifying = true;
        }
        await ch.mon.startNotifications();
        const r = waitEvent(e => e === 'mon:on' || e === 'mon:err', 20000).catch(() => 'timeout');
        await cmd(fi ? { c: 'mon', on: 1, f: fi, m: mk } : { c: 'mon', on: 1 });
        const e = await r;
        if (e !== 'mon:on') throw new Error(e === 'mon:err' ? 'the adapter is not connected, or the filter is not valid' : 'no answer from the display');
      }
      bus.filter = fi ? `${fi} / ${mk}` : 'everything';
      bus.started ??= Date.now();
      bus.on = true; busAdd(`# recording started, filter ${bus.filter}`);
    }
  } catch (e) { showError('Recorder: ' + e.message); }
  b.disabled = false;
  renderBus();
};
$('busMark').onclick = () => {
  const note = prompt(`Mark ${bus.marks + 1}: what did you just do? (optional)`);
  if (note == null) return;
  bus.marks++;
  busAdd(`# ---- MARK ${bus.marks}${note.trim() ? ': ' + note.trim() : ''} ----`);
  renderBus();
};
$('busClear').onclick = () => {
  if (bus.lines.length && !confirm('Clear the recording?')) return;
  bus.lines = []; bus.frames = bus.full = bus.marks = 0; bus.started = bus.on ? Date.now() : null;
  renderBus();
};
$('busSave').onclick = () => {
  if (!bus.lines.length) { toast('Nothing recorded yet'); return; }
  const head = ['# OBD-Dash bus recording', `# started ${bus.started ? new Date(bus.started).toISOString() : '-'}`,
    `# vehicle ${info.vin || '-'}, protocol ${info.proto || '-'}`,
    `# filter ${bus.filter}, ${bus.frames} frames, ${bus.full} overflows`,
    '# columns: ms since start, CAN ID, data bytes (raw, with ISO-TP bytes)'];
  const body = bus.lines.map(l => { const w = busParse(l).what; return w ? `${l}    ; ${w}` : l; });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[...head, ...body].join('\n') + '\n'], { type: 'text/plain' }));
  a.download = `obd-bus-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
function demoBus() {
  bus.started = Date.now(); bus.filter = '700 / 700';
  // standard OBD traffic only (engine ECU 7E0/7E8), nothing car specific
  ['0 # recording started, filter 700 / 700', '1520 7DF 02 01 0C 00 00 00 00 00', '1534 7E8 04 41 0C 1A F8 00 00 00',
    '2210 7E0 02 10 03 00 00 00 00 00', '2228 7E8 06 50 03 00 32 01 F4 00', '2228 # ---- MARK 1: pressed lock ----',
    '4012 7E0 03 22 F1 90 00 00 00 00', '4031 7E8 10 14 62 F1 90 57 30 4C', '4040 7E0 30 00 00 00 00 00 00 00',
    '6105 7E0 03 22 12 34 00 00 00 00', '6120 7E8 03 7F 22 31 00 00 00 00'].forEach(busAdd);
  bus.frames = 9; bus.marks = 1;
  renderBus();
}
