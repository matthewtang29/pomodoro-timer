// ================================================================= PHONE WIDGET
// The numbers for the iPhone Home Screen widget (widget/pomegranate-widget.js, run by the free
// Scriptable app). iOS doesn't let web apps have widgets, and Scriptable can't sign in here, so
// while the widget is on, each sync also saves a small summary to users/{uid}/widget/{key}.
// That one doc can be read without signing in by whoever knows its address, which ends in the
// key: 40 random characters. The key is in users/{uid}/widget/link, which only the owner can read.
// The summary holds today's focus and goal, how long last night's sleep was, each habit's name and
// whether it's done today, and the titles and dates of open tasks: the dated ones first, then the rest.
// Never journal text, day ratings, bed or wake times, notes or budget.
//
// The device that made a change publishes it (sync.js calls publish() when it sends changes), and
// so does any open device that receives one: a device that was behind may have saved an older list.
// Dates are kept rather than "overdue", so the widget is still right after midnight.
//
// Ticks made on the widget come back through users/{uid}/widget/{key}-taps, which whoever has the
// key can write but not read. The app applies them here, so repeats, streaks and sync work as usual.

const PhoneWidget = (() => {
  'use strict';
  const SCRIPT = 'widget/pomegranate-widget.js';
  const MAX_TASKS = 40, MAX_HABITS = 30;   // the rules allow 20000 characters in all

  let user = null, db = null, stopLink = null, stopTaps = null, refresh = () => {};
  let ready = false;       // everything downloaded: before that this device's copy may be behind
  let key;                 // undefined = not known yet, null = off
  let problem = '';
  let script = '', open = false, busy = false, redraw = () => {};
  const doc = id => db.doc(`users/${user.uid}/widget/${id}`);

  // ---------------------------------------------------------------- the summary
  function summary() {
    const day = todayKey();
    const habits = [{ name: 'Journal', done: journaledOn(day) },   // always first on the Habits tab
      ...habitList().map(h => ({ id: h.id, name: h.name.slice(0, 60), done: h.checks[day] === 1 }))];
    const night = sleepEntry(day), open = sortTasksBy(tasks.items.filter(t => !t.done), 'due');
    const dated = open.filter(t => t.due).slice(0, MAX_TASKS), title = t => t.title.slice(0, 120);
    return {
      v: 1, day,
      focus: Math.round(peekDay(day).focus / 60), goal: focusGoalMin,
      sleep: night ? sleepMinutes(night) || null : null,   // minutes, null = not logged
      habits: { done: habits.filter(h => h.done).length, total: habits.length, list: habits.slice(0, MAX_HABITS) },
      tasks: dated.map(t => ({ id: t.id, title: title(t), due: t.due })),
      undated: open.filter(t => !t.due).slice(0, MAX_TASKS - dated.length).map(t => ({ id: t.id, title: title(t) })),
    };
  }
  let sent = '', later = null;
  const body = () => ({ json: (sent = JSON.stringify(summary())), u: Date.now() });
  // update, not set: if the link was just reset or turned off elsewhere, this must not bring the old one back
  function publish() {
    if (!user || !ready || !key) return;
    doc(key).update(body()).catch(e => { if (e.code !== 'not-found') console.warn('widget summary not saved', e); });
  }

  // something arrived from another device: a moment later, so a run of changes is saved once
  function received() {
    clearTimeout(later);
    later = setTimeout(() => { if (ready && key && JSON.stringify(summary()) !== sent) publish(); }, 2500);
  }

  // ---------------------------------------------------------------- ticks made on the widget
  // [{ n, k: 't' task | 'h' habit, id, on, day, at }], see the widget script. Anyone with the link
  // can write these, so only well-formed ones count, and all they can do is tick or untick.
  function readTaps(json) {
    let list;
    try { list = JSON.parse(json); } catch (e) { return []; }
    if (!Array.isArray(list)) return [];
    const today = todayKey();
    return list.slice(0, 60).filter(t => t && /^[a-z0-9]{6,20}$/.test(t.n) && /^[th]$/.test(t.k) && typeof t.id === 'string' && typeof t.on === 'boolean' && typeof t.at === 'number' &&
      t.at > Date.now() - 60 * 86400e3 && /^\d{4}-\d{2}-\d{2}$/.test(t.day) && t.day >= shiftKey(today, -60) && t.day <= shiftKey(today, 1))
      .sort((a, b) => a.at - b.at);
  }
  function applyTap(t) {
    if (t.k === 't') {
      const task = taskById(t.id);
      if (task && !!task.done !== t.on) setTaskDone(t.id, t.on, Math.min(t.at, Date.now()));
      return;
    }
    const h = Object.hasOwn(habits.items, t.id) ? habits.items[t.id] : null;
    if (!h || (h.checks[t.day] === 1) === t.on) return;
    h.checks = { ...h.checks };
    if (t.on) h.checks[t.day] = 1; else delete h.checks[t.day];
    saveHabits();
  }
  // Every open device hears of the ticks; the transaction lets one of them take them, so a
  // repeating task isn't continued twice. `seen` tells the widget which ones have arrived.
  function listenTaps() {
    if (stopTaps) stopTaps();
    stopTaps = null;
    if (!user || !ready || !key) return;
    const k = key, u = user, mine = () => user === u && key === k;
    let taking = false, again = false;
    async function take() {
      if (!mine()) return;
      if (taking) { again = true; return; }
      taking = true; again = false;
      try {
        const got = await db.runTransaction(async tx => {
          const from = await tx.get(doc(k + '-taps')), sum = await tx.get(doc(k));
          if (!from.exists || !sum.exists) return [];
          let seen = [];
          try { seen = JSON.parse(sum.data().seen || '[]'); } catch (e) {}
          const fresh = readTaps(from.data().json).filter(t => !seen.includes(t.n));
          tx.delete(doc(k + '-taps'));
          if (fresh.length) tx.update(doc(k), { seen: JSON.stringify([...seen, ...fresh.map(t => t.n)].slice(-120)) });
          return fresh;
        });
        if (got.length && user === u) { got.forEach(applyTap); publish(); refresh(); }
      } catch (e) { console.warn('widget ticks not read yet', e); setTimeout(take, 30000); }
      taking = false;
      if (again) take();
    }
    stopTaps = doc(k + '-taps').onSnapshot(s => { if (s.exists) take(); }, () => {});
  }

  // ---------------------------------------------------------------- account (called by sync.js)
  function onAuth(u, d) {
    if (stopLink) stopLink();
    if (stopTaps) stopTaps();
    stopLink = stopTaps = null; clearTimeout(later); user = u; db = d; ready = false; key = undefined; problem = '';
    if (!u) return;
    stopLink = doc('link').onSnapshot(s => {
      if (user !== u) return;
      const k = s.exists ? s.data().key : null;
      if (k === key) return;
      key = k; problem = '';
      publish();
      listenTaps();
      if (open) redraw();
    }, e => { if (user === u) { problem = e.code === 'permission-denied' ? 'The new database rules need to be published first.' : (e.message || String(e)); if (open) redraw(); } });
  }
  // live: everything came from the server. If not (offline, or a slow start), this device may be
  // behind: wait until the server answers and its changes have had time to arrive.
  async function onReady(redrawViews, live) {
    const u = user;
    refresh = redrawViews || refresh;
    while (!live) {
      try { await doc('link').get({ source: 'server' }); live = true; } catch (e) {}
      await new Promise(r => setTimeout(r, live ? 5000 : 15000));
      if (user !== u || !u) return;
    }
    ready = true; publish(); listenTaps();
    if (open) redraw();
  }

  // ---------------------------------------------------------------- settings box
  function newKey() {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(40)), b => abc[b % 62]).join('');
  }
  async function turn(on) {
    if (busy) return;
    busy = true; redraw();
    try {
      const old = key, next = on ? newKey() : null, b = db.batch();
      if (old) { b.delete(doc(old)); b.delete(doc(old + '-taps')); }
      if (on) { b.set(doc(next), body()); b.set(doc('link'), { key: next, created: Date.now() }); } else b.delete(doc('link'));
      await b.commit();
      key = next;
      listenTaps();
    } catch (e) { toast('Could not change the widget link: ' + (e.message || e.code)); }
    busy = false; redraw();
  }
  // fetched before it's needed: iOS only allows copying straight from a tap
  function loadScript() {
    if (script) return;
    fetch(SCRIPT).then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(t => { script = t; redraw(); }).catch(() => toast('Could not load the widget script'));
  }
  // copyButton, render: sync.js's copy button, and its redraw of the whole panel
  function box(projectId, copyButton, render) {
    redraw = render;
    const wrap = el('details', 'sync-ids');
    wrap.open = open;
    wrap.addEventListener('toggle', () => { open = wrap.open; if (open) loadScript(); });
    const note = t => wrap.append(el('p', 'sync-note', t));
    const btn = (label, fn) => { const b = el('button', 'small', label); b.type = 'button'; b.disabled = busy; b.addEventListener('click', fn); return b; };
    wrap.append(el('summary', null, 'iPhone widget'));
    note('Your upcoming tasks, habits, focus and sleep on your Home Screen, through the free Scriptable app (1.8 or later). Tick tasks and habits right on it: they reach your account the next time Pomegranate is open on any device. It updates about every 15 minutes.');
    if (problem) { note(problem); return wrap; }
    if (key === undefined || !ready || (key && !script)) { note('Loading…'); return wrap; }
    if (!key) { wrap.append(btn('Make my widget link', () => turn(true))); return wrap; }
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${user.uid}/widget/${key}`;
    const row = (label, name, text, value) => {
      const r = el('div', 'sync-id'), code = el('code', null, text);
      r.append(el('span', null, label), code, copyButton(name, value, code));
      wrap.append(r);
    };
    row('1. Script', 'Widget script', `Version ${(script.match(/VERSION = '([^']+)'/) || [])[1]}. In Scriptable, tap + and paste it`, script);
    row('2. Link', 'Widget link', url, url);
    note('Then run the script once in Scriptable: it takes the link you copied, and from then on it updates itself. Last, add a Scriptable widget to your Home Screen, choose the script and set When Interacting to Run Script. ' +
      'Anyone with this link can see these numbers, last night\'s hours of sleep, your habit names and which are done today, and the titles and dates of your next 40 open tasks, and can tick those tasks and habits. Reset makes a new link and the old one stops working.');
    const r = el('div', 'sync-row');
    r.append(
      btn('Reset link', () => { if (confirm('Make a new widget link? The old one stops working, so you\'ll need to copy the new one into Scriptable.')) turn(true); }),
      btn('Turn off', () => { if (confirm('Turn off the widget link? The widget stops updating.')) turn(false); }));
    wrap.append(r);
    return wrap;
  }

  return { onAuth, onReady, publish, received, box, summary, get off() { return !!problem; } };
})();
