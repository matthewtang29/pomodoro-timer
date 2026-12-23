// ================================================================= TASKS
// A small Todoist-style task list: quick add with shortcuts, priorities p1–p4,
// easy / medium / hard difficulty, #projects, due dates, and Today / Upcoming / All / Done views.
// Tasks can be linked to the timer so focus time is credited to them.
// Each task can have a checklist of subtasks (stored on the task as
// subtasks: [{ id, title, done }], so they sync and back up with it).

const TASKS_KEY = 'pomodoro-tasks-v1';
let tasks = loadTasks();
let taskView = 'all';
let projFilter = '';
let editingId = null;
let currentTaskId = null;           // task linked to the timer
let focusUnsaved = false;   // focus time added since the last save (saved every 10 s, and on close)
let qaState = { due: '', priority: 4, difficulty: 3, project: '' };   // values from the form controls

// keep only well-formed tasks (an object with an id and a title), so bad data can't crash rendering
function cleanTasks(d) {
  d.items = d.items.filter(t => isPlainObj(t) && (typeof t.id === 'string' || typeof t.id === 'number') && t.id !== '' && typeof t.title === 'string');
  return d;
}
function loadTasks() {
  try {
    const d = JSON.parse(localStorage.getItem(TASKS_KEY));
    if (isPlainObj(d) && Array.isArray(d.items)) return cleanTasks(d);
  } catch (e) {}
  return { v: 1, items: [] };
}
function saveTasks() {
  focusUnsaved = false;
  if (typeof Sync !== 'undefined') Sync.stamp('tasks');
  safeSetItem(TASKS_KEY, JSON.stringify(tasks));
  renderSideNav();
  if (typeof BoardSync !== 'undefined') BoardSync.changed();   // desk robot: resend if the shown lines changed
}
function restoreTasks(data) {
  tasks = data;
  saveTasks();
  renderTasks();
  renderTimerTask();
}
function taskById(id) { return tasks.items.find(t => t.id === id); }
function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function todayKey() { return dayKey(Date.now()); }

// ---------------------------------------------------------------- quick-add parser
const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const WD_RE = 'sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?';
const MO_RE = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';

// ---------------------------------------------------------------- repeating tasks
// A repeating task has repeat: 'daily' | 'weekdays' | 'weekly' | 'biweekly' | 'monthly'.
// Checking it off keeps the done copy (for history and scores) and adds a fresh
// copy due on the next date.
const REPEAT_LABEL = { daily: 'Every day', weekdays: 'Every weekday', weekly: 'Every week', biweekly: 'Every 2 weeks', monthly: 'Every month' };
const REPEAT_WORDS = [
  [/\s(?:every\s+day|daily)(?=\s)/i, 'daily'],
  [/\s(?:every\s+weekday|weekdays)(?=\s)/i, 'weekdays'],
  [/\s(?:every\s+(?:2|two|other)\s+weeks?|biweekly|fortnightly)(?=\s)/i, 'biweekly'],
  [/\s(?:every\s+week|weekly)(?=\s)/i, 'weekly'],
  [/\s(?:every\s+month|monthly)(?=\s)/i, 'monthly'],
];

// One step forward from day key k
function stepRepeat(k, repeat) {
  const d = keyToDate(k);
  if (repeat === 'daily') d.setDate(d.getDate() + 1);
  else if (repeat === 'weekdays') { do d.setDate(d.getDate() + 1); while (d.getDay() === 0 || d.getDay() === 6); }
  else if (repeat === 'weekly') d.setDate(d.getDate() + 7);
  else if (repeat === 'biweekly') d.setDate(d.getDate() + 14);
  else if (repeat === 'monthly') {
    const day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + 1);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));   // Jan 31 -> Feb 28
  }
  return dayKey(d);
}
// The next due date after finishing: keeps the pattern, and skips ahead past today if it was overdue
function nextDue(t) {
  const today = todayKey();
  let k = stepRepeat(t.due || today, t.repeat);
  while (k <= today) k = stepRepeat(k, t.repeat);
  return k;
}

// "Circuits lab report fri !high d3 #ECE140" ->
// { title: 'Circuits lab report', due: '2026-10-02', priority: 1, difficulty: 5, project: 'ECE140' }
// (d1 easy, d2 medium, d3 hard)
function parseQuickAdd(text) {
  let t = ` ${text} `;
  const out = {};
  // fn returns false to leave the match alone, or a string to put in its place
  const take = (re, fn) => {
    t = t.replace(re, (...m) => { const r = fn(...m); return r === false ? m[0] : typeof r === 'string' ? r : ' '; });
  };
  // priority is just high (1) or low (4): "!high", "!low", "!" — old p1–p4 still work (p1/p2 high)
  take(/\s!(?:high|hi|h)?(?=\s)/i, () => { out.priority = 1; });
  take(/\s!(?:low|lo|l)(?=\s)/i, () => { out.priority = 4; });
  take(/\s[pP]([1-4])(?=\s)/, (_, n) => { out.priority = +n <= 2 ? 1 : 4; });
  take(/\s[dD]([1-3])(?=\s)/, (_, n) => { out.difficulty = DIFF_VALUES[n - 1]; });
  // an existing project whose name has spaces ("#Design Team"), longest first, then "#word"
  const spaced = typeof projects === 'function' ? projects().filter(p => /\s/.test(p)).sort((a, b) => b.length - a.length) : [];
  for (const name of spaced) {
    if (out.project) break;
    take(new RegExp(`\\s#(${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=\\s)`, 'i'), () => { out.project = name; });
  }
  if (!out.project) take(/\s#([\w\-.]+)(?=\s)/, (_, p) => { out.project = p; });
  // repeats: "every day", "daily", "weekdays", "every 2 weeks", "monthly"...
  // "every mon" repeats weekly and leaves "mon" behind so it also sets the due date
  take(new RegExp(`\\severy\\s+(${WD_RE})(?=\\s)`, 'i'), (_, d) => { out.repeat = 'weekly'; return ` ${d} `; });
  REPEAT_WORDS.forEach(([re, v]) => take(re, () => { if (out.repeat) return false; out.repeat = v; }));

  const base = new Date(); base.setHours(0, 0, 0, 0);
  const plus = n => { const d = new Date(base); d.setDate(d.getDate() + n); return dayKey(d); };
  const monthDay = (mo, day) => {
    if (day < 1 || day > 31 || mo < 0 || mo > 11) return null;
    const d = new Date(base.getFullYear(), mo, day);
    if (d.getMonth() !== mo) return null;              // e.g. feb 31
    if (d < base) d.setFullYear(d.getFullYear() + 1);  // already passed this year
    return dayKey(d);
  };
  const mo3 = m => MONTHS[m.slice(0, 3).toLowerCase()];
  // Each pattern turns a match into a date. If several date phrases appear,
  // the last one wins (dates are usually typed at the end).
  const patterns = [
    [/\s(?:due\s+)?(?:today|tod)(?=\s)/gi, () => plus(0)],
    [/\s(?:due\s+)?(?:tomorrow|tmrw|tmr)(?=\s)/gi, () => plus(1)],
    [/\s(?:due\s+)?(?:yesterday|yday)(?=\s)/gi, () => plus(-1)],
    [/\sin\s+(\d{1,3})\s+days?(?=\s)/gi, m => plus(+m[1])],
    [/\snext\s+week(?=\s)/gi, () => plus(((8 - base.getDay()) % 7) || 7)],
    [new RegExp(`\\s(?:due\\s+)?(?:on\\s+)?(next\\s+)?(${WD_RE})(?=\\s)`, 'gi'), m => {
      let diff = (WEEKDAYS[m[2].slice(0, 3).toLowerCase()] - base.getDay() + 7) % 7;
      if (m[1] && diff === 0) diff = 7;
      return plus(diff);
    }],
    [new RegExp(`\\s(?:due\\s+)?(?:on\\s+)?(${MO_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?=\\s)`, 'gi'), m => monthDay(mo3(m[1]), +m[2])],
    [new RegExp(`\\s(?:due\\s+)?(?:on\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MO_RE})(?=\\s)`, 'gi'), m => monthDay(mo3(m[2]), +m[1])],
    [/\s(?:due\s+)?(\d{1,2})\/(\d{1,2})(?=\s)/g, m => monthDay(+m[1] - 1, +m[2])],
  ];
  let best = null;
  patterns.forEach(([re, fn]) => {
    for (const m of t.matchAll(re)) {
      const due = fn(m);
      if (due && (!best || m.index > best.index)) best = { index: m.index, length: m[0].length, due };
    }
  });
  if (best) {
    out.due = best.due;
    t = t.slice(0, best.index) + ' ' + t.slice(best.index + best.length);
  }

  out.title = t.replace(/\s+/g, ' ').trim();
  return out;
}

// ---------------------------------------------------------------- small formatters
function fmtDue(k) {
  const today = todayKey();
  if (!k) return '';
  if (k === today) return 'Today';
  if (k === shiftKey(today, 1)) return 'Tomorrow';
  if (k === shiftKey(today, -1)) return 'Yesterday';
  const d = keyToDate(k);
  const diff = Math.round((d - keyToDate(today)) / 86400000);
  if (diff > 1 && diff < 7) return WD[d.getDay()];
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `${MO[d.getMonth()]} ${d.getDate()}${sameYear ? '' : ', ' + d.getFullYear()}`;
}
function diffDots(n) {
  const wrap = el('span', 'dots');
  wrap.setAttribute('aria-hidden', 'true');
  for (let i = 1; i <= 3; i++) wrap.append(el('i', i <= diffLevel(n) ? 'on' : ''));
  return wrap;
}
const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5L20 7"/></svg>';

function projects() {
  return [...new Set(tasks.items.map(t => t.project).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

// ---------------------------------------------------------------- mutations
function addTask(fields) {
  const t = newTask(fields);
  tasks.items.push(t);
  saveTasks();
  refreshTaskViews();
  return t;
}

function newTask(fields) {
  const t = {
    id: newId(),
    title: fields.title,
    due: fields.due || (fields.repeat ? todayKey() : null),   // a repeat needs a start date
    priority: fields.priority || 4,
    difficulty: fields.difficulty || 3,
    project: fields.project || '',
    created: Date.now(),
    done: null,
    focusSec: 0,
  };
  if (fields.repeat) t.repeat = fields.repeat;
  return t;
}

// The small Ctrl+Space window (./?popup=add) saves here when no Pomegranate window is open.
// It doesn't run cloud sync, so it writes the task straight to storage with its own update
// time; the next time the app opens, sync sees a task the cloud doesn't have and uploads it.
function addTaskToStorage(fields) {
  const list = loadTasks();
  const t = newTask(fields);
  t.u = Date.now();
  list.items.push(t);
  safeSetItem(TASKS_KEY, JSON.stringify(list));
  return t;
}

// Removes a project: its tasks stay, they just lose the #tag (Undo puts it back)
function deleteProject(p) {
  const tagged = tasks.items.filter(t => t.project === p);
  if (!tagged.length) return;
  const n = tagged.filter(t => !t.done).length;
  if (!confirm(`Delete project "${p}"?\n\nIts ${tagged.length} task${tagged.length === 1 ? '' : 's'}${n ? ` (${n} open)` : ''} will be kept, just without a project.`)) return;
  tagged.forEach(t => { t.project = ''; });
  if (projFilter === p) projFilter = '';
  saveTasks();
  refreshTaskViews();
  toast(`Deleted project "${p}"`, 'Undo', () => {
    tagged.forEach(t => { t.project = p; });
    saveTasks();
    refreshTaskViews();
  });
}

// Renames a project: its tasks get the new #tag, and its pin, fold and dashboard
// "hidden" setting go with it. Renaming to a name that exists merges the two (asks first).
function renameProject(from, to) {
  to = String(to || '').trim().replace(/^#+\s*/, '');
  if (!to || to === from) return false;
  const tagged = tasks.items.filter(t => t.project === from);
  if (!tagged.length) return false;
  const merge = projects().includes(to);
  if (merge && !confirm(`Project "${to}" already exists.\n\nMove the ${tagged.length} task${tagged.length === 1 ? '' : 's'} from "${from}" into it?`)) return false;
  const hiddenList = () => (typeof upcomingPrefs !== 'undefined' ? upcomingPrefs.hidden : null);
  const before = {
    pinned: [...pinnedProjects], folded: [...foldedProjects],
    hidden: hiddenList() ? hiddenList().slice() : null, filter: projFilter, qa: qaState.project,
  };
  const moveName = (set, key) => {
    if (!set.has(from)) return;
    set.delete(from);
    if (!merge) set.add(to);   // merging: the existing project keeps its own setting
    safeSetItem(key, JSON.stringify([...set]));
  };
  tagged.forEach(t => { t.project = to; });
  moveName(pinnedProjects, PINNED_KEY);
  moveName(foldedProjects, FOLDED_KEY);
  if (hiddenList()) {
    const h = new Set(hiddenList());
    if (h.has(from)) { h.delete(from); if (!merge) h.add(to); upcomingPrefs.hidden = [...h]; saveUpcomingPrefs(); }
  }
  if (projFilter === from) projFilter = to;
  if (qaState.project === from) qaState.project = to;
  saveTasks();
  refreshTaskViews();
  renderQaPreview();
  toast(merge ? `Moved "${from}" into "${to}"` : `Renamed "${from}" to "${to}"`, 'Undo', () => {
    tagged.forEach(t => { if (t.project === to) t.project = from; });
    pinnedProjects.clear(); before.pinned.forEach(p => pinnedProjects.add(p));
    foldedProjects.clear(); before.folded.forEach(p => foldedProjects.add(p));
    safeSetItem(PINNED_KEY, JSON.stringify(before.pinned));
    safeSetItem(FOLDED_KEY, JSON.stringify(before.folded));
    if (before.hidden) { upcomingPrefs.hidden = before.hidden; saveUpcomingPrefs(); }
    if (projFilter === to) projFilter = before.filter;
    if (qaState.project === to) qaState.project = before.qa;
    saveTasks();
    refreshTaskViews();
    renderQaPreview();
  });
  return true;
}

function setTaskDone(id, done, at = Date.now()) {   // at: when it was ticked, if earlier (phonewidget.js)
  const t = taskById(id);
  if (!t) return;
  t.done = done ? at : null;
  // credit a session that's running right now
  if (typeof liveSession !== 'undefined' && liveSession) {
    liveSession.tasksDone = liveSession.tasksDone || [];
    if (done) liveSession.tasksDone.push({ id, difficulty: t.difficulty });
    else liveSession.tasksDone = liveSession.tasksDone.filter(x => x.id !== id);
  }
  if (done && currentTaskId === id) setCurrentTask(null);
  let next = null;
  if (done && t.repeat && REPEAT_LABEL[t.repeat]) {
    // repeating: add the next one (subtasks start unchecked again)
    next = {
      ...t, id: newId(), due: nextDue(t), created: Date.now(), done: null, focusSec: 0,
      subtasks: (t.subtasks || []).map(s => ({ ...s, id: newId(), done: false })),
    };
    delete next.spawned;
    tasks.items.push(next);
    t.spawned = next.id;
  } else if (!done && t.spawned) {
    // un-checking takes back the copy it made, unless that one has been worked on since
    const n = taskById(t.spawned);
    if (n && !n.done && !n.focusSec) tasks.items.splice(tasks.items.indexOf(n), 1);
    delete t.spawned;
  }
  saveTasks();
  refreshTaskViews();
  if (done) toast(next ? `Completed "${t.title}" · next ${fmtDue(next.due)}` : `Completed "${t.title}"`, 'Undo', () => setTaskDone(id, false));
}

function deleteTask(id) {
  const i = tasks.items.findIndex(t => t.id === id);
  if (i < 0) return;
  const [removed] = tasks.items.splice(i, 1);
  if (currentTaskId === id) setCurrentTask(null);
  saveTasks();
  refreshTaskViews();
  toast(`Deleted "${removed.title}"`, 'Undo', () => {
    tasks.items.splice(i, 0, removed);
    saveTasks();
    refreshTaskViews();
  });
}

// Called by analytics every focus second-tick
let lastTaskSave = 0;
function onFocusTick(secs) {
  if (!currentTaskId) return;
  const t = taskById(currentTaskId);
  if (!t) return;
  t.focusSec = (t.focusSec || 0) + secs;
  if (liveSession) {
    liveSession.work = liveSession.work || {};
    liveSession.diffs = liveSession.diffs || {};
    liveSession.work[t.id] = (liveSession.work[t.id] || 0) + secs;
    liveSession.diffs[t.id] = t.difficulty;
  }
  if (Date.now() - lastTaskSave > 10000) { lastTaskSave = Date.now(); saveTasks(); }
  else focusUnsaved = true;
}
// On close, save only the focus time not saved yet. Saving unconditionally wrote this window's
// copy of the whole list over the stored one: the hidden Ctrl+Space / Ctrl+0 windows and a
// second "already open" window keep the list as it was when they loaded, so closing or reloading
// one put back tasks checked off in the app since. Sync didn't repair it: the old copy is older
// than the cloud's, so it isn't uploaded, and the cloud's isn't downloaded again (only changes).
window.addEventListener('pagehide', () => { if (focusUnsaved) saveTasks(); });

function refreshTaskViews() {
  if (!$('tasksView').hidden) renderTasks();
  if (!$('calView').hidden && typeof renderCalendar === 'function') renderCalendar();
  if (!$('todayView').hidden && typeof renderDashboard === 'function') renderDashboard();
  renderTimerTask();
  renderProjectLists();
  paintTaskSheet();   // mobile.js
  if (focusSub) {   // keep typing: put the cursor back in the "add a subtask" box
    const box = [...(taskSheet ? taskSheet.dlg : document).querySelectorAll('[data-sub-input]')].find(i => i.dataset.subInput === focusSub && i.offsetParent);
    if (box) box.focus();
    focusSub = null;
  }
}

// ---------------------------------------------------------------- subtasks
const openSubs = new Set();   // tasks whose checklist is showing
let focusSub = null;          // task whose "add a subtask" box should get the cursor next
function subsOf(t) { return Array.isArray(t.subtasks) ? t.subtasks : []; }

function addSubtask(id, title) {
  const t = taskById(id);
  if (!t || !title.trim()) return;
  t.subtasks = [...subsOf(t), { id: newId(), title: title.trim(), done: false }];
  openSubs.add(id);
  saveTasks();
  refreshTaskViews();
}
function toggleSubtask(id, sid) {
  const t = taskById(id);
  const s = t && subsOf(t).find(x => x.id === sid);
  if (!s) return;
  s.done = !s.done;
  saveTasks();
  refreshTaskViews();
  if (s.done && !t.done && subsOf(t).every(x => x.done)) {
    toast(`All subtasks of "${t.title}" done`, 'Complete task', () => setTaskDone(id, true));
  }
}
function deleteSubtask(id, sid) {
  const t = taskById(id);
  const list = t ? subsOf(t) : [];
  const i = list.findIndex(x => x.id === sid);
  if (i < 0) return;
  const [gone] = list.splice(i, 1);
  t.subtasks = list;
  saveTasks();
  refreshTaskViews();
  toast(`Deleted subtask "${gone.title}"`, 'Undo', () => {
    const now = subsOf(t);
    now.splice(i, 0, gone);
    t.subtasks = now;
    saveTasks();
    refreshTaskViews();
  });
}

// The checklist under a task (Tasks tab, Calendar day panel, Timer tab)
function subtaskList(t) {
  const box = el('div', 'subtasks');
  subsOf(t).forEach(s => {
    const row = el('div', 'subtask' + (s.done ? ' done' : ''));
    const c = el('button', 'sub-check');
    c.type = 'button';
    c.innerHTML = CHECK_SVG;
    c.setAttribute('aria-pressed', String(!!s.done));
    c.setAttribute('aria-label', `${s.done ? 'Mark not done' : 'Complete'}: ${s.title}`);
    c.addEventListener('click', () => toggleSubtask(t.id, s.id));
    const del = el('button', 'sub-del', '×');
    del.type = 'button';
    del.title = 'Delete subtask';
    del.setAttribute('aria-label', `Delete subtask "${s.title}"`);
    del.addEventListener('click', () => deleteSubtask(t.id, s.id));
    row.append(c, el('span', 'sub-title', s.title), del);
    box.append(row);
  });
  if (!t.done) {
    const f = el('form', 'sub-add');
    f.autocomplete = 'off';
    const i = el('input');
    i.placeholder = 'Add a subtask…';
    i.dataset.subInput = t.id;
    i.setAttribute('aria-label', `New subtask for "${t.title}"`);
    i.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !i.value) { e.preventDefault(); openSubs.delete(t.id); refreshTaskViews(); }
    });
    f.append(i);
    f.addEventListener('submit', e => {
      e.preventDefault();
      if (!i.value.trim()) return;
      focusSub = t.id;
      addSubtask(t.id, i.value);
    });
    box.append(f);
  }
  return box;
}

// The checklist for the task on the timer, under "Working on"
function renderTimerSubs() {
  const box = $('timerSubs');
  if (!box) return;
  const t = currentTaskId ? taskById(currentTaskId) : null;
  const sig = t ? t.id + JSON.stringify(subsOf(t)) : '';
  if (sig === box.dataset.sig) return;   // unchanged: don't rebuild (keeps typing in the box)
  box.dataset.sig = sig;
  box.textContent = '';
  box.hidden = !t;
  if (t) box.append(subtaskList(t));
}

// ---------------------------------------------------------------- task list
// Priority is high or low. Stored as 1 (high) / 4 (low); older tasks may have 2 or 3 (2 counts as high).
function isHigh(t) { return (t.priority || 4) <= 2; }
function priLabel(p) { return p <= 2 ? 'High' : 'Low'; }

// Hardest first, then high priority, then soonest due
function sortTasks(list) {
  return list.slice().sort((a, b) =>
    diffLevel(b.difficulty) - diffLevel(a.difficulty) ||
    isHigh(b) - isHigh(a) ||
    (a.due || '9999').localeCompare(b.due || '9999') ||
    a.created - b.created);
}

// The Sort menu on the Tasks tab. "project" groups by project (hardest first inside each);
// the others are one list in that order. Kept on this device.
const TASK_SORT_KEY = 'pomodoro-task-sort';
const TASK_SORTS = ['project', 'due', 'difficulty', 'priority'];
let taskSort = (() => { try { const s = localStorage.getItem(TASK_SORT_KEY); return TASK_SORTS.includes(s) ? s : 'project'; } catch (e) { return 'project'; } })();

const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999');
const byHard = (a, b) => diffLevel(b.difficulty) - diffLevel(a.difficulty);
const byHigh = (a, b) => isHigh(b) - isHigh(a);
const SORT_ORDER = {
  due: [byDue, byHigh, byHard],
  difficulty: [byHard, byDue, byHigh],
  priority: [byHigh, byDue, byHard],
};
// Sorts by due date, difficulty or priority (undated tasks last when by date)
function sortTasksBy(list, sort) {
  const cmps = SORT_ORDER[sort] || SORT_ORDER.due;
  return list.slice().sort((a, b) => { for (const c of cmps) { const r = c(a, b); if (r) return r; } return a.created - b.created; });
}

// Project groups folded shut on the Tasks tab ('' = No project). Kept on this device.
const FOLDED_KEY = 'pomodoro-folded-projects';
const foldedProjects = new Set((() => { try { const a = JSON.parse(localStorage.getItem(FOLDED_KEY)); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch (e) { return []; } })());

// Pinned projects sit at the top of the sidebar list with a yellow star in place of the #. Kept on this device.
const PINNED_KEY = 'pomodoro-pinned-projects';
const pinnedProjects = new Set((() => { try { const a = JSON.parse(localStorage.getItem(PINNED_KEY)); return Array.isArray(a) ? a.filter(x => typeof x === 'string') : []; } catch (e) { return []; } })());
function togglePinProject(p) {
  if (pinnedProjects.has(p)) pinnedProjects.delete(p); else pinnedProjects.add(p);
  safeSetItem(PINNED_KEY, JSON.stringify([...pinnedProjects]));
  renderSideNav();
}

const VIEW_LEVEL = { easy: 1, medium: 2, hard: 3 };
const VIEW_TITLE = { easy: 'Easy tasks', medium: 'Medium tasks', hard: 'Hard tasks', all: 'All tasks', done: 'Done' };

function renderTasks() {
  const box = $('taskList');
  box.textContent = '';
  const today = todayKey();
  let open = tasks.items.filter(t => !t.done && (!projFilter || t.project === projFilter));
  const groups = [];

  if (taskView !== 'done') {
    // Easy / Medium / Hard show one difficulty; All shows every open task. Grouped by project.
    const lvl = VIEW_LEVEL[taskView];
    if (lvl) open = open.filter(t => diffLevel(t.difficulty) === lvl);
    if (taskSort === 'project') {
      const byProj = {};
      sortTasks(open).forEach(t => (byProj[t.project || ''] = byProj[t.project || ''] || []).push(t));
      Object.keys(byProj).sort((a, b) => (a === '') - (b === '') || a.localeCompare(b)).forEach(p => {
        groups.push({ title: p ? '# ' + p : 'No project', items: byProj[p], proj: p });
      });
    } else if (open.length) {
      groups.push({ title: VIEW_TITLE[taskView], items: sortTasksBy(open, taskSort) });
    }
    if (!groups.length) groups.push({ title: VIEW_TITLE[taskView], items: [],
      empty: lvl ? `No open ${VIEW_TITLE[taskView].toLowerCase()}.` : 'No open tasks. Nice.' });
  } else {
    const done = tasks.items.filter(t => t.done && (!projFilter || t.project === projFilter))
      .sort((a, b) => b.done - a.done).slice(0, 100);
    const byDay = {};
    done.forEach(t => { const k = dayKey(t.done); (byDay[k] = byDay[k] || []).push(t); });
    Object.keys(byDay).sort().reverse().forEach(k => groups.push({ title: fmtDay(k, today), items: byDay[k] }));
    if (!groups.length) groups.push({ title: 'Done', items: [], empty: 'Completed tasks will show up here.' });
  }

  groups.forEach(g => {
    const sec = el('section', 'task-group');
    // project groups fold away: the arrow hides or shows that project's tasks
    const foldable = typeof g.proj === 'string';
    const folded = foldable && foldedProjects.has(g.proj);
    const h = el('h4', g.cls || '', foldable ? null : g.title);
    if (foldable) {
      const fold = el('button', 'task-fold');
      fold.type = 'button';
      fold.setAttribute('aria-expanded', String(!folded));
      fold.append(el('i', null, '▾'), document.createTextNode(g.title));
      fold.addEventListener('click', () => {
        if (foldedProjects.has(g.proj)) foldedProjects.delete(g.proj); else foldedProjects.add(g.proj);
        safeSetItem(FOLDED_KEY, JSON.stringify([...foldedProjects]));
        renderTasks();
        const again = [...$('taskList').querySelectorAll('.task-fold')].find(b => b.textContent.slice(1) === g.title);
        if (again) again.focus();
      });
      h.append(fold);
      if (folded) sec.classList.add('folded');
    }
    const pts = g.items.reduce((a, t) => a + t.difficulty, 0);
    if (g.items.length && !g.plain) h.append(el('span', null, `${g.items.length} task${g.items.length > 1 ? 's' : ''} · ${pts} pts`));
    else if (g.sub && !g.plain) h.append(el('span', null, g.sub));
    if (!g.noHead) sec.append(h);
    if (!g.items.length && g.empty) sec.append(el('div', 'task-empty', g.empty));
    if (!folded) g.items.forEach(t => sec.append(t.id === editingId ? taskEditor(t) : taskRow(t)));
    box.append(sec);
  });

  // page header
  const shown = groups.reduce((a, g) => a + (g.plain ? 0 : g.items.length), 0);
  const doneToday = tasks.items.filter(t => t.done && dayKey(t.done) === today).length;
  $('taskSub').textContent = (projFilter ? `${VIEW_TITLE[taskView]} · ` : '')
    + `${shown} task${shown === 1 ? '' : 's'}` + (taskView !== 'done' ? ` · ${doneToday} done today` : '');
  renderSideNav();
}

// The Projects list folds shut from its heading. Kept on this device.
const PROJ_FOLD_KEY = 'pomodoro-projects-folded';
let projectsFolded = (() => { try { return localStorage.getItem(PROJ_FOLD_KEY) === '1'; } catch (e) { return false; } })();
document.querySelectorAll('[data-projtoggle]').forEach(b => b.addEventListener('click', () => {
  projectsFolded = !projectsFolded;
  safeSetItem(PROJ_FOLD_KEY, projectsFolded ? '1' : '0');
  renderSideNav();
}));

// Sidebar: open-task count on the Tasks tab, and the project list (click to filter)
function renderSideNav() {
  const today = todayKey();
  const open = tasks.items.filter(t => !t.done);
  const dueNow = open.filter(t => t.due && t.due <= today).length;
  $('tabTaskCount').textContent = dueNow || '';
  const ps = projects();
  const boxes = [$('sideProjects'), $('browseProjects')];   // the sidebar, and Browse on a phone
  boxes.forEach(b => { b.textContent = ''; b.hidden = projectsFolded; });
  $('sideProjectsWrap').hidden = $('browseProjectsWrap').hidden = !ps.length;
  document.querySelectorAll('[data-projtoggle]').forEach(b => b.setAttribute('aria-expanded', String(!projectsFolded)));
  ps.sort((x, y) => pinnedProjects.has(y) - pinnedProjects.has(x));   // pinned first, each part still A–Z
  boxes.forEach(box => ps.forEach(p => {
    const pinned = pinnedProjects.has(p);
    const n = open.filter(t => t.project === p).length;
    const b = el('button', 'side-proj');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(!$('tasksView').hidden && projFilter === p));
    b.append(el('span', 'hash' + (pinned ? ' pinned' : ''), pinned ? '★' : '#'), el('span', 'name', p), el('span', 'count', n ? String(n) : ''));
    b.addEventListener('click', () => {
      projFilter = projFilter === p && !$('tasksView').hidden ? '' : p;
      qaFollowProject();
      showTab('tasks');
    });
    box.append(b);
  }));
  renderTaskTitle();
}

// The Tasks page title: the view ("All tasks") or, with a project picked, that project's
// name. Clicking the name renames it; the star beside it pins it.
function renderTaskTitle() {
  const h = $('taskTitle');
  if (h.querySelector('input')) return;   // being renamed: leave the box alone
  h.textContent = '';
  h.classList.toggle('proj-title', !!projFilter);
  // inside a project the Sort and project menus step aside for its Delete button
  $('taskSort').hidden = $('projFilter').hidden = !!projFilter;
  $('projDelete').hidden = !projFilter;
  if (!projFilter) { h.textContent = VIEW_TITLE[taskView]; return; }
  const p = projFilter;
  const pinned = pinnedProjects.has(p);
  const name = el('button', 'pt-name', p);
  name.type = 'button';
  name.title = 'Rename this project';
  name.setAttribute('aria-label', `Project ${p}. Rename`);
  name.addEventListener('click', () => editProjectName(p));
  const star = el('button', 'pt-star' + (pinned ? ' on' : ''), pinned ? '★' : '☆');
  star.type = 'button';
  star.title = pinned ? 'Unpin this project' : 'Pin this project to the top of the sidebar';
  star.setAttribute('aria-label', pinned ? `Unpin project ${p}` : `Pin project ${p}`);
  star.setAttribute('aria-pressed', String(pinned));
  star.addEventListener('click', () => { togglePinProject(p); $('taskTitle').querySelector('.pt-star')?.focus(); });
  h.append(el('span', 'pt-hash', '#'), name, star);
}

// Turns the title into a name box: Enter or clicking away saves, Esc cancels.
function editProjectName(p) {
  const h = $('taskTitle');
  if (h.querySelector('input')) return;
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.className = 'pt-input';
  inp.value = p;
  inp.maxLength = 60;
  inp.setAttribute('aria-label', `New name for project ${p}`);
  let done = false;
  const finish = save => {
    if (done) return;
    done = true;
    const v = inp.value;
    h.textContent = '';   // drops the box so the title can draw again
    if (!(save && renameProject(p, v))) renderTaskTitle();
    if (!save) h.querySelector('.pt-name')?.focus();   // Esc: back on the name
  };
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  h.textContent = '';
  h.append(el('span', 'pt-hash', '#'), inp);
  inp.style.width = Math.max(4, p.length + 1) + 'ch';
  inp.addEventListener('input', () => { inp.style.width = Math.max(4, inp.value.length + 1) + 'ch'; });
  inp.focus();
  inp.select();
}

// One task row. Used on the Tasks tab and in the Calendar day panel.
function taskRow(t, opts = {}) {
  const today = todayKey();
  const row = el('div', 'task' + (t.done ? ' done' : '') + (t.id === currentTaskId ? ' linked' : ''));
  row.dataset.id = t.id;

  const check = el('button', 'check ' + (isHigh(t) ? 'hi' : 'lo'));
  check.type = 'button';
  check.innerHTML = CHECK_SVG;
  check.setAttribute('aria-label', t.done ? `Mark "${t.title}" not done` : `Complete "${t.title}"`);
  check.addEventListener('click', () => setTaskDone(t.id, !t.done));

  const body = el('div', 't-body');
  const title = el('button', 't-title', t.title);
  title.type = 'button';
  title.title = 'Open this task';
  title.addEventListener('click', () => openTaskSheet(t.id));   // mobile.js
  body.append(title);
  // "#ece150 · hard · Fri · Every week"
  const meta = el('div', 't-meta');
  if (t.project) meta.append(el('span', 'proj', '#' + t.project));
  const dName = DIFF_LABEL[t.difficulty] || 'Medium';
  const diff = el('span', 'diff', dName.toLowerCase());
  diff.title = `Difficulty: ${dName}`;
  meta.append(diff);
  if (t.due && !opts.hideDue) {
    const cls = !t.done && t.due < today ? ' overdue' : t.due === today ? ' today' : '';
    meta.append(el('span', 'due' + cls, fmtDue(t.due)));
  }
  if (t.repeat && REPEAT_LABEL[t.repeat] && !t.done) meta.append(el('span', 'repeat', REPEAT_LABEL[t.repeat]));
  if (t.focusSec >= 60) meta.append(el('span', null, fmtSecs(t.focusSec) + ' focused'));
  if (t.id === currentTaskId) meta.append(el('span', 'pflag', '● on the timer'));
  const subs = subsOf(t);
  if (subs.length) {
    const open = openSubs.has(t.id);
    const n = subs.filter(s => s.done).length;
    const tog = el('button', 'sub-toggle' + (open ? ' open' : '') + (n === subs.length ? ' all' : ''), `${n}/${subs.length}`);
    tog.type = 'button';
    tog.title = open ? 'Hide subtasks' : 'Show subtasks';
    tog.setAttribute('aria-expanded', String(open));
    tog.setAttribute('aria-label', `${n} of ${subs.length} subtasks done. ${open ? 'Hide' : 'Show'} subtasks`);
    tog.addEventListener('click', () => { if (open) openSubs.delete(t.id); else openSubs.add(t.id); refreshTaskViews(); });
    meta.prepend(tog);
  }
  body.append(meta);
  if (openSubs.has(t.id)) body.append(subtaskList(t));

  const actions = el('div', 't-actions');
  if (!t.done) {
    const focus = el('button', 't-focus', '▶ Focus');
    focus.type = 'button';
    focus.title = 'Work on this with the timer';
    focus.addEventListener('click', () => { setCurrentTask(t.id); showTab('timer'); });
    actions.append(focus);
  }
  if (!t.done) {
    const sub = el('button', 't-sub');
    sub.type = 'button';
    sub.append('＋', el('span', 't-edit-label', ' Subtask'));
    sub.title = 'Add a subtask';
    sub.setAttribute('aria-label', `Add a subtask to "${t.title}"`);
    sub.addEventListener('click', () => { openSubs.add(t.id); focusSub = t.id; refreshTaskViews(); });
    actions.append(sub);
  }
  const edit = el('button', 't-edit');
  edit.type = 'button';
  edit.append(el('span', 't-edit-label', 'Edit'));
  edit.setAttribute('aria-label', `Edit "${t.title}"`);
  edit.addEventListener('click', () => { editingId = t.id; if (opts.onEdit) opts.onEdit(); else renderTasks(); });
  actions.append(edit);

  row.append(check, body, actions);
  if (!t.done) row.append(el('span', 'pri-badge ' + (isHigh(t) ? 'hi' : 'lo'), priLabel(t.priority)));
  return row;
}

// Inline editor for a task
function taskEditor(t, onClose, focusTitle = true) {
  const close = () => { editingId = null; if (onClose) onClose(); else renderTasks(); };
  const box = el('form', 'task-edit');
  const title = el('input', 'te-title');
  title.value = t.title;
  title.setAttribute('aria-label', 'Task name');
  const opts = el('div', 'qa-opts');
  const due = el('input'); due.type = 'date'; due.value = t.due || '';
  const pri = el('select');
  [['1', 'High'], ['4', 'Low']].forEach(([v, l]) => pri.append(new Option(l, v)));
  pri.value = isHigh(t) ? '1' : '4';
  const proj = el('input'); proj.setAttribute('list', 'projList'); proj.value = t.project || ''; proj.size = 10; proj.placeholder = 'none';
  const rep = repeatSelect(t.repeat);
  let diffVal = t.difficulty;
  const diffPick = el('div', 'diff-pick');
  diffPick.setAttribute('role', 'radiogroup');
  diffPick.setAttribute('aria-label', 'Difficulty');
  buildDiffPicker(diffPick, () => diffVal, v => { diffVal = v; });

  const lab = (text, input) => { const l = el('label', null, text + ' '); l.append(input); return l; };
  const dwrap = el('div', 'diff-field'); dwrap.append(el('span', null, 'Difficulty'), diffPick);
  opts.append(lab('Due', due), lab('Repeat', rep), lab('Priority', pri), dwrap, lab('Project', proj));

  const buttons = el('div', 'te-buttons');
  const save = el('button', 'primary small', 'Save'); save.type = 'submit';
  const cancel = el('button', 'small', 'Cancel'); cancel.type = 'button';
  const del = el('button', 'small danger', 'Delete'); del.type = 'button';
  cancel.addEventListener('click', close);
  del.addEventListener('click', () => { editingId = null; deleteTask(t.id); if (onClose) onClose(); });
  buttons.append(save, cancel, el('span', 'spacer'), del);

  box.addEventListener('submit', e => {
    e.preventDefault();
    const name = title.value.trim();
    if (!name) { title.focus(); return; }
    t.title = name;
    t.due = due.value || null;
    if (isHigh(t) !== (pri.value === '1')) t.priority = Number(pri.value);   // leave old 2/3 values alone unless changed
    t.difficulty = diffVal;
    t.project = proj.value.trim().replace(/^#/, '');
    if (rep.value) { t.repeat = rep.value; if (!t.due) t.due = todayKey(); }
    else delete t.repeat;
    saveTasks();
    editingId = null;
    refreshTaskViews();
    if (onClose) onClose();
  });
  box.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  box.append(title, opts, buttons);
  if (focusTitle) setTimeout(() => title.focus(), 0);
  return box;
}

// "Doesn't repeat" + the repeat options
function repeatSelect(value) {
  const s = el('select');
  s.append(new Option("Doesn't repeat", ''));
  Object.entries(REPEAT_LABEL).forEach(([v, l]) => s.append(new Option(l, v)));
  s.value = value && REPEAT_LABEL[value] ? value : '';
  return s;
}

// Easy / Medium / Hard buttons
function buildDiffPicker(container, get, set) {
  container.textContent = '';
  const paint = () => {
    container.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(diffLevel(Number(b.dataset.v)) === diffLevel(get()))));
  };
  DIFF_VALUES.forEach(v => {
    const b = el('button', null, DIFF_LABEL[v]);
    b.type = 'button';
    b.dataset.v = v;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { set(v); paint(); });
    container.append(b);
  });
  paint();
  return paint;
}

// ---------------------------------------------------------------- quick add form
let qaParsed = {};
// The picker shows the difficulty that will be saved; clicking it removes a typed d1–d3 shortcut
const qaPaintDiff = buildDiffPicker($('qaDiff'), () => qaParsed.difficulty || qaState.difficulty, v => {
  qaState.difficulty = v;
  const inp = $('qaInput');
  inp.value = (' ' + inp.value + ' ').replace(/\s[dD][1-3](?=\s)/, ' ').replace(/\s+/g, ' ').trimStart();
});

function qaDefaults() {
  // on the Easy / Medium / Hard tab, new tasks start at that difficulty
  const lvl = VIEW_LEVEL[taskView];
  qaState = { due: '', priority: 4, difficulty: lvl ? DIFF_VALUES[lvl - 1] : 3, project: projFilter || '', repeat: '' };
  syncQaControls(qaState);
}
// The add form follows the project you're looking at (clicked in the sidebar or picked in the filter)
function qaFollowProject() {
  qaState.project = projFilter || '';
  renderQaPreview();
}
function syncQaControls(v) {
  $('qaDue').value = v.due || '';
  $('qaRep').value = v.repeat || '';
  $('qaPri').value = v.priority <= 2 ? '1' : '4';
  $('qaProj').value = v.project || '';
  qaPaintDiff();
}
function qaCombined() {
  const parsed = parseQuickAdd($('qaInput').value);
  qaParsed = parsed;
  return {
    title: parsed.title,
    due: parsed.due || qaState.due,
    priority: parsed.priority || qaState.priority,
    difficulty: parsed.difficulty || qaState.difficulty,
    project: parsed.project || qaState.project,
    repeat: parsed.repeat || qaState.repeat || '',
    parsed,
  };
}
function renderQaPreview() {
  const c = qaCombined();
  // controls always show what will be saved (typed shortcuts win over the controls)
  $('qaDue').value = c.due || '';
  $('qaRep').value = c.repeat;
  $('qaPri').value = c.priority <= 2 ? '1' : '4';
  $('addForm').classList.toggle('open', !!$('qaInput').value.trim());
  $('qaProj').value = c.project || '';
  qaPaintDiff();
  const prev = $('qaPreview');
  prev.textContent = '';
  if (!$('qaInput').value.trim()) return;
  prev.append(el('span', 'chip title', c.title ? `“${c.title}”` : 'Add a task name'));
  if (c.due || c.repeat) prev.append(el('span', 'chip', 'Due ' + fmtDue(c.due || todayKey())));
  if (c.repeat) prev.append(el('span', 'chip', REPEAT_LABEL[c.repeat]));
  prev.append(el('span', 'chip pri-chip ' + (c.priority <= 2 ? 'hi' : 'lo'), priLabel(c.priority)));
  const dc = el('span', 'chip'); dc.append(diffDots(c.difficulty), DIFF_LABEL[c.difficulty]); prev.append(dc);
  if (c.project) prev.append(el('span', 'chip', '# ' + c.project));
}

$('qaInput').addEventListener('input', renderQaPreview);
$('qaDue').addEventListener('change', () => { qaState.due = $('qaDue').value; renderQaPreview(); });
$('qaRep').addEventListener('change', () => { qaState.repeat = $('qaRep').value; renderQaPreview(); });
$('qaPri').addEventListener('change', () => { qaState.priority = Number($('qaPri').value); renderQaPreview(); });
$('qaProj').addEventListener('change', () => { qaState.project = $('qaProj').value.trim().replace(/^#/, ''); renderQaPreview(); });
$('qaDiff').addEventListener('click', renderQaPreview);

$('addForm').addEventListener('submit', e => {
  e.preventDefault();
  const c = qaCombined();
  if (!c.title) { $('qaInput').focus(); toast('Give the task a name'); return; }
  const t = addTask(c);
  $('qaInput').value = '';
  renderQaPreview();
  qaDefaults();
  $('qaInput').focus();
  const lvl = VIEW_LEVEL[taskView];
  if (lvl && diffLevel(t.difficulty) !== lvl) {
    const v = Object.keys(VIEW_LEVEL).find(k => VIEW_LEVEL[k] === diffLevel(t.difficulty));
    toast(`Added to ${VIEW_TITLE[v]}`, 'View', () => setTaskView(v));
  }
});
$('qaCancel').addEventListener('click', () => {
  $('qaInput').value = '';
  renderQaPreview();
  qaDefaults();
});

// ---------------------------------------------------------------- toolbar
function setTaskView(v) {
  taskView = v;
  editingId = null;
  document.querySelectorAll('[data-view]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === v)));
  if (!$('qaInput').value) qaDefaults();
  renderTasks();
}
document.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => setTaskView(b.dataset.view)));
$('projFilter').addEventListener('change', () => { projFilter = $('projFilter').value; qaFollowProject(); renderTasks(); });
$('projDelete').addEventListener('click', () => { if (projFilter) deleteProject(projFilter); });
$('taskSort').value = taskSort;
$('taskSort').addEventListener('change', () => {
  taskSort = TASK_SORTS.includes($('taskSort').value) ? $('taskSort').value : 'project';
  safeSetItem(TASK_SORT_KEY, taskSort);
  renderTasks();
});

function renderProjectLists() {
  const ps = projects();
  const dl = $('projList');
  dl.textContent = '';
  ps.forEach(p => dl.append(new Option(p)));
  const sel = $('projFilter');
  const cur = projFilter;
  sel.textContent = '';
  sel.append(new Option('All projects', ''));
  ps.forEach(p => sel.append(new Option('# ' + p, p)));
  sel.value = ps.includes(cur) ? cur : '';
  projFilter = sel.value;
  if (projFilter !== cur && qaState.project === cur) qaFollowProject();   // that project was deleted
  renderSideNav();
}

// ---------------------------------------------------------------- timer link
function setCurrentTask(id) {
  currentTaskId = id && taskById(id) && !taskById(id).done ? id : null;
  safeSetItem('pomodoro-current-task', currentTaskId || '');
  renderTimerTask();
  if (!$('tasksView').hidden) renderTasks();
}
try { currentTaskId = localStorage.getItem('pomodoro-current-task') || null; } catch (e) {}
if (currentTaskId && (!taskById(currentTaskId) || taskById(currentTaskId).done)) currentTaskId = null;

function renderTimerTask() {
  renderTimerSubs();
  const sel = $('taskSelect');
  if (!sel || document.activeElement === sel) return;   // don't rebuild while the user is choosing
  const today = todayKey();
  const open = sortTasks(tasks.items.filter(t => !t.done));
  sel.textContent = '';
  sel.append(new Option(open.length ? 'No task' : 'No task (add some in Tasks)', ''));
  const add = (label, list) => {
    if (!list.length) return;
    const g = document.createElement('optgroup');
    g.label = label;
    list.forEach(t => g.append(new Option(`${t.title} · ${DIFF_LABEL[t.difficulty]}`, t.id)));
    sel.append(g);
  };
  add('Today & overdue', open.filter(t => t.due && t.due <= today));
  add('Upcoming', open.filter(t => t.due && t.due > today));
  add('No date', open.filter(t => !t.due));
  sel.value = currentTaskId || '';
  $('taskDoneBtn').hidden = !currentTaskId;
}
$('taskSelect').addEventListener('change', () => { setCurrentTask($('taskSelect').value || null); $('taskSelect').blur(); });
$('taskDoneBtn').addEventListener('click', () => { if (currentTaskId) setTaskDone(currentTaskId, true); });
