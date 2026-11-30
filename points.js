// ================================================================= POINTS
// Points you collect every day for focus, tasks, your day plan, habits, sleep and the journal.
// They add up to a balance that will later buy badges and cosmetics.
// Separate from the productivity score (score.js), which rates one day out of 100.
//
// A day's points are worked out from data the other pages already keep. Past days are also
// saved here, because Plan your day blocks are deleted after two weeks:
//   pointsLog.days['YYYY-MM-DD'] = points for that day
//   - today and the 2 days before: live, so unticking something takes its points back
//   - 3 to 13 days ago: live, but never below the saved value (data synced in late only adds)
//   - 14+ days ago: the saved value is final; a day never saved is worked out once and saved
// The saved values stay on this device; every device works them out from the same synced data.

const POINTS_KEY = 'pomodoro-points-v1';
const POINTS_LIVE_DAYS = 3;
const POINTS_LOCK_DAYS = 14;

const PTS = {
  focusPerMin: 1,                    // per focus minute, up to 2x the daily goal
  focusGoal: 50,                     // reaching the daily focus goal
  task: [0, 10, 30, 50],             // a task finished that day, by diffLevel: easy, medium, hard
  taskCap: 300,                      // most task points in one day
  allDue: 30,                        // every task due that day finished (at least one due)
  planBlock: 5,                      // a Plan your day block marked done (up to 10 blocks)
  planFollowed: 25,                  // 80%+ of the day's blocks done (needs 3+ blocks)
  habit: 10,                         // each habit ticked yes
  allHabits: 20,                     // every habit ticked yes that day
  sleepLogged: 5,                    // a night logged (filed under the day you woke up)
  sleepGood: 20,                     // 7h or more
  journal: 15,                       // a journal entry with a rating, text or video
};

let pointsLog = loadPoints();

function loadPoints() {
  try {
    const d = JSON.parse(localStorage.getItem(POINTS_KEY));
    if (isPlainObj(d) && isPlainObj(d.days)) {
      const days = {};
      for (const [k, v] of Object.entries(d.days)) if (/^\d{4}-\d\d-\d\d$/.test(k) && Number.isFinite(v) && v >= 0) days[k] = v;
      return { days };
    }
  } catch (e) {}
  return { days: {} };
}
function savePoints() { safeSetItem(POINTS_KEY, JSON.stringify(pointsLog)); }

// ---------------------------------------------------------------- one day
// Returns { total, parts: [{ key, label, pts, detail }] }, worked out live from the data.
function dayPoints(k) {
  const parts = [];
  const add = (key, label, pts, detail) => parts.push({ key, label, pts, detail });

  // focus time on the timer
  const focusSec = peekDay(k).focus || 0;
  const focusMin = Math.floor(Math.min(focusSec / 60, focusGoalMin * 2));
  const goalMet = focusSec >= focusGoalMin * 60;
  add('focus', 'Focus', focusMin * PTS.focusPerMin + (goalMet ? PTS.focusGoal : 0),
    focusMin ? `${fmtDuration(focusMin)}${goalMet ? ' · goal met' : ''}` : 'No focus time');

  // tasks finished that day, and every task due that day done
  const items = typeof tasks !== 'undefined' ? tasks.items : [];
  const doneThatDay = items.filter(t => t.done && dayKey(t.done) === k);
  const due = items.filter(t => t.due === k);
  const allDue = due.length > 0 && due.every(t => t.done && dayKey(t.done) <= k);
  const taskPts = Math.min(PTS.taskCap, doneThatDay.reduce((a, t) => a + PTS.task[diffLevel(t.difficulty || 3)], 0));
  add('tasks', 'Tasks', taskPts + (allDue ? PTS.allDue : 0),
    doneThatDay.length || due.length
      ? `${doneThatDay.length} done${due.length ? ` · ${due.filter(t => t.done && dayKey(t.done) <= k).length}/${due.length} due done` : ''}`
      : 'None done');

  // Plan your day blocks marked done
  const blocks = typeof dayPlan !== 'undefined' ? Object.values(dayPlan.blocks).filter(b => b.day === k) : [];
  const blocksDone = blocks.filter(b => b.done).length;
  const followed = blocks.length >= 3 && blocksDone / blocks.length >= 0.8;
  add('plan', 'Plan your day', Math.min(10, blocksDone) * PTS.planBlock + (followed ? PTS.planFollowed : 0),
    blocks.length ? `${blocksDone}/${blocks.length} blocks done` : 'No plan');

  // habits ticked yes (habits added after that day don't count toward "all of them")
  const dayEnd = keyToDate(shiftKey(k, 1)).getTime();
  const hl = typeof habits !== 'undefined' ? Object.values(habits.items).filter(h => (h.created || 0) < dayEnd) : [];
  const yes = hl.filter(h => h.checks && h.checks[k] === 1).length;
  add('habits', 'Habits', yes * PTS.habit + (hl.length && yes === hl.length ? PTS.allHabits : 0),
    hl.length ? `${yes}/${hl.length} ticked` : 'No habits');

  // last night's sleep
  const night = typeof sleepEntry === 'function' ? sleepEntry(k) : null;
  const slept = night ? sleepMinutes(night) : 0;
  const logged = !!(night && night.bed && night.wake);
  add('sleep', 'Sleep', (logged ? PTS.sleepLogged : 0) + (logged && slept >= SLEEP_GOOD_MIN ? PTS.sleepGood : 0),
    logged ? fmtSleep(slept) : 'Not logged');

  // journal entry
  const je = typeof journalEntry === 'function' ? journalEntry(k) : null;
  const wrote = !!je && (isRated(je) || (typeof je.text === 'string' && je.text.trim() !== '') || (Array.isArray(je.videos) && je.videos.length > 0));
  add('journal', 'Journal', wrote ? PTS.journal : 0, wrote ? 'Written' : 'No entry');

  return { total: parts.reduce((a, p) => a + p.pts, 0), parts };
}

// Points that count for day k, following the saved-day rules at the top of this file.
// Saves the value when it should be kept; returns true in .changed so the caller saves once.
function countedDayPoints(k, today) {
  const age = Math.round((keyToDate(today) - keyToDate(k)) / 864e5);
  if (age < 0) return { pts: 0, changed: false };
  const saved = pointsLog.days[k];
  if (age >= POINTS_LOCK_DAYS && saved != null) return { pts: saved, changed: false };
  const live = dayPoints(k).total;
  const pts = age < POINTS_LIVE_DAYS || saved == null ? live : Math.max(saved, live);
  if (pts === saved || (pts === 0 && saved == null)) return { pts, changed: false };
  pointsLog.days[k] = pts;
  return { pts, changed: true };
}

// every day that has anything worth points
function pointsDayKeys() {
  const keys = new Set(Object.keys(pointsLog.days));
  if (typeof Sync !== 'undefined') Sync.allDayKeys().forEach(k => keys.add(k));   // this device's and other devices' timer days
  else if (typeof store !== 'undefined') Object.keys(store.days).forEach(k => keys.add(k));
  if (typeof tasks !== 'undefined') tasks.items.forEach(t => { if (t.done) keys.add(dayKey(t.done)); if (t.due) keys.add(t.due); });
  if (typeof dayPlan !== 'undefined') Object.values(dayPlan.blocks).forEach(b => keys.add(b.day));
  if (typeof habits !== 'undefined') Object.values(habits.items).forEach(h => Object.keys(h.checks || {}).forEach(k => keys.add(k)));
  if (typeof sleepLog !== 'undefined') Object.keys(sleepLog.entries).forEach(k => keys.add(k));
  if (typeof journal !== 'undefined') Object.keys(journal.entries).forEach(k => keys.add(k));
  return [...keys].filter(k => /^\d{4}-\d\d-\d\d$/.test(k));
}

// { balance, today }: everything collected so far, and today's share of it
function pointsBalance() {
  const today = todayKey();
  let balance = 0, todayPts = 0, changed = false;
  pointsDayKeys().forEach(k => {
    if (k > today) return;
    const r = countedDayPoints(k, today);
    balance += r.pts;
    if (k === today) todayPts = r.pts;
    if (r.changed) changed = true;
  });
  if (changed) savePoints();
  return { balance, today: todayPts };
}

// ---------------------------------------------------------------- Today page card
function renderPointsCard() {
  const { balance } = pointsBalance();
  const r = dayPoints(todayKey());
  $('dbPointsBal').textContent = `${balance.toLocaleString()} collected`;
  const box = $('dbPoints');
  box.textContent = '';
  const head = el('div', 'pt-today');
  head.append(el('b', null, `+${r.total}`), el('span', null, 'today'));
  box.append(head);
  const list = el('div', 'pt-list');
  r.parts.forEach(p => {
    const row = el('div', 'pt-row' + (p.pts ? '' : ' off'));
    row.append(el('span', 'pt-label', p.label), el('span', 'pt-detail', p.detail), el('b', 'pt-pts', p.pts ? `+${p.pts}` : '0'));
    list.append(row);
  });
  box.append(list);
}
