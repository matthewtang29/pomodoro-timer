// Pomegranate: upcoming tasks, habits, focus and sleep on the iPhone Home Screen.
// Tap a circle to tick a task or habit without opening anything (needs Scriptable 1.8 or later);
// tap anywhere else to open Pomegranate.
// Runs in the free Scriptable app. Copy it from Pomegranate (Settings → Sync → iPhone widget),
// paste it into a new script, copy your widget link there too, then run this once to connect.
// After that it keeps itself up to date from the app's own site.
// The link is private and is kept only on this phone, inside Scriptable. Never write it in here.

const VERSION = 'Dec 24';   // change it with every change here: the app and this script's menu both show it
const APP_URL = 'https://matthewtang29.github.io/pomodoro-timer/';
const LINK_RE = /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/[a-z0-9-]+\/databases\/\(default\)\/documents\/users\/[A-Za-z0-9]{1,128}\/widget\/[A-Za-z0-9]{40}$/;
const REFRESH_MIN = 15;   // the soonest iOS may refresh it; iOS picks the moment
const UNDO_MIN = 2;       // how long a task you ticked stays listed, so a slip can be tapped again
const SLEEP_GOAL = 7 * 60;   // a full bar: the app's own line for a good night (sleep.js)

// ---------------------------------------------------------------- saved on this phone
// { link, webapp, last: { at, data }, taps: [...] }. A file, not the Keychain, which can't be read while the phone is locked.
const fm = FileManager.local();
const savePath = fm.joinPath(fm.libraryDirectory(), 'pomegranate-widget.json');
function readSaved() {
  try { return JSON.parse(fm.readString(savePath)) || {}; } catch (e) { return {}; }
}
let saved = readSaved();
// change: an object, or a function of what is saved now. Read again first: iOS can run this script
// twice at once (a tap during a refresh), and the slower run must not undo the other one's ticks.
function save(change) {
  saved = readSaved();
  saved = { ...saved, ...(typeof change === 'function' ? change(saved) : change) };
  fm.writeString(savePath, JSON.stringify(saved));
}

// ---------------------------------------------------------------- data
const pad2 = n => String(n).padStart(2, '0');
const dayKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// ---------------------------------------------------------------- ticks made here
// { n, k: 't' task | 'h' habit, id, on, day, at, sent }. The widget can't sign in, so it leaves its
// ticks in one doc beside the summary (the link + "-taps": this link can write it, not read it).
// The app applies each one once, the next time it's open, and lists its n in the summary's `seen`.
// Until then they're kept here and drawn over the summary.
const taps = () => saved.taps || [];
function addTap(action) {   // 't:<id>:1', 'h:<id>:0'
  const [k, id, on] = String(action).split(':'), day = dayKey(new Date());
  if (!/^[th]$/.test(k) || !id) return;
  const n = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const same = t => t.k === k && t.id === id && (k === 't' || t.day === day);
  save(now => ({ taps: [...(now.taps || []).filter(t => !same(t)), { n, k, id, on: on === '1', day, at: Date.now() }].slice(-60) }));
}
// all of them each time (another phone may have replaced the doc), but not on every refresh
async function sendTaps(tries = 3) {
  saved = readSaved();
  const waiting = taps().filter(t => !t.seen);
  if (!tries || !waiting.some(t => !t.sent || Date.now() - t.sent > 10 * 60000)) return;
  try {
    const req = new Request(saved.link + '-taps'), sending = waiting.map(t => t.n);
    req.method = 'PATCH';
    req.timeoutInterval = 10;
    req.headers = { 'Content-Type': 'application/json' };
    req.body = JSON.stringify({ fields: {
      json: { stringValue: JSON.stringify(waiting.map(({ sent, ...t }) => t)) }, u: { integerValue: String(Date.now()) },
    } });
    await req.loadString();
    if (req.response.statusCode !== 200) throw new Error('ticks not sent: ' + req.response.statusCode);
    save(now => ({ taps: (now.taps || []).map(t => (sending.includes(t.n) ? { ...t, sent: Date.now() } : t)) }));
    await sendTaps(tries - 1);   // one more was ticked meanwhile: this send replaced the doc, so send them all
  } catch (e) { console.log(String(e)); }   // kept, and tried again at the next refresh
}

// The summary as it stands on this phone's date, with the ticks made here: which tasks are due by
// now, and on a new day no focus, habits or sleep yet (the app saves a new summary as soon as there
// are any). A copy saved by an older version has no sleep, habit list or ids: those stay undefined.
function forToday(s) {
  const today = dayKey(new Date()), newDay = s.day < today;
  const tapOf = (k, id) => (id ? taps().find(t => t.k === k && t.id === id && (k === 't' || t.day === today)) : undefined);
  const fresh = t => !!t && Date.now() - t.at < UNDO_MIN * 60000;
  const tasks = [...s.tasks, ...(s.undated || [])].map(t => {
    const tap = tapOf('t', t.id), done = !!tap && tap.on;
    return { id: t.id, title: t.title, due: t.due || '', done, overdue: !done && !!t.due && t.due < today, gone: done && !fresh(tap) };
  }).filter(t => !t.gone);
  let { done, total } = s.habits;
  if (newDay) done = 0;
  const names = Array.isArray(s.habits.list) ? s.habits.list.map(h => {
    const was = !newDay && !!h.done, tap = tapOf('h', h.id), is = tap ? tap.on : was;
    done += is - was;
    return { id: h.id, name: String(h.name), done: is, fresh: fresh(tap) };
  }) : undefined;
  return {
    tasks, open: tasks.filter(t => !t.done && t.due && t.due <= today).length, overdue: tasks.filter(t => t.overdue).length,
    habits: { done, total, list: names },
    sleep: s.sleep === undefined ? undefined : newDay ? null : s.sleep,   // minutes, null = not logged
    focus: { min: newDay ? 0 : s.focus, goal: s.goal },
  };
}

// The app has this tick: keep drawing it until the summary shows it too, for 10 minutes at most
function holds(t, s) {
  if (Date.now() - t.seen > 10 * 60000) return false;
  if (t.k === 't') return t.on === [...s.tasks, ...(s.undated || [])].some(x => x.id === t.id);
  const h = s.day === t.day && Array.isArray(s.habits.list) && s.habits.list.find(x => x.id === t.id);
  return !!h && h.done !== t.on;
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
      const { fields } = JSON.parse(text), data = JSON.parse(fields.json.stringValue);   // see phonewidget.js summary()
      if (data.v !== 1) throw new Error('unknown version');
      const seen = fields.seen ? JSON.parse(fields.seen.stringValue) : [];
      // saved by an old copy of the app (a tab left open somewhere): shorter, and nothing to tick
      if (!data.undated && saved.last && saved.last.data.undated) return { data: forToday(saved.last.data), at: saved.last.at, old: true };
      save(now => ({
        last: { at: Date.now(), data },
        taps: (now.taps || []).map(t => (seen.includes(t.n) && !t.seen ? { ...t, seen: Date.now() } : t)).filter(t => !t.seen || holds(t, data)),
      }));
      await sendTaps();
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
const ICON = { late: 'exclamationmark.circle.fill', done: 'checkmark.circle.fill', open: 'circle' };
// The circle, in a box big enough to tap. iOS only takes the tap on a box with a size and a background.
const EDGE = 8;   // how far the box reaches left of the circle: lists start this much further left
function circle(box, state, size, height, action, label) {
  const b = row(box);
  b.size = new Size(EDGE + size + 6, height);
  b.addSpacer(EDGE);
  const icon = b.addImage(SFSymbol.named(ICON[state]).image);
  icon.imageSize = new Size(size, size);
  icon.tintColor = state === 'late' ? C.late : state === 'done' ? C.accent : C.muted;
  b.addSpacer();
  if (action) tappable(b, action, label);
}
function tappable(b, action, label) {
  if (typeof b.setAction !== 'function') return;   // Scriptable before 1.8: the tap opens the app
  b.backgroundColor = C.bg;
  b.setAction(label, { id: action });
}
function taskRow(box, t, size, height) {
  const r = row(box);
  r.size = new Size(0, height);
  circle(r, t.done ? 'done' : t.overdue ? 'late' : 'open', size + 3, height, t.id && `t:${t.id}:${t.done ? 0 : 1}`, `${t.done ? 'Not done' : 'Done'}: ${t.title}`);
  text(r, t.title, size, t.done ? C.muted : C.text);
  r.addSpacer();
  const when = whenOf(t.due);
  if (!when) return;
  r.addSpacer(6);   // its own width, so a long title can't squeeze it
  const w = row(r);
  w.size = new Size(when.length > 3 ? 40 : 28, height);
  w.addSpacer();
  text(w, when, 11, C.muted);
}
// '' by today or with no date, the weekday within a week, then the date
function whenOf(due) {
  const now = new Date(), d = new Date(`${due}T12:00:00`), f = new DateFormatter();
  if (due <= dayKey(now)) return '';
  f.dateFormat = due <= dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 6)) ? 'EEE' : 'MMM d';
  return f.string(d);
}
// The whole of it is the button. Journal has no id: it's ticked by writing, so a tap opens the app.
function habitCell(box, h, size, width, height) {
  const c = row(box);
  c.size = new Size(width, height);
  circle(c, h.done ? 'done' : 'open', size + 3, height);
  text(c, h.name, size, h.done ? C.muted : C.text);
  c.addSpacer();
  if (h.id) tappable(c, `h:${h.id}:${h.done ? 0 : 1}`, `${h.done ? 'Not done' : 'Done'}: ${h.name}`);
}
// Too many habits: the ones still to do come first (and one just ticked stays put)
function pickHabits(habits, max) {
  if (habits.length <= max) return habits;
  const first = h => !h.done || h.fresh;
  const keep = new Set([...habits.filter(first), ...habits.filter(h => !first(h))].slice(0, max));
  return habits.filter(h => keep.has(h));
}
const oldNote = r => {   // when the copy shown is from
  const at = new Date(r.at), f = new DateFormatter();
  f.dateFormat = dayKey(at) === dayKey(new Date()) ? 'h:mm a' : 'EEE h:mm a';
  return `As of ${f.string(at)}`;
};
const taskCount = d => {
  const { open, overdue } = d;
  if (!open) return '';
  return overdue ? `${overdue} overdue` : `${open} due today`;
};
// beside the tasks' heading: how old the copy is, or how many didn't fit, or the count
const tasksNote = (r, max) => (r.old ? oldNote(r) : r.data.tasks.length > max ? `+${r.data.tasks.length - max} more` : taskCount(r.data));
const countColor = d => (d.overdue ? C.late : C.muted);

// Widget widths differ by iPhone; the bars need theirs in points
function smallWidth() {
  const s = Device.screenSize(), w = Math.min(s.width, s.height);
  return w >= 414 ? 169 : w >= 390 ? 158 : 148;
}

// Small and medium: a heading, then as many lines as fit
const PAD = 12, LINE = 22, HEAD = 20;
const lineCount = () => Math.floor((smallWidth() - 2 * PAD - HEAD) / LINE);   // a medium widget is as tall as a small one
function heading(box, label, right, color) {
  const h = row(box);
  h.size = new Size(0, HEAD);
  h.addSpacer(EDGE);
  text(h, label, 13, C.text, 'bold');
  h.addSpacer();
  if (right) text(h, right, 11, color || C.muted, 'medium');
}
function taskColumn(box, r) {
  const d = r.data, max = lineCount();
  heading(box, 'Upcoming', tasksNote(r, max), r.old ? C.muted : countColor(d));
  d.tasks.slice(0, max).forEach(t => taskRow(box, t, 13, LINE));
  if (!d.tasks.length) { const e = row(box); e.addSpacer(EDGE); text(e, 'Nothing coming up', 13, C.green); }
  box.addSpacer();
}
function drawSmall(w, r) {
  w.setPadding(PAD, PAD - EDGE, PAD, PAD);
  taskColumn(w, r);
}
function drawMedium(w, r) {
  const { habits } = r.data, side = 118, tall = smallWidth() - 2 * PAD;
  w.setPadding(PAD, PAD - EDGE, PAD, PAD);
  const cols = w.addStack();
  cols.layoutHorizontally();
  const column = width => { const c = cols.addStack(); c.layoutVertically(); c.size = new Size(width, tall); return c; };
  taskColumn(column(largeSize()[0] - 2 * PAD + EDGE - side - 4), r);
  cols.addSpacer(4);
  const right = column(side);
  heading(right, 'Habits', `${habits.done}/${habits.total}`);
  pickHabits(habits.list || [], lineCount()).forEach(h => habitCell(right, h, 13, side, LINE));
  right.addSpacer();
}

// Large, top to bottom: last night's sleep, today's focus, tasks (due now, then the week ahead), habits by name
function largeSize() {   // where a size isn't known, the next one down: too small only leaves a margin
  const s = Device.screenSize(), w = Math.min(s.width, s.height), h = Math.max(s.width, s.height);
  return w >= 428 ? [364, 382] : w >= 414 ? (h > 800 ? [360, 379] : [348, 357]) : w >= 390 ? [338, 354]
    : w >= 375 ? (h > 700 ? [329, 345] : [321, 324]) : [292, 311];
}
function drawLarge(w, r) {
  const d = r.data, [width, height] = largeSize(), pad = 18, inner = width - 2 * pad, LINE = 24;
  w.setPadding(pad, pad - EDGE, pad, pad);
  const line = () => { const h = row(w); h.addSpacer(EDGE); return h; };
  const heading = (label, right, color) => {
    const h = line();
    text(h, label, 12, C.text, 'medium');
    h.addSpacer();
    if (right) text(h, right, 12, color || C.muted, 'medium');
  };
  const meter = (label, value, of, part) => {
    const h = line();
    text(h, label, 12, C.text, 'medium');
    h.addSpacer();
    text(h, value, 14, value === 'Not logged' ? C.muted : C.text, value === 'Not logged' ? '' : 'bold');
    if (of) text(h, of, 12, C.muted);
    w.addSpacer(5);
    bar(line(), inner, part);
  };
  if (d.sleep !== undefined) {
    if (d.sleep === null) meter('Sleep', 'Not logged', '', 0);
    else meter('Sleep', mins(d.sleep), ` / ${mins(SLEEP_GOAL)}`, d.sleep / SLEEP_GOAL);
    w.addSpacer(11);
  }
  meter('Focus today', mins(d.focus.min), ` / ${mins(d.focus.goal)}`, d.focus.min / d.focus.goal);
  w.addSpacer(15);

  // the lines that fit under the two headings; habits take at most half, two to a line
  const lines = Math.floor((height - 2 * pad - 122) / LINE);
  const habits = d.habits.list || [], maxHabits = 2 * Math.floor(lines / 2);
  const shown = pickHabits(habits, habits.length > maxHabits ? maxHabits - 1 : maxHabits);   // the last place says how many are left out
  const extra = d.habits.list ? Math.max(habits.length, d.habits.total) - shown.length : 0;
  const habitLines = Math.max(1, Math.ceil((shown.length + (extra > 0 ? 1 : 0)) / 2));

  const { tasks } = d, max = lines - habitLines;
  heading('Upcoming', tasksNote(r, max), r.old ? C.muted : countColor(d));
  w.addSpacer(3);
  if (!tasks.length) text(line(), 'Nothing coming up', 14, C.green);
  tasks.slice(0, max).forEach(t => taskRow(w, t, 14, LINE));
  w.addSpacer();

  heading('Habits', `${d.habits.done} of ${d.habits.total}`);
  w.addSpacer(3);
  if (!d.habits.list) { bar(line(), inner, d.habits.done / d.habits.total); return; }
  const cells = extra > 0 ? [...shown, { more: extra }] : shown, half = (inner + EDGE - 4) / 2;
  for (let i = 0; i < cells.length; i += 2) {
    const h = row(w);
    [cells[i], cells[i + 1]].forEach((c, k) => {
      if (k) h.addSpacer(4);
      if (c && !c.more) { habitCell(h, c, 14, half, LINE); return; }
      const cell = row(h);
      cell.size = new Size(half, LINE);
      cell.addSpacer(EDGE);
      if (c) text(cell, `+${c.more} more`, 12, C.muted);
      cell.addSpacer();
    });
  }
}

const opensApp = () => saved.webapp !== false;
function build(r, family) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  // webapp:// opens the installed Home Screen app on newer iOS versions; https opens Safari
  w.url = opensApp() ? APP_URL.replace(/^https:/, 'webapp:') : APP_URL;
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

// ---------------------------------------------------------------- keeping itself up to date
// Replaces this script's own text with the app's newest one, so it only has to be pasted once.
// Only from the app's site, only if it's whole and reads as JavaScript. → true if it changed
async function update(everyMin) {
  if (saved.checked && Date.now() - saved.checked < everyMin * 60000) return false;
  try {
    const req = new Request(`${APP_URL}widget/pomegranate-widget.js?now=${Date.now()}`);
    req.timeoutInterval = 10;
    const next = (await req.loadString()).replace(/\r\n/g, '\n').trim();
    if (req.response.statusCode !== 200 || !next.startsWith('// Pomegranate:') || !next.endsWith('Script.complete();')) return false;
    new (Object.getPrototypeOf(async function () {}).constructor)(next);   // throws if it isn't valid
    const path = module.filename, files = /Mobile Documents|iCloud/.test(path) ? FileManager.iCloud() : fm;
    const now = files.readString(path), start = now.indexOf('// Pomegranate:');
    save({ checked: Date.now() });
    if (start < 0 || now.replace(/\r\n/g, '\n').slice(start).trim() === next) return false;
    files.writeString(path, now.slice(0, start) + next + '\n');   // what Scriptable keeps above it (icon, color) stays
    return true;
  } catch (e) { console.log(String(e)); return false; }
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
  if (await update(0)) return say('Updated to the newest version', 'Run this script once more. Your link is still saved.');
  if (!saved.link && !await connect()) return;
  const r = await load();
  const a = new Alert();
  a.title = `Pomegranate widget (${VERSION})`;
  a.message = r.problem || (r.old ? 'Connected, but it could not refresh just now.' : 'Connected. Add a Scriptable widget to your Home Screen, then hold it, tap Edit Widget, choose this script and set When Interacting to Run Script.' +
    (typeof new ListWidget().addButton === 'function' ? '' : ' To tick things on the widget, update Scriptable to 1.8 or later.'));
  a.addAction('Preview small');
  a.addAction('Preview medium');
  a.addAction('Preview large');
  a.addAction('Use the link I just copied');
  a.addAction(opensApp() ? 'Tap opens: Home Screen app (change)' : 'Tap opens: Safari (change)');
  a.addDestructiveAction('Disconnect');
  a.addCancelAction('Close');
  const pick = await a.presentSheet();
  if (pick === 0) await build(r, 'small').presentSmall();
  if (pick === 1) await build(r, 'medium').presentMedium();
  if (pick === 2) await build(r, 'large').presentLarge();
  if (pick === 3 && await connect()) await menu();
  if (pick === 4) {
    save({ webapp: !opensApp() });
    await say(opensApp() ? 'Taps open the Home Screen app' : 'Taps open Safari',
      opensApp() ? 'This needs a newer iOS version. If tapping the widget does nothing, change it back here.' : 'You may need to sign in to Pomegranate once in Safari.');
  }
  if (pick === 5) { fm.writeString(savePath, '{}'); saved = {}; }
}

// A tapped circle runs this once with the action, then iOS runs it again to redraw
const action = args.widgetAction && args.widgetAction.id;
if (action && saved.last) {
  addTap(action);
  Script.setWidget(build({ data: forToday(saved.last.data), at: saved.last.at, old: false }, config.widgetFamily));
  await sendTaps();
} else if (config.runsInWidget) {
  Script.setWidget(build(await load(), config.widgetFamily));
  await update(60);   // shows from the next refresh
} else await menu();
Script.complete();
