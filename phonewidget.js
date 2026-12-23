// ================================================================= PHONE WIDGET
// The numbers for the iPhone Home Screen widget (widget/pomegranate-widget.js, run by the free
// Scriptable app). iOS doesn't let web apps have widgets, and Scriptable can't sign in here, so
// while the widget is on, each sync also saves a small summary to users/{uid}/widget/{key}.
// That one doc can be read without signing in by whoever knows its address, which ends in the
// key: 40 random characters. The key is in users/{uid}/widget/link, which only the owner can read.
// The summary holds today's focus and goal, how long last night's sleep was, each habit's name and
// whether it's done today, and the titles and dates of open tasks due within a week.
// Never journal text, day ratings, bed or wake times, notes or budget.
//
// The device that made a change publishes it (sync.js calls publish() when it sends changes).
// Dates are kept rather than "overdue", so the widget is still right after midnight.

const PhoneWidget = (() => {
  'use strict';
  const SCRIPT = 'widget/pomegranate-widget.js';
  const DAYS_AHEAD = 7, MAX_TASKS = 40, MAX_HABITS = 30;   // the rules allow 20000 characters in all

  let user = null, db = null, stopLink = null;
  let ready = false;       // everything downloaded: before that this device's copy may be behind
  let key;                 // undefined = not known yet, null = off
  let problem = '';
  let script = '', open = false, busy = false, redraw = () => {};
  const doc = id => db.doc(`users/${user.uid}/widget/${id}`);

  // ---------------------------------------------------------------- the summary
  function summary() {
    const day = todayKey(), last = shiftKey(day, DAYS_AHEAD);
    const habits = [{ name: 'Journal', done: journaledOn(day) },   // always first on the Habits tab
      ...habitList().map(h => ({ name: h.name.slice(0, 60), done: h.checks[day] === 1 }))];
    const night = sleepEntry(day);
    return {
      v: 1, day,
      focus: Math.round(peekDay(day).focus / 60), goal: focusGoalMin,
      sleep: night ? sleepMinutes(night) || null : null,   // minutes, null = not logged
      habits: { done: habits.filter(h => h.done).length, total: habits.length, list: habits.slice(0, MAX_HABITS) },
      tasks: sortTasksBy(tasks.items.filter(t => !t.done && t.due && t.due <= last), 'due')
        .slice(0, MAX_TASKS).map(t => ({ title: t.title.slice(0, 120), due: t.due })),
    };
  }
  const body = () => ({ json: JSON.stringify(summary()), u: Date.now() });
  // update, not set: if the link was just reset or turned off elsewhere, this must not bring the old one back
  function publish() {
    if (!user || !ready || !key) return;
    doc(key).update(body()).catch(e => { if (e.code !== 'not-found') console.warn('widget summary not saved', e); });
  }

  // ---------------------------------------------------------------- account (called by sync.js)
  function onAuth(u, d) {
    if (stopLink) stopLink();
    stopLink = null; user = u; db = d; ready = false; key = undefined; problem = '';
    if (!u) return;
    stopLink = doc('link').onSnapshot(s => {
      if (user !== u) return;
      const k = s.exists ? s.data().key : null;
      if (k === key) return;
      key = k; problem = '';
      publish();
      if (open) redraw();
    }, e => { if (user === u) { problem = e.code === 'permission-denied' ? 'The new database rules need to be published first.' : (e.message || String(e)); if (open) redraw(); } });
  }
  function onReady() { ready = true; publish(); }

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
      if (old) b.delete(doc(old));
      if (on) { b.set(doc(next), body()); b.set(doc('link'), { key: next, created: Date.now() }); } else b.delete(doc('link'));
      await b.commit();
      key = next;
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
    note('Today\'s tasks, habits, focus and sleep on your Home Screen, through the free Scriptable app. It updates about every 15 minutes.');
    if (problem) { note(problem); return wrap; }
    if (key === undefined || !ready || (key && !script)) { note('Loading…'); return wrap; }
    if (!key) { wrap.append(btn('Make my widget link', () => turn(true))); return wrap; }
    const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${user.uid}/widget/${key}`;
    const row = (label, name, text, value) => {
      const r = el('div', 'sync-id'), code = el('code', null, text);
      r.append(el('span', null, label), code, copyButton(name, value, code));
      wrap.append(r);
    };
    row('1. Script', 'Widget script', 'In Scriptable, tap + and paste it', script);
    row('2. Link', 'Widget link', url, url);
    note('Then run the script once in Scriptable: it takes the link you copied. Last, add a Scriptable widget to your Home Screen and choose the script. ' +
      'Anyone with this link can see these numbers, last night\'s hours of sleep, your habit names and which are done today, and the titles of tasks due within a week. Reset makes a new link and the old one stops working.');
    const r = el('div', 'sync-row');
    r.append(
      btn('Reset link', () => { if (confirm('Make a new widget link? The old one stops working, so you\'ll need to copy the new one into Scriptable.')) turn(true); }),
      btn('Turn off', () => { if (confirm('Turn off the widget link? The widget stops updating.')) turn(false); }));
    wrap.append(r);
    return wrap;
  }

  return { onAuth, onReady, publish, box, summary, get off() { return !!problem; } };
})();
