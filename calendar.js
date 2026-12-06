// ================================================================= CALENDAR
// Three views: Month, Year (twelve small months) and Timeline (goals for the year).
// Month view: each day shows its day rating and productivity score as plain numbers and
// the tasks due that day. Every cell is the same size; starred days get a green outline.
// Clicking a day opens its details (all its tasks) below the grid.

let calMonth = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
let calSelected = dayKey(Date.now());
const CAL_TASKS = 3;   // task lines a cell has room for (style.css .cal-cell height)
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function tasksDueOn(k) {
  return sortTasks(tasks.items.filter(t => t.due === k));
}

// Which view the Calendar tab shows: 'month' (the day grid), 'year' (twelve small months)
// or 'timeline' (goals for the year laid out January to December).
let calView = 'month';
try { const v = localStorage.getItem('pomodoro-calview'); if (['month', 'year', 'timeline'].includes(v)) calView = v; } catch (e) {}

function renderCalendar() {
  document.querySelectorAll('[data-calview]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.calview === calView)));
  const isMonth = calView === 'month';
  $('calGrid').hidden = !isMonth;
  $('calLegends').hidden = !isMonth;
  $('calDay').hidden = !isMonth;
  $('calYear').hidden = calView !== 'year';
  $('calTimeline').hidden = calView !== 'timeline';
  $('calView').classList.toggle('tl-wide', calView === 'timeline');   // the timeline uses a maximized window's width
  const unit = isMonth ? 'month' : 'year';
  $('calPrev').setAttribute('aria-label', `Previous ${unit}`);
  $('calNext').setAttribute('aria-label', `Next ${unit}`);
  if (calView === 'year') return renderCalYear();
  if (calView === 'timeline') return renderTimeline();
  renderCalMonth();
}

function setCalView(v) {
  calView = v;
  try { localStorage.setItem('pomodoro-calview', v); } catch (e) {}
  renderCalendar();
}

// ----------------------------------------------------------------- year view
// Twelve small months in a 3-wide grid (Jan-Mar, Apr-Jun, ...). Today is a filled circle,
// starred days get a green ring, days with open tasks due get a dot. Clicking a day or a
// month name opens that month.
const DOW1 = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function renderCalYear() {
  const y = calMonth.getFullYear();
  const today = dayKey(Date.now());
  const now = new Date();
  $('calTitle').textContent = String(y);
  const box = $('calYear');
  box.textContent = '';
  const dueDays = new Set(tasks.items.filter(t => t.due && !t.done).map(t => t.due));
  const keyDays = tlKeyDays();

  for (let m = 0; m < 12; m++) {
    const mon = el('section', 'cy-month');
    const cur = y === now.getFullYear() && m === now.getMonth();
    const name = el('button', 'cy-name' + (cur ? ' cur' : ''), MONTH_NAMES[m].slice(0, 3));
    name.type = 'button';
    name.setAttribute('aria-label', `Open ${MONTH_NAMES[m]} ${y}`);
    name.addEventListener('click', () => { calMonth = new Date(y, m, 1); setCalView('month'); });
    mon.append(name);

    const grid = el('div', 'cy-grid');
    DOW1.forEach(d => grid.append(el('span', 'cy-dow', d)));
    const lead = (new Date(y, m, 1).getDay() + 6) % 7;
    for (let i = 0; i < lead; i++) grid.append(el('span'));
    const days = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= days; d++) {
      const date = new Date(y, m, d);
      const k = dayKey(date);
      const jx = typeof journalEntry === 'function' ? journalEntry(k) : null;
      const imp = typeof isImportant === 'function' && isImportant(jx);
      const key = keyDays.get(k);
      const b = el('button', 'cy-day' + (k === today ? ' today' : '') + (imp ? ' important' : '') + (key ? ' key' : '') + (dueDays.has(k) ? ' due' : ''), String(d));
      if (key) b.title = key.join(' · ');
      b.type = 'button';
      const label = [date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })];
      if (key) label.push(`key date: ${key.join(', ')}`);
      if (imp) label.push('important day');
      if (dueDays.has(k)) label.push('tasks due');
      b.setAttribute('aria-label', label.join(', '));
      b.addEventListener('click', () => {
        calSelected = k;
        editingId = null;
        calMonth = new Date(y, m, 1);
        setCalView('month');
      });
      grid.append(b);
    }
    mon.append(grid);
    box.append(mon);
  }
  fitCalYear();
}

// Shrink the day circles until all twelve months fit between the header and the bottom
// of the window (and each month fits its column). Runs after render and on resize.
function fitCalYear() {
  const box = $('calYear');
  if (box.hidden || !box.firstChild) return;
  const cols = getComputedStyle(box).gridTemplateColumns.split(' ').length;
  if (cols < 4) { box.style.removeProperty('--cyd'); return; }   // phones: 2 or 1 across, scrolling is fine
  const colW = box.querySelector('.cy-grid').clientWidth;
  const room = window.innerHeight - box.getBoundingClientRect().top - 16;
  let d = Math.min(28, Math.floor(colW / 7));
  box.style.setProperty('--cyd', d + 'px');
  while (d > 12 && box.scrollHeight > room) {
    d -= 1;
    box.style.setProperty('--cyd', d + 'px');
  }
}
window.addEventListener('resize', () => { if (calView === 'year' && !$('calView').hidden) fitCalYear(); });

// ----------------------------------------------------------------- timeline view
// The year from January to December, in three sections picked from the boxes on the right:
// Locking in, Personal growth and Relationship. Each section has a few big goals, each
// spanning one month or a run of months. Clicking a goal opens it below the board: its
// areas open into sub-areas, and an area's dated steps are drawn as a timeline (undated
// ones as a checklist). Starred steps are key dates: they show as dots on their goal's bar
// and are highlighted in the Year and Month views. A red line marks today.
// A goal: {id, year, section?, title, sub?, from, to, items?, areas?: [{id, title, sub?, items, children?}]}
// An item: {id, text, when?, note?, done?}. Saved on this device only for now (not synced);
// the backup box copies and imports JSON.
const GOALS_KEY = 'pomegranate-goals';
const GOAL_LIMIT = 3;   // goals a month should hold at most
const TL_SECTIONS = [
  { id: 'lock', name: 'Locking in' },
  { id: 'growth', name: 'Personal growth' },
  { id: 'rel', name: 'Relationship' },
];
let goals = [];
try { const g = JSON.parse(localStorage.getItem(GOALS_KEY) || '[]'); if (Array.isArray(g)) goals = g; } catch (e) {}
let tlSection = 'lock';
try { const s = localStorage.getItem('pomegranate-tl-section'); if (TL_SECTIONS.some(x => x.id === s)) tlSection = s; } catch (e) {}
let goalEditing = null;   // id of the goal open in the form, or null for a new one
let goalDraft = null;     // {from, to} prefilled by clicking a month or an empty slot
let goalOpen = null;      // id of the goal whose detail shows under the board
const tlOpen = new Set(); // ids of areas and items opened, kept across re-renders
let tlItemEdit = null;    // id of the item (or area) being edited inline
const goalId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const tlSec = (g) => g.section || 'lock';

function saveGoals() {
  try { localStorage.setItem(GOALS_KEY, JSON.stringify(goals)); } catch (e) {}
}

function monthSpan(g) {
  if (g.from === g.to) return MONTH_NAMES[g.from];
  return `${MONTH_NAMES[g.from].slice(0, 3)} – ${MONTH_NAMES[g.to].slice(0, 3)}`;
}

// a goal's areas, or an area's sub-areas
const tlKids = (n) => n.areas || n.children || [];
// every step under a goal or area, its sub-areas included
function tlAllItems(n) {
  return (n.items || []).concat(...tlKids(n).map(tlAllItems));
}
function tlFind(n, id) {
  for (const c of tlKids(n)) { if (c.id === id) return c; const f = tlFind(c, id); if (f) return f; }
  return null;
}

// "Jan 17", "Early Apr", "Mid-May", "May–Jun" → a date in year y; "Weekly" → null
const TL_MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function tlParseWhen(s, y) {
  const m = /^(?:(early|mid|late)[\s-]+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{1,2})(?!\d))?(?![a-z])/i.exec((s || '').trim());
  if (!m) return null;
  const day = m[3] ? Number(m[3]) : { early: 5, mid: 15, late: 25 }[(m[1] || 'mid').toLowerCase()];
  return { date: new Date(y, TL_MON.indexOf(m[2].toLowerCase()), day), exact: !!m[3], word: m[3] ? '' : (m[1] || 'mid').toLowerCase() };
}

// where a date sits across the board's twelve equal month columns, 0 to 1
function tlYearFrac(d) {
  const dim = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return (d.getMonth() + (d.getDate() - 1 + d.getHours() / 24) / dim) / 12;
}

// key dates (starred timeline steps) by day, for the Year and Month views
function tlKeyDays() {
  const m = new Map();
  goals.forEach(g => tlAllItems(g).forEach(it => {
    if (!it.star) return;
    const p = tlParseWhen(it.when, g.year);
    if (!p) return;
    const k = dayKey(p.date.getTime());
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(it.text);
  }));
  return m;
}

// " · 3/8" when a goal has checklist items
function goalProgress(g) {
  const items = tlAllItems(g);
  return items.length ? ` · ${items.filter(i => i.done).length}/${items.length}` : '';
}

// the next dated step from today in a section, for its box on the right
function tlNext(list, y) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let best = null;
  list.forEach(g => tlAllItems(g).forEach(it => {
    if (it.done) return;
    const p = tlParseWhen(it.when, g.year);
    if (p && p.date >= today && (!best || p.date < best.d)) best = { d: p.date, it };
  }));
  return best;
}

// where an item sits: its goal and the ids of the areas above it
function tlLocate(itemId) {
  const walk = (n, path) => {
    if ((n.items || []).some(i => i.id === itemId)) return path;
    for (const c of tlKids(n)) { const r = walk(c, path.concat(c.id)); if (r) return r; }
    return null;
  };
  for (const g of goals) { const path = walk(g, []); if (path) return { g, path }; }
  return null;
}

// dated steps as dots on a line along the bottom of a goal's bar, each under its month;
// day labels go under the line, and over it when they would run into the one before
function tlTrack(g, items) {
  const byDay = new Map();
  items.forEach(it => {
    const p = tlParseWhen(it.when, g.year);
    if (!p || p.date.getMonth() < g.from || p.date.getMonth() > g.to) return;
    const k = p.date.getTime();
    if (!byDay.has(k)) byDay.set(k, { p, items: [] });
    byDay.get(k).items.push(it);
  });
  const span = g.to - g.from + 1;
  const pts = [...byDay.values()]
    .map(x => ({ ...x, yf: tlYearFrac(x.p.date), f: (tlYearFrac(x.p.date) * 12 - g.from) / span }))
    .sort((a, b) => a.f - b.f);
  if (!pts.length) return null;
  const pct = f => `${(f * 100).toFixed(3)}%`;
  const track = el('div', 'tl-track');
  const axis = el('div', 'tl-axis');
  axis.style.left = pct(pts[0].f);
  axis.style.width = pct(pts[pts.length - 1].f - pts[0].f);
  track.append(axis);
  const GAP = 0.03;   // of the year: about a label's width on a laptop
  let lastBelow = -1, lastAbove = -1;
  pts.forEach(({ p, items, f, yf }) => {
    let side;
    if (yf - lastBelow >= GAP) side = 'below';
    else if (yf - lastAbove >= GAP) side = 'above';
    else side = lastAbove < lastBelow ? 'above' : 'below';
    if (side === 'below') lastBelow = yf; else lastAbove = yf;
    const done = items.every(i => i.done);
    const label = `${MONTH_NAMES[p.date.getMonth()].slice(0, 3)} ${p.exact ? p.date.getDate() : '(' + p.word + ')'}`;
    const b = el('button', `tl-pt ${side}` + (done ? ' done' : '') + (p.exact ? '' : ' approx') + (items.some(i => i.star) ? ' star' : ''));
    b.type = 'button';
    b.style.left = pct(f);
    b.title = `${label}: ${items.map(i => i.text).join(' · ')}`;
    b.setAttribute('aria-label', b.title + (done ? ' (done)' : ''));
    b.append(el('span', null, p.exact ? String(p.date.getDate()) : p.word));
    b.addEventListener('click', () => {
      const at = tlLocate(items[0].id);
      if (at) { goalOpen = at.g.id; at.path.forEach(id => tlOpen.add(id)); }
      items.forEach(i => tlOpen.add(i.id));
      tlSel = items[0].id;
      renderTimeline();
      $('calTimeline').querySelector(`[data-item="${CSS.escape(items[0].id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    track.append(b);
  });
  return track;
}

// a goal's bar draws its key dates: the steps you starred
function tlBarItems(g) {
  return tlAllItems(g).filter(i => i.star);
}

function renderTimeline() {
  const y = calMonth.getFullYear();
  const now = new Date();
  const curM = y === now.getFullYear() ? now.getMonth() : -1;
  $('calTitle').textContent = String(y);
  const box = $('calTimeline');
  box.textContent = '';
  const inYear = goals.filter(g => g.year === y);
  const mine = inYear.filter(g => tlSec(g) === tlSection).sort((a, b) => a.from - b.from || a.to - b.to);

  const layout = el('div', 'tl-layout');
  const main = el('div', 'tl-main');
  const board = el('div', 'tl-board');
  // month headers, plus a faint column behind the bars
  for (let m = 0; m < 12; m++) {
    const col = el('div', 'tl-col' + (m === curM ? ' cur' : ''));
    col.style.gridColumn = String(m + 1);
    board.append(col);
    const h = el('button', 'tl-month' + (m === curM ? ' cur' : ''));
    h.append(el('span', 'tl-mlong', MONTH_NAMES[m].slice(0, 3)), el('span', 'tl-mshort', MONTH_NAMES[m][0]));   // J F M... on a phone
    h.type = 'button';
    h.style.gridColumn = String(m + 1);
    h.title = `Add a goal for ${MONTH_NAMES[m]}`;
    h.setAttribute('aria-label', `Add a goal for ${MONTH_NAMES[m]}`);
    h.addEventListener('click', () => openGoalForm(null, { from: m, to: m }));
    board.append(h);
  }

  if (mine.length) {
    mine.forEach(g => {
      const bar = el('div', 'tl-bar' + (g.id === goalEditing || g.id === goalOpen ? ' sel' : ''));
      bar.style.gridColumn = `${g.from + 1} / ${g.to + 2}`;
      const hit = el('button', 'tl-hit');
      hit.type = 'button';
      hit.setAttribute('aria-label', `${g.title}, ${monthSpan(g)}. ${g.id === goalOpen ? 'Close' : 'Open'}`);
      hit.setAttribute('aria-expanded', String(g.id === goalOpen));
      hit.title = g.title;
      hit.addEventListener('click', () => {
        goalOpen = goalOpen === g.id ? null : g.id;
        goalEditing = null; goalDraft = null; tlItemEdit = null; tlSel = null;
        renderTimeline();
      });
      const txt = el('div', 'tl-btext');
      txt.append(el('b', null, g.title));
      if (g.sub) txt.append(el('i', null, g.sub));
      const meta = (g.from === g.to ? '' : monthSpan(g)) + goalProgress(g);
      if (meta) txt.append(el('span', null, meta.replace(/^ · /, '')));
      bar.append(hit, txt);
      const track = tlTrack(g, tlBarItems(g));
      if (track) bar.append(track);
      board.append(bar);
    });
  } else {
    // the template: one empty slot per quarter, each a click away from a goal
    [[0, 2, 'Q1'], [3, 5, 'Q2'], [6, 8, 'Q3'], [9, 11, 'Q4']].forEach(([from, to, q]) => {
      const slot = el('button', 'tl-slot', `+ ${q} goal`);
      slot.type = 'button';
      slot.style.gridColumn = `${from + 1} / ${to + 2}`;
      slot.addEventListener('click', () => openGoalForm(null, { from, to }));
      board.append(slot);
    });
  }

  // today: a red line through the board; pinned to an edge with the date when this year isn't now
  const ty = now.getFullYear();
  const t = el('div', 'tl-today' + (y > ty ? ' before' : y < ty ? ' after' : ''));
  t.style.left = y === ty ? `${(tlYearFrac(now) * 100).toFixed(3)}%` : y > ty ? '0%' : '100%';
  t.append(el('span', null, y === ty ? 'Today' : `Today: ${MONTH_NAMES[now.getMonth()].slice(0, 3)} ${now.getDate()}, ${ty}`));
  board.append(t);
  main.append(board);

  // the three sections, one box each
  const side = el('div', 'tl-side');
  side.setAttribute('role', 'group');
  side.setAttribute('aria-label', 'Timeline section');
  TL_SECTIONS.forEach(s => {
    const list = inYear.filter(g => tlSec(g) === s.id);
    const b = el('button', 'tl-sec');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(s.id === tlSection));
    const items = list.flatMap(tlAllItems);
    const head = el('div', 'tl-sec-head');
    head.append(el('b', null, s.name), el('span', 'tl-count', items.length ? `${items.filter(i => i.done).length}/${items.length}` : ''));
    const nx = tlNext(list, y);
    b.append(head, el('span', 'tl-sec-next', nx ? `Next: ${nx.it.when} · ${nx.it.text}` : list.length ? `${list.length} goal${list.length > 1 ? 's' : ''}` : 'Nothing planned yet'));
    b.addEventListener('click', () => {
      if (tlSection === s.id) return;
      tlSection = s.id;
      try { localStorage.setItem('pomegranate-tl-section', s.id); } catch (e) {}
      goalOpen = null; goalEditing = null; goalDraft = null; tlItemEdit = null; tlSel = null;
      renderTimeline();
    });
    side.append(b);
  });
  layout.append(main, side);
  box.append(layout);

  // months holding more than three goals
  const busy = [];
  for (let m = 0; m < 12; m++) if (mine.filter(g => g.from <= m && m <= g.to).length > GOAL_LIMIT) busy.push(MONTH_NAMES[m]);
  if (busy.length) box.append(el('p', 'tl-warn', `${busy.join(', ')} ${busy.length > 1 ? 'have' : 'has'} more than ${GOAL_LIMIT} goals. Fewer goals are easier to keep.`));

  const open = mine.find(g => g.id === goalOpen);
  if (open && goalEditing !== open.id) box.append(goalDetail(open));
  box.append(goalForm(y));
  box.append(goalBackup());
  // place the project timelines now, so their cards never show unplaced for a frame
  box.querySelectorAll('.tl-pline').forEach(w => w.layout && w.layout());
}

// a small inline form: fields [{key, label, value, wide}], buttons Save / Cancel / (Delete)
function tlInline(fields, onSave, onDelete) {
  const f = el('form', 'tl-inline');
  f.autocomplete = 'off';
  const inputs = {};
  fields.forEach(d => {
    const i = el(d.area ? 'textarea' : 'input');
    i.placeholder = d.label;
    i.setAttribute('aria-label', d.label);
    i.value = d.value || '';
    if (d.wide) i.className = 'wide';
    if (d.area) i.rows = 2;
    inputs[d.key] = i;
    f.append(i);
  });
  const acts = el('div', 'tl-actions');
  const s = el('button', 'small primary', 'Save'); s.type = 'submit';
  const c = el('button', 'small', 'Cancel'); c.type = 'button';
  c.addEventListener('click', () => { tlItemEdit = null; renderTimeline(); });
  acts.append(s, c);
  if (onDelete) {
    const d = el('button', 'small tl-del', 'Delete'); d.type = 'button';
    d.addEventListener('click', onDelete);
    acts.append(d);
  }
  f.append(acts);
  f.addEventListener('submit', e => {
    e.preventDefault();
    const v = {};
    for (const k in inputs) v[k] = inputs[k].value.trim();
    if (!v[fields[0].key]) { inputs[fields[0].key].focus(); return; }
    onSave(v);
    tlItemEdit = null;
    saveGoals();
    renderTimeline();
  });
  return f;
}

function tlEditBtn(label, id) {
  const b = el('button', 'small tl-edit', label);
  b.type = 'button';
  b.addEventListener('click', () => {
    tlItemEdit = id;
    renderTimeline();
    $('calTimeline').querySelector('.tl-inline input')?.focus();
  });
  return b;
}

// remove x from list, with an Undo toast
function tlRemove(list, x, what) {
  const i = list.indexOf(x);
  list.splice(i, 1);
  tlItemEdit = null;
  saveGoals();
  renderTimeline();
  toast(`${what} deleted`, 'Undo', () => { list.splice(i, 0, x); saveGoals(); renderTimeline(); });
}

// × on a step: delete it straight away (the toast offers Undo)
function tlDelBtn(list, it) {
  const b = el('button', 'tl-del', '×');
  b.type = 'button';
  b.title = 'Delete step';
  b.setAttribute('aria-label', `Delete ${it.text}`);
  b.addEventListener('click', () => { if (tlSel === it.id) tlSel = null; tlRemove(list, it, 'Step'); });
  return b;
}

let tlSel = null;   // id of the step picked on a project's timeline (its details show under it)

function tlStarBtn(it) {
  const star = el('button', 'tl-star', it.star ? '★' : '☆');
  star.type = 'button';
  star.setAttribute('aria-pressed', String(!!it.star));
  star.setAttribute('aria-label', it.star ? `Unstar ${it.text}` : `Star ${it.text} as a key date`);
  star.title = it.star ? 'Key date: shows on the bar above (click to unstar)' : 'Star as a key date';
  star.addEventListener('click', () => { it.star = !it.star || undefined; saveGoals(); renderTimeline(); });
  return star;
}
function tlCheck(it) {
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = !!it.done;
  cb.setAttribute('aria-label', `Done: ${it.text}`);
  cb.addEventListener('change', () => { it.done = cb.checked; saveGoals(); renderTimeline(); });
  return cb;
}
function tlEditForm(n, it) {
  return tlInline([
    { key: 'text', label: 'Step', value: it.text, wide: true },
    { key: 'when', label: 'When (e.g. Jan 31)', value: it.when },
    { key: 'note', label: 'Details (optional)', value: it.note, wide: true, area: true },
  ], v => { it.text = v.text; it.when = v.when || undefined; it.note = v.note || undefined; }, () => tlRemove(n.items, it, 'Step'));
}

// A project's dated steps along a line that fills the width. Spacing follows the dates,
// but no two steps sit closer than a card allows, so Jan 1 and Jan 3 stay readable next to
// Apr 2 (the line scrolls sideways only if it must). Cards take turns above and below.
// Narrow screens get the same steps down a vertical line.
function tlLine(n, y, dated) {
  const byDay = new Map();
  dated.forEach(({ it, p }) => {
    const k = p.date.getTime();
    if (!byDay.has(k)) byDay.set(k, { p, items: [] });
    byDay.get(k).items.push(it);
  });
  const evs = [...byDay.values()].sort((a, b) => a.p.date - b.p.date);
  const wrap = el('div', 'tl-pline');
  const inner = el('div', 'tl-pline-in');
  const line = el('div', 'tl-pl-line');
  inner.append(line);
  const nodes = evs.map(({ p, items }, i) => {
    const ev = el('div', 'tl-ev ' + (i % 2 ? 'below' : 'above') + (items.every(x => x.done) ? ' done' : '') + (items.some(x => x.star) ? ' star' : ''));
    ev.append(el('i', 'tl-evdot'));
    const card = el('div', 'tl-evcard');
    card.append(el('time', null, p.exact ? `${MONTH_NAMES[p.date.getMonth()].slice(0, 3)} ${p.date.getDate()}` : items[0].when));
    items.forEach(it => {
      const row = el('div', 'tl-evrow' + (it.done ? ' done' : '') + (it.id === tlSel ? ' sel' : ''));
      row.dataset.item = it.id;
      const t = el('button', 'tl-evtext', it.text);
      t.type = 'button';
      t.title = it.note ? 'Show details' : 'Show options';
      if (it.note) t.classList.add('more');
      t.setAttribute('aria-expanded', String(it.id === tlSel));
      t.addEventListener('click', () => { tlSel = tlSel === it.id ? null : it.id; tlItemEdit = null; renderTimeline(); });
      row.append(tlCheck(it), t, tlStarBtn(it), tlDelBtn(n.items, it));
      card.append(row);
    });
    ev.append(card, el('i', 'tl-evtail'));
    inner.append(ev);
    return { ev, card, t: p.date.getTime() };
  });
  // today, placed between the steps around it
  const now = Date.now();
  let today = null;
  if (nodes.length > 1 && now >= nodes[0].t && now <= nodes[nodes.length - 1].t) {
    today = el('div', 'tl-pl-today');
    today.append(el('span', null, 'Today'));
    inner.append(today);
  }
  wrap.append(inner);

  // cards grow into the free space on their side of the line (up to MAXW) so they stay short;
  // dates that are close together get pushed apart just enough for MINW-wide cards
  const MINW = 160, MAXW = 320, GAP = 12, EDGE = MINW / 2 + 8, NEXT = 90, SAME = MINW + GAP;
  const lay = () => {
    const W = wrap.clientWidth;
    if (!W) return;
    const vert = W < 560;
    wrap.classList.toggle('vert', vert);
    if (vert) {
      [inner, line, ...nodes.flatMap(x => [x.ev, x.card])].forEach(e => { e.style.cssText = ''; });
      if (today) today.style.cssText = 'display:none';
      return;
    }
    const t0 = nodes[0].t, t1 = nodes[nodes.length - 1].t;
    const x = nodes.map(nd => nodes.length === 1 ? W / 2 : EDGE + (t1 > t0 ? (nd.t - t0) / (t1 - t0) : 0) * (W - 2 * EDGE));
    for (let i = 1; i < x.length; i++) {
      x[i] = Math.max(x[i], x[i - 1] + NEXT);
      if (i > 1) x[i] = Math.max(x[i], x[i - 2] + SAME);
    }
    const width = Math.max(W, x[x.length - 1] + EDGE);
    // each side gets the room halfway to its neighbours on the same side
    const box = [];
    [0, 1].forEach(side => {
      const ids = nodes.map((_, i) => i).filter(i => i % 2 === side);
      ids.forEach((i, k) => {
        const L = k ? (x[ids[k - 1]] + x[i]) / 2 + GAP / 2 : 1;
        const R = k < ids.length - 1 ? (x[i] + x[ids[k + 1]]) / 2 - GAP / 2 : width - 1;
        const w = Math.max(MINW, Math.min(MAXW, R - L));
        const c = Math.min(Math.max(x[i], L + w / 2), R - w / 2);
        box[i] = { w, left: c - w / 2 - x[i] };
      });
    });
    nodes.forEach((nd, i) => { nd.card.style.cssText = `width:${box[i].w}px;left:${box[i].left}px`; });
    let up = 0, down = 0;
    nodes.forEach((nd, i) => { const h = nd.card.offsetHeight; if (i % 2) down = Math.max(down, h); else up = Math.max(up, h); });
    const ly = up + 18;
    inner.style.width = width + 'px';
    inner.style.height = (ly + 18 + down + 4) + 'px';
    line.style.cssText = `top:${ly}px;left:${x[0]}px;width:${x[x.length - 1] - x[0]}px`;
    nodes.forEach((nd, i) => {
      nd.ev.style.cssText = `left:${x[i]}px;top:${ly}px`;
      nd.card.style.top = `${i % 2 ? 16 : -16 - nd.card.offsetHeight}px`;
    });
    if (today) {
      let i = 0;
      while (i < nodes.length - 2 && nodes[i + 1].t < now) i++;
      const f = (now - nodes[i].t) / Math.max(1, nodes[i + 1].t - nodes[i].t);
      today.style.cssText = `left:${x[i] + f * (x[i + 1] - x[i])}px`;
    }
  };
  wrap.layout = lay;
  const ro = new ResizeObserver(lay);
  ro.observe(wrap);
  return wrap;
}

// a goal's or an area's steps: the dated ones on a timeline, the rest as a checklist;
// asList (Personal growth, which goes month by month) keeps every step in the checklist
function tlSteps(n, y, asList) {
  n.items = n.items || [];
  const box = el('div', 'tl-steps');
  const dated = [], plain = [];
  n.items.forEach(it => { const p = asList ? null : tlParseWhen(it.when, y); if (p) dated.push({ it, p }); else plain.push(it); });
  if (dated.length) {
    box.append(tlLine(n, y, dated));
    const sel = dated.find(d => d.it.id === tlSel);
    if (sel) {
      const it = sel.it;
      const panel = el('div', 'tl-selpanel');
      if (tlItemEdit === it.id) panel.append(tlEditForm(n, it));
      else {
        const head = el('div', 'tl-selhead');
        head.append(el('b', null, `${it.when}: ${it.text}`), tlEditBtn('Edit', it.id));
        panel.append(head);
        if (it.note) panel.append(el('p', 'tl-note', it.note));
      }
      box.append(panel);
    }
  }
  if (plain.length) {
    const ul = el('ul', 'tl-items');
    plain.forEach(it => {
      const li = el('li', 'tl-item' + (it.done ? ' done' : ''));
      li.dataset.item = it.id;
      if (tlItemEdit === it.id) { li.append(tlEditForm(n, it)); ul.append(li); return; }
      const row = el('div', 'tl-irow');
      row.append(tlCheck(it));
      if (it.when) row.append(el('time', null, it.when));
      const txt = el(it.note ? 'button' : 'span', 'tl-itext', it.text);
      if (it.note) {
        txt.type = 'button';
        txt.setAttribute('aria-expanded', String(tlOpen.has(it.id)));
        txt.addEventListener('click', () => { tlOpen.has(it.id) ? tlOpen.delete(it.id) : tlOpen.add(it.id); renderTimeline(); });
        txt.classList.add('more');
      }
      row.append(txt, tlStarBtn(it), tlEditBtn('Edit', it.id), tlDelBtn(n.items, it));
      li.append(row);
      if (it.note && tlOpen.has(it.id)) li.append(el('p', 'tl-note', it.note));
      ul.append(li);
    });
    box.append(ul);
  }
  return n.items.length ? box : null;
}

// "Add step" / "Add area" under a goal or an area; kids is the list a new area goes in
function tlAddForm(n, kidsKey, areaLabel, editId) {
  const add = el('form', 'tl-add');
  add.autocomplete = 'off';
  const ai = el('input');
  ai.placeholder = `Add a step or ${areaLabel.toLowerCase()}`;
  ai.setAttribute('aria-label', `Add to ${n.title}`);
  ai.dataset.node = n.id;
  const ab = el('button', 'small', 'Add step'); ab.type = 'submit'; ab.value = 'step';
  const as = el('button', 'small', `Add ${areaLabel.toLowerCase()}`); as.type = 'submit'; as.value = 'sub';
  as.title = `A group with its own steps inside ${n.title}`;
  // optional date: a dated step goes on the timeline, an undated one in the checklist
  const ad = el('input', 'tl-adate');
  ad.type = 'date';
  ad.title = 'Date (optional): dated steps go on the timeline';
  ad.setAttribute('aria-label', `Date for the new step in ${n.title} (optional)`);
  const yr = n.year || calMonth.getFullYear();
  ad.min = `${yr}-01-01`; ad.max = `${yr}-12-31`;
  add.append(ai, ad, ab, as);
  if (editId && tlItemEdit !== editId) add.append(tlEditBtn('Edit', editId));
  add.addEventListener('submit', e => {
    e.preventDefault();
    const t = ai.value.trim();
    if (!t) { ai.focus(); return; }
    if (e.submitter && e.submitter.value === 'sub') {
      const c = { id: goalId('a'), title: t, items: [] };
      (n[kidsKey] = n[kidsKey] || []).push(c);
      tlOpen.add(c.id);
    } else {
      const it = { id: goalId('i'), text: t };
      const dm = /^\d{4}-(\d{2})-(\d{2})$/.exec(ad.value);
      if (dm) it.when = `${MONTH_NAMES[Number(dm[1]) - 1].slice(0, 3)} ${Number(dm[2])}`;
      (n.items = n.items || []).push(it);
    }
    saveGoals();
    renderTimeline();
    $('calTimeline').querySelector(`input[data-node="${CSS.escape(n.id)}"]`)?.focus();
  });
  return add;
}

// one area (or sub-area): a row that opens into its sub-areas, then its steps
function tlNode(g, n, list) {
  const d = el('details', 'tl-area');
  d.open = tlOpen.has(n.id);
  d.addEventListener('toggle', () => { if (d.open) tlOpen.add(n.id); else tlOpen.delete(n.id); });
  const sum = el('summary');
  const st = el('div', 'tl-atext');
  st.append(el('b', null, n.title));
  if (n.sub) st.append(el('span', null, n.sub));
  const all = tlAllItems(n);
  sum.append(st, el('span', 'tl-count', all.length ? `${all.filter(i => i.done).length}/${all.length}` : ''));
  d.append(sum);

  const body = el('div', 'tl-abody');
  if (tlItemEdit === n.id) {
    body.append(tlInline([
      { key: 'title', label: 'Name', value: n.title },
      { key: 'sub', label: 'One-line goal (optional)', value: n.sub, wide: true },
    ], v => { n.title = v.title; n.sub = v.sub || undefined; }, () => tlRemove(list, n, 'Area')));
  }
  tlKids(n).forEach(c => body.append(tlNode(g, c, n.children)));
  const steps = tlSteps(n, g.year, tlSec(g) === 'growth');
  if (steps) body.append(steps);
  body.append(tlAddForm(n, 'children', 'Sub-area', n.id));
  d.append(body);
  return d;
}

function goalDetail(g) {
  g.areas = g.areas || [];
  const wrap = el('section', 'tl-detail box pad');
  const head = el('div', 'tl-dhead');
  const ht = el('div');
  ht.append(el('h3', null, g.sub ? `${g.title}: ${g.sub}` : g.title), el('p', 'tl-dsub', monthSpan(g) + goalProgress(g)));
  const edit = el('button', 'small', 'Edit goal');
  edit.type = 'button';
  edit.addEventListener('click', () => openGoalForm(g.id));
  head.append(ht, edit);
  wrap.append(head);

  g.areas.forEach(a => wrap.append(tlNode(g, a, g.areas)));
  const steps = tlSteps(g, g.year, tlSec(g) === 'growth');
  if (steps) wrap.append(steps);
  if (!g.areas.length && !steps) wrap.append(el('p', 'tl-intro', 'Add steps with dates, or split this goal into areas (like one per project) first.'));
  wrap.append(tlAddForm(g, 'areas', 'Area'));
  return wrap;
}

// Copy every goal as JSON, or paste JSON to add goals (a goal with the same id is replaced)
function goalBackup() {
  const d = el('details', 'tl-backup');
  d.append(el('summary', null, 'Back up or import goals'));
  const ta = el('textarea');
  ta.rows = 4;
  ta.placeholder = 'Paste goals here to import them';
  ta.setAttribute('aria-label', 'Goals as JSON');
  const acts = el('div', 'tl-actions');
  const cp = el('button', 'small', 'Copy all goals'); cp.type = 'button';
  cp.addEventListener('click', () => {
    navigator.clipboard.writeText(JSON.stringify(goals, null, 1)).then(() => toast('Goals copied'), () => toast('Copy failed'));
  });
  const im = el('button', 'small primary', 'Import'); im.type = 'button';
  im.addEventListener('click', () => {
    let list;
    try { list = JSON.parse(ta.value); } catch (e) { toast('That isn’t valid JSON'); return; }
    if (!Array.isArray(list)) list = [list];
    const ok = list.filter(g => isPlainObj(g) && typeof g.title === 'string' && Number.isInteger(g.year)
      && Number.isInteger(g.from) && Number.isInteger(g.to) && g.from >= 0 && g.to <= 11 && g.from <= g.to);
    if (!ok.length) { toast('No goals found in that text'); return; }
    const before = goals.slice();
    ok.forEach(g => {
      g.id = typeof g.id === 'string' && g.id ? g.id : goalId('g');
      const i = goals.findIndex(x => x.id === g.id);
      if (i >= 0) goals[i] = g; else goals.push(g);
    });
    saveGoals();
    ta.value = '';
    calMonth = new Date(ok[0].year, calMonth.getMonth(), 1);
    if (TL_SECTIONS.some(x => x.id === ok[0].section)) tlSection = ok[0].section;
    goalOpen = ok[0].id;
    renderTimeline();
    toast(`Imported ${ok.length} goal${ok.length > 1 ? 's' : ''}`, 'Undo', () => { goals = before; saveGoals(); renderTimeline(); });
  });
  acts.append(im, cp);
  d.append(ta, acts);
  return d;
}

function openGoalForm(id, draft) {
  goalEditing = id;
  goalDraft = draft || null;
  renderTimeline();
  const i = $('calTimeline').querySelector('.tl-form input');
  if (i) i.focus();
}

function goalForm(y) {
  const g = goalEditing ? goals.find(x => x.id === goalEditing) : null;
  const form = el('form', 'tl-form box pad');
  form.autocomplete = 'off';
  form.append(el('h3', null, g ? 'Edit goal' : 'Add a goal'));
  const row = el('div', 'tl-form-row');
  const title = el('input');
  title.placeholder = 'e.g. Run a 10K, finish the desk robot, read 6 books';
  title.setAttribute('aria-label', 'Goal');
  title.maxLength = 80;
  title.value = g ? g.title : '';
  const pick = (label, val) => {
    const s = el('select');
    s.setAttribute('aria-label', label);
    MONTH_NAMES.forEach((n, i) => { const o = el('option', null, n); o.value = String(i); s.append(o); });
    s.value = String(val);
    return s;
  };
  const thisMonth = new Date().getFullYear() === y ? new Date().getMonth() : 0;
  const from = pick('From month', g ? g.from : goalDraft ? goalDraft.from : thisMonth);
  const to = pick('To month', g ? g.to : goalDraft ? goalDraft.to : Number(from.value));
  from.addEventListener('change', () => { if (Number(to.value) < Number(from.value)) to.value = from.value; });
  to.addEventListener('change', () => { if (Number(to.value) < Number(from.value)) from.value = to.value; });
  row.append(title, from, el('span', 'tl-to', 'to'), to);
  const sub = el('input');
  sub.placeholder = 'Theme, optional (e.g. The grind)';
  sub.setAttribute('aria-label', 'Theme');
  sub.maxLength = 60;
  sub.value = g && g.sub ? g.sub : '';
  sub.className = 'tl-subin';
  form.append(row, sub);

  const actions = el('div', 'tl-actions');
  const save = el('button', 'small primary', g ? 'Save' : 'Add goal');
  save.type = 'submit';
  actions.append(save);
  if (g || goalDraft) {
    const cancel = el('button', 'small', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => { goalEditing = null; goalDraft = null; renderTimeline(); });
    actions.append(cancel);
  }
  if (g) {
    const del = el('button', 'small tl-del', 'Delete');
    del.type = 'button';
    del.addEventListener('click', () => {
      const i = goals.indexOf(g);
      goals.splice(i, 1);
      saveGoals();
      goalEditing = null;
      if (goalOpen === g.id) goalOpen = null;
      renderTimeline();
      toast('Goal deleted', 'Undo', () => { goals.splice(i, 0, g); saveGoals(); renderTimeline(); });
    });
    actions.append(del);
  }
  form.append(actions);

  form.addEventListener('submit', e => {
    e.preventDefault();
    const t = title.value.trim();
    if (!t) { title.focus(); return; }
    const a = Number(from.value), b = Math.max(a, Number(to.value));
    const s = sub.value.trim() || undefined;
    if (g) Object.assign(g, { title: t, sub: s, from: a, to: b });
    else { const n = { id: goalId('g'), year: y, section: tlSection, title: t, sub: s, from: a, to: b, areas: [] }; goals.push(n); goalOpen = n.id; }
    saveGoals();
    goalEditing = null;
    goalDraft = null;
    renderTimeline();
  });
  return form;
}

// ----------------------------------------------------------------- month view
function renderCalMonth() {
  const today = dayKey(Date.now());
  $('calTitle').textContent = `${MONTH_NAMES[calMonth.getMonth()]} ${calMonth.getFullYear()}`;
  const grid = $('calGrid');
  grid.textContent = '';
  DOW.forEach(d => grid.append(el('div', 'cal-dow', d)));
  const keyDays = tlKeyDays();

  // start on the Monday on/before the 1st; show whole weeks
  const start = new Date(calMonth);
  start.setDate(1 - ((calMonth.getDay() + 6) % 7));
  const last = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 0);
  const cells = Math.ceil((((calMonth.getDay() + 6) % 7) + last.getDate()) / 7) * 7;

  for (let i = 0; i < cells; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const k = dayKey(d);
    const inMonth = d.getMonth() === calMonth.getMonth();
    const cell = el('button', 'cal-cell' + (inMonth ? '' : ' out') + (k === today ? ' today' : '') + (k === calSelected ? ' sel' : ''));
    cell.type = 'button';

    const top = el('div', 'c-top');
    top.append(el('span', 'c-date', String(d.getDate())));
    const badges = el('span', 'c-badges');
    const sc = dayScore(k);
    // plain numbers only: no rating colors, icons or emojis. Every cell is the same size;
    // tasks that don't fit are counted, and clicking the day lists them all below.
    const je = typeof journalEntry === 'function' ? journalEntry(k) : null;
    if (je && isRated(je)) {
      const mb = el('span', 'c-mood', ratingText(ratingLo(je), ratingHi(je)));
      mb.title = 'Day rating';
      badges.append(mb);
    }
    if (sc) {
      const sb = el('span', 'c-score', String(sc.score));
      sb.title = 'Productivity score';
      badges.append(sb);
    }
    top.append(badges);
    cell.append(top);
    // important (starred) days: a green outline, whatever the calendar shows
    const jx = typeof journalEntry === 'function' ? journalEntry(k) : null;
    const imp = typeof isImportant === 'function' && isImportant(jx);
    if (imp) cell.classList.add('important');
    const mchips = jx && typeof entryMoods === 'function' && entryMoods(jx).length ? true : null;

    // key dates from the timeline: the cell is tinted and names the first one
    const key = keyDays.get(k);
    if (key) { cell.classList.add('key'); cell.append(el('div', 'c-key', key.join(' · '))); }
    const due = tasksDueOn(k);
    const room = key ? CAL_TASKS - 1 : CAL_TASKS;
    const fit = due.length > room ? room - 1 : room;   // leave a line for "+N more"
    due.slice(0, fit).forEach(t => cell.append(el('div', 'c-task' + (t.done ? ' done' : ''), t.title)));
    if (due.length > fit) cell.append(el('div', 'c-more', `+${due.length - fit} more`));
    if (due.length) {
      const dots = el('div', 'c-dots');
      due.slice(0, 6).forEach(t => dots.append(el('i', t.done ? 'done' : null)));
      cell.append(dots);
    }

    const label = [d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })];
    if (key) label.push(`key date: ${key.join(', ')}`);
    if (imp) label.push('important day');
    if (mchips) label.push(`feeling ${moodNames(jx)}`);
    if (je) label.push(isRated(je) ? `day rated ${ratingText(ratingLo(je), ratingHi(je))} out of 10` : 'journal written, not rated');
    const jc = je ? entryClips(je) : null;
    if (jc) label.push(`${jc.n} video clip${jc.n === 1 ? '' : 's'}, ${fmtClipLen(jc.dur)}`);
    if (sc) label.push(`productivity score ${sc.score}`);
    if (due.length) label.push(`${due.length} task${due.length > 1 ? 's' : ''} due`);
    cell.setAttribute('aria-label', label.join(', '));
    cell.setAttribute('aria-pressed', String(k === calSelected));
    cell.addEventListener('click', () => {
      calSelected = k;
      editingId = null;
      if (!inMonth) calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
      renderCalendar();
    });
    grid.append(cell);
  }
  renderCalDay();
}

function renderCalDay() {
  const k = calSelected;
  const today = dayKey(Date.now());
  const box = $('calDay');
  box.textContent = '';
  const d = keyToDate(k);

  const head = el('div', 'day-head');
  const je0 = typeof journalEntry === 'function' ? journalEntry(k) : null;
  const h3 = el('h3', null, d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
  head.append(h3);
  const sc = dayScore(k);
  if (sc) {
    const s = el('span', 'score-label');
    s.append('Score ', el('b', null, String(sc.score)));
    head.append(s);
  } else if (k > today) {
    head.append(el('span', 'score-label', 'Upcoming'));
  }
  box.append(head);

  // journal entry for the day
  const je = typeof journalEntry === 'function' ? journalEntry(k) : null;
  if (je || k <= today) {
    const jbox = el('div', 'day-journal');
    const jh = el('div', 'day-journal-head');
    const jt = el('b', null, 'Journal');
    jh.append(jt);
    if (je) jh.append(isRated(je) ? el('span', 'day-rating', `${ratingText(ratingLo(je), ratingHi(je))}/10`) : el('span', 'j-unrated', 'Not rated'));
    const imp = isImportant(je);
    const star = el('button', 'small j-star-btn', imp ? 'Important' : 'Mark important');
    star.type = 'button';
    star.setAttribute('aria-pressed', String(imp));
    star.title = imp ? 'Unstar this day' : 'Star this day so it stands out on the calendar';
    star.addEventListener('click', () => {
      setImportant(k, !imp);
      renderCalendar();
      toast(imp ? 'Unstarred' : 'Marked as an important day');
    });
    jh.append(star);
    const jbtn = el('button', 'small', je ? 'Edit' : 'Write about this day');
    jbtn.type = 'button';
    jbtn.classList.add('j-edit-btn');
    jbtn.addEventListener('click', () => openJournal(k));
    jh.append(jbtn);
    jbox.append(jh);
    const chips = je ? moodChips(je) : null;
    if (chips) jbox.append(chips);
    if (je && je.text) jbox.append(el('p', 'day-journal-text', je.text));
    const jc = je ? entryClips(je) : null;
    if (jc) jbox.append(el('p', 'day-journal-clips', `${jc.n} video clip${jc.n === 1 ? '' : 's'} · ${fmtClipLen(jc.dur)}`));
    box.append(jbox);
  }

  // sleep: the night that ended this morning
  const se = typeof sleepEntry === 'function' ? sleepEntry(k) : null;
  if (se || k <= today) {
    const sbox = el('div', 'day-sleep');
    sbox.append(el('b', null, 'Sleep'));
    if (se) {
      const min = sleepMinutes(se);
      sbox.append(
        el('span', 's-badge ' + sleepCls(min), fmtSleep(min)),
        el('span', 'day-sleep-times', `${fmtTimeOfDay(se.bed)} – ${fmtTimeOfDay(se.wake)}` + (se.quality ? ` · ${QUALITY_WORD[se.quality]}` : '')),
      );
    } else {
      sbox.append(el('span', 'day-sleep-times', 'Not logged'));
    }
    const sbtn = el('button', 'small', se ? 'Edit' : 'Log sleep');
    sbtn.type = 'button';
    sbtn.addEventListener('click', () => openSleep(k));
    sbox.append(sbtn);
    box.append(sbox);
  }

  const day = peekDay(k);
  if (deskOf(day) >= 1) {
    const stats = el('div', 'day-stats');
    [['Desk time', fmtSecs(deskOf(day))], ['Focused', fmtSecs(day.focus)], ['Break', fmtSecs(day.brk)], ['Focus blocks', String(day.blocks)]]
      .forEach(([l, v]) => { const c = el('div'); c.append(el('b', null, v), el('span', null, l)); stats.append(c); });
    box.append(stats);
  }
  if (sc) {
    const parts = el('div', 'score-parts');
    parts.style.marginTop = '12px';
    renderScoreParts(parts, sc);
    box.append(parts);
  }

  // tasks due that day
  const due = tasksDueOn(k);
  box.append(el('h4', 'day-sub', due.length ? `Tasks due (${due.filter(t => t.done).length}/${due.length} done)` : 'Tasks due'));
  if (!due.length) box.append(el('div', 'task-empty', k < today ? 'No tasks were due this day.' : 'Nothing due yet.'));
  due.forEach(t => box.append(t.id === editingId
    ? taskEditor(t, renderCalendar)
    : taskRow(t, { hideDue: true, onEdit: renderCalendar })));

  // tasks finished that day but due another day
  const extra = tasks.items.filter(t => t.done && dayKey(t.done) === k && t.due !== k);
  if (extra.length) {
    box.append(el('h4', 'day-sub', 'Also finished'));
    extra.forEach(t => box.append(taskRow(t, { onEdit: renderCalendar })));
  }

  // quick add for this day
  if (k >= today) {
    const form = el('form', 'day-add');
    const input = el('input');
    input.placeholder = `Add a task for ${fmtDue(k)}… (!high d3 #course work too)`;
    input.setAttribute('aria-label', 'New task for this day');
    const btn = el('button', 'small primary', 'Add');
    btn.type = 'submit';
    form.append(input, btn);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const p = parseQuickAdd(input.value);
      if (!p.title) return;
      addTask({ title: p.title, due: p.due || k, priority: p.priority, difficulty: p.difficulty, project: p.project, repeat: p.repeat });
      renderCalendar();
      setTimeout(() => { const i = $('calDay').querySelector('.day-add input'); if (i) i.focus(); }, 0);
    });
    box.append(form);
  }

  // sessions
  if ((day.sessions || []).length) {
    box.append(el('h4', 'day-sub', 'Sessions'));
    const ul = el('ul', 'sessions');
    renderSessions(day, ul, '');
    box.append(ul);
  }
}

// month view steps a month; year and timeline step a year
function calStep(dir) {
  const n = calView === 'month' ? 1 : 12;
  calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + dir * n, 1);
  goalEditing = null;
  goalDraft = null;
  renderCalendar();
}
$('calPrev').addEventListener('click', () => calStep(-1));
$('calNext').addEventListener('click', () => calStep(1));
document.querySelectorAll('[data-calview]').forEach(b => b.addEventListener('click', () => setCalView(b.dataset.calview)));
$('calToday').addEventListener('click', () => {
  const d = new Date();
  calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  calSelected = dayKey(d);
  renderCalendar();
});

