// Pomegranate: today's tasks, habits, focus and sleep on the iPhone Home Screen.
// Runs in the free Scriptable app. Copy it from Pomegranate (Settings → Sync → iPhone widget),
// paste it into a new script, copy your widget link there too, then run this once to connect.
// The link is private and is kept only on this phone, inside Scriptable. Never write it in here.

const APP_URL = 'https://matthewtang29.github.io/pomodoro-timer/';
const LINK_RE = /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/[a-z0-9-]+\/databases\/\(default\)\/documents\/users\/[A-Za-z0-9]{1,128}\/widget\/[A-Za-z0-9]{40}$/;
const REFRESH_MIN = 15;   // the soonest iOS may refresh it; iOS picks the moment
const SLEEP_GOAL = 7 * 60;   // a full bar: the app's own line for a good night (sleep.js)

// ---------------------------------------------------------------- saved on this phone
// { link, webapp, last: { at, data } }. A file, not the Keychain, which can't be read while the phone is locked.
const fm = FileManager.local();
const savePath = fm.joinPath(fm.libraryDirectory(), 'pomegranate-widget.json');
function readSaved() {
  try { return JSON.parse(fm.readString(savePath)) || {}; } catch (e) { return {}; }
}
let saved = readSaved();
function save(change) {
  saved = { ...saved, ...change };
  fm.writeString(savePath, JSON.stringify(saved));
}

// ---------------------------------------------------------------- data
const pad2 = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// The summary as it stands on this phone's date: which tasks are due by now, and on a new day no
// focus, habits or sleep yet (the app saves a new summary as soon as there are any).
// A copy saved before the large widget existed has no sleep or habit list: those stay undefined.
function forToday(s) {
  const today = dayKey(new Date()), newDay = s.day < today;
  const list = s.tasks.filter(t => t.due <= today).map(t => ({ title: t.title, overdue: t.due < today }));
  const names = Array.isArray(s.habits.list) ? s.habits.list.map(h => ({ name: String(h.name), done: !newDay && !!h.done })) : undefined;
  return {
    tasks: { open: list.length, overdue: list.filter(t => t.overdue).length, list },
    next: s.tasks.filter(t => t.due > today).map(t => ({ title: t.title, due: t.due })),
    habits: { done: newDay ? 0 : s.habits.done, total: s.habits.total, list: names },
    sleep: s.sleep === undefined ? undefined : newDay ? null : s.sleep,   // minutes, null = not logged
    focus: { min: newDay ? 0 : s.focus, goal: s.goal },
  };
}

// → { data, at, old } (old: couldn't refresh, so this is the last copy) or { problem }
async function load() {
  if (!saved.link) return { problem: 'Open Scriptable and run this script to connect.' };
  let status = 0;
  try {
    const req = new Request(saved.link);
    req.timeoutInterval = 15;
    const text = await req.loadString();
    status = req.response.statusCode;
    if (status === 200) {
      const data = JSON.parse(JSON.parse(text).fields.json.stringValue);   // see phonewidget.js summary()
      if (data.v !== 1) throw new Error('unknown version');
      save({ last: { at: Date.now(), data } });
      return { data: forToday(data), at: Date.now(), old: false };
    }
  } catch (e) { console.log(String(e)); }
  if (status === 404 || status === 403) return { problem: 'This link was reset or turned off. Copy the new one from Pomegranate and run this script.' };
  if (saved.last) return { data: forToday(saved.last.data), at: saved.last.at, old: true };
  return { problem: 'Can\'t reach Pomegranate. It will try again by itself.' };
}

// ---------------------------------------------------------------- look (the app's colors, style.css)
const pair = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const C = {
  bg: pair('#ffffff', '#1e211f'), text: pair('#1b1b19', '#e8e6e1'), muted: pair('#67655f', '#a19e98'),
  track: pair('#ecebe6', '#333734'), accent: pair('#8fb996', '#9cc7a3'), green: pair('#4f7a58', '#9cc7a3'),
  late: pair('#b04646', '#e08585'),
};
const mins = m => (m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60}h`);

function text(box, s, size, color, weight) {
  const t = box.addText(s);
  t.font = weight === 'bold' ? Font.boldSystemFont(size) : weight === 'medium' ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}
function row(box) { const r = box.addStack(); r.layoutHorizontally(); r.centerAlignContent(); return r; }
function bar(box, width, part) {
  const track = box.addStack();
  track.layoutHorizontally();
  track.size = new Size(width, 5);
  track.cornerRadius = 2.5;
  track.backgroundColor = C.track;
  const w = Math.round(width * Math.max(0, Math.min(1, part)));
  if (w > 0) {
    const fill = track.addStack();
    fill.size = new Size(Math.max(5, w), 5);
    fill.cornerRadius = 2.5;
    fill.backgroundColor = C.accent;
  }
  track.addSpacer();
}
function taskRow(box, t, size) {
  const r = row(box);
  const icon = r.addImage(SFSymbol.named(t.overdue ? 'exclamationmark.circle.fill' : 'circle').image);
  icon.imageSize = new Size(size, size);
  icon.tintColor = t.overdue ? C.late : C.muted;
  r.addSpacer(6);
  text(r, t.title, size, C.text);
  r.addSpacer();
  if (t.when) whenLabel(r, t.when, 11, new Size(26, 16));
}
function whenLabel(r, s, size, room) {   // its own width, so a long title can't squeeze it
  r.addSpacer(6);
  const box = row(r);
  box.size = room;
  box.addSpacer();
  text(box, s, size, C.muted);
}
// Overdue, then today, then the week ahead with its weekday
function upcoming(d) {
  const day = new DateFormatter();
  day.dateFormat = 'EEE';
  return [...d.tasks.list, ...d.next.map(t => ({ title: t.title, when: day.string(new Date(`${t.due}T12:00:00`)) }))];
}
function taskList(box, tasks, size, gap) {
  if (!tasks.length) text(box, 'Nothing due this week', size, C.green).minimumScaleFactor = 0.8;
  tasks.forEach((t, i) => { if (i) box.addSpacer(gap); taskRow(box, t, size); });
}
const oldNote = r => {   // when the copy shown is from
  const at = new Date(r.at), f = new DateFormatter();
  f.dateFormat = dayKey(at) === dayKey(new Date()) ? 'h:mm a' : 'EEE h:mm a';
  return `As of ${f.string(at)}`;
};
const taskCount = d => {
  const { open, overdue } = d.tasks;
  if (!open) return '';
  return overdue ? `${overdue} overdue` : `${open} due today`;
};
const countColor = d => (d.tasks.overdue ? C.late : C.muted);

// Widget widths differ by iPhone; the bars need theirs in points
function smallWidth() {
  const s = Device.screenSize(), w = Math.min(s.width, s.height);
  return w >= 414 ? 169 : w >= 390 ? 158 : 148;
}

function drawSmall(w, r) {
  const d = r.data, inner = smallWidth() - 28;
  w.setPadding(14, 14, 14, 14);
  const top = row(w);
  text(top, mins(d.focus.min), 17, C.text, 'bold');
  text(top, ` / ${mins(d.focus.goal)}`, 12, C.muted);
  top.addSpacer();
  w.addSpacer(5);
  bar(w, inner, d.focus.min / d.focus.goal);
  w.addSpacer();
  const tasks = upcoming(d);
  taskList(w, tasks.slice(0, 3), 13, 5);
  w.addSpacer();
  const foot = row(w);
  if (r.old) { text(foot, oldNote(r), 11, C.muted); return; }
  text(foot, `Habits ${d.habits.done}/${d.habits.total}`, 11, C.muted, 'medium');
  foot.addSpacer();
  text(foot, tasks.length > 3 ? `+${tasks.length - 3} more` : taskCount(d), 11, countColor(d), 'medium');
}

function drawMedium(w, r) {
  const d = r.data;
  w.setPadding(16, 16, 16, 16);
  const cols = w.addStack();
  cols.layoutHorizontally();
  const left = cols.addStack();
  left.layoutVertically();
  const tall = smallWidth() - 32;   // a medium widget is as tall as a small one
  left.size = new Size(96, tall);
  const stat = (label, value, of, part) => {
    const top = row(left);
    text(top, label, 11, C.muted, 'medium');
    top.addSpacer();
    text(top, `of ${of}`, 11, C.muted);
    left.addSpacer(2);
    const v = row(left);
    text(v, value, 22, C.text, 'bold');
    v.addSpacer();
    left.addSpacer(5);
    bar(left, 96, part);
  };
  stat('Focus', mins(d.focus.min), mins(d.focus.goal), d.focus.min / d.focus.goal);
  left.addSpacer();
  stat('Habits', String(d.habits.done), String(d.habits.total), d.habits.done / d.habits.total);
  cols.addSpacer(20);
  const right = cols.addStack();
  right.layoutVertically();
  right.size = new Size(0, tall);
  const head = row(right);
  text(head, 'Upcoming', 15, C.text, 'bold');
  head.addSpacer();
  text(head, r.old ? oldNote(r) : taskCount(d), 11, r.old ? C.muted : countColor(d), 'medium');
  right.addSpacer(8);
  const tasks = upcoming(d), max = tasks.length > 5 ? 4 : 5;   // the last line says how many more
  taskList(right, tasks.slice(0, max), 13, 5);
  if (tasks.length > max) { right.addSpacer(5); text(right, `+${tasks.length - max} more`, 11, C.muted); }
  right.addSpacer();
}

// Large, top to bottom: last night's sleep, today's focus, tasks (due now, then the week ahead), habits by name
function largeSize() {   // where a size isn't known, the next one down: too small only leaves a margin
  const s = Device.screenSize(), w = Math.min(s.width, s.height), h = Math.max(s.width, s.height);
  return w >= 428 ? [364, 382] : w >= 414 ? (h > 800 ? [360, 379] : [348, 357]) : w >= 390 ? [338, 354]
    : w >= 375 ? (h > 700 ? [329, 345] : [321, 324]) : [292, 311];
}
function drawLarge(w, r) {
  const d = r.data, [width, height] = largeSize(), pad = 18, inner = width - 2 * pad, gap = 7;
  w.setPadding(pad, pad, pad, pad);
  const heading = (label, right, color) => {
    const h = row(w);
    text(h, label, 12, C.text, 'medium');
    h.addSpacer();
    if (right) text(h, right, 12, color || C.muted, 'medium');
  };
  const meter = (label, value, of, part) => {
    const h = row(w);
    text(h, label, 12, C.text, 'medium');
    h.addSpacer();
    text(h, value, 14, value === 'Not logged' ? C.muted : C.text, value === 'Not logged' ? '' : 'bold');
    if (of) text(h, of, 12, C.muted);
    w.addSpacer(5);
    bar(w, inner, part);
  };
  const line = (box, icon, tint, s, color) => {
    const i = box.addImage(SFSymbol.named(icon).image);
    i.imageSize = new Size(15, 15);
    i.tintColor = tint;
    box.addSpacer(8);
    text(box, s, 14, color);
  };

  if (d.sleep !== undefined) {
    if (d.sleep === null) meter('Sleep', 'Not logged', '', 0);
    else meter('Sleep', mins(d.sleep), ` / ${mins(SLEEP_GOAL)}`, d.sleep / SLEEP_GOAL);
    w.addSpacer(11);
  }
  meter('Focus today', mins(d.focus.min), ` / ${mins(d.focus.goal)}`, d.focus.min / d.focus.goal);
  w.addSpacer(15);

  // the lines that fit under the two headings; habits take at most half, two to a line
  const lines = Math.floor((height - 2 * pad - 122) / (17 + gap));
  const habits = d.habits.list || [], maxHabits = 2 * Math.floor(lines / 2);
  let shown = habits;
  if (habits.length > maxHabits) {   // too many: the ones still to do come first, and the last place says how many are left out
    const keep = new Set([...habits.filter(h => !h.done), ...habits.filter(h => h.done)].slice(0, maxHabits - 1));
    shown = habits.filter(h => keep.has(h));
  }
  const extra = d.habits.list ? Math.max(habits.length, d.habits.total) - shown.length : 0;
  const habitLines = Math.max(1, Math.ceil((shown.length + (extra > 0 ? 1 : 0)) / 2));

  heading('Tasks', r.old ? oldNote(r) : taskCount(d), r.old ? C.muted : countColor(d));
  const tasks = upcoming(d);
  const room = lines - habitLines, max = tasks.length > room ? room - 1 : room;
  if (!tasks.length) { w.addSpacer(gap); text(w, 'Nothing due this week', 14, C.green); }
  tasks.slice(0, max).forEach(t => {
    w.addSpacer(gap);
    const h = row(w);
    line(h, t.overdue ? 'exclamationmark.circle.fill' : 'circle', t.overdue ? C.late : C.muted, t.title, C.text);
    h.addSpacer();
    if (t.when) whenLabel(h, t.when, 12, new Size(30, 17));
  });
  if (tasks.length > max) { w.addSpacer(gap); text(w, `+${tasks.length - max} more`, 12, C.muted); }
  w.addSpacer();

  heading('Habits', `${d.habits.done} of ${d.habits.total}`);
  if (!d.habits.list) { w.addSpacer(gap); bar(w, inner, d.habits.done / d.habits.total); return; }
  const cells = extra > 0 ? [...shown, { more: extra }] : shown;
  for (let i = 0; i < cells.length; i += 2) {
    w.addSpacer(gap);
    const h = row(w);
    [cells[i], cells[i + 1]].forEach((c, k) => {
      if (k) h.addSpacer(12);
      const cell = row(h);
      cell.size = new Size((inner - 12) / 2, 17);
      if (c && c.more) text(cell, `+${c.more} more`, 12, C.muted);
      else if (c) line(cell, c.done ? 'checkmark.circle.fill' : 'circle', c.done ? C.accent : C.muted, c.name, c.done ? C.muted : C.text);
      cell.addSpacer();
    });
  }
}

function build(r, family) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  // webapp:// opens the installed Home Screen app on newer iOS versions; https opens Safari
  w.url = saved.webapp ? APP_URL.replace(/^https:/, 'webapp:') : APP_URL;
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MIN * 60000);
  if (r.problem) {
    w.setPadding(14, 14, 14, 14);
    text(w, 'Pomegranate', 13, C.green, 'bold');
    w.addSpacer(6);
    const t = text(w, r.problem, 12, C.muted);
    t.lineLimit = 6;
    t.minimumScaleFactor = 0.8;
    w.addSpacer();
    if (!saved.link) w.url = URLScheme.forRunningScript();
  } else if (family === 'small') drawSmall(w, r);
  else if (family === 'large') drawLarge(w, r);
  else drawMedium(w, r);
  return w;
}

// ---------------------------------------------------------------- run inside Scriptable
async function say(title, message) {
  const a = new Alert();
  a.title = title; a.message = message;
  a.addAction('OK');
  await a.presentAlert();
}
async function connect() {
  const link = String(Pasteboard.paste() || '').trim();
  if (!LINK_RE.test(link)) {
    await say('Copy your widget link first', 'In Pomegranate open Settings → Sync → iPhone widget, tap Copy next to Link, then run this script again.');
    return false;
  }
  save({ link, last: null });
  return true;
}
async function menu() {
  if (!saved.link && !await connect()) return;
  const r = await load();
  const a = new Alert();
  a.title = 'Pomegranate widget';
  a.message = r.problem || (r.old ? 'Connected, but it could not refresh just now.' : 'Connected. Add a Scriptable widget to your Home Screen, then hold it, tap Edit Widget and choose this script.');
  a.addAction('Preview small');
  a.addAction('Preview medium');
  a.addAction('Preview large');
  a.addAction('Use the link I just copied');
  a.addAction(saved.webapp ? 'Tap opens: Home Screen app (change)' : 'Tap opens: Safari (change)');
  a.addDestructiveAction('Disconnect');
  a.addCancelAction('Close');
  const pick = await a.presentSheet();
  if (pick === 0) await build(r, 'small').presentSmall();
  if (pick === 1) await build(r, 'medium').presentMedium();
  if (pick === 2) await build(r, 'large').presentLarge();
  if (pick === 3 && await connect()) await menu();
  if (pick === 4) {
    save({ webapp: !saved.webapp });
    await say(saved.webapp ? 'Taps open the Home Screen app' : 'Taps open Safari',
      saved.webapp ? 'This needs a newer iOS version. If tapping the widget does nothing, change it back here.' : 'You may need to sign in to Pomegranate once in Safari.');
  }
  if (pick === 5) { saved = {}; save({}); }
}

if (config.runsInWidget) Script.setWidget(build(await load(), config.widgetFamily));
else await menu();
Script.complete();
