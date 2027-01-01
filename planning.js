// ================================================================= PLANNING
// Plans one Waterloo term at a time (Winter Jan-Apr, Spring May-Aug, Fall Sep-Dec): a budget,
// a packing list, recipes, projects and a personal list.
// Everything is edited in place: type in a box and it saves by itself.
//
// Stored as { items: { id: item } }, one flat list so each thing syncs as its own cloud document
// (users/{uid}/planning/{id}, see sync.js) and two devices can edit different lines at once.
// Every item has { id, term: '2027-winter', type, name, order }, and by type:
//   term      total, start, end        the term's budget and dates (id 'term-2027-winter')
//   budget    amount, every            every: 'once' | 'week' | 'month'
//   packgroup                          a packing category
//   packing   group, done              group: id of its packgroup
//   recipe    link, ingredients, steps
//   project   goal, due, done, steps   steps: [{ id, text, when: 'YYYY-MM-DD' | '', done, note?, star? }]
//             note?, oldSteps?         oldSteps: steps only the old timeline had (timelinemove.js), same shape
//   personal  done, group?, when?, note?, star?   group: the heading it sits under
// star: a key date, shown in the Calendar

const PLANNING_KEY = 'pomodoro-planning-v1';
const PLANNING_UI_KEY = 'pomodoro-planning-ui';   // the term and section last open, on this device
const PN_TERMS = [
  { id: 'winter', name: 'Winter', from: 0, to: 3 },
  { id: 'spring', name: 'Spring', from: 4, to: 7 },
  { id: 'fall', name: 'Fall', from: 8, to: 11 },
];
const PN_TABS = [
  { id: 'budget', name: 'Budget' },
  { id: 'packing', name: 'Packing list' },
  { id: 'recipes', name: 'Recipes' },
  { id: 'projects', name: 'Projects' },
  { id: 'personal', name: 'Personal' },
];
const PN_TYPES = ['term', 'budget', 'packgroup', 'packing', 'recipe', 'project', 'personal'];
const PN_EVERY = { once: 'one time', week: 'per week', month: 'per month' };
// the starter lines a new term can begin with
const PN_BUDGET_START = [['Housing', 'once'], ['Food', 'week'], ['Gym membership', 'month'], ['Gas', 'week']];
const PN_PACK_START = ['Cooking', 'Decorations', 'Productivity', 'Hygiene', 'Clothes'];

const pnItemOk = (id, it) => /^[A-Za-z0-9_-]{1,64}$/.test(id) && isPlainObj(it) && PN_TYPES.includes(it.type) &&
  /^\d{4}-(winter|spring|fall)$/.test(it.term) && typeof it.name === 'string';
function cleanPlanning(d) {
  const out = {};
  for (const [id, it] of Object.entries(d.items)) {
    if (!pnItemOk(id, it)) continue;
    it.id = id;
    if (it.type === 'project') {
      const steps = l => (Array.isArray(l) ? l.filter(s => isPlainObj(s) && s.id && typeof s.text === 'string') : []);
      it.steps = steps(it.steps);
      if ('oldSteps' in it) it.oldSteps = steps(it.oldSteps);
    }
    if (it.type === 'budget') { it.amount = Number.isFinite(it.amount) ? it.amount : 0; if (!PN_EVERY[it.every]) it.every = 'once'; }
    out[id] = it;
  }
  return { items: out };
}
function loadPlanning() {
  try {
    const d = JSON.parse(localStorage.getItem(PLANNING_KEY));
    if (isPlainObj(d) && isPlainObj(d.items)) return cleanPlanning(d);
  } catch (e) {}
  return { items: {} };
}
let planning = loadPlanning();

let pnSaveTimer = null;
function savePlanning() {
  clearTimeout(pnSaveTimer); pnSaveTimer = null;
  if (typeof Sync !== 'undefined') Sync.stamp('planning');
  return safeSetItem(PLANNING_KEY, JSON.stringify(planning));
}
// while typing: save shortly after the last key
function pnSaveSoon() { clearTimeout(pnSaveTimer); pnSaveTimer = setTimeout(savePlanning, 500); }
function pnFlush() { if (pnSaveTimer) savePlanning(); }
window.addEventListener('pagehide', pnFlush);
document.addEventListener('visibilitychange', () => { if (document.hidden) pnFlush(); });

function restorePlanning(data) {
  planning = { items: { ...data.items } };
  savePlanning();
  if (!$('planningView').hidden) renderPlanning();
}

// ---------------------------------------------------------------- which term
// Opens on the term you last looked at; the first time, on the one a month from now
// (so late December already shows Winter).
let pnYear, pnSeason, pnTab = 'budget';
(() => {
  const d = new Date(); d.setDate(d.getDate() + 30);
  pnYear = d.getFullYear();
  pnSeason = PN_TERMS.find(t => d.getMonth() <= t.to).id;
  try {
    const s = JSON.parse(localStorage.getItem(PLANNING_UI_KEY));
    if (isPlainObj(s)) {
      if (Number.isInteger(s.year)) pnYear = s.year;
      if (PN_TERMS.some(t => t.id === s.season)) pnSeason = s.season;
      if (PN_TABS.some(t => t.id === s.tab)) pnTab = s.tab;
    }
  } catch (e) {}
})();
const pnTermKey = () => `${pnYear}-${pnSeason}`;
const pnTermName = key => { const [y, s] = key.split('-'); return `${PN_TERMS.find(t => t.id === s).name} ${y}`; };
function pnGo(change) {
  pnFlush();
  if ('year' in change) pnYear = change.year;
  if ('season' in change) pnSeason = change.season;
  if ('tab' in change) pnTab = change.tab;
  safeSetItem(PLANNING_UI_KEY, JSON.stringify({ year: pnYear, season: pnSeason, tab: pnTab }));
  renderPlanning();
}

// ---------------------------------------------------------------- the items
const pnList = (type, term = pnTermKey()) => Object.values(planning.items)
  .filter(i => i.type === type && i.term === term).sort((a, b) => (a.order || 0) - (b.order || 0));
function pnAdd(type, fields) {
  const id = newId();
  const order = Math.max(0, ...pnList(type).map(i => i.order || 0)) + 1;
  planning.items[id] = { id, term: pnTermKey(), type, name: '', order, ...fields };
  savePlanning();
  return planning.items[id];
}
// Changes go through the id, not the object: a sync can swap the object while a box is open
function pnSet(id, key, value) {
  const it = planning.items[id];
  if (!it) return;
  it[key] = value;
  pnSaveSoon();
}
function pnDelete(ids, what) {
  const gone = ids.map(id => planning.items[id]).filter(Boolean);
  gone.forEach(i => { delete planning.items[i.id]; });
  savePlanning();
  renderPlanning();
  toast(`Deleted ${what}`, 'Undo', () => {
    gone.forEach(i => { planning.items[i.id] = i; });
    savePlanning();
    renderPlanning();
  });
}

// key dates (starred steps and personal lines) by day, for the Calendar
function pnKeyDays() {
  const m = new Map();
  Object.values(planning.items).forEach(i => {
    const list = i.type === 'project' ? i.steps.concat(i.oldSteps || []) : i.type === 'personal' ? [{ ...i, text: i.name }] : [];
    list.forEach(s => {
      if (!s.star || !s.when) return;
      if (!m.has(s.when)) m.set(s.when, []);
      m.get(s.when).push(s.text);
    });
  });
  return m;
}

const pnTermId = () => `term-${pnTermKey()}`;
// the term's budget total and dates (defaults until something is changed)
function pnTermInfo() {
  const t = PN_TERMS.find(x => x.id === pnSeason);
  const saved = planning.items[pnTermId()] || {};
  const start = saved.start || `${pnYear}-${pad2(t.from + 1)}-01`;
  const end = saved.end || `${pnYear}-${pad2(t.to + 1)}-${pad2(new Date(pnYear, t.to + 1, 0).getDate())}`;
  const days = Math.max(1, Math.round((keyToDate(end) - keyToDate(start)) / 864e5) + 1);
  return { total: saved.total || 0, start, end, weeks: Math.max(1, Math.round(days / 7)), months: Math.max(1, Math.round(days / 30.44)) };
}
function pnSetTerm(key, value) {
  const id = pnTermId();
  if (!planning.items[id]) planning.items[id] = { id, term: pnTermKey(), type: 'term', name: '', order: 0 };
  pnSet(id, key, value);
}

// the newest other term that has items of these types, to copy from
function pnOtherTerm(type) {
  const terms = [...new Set(Object.values(planning.items).filter(i => i.type === type && i.term !== pnTermKey()).map(i => i.term))];
  const rank = k => { const [y, s] = k.split('-'); return y * 10 + PN_TERMS.findIndex(t => t.id === s); };
  return terms.sort((a, b) => rank(b) - rank(a))[0] || null;
}

// ---------------------------------------------------------------- small building blocks
const pnMoney = n => (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const pnNumber = s => { const n = parseFloat(String(s).replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0; };

function pnGrow(t) { t.style.height = 'auto'; if (t.scrollHeight) t.style.height = t.scrollHeight + t.offsetHeight - t.clientHeight + 'px'; }
window.addEventListener('resize', () => { if (!$('planningView').hidden) $('pnBody').querySelectorAll('textarea').forEach(pnGrow); });
// Text you edit in place. It grows instead of cutting long text off; one-line boxes finish on Enter.
function pnText(value, label, onInput, opts = {}) {
  const t = el('textarea', 'pn-text' + (opts.cls ? ' ' + opts.cls : ''));
  t.rows = opts.rows || 1;
  t.value = value || '';
  t.placeholder = opts.placeholder || '';
  t.setAttribute('aria-label', label);
  t.addEventListener('input', () => {
    if (!opts.multi && /\n/.test(t.value)) t.value = t.value.replace(/\s*\n\s*/g, ' ');
    pnGrow(t);
    if (opts.required && !t.value.trim()) return;   // a name can't be blank: the last one is kept
    onInput(opts.multi ? t.value : t.value.trim());
  });
  if (opts.required) t.addEventListener('blur', () => { if (!t.value.trim()) renderPlanning(); });
  if (!opts.multi) t.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); t.blur(); } });
  return t;
}
function pnMoneyBox(value, label, onChange) {
  const w = el('label', 'pn-money');
  const i = el('input');
  i.type = 'text'; i.inputMode = 'decimal';
  i.value = value ? value.toLocaleString('en-CA') : '';
  i.placeholder = '0';
  i.setAttribute('aria-label', label);
  i.addEventListener('focus', () => i.select());
  i.addEventListener('input', () => onChange(pnNumber(i.value)));
  i.addEventListener('blur', () => { const n = pnNumber(i.value); i.value = n ? n.toLocaleString('en-CA') : ''; });
  i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); i.blur(); } });
  w.append(el('span', null, '$'), i);
  return w;
}
function pnEverySelect(value, label) {
  const s = el('select', 'pn-every');
  Object.entries(PN_EVERY).forEach(([v, l]) => s.append(new Option(l, v)));
  s.value = value;
  s.setAttribute('aria-label', label);
  return s;
}
function pnCheck(done, label, onToggle) {
  const b = el('button', 'check lo' + (done ? ' on' : ''));
  b.type = 'button';
  b.innerHTML = CHECK_SVG;
  b.setAttribute('aria-pressed', String(!!done));
  b.setAttribute('aria-label', `${done ? 'Not done' : 'Done'}: ${label}`);
  b.addEventListener('click', onToggle);
  return b;
}
function pnDel(label, fn) {
  const b = el('button', 'pn-del', '×');
  b.type = 'button';
  b.title = 'Delete';
  b.setAttribute('aria-label', `Delete ${label}`);
  b.addEventListener('click', fn);
  return b;
}
function pnBtn(text, fn, cls) {
  const b = el('button', cls || 'small', text);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}
// "+ Add ..." row: type, press Enter, keep typing the next one
function pnAddRow(key, placeholder, onAdd, extra = []) {
  const f = el('form', 'pn-add');
  f.autocomplete = 'off';
  const i = el('input', 'pn-addin');
  i.type = 'text';
  i.placeholder = placeholder;
  i.maxLength = 200;
  i.dataset.pnAdd = key;
  i.setAttribute('aria-label', placeholder);
  const b = el('button', 'small primary', 'Add');
  b.type = 'submit';
  f.append(el('span', 'qa-plus', '+'), i, ...extra, b);
  f.addEventListener('submit', e => {
    e.preventDefault();
    const v = i.value.trim();
    if (!v) { i.focus(); return; }
    onAdd(v);
    renderPlanning();
    const again = $('pnBody').querySelector(`[data-pn-add="${CSS.escape(key)}"]`);
    if (again) again.focus();
  });
  return f;
}
function pnEmpty(text, buttons = []) {
  const d = el('div', 'pn-empty');
  d.append(el('p', null, text));
  if (buttons.length) { const r = el('div', 'pn-empty-btns'); r.append(...buttons); d.append(r); }
  return d;
}

// ---------------------------------------------------------------- page
function renderPlanning() {
  const term = PN_TERMS.find(t => t.id === pnSeason);
  const info = pnTermInfo();
  $('pnTitle').textContent = `${term.name} ${pnYear}`;
  const short = k => { const d = keyToDate(k); return `${MO[d.getMonth()]} ${d.getDate()}`; };
  $('pnSub').textContent = `${short(info.start)} – ${short(info.end)} · ${info.weeks} weeks`;
  $('pnYear').textContent = String(pnYear);
  document.querySelectorAll('[data-pnterm]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pnterm === pnSeason)));
  document.querySelectorAll('[data-pntab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.pntab === pnTab)));
  const on = document.querySelector('[data-pntab][aria-pressed="true"]');   // on a phone the row of sections scrolls: keep the open one in view
  if (on) on.parentNode.scrollLeft = on.offsetLeft - on.parentNode.offsetLeft - (on.parentNode.clientWidth - on.offsetWidth) / 2;
  const body = $('pnBody');
  body.textContent = '';
  ({ budget: pnBudget, packing: pnPacking, recipes: pnRecipes, projects: pnProjects, personal: pnPersonal })[pnTab](body);
  if (TimelineMove.pending && (pnTab === 'projects' || pnTab === 'personal')) {
    body.prepend(el('p', 'pn-note', 'Your old timeline goals move in here once this device has synced.'));
  }
  body.querySelectorAll('textarea').forEach(pnGrow);
}
// after a sync: redraw, but not under someone's fingers
function refreshPlanning() {
  if ($('planningView').hidden || $('planningView').contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  renderPlanning();
}

// ---------------------------------------------------------------- budget
function pnLineTotal(it, info) { return it.amount * (it.every === 'week' ? info.weeks : it.every === 'month' ? info.months : 1); }
// How much of the budget each line eats up. share: 0.25 = a quarter of the total budget, or of
// everything planned while no total is set (of: 'budget' | 'plan').
function pnShares(items, info) {
  const rows = items.map(it => ({ id: it.id, name: it.name, total: pnLineTotal(it, info) }));
  const planned = rows.reduce((n, r) => n + r.total, 0);
  const base = info.total > 0 ? info.total : planned;
  rows.forEach(r => { r.share = base > 0 ? Math.max(0, r.total / base) : 0; });
  return { planned, of: info.total > 0 ? 'budget' : 'plan', rows };
}
const pnPct = share => (share > 0 && share < .01 ? '<1%' : Math.round(share * 100) + '%');

// The pie. Slices go clockwise from the top in the order of the rows, then what is left of the
// budget. from and to are fractions of a turn. Over budget, or with no budget, the whole pie is
// the plan. A tiny slice is drawn a little wider than it is, so it can still be seen.
function pnPieSlices({ planned, rows }, budget) {
  const list = rows.map((r, i) => ({ id: r.id, n: i + 1, size: Math.max(0, r.total) })).filter(s => s.size > 0);
  if (budget > planned) list.push({ id: 'left', size: budget - planned });
  const whole = list.reduce((n, s) => n + s.size, 0), least = Math.min(.012, .5 / list.length);
  const wide = list.filter(s => s.size / whole > least).reduce((n, s) => n + s.size, 0);
  const room = 1 - least * list.filter(s => s.size / whole <= least).length;
  let at = 0;
  return list.map(({ size, ...s }) => {
    const from = at;
    at += size / whole > least ? size / wide * room : least;
    return { ...s, from, to: at };
  });
}
const PN_R = 112;
function pnDrawPie(svg, slices, onPoint) {
  const add = (tag, attrs, text) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (text != null) n.textContent = text;
    svg.append(n);
    return n;
  };
  const xy = (turn, r) => [Math.sin(turn * 2 * Math.PI) * r, -Math.cos(turn * 2 * Math.PI) * r].map(v => Math.round(v * 100) / 100);
  svg.textContent = '';
  add('circle', { r: PN_R - .75, class: 'pn-pale' });   // what is left, or an empty pie
  slices.filter(s => s.id !== 'left').forEach(s => {
    const shape = slices.length === 1 ? add('circle', { r: PN_R })
      : add('path', { d: `M0 0L${xy(s.from, PN_R)}A${PN_R} ${PN_R} 0 ${s.to - s.from > .5 ? 1 : 0} 1 ${xy(s.to, PN_R)}Z` });
    shape.setAttribute('class', 'pn-slice');
    shape.dataset.id = s.id;
    shape.addEventListener('pointerenter', () => onPoint(s.id));
    shape.addEventListener('pointerleave', () => onPoint(null));
  });
  if (slices.length > 1) slices.forEach(s => { const [x2, y2] = xy(s.from, PN_R + 1); add('line', { x1: 0, y1: 0, x2, y2, class: 'pn-cut' }); });
  // the row's number on each slice, or just outside it when the slice is too thin to hold it
  const out = [];
  slices.forEach(s => {
    const mid = (s.from + s.to) / 2, wide = s.to - s.from;
    if (s.id === 'left') { if (wide > .1) { const [x, y] = xy(mid, slices.length === 1 ? 0 : PN_R * .62); add('text', { x, y, class: 'pn-pleft' }, 'Left'); } }
    else if (wide >= .06) { const [x, y] = slices.length === 1 ? [0, 0] : xy(mid, PN_R * .74); add('text', { x, y, class: 'pn-num', 'data-id': s.id }, s.n); }
    else out.push({ ...s, mid, at: mid });
  });
  const gap = Math.min(.027, .9 / Math.max(1, out.length));   // keep neighbouring numbers apart
  for (let pass = 0; pass < 200 && out.length > 1; pass++) {
    out.forEach((a, i) => {
      const b = out[(i + 1) % out.length], short = gap - (b.at - a.at + (i === out.length - 1 ? 1 : 0));
      if (short > 1e-4) { a.at -= short / 2; b.at += short / 2; }
    });
  }
  out.forEach(s => {
    const [x1, y1] = xy(s.mid, PN_R + 1), [x2, y2] = xy(s.at, PN_R + 7), [x, y] = xy(s.at, PN_R + 17);
    add('line', { x1, y1, x2, y2, class: 'pn-lead' });
    add('text', { x, y, class: 'pn-num out' }, s.n);
  });
}

function pnBudget(body) {
  const info = pnTermInfo();
  const lines = pnList('budget');

  const sum = el('div', 'pn-sum');
  const stat = (label, node) => { const d = el('div', 'pn-stat'); d.append(el('span', null, label), node); sum.append(d); return node; };
  stat('Total budget', pnMoneyBox(info.total, 'Total budget', n => { pnSetTerm('total', n); paint(); }));
  const planned = stat('Planned', el('b'));
  const left = stat('Left over', el('b'));
  const fig = el('div', 'pn-fig');
  const pie = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  pie.setAttribute('viewBox', '-138 -138 276 276'); pie.setAttribute('class', 'pn-pie'); pie.setAttribute('role', 'img');
  const note = el('p', 'pn-note');

  const table = el('div', 'pn-budget');
  const cells = new Map();
  // pointing at a row or typing in it darkens its slice, and the other way round
  let lit = null;
  const point = id => {
    lit = id;
    cells.forEach((c, key) => c.row.classList.toggle('on', key === lit));
    pie.querySelectorAll('[data-id]').forEach(n => n.classList.toggle('on', n.dataset.id === lit));
  };
  lines.forEach((it, i) => {
    const row = el('div', 'pn-line');
    const key = el('span', 'pn-key', String(i + 1)); key.setAttribute('aria-hidden', 'true');   // the number on its slice
    row.addEventListener('pointerenter', () => point(it.id));
    row.addEventListener('pointerleave', () => point(null));
    row.addEventListener('focusin', () => point(it.id));
    row.addEventListener('focusout', () => point(null));
    const every = pnEverySelect(it.every, `How often: ${it.name}`);
    every.addEventListener('change', () => { pnSet(it.id, 'every', every.value); paint(); });
    const tot = el('span', 'pn-ltotal');
    const pct = el('span', 'pn-pct'); pct.setAttribute('role', 'img');
    cells.set(it.id, { row, key, tot, pct });
    row.append(key,
      pnText(it.name, 'Category', v => { pnSet(it.id, 'name', v); paint(); }, { required: true, cls: 'pn-name' }),
      pnMoneyBox(it.amount, `Amount: ${it.name}`, n => { pnSet(it.id, 'amount', n); paint(); }),
      every, tot, pct,
      pnDel(it.name, () => pnDelete([it.id], `“${it.name}”`)));
    table.append(row);
  });
  const rest = el('div', 'pn-line pn-rest');
  const restTot = el('span', 'pn-ltotal'), restPct = el('span', 'pn-pct');
  rest.append(el('span', 'pn-key pale'), el('span', 'pn-name', 'Left'), restTot, restPct);
  table.append(rest);

  // the sums update as you type, without redrawing the boxes
  function paint() {
    const now = pnTermInfo();
    const sums = pnShares(pnList('budget'), now);
    const { planned: p, of, rows } = sums;
    const ofWhat = of === 'budget' ? 'of your total budget' : 'of what is planned';
    rows.forEach(r => {
      const c = cells.get(r.id);
      if (!c) return;
      c.key.classList.toggle('none', !(r.total > 0));
      c.tot.textContent = pnMoney(r.total);
      c.pct.textContent = pnPct(r.share);
      c.pct.title = `${pnPct(r.share)} ${ofWhat}`;
      c.pct.setAttribute('aria-label', c.pct.title);
    });
    const over = now.total > 0 && p > now.total, spare = now.total - p;
    planned.textContent = pnMoney(p);
    left.textContent = pnMoney(spare);
    left.classList.toggle('over', spare < 0);
    rest.hidden = !(spare > 0);
    restTot.textContent = pnMoney(spare);
    restPct.textContent = now.total ? pnPct(spare / now.total) : '';
    pnDrawPie(pie, pnPieSlices(sums, now.total), point);
    point(lit);
    pie.setAttribute('aria-label', !(p > 0) ? 'Pie chart: nothing planned yet'
      : `Pie chart of ${over || !now.total ? 'what is planned' : 'your total budget'}: `
        + rows.filter(r => r.total > 0).map(r => `${r.name} ${pnPct(r.total / (spare > 0 ? now.total : p))}`).join(', ')
        + (spare > 0 ? `, left ${pnPct(spare / now.total)}` : '') + (over ? `. ${pnMoney(-spare)} over your budget` : ''));
    note.textContent = '';
    if (!now.total) note.append('Type your total budget for the term above.' + (p ? ' Until then, each percentage is a share of what you have planned.' : ''));
    else if (over) note.append(el('strong', null, `This plan is ${pnMoney(-spare)} over your budget.`), ' The pie shows the whole plan. The percentages are shares of your budget, so they add up to more than 100%.');
    else note.append(`That leaves about ${pnMoney(Math.floor(spare / now.weeks))} a week for anything not listed.`);
  }

  body.append(sum);
  if (lines.length) {
    const split = el('div', 'pn-split');
    fig.append(pie, note);
    split.append(fig, table);
    body.append(split);
  } else {
    body.append(note);
    const btns = [pnBtn('Start with the usual categories', () => {
      PN_BUDGET_START.forEach(([name, every]) => pnAdd('budget', { name, every, amount: 0 }));
      renderPlanning();
    }, 'small primary')];
    const from = pnOtherTerm('budget');
    if (from) btns.push(pnBtn(`Copy from ${pnTermName(from)}`, () => {
      pnList('budget', from).forEach(({ name, every, amount }) => pnAdd('budget', { name, every, amount }));
      renderPlanning();
    }));
    body.append(pnEmpty('No budget lines yet. Add your own below, or start with housing, food, gym and gas.', btns));
  }

  const every = pnEverySelect('once', 'How often');
  let amount = 0;
  (lines.length ? table : body).append(pnAddRow('budget', 'Add a category', name => pnAdd('budget', { name, every: every.value, amount }),
    [pnMoneyBox(0, 'Amount', n => { amount = n; }), every]));

  const dates = el('div', 'pn-dates');
  const date = (label, key) => {
    const l = el('label', null, label + ' ');
    const i = el('input'); i.type = 'date'; i.value = info[key];
    i.addEventListener('change', () => {
      const other = key === 'start' ? info.end : info.start;
      if (!i.value || (key === 'start' ? i.value >= other : i.value <= other)) { i.value = info[key]; toast('The term has to end after it starts'); return; }
      pnSetTerm(key, i.value);
      renderPlanning();
    });
    l.append(i);
    return l;
  };
  dates.append(date('Term starts', 'start'), date('Ends', 'end'),
    el('span', null, `Weekly costs count ${info.weeks} times, monthly costs ${info.months} times.`));
  body.append(dates);
  paint();
}

// ---------------------------------------------------------------- checklists (packing)
function pnCheckRow(it) {
  const row = el('div', 'pn-item' + (it.done ? ' done' : ''));
  row.append(
    pnCheck(it.done, it.name, () => { pnSet(it.id, 'done', !planning.items[it.id].done); savePlanning(); renderPlanning(); }),
    pnText(it.name, 'Item', v => pnSet(it.id, 'name', v), { required: true }),
    pnDel(it.name, () => pnDelete([it.id], `“${it.name}”`)));
  return row;
}

function pnPacking(body) {
  const groups = pnList('packgroup');
  const items = pnList('packing');
  if (!groups.length) {
    const start = pnBtn('Add the starter categories', () => { PN_PACK_START.forEach(name => pnAdd('packgroup', { name })); renderPlanning(); }, 'small primary');
    const btns = [start];
    const from = pnOtherTerm('packgroup');
    if (from) btns.push(pnBtn(`Copy from ${pnTermName(from)}`, () => {
      const old = pnList('packing', from);
      pnList('packgroup', from).forEach(g => {
        const n = pnAdd('packgroup', { name: g.name });
        old.filter(i => i.group === g.id).forEach(i => pnAdd('packing', { name: i.name, group: n.id, done: false }));
      });
      renderPlanning();
    }));
    body.append(pnEmpty('Nothing to pack yet. Start with cooking, decorations, productivity, hygiene and clothes, or make your own categories.', btns));
  } else {
    const done = items.filter(i => i.done).length;
    const p = el('p', 'pn-note', items.length ? `${done} of ${items.length} packed` : 'Add things under each category, then check them off as you pack.');
    body.append(p);
  }
  const wrap = el('div', 'pn-groups');
  groups.forEach(g => {
    const mine = items.filter(i => i.group === g.id);
    const card = el('section', 'pn-card');
    const head = el('div', 'pn-ghead');
    head.append(pnText(g.name, 'Category name', v => pnSet(g.id, 'name', v), { required: true, cls: 'pn-gname' }),
      el('span', 'pn-count', mine.length ? `${mine.filter(i => i.done).length}/${mine.length}` : ''),
      pnDel(g.name, () => pnDelete([g.id, ...mine.map(i => i.id)], `“${g.name}”`)));
    card.append(head);
    mine.forEach(i => card.append(pnCheckRow(i)));
    card.append(pnAddRow('pack-' + g.id, 'Add an item', name => pnAdd('packing', { name, group: g.id, done: false })));
    wrap.append(card);
  });
  if (groups.length) body.append(wrap);
  body.append(pnAddRow('packgroup', 'Add a category', name => pnAdd('packgroup', { name })));
}

// ---------------------------------------------------------------- lines with a date (project steps, personal)
// s: { id, text, when, done, note, star }; set(key, value) saves one of them
function pnDatedRow(s, set, onDelete) {
  const change = (key, v) => { set(key, v); savePlanning(); renderPlanning(); };
  const wrap = el('div', 'pn-step');
  const row = el('div', 'pn-item' + (s.done ? ' done' : ''));
  const when = el('input', 'pn-when' + (s.when ? '' : ' none')); when.type = 'date'; when.value = s.when || '';
  when.setAttribute('aria-label', `Date: ${s.text}`);
  when.addEventListener('change', () => change('when', when.value));
  row.append(pnCheck(s.done, s.text, () => change('done', !s.done)), pnText(s.text, 'Text', v => set('text', v), { required: true }));
  const noteKey = 'note-' + s.id;
  const noteOpen = !!s.note || pnOpen.has(noteKey);
  if (!noteOpen) {
    const b = pnBtn('Note', () => {
      pnOpen.add(noteKey);
      renderPlanning();
      const n = $('pnBody').querySelector(`[data-pn-note="${CSS.escape(s.id)}"]`);
      if (n) n.focus();
    }, 'pn-addnote');
    b.setAttribute('aria-label', `Add a note: ${s.text}`);
    row.append(b);
  }
  if (s.when || s.star) {
    const b = pnBtn(s.star ? '★' : '☆', () => change('star', !s.star), 'pn-star');
    b.title = s.star ? 'Key date: shows in the Calendar' : 'Show in the Calendar as a key date';
    b.setAttribute('aria-pressed', String(!!s.star));
    b.setAttribute('aria-label', `Key date in the Calendar: ${s.text}`);
    row.append(b);
  }
  row.append(when, pnDel(s.text, onDelete));
  wrap.append(row);
  if (noteOpen) {
    const n = pnText(s.note, `Note: ${s.text}`, v => set('note', v), { multi: true, cls: 'pn-snote', placeholder: 'Note' });
    n.dataset.pnNote = s.id;
    wrap.append(n);
  }
  return wrap;
}
function pnNewDate() {
  const when = el('input', 'pn-when'); when.type = 'date';
  when.setAttribute('aria-label', 'Date (optional)');
  return when;
}

let pnNewGroups = [];   // [term, name] of groups added but still empty (a group is only a name on its lines)
function pnPersonal(body) {
  const items = pnList('personal');
  const mine = pnNewGroups.filter(([term]) => term === pnTermKey()).map(([, name]) => name);
  const groups = [...new Set([...items.map(i => i.group || ''), ...mine])].filter(Boolean);
  if (!items.length && !groups.length) body.append(pnEmpty('Anything for yourself this term: things to try, places to go, people to see.'));
  const add = (key, placeholder, group) => {
    const when = pnNewDate();
    return pnAddRow(key, placeholder, name => {
      const g = group();
      pnAdd('personal', { name, done: false, ...(g ? { group: g } : {}), ...(when.value ? { when: when.value } : {}) });
    }, [when]);
  };
  const rows = list => list.map(i => pnDatedRow({ ...i, text: i.name },
    (key, v) => pnSet(i.id, key === 'text' ? 'name' : key, v), () => pnDelete([i.id], `“${i.name}”`)));

  const loose = rows(items.filter(i => !i.group));
  if (loose.length) { const box = el('div', 'pn-list'); box.append(...loose); body.append(box); }
  body.append(add('personal', 'Add to your list', () => ''));
  groups.forEach((first, n) => {
    let name = first;
    const list = items.filter(i => i.group === first);
    const sec = el('section', 'pn-group');
    const head = el('div', 'pn-ghead');
    head.append(
      pnText(name, 'Group name', v => {
        pnNewGroups.forEach(g => { if (g[0] === pnTermKey() && g[1] === name) g[1] = v; });
        name = v;
        list.forEach(i => pnSet(i.id, 'group', v));
      }, { required: true, cls: 'pn-gname' }),
      el('span', 'pn-count', list.length ? `${list.filter(i => i.done).length}/${list.length}` : ''),
      pnDel(name, () => {
        pnNewGroups = pnNewGroups.filter(g => g[0] !== pnTermKey() || g[1] !== name);
        if (list.length) pnDelete(list.map(i => i.id), `“${name}”`); else renderPlanning();
      }));
    sec.append(head, ...rows(list), add('personal-' + n, 'Add to this group', () => name));
    body.append(sec);
  });
  body.append(pnAddRow('personalgroup', 'Add a group', name => { pnNewGroups.push([pnTermKey(), name]); }));
}

// ---------------------------------------------------------------- recipes and projects
const pnOpen = new Set();   // cards opened, kept while the page redraws
function pnFold(it, sub, count) {
  const d = el('details', 'pn-fold');
  d.open = pnOpen.has(it.id);
  d.addEventListener('toggle', () => {
    if (d.open) pnOpen.add(it.id); else pnOpen.delete(it.id);
    if (d.open) d.querySelectorAll('textarea').forEach(pnGrow);   // no height while folded
  });
  const s = el('summary');
  const t = el('div', 'pn-ftext');
  t.append(el('b', null, it.name));
  if (sub) t.append(el('span', null, sub));
  s.append(t);
  if (count) s.append(el('span', 'pn-count', count));
  d.append(s);
  return d;
}
function pnField(label, node) { const l = el('label', 'pn-field'); l.append(el('span', null, label), node); return l; }

function pnRecipes(body) {
  const list = pnList('recipe');
  if (!list.length) body.append(pnEmpty('No recipes yet. Add a name, then open it to fill in the ingredients and steps.'));
  const box = el('div', 'pn-list');
  list.forEach(it => {
    const n = (it.ingredients || '').split('\n').filter(x => x.trim()).length;
    const d = pnFold(it, n ? `${n} ingredient${n === 1 ? '' : 's'}` : '');
    const b = el('div', 'pn-fbody');
    const linkRow = el('div', 'pn-linkrow');
    linkRow.append(pnText(it.link, 'Link', v => pnSet(it.id, 'link', v), { placeholder: 'https://…', cls: 'boxed' }));
    if (/^https?:\/\/\S+$/i.test(it.link || '')) {   // web links only
      const a = el('a', 'pn-open', 'Open'); a.href = it.link; a.target = '_blank'; a.rel = 'noopener noreferrer';
      linkRow.append(a);
    }
    b.append(
      pnField('Name', pnText(it.name, 'Recipe name', v => { pnSet(it.id, 'name', v); d.querySelector('summary b').textContent = v; }, { required: true, cls: 'boxed' })),
      pnField('Ingredients, one per line', pnText(it.ingredients, 'Ingredients', v => pnSet(it.id, 'ingredients', v), { multi: true, rows: 4, cls: 'boxed' })),
      pnField('Steps', pnText(it.steps, 'Steps', v => pnSet(it.id, 'steps', v), { multi: true, rows: 4, cls: 'boxed' })),
      pnField('Link', linkRow),
      pnBtn('Delete recipe', () => pnDelete([it.id], `“${it.name}”`), 'small danger pn-fdel'));
    d.append(b);
    box.append(d);
  });
  body.append(box, pnAddRow('recipe', 'Add a recipe', name => { pnOpen.add(pnAdd('recipe', { name, ingredients: '', steps: '', link: '' }).id); }));
}

function pnProjects(body) {
  const list = pnList('project');
  if (!list.length) body.append(pnEmpty('No projects yet. Add one, then open it to give it a goal, a finish date and steps.'));
  const box = el('div', 'pn-list');
  list.forEach(it => {
    const done = it.steps.filter(s => s.done).length;
    const old = it.oldSteps || [];
    const sub = [it.goal, it.due ? `Finish by ${fmtDue(it.due)}` : '', old.length ? `${old.length} from the old timeline` : ''].filter(Boolean).join(' · ');
    const d = pnFold(it, sub, it.steps.length ? `${done}/${it.steps.length}` : '');
    if (it.steps.length && done === it.steps.length) d.classList.add('done');
    const b = el('div', 'pn-fbody');
    const due = el('input'); due.type = 'date'; due.value = it.due || '';
    due.addEventListener('change', () => { pnSet(it.id, 'due', due.value); renderPlanning(); });
    const top = el('div', 'pn-two');
    top.append(
      pnField('Name', pnText(it.name, 'Project name', v => { pnSet(it.id, 'name', v); d.querySelector('summary b').textContent = v; }, { required: true, cls: 'boxed' })),
      pnField('Finish by', due));
    b.append(top, pnField('Goal', pnText(it.goal, 'Goal', v => pnSet(it.id, 'goal', v), { placeholder: 'What does finished look like?', cls: 'boxed' })),
      pnField('Notes', pnText(it.note, 'Notes', v => pnSet(it.id, 'note', v), { multi: true, cls: 'boxed' })));

    // dated steps in date order, then the undated ones
    const setSteps = fn => { const p = planning.items[it.id]; if (!p) return; p.steps = fn(p.steps); savePlanning(); };
    const setStep = (sid, key, v) => { const s = planning.items[it.id] && planning.items[it.id].steps.find(x => x.id === sid); if (s) { s[key] = v; pnSaveSoon(); } };
    const steps = el('div', 'pn-steps');
    it.steps.slice().sort((x, y) => (x.when || '9999').localeCompare(y.when || '9999')).forEach(s => {
      steps.append(pnDatedRow(s, (key, v) => setStep(s.id, key, v), () => {
        const before = planning.items[it.id].steps;
        setSteps(l => l.filter(x => x.id !== s.id));
        renderPlanning();
        toast(`Deleted “${s.text}”`, 'Undo', () => { setSteps(() => before); renderPlanning(); });
      }));
    });
    const when = pnNewDate();
    steps.append(pnAddRow('step-' + it.id, 'Add a step', text => setSteps(l => [...l, { id: newId(), text, when: when.value, done: false }]), [when]));
    b.append(steps);
    if (old.length) b.append(pnOldSteps(it));
    b.append(pnBtn('Delete project', () => pnDelete([it.id], `“${it.name}”`), 'small danger pn-fdel'));
    d.append(b);
    box.append(d);
  });
  body.append(box, pnAddRow('project', 'Add a project', name => { pnOpen.add(pnAdd('project', { name, goal: '', due: '', steps: [] }).id); }));
}

// Steps only the old timeline had, kept apart from the project's own until you use or delete them
function pnOldSteps(it) {
  const box = el('div', 'pn-old');
  // take these ids out of the old steps, and into the project's own steps if asked
  const take = (ids, use, what) => {
    const p = planning.items[it.id];
    if (!p) return;
    const before = { steps: p.steps, oldSteps: p.oldSteps };
    const out = (p.oldSteps || []).filter(s => ids.includes(s.id));
    p.oldSteps = (p.oldSteps || []).filter(s => !ids.includes(s.id));
    if (!p.oldSteps.length) delete p.oldSteps;
    if (use) p.steps = p.steps.concat(out);
    savePlanning();
    renderPlanning();
    toast(what, 'Undo', () => {
      const q = planning.items[it.id];
      if (q) { Object.assign(q, before); savePlanning(); renderPlanning(); }
    });
  };
  box.append(el('p', null, 'Only in your old timeline'));
  it.oldSteps.forEach(s => {
    const row = el('div', 'pn-item' + (s.done ? ' done' : ''));
    const text = el('span', 'pn-otext', s.text);
    if (s.note) text.append(el('small', null, s.note));
    row.append(text);
    if (s.when) { const t = el('time', null, `${s.star ? '★ ' : ''}${MO[s.when.slice(5, 7) - 1]} ${+s.when.slice(8)}`); t.dateTime = s.when; row.append(t); }
    const use = pnBtn('Add', () => take([s.id], true, `Added “${s.text}”`), 'small');
    use.setAttribute('aria-label', `Add to the steps: ${s.text}`);
    row.append(use, pnDel(s.text, () => take([s.id], false, `Deleted “${s.text}”`)));
    box.append(row);
  });
  const ids = it.oldSteps.map(s => s.id);
  if (ids.length > 1) {
    const btns = el('div', 'tm-btns');
    btns.append(pnBtn('Add all to the steps', () => take(ids, true, `Added ${ids.length} steps`)),
      pnBtn('Delete all', () => take(ids, false, `Deleted ${ids.length} old steps`)));
    box.append(btns);
  }
  return box;
}

// ---------------------------------------------------------------- save to / load from a file
$('pnExport').addEventListener('click', () => {
  pnFlush();
  const items = Object.fromEntries(Object.entries(planning.items).filter(([, i]) => i.term === pnTermKey()));
  if (!Object.keys(items).length) { toast('This term is empty'); return; }
  download(`pomegranate-${pnTermKey()}.json`, JSON.stringify({ app: 'pomegranate-planning', items }, null, 1), 'application/json');
});
$('pnImport').addEventListener('click', () => $('pnFile').click());
$('pnFile').addEventListener('change', async () => {
  const file = $('pnFile').files[0];
  $('pnFile').value = '';
  if (!file) return;
  let items;
  try {
    const d = JSON.parse(await file.text());
    if (TimelineMove.goalsIn(d)) { TimelineMove.load(TimelineMove.goalsIn(d)); return; }   // goals copied from the old timeline
    if (!isPlainObj(d) || d.app !== 'pomegranate-planning' || !isPlainObj(d.items)) throw new Error('not a plan');
    items = cleanPlanning(d).items;
  } catch (e) { toast("That file isn't a Pomegranate plan"); return; }
  const list = Object.values(items);
  if (!list.length) { toast('That plan is empty'); return; }
  pnFlush();
  const before = { ...planning.items };
  list.forEach(i => {
    delete i.u;
    const have = planning.items[i.id];
    if (have && have.oldSteps && !i.oldSteps) i.oldSteps = have.oldSteps;
    planning.items[i.id] = i;
  });
  planning.items = TimelineMove.fold(planning.items) || planning.items;   // moved goals of the same name join the plan's project
  savePlanning();
  const [y, s] = list[0].term.split('-');
  pnGo({ year: Number(y), season: s, tab: pnTab });
  toast(`Loaded the ${pnTermName(list[0].term)} plan`, 'Undo', () => { planning.items = before; savePlanning(); renderPlanning(); });
});

document.querySelectorAll('[data-pnterm]').forEach(b => b.addEventListener('click', () => pnGo({ season: b.dataset.pnterm })));
document.querySelectorAll('[data-pntab]').forEach(b => b.addEventListener('click', () => pnGo({ tab: b.dataset.pntab })));
$('pnPrev').addEventListener('click', () => pnGo({ year: pnYear - 1 }));
$('pnNext').addEventListener('click', () => pnGo({ year: pnYear + 1 }));
