// ================================================================= SLEEP
// One entry per night, filed under the morning you woke up:
//   sleepLog.entries['YYYY-MM-DD'] = { bed: 'HH:MM', wake: 'HH:MM', quality: 1–5 | null }
// The Calendar shows each night's hours on the day you woke up.
// Each night syncs as its own cloud document (users/{uid}/sleep/{date}).
// The page no longer asks for quality, but older nights keep theirs.

const SLEEP_KEY = 'pomodoro-sleep-v1';
const SLEEP_GOOD_MIN = 7 * 60;   // 7h+ shows green, less shows grey
const QUALITY_WORD = ['', 'Awful', 'Poor', 'Okay', 'Good', 'Great'];
let sleepLog = loadSleep();
let sDate = dayKey(Date.now());
// chart: D / W / M / 6M / Y, the day its period is built around, and the bar tapped
let sRange = 'W', sAnchor = null, sPick = null;

// a day that isn't an object would crash rendering, so drop it
function cleanSleep(d) {
  const out = {};
  for (const [k, e] of Object.entries(d.entries)) if (isPlainObj(e)) out[k] = e;
  d.entries = out;
  return d;
}
function loadSleep() {
  try {
    const d = JSON.parse(localStorage.getItem(SLEEP_KEY));
    if (isPlainObj(d) && isPlainObj(d.entries)) return cleanSleep(d);
  } catch (e) {}
  return { entries: {} };
}
function saveSleep() {
  if (typeof Sync !== 'undefined') Sync.stamp('sleep');
  safeSetItem(SLEEP_KEY, JSON.stringify(sleepLog));
}
function restoreSleep(data) {
  sleepLog = { entries: { ...data.entries } };
  saveSleep();
  if (!$('sleepView').hidden) renderSleep();
}

function sleepEntry(k) { return sleepLog.entries[k] || null; }
function toMin(hhmm) { const [h, m] = String(hhmm || '').split(':').map(Number); return h * 60 + m; }
// minutes asleep; bedtime after the wake time means it was the evening before
function sleepMinutes(e) {
  if (!e || !e.bed || !e.wake) return 0;
  return (toMin(e.wake) - toMin(e.bed) + 1440) % 1440;
}
function fmtSleep(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `${h}h ${pad2(m)}m` : `${h}h`;
}
function fmtTimeOfDay(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function sleepCls(min) { return min >= SLEEP_GOOD_MIN ? 'good' : 'short'; }

// ---------------------------------------------------------------- editor
// Bedtime and wake-up are picked in 15-minute steps. A night saved at another minute (11:40)
// keeps its exact time as an extra choice, so opening and saving it changes nothing.
const SLEEP_STEP = 15;
function fillSleepTimes(id, time) {
  const times = Array.from({ length: 1440 / SLEEP_STEP }, (_, i) => minToHHMM(i * SLEEP_STEP));
  if (!times.includes(time)) { times.push(time); times.sort(); }
  $(id).replaceChildren(...times.map(t => { const o = el('option', null, fmtTimeOfDay(t)); o.value = t; return o; }));
  $(id).value = time;
}
function roundSleepTime(hhmm) { return minToHHMM(Math.round(toMin(hhmm) / SLEEP_STEP) * SLEEP_STEP % 1440); }
function loadSleepEditor(k) {
  sDate = k;
  $('sDate').value = k;
  $('sDate').max = todayKey();
  const e = sleepEntry(k);
  // a new night starts from the last times you logged, to the nearest step
  const last = e || Object.keys(sleepLog.entries).sort().reverse().map(sleepEntry)[0];
  const start = (t, def) => !/^\d\d:\d\d$/.test(t || '') ? def : e ? t : roundSleepTime(t);
  fillSleepTimes('sBed', start(last && last.bed, '23:00'));
  fillSleepTimes('sWake', start(last && last.wake, '07:00'));
  $('sDelete').hidden = !e;
  $('sSave').textContent = e ? 'Update' : 'Save night';
  $('sNight').textContent = nightLabel(k);
  paintSleepEditor();
}
function nightLabel(k) {
  const wake = keyToDate(k), bed = keyToDate(shiftKey(k, -1));
  const f = d => d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `Night of ${f(bed)} to ${f(wake)}`;
}
function paintSleepEditor() {
  const min = sleepMinutes({ bed: $('sBed').value, wake: $('sWake').value });
  const dur = $('sDur');
  dur.textContent = $('sBed').value && $('sWake').value ? fmtSleep(min) : '—';
  dur.className = 's-dur ' + sleepCls(min);
}

function saveSleepEntry() {
  const k = $('sDate').value || sDate;
  if (!$('sBed').value || !$('sWake').value) { toast('Set a bedtime and a wake-up time'); return; }
  if (k > todayKey()) { toast("That night hasn't happened yet"); return; }
  const old = sleepEntry(k);
  sleepLog.entries[k] = { bed: $('sBed').value, wake: $('sWake').value, quality: (old && old.quality) || null };
  saveSleep();
  toast(`Saved ${fmtSleep(sleepMinutes(sleepLog.entries[k]))} of sleep`);
  renderSleep();
}
function deleteSleepEntry() {
  const k = sDate;
  const old = sleepLog.entries[k];
  if (!old) return;
  delete sleepLog.entries[k];
  saveSleep();
  renderSleep();
  toast('Night deleted', 'Undo', () => { sleepLog.entries[k] = old; saveSleep(); renderSleep(); });
}

// ---------------------------------------------------------------- chart periods
const S_RANGES = [['D', 'Day'], ['W', 'Week'], ['M', 'Month'], ['6M', '6 months'], ['Y', 'Year']];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function monthStart(k) { return k.slice(0, 8) + '01'; }
function addMonths(k, n) { const d = keyToDate(k); return dayKey(new Date(d.getFullYear(), d.getMonth() + n, 1)); }
// same day n months away, or the month's last day if it's shorter
function shiftMonthsKeepDay(k, n) {
  const d = keyToDate(k), last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return dayKey(new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last)));
}
function keysFrom(start, n) { return Array.from({ length: n }, (_, i) => shiftKey(start, i)); }
function keysBetween(a, b) { const out = []; for (let k = a; k <= b; k = shiftKey(k, 1)) out.push(k); return out; }
// average minutes over the logged nights among these days
function avgSleep(keys) {
  const v = keys.map(sleepEntry).filter(Boolean).map(sleepMinutes);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null;
}
function sleepMD(k) { const d = keyToDate(k); return `${MO[d.getMonth()]} ${d.getDate()}`; }
function sleepSpan(a, b) {
  const A = keyToDate(a), B = keyToDate(b);
  if (A.getFullYear() !== B.getFullYear()) return `${sleepMD(a)}, ${A.getFullYear()} – ${sleepMD(b)}, ${B.getFullYear()}`;
  if (A.getMonth() === B.getMonth()) return `${sleepMD(a)} – ${B.getDate()}, ${B.getFullYear()}`;
  return `${sleepMD(a)} – ${sleepMD(b)}, ${B.getFullYear()}`;
}
function hourLabel(minFromMidnight) {
  const h = ((Math.floor(minFromMidnight / 60) % 24) + 24) % 24;
  return new Date(2000, 0, 1, h).toLocaleTimeString([], { hour: 'numeric' });
}

// one night split into the hours it covers, on a 24-hour window around it
function dayBars(k) {
  const e = sleepEntry(k);
  const wake = e ? toMin(e.wake) : 0, bed = e ? wake - sleepMinutes(e) : 0;   // minutes from the wake-up day's midnight
  let start = -6 * 60;                                       // 6 PM the evening before
  if (e && bed < start) start = Math.floor(bed / 60) * 60;
  if (e && wake > start + 1440) start = Math.ceil(wake / 60) * 60 - 1440;
  return Array.from({ length: 24 }, (_, i) => {
    const hs = start + i * 60, he = hs + 60;
    const v = e ? Math.max(0, Math.min(he, wake) - Math.max(hs, bed)) : 0;
    return {
      key: 'h' + i, value: v || null, cls: 'good',
      x: (((hs / 60) % 6) + 6) % 6 === 0 ? hourLabel(hs) : '',
      text: v ? `${v} min` : 'Awake', title: `${hourLabel(hs)} – ${hourLabel(he)}`,
    };
  });
}

// everything the chart needs for the current range and period
function sleepPeriod() {
  const today = todayKey();
  if (sRange === 'D') {
    const e = sleepEntry(sDate), d = keyToDate(sDate);
    const date = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    return {
      label: 'Asleep', value: e ? sleepMinutes(e) : null, empty: 'Not logged',
      sub: e ? `${date} · ${fmtTimeOfDay(e.bed)} – ${fmtTimeOfDay(e.wake)}` : date,
      bars: dayBars(sDate), top: 60, step: 30, unit: 'm', canNext: sDate < today, hourly: true,
    };
  }
  const dayBar = (k, x) => {
    const e = sleepEntry(k), v = e ? sleepMinutes(e) : null;
    return { key: k, day: true, value: v, cls: v != null ? sleepCls(v) : '', x, future: k > today,
      text: v != null ? fmtSleep(v) : 'Not logged', title: fmtDay(k, today) };
  };
  // each range is the past N days ending on sAnchor (today unless you've stepped back)
  const end = sAnchor;
  let bars, keys, sub;
  if (sRange === 'W' || sRange === 'M') {
    const n = sRange === 'W' ? 7 : 30;
    keys = keysFrom(shiftKey(end, 1 - n), n);
    bars = keys.map((k, i) => dayBar(k, sRange === 'W'
      ? WD[keyToDate(k).getDay()].charAt(0)
      : (n - 1 - i) % 7 === 0 ? String(keyToDate(k).getDate()) : ''));
    sub = sleepSpan(keys[0], end);
  } else if (sRange === '6M') {
    keys = keysFrom(shiftKey(end, 1 - 26 * 7), 26 * 7);
    bars = [];
    for (let i = 0; i < 26; i++) {
      const days = keys.slice(i * 7, i * 7 + 7);
      const v = avgSleep(days);
      const first = days.find(k => k.endsWith('-01'));
      bars.push({ key: days[0], value: v, cls: v != null ? sleepCls(v) : '',
        x: first ? MO[keyToDate(first).getMonth()] : '',
        text: v != null ? fmtSleep(v) : 'No data', title: sleepSpan(days[0], days[6]) });
    }
    sub = sleepSpan(keys[0], end);
  } else {
    const s = addMonths(monthStart(end), -11);   // the last 12 months, this one up to sAnchor
    keys = keysBetween(s, end);
    bars = Array.from({ length: 12 }, (_, m) => {
      const ms = addMonths(s, m), d = keyToDate(ms);
      const v = avgSleep(keysBetween(ms, shiftKey(addMonths(ms, 1), -1)).filter(k => k <= end));
      return { key: ms, value: v, cls: v != null ? sleepCls(v) : '', x: MONTH_LONG[d.getMonth()].charAt(0),
        text: v != null ? fmtSleep(v) : 'No data', title: `${MONTH_LONG[d.getMonth()]} ${d.getFullYear()}` };
    });
    const S = keyToDate(s), E = keyToDate(end);
    sub = `${MO[S.getMonth()]} ${S.getFullYear()} – ${MO[E.getMonth()]} ${E.getFullYear()}`;
  }
  const maxV = Math.max(0, ...bars.map(b => b.value || 0));
  const top = Math.max(12, Math.ceil(maxV / 60 / 4) * 4) * 60;
  return {
    label: sRange === 'W' || sRange === 'M' ? 'Average' : 'Daily average',
    value: avgSleep(keys.filter(k => k <= today)), empty: 'No data', sub,
    bars, top, step: top / 3, unit: 'h', canNext: end < today, avgLine: true,
  };
}

function shiftSleepPeriod(dir) {
  sPick = null;
  if (sRange === 'D') { sDate = shiftKey(sDate, dir); sAnchor = sDate; renderSleep(); return; }
  if (sRange === 'Y') sAnchor = shiftMonthsKeepDay(sAnchor, 12 * dir);
  else sAnchor = shiftKey(sAnchor, { W: 7, M: 30, '6M': 26 * 7 }[sRange] * dir);
  if (sAnchor > todayKey()) sAnchor = todayKey();
  renderSleepChart();
}

// "7h 12m" with the units drawn smaller
function bigDur(node, min) {
  node.textContent = '';
  const h = Math.floor(min / 60), m = min % 60;
  if (h || !m) node.append(String(h), el('small', null, 'h'));
  if (m) node.append((h ? ' ' : '') + m, el('small', null, 'm'));
}

// ---------------------------------------------------------------- page
function renderSleep() {
  loadSleepEditor(sDate);
  const today = todayKey();
  const avgOver = n => avgSleep(Array.from({ length: n }, (_, i) => shiftKey(today, -i)));
  const a7 = avgOver(7), a30 = avgOver(30);
  $('sleepSub').textContent = a7 != null
    ? `Average ${fmtSleep(a7)} over the last 7 nights` + (a30 != null && a30 !== a7 ? ` · ${fmtSleep(a30)} over 30` : '')
    : 'Log last night to get started';
  renderSleepChart();
}

function renderSleepChart() {
  if (!sAnchor) sAnchor = sDate;
  if (sRange === 'D') sAnchor = sDate;
  document.querySelectorAll('#sRange button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.r === sRange)));
  const P = sleepPeriod();
  const picked = P.bars.find(b => b.key === sPick);

  // header: the period's average, or the bar you tapped
  $('sStatLabel').textContent = picked && (picked.day || P.hourly) ? 'Asleep' : P.label;
  const val = $('sStatVal');
  if (picked) {
    if (picked.value && !P.hourly) bigDur(val, picked.value); else val.textContent = picked.text;
    $('sStatSub').textContent = picked.title;
  }
  else {
    if (P.value != null) bigDur(val, P.value); else val.textContent = P.empty;
    $('sStatSub').textContent = P.sub;
  }
  $('sNext').disabled = !P.canNext;

  // plot
  const plot = $('sPlot');
  plot.textContent = '';
  const area = el('div', 'sp-area'), cols = el('div', 'sp-cols' + (picked ? ' picking' : '')), xs = el('div', 'sp-x');
  const tmpl = `repeat(${P.bars.length}, minmax(0, 1fr))`;
  cols.style.gridTemplateColumns = xs.style.gridTemplateColumns = tmpl;
  for (let v = 0; v <= P.top; v += P.step) {
    const g = el('div', 'sp-grid');
    g.style.bottom = (v / P.top * 100) + '%';
    g.append(el('span', null, P.unit === 'h' ? `${v / 60}h` : `${v}m`));
    area.append(g);
  }
  if (P.avgLine && P.value != null) {
    const a = el('div', 'sp-avg');
    a.style.bottom = (P.value / P.top * 100) + '%';
    a.title = `Average ${fmtSleep(P.value)}`;
    area.append(a);
  }
  P.bars.forEach(b => {
    const col = el('button', 'sp-col' + (b.key === sPick ? ' sel' : ''));
    col.type = 'button';
    col.disabled = !!b.future;
    if (b.value) {
      const bar = el('i', 'sp-bar ' + b.cls);
      bar.style.height = Math.min(100, b.value / P.top * 100) + '%';
      col.append(bar);
    }
    col.setAttribute('aria-label', `${b.title}: ${b.text}`);
    col.addEventListener('click', () => {
      sPick = sPick === b.key ? null : b.key;
      if (b.day) { sDate = b.key; renderSleep(); } else renderSleepChart();
    });
    cols.append(col);
    xs.append(el('span', null, b.x));
  });
  area.append(cols);
  plot.append(area, xs);
}

// from the Calendar's day panel
function openSleep(k) {
  sDate = k;
  sAnchor = k;
  sPick = null;
  showTab('sleep');
  $('sBed').focus();
}

// ---------------------------------------------------------------- controls
S_RANGES.forEach(([r, name]) => {
  const b = el('button', null, r);
  b.type = 'button';
  b.dataset.r = r;
  b.setAttribute('aria-label', name);
  b.addEventListener('click', () => { sRange = r; sAnchor = todayKey(); sPick = null; renderSleepChart(); });
  $('sRange').append(b);
});
$('sPrev').addEventListener('click', () => shiftSleepPeriod(-1));
$('sNext').addEventListener('click', () => shiftSleepPeriod(1));
$('sBed').addEventListener('input', paintSleepEditor);
$('sWake').addEventListener('input', paintSleepEditor);
$('sDate').addEventListener('change', () => {
  if ($('sDate').value) { sDate = $('sDate').value; sAnchor = sDate; sPick = null; renderSleep(); }
});
$('sleepForm').addEventListener('submit', e => { e.preventDefault(); saveSleepEntry(); });
$('sDelete').addEventListener('click', deleteSleepEntry);
