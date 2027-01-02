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
//   spend     line, when, amount       what one budget line really cost in one week. line: the budget
//                                      item's id, when: the week's first day, name: the line's name then.
//                                      No item = not filled in, which isn't the same as amount 0.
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
const PN_TYPES = ['term', 'budget', 'spend', 'packgroup', 'packing', 'recipe', 'project', 'personal'];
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
    if (it.type === 'spend' && !(typeof it.line === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.when) && Number.isFinite(it.amount) && it.amount >= 0)) continue;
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
let pnView = null, pnWeek = null;   // Budget: 'spend' or 'plan', and the week open (from 0). null: the usual one for today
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
  pnWeek = null;   // back to the current week
  if ('year' in change || 'season' in change) pnView = null;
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
let pnRedrawPie = null;   // the pie is drawn to fit its width
window.addEventListener('resize', () => {
  if ($('planningView').hidden) return;
  $('pnBody').querySelectorAll('textarea').forEach(pnGrow);
  if (pnRedrawPie) pnRedrawPie();
});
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
  pnRedrawPie = null;
  pnStale = false;
  ({ budget: pnBudget, packing: pnPacking, recipes: pnRecipes, projects: pnProjects, personal: pnPersonal })[pnTab](body);
  if (TimelineMove.pending && (pnTab === 'projects' || pnTab === 'personal')) {
    body.prepend(el('p', 'pn-note', 'Your old timeline goals move in here once this device has synced.'));
  }
  body.querySelectorAll('textarea').forEach(pnGrow);
  if (pnRedrawPie) pnRedrawPie();
}
// after a sync: redraw, but not under someone's fingers
let pnStale = false;   // something arrived while a box was open: redraw once it is left
function refreshPlanning() {
  if ($('planningView').hidden) return;
  if ($('planningView').contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { pnStale = true; return; }
  renderPlanning();
}
$('planningView').addEventListener('focusout', () => { if (pnStale) setTimeout(() => { if (pnStale) refreshPlanning(); }, 400); });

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

// The pie, drawn as a pomegranate cut in half: a rind with its crown, and a chamber for every
// category. Slices go clockwise from the top in the order of the rows, then what is left of the
// budget. from and to are fractions of a turn. Over budget, or with no budget, the whole pie is
// the plan. A tiny slice is drawn a little wider than it is, so it can still be seen.
function pnPieSlices({ planned, rows }, budget) {
  const list = rows.map(r => ({ id: r.id, name: r.name, size: Math.max(0, r.total) })).filter(s => s.size > 0);
  if (budget > planned) list.push({ id: 'left', name: 'Left', size: budget - planned });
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

const PN_RIND = 9;      // from the slices to the outside of the rind
const PN_CROWN = 24;    // the crown's height above it
const PN_LH = 18;       // a label's line height
const pnXY = (turn, r) => [Math.sin(turn * 2 * Math.PI) * r, -Math.cos(turn * 2 * Math.PI) * r];
const pnPen = document.createElement('canvas').getContext('2d');
function pnTextWidth(text, font) { pnPen.font = font; return pnPen.measureText(text).width; }
// Break a name into at most two lines no wider than max. cut: some of it didn't fit.
function pnWrap(name, max, font) {
  const wide = t => pnTextWidth(t, font) > max;
  const lines = [];
  let cut = false;
  for (const word of name.trim().split(/\s+/)) {
    const last = lines.length - 1;
    if (last >= 0 && !wide(lines[last] + ' ' + word)) lines[last] += ' ' + word;
    else if (lines.length < 2) lines.push(word);
    else { lines[1] += ' ' + word; cut = true; break; }
  }
  const out = lines.map(t => {
    if (!cut && !wide(t)) return t;
    if (!wide(t)) return t;
    cut = true;
    while (t.length > 1 && wide(t + '…')) t = t.slice(0, -1);
    return t.trimEnd() + '…';
  });
  return { lines: out, cut, w: Math.max(...out.map(t => pnTextWidth(t, font))) };
}
// Where everything goes, for a pie this wide: names sit on their slice when it has room for
// them, and beside the pie with a line to it when not. The pie is as big as the names allow.
function pnPieLayout(slices, width, fonts) {
  // a box around a name, with its middle at r on the slice's centre line, must stay on the slice
  const inside = (s, R) => {
    const mid = (s.from + s.to) / 2;
    for (const max of [R * 1.3, R * .8, R * .6]) {
      const t = pnWrap(s.name, max, fonts.on);
      if (t.cut) continue;
      const w = t.w / 2 + 5, h = t.lines.length * PN_LH / 2 + 2;
      for (const at of slices.length === 1 ? [0] : [.6, .66, .54, .72, .48]) {
        const [x, y] = pnXY(mid, R * at);
        const fits = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]].every(([i, j]) => {
          const px = x + i * w, py = y + j * h;
          if (Math.hypot(px, py) > R - 5) return false;
          if (slices.length === 1) return true;
          const turn = (Math.atan2(px, -py) / (2 * Math.PI) + 1) % 1;
          return turn > s.from + .006 && turn < s.to - .006;
        });
        if (fits) return { id: s.id, full: s.name, lines: t.lines, x, y, on: true };
      }
    }
    return null;
  };
  const most = Math.max(70, Math.min(152, width / 2 - PN_RIND - 4)), least = Math.min(most, Math.max(66, width * .19));
  for (let R = most; ; R = Math.max(least, R - 4)) {
    const labels = [], sides = { left: [], right: [] };
    slices.forEach(s => {
      const on = inside(s, R);
      if (on) labels.push(on);
      else sides[(s.from + s.to) / 2 < .5 ? 'right' : 'left'].push({ ...s, mid: (s.from + s.to) / 2 });
    });
    const out = R + PN_RIND + 14;   // from the middle of the pie to a name beside it
    // names on one side only: the pie moves over and gives that side the room
    const both = sides.left.length && sides.right.length;
    const need = width < 520 && !both;
    let cx = need && sides.left.length ? width - R - PN_RIND - 2 : need && sides.right.length ? R + PN_RIND + 2 : width / 2;
    if (width < 520 && both) {   // the side with the longer words gets more of the room
      const word = l => Math.min(110, Math.max(...l.flatMap(x => x.name.split(/\s+/)).map(t => pnTextWidth(t, fonts.by)))) + 2;
      const a = word(sides.left), b = word(sides.right);
      cx = out + a + (width - 2 * out - a - b) / 2;
    }
    let cut = false;
    for (const side of ['left', 'right']) {
      const room = Math.min(190, side === 'left' ? cx - out : width - cx - out);
      sides[side].forEach(l => {
        Object.assign(l, pnWrap(l.name, room, fonts.by));
        l.h = l.lines.length * PN_LH + 6;
        l.y = pnXY(l.mid, R + 14)[1];
        cut = cut || l.cut;
      });
    }
    if (cut && R > least) continue;
    let up = R + PN_RIND + PN_CROWN + 2, down = R + PN_RIND + 9;
    for (const side of ['left', 'right']) {
      // names that would overlap are spread evenly around where they want to be
      const groups = [];
      sides[side].sort((a, b) => a.y - b.y).forEach(l => {
        let g = { list: [l], h: l.h, mid: l.y };
        for (let last; (last = groups[groups.length - 1]) && last.mid + last.h / 2 > g.mid - g.h / 2;) {
          groups.pop();
          const n = last.list.length, m = g.list.length;
          g = { list: last.list.concat(g.list), h: last.h + g.h, mid: (last.mid * n + g.mid * m) / (n + m) };
        }
        groups.push(g);
      });
      groups.forEach(g => {
        let y = g.mid - g.h / 2;
        up = Math.max(up, -y); down = Math.max(down, y + g.h);
        g.list.forEach(l => { l.y = y + l.h / 2; y += l.h; });
      });
    }
    for (const side of ['left', 'right']) {
      const list = sides[side];
      list.forEach(l => {
        const sign = side === 'left' ? -1 : 1;
        labels.push({ id: l.id, full: l.name, lines: l.lines, x: sign * out, y: l.y, w: l.w, h: l.h, side, lead: [pnXY(l.mid, R + PN_RIND + 2), pnXY(l.mid, R + PN_RIND + 7), [sign * (out - 4), l.y]] });
      });
    }
    return { R, cx, cy: up, height: up + down, labels };
  }
}
// One slice with softly rounded corners, set in from its edges so a strip of pith shows between
function pnChamber(from, to, R) {
  const half = (to - from) * Math.PI, soft = Math.min(6, half * R * .22), d = 1.6 + soft, r = R - soft;
  const turn = Math.asin(Math.min(1, d / r)) / (2 * Math.PI);
  const at = v => v.map(n => Math.round(n * 100) / 100).join(' ');
  const apex = pnXY((from + to) / 2, Math.min(r * .8, Math.max(half > Math.PI / 2 ? Math.min(d / Math.sin(half), 14) : d / Math.sin(half), 0)));
  return { soft, d: `M${at(apex)}L${at(pnXY(from + turn, r))}A${r} ${r} 0 ${to - from - 2 * turn > .5 ? 1 : 0} 1 ${at(pnXY(to - turn, r))}Z` };
}
function pnDrawPie(svg, slices, width, onPoint) {
  const css = getComputedStyle(document.documentElement);
  const fonts = { on: `600 16px ${css.getPropertyValue('--head')}`, by: `500 14px ${css.getPropertyValue('--body')}` };
  const { R, cx, cy, height, labels } = pnPieLayout(slices, width, fonts);
  const add = (tag, attrs, into = svg) => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    into.append(n);
    return n;
  };
  svg.textContent = '';
  svg.setAttribute('viewBox', `${-cx} ${-cy} ${width} ${height}`);
  svg.setAttribute('width', width); svg.setAttribute('height', height);
  const O = R + PN_RIND;
  add('path', { class: 'pn-crown', d: `M-15 ${-O + 5}L-22 ${-O - 20}Q-12 ${-O - 17} -9 ${-O - 9}L0 ${-O - 23}L9 ${-O - 9}Q12 ${-O - 17} 22 ${-O - 20}L15 ${-O + 5}Z` });
  add('circle', { class: 'pn-rind', r: O - 1.5 });
  slices.forEach(s => {
    const shape = slices.length === 1 ? { d: '', soft: 0 } : pnChamber(s.from, s.to, R);
    const n = add(slices.length === 1 ? 'circle' : 'path', slices.length === 1 ? { r: R - 1 } : { d: shape.d, 'stroke-width': 2 * shape.soft });
    n.setAttribute('class', s.id === 'left' ? 'pn-pale' : 'pn-slice');
    if (s.id === 'left') return;
    n.dataset.id = s.id;
    n.addEventListener('pointerenter', () => onPoint(s.id));
    n.addEventListener('pointerleave', () => onPoint(null));
  });
  if (!slices.length) add('circle', { class: 'pn-pale', r: R - 1 });
  labels.forEach(l => {
    if (l.lead) add('path', { class: 'pn-lead', d: 'M' + l.lead.map(p => p.map(n => Math.round(n * 10) / 10).join(' ')).join('L') });
    const t = add('text', { class: 'pn-label ' + (l.on ? l.id === 'left' ? 'on-pale' : 'on-slice' : 'beside ' + l.side), 'data-id': l.id });
    l.lines.forEach((line, i) => { add('tspan', { x: l.x, y: l.y + (i - (l.lines.length - 1) / 2) * PN_LH }, t).textContent = line; });
    if (l.lines.join(' ') !== l.full) add('title', {}, t).textContent = l.full;
  });
}
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (pnRedrawPie && !$('planningView').hidden) pnRedrawPie(); });

// ---------------------------------------------------------------- budget: what was really spent
// The term's weeks, counted from its first day. There are as many as the plan counts weekly costs
// for, so the estimates add up to the plan; the last one runs to the end of the term (4 to 10 days).
function pnWeeks(info) {
  return Array.from({ length: info.weeks }, (_, i) => ({ n: i + 1, start: shiftKey(info.start, 7 * i), end: i === info.weeks - 1 ? info.end : shiftKey(info.start, 7 * i + 6) }));
}
// Which week an amount belongs to: the one holding the middle of the week it was entered for, so
// it stays put when the term's dates move a little. Outside the term it counts in the nearest week.
function pnWeekOf(when, info) {
  const day = Math.round((keyToDate(when) - keyToDate(info.start)) / 864e5) + 3;
  const last = Math.round((keyToDate(info.end) - keyToDate(info.start)) / 864e5);
  return { i: Math.max(0, Math.min(info.weeks - 1, Math.floor(day / 7))), outside: day < 0 || day > last };
}
// Where today falls: the week (from 0), or null before or after the term
function pnThisWeek(info, today = todayKey()) {
  if (today < info.start || today > info.end) return null;
  return Math.min(info.weeks - 1, Math.floor(Math.round((keyToDate(today) - keyToDate(info.start)) / 864e5) / 7));
}
const pnUsualView = () => { const info = pnTermInfo(); return todayKey() >= info.start && pnShares(pnList('budget'), info).planned > 0 ? 'spend' : 'plan'; };

// Everything the Spending page shows for week w. Per line:
//   est      its estimate a week: its total for the term / the term's weeks (null for a one-time line)
//   weeks    what was spent in each week, null where nothing is filled in
//   soFar, due    spent up to and including week w, and the estimates for those weeks
//   blanks   the weeks up to w (from 0) still to fill in. A line planned at $0 has none to chase.
// all: the same for the lines with an estimate together. once: the one-time lines together.
function pnSpending(lines, info, entries, w) {
  const sum = l => l.reduce((n, v) => n + (v || 0), 0);
  let outside = false;
  const rows = lines.map(it => {
    const weeks = Array(info.weeks).fill(null);
    entries.filter(e => e.line === it.id).forEach(e => {
      const at = pnWeekOf(e.when, info);
      outside = outside || at.outside;
      weeks[at.i] = (weeks[at.i] || 0) + e.amount;
    });
    const total = pnLineTotal(it, info), est = it.every === 'once' ? null : total / info.weeks;
    const blanks = est > 0 ? weeks.slice(0, w + 1).map((v, i) => (v === null ? i : -1)).filter(i => i >= 0) : [];
    return { id: it.id, name: it.name, total, est, weeks, spent: weeks[w], soFar: sum(weeks.slice(0, w + 1)), due: est === null ? null : est * (w + 1), ever: sum(weeks), blanks };
  });
  const weekly = rows.filter(r => r.est !== null), single = rows.filter(r => r.est === null);
  const weeks = Array.from({ length: info.weeks }, (_, i) => ({
    spent: weekly.every(r => r.weeks[i] === null) ? null : sum(weekly.map(r => r.weeks[i])),
    once: sum(single.map(r => r.weeks[i])),
    blank: weekly.filter(r => r.est > 0 && r.weeks[i] === null).length,
  }));
  return { rows, weeks, outside, ever: sum(rows.map(r => r.ever)), planned: sum(rows.map(r => r.total)),
    all: { est: sum(weekly.map(r => r.est)), spent: weeks[w].spent, soFar: sum(weekly.map(r => r.soFar)), due: sum(weekly.map(r => r.due)),
      blanks: weeks.map((x, i) => (i <= w && x.blank ? i : -1)).filter(i => i >= 0) },
    once: { total: sum(single.map(r => r.total)), spent: sum(single.map(r => r.ever)), lines: single.length } };
}
const pnWhole = n => pnMoney(Math.round(n));
const pnAbout = n => (n > 0 && n < .5 ? 'under $1' : Math.abs(n - Math.round(n)) < .005 ? pnWhole(n) : `about ${pnWhole(n)}`);
// Typing "$212" each week for an estimate of $211.76 isn't overspending: up to 50 cents a week (and
// 1% of the sum) counts as on estimate.
const pnGap = (spent, plan, weeks = 1) => { const d = spent - plan; return Math.abs(d) < Math.max(.5, Math.min(.5 * weeks, plan / 100)) ? 0 : Math.round(d); };
const pnDiff = (spent, plan, weeks) => { const d = pnGap(spent, plan, weeks); return d > 0 ? `${pnMoney(d)} over` : d < 0 ? `${pnMoney(-d)} under` : 'On estimate'; };
const pnIsOver = (spent, plan, weeks) => pnGap(spent, plan, weeks) > 0;
// "Week 2 isn't filled in", "Weeks 2, 3 and 5 aren't filled in", "9 weeks aren't filled in"
function pnBlankText(blanks) {
  const n = blanks.map(i => i + 1);
  return n.length === 1 ? `Week ${n[0]} isn’t filled in` : n.length > 3 ? `${n.length} weeks aren’t filled in` : `Weeks ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]} aren’t filled in`;
}
// "$20 under so far", but never "under" while a week is missing: a gap isn't money saved
const pnSoFarText = (r, weeks) => {
  const said = pnDiff(r.soFar, r.due, weeks) + (pnGap(r.soFar, r.due, weeks) ? ' so far' : '');
  if (pnIsOver(r.soFar, r.due, weeks)) return said + (r.blanks.length ? '. ' + pnBlankText(r.blanks) : '');
  return r.blanks.length ? pnBlankText(r.blanks) : r.due > 0 || r.soFar > 0 ? said : '';
};

// One item per line and week, with an id made from both: two devices filling in different boxes
// never touch the same item, and the same box on two devices is the same item.
function pnSpendId(line, when) {
  const id = `sp-${line}-${when}`;
  if (id.length <= 64) return id;
  let a = 5381, b = 52711;   // a very long id (from a plan file): shortened, the same way everywhere
  for (const ch of line) { a = (a * 33 ^ ch.charCodeAt(0)) >>> 0; b = (b * 31 + ch.charCodeAt(0)) >>> 0; }
  return `sp-${line.slice(0, 20)}-${a.toString(36)}${b.toString(36)}-${when}`;
}
// text: what is in the box. Empty takes the amount away; "0" is a real $0.
function pnSetSpend(lineId, w, text) {
  const line = planning.items[lineId], info = pnTermInfo();
  if (!line) return;
  const [keep, ...more] = pnList('spend').filter(e => e.line === lineId && pnWeekOf(e.when, info).i === w);
  more.forEach(e => { delete planning.items[e.id]; });   // two in one week after the dates moved: the box holds their sum
  if (!/\d/.test(text)) { if (keep) delete planning.items[keep.id]; }
  else {
    const when = pnWeeks(info)[w].start, id = keep ? keep.id : pnSpendId(lineId, when);
    planning.items[id] = { ...(keep || { id, term: pnTermKey(), type: 'spend', order: 0, line: lineId, when }), name: line.name, amount: pnNumber(text) };
  }
  pnSaveSoon();
}

function pnSpend(body) {
  const info = pnTermInfo(), weeks = pnWeeks(info), lines = pnList('budget');
  const current = pnThisWeek(info), early = todayKey() < info.start;
  const w = pnWeek === null ? (current === null ? (early ? 0 : weeks.length - 1) : current) : Math.min(pnWeek, weeks.length - 1);
  const day = k => { const d = keyToDate(k); return `${MO[d.getMonth()]} ${d.getDate()}`; };
  const span = x => { const a = day(x.start), b = day(x.end); return a.split(' ')[0] === b.split(' ')[0] ? `${a} – ${b.split(' ')[1]}` : `${a} – ${b}`; };
  const go = (i, focus) => { pnFlush(); pnWeek = i; renderPlanning(); const n = focus && $('pnBody').querySelector(focus); if (n && !n.disabled) n.focus(); };

  // the week, and a way to the others
  const head = el('div', 'pn-week');
  const arrow = (id, name, path, to) => {
    const b = el('button', 'icon-btn'); b.type = 'button'; b.id = id;
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="${path}"/></svg>`;
    b.setAttribute('aria-label', name);
    b.disabled = to < 0 || to >= weeks.length;
    b.addEventListener('click', () => go(to, '#' + id));
    return b;
  };
  const title = el('div', 'pn-wtitle');
  const long = Math.round((keyToDate(weeks[w].end) - keyToDate(weeks[w].start)) / 864e5) + 1;
  title.append(el('h3', null, `Week ${w + 1}`), el('p', null, span(weeks[w]) + (long === 7 ? '' : ` · the last week, ${long} days`)));
  head.append(arrow('pnWPrev', 'Previous week', 'M15 5l-7 7 7 7', w - 1), title, arrow('pnWNext', 'Next week', 'M9 5l7 7-7 7', w + 1));
  if (current !== null && w !== current) head.append(pnBtn('Back to this week', () => go(null, '#pnWPrev'), 'small pn-now'));
  body.append(head);
  const when = early ? `The term starts ${day(info.start)}. You can already fill in weeks you have paid for.`
    : current === null ? `The term ended ${day(info.end)}. You can still fill in any week.`
    : w > current ? 'This week hasn’t started yet.' : '';
  if (when) body.append(el('p', 'pn-note', when));

  const stats = el('div', 'pn-sum');
  const stat = label => { const d = el('div', 'pn-stat'), b = el('b'), s = el('small'); d.append(el('span', null, label), b, s); stats.append(d); return { b, s }; };
  const sWeek = stat(w === current ? 'Spent this week' : `Spent in week ${w + 1}`), sFar = stat(`Spent by the end of week ${w + 1}`), sLeft = stat(info.total ? 'Left of your total budget' : 'Left of what you planned');
  body.append(stats);

  // one row per category
  const table = el('div', 'pn-spend');
  const names = el('div', 'pn-srow pn-shead'); names.setAttribute('aria-hidden', 'true');
  ['Category', 'Spent', w === current ? 'This week' : `Week ${w + 1}`, `Weeks 1 to ${w + 1}`].forEach(t => names.append(el('span', null, t)));
  if (!w) names.lastChild.textContent = 'Week 1';
  table.append(names);
  const cells = new Map();
  const first = pnSpending(lines, info, pnList('spend'), w);
  lines.forEach((it, n) => {
    const row = el('div', 'pn-srow'), r = first.rows[n];
    const name = el('div', 'pn-sname');
    name.append(el('b', null, it.name), el('span', null, r.est === null ? `${pnMoney(r.total)} one time` : `${pnAbout(r.est)} a week`));
    const box = el('label', 'pn-money pn-paid'), input = el('input');
    input.type = 'text'; input.inputMode = 'decimal'; input.autocomplete = 'off'; input.enterKeyHint = 'next';
    const shown = v => (v === null ? '' : v.toLocaleString('en-CA', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }));
    input.value = shown(r.spent);
    input.setAttribute('aria-label', `Spent on ${it.name}, week ${w + 1}`);
    input.addEventListener('focus', () => input.select());
    input.addEventListener('input', () => { pnSetSpend(it.id, w, input.value); paint(); });
    input.addEventListener('blur', () => { input.value = /\d/.test(input.value) ? shown(pnNumber(input.value)) : ''; });
    input.addEventListener('keydown', e => {   // Enter: on to the next box
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const all = [...table.querySelectorAll('.pn-paid input')], next = all[all.indexOf(input) + 1];
      if (next) next.focus(); else input.blur();
    });
    box.append(el('span', null, '$'), input);
    const week = el('span', 'pn-sweek'), far = el('div', 'pn-sfar'), farSum = el('b'), farText = el('span');
    far.append(farSum, farText);
    cells.set(it.id, { week, farSum, farText });
    row.append(name, box, week, far);
    table.append(row);
  });
  body.append(table);

  const past = el('details', 'pn-past');
  past.open = pnOpen.has('weeks');
  past.addEventListener('toggle', () => { past.open ? pnOpen.add('weeks') : pnOpen.delete('weeks'); });
  const pastSum = el('summary'), pastList = el('div', 'pn-pastlist');
  past.append(pastSum, pastList);
  const until = current === null ? (early ? 0 : weeks.length) : current + 1;   // the weeks that have begun
  if (until > 1) body.append(past);

  // where the estimates come from, with a category of your own as the example
  const ex = lines.find(l => l.every === 'month' && l.amount > 0) || lines.find(l => l.every === 'week' && l.amount > 0);
  if (ex) {
    const t = pnLineTotal(ex, info);
    body.append(el('p', 'pn-note pn-how', `Estimates come from your plan: what a category costs over the term, split evenly over its ${info.weeks} weeks. ${ex.name} is `
      + (ex.every === 'month' ? `${pnMoney(ex.amount)} × ${info.months} months = ${pnMoney(t)}, and ${pnMoney(t)} ÷ ${info.weeks} is ${pnAbout(t / info.weeks)} a week.` : `${pnMoney(ex.amount)} a week, ${pnMoney(t)} in all.`)
      + ' If you change the plan, the estimates for past weeks change too.'));
  }
  body.append(el('p', 'pn-note', 'Leave a box empty if you don’t know yet. Type 0 if you spent nothing.'));
  if (first.outside) body.append(el('p', 'pn-note', 'Some amounts were entered for dates that are now outside the term. They are counted in the first or last week.'));

  // the sums follow the boxes without redrawing them
  function paint() {
    const s = pnSpending(pnList('budget'), info, pnList('spend'), w), a = s.all;
    const say = (node, text, over) => { node.textContent = text; node.classList.toggle('over', !!over); };
    s.rows.forEach(r => {
      const c = cells.get(r.id);
      if (!c) return;
      if (r.est === null) {
        say(c.week, r.spent === null ? '' : 'One-time cost');
        c.farSum.textContent = `${pnMoney(r.ever)} of ${pnMoney(r.total)}`;
        say(c.farText, pnIsOver(r.ever, r.total) ? `${pnDiff(r.ever, r.total)} the whole amount` : r.ever ? `${pnMoney(Math.round((r.total - r.ever) * 100) / 100)} left` : 'Nothing entered yet', pnIsOver(r.ever, r.total));
        return;
      }
      say(c.week, r.spent === null ? (r.est > 0 ? 'Not filled in' : '') : pnDiff(r.spent, r.est), r.spent !== null && pnIsOver(r.spent, r.est));
      c.week.classList.toggle('blank', r.spent === null);
      c.farSum.textContent = `${pnWhole(r.soFar)} of ${pnWhole(r.due)}`;
      say(c.farText, pnSoFarText(r, w + 1), pnIsOver(r.soFar, r.due, w + 1));
    });
    // a line under a big number: what it is out of, then how that is going
    const under = (node, of, text, over, ...more) => {
      node.textContent = `of ${of}`;
      const add = (t, cls) => { if (t) node.append(' · ', el('span', cls, t)); };
      add(text, over ? 'over' : '');
      more.forEach(t => add(t));
    };
    const blank = s.weeks[w].blank, once = s.weeks[w].once;
    const over = a.spent !== null && pnIsOver(a.spent, a.est);
    sWeek.b.textContent = pnMoney(a.spent || 0);
    under(sWeek.s, pnAbout(a.est), over || (!blank && a.est > 0) ? pnDiff(a.spent || 0, a.est) : '', over,
      blank ? `${blank} still to fill in` : '', once ? `plus ${pnMoney(once)} one-time` : '');
    sFar.b.textContent = pnWhole(a.soFar);
    under(sFar.s, pnWhole(a.due), pnSoFarText(a, w + 1), pnIsOver(a.soFar, a.due, w + 1), s.once.lines ? 'one-time costs not counted' : '');
    const base = info.total || s.planned;
    sLeft.b.textContent = pnWhole(base - s.ever);
    sLeft.b.classList.toggle('over', base - s.ever < 0);
    sLeft.s.textContent = `${pnWhole(s.ever)} of ${pnWhole(base)} spent in all weeks${s.once.lines ? ', with one-time costs' : ''}`;

    const gaps = s.weeks.slice(0, until).filter(x => x.blank).length;
    pastSum.textContent = '';
    pastSum.append(el('b', null, 'All weeks so far'), el('span', null, gaps ? `${gaps} of ${until} not fully filled in` : 'all filled in'));
    const most = Math.max(a.est, ...s.weeks.slice(0, until).map(x => x.spent || 0)) || 1;
    pastList.textContent = '';
    pastList.append(el('p', 'pn-note', 'The line across each bar is the week’s estimate. One-time costs are left out.'));
    s.weeks.slice(0, until).forEach((x, i) => {
      const b = el('button', 'pn-pweek'); b.type = 'button';
      if (i === w) b.setAttribute('aria-current', 'true');
      const bar = el('span', 'pn-pbar'), fill = el('i'), mark = el('u');
      fill.style.width = (x.spent || 0) / most * 100 + '%'; mark.style.left = a.est / most * 100 + '%';
      bar.append(fill, mark);
      const overIt = x.spent !== null && pnIsOver(x.spent, a.est);
      const said = el('span', 'pn-psaid', x.spent === null && x.blank ? 'Not filled in' : (overIt || !x.blank ? pnDiff(x.spent || 0, a.est) : '') + (x.blank ? `${overIt ? ', ' : ''}${x.blank} blank` : ''));
      said.classList.toggle('over', overIt);
      const label = el('span', 'pn-pname'); label.append(el('b', null, `Week ${i + 1}`), el('span', null, span(weeks[i])));
      b.append(label, bar, el('b', 'pn-pspent', x.spent === null ? '' : pnWhole(x.spent)), said);
      b.addEventListener('click', () => { go(i, '#pnWNext'); $('pnBody').querySelector('.pn-week').scrollIntoView({ block: 'nearest' }); });
      pastList.append(b);
    });
  }
  paint();
}

function pnBudget(body) {
  const lines = pnList('budget');
  if (!lines.length) { pnPlan(body); return; }
  const view = pnView || pnUsualView();
  const seg = el('div', 'seg pn-view');
  seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Budget page');
  [['spend', 'Spending'], ['plan', 'Plan']].forEach(([id, name]) => {
    const b = pnBtn(name, () => { pnFlush(); pnView = id; pnWeek = null; renderPlanning(); $('pnBody').querySelector(`[data-pnview="${id}"]`).focus(); }, 'plain');
    b.dataset.pnview = id;
    b.setAttribute('aria-pressed', String(view === id));
    seg.append(b);
  });
  body.append(seg);
  (view === 'spend' ? pnSpend : pnPlan)(body);
}

// The plan: the total, the pie, and what each category should cost
function pnPlan(body) {
  const info = pnTermInfo();
  const lines = pnList('budget');

  const sum = el('div', 'pn-sum');
  const stat = (label, node) => { const d = el('div', 'pn-stat'); d.append(el('span', null, label), node); sum.append(d); return node; };
  stat('Total budget', pnMoneyBox(info.total, 'Total budget', n => { pnSetTerm('total', n); paint(); }));
  const planned = stat('Planned', el('b'));
  const left = stat('Left over', el('b'));
  const fig = el('div', 'pn-fig');
  const pie = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  pie.setAttribute('class', 'pn-pie'); pie.setAttribute('role', 'img');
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
  lines.forEach(it => {
    const row = el('div', 'pn-line');
    row.addEventListener('pointerenter', () => point(it.id));
    row.addEventListener('pointerleave', () => point(null));
    row.addEventListener('focusin', () => point(it.id));
    row.addEventListener('focusout', () => point(null));
    const every = pnEverySelect(it.every, `How often: ${it.name}`);
    every.addEventListener('change', () => { pnSet(it.id, 'every', every.value); paint(); });
    const tot = el('span', 'pn-ltotal');
    const pct = el('span', 'pn-pct'); pct.setAttribute('role', 'img');
    cells.set(it.id, { row, tot, pct });
    row.append(
      pnText(it.name, 'Category', v => { pnSet(it.id, 'name', v); paint(); }, { required: true, cls: 'pn-name' }),
      pnMoneyBox(it.amount, `Amount: ${it.name}`, n => { pnSet(it.id, 'amount', n); paint(); }),
      every, tot, pct,
      pnDel(it.name, () => pnDelete([it.id, ...pnList('spend').filter(s => s.line === it.id).map(s => s.id)], `“${it.name}”`)));
    table.append(row);
  });
  const rest = el('div', 'pn-line pn-rest');
  const restTot = el('span', 'pn-ltotal'), restPct = el('span', 'pn-pct');
  rest.append(el('span', 'pn-name', 'Left'), restTot, restPct);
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
    pnRedrawPie = () => { pnDrawPie(pie, pnPieSlices(sums, now.total), fig.clientWidth || 358, point); point(lit); };
    if (fig.isConnected || !lines.length) pnRedrawPie();   // the first time, once it is on the page (renderPlanning)
    pie.setAttribute('aria-label', !(p > 0) ? 'Pie chart: nothing planned yet'
      : `Pie chart of ${over || !now.total ? 'what is planned' : 'your total budget'}: `
        + rows.filter(r => r.total > 0).map(r => `${r.name} ${pnPct(r.total / (spare > 0 ? now.total : p))}`).join(', ')
        + (spare > 0 ? `, left ${pnPct(spare / now.total)}` : '') + (over ? `. ${pnMoney(-spare)} over your budget` : ''));
    note.textContent = '';
    if (!now.total) note.append('Type your total budget for the term above.' + (p ? ' Until then, each percentage is a share of what you have planned.' : ''));
    else if (over) note.append(el('strong', null, `This plan is ${pnMoney(-spare)} over your budget.`), ' The pie shows the whole plan. The percentages are shares of your budget, so they add up to more than 100%.');
    else note.append(`That leaves about ${pnMoney(Math.floor(spare / now.weeks))} a week for anything not listed.`);
  }

  if (lines.length) {
    const top = el('div', 'pn-top');
    const side = el('div', 'pn-topside');
    fig.append(pie);
    side.append(sum, note);
    top.append(side, fig);
    body.append(top, table);
  } else {
    body.append(sum, note);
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
