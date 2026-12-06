// ================================================================= CALENDAR
// Three views: Month, Year (twelve small months) and Timeline (goals for the year).
// Month view: each day shows its day rating and productivity score as plain numbers and
// the tasks due that day. Every cell is the same size; starred days get a green outline.
// Clicking a day opens its details (all its tasks) below the grid.

let calMonth = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
let calSelected = dayKey(Date.now());
let calMode = 'both';   // what the calendar colors: 'both', 'score' (productivity) or 'mood' (journal rating)
try { const m = localStorage.getItem('pomodoro-calmode'); if (['both', 'score', 'mood'].includes(m)) calMode = m; } catch (e) {}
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
  $('calModeSeg').hidden = !isMonth;
  $('calGrid').hidden = !isMonth;
  $('calLegends').hidden = !isMonth;
  $('calDay').hidden = !isMonth;
  $('calYear').hidden = calView !== 'year';
  $('calTimeline').hidden = calView !== 'timeline';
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
      const b = el('button', 'cy-day' + (k === today ? ' today' : '') + (imp ? ' important' : '') + (dueDays.has(k) ? ' due' : ''), String(d));
      b.type = 'button';
      const label = [date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })];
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
// The year from January to December with a few big goals, each spanning one month or a
// run of months. Clicking a goal opens it below the board: its areas (Projects, Fitness...)
// open into checklists, and an item with a note opens once more to show it.
// A goal: {id, year, title, sub?, from, to, areas?: [{id, title, sub?, items: [{id, text, when?, note?, done?}]}]}
// Saved on this device only for now (not synced); the backup box copies and imports JSON.
const GOALS_KEY = 'pomegranate-goals';
const GOAL_LIMIT = 3;   // goals a month should hold at most
let goals = [];
try { const g = JSON.parse(localStorage.getItem(GOALS_KEY) || '[]'); if (Array.isArray(g)) goals = g; } catch (e) {}
let goalEditing = null;   // id of the goal open in the form, or null for a new one
let goalDraft = null;     // {from, to} prefilled by clicking a month or an empty slot
let goalOpen = null;      // id of the goal whose detail shows under the board
const tlOpen = new Set(); // ids of areas and items opened, kept across re-renders
let tlItemEdit = null;    // id of the item (or area) being edited inline
const goalId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function saveGoals() {
  try { localStorage.setItem(GOALS_KEY, JSON.stringify(goals)); } catch (e) {}
}

function monthSpan(g) {
  if (g.from === g.to) return MONTH_NAMES[g.from];
  return `${MONTH_NAMES[g.from].slice(0, 3)} – ${MONTH_NAMES[g.to].slice(0, 3)}`;
}

function renderTimeline() {
  const y = calMonth.getFullYear();
  const now = new Date();
  const curM = y === now.getFullYear() ? now.getMonth() : -1;
  $('calTitle').textContent = String(y);
  const box = $('calTimeline');
  box.textContent = '';
  const mine = goals.filter(g => g.year === y).sort((a, b) => a.from - b.from || a.to - b.to);

  box.append(el('p', 'tl-intro', `Plan ${y}: one to three big goals at a time, each for a month or a few months.`));

  const scroller = el('div', 'tl-scroll');
  const board = el('div', 'tl-board');
  // month headers, plus a faint column behind the bars
  for (let m = 0; m < 12; m++) {
    const col = el('div', 'tl-col' + (m === curM ? ' cur' : ''));
    col.style.gridColumn = String(m + 1);
    board.append(col);
    const h = el('button', 'tl-month' + (m === curM ? ' cur' : ''), MONTH_NAMES[m].slice(0, 3));
    h.type = 'button';
    h.style.gridColumn = String(m + 1);
    h.title = `Add a goal for ${MONTH_NAMES[m]}`;
    h.setAttribute('aria-label', `Add a goal for ${MONTH_NAMES[m]}`);
    h.addEventListener('click', () => openGoalForm(null, { from: m, to: m }));
    board.append(h);
  }

  if (mine.length) {
    mine.forEach((g, i) => {
      const bar = el('button', 'tl-bar' + (g.id === goalEditing || g.id === goalOpen ? ' sel' : ''));
      bar.type = 'button';
      bar.style.gridColumn = `${g.from + 1} / ${g.to + 2}`;
      bar.dataset.tone = String(i % 3);
      bar.append(el('b', null, g.title));
      if (g.sub) bar.append(el('i', null, g.sub));
      bar.append(el('span', null, monthSpan(g) + goalProgress(g)));
      bar.setAttribute('aria-label', `${g.title}, ${monthSpan(g)}. ${g.id === goalOpen ? 'Close' : 'Open'}`);
      bar.setAttribute('aria-expanded', String(g.id === goalOpen));
      bar.title = g.title;
      bar.addEventListener('click', () => {
        goalOpen = goalOpen === g.id ? null : g.id;
        goalEditing = null; goalDraft = null; tlItemEdit = null;
        renderTimeline();
        if (goalOpen) $('calTimeline').querySelector('.tl-detail')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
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
  scroller.append(board);
  box.append(scroller);

  // months holding more than three goals
  const busy = [];
  for (let m = 0; m < 12; m++) if (mine.filter(g => g.from <= m && m <= g.to).length > GOAL_LIMIT) busy.push(MONTH_NAMES[m]);
  if (busy.length) box.append(el('p', 'tl-warn', `${busy.join(', ')} ${busy.length > 1 ? 'have' : 'has'} more than ${GOAL_LIMIT} goals. Fewer goals are easier to keep.`));

  const open = mine.find(g => g.id === goalOpen);
  if (open && goalEditing !== open.id) box.append(goalDetail(open));
  box.append(goalForm(y));
  box.append(goalBackup());
}

// " · 3/8" when a goal has checklist items
function goalProgress(g) {
  const items = (g.areas || []).flatMap(tlAllItems);
  return items.length ? ` · ${items.filter(i => i.done).length}/${items.length}` : '';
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

// every step under an area, its sub-areas included
function tlAllItems(n) {
  return (n.items || []).concat(...(n.children || []).map(tlAllItems));
}

// "Jan 17", "Early Apr", "Mid-May", "May–Jun" → a date in year y; "Weekly" → null
const TL_MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function tlParseWhen(s, y) {
  const m = /^(?:(early|mid|late)[\s-]+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{1,2})(?!\d))?(?![a-z])/i.exec((s || '').trim());
  if (!m) return null;
  const day = m[3] ? Number(m[3]) : { early: 5, mid: 15, late: 25 }[(m[1] || 'mid').toLowerCase()];
  return { date: new Date(y, TL_MON.indexOf(m[2].toLowerCase()), day), exact: !!m[3] };
}

// the dated steps of one area drawn on a line across the goal's months
function tlTimeline(g, items) {
  const start = new Date(g.year, g.from, 1), end = new Date(g.year, g.to + 1, 1);
  const pts = items.map(it => ({ it, p: tlParseWhen(it.when, g.year) }))
    .filter(x => x.p && x.p.date >= start && x.p.date < end)
    .map(x => ({ ...x, f: (x.p.date - start) / (end - start) }))
    .sort((a, b) => a.f - b.f);
  if (!pts.length) return null;
  const pct = f => `${(f * 100).toFixed(2)}%`;
  const scroll = el('div', 'tl-scroll');
  const box = el('div', 'tl-line');
  for (let m = g.from; m <= g.to; m++) {
    const f = (new Date(g.year, m, 1) - start) / (end - start);
    const col = el('div', 'tl-lmonth', MONTH_NAMES[m].slice(0, 3));
    col.style.left = pct(f);
    box.append(col);
  }
  const now = new Date();
  if (now >= start && now < end) {
    const t = el('div', 'tl-lnow');
    t.style.left = pct((now - start) / (end - start));
    t.title = 'Today';
    box.append(t);
  }
  const axis = el('div', 'tl-laxis');
  axis.style.left = pct(pts[0].f);
  axis.style.width = pct(pts[pts.length - 1].f - pts[0].f);
  box.append(axis);
  // labels take the first of three rows where they don't run into the one before
  const lastInLane = [-1, -1, -1];
  pts.forEach(({ it, p, f }) => {
    let lane = lastInLane.findIndex(x => f - x > 0.11);
    if (lane < 0) lane = lastInLane.indexOf(Math.min(...lastInLane));
    lastInLane[lane] = f;
    const b = el('button', 'tl-pt' + (it.done ? ' done' : '') + (p.exact ? '' : ' approx'));
    b.type = 'button';
    b.style.left = pct(f);
    b.dataset.lane = String(lane);
    b.title = it.text;
    b.setAttribute('aria-label', `${it.when}: ${it.text}${it.done ? ' (done)' : ''}`);
    b.append(el('i'), el('span', null, it.when));
    b.addEventListener('click', () => {
      tlOpen.add(it.id);
      renderTimeline();
      $('calTimeline').querySelector(`[data-item="${CSS.escape(it.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
    box.append(b);
  });
  box.style.setProperty('--lanes', String(lastInLane.filter(x => x >= 0).length));
  scroll.append(box);
  return scroll;
}

// one area (or sub-area): a row that opens into its sub-areas, then its steps
function tlNode(g, n, list) {
  n.items = n.items || [];
  const d = el('details', 'tl-area');
  d.open = tlOpen.has(n.id);
  d.addEventListener('toggle', () => { d.open ? tlOpen.add(n.id) : tlOpen.delete(n.id); });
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
  (n.children || []).forEach(c => body.append(tlNode(g, c, n.children)));
  // the last level: its dated steps as a timeline
  if (!(n.children || []).length) { const line = tlTimeline(g, n.items); if (line) body.append(line); }

  const ul = el('ul', 'tl-items');
  n.items.forEach(it => {
    const li = el('li', 'tl-item' + (it.done ? ' done' : ''));
    li.dataset.item = it.id;
    if (tlItemEdit === it.id) {
      li.append(tlInline([
        { key: 'text', label: 'Step', value: it.text, wide: true },
        { key: 'when', label: 'When (e.g. Jan 31)', value: it.when },
        { key: 'note', label: 'Details (optional)', value: it.note, wide: true, area: true },
      ], v => { it.text = v.text; it.when = v.when || undefined; it.note = v.note || undefined; }, () => tlRemove(n.items, it, 'Step')));
      ul.append(li);
      return;
    }
    const row = el('div', 'tl-irow');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = !!it.done;
    cb.setAttribute('aria-label', `Done: ${it.text}`);
    cb.addEventListener('change', () => { it.done = cb.checked; saveGoals(); renderTimeline(); });
    row.append(cb);
    if (it.when) row.append(el('time', null, it.when));
    const txt = el(it.note ? 'button' : 'span', 'tl-itext', it.text);
    if (it.note) {
      txt.type = 'button';
      txt.setAttribute('aria-expanded', String(tlOpen.has(it.id)));
      txt.addEventListener('click', () => { tlOpen.has(it.id) ? tlOpen.delete(it.id) : tlOpen.add(it.id); renderTimeline(); });
      txt.classList.add('more');
    }
    row.append(txt, tlEditBtn('Edit', it.id));
    li.append(row);
    if (it.note && tlOpen.has(it.id)) li.append(el('p', 'tl-note', it.note));
    ul.append(li);
  });
  if (n.items.length) body.append(ul);

  const add = el('form', 'tl-add');
  add.autocomplete = 'off';
  const ai = el('input');
  ai.placeholder = 'Add a step or a sub-area';
  ai.setAttribute('aria-label', `Add to ${n.title}`);
  ai.dataset.node = n.id;
  const ab = el('button', 'small', 'Add step'); ab.type = 'submit'; ab.value = 'step';
  const as = el('button', 'small', 'Add sub-area'); as.type = 'submit'; as.value = 'sub';
  add.append(ai, ab, as);
  if (tlItemEdit !== n.id) add.append(tlEditBtn('Edit', n.id));
  add.addEventListener('submit', e => {
    e.preventDefault();
    const t = ai.value.trim();
    if (!t) { ai.focus(); return; }
    if (e.submitter && e.submitter.value === 'sub') {
      const c = { id: goalId('a'), title: t, items: [] };
      (n.children = n.children || []).push(c);
      tlOpen.add(c.id);
    } else n.items.push({ id: goalId('i'), text: t });
    saveGoals();
    renderTimeline();
    $('calTimeline').querySelector(`input[data-node="${CSS.escape(n.id)}"]`)?.focus();
  });
  body.append(add);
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

  if (!g.areas.length) wrap.append(el('p', 'tl-intro', 'Split this goal into areas, like Projects, Fitness and People, then add steps to each.'));
  g.areas.forEach(a => wrap.append(tlNode(g, a, g.areas)));

  const addA = el('form', 'tl-add');
  addA.autocomplete = 'off';
  const ni = el('input');
  ni.placeholder = 'Add an area, e.g. Fitness';
  ni.setAttribute('aria-label', 'Add an area');
  const nb = el('button', 'small', 'Add area'); nb.type = 'submit';
  addA.append(ni, nb);
  addA.addEventListener('submit', e => {
    e.preventDefault();
    const t = ni.value.trim();
    if (!t) return;
    const a = { id: goalId('a'), title: t, items: [] };
    g.areas.push(a);
    tlOpen.add(a.id);
    saveGoals();
    renderTimeline();
  });
  wrap.append(addA);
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
    else { const n = { id: goalId('g'), year: y, title: t, sub: s, from: a, to: b, areas: [] }; goals.push(n); goalOpen = n.id; }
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
  document.querySelectorAll('[data-calmode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.calmode === calMode)));
  $('legendScore').hidden = calMode === 'mood';
  $('legendMood').hidden = calMode === 'score';
  const grid = $('calGrid');
  grid.textContent = '';
  DOW.forEach(d => grid.append(el('div', 'cal-dow', d)));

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
    const sc = calMode !== 'mood' ? dayScore(k) : null;
    // plain numbers only: no rating colors, icons or emojis. Every cell is the same size;
    // tasks that don't fit are counted, and clicking the day lists them all below.
    const je = calMode !== 'score' && typeof journalEntry === 'function' ? journalEntry(k) : null;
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

    const due = tasksDueOn(k);
    const fit = due.length > CAL_TASKS ? CAL_TASKS - 1 : CAL_TASKS;   // leave a line for "+N more"
    due.slice(0, fit).forEach(t => cell.append(el('div', 'c-task' + (t.done ? ' done' : ''), t.title)));
    if (due.length > fit) cell.append(el('div', 'c-more', `+${due.length - fit} more`));
    if (due.length) {
      const dots = el('div', 'c-dots');
      due.slice(0, 6).forEach(t => dots.append(el('i', t.done ? 'done' : null)));
      cell.append(dots);
    }

    const label = [d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })];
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

document.querySelectorAll('[data-calmode]').forEach(b => b.addEventListener('click', () => {
  calMode = b.dataset.calmode;
  try { localStorage.setItem('pomodoro-calmode', calMode); } catch (e) {}
  renderCalendar();
}));
