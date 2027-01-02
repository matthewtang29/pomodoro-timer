// ================================================================= CLOUD SYNC
// Sign in with Google to keep tasks, journal entries, habits, sleep, the day plan, study history and the focus
// goal in sync between devices (Firebase Firestore, free tier).
//
// How it works
// - Everything still lives in this browser first, so the app works offline.
//   The cloud copy is a mirror that each device reads from and writes to.
// - Tasks and journal entries are stored one per cloud document with an update
//   time ("u"). When two devices change the same item, the newer change wins.
//   Deleted items leave a small "deleted" marker so the deletion syncs too.
// - Study history (focus/break time, sessions) is stored per device, so two
//   devices studying on the same day never overwrite each other. The Calendar
//   and the timer's stats add up all devices.
// - Deletion markers are dropped after 90 days (here and in the cloud). A device that stays
//   offline longer than that can bring a deleted item back.
// - Known limitation: "newer" means each device's own clock. If one device's clock is far
//   off, its changes win (or lose) when they shouldn't. Not handled.
//
// Cloud layout:  users/{uid}/tasks/{taskId}
//                users/{uid}/journal/{YYYY-MM-DD}
//                users/{uid}/habits/{habitId}
//                users/{uid}/sleep/{YYYY-MM-DD}
//                users/{uid}/plan/{blockId}      (Plan your day time blocks, dashboard.js)
//                users/{uid}/planning/{itemId}   (Planning page, planning.js)
//                users/{uid}/days/{YYYY-MM-DD}__{deviceId}
//                users/{uid}/meta/settings
//                users/{uid}/robot/claude   (Claude Code status for the desk robot: written by the
//                                            laptop with the Admin SDK, read-only here; see claudestatus.js)

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDLqMC3ITgcerijdciFkyOA1rTkRAtnu8g',
  authDomain: 'pomodoro-timer-8d10f.firebaseapp.com',
  projectId: 'pomodoro-timer-8d10f',
  storageBucket: 'pomodoro-timer-8d10f.firebasestorage.app',
  messagingSenderId: '643123974057',
  appId: '1:643123974057:web:dcdfaa558cf59c3c573eb8',
};
const FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';
// App Check: proves requests come from this app on its own site, not a script using the
// public config above. Paste the reCAPTCHA Enterprise site key here once it's created
// (cloud/SETUP.md, "App Check"). Empty: App Check is off and nothing extra is loaded.
const APP_CHECK_SITE_KEY = '';

const Sync = (() => {
  const LS = {
    device: 'pomodoro-device-id', enabled: 'pomodoro-sync-enabled',
    tomb: 'pomodoro-sync-tombstones', remote: 'pomodoro-sync-remote-days', metaU: 'pomodoro-goal-u',
    uid: 'pomodoro-sync-uid',   // last account this device synced with, to notice an account switch
  };
  const TOMB_MAX_AGE = 90 * 864e5;
  const read = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const write = (k, v) => { safeSetItem(k, JSON.stringify(v)); };

  // ---------------------------------------------------------------- device identity
  let deviceId = read(LS.device, null);
  if (!deviceId) { deviceId = Math.random().toString(36).slice(2, 10); write(LS.device, deviceId); }
  const ua = navigator.userAgent;
  const deviceName = (/iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Computer') +
    ' · ' + (/Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'Browser');

  // ---------------------------------------------------------------- change tracking (always on)
  // prev: last known JSON of each item (without its "u"), to notice what changed on save
  const prev = { tasks: {}, journal: {}, days: {}, habits: {}, sleep: {}, plan: {}, planning: {} };
  // study day -> when it was removed here. Its cloud marker carries this time, not the upload
  // time: a marker stamped later than the day the running timer re-created meanwhile came back
  // and deleted that day again, over and over, so a session's focus never added up.
  const dayGone = {};
  const tomb = read(LS.tomb, { tasks: {}, journal: {} });   // deleted item -> when
  tomb.habits = tomb.habits || {};
  tomb.sleep = tomb.sleep || {};
  tomb.plan = tomb.plan || {};
  tomb.planning = tomb.planning || {};
  let remoteDays = read(LS.remote, {});                      // deviceId -> { date: day }
  let metaU = read(LS.metaU, 0);
  const dirty = { tasks: new Set(), journal: new Set(), days: new Set(), habits: new Set(), sleep: new Set(), plan: new Set(), planning: new Set(), meta: false };
  // While writing changes that came from elsewhere (the cloud, a backup), the saves must not
  // look like fresh local edits. A Set: only those ids are taken as-is; anything else that
  // changed is a real local edit not saved yet (e.g. focus time ticking on the linked task)
  // and is stamped as usual. true: take everything as-is (restoring a backup signed out).
  let applying = false;

  const bare = o => { const c = { ...o }; delete c.u; return JSON.stringify(c); };
  const now = () => Date.now();

  function itemsOf(kind) {
    if (kind === 'tasks') return Object.fromEntries(tasks.items.map(t => [t.id, t]));
    if (kind === 'journal') return journal.entries;
    if (kind === 'habits') return habits.items;
    if (kind === 'sleep') return sleepLog.entries;
    if (kind === 'plan') return dayPlan.blocks;
    if (kind === 'planning') return planning.items;
    return store.days;
  }

  // Called by saveTasks / saveJournal / saveStore just before they write.
  // Stamps changed items with an update time and records deletions.
  function stamp(kind) {
    const items = itemsOf(kind);
    const seen = prev[kind];
    const asIs = id => applying === true || (applying instanceof Set && applying.has(id));
    let local = false;
    for (const [id, item] of Object.entries(items)) {
      const j = bare(item);
      if (seen[id] !== j) {
        seen[id] = j;
        if (!asIs(id)) { item.u = now(); dirty[kind].add(id); if (tomb[kind]) delete tomb[kind][id]; local = true; }
      }
    }
    for (const id of Object.keys(seen)) {
      if (!(id in items)) {
        delete seen[id];
        if (!asIs(id) && tomb[kind]) { tomb[kind][id] = now(); dirty[kind].add(id); local = true; }
        else if (!asIs(id) && kind === 'days') dayGone[id] = now();
      }
    }
    if (!applying || local) { if (kind !== 'days') write(LS.tomb, tomb); schedule(kind === 'days' ? 30000 : 2000); }
  }
  function stampMeta() { if (applying) return; metaU = now(); write(LS.metaU, metaU); dirty.meta = true; schedule(2000); }
  // The last weekly recap that was closed (recap.js) rides along in the settings doc. It isn't a
  // change to the goal, so metaU stays as it is, and it only ever moves forward. Before the first
  // download it waits: queueLocalNewer('meta') sends it then.
  const recapSeen = () => (typeof Recap !== 'undefined' ? Recap.seen : '');
  function stampRecap() { if (applying || !firstLoaded.meta) return; dirty.meta = true; schedule(2000); }

  function pruneTombs() {
    const cut = now() - TOMB_MAX_AGE;
    let n = 0;
    for (const kind in tomb) for (const id in tomb[kind]) if (tomb[kind][id] < cut) { delete tomb[kind][id]; n++; }
    if (n) write(LS.tomb, tomb);
  }
  const hasDirty = () => dirty.meta || ['tasks', 'journal', 'days', 'habits', 'sleep', 'plan'].some(k => dirty[k].size > 0);

  // ---------------------------------------------------------------- restoring a backup
  // Old backups may hold items saved before sync existed (no "u"). Give them their own edit
  // time (or 1) so other devices accept them, without making them look newer than they are.
  function withTimes(data) {
    const lists = [data.tasks && data.tasks.items, data.journal && data.journal.entries,
      data.habits && data.habits.items, data.sleep && data.sleep.entries, data.plan && data.plan.blocks,
      data.planning && data.planning.items];
    lists.forEach(l => Object.values(l || {}).forEach(it => {
      if (it && typeof it === 'object' && !it.u) it.u = it.updated || it.created || 1;
    }));
  }

  // Signed in: merge the backup instead of replacing. Items missing here are added; where both
  // have an item the newer "u" (or "updated") wins, and a deletion newer than the backup's copy
  // counts as the newer version. Nothing is deleted or tombstoned, and merged items keep their
  // own times, so an old backup can't override newer changes on other devices.
  // Signed out: replace() swaps the data in quietly (no new times, no tombstones), so if this
  // device signs in later the backup's items only win where they really are newer.
  function restoreBackup(data, replace) {
    withTimes(data);
    if (!user) {
      applying = true;
      try { replace(); } finally { applying = false; }
      return null;
    }
    const ts = o => (o && (o.u || o.updated)) || 0;
    const n = { added: 0, updated: 0, kept: 0 };
    const taskMap = data.tasks && Array.isArray(data.tasks.items)
      ? Object.fromEntries(data.tasks.items.filter(t => t && t.id).map(t => [t.id, t])) : null;
    const plan = [
      ['tasks', taskMap, saveTasks],
      ['journal', data.journal && cleanEntries(data.journal.entries), saveJournal],
      ['habits', data.habits && data.habits.items, saveHabits],
      ['sleep', data.sleep && data.sleep.entries, saveSleep],
      ['plan', data.plan && data.plan.blocks, savePlan],
      ['planning', data.planning && data.planning.items, savePlanning],
      ['days', data.analytics && data.analytics.days, () => saveStore(true)],
    ];
    try {
      for (const [kind, incoming, save] of plan) {
        if (!incoming || typeof incoming !== 'object') continue;
        const items = itemsOf(kind);
        const ids = new Set();
        for (const [id, item] of Object.entries(incoming)) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          const local = items[id];
          const mine = local ? ts(local) : (tomb[kind] && tomb[kind][id]) || -1;
          if (ts(item) <= mine) { n.kept++; continue; }
          const copy = { ...item };
          if (kind === 'tasks') {
            const i = tasks.items.findIndex(t => t.id === id);
            if (i >= 0) tasks.items[i] = copy; else tasks.items.push(copy);
          } else if (kind === 'days') store.days[id] = copy;
          else items[id] = copy;
          local ? n.updated++ : n.added++;
          ids.add(id);
          if (tomb[kind]) delete tomb[kind][id];
          // before the first download, queueLocalNewer() does this comparison instead
          if (firstLoaded[kind] && (!(id in remoteU[kind]) || (copy.u || 0) > remoteU[kind][id])) dirty[kind].add(id);
        }
        if (!ids.size) continue;
        applying = ids;
        try { save(); } finally { applying = false; }
      }
    } finally {
      applying = false;
      write(LS.tomb, tomb);
      schedule(2000);
      refreshViews();
    }
    return n;
  }

  function primePrev() {
    ['tasks', 'journal', 'days', 'habits', 'sleep', 'plan', 'planning'].forEach(kind => {
      for (const [id, item] of Object.entries(itemsOf(kind))) prev[kind][id] = bare(item);
    });
  }

  // ---------------------------------------------------------------- merged study history
  // Other devices' days, added to this device's day. Identical copies (e.g. the same
  // backup restored on two devices) are counted once.
  function daySignature(d) {
    return Math.round(d.focus || 0) + '|' + (d.sessions || []).map(s => s.start).sort().join(',');
  }
  function mergedDay(k, own) {
    const others = [];
    for (const dev in remoteDays) if (dev !== deviceId && remoteDays[dev][k]) others.push(remoteDays[dev][k]);
    if (!others.length) return own;
    const out = { focus: 0, brk: 0, other: 0, blocks: 0, sessions: [] };
    const sigs = new Set();
    const starts = new Set();
    [own, ...others].forEach(d => {
      if (!d) return;
      const sig = daySignature(d);
      if (sigs.has(sig) && (d.focus || (d.sessions || []).length)) return;
      sigs.add(sig);
      out.focus += d.focus || 0; out.brk += d.brk || 0; out.other += d.other || 0; out.blocks += d.blocks || 0;
      (d.sessions || []).forEach(s => { if (!starts.has(s.start)) { starts.add(s.start); out.sessions.push(s); } });
    });
    out.sessions.sort((a, b) => a.start - b.start);
    return out;
  }
  function allDayKeys() {
    const keys = new Set(Object.keys(store.days));
    for (const dev in remoteDays) if (dev !== deviceId) Object.keys(remoteDays[dev]).forEach(k => keys.add(k));
    return keys;
  }

  // ---------------------------------------------------------------- Firebase
  let fb = null, auth = null, db = null, user = null;
  let sdkPromise = null;
  let unsubs = [];
  let firstLoaded = {};
  let remoteU = { tasks: {}, journal: {}, days: {}, habits: {}, sleep: {}, plan: {}, planning: {} };   // the cloud's "u" per doc
  let flushTimer = null, flushing = false;
  let state = 'off', lastSynced = 0, lastError = '';
  let justSignedIn = false;   // show the welcome message only right after pressing Sign in

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
      document.head.append(s);
    });
  }
  // Firebase is only downloaded when sync is used (keeps the app light and offline-friendly)
  function loadSdk() {
    if (!sdkPromise) {
      sdkPromise = (window.firebase ? Promise.resolve() :
        loadScript(FIREBASE_SDK + 'firebase-app-compat.js')
          .then(() => Promise.all([loadScript(FIREBASE_SDK + 'firebase-auth-compat.js'), loadScript(FIREBASE_SDK + 'firebase-firestore-compat.js'),
            ...(APP_CHECK_SITE_KEY ? [loadScript(FIREBASE_SDK + 'firebase-app-check-compat.js')] : [])])))
        .then(() => {
          fb = window.firebase;
          if (!fb.apps || !fb.apps.length) {
            fb.initializeApp(FIREBASE_CONFIG);
            // must be on before the first Firestore or Auth request; true = keep the token fresh
            if (APP_CHECK_SITE_KEY) fb.appCheck().activate(new fb.appCheck.ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY), true);
          }
          auth = fb.auth();
          db = fb.firestore();
          auth.onAuthStateChanged(u => (u ? onSignedIn(u) : onSignedOut()));
        })
        .catch(e => { sdkPromise = null; setState('error', navigator.onLine ? 'Could not load sync' : 'Offline'); throw e; });
    }
    return sdkPromise;
  }

  const col = name => db.collection(`users/${user.uid}/${name}`);
  const clean = o => JSON.parse(JSON.stringify(o));   // Firestore rejects undefined values

  // ---------------------------------------------------------------- reading only what changed
  // Every write also carries "su", the time Firestore stored it (set by the server, so device
  // clocks don't matter). "u" (the device's edit time) still decides which copy wins; "su" only
  // answers "what changed since I last looked". Per account and per collection, each device keeps
  // its high-water mark (the newest su it has received) and the cloud's "u" for every doc
  // (remoteU: queueLocalNewer needs it to see what this device has that the cloud doesn't). On the
  // next app open it listens to docs with su >= mark only, instead of the user's whole history.
  //
  // - ">=", not ">": the mark is kept in whole milliseconds and Firestore's times are finer, so a
  //   doc in the mark's millisecond is read again rather than risk skipping one. Reading a doc
  //   twice is harmless: onSnap only takes a copy whose "u" is newer than this device's.
  // - Nothing can land below a mark already seen: commit times only move forward, and a snapshot
  //   holds every matching doc committed before it.
  // - Our own writes come back first as pending, with su not filled in yet; those are skipped
  //   (as before) and don't move the mark. Once the server accepts the write the doc comes back
  //   with its real su, which moves the mark past it. Pending values are never estimated.
  // - The mark only moves on snapshots from the server (not from the SDK's memory cache).
  //
  // Full read (the whole collection, as before) when this device has no mark for this account:
  // first sign-in here, another account, after "Delete my cloud data", and also once every 30
  // days, which rebuilds remoteU (dropping docs pruned elsewhere) and is a safety net.
  //
  // Migration: docs written before this change have no "su", and a where('su') query never
  // returns them. They aren't rewritten: every device starts with no mark (the saved state is new),
  // so its first read after updating is a full read that gets all of them, old or new. After that
  // it only needs changed docs, and every changed doc has an su. The one gap: a device still
  // running an old cached copy of the app writes docs without su, which updated devices only see
  // once it updates and rewrites them, or at their next 30-day full read. cloud/firestore.rules
  // says how to make su required once old copies are gone.
  //
  // Firestore's own IndexedDB cache (enablePersistence) is left off: this app already keeps its
  // own copy in localStorage and only needs the changes. The cache would be a second full copy of
  // the account on the device, its queued offline writes would replay alongside the app's own
  // retries, and an account switch or "Delete my cloud data" would also have to clear it.
  const SYNC_KINDS = ['tasks', 'journal', 'days', 'meta', 'habits', 'sleep', 'plan', 'planning'];
  const FULL_EVERY = 30 * 864e5;
  const deltaKey = kind => 'pomodoro-sync-delta-' + kind;   // { uid, mark, full, u, v }
  // v: marks saved before v2 are dropped, so each device reads everything once more. A window
  // holding an old copy used to write it over the stored tasks on close (tasks.js, pagehide),
  // and a "changed since" read never brought the cloud's newer copy back; a full read does.
  const DELTA_V = 2;
  let delta = {};      // kind -> { mark, full } for the signed-in account (missing: full read next)
  let fullRead = {};   // kind -> listening to the whole collection, its server snapshot not seen yet
  // Where this device's next read of a collection starts: a mark (ms), or null for a full read
  const deltaFrom = (d, t) => (d && typeof d.mark === 'number' && t - (d.full || 0) <= FULL_EVERY ? d.mark : null);
  // A doc's su in ms (a Firestore Timestamp; missing on docs from before su, or still pending)
  const suOf = data => (data && data.su && typeof data.su.toMillis === 'function' ? data.su.toMillis() : null);
  function loadDelta(uid) {
    delta = {}; fullRead = {};
    remoteU = { tasks: {}, journal: {}, days: {}, habits: {}, sleep: {}, plan: {}, planning: {} };
    SYNC_KINDS.forEach(kind => {
      const s = read(deltaKey(kind), null);
      if (!s || s.uid !== uid || typeof s.mark !== 'number' || s.v !== DELTA_V) return;   // another account's, none, or older
      // Spending (planning.js, types 'spend' and 'buy') that the cloud sent here but isn't here now: a copy of
      // the app from before it dropped it on loading. Read the whole collection again to get it back.
      if (kind === 'planning' && s.u && Object.keys(s.u).some(id => /^(sp|buy)-/.test(id) && !planning.items[id] && !tomb.planning[id])) return;
      delta[kind] = { mark: s.mark, full: s.full || 0 };
      if (kind !== 'meta' && s.u && typeof s.u === 'object') remoteU[kind] = s.u;
    });
  }
  // Not safeSetItem: this is only a cache of the cloud, and its failing isn't the user's data
  // failing to save. Mark and remoteU go in one value, so they always match each other.
  function saveDelta(kind) {
    if (!user || !delta[kind]) return;
    const v = { uid: user.uid, mark: delta[kind].mark, full: delta[kind].full, v: DELTA_V };
    if (kind !== 'meta') v.u = remoteU[kind];
    try { localStorage.setItem(deltaKey(kind), JSON.stringify(v)); }
    catch (e) { try { localStorage.removeItem(deltaKey(kind)); } catch (e2) {} }   // full read next time
  }
  function forgetDelta() {
    delta = {};
    SYNC_KINDS.forEach(kind => { try { localStorage.removeItem(deltaKey(kind)); } catch (e) {} });
  }
  const serverTime = () => fb.firestore.FieldValue.serverTimestamp();

  async function signIn() {
    try {
      await loadSdk();
      justSignedIn = true;
      const provider = new fb.auth.GoogleAuthProvider();
      try {
        await auth.signInWithPopup(provider);
      } catch (e) {
        // some installed apps block pop-ups: fall back to a full-page sign-in
        if (/popup|operation-not-supported/.test(e.code || '')) await auth.signInWithRedirect(provider);
        else if (!/cancelled|closed-by-user/.test(e.code || '')) throw e;
      }
    } catch (e) {
      toast('Sign-in failed: ' + (e.message || e.code || e));
    }
  }
  async function signOut() {
    await flush();
    await flush();   // the first may only have waited for a batch already in flight
    if (typeof Push !== 'undefined') await Push.forget();   // stop alerts on this device
    write(LS.enabled, false);
    if (auth) await auth.signOut();
  }

  function onSignedIn(u) {
    const last = read(LS.uid, null);
    // (no saved account: first sign-in here, or a device from before this was remembered)
    if (last && last !== u.uid) { askAccountSwitch(u); return; }
    begin(u);
  }
  function begin(u) {
    user = u;
    write(LS.enabled, true);
    write(LS.uid, u.uid);
    firstLoaded = {};
    planningOff = false;
    loadDelta(u.uid);   // remoteU and marks this device saved for this account, if any
    setState('syncing');
    listen();
    db.collection(`users/${u.uid}/devices`).doc(deviceId).set({ name: deviceName, lastSeen: now() }).catch(() => {});
    if (typeof LiveSync !== 'undefined') LiveSync.onAuth(u, db);   // shared timer sessions
    if (typeof Push !== 'undefined') Push.onAuth(u, db);           // alerts while the app is closed
    if (typeof ClaudeStatus !== 'undefined') ClaudeStatus.onAuth(u, db);   // desk robot: Claude Code status
    PhoneWidget.onAuth(u, db);   // iPhone widget
  }

  // A listener stops for good after an error, so drop them all and subscribe again,
  // waiting longer after each failure (5 s doubling to 5 min), or straight away when back online.
  let retryTimer = null, retryMs = 0, listenFailed = false;
  function listen() {
    clearTimeout(retryTimer); retryTimer = null;
    unsubs.forEach(f => f()); unsubs = [];
    if (!user) return;
    const err = e => {
      if (retryTimer) return;   // several listeners can fail together
      listenFailed = true;
      setState('error', navigator.onLine ? (e.message || String(e)) : 'Offline');
      unsubs.forEach(f => f()); unsubs = [];
      retryMs = Math.min(retryMs ? retryMs * 2 : 5000, 300000);
      retryTimer = setTimeout(listen, retryMs);
    };
    // only what changed since this device last looked, or everything (see "reading only what changed")
    const t = now();
    unsubs = SYNC_KINDS.map(kind => {
      const from = deltaFrom(delta[kind], t);
      fullRead[kind] = from === null;
      const q = from === null ? col(kind) : col(kind).where('su', '>=', fb.firestore.Timestamp.fromMillis(from));
      return q.onSnapshot(s => onSnap(kind, s), kind === 'planning' ? e => (e && e.code === 'permission-denied' ? planningDenied() : err(e)) : err);
    });
  }

  // Signed in with a different account than the one this device last synced with.
  // Nothing is sent or received until a choice is made, so the accounts never mix by accident.
  let switchDialog = null;
  function askAccountSwitch(u) {
    if (switchDialog) return;
    setState('off');
    const d = switchDialog = el('dialog', 'qa-dialog');
    const done = fn => { d.remove(); switchDialog = null; fn(); };   // remove() also closes it
    d.setAttribute('aria-labelledby', 'acctSwitchTitle');
    const h = el('h3', null, 'Different account');
    h.id = 'acctSwitchTitle';
    d.append(h,
      el('p', 'sync-note', `You signed in as ${u.email || 'a different Google account'}, but this device last synced with another account.`),
      el('p', 'sync-note', 'Merge: this device\'s tasks, journal, habits, sleep, day plan and study history are added to this account.'),
      el('p', 'sync-note', 'Replace: they are removed from this device (the other account keeps its own copy in the cloud) and this account\'s data is loaded instead. Use Back up first if something here never synced.'));
    const row = el('div', 'tm-btns');
    const btn = (text, cls, fn) => {
      const b = el('button', cls, text); b.type = 'button';
      b.addEventListener('click', () => done(fn));
      row.append(b);
    };
    const start_ = replace => {
      remoteDays = {}; write(LS.remote, remoteDays);   // the other account's devices
      if (replace) wipeLocal();
      begin(u);
    };
    btn('Merge into this account', 'small', () => start_(false));
    btn('Replace this device\'s data', 'small danger', () => start_(true));
    btn('Sign out', 'small', () => signOut());
    d.append(row);
    d.addEventListener('cancel', e => { e.preventDefault(); done(signOut); });   // Esc = sign out
    document.body.append(d);
    d.showModal();
  }
  // Empty this device's copy (no tombstones: nothing here should be deleted in the cloud)
  let adoptOwnDays = false;
  function wipeLocal() {
    applying = true;
    try {
      tasks.items = []; saveTasks();
      journal.entries = {}; jDirty = false; saveJournal();
      habits.items = {}; saveHabits();
      sleepLog.entries = {}; saveSleep();
      dayPlan.blocks = {}; savePlan();
      planning.items = {}; savePlanning();
      store = { v: 1, days: {} }; liveSession = null; saveStore(true);
    } finally { applying = false; }
    Object.keys(tomb).forEach(k => { tomb[k] = {}; });
    write(LS.tomb, tomb);
    metaU = 0; write(LS.metaU, 0);   // take the account's goal
    if (typeof Recap !== 'undefined') Recap.forget();
    ['tasks', 'journal', 'days', 'habits', 'sleep', 'plan', 'planning'].forEach(k => dirty[k].clear()); dirty.meta = false;
    adoptOwnDays = true;   // load this device's study history if this account already has some
    refreshViews();
  }

  function onSignedOut() {
    clearTimeout(retryTimer); retryTimer = null;
    unsubs.forEach(f => f());
    unsubs = [];
    user = null;
    if (switchDialog) { switchDialog.remove(); switchDialog = null; }
    if (typeof LiveSync !== 'undefined') LiveSync.onAuth(null, null);
    if (typeof Push !== 'undefined') Push.onAuth(null, null);
    if (typeof ClaudeStatus !== 'undefined') ClaudeStatus.onAuth(null, null);
    PhoneWidget.onAuth(null, null);
    setState('off');
    TimelineMove.run(true);   // a sign-in that ran out: don't wait for the account's plans
  }

  // ---------------------------------------------------------------- journal video clips
  // A clip's video stays on the device that recorded it (journalvideo.js); only its details are
  // on the entry. Entries are whole-doc last-write-wins, so a newer copy saved by a device that
  // hadn't seen a clip yet would drop it. This device's own clips are kept when that happens,
  // and one of its clips that it deleted (no longer holds) isn't brought back. Returns the clip
  // list to use, and whether it differs from the incoming one (then it's sent back up).
  function mergeClips(local, incoming) {
    const own = v => v && v.device === deviceId;
    const holds = id => (typeof JournalVideo === 'undefined' ? null : JournalVideo.holds(id));
    const mine = (local && Array.isArray(local.videos) ? local.videos : []).filter(own);
    const theirs = incoming && Array.isArray(incoming.videos) ? incoming.videos.filter(v => v && v.id) : [];
    const kept = theirs.filter(v => !own(v) || holds(v.id) !== false || mine.some(m => m.id === v.id));
    const add = mine.filter(m => !kept.some(v => v.id === m.id));
    if (!add.length && kept.length === theirs.length) return { videos: theirs, changed: false };
    return { videos: kept.concat(add).sort((a, b) => (a.at || 0) - (b.at || 0)), changed: true };
  }

  // ---------------------------------------------------------------- receiving changes
  function onSnap(kind, snap) {
    let changed = false;
    const ids = new Set();   // items this snapshot wrote, the only ones stamp() takes as-is
    const bump = {};         // journal entries merged with this device's clips -> the incoming u
    const cut = now() - TOMB_MAX_AGE;
    retryMs = 0;
    if (listenFailed) { listenFailed = false; setState('synced'); }
    // A full read's first snapshot from the server holds every doc: remoteU starts again from it,
    // so docs deleted from the cloud meanwhile (pruned markers) drop out. A first snapshot from the
    // SDK's memory cache (offline) is empty and changes nothing; the server one follows.
    const fromServer = !(snap.metadata && snap.metadata.fromCache);
    if (fromServer && fullRead[kind] && kind !== 'meta') remoteU[kind] = {};
    let top = null;   // the newest su in this snapshot
    applying = true;
    try {
      snap.docChanges().forEach(ch => {
        const doc = ch.doc;
        if (doc.metadata && doc.metadata.hasPendingWrites) return;   // our own write echoing back (its su isn't set yet)
        const data = { ...(doc.data() || {}) };
        const su = suOf(data);
        if (su !== null && (top === null || su > top)) top = su;
        delete data.su;   // the cloud's bookkeeping, not part of the item
        if (kind === 'meta') {
          if (doc.id === 'settings' && data.recap && typeof Recap !== 'undefined') Recap.setSeen(data.recap);
          if (doc.id === 'settings' && data.u > metaU && data.goal) {
            metaU = data.u; write(LS.metaU, metaU);
            setFocusGoal(Number(data.goal));
            const gs = document.getElementById('goalSelect'); if (gs) gs.value = String(data.goal);
            changed = true;
          }
          return;
        }
        if (kind === 'days') {
          const [date, dev] = doc.id.split('__');
          // A cleared day is a marker { date, device, u, deleted: true } rather than a deleted doc,
          // so a device that only reads what changed still hears of it ("removed" is only sent for
          // docs the listener already holds). Docs deleted outright still count, for older copies.
          // "removed" only means deleted on a full read. On a "changed since" read it also comes
          // for our own upload: until the server fills in su the doc doesn't match su >= mark, so
          // it drops out for a moment. Taking that as a delete threw today away at every upload,
          // and a running session's focus time never added up.
          const dropped = ch.type === 'removed' && fullRead[kind];
          const gone = dropped || !!data.deleted;
          if (data.deleted && (data.u || 0) < cut && ch.type !== 'removed') staleTombs.push(doc.ref);
          if (dev === deviceId) {
            // after "Replace this device's data": take back this device's history in this account
            if (adoptOwnDays && !gone && !store.days[date]) {
              const d = { ...data }; delete d.date; delete d.device;
              store.days[date] = d;
              safeSetItem(STORE_KEY, JSON.stringify(store));
              prev.days[date] = bare(d);
              changed = true;
            }
            // this device's own history was cleared from another device (unless studied here since)
            if (gone && store.days[date] && (dropped || (store.days[date].u || 0) < (data.u || 0))) {
              delete store.days[date];
              safeSetItem(STORE_KEY, JSON.stringify(store));
              delete prev.days[date];
              dirty.days.delete(date);   // the cloud already has it as cleared: don't send it back
              changed = true;
            }
            remoteU.days[date] = data.u || 0;
            return;
          }
          remoteDays[dev] = remoteDays[dev] || {};
          if (gone) delete remoteDays[dev][date];
          else { const d = { ...data }; delete d.u; delete d.date; delete d.device; remoteDays[dev][date] = d; }
          changed = true;
          return;
        }
        // tasks / journal / habits / sleep / plan
        remoteU[kind][doc.id] = data.u || 0;
        if (ch.type === 'removed') return;
        const old = data.deleted && (data.u || 0) < cut;
        if (old) staleTombs.push(doc.ref);
        const items = itemsOf(kind);
        const local = items[doc.id];
        const localU = local ? (local.u || 0) : (tomb[kind][doc.id] || 0);
        if ((data.u || 0) <= localU) return;
        // journal: this device's clips survive a newer copy without them (see mergeClips)
        const clips = kind === 'journal' && local ? mergeClips(local, data.deleted ? null : data) : null;
        if (data.deleted && clips && clips.videos.length) {
          // deleted elsewhere, but its videos are here: keep the entry with just those clips
          items[doc.id] = { rating: null, text: '', updated: now(), videos: clips.videos };
          bump[doc.id] = data.u || 0;
          changed = true;   // not in ids: saved as a local change, so it goes back up
        } else if (data.deleted) {
          if (local) {
            if (kind === 'tasks') tasks.items = tasks.items.filter(t => t.id !== doc.id);
            else delete items[doc.id];
            ids.add(doc.id);
            changed = true;
          }
          if (!old) tomb[kind][doc.id] = data.u;
        } else {
          const item = { ...data };
          if (clips) { if (clips.videos.length) item.videos = clips.videos; else delete item.videos; }
          if (kind === 'tasks') {
            const i = tasks.items.findIndex(t => t.id === doc.id);
            if (i >= 0) tasks.items[i] = item; else tasks.items.push(item);
          } else {
            items[doc.id] = item;
          }
          delete tomb[kind][doc.id];
          if (clips && clips.changed) bump[doc.id] = data.u || 0;   // merged clips: a local change, sent back up
          else ids.add(doc.id);
          changed = true;
        }
      });
      if (kind === 'days') adoptOwnDays = false;
      applying = ids;
      if (changed) {
        if (kind === 'tasks') saveTasks();
        if (kind === 'journal') {
          saveJournal();
          // a merged entry must be newer than the copy it answers, whatever this device's clock says
          const ents = itemsOf('journal');
          const late = Object.keys(bump).filter(id => ents[id] && !((ents[id].u || 0) > bump[id]));
          late.forEach(id => { ents[id].u = bump[id] + 1; });
          if (late.length) saveJournal();
        }
        if (kind === 'habits') saveHabits();
        if (kind === 'sleep') saveSleep();
        if (kind === 'plan') savePlan();
        if (kind === 'planning') savePlanning();
        if (kind === 'days') write(LS.remote, remoteDays);
        write(LS.tomb, tomb);
      }
    } finally {
      applying = false;
    }
    if (staleTombs.length) { clearTimeout(pruneTimer); pruneTimer = setTimeout(pruneCloudTombs, 5000); }

    // Move the high-water mark, after this snapshot's items are saved above (so a mark on disk
    // never runs ahead of the data). A full read with no su anywhere (all docs from before su)
    // starts at 0: from then on every doc that changes has an su >= 0.
    if (fromServer && (fullRead[kind] || delta[kind])) {
      const d = delta[kind] || (delta[kind] = { mark: 0, full: 0 });
      if (fullRead[kind]) { d.full = now(); fullRead[kind] = false; }
      if (top !== null && top > d.mark) d.mark = top;
      saveDelta(kind);
    }

    if (!firstLoaded[kind]) {
      firstLoaded[kind] = fromServer ? 'server' : 'cache';
      queueLocalNewer(kind);
      if (kind === 'planning') schedule(1000);   // not waited for below: see flushPlanning
      else if (['tasks', 'journal', 'days', 'meta', 'habits', 'sleep', 'plan'].every(k => firstLoaded[k])) {
        PhoneWidget.onReady(refreshViews, Object.values(firstLoaded).every(v => v !== 'cache'));
        flush().then(() => {
          if (justSignedIn) toast('Sync is on: tasks, journal and history now sync across your devices');
          justSignedIn = false;
        });
      }
    }
    if (kind === 'planning' && fromServer) TimelineMove.synced();   // the account's plans are here (timelinemove.js)
    if (changed) { refreshViews(); PhoneWidget.received(); }
  }

  // Deletion markers older than 90 days are removed from the cloud by whichever device sees them
  let staleTombs = [], pruneTimer = null;
  async function pruneCloudTombs() {
    if (!user) { staleTombs = []; return; }
    const refs = staleTombs.splice(0);
    try {
      for (let i = 0; i < refs.length; i += 400) {
        const b = db.batch();
        refs.slice(i, i + 400).forEach(r => b.delete(r));
        await b.commit();
      }
    } catch (e) {}   // tried again next time they're seen
  }

  // After the first download, upload anything this device has that the cloud doesn't (or is older)
  function queueLocalNewer(kind) {
    if (kind === 'meta') { if (metaU || recapSeen()) dirty.meta = true; return; }
    const items = itemsOf(kind);
    for (const [id, item] of Object.entries(items)) {
      if (!(id in remoteU[kind]) || (item.u || 0) > remoteU[kind][id]) dirty[kind].add(id);
    }
    if (tomb[kind]) for (const [id, u] of Object.entries(tomb[kind])) {
      if (id in remoteU[kind] && u > remoteU[kind][id]) dirty[kind].add(id);
    }
  }

  function refreshViews() {
    try {
      if (!$('todayView').hidden) renderDashboard();
      if (!$('tasksView').hidden) renderTasks();
      if (!$('calView').hidden) renderCalendar();
      if (!$('journalView').hidden && !jDirty) renderJournal();
      if (!$('habitsView').hidden) renderHabits();
      refreshPlanning();
      if (!$('sleepView').hidden && !$('sleepForm').contains(document.activeElement)) renderSleep();
      renderTimerTask();
      renderProjectLists();
    } catch (e) {}
  }

  // ---------------------------------------------------------------- sending changes
  function schedule(ms) {
    if (!user) return;
    if (flushTimer && ms > 2000) return;   // an earlier flush is already coming
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, ms);
  }

  // The Planning page is sent on its own, apart from everything else. Its folder needs the rule in
  // cloud/firestore.rules; until that is published the cloud refuses it, and one refused doc fails
  // its whole batch. Kept apart, tasks and the rest sync as usual and planning stays on this device
  // (still marked as changed), then uploads the first time the app opens after the rule is there.
  let planningOff = false, planningBusy = null;
  function planningDenied() { planningOff = true; TimelineMove.run(true); }   // plans stay on this device for now: nothing to wait for
  async function flushPlanning() {
    if (!user || planningOff || !firstLoaded.planning) return;
    if (planningBusy) return planningBusy;
    const ids = [...dirty.planning];
    if (!ids.length) return;
    const ops = ids.map(id => {
      const it = planning.items[id];
      return it ? [id, clean(it)] : tomb.planning[id] ? [id, { deleted: true, u: tomb.planning[id] }] : null;
    }).filter(Boolean);
    dirty.planning.clear();
    planningBusy = (async () => {
      try {
        for (let i = 0; i < ops.length; i += 400) {
          const b = db.batch();
          ops.slice(i, i + 400).forEach(([id, data]) => b.set(col('planning').doc(id), { ...data, su: serverTime() }));
          await b.commit();
        }
      } catch (e) {
        ids.forEach(id => dirty.planning.add(id));
        if (e && e.code === 'permission-denied') planningDenied();
        else setTimeout(() => schedule(2000), 30000);
        return;
      } finally { planningBusy = null; }
      if (dirty.planning.size) schedule(2000);   // changed while this was being sent
    })();
    return planningBusy;
  }
  const flush = () => Promise.all([flushMain(), flushPlanning()]).then(() => {});

  let inflight = null;   // the batch being sent, so a second flush() can wait for it
  async function flushMain() {
    clearTimeout(flushTimer);
    flushTimer = null;
    if (!user) return;
    if (flushing) return inflight;   // it schedules another flush when it ends if more changed meanwhile
    const ops = [];
    dirty.tasks.forEach(id => {
      const t = tasks.items.find(x => x.id === id);
      if (t) ops.push(['set', col('tasks').doc(id), clean(t)]);
      else if (tomb.tasks[id]) ops.push(['set', col('tasks').doc(id), { deleted: true, u: tomb.tasks[id] }]);
    });
    dirty.journal.forEach(id => {
      const e = journal.entries[id];
      if (e) ops.push(['set', col('journal').doc(id), clean(e)]);
      else if (tomb.journal[id]) ops.push(['set', col('journal').doc(id), { deleted: true, u: tomb.journal[id] }]);
    });
    dirty.habits.forEach(id => {
      const h = habits.items[id];
      if (h) ops.push(['set', col('habits').doc(id), clean(h)]);
      else if (tomb.habits[id]) ops.push(['set', col('habits').doc(id), { deleted: true, u: tomb.habits[id] }]);
    });
    dirty.sleep.forEach(id => {
      const e = sleepLog.entries[id];
      if (e) ops.push(['set', col('sleep').doc(id), clean(e)]);
      else if (tomb.sleep[id]) ops.push(['set', col('sleep').doc(id), { deleted: true, u: tomb.sleep[id] }]);
    });
    dirty.plan.forEach(id => {
      const b = dayPlan.blocks[id];
      if (b) ops.push(['set', col('plan').doc(id), clean(b)]);
      else if (tomb.plan[id]) ops.push(['set', col('plan').doc(id), { deleted: true, u: tomb.plan[id] }]);
    });
    dirty.days.forEach(date => {
      const d = store.days[date];
      const ref = col('days').doc(`${date}__${deviceId}`);
      if (d) ops.push(['set', ref, { ...clean(d), date, device: deviceId, u: d.u || now() }]);
      else ops.push(['set', ref, { date, device: deviceId, u: dayGone[date] || now(), deleted: true }]);   // a marker, so delta readers hear of it
    });
    if (dirty.meta) ops.push(['set', col('meta').doc('settings'), { goal: focusGoalMin, u: metaU || 1, ...(recapSeen() ? { recap: recapSeen() } : {}) }]);
    if (!ops.length) { setState('synced'); return; }
    PhoneWidget.publish();   // on its own, so a refusal can't fail this batch

    const sent = { tasks: [...dirty.tasks], journal: [...dirty.journal], days: [...dirty.days], habits: [...dirty.habits], sleep: [...dirty.sleep], plan: [...dirty.plan], meta: dirty.meta };
    dirty.tasks.clear(); dirty.journal.clear(); dirty.habits.clear(); dirty.sleep.clear(); dirty.plan.clear(); dirty.days.clear(); dirty.meta = false;
    flushing = true;
    let ended;
    inflight = new Promise(r => { ended = r; });
    let ok = false;
    setState('syncing');
    try {
      for (let i = 0; i < ops.length; i += 400) {   // Firestore batches hold up to 500 writes
        const b = db.batch();
        // su: the server's time of this write, for "what changed since" (see listen())
        ops.slice(i, i + 400).forEach(([op, ref, data]) => (op === 'set' ? b.set(ref, { ...data, su: serverTime() }) : b.delete(ref)));
        await b.commit();
      }
      lastSynced = now();
      ok = true;
      setState('synced');
    } catch (e) {
      // put everything back so it's retried
      sent.tasks.forEach(x => dirty.tasks.add(x)); sent.journal.forEach(x => dirty.journal.add(x));
      sent.days.forEach(x => dirty.days.add(x)); sent.habits.forEach(x => dirty.habits.add(x)); sent.sleep.forEach(x => dirty.sleep.add(x)); sent.plan.forEach(x => dirty.plan.add(x)); if (sent.meta) dirty.meta = true;
      setState('error', navigator.onLine ? (e.message || String(e)) : 'Offline');
      setTimeout(() => schedule(2000), 30000);
    } finally {
      flushing = false;
      inflight = null;
      ended();
    }
    // edits stamped while this batch was in flight had their flush skipped: send them now
    // (after a failure the 30 s retry above covers them)
    if (ok && hasDirty()) schedule(2000);
  }

  // Delete study history for every device (used by "Clear study history")
  async function clearDays() {
    remoteDays = {};
    write(LS.remote, remoteDays);
    dirty.days.clear();
    if (!user) return;
    try {
      // deletion markers, not deletes, so devices that only read changes see the clear too
      const snap = await col('days').get();
      const t = now();
      const live = snap.docs.filter(d => !(d.data() || {}).deleted);
      for (let i = 0; i < live.length; i += 400) {
        const b = db.batch();
        live.slice(i, i + 400).forEach(d => {
          const [date, device] = d.id.split('__');
          b.set(d.ref, { date, device, u: t, deleted: true, su: serverTime() });
        });
        await b.commit();
      }
    } catch (e) { setState('error', e.message || String(e)); }
  }

  // Delete everything this account has in the cloud, then the sign-in account itself.
  // This device keeps its own copy (Back up / Clear in Settings handle that).
  // ('robot' holds the laptop-written Claude Code status and 'limits' the cloud function's rate-limit
  // counters; the rules allow the owner to delete both, for this)
  const CLOUD_KINDS = ['tasks', 'journal', 'habits', 'sleep', 'plan', 'planning', 'days', 'meta', 'devices', 'live', 'relay', 'push', 'robot', 'limits', 'calfeed', 'widget'];
  async function deleteCloudData() {
    if (!user) return;
    if (!confirm('Delete all your Pomegranate data from the cloud and remove your sign-in?\n\n' +
      'Your other devices will stop syncing. What\'s saved on this device stays here (use Back up first if you want a copy). This can\'t be undone.')) return;
    const u = user;
    setState('syncing');
    try {
      clearTimeout(flushTimer); flushTimer = null;
      clearTimeout(retryTimer); retryTimer = null;
      unsubs.forEach(f => f()); unsubs = [];   // stop listening first, so the deletions don't touch this device
      forgetDelta();   // if this fails and syncing resumes, it starts with a full read
      if (typeof Push !== 'undefined') await Push.forget();
      if (typeof ClaudeStatus !== 'undefined') ClaudeStatus.onAuth(null, null);   // stop reading the robot doc
      for (const kind of CLOUD_KINDS) {
        if (kind === 'planning' && planningOff) continue;   // never got there
        if (kind === 'widget' && PhoneWidget.off) continue;   // same
        const snap = await db.collection(`users/${u.uid}/${kind}`).get();
        const refs = snap.docs.map(d => d.ref);
        for (let i = 0; i < refs.length; i += 400) {
          const b = db.batch();
          refs.slice(i, i + 400).forEach(r => b.delete(r));
          await b.commit();
        }
      }
      write(LS.enabled, false);
      try { await u.delete(); }
      catch (e) {
        // Google asks you to sign in again before an account can be removed
        if (e.code !== 'auth/requires-recent-login') throw e;
        await u.reauthenticateWithPopup(new fb.auth.GoogleAuthProvider());
        await u.delete();
      }
      toast('Your cloud data and sign-in were deleted');
    } catch (e) {
      setState('error', 'Delete failed: ' + (e.message || e.code || e));
      if (user) onSignedIn(user);   // still signed in: resume syncing
    }
  }

  // ---------------------------------------------------------------- status + menu
  function setState(s, msg) { state = s; lastError = msg || ''; renderSyncPanel(); }

  function renderSyncPanel() {
    const box = document.getElementById('syncPanel');
    const dot = document.getElementById('syncDot');
    if (dot) { dot.className = 'sync-dot ' + (user ? state : 'off'); dot.hidden = !user; }
    if (!box) return;
    box.textContent = '';
    if (!user) {
      box.append(el('p', 'sync-note', 'Sign in to keep your tasks, journal and study history in sync on all your devices.'));
      const b = el('button', 'primary small sync-signin', 'Sign in with Google');
      b.type = 'button';
      b.addEventListener('click', signIn);
      box.append(b);
      const legal = el('p', 'sync-note', 'By signing in you agree to the ');
      const terms = el('a', null, 'Terms'); terms.href = 'terms.html'; terms.target = '_blank'; terms.rel = 'noopener';
      const priv = el('a', null, 'Privacy policy'); priv.href = 'privacy.html'; priv.target = '_blank'; priv.rel = 'noopener';
      legal.append(terms, ' and ', priv, '. Your data is stored with Google Firebase.');
      box.append(legal);
      if (state === 'error' && lastError) box.append(el('p', 'sync-note sync-err', lastError));
      return;
    }
    const who = el('div', 'sync-who');
    who.append(el('b', null, user.email || user.displayName || 'Signed in'));
    box.append(who);
    const status = {
      syncing: 'Syncing…',
      synced: lastSynced ? `✓ Synced ${new Date(lastSynced).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '✓ Up to date',
      error: `${lastError || 'Sync problem'} · will retry`,
      off: '',
    }[state] || '';
    box.append(el('p', 'sync-note' + (state === 'error' ? ' sync-err' : ''), status));
    box.append(el('p', 'sync-note', `This device: ${deviceName}`));
    const row = el('div', 'sync-row');
    const now_ = el('button', 'small', 'Sync now'); now_.type = 'button'; now_.addEventListener('click', () => { queueAll(); flush(); });
    const out = el('button', 'small', 'Sign out'); out.type = 'button'; out.addEventListener('click', signOut);
    row.append(now_, out);
    box.append(row);
    const cal = el('button', 'small', 'Apple Calendar…'); cal.type = 'button'; cal.addEventListener('click', openCalendarLink);
    row.append(cal);
    box.append(robotIds(user.uid));
    box.append(PhoneWidget.box(FIREBASE_CONFIG.projectId, copyButton, renderSyncPanel));
    const del = el('button', 'small danger sync-delete', 'Delete my cloud data');
    del.type = 'button';
    del.addEventListener('click', deleteCloudData);
    box.append(del);
  }
  // A copy button for value; if the clipboard is blocked it selects textEl so Ctrl+C works
  function copyButton(label, value, textEl) {
    const copy = el('button', 'small', 'Copy');
    copy.type = 'button';
    copy.setAttribute('aria-label', `Copy ${label.toLowerCase()}`);
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(value); copy.textContent = 'Copied'; }
      catch (e) {
        const r = document.createRange(); r.selectNodeContents(textEl);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        copy.textContent = 'Press Ctrl+C';
      }
      setTimeout(() => { copy.textContent = 'Copy'; }, 1500);
    });
    return copy;
  }

  // ---------------------------------------------------------------- calendar feed
  // A private link that Apple Calendar (or Google/Outlook) subscribes to, read-only. Served by the
  // calendarFeed cloud function (cloud/functions/index.js), which checks the link's key against
  // users/{uid}/calfeed/key: { key, created, show }. show lists what to include (missing = all).
  // Opened from the Calendar page, More on a phone, and Settings (openCalendarLink).
  const FEED_URL = `https://us-central1-${FIREBASE_CONFIG.projectId}.cloudfunctions.net/calendarFeed`;
  const FEED_KINDS = [
    ['tasks', 'Tasks', 'Open tasks, on their due dates'],
    ['plan', 'Plan your day', 'Your time blocks, at their times'],
    ['projects', 'Project dates', 'Dated steps and finish dates from Planning'],
    ['terms', 'Term dates', 'Start and end dates you set in Planning'],
  ];
  const IS_APPLE = /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
  let feedDlg = null, feedBusy = false;
  let feed = { uid: null };   // { uid, state: 'loading' | 'error' | 'ready', live, key, show }  key: null = no link made
  function newFeedKey() {
    const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = crypto.getRandomValues(new Uint8Array(40));
    return Array.from(bytes, b => abc[b % 62]).join('');   // 248 of 256 values map evenly: fine for a link key
  }
  const feedDoc = uid => db.doc(`users/${uid}/calfeed/key`);
  const feedLink = () => `${FEED_URL}?u=${encodeURIComponent(feed.uid)}&k=${feed.key}`;
  // Is the function deployed? Without it the link leads nowhere, so none is handed out.
  const feedLive = () => fetch(FEED_URL + '?check=1', { cache: 'no-store' }).then(r => r.status === 204, () => false);

  async function loadFeed() {
    const f = feed = { uid: user.uid, state: 'loading' };
    paintFeed();
    try {
      const [live, s] = await Promise.all([feedLive(), feedDoc(f.uid).get()]);
      const d = s.exists ? s.data() : {};
      Object.assign(f, { state: 'ready', live, key: d.key || null, show: Array.isArray(d.show) ? d.show : FEED_KINDS.map(k => k[0]) });
    } catch (e) { f.state = 'error'; f.error = e.message || e.code; }
    if (feed === f) paintFeed();
  }
  // change: { key } for a new link, { key: null } to turn it off, { show } to change what's in it
  async function saveFeed(change) {
    if (feedBusy) return false;
    const f = feed, next = { key: f.key, show: f.show, ...change };
    feedBusy = true; paintFeed();
    let ok = false;
    try {
      if (next.key) await feedDoc(f.uid).set({ key: next.key, created: Date.now(), show: next.show });
      else if (f.key) await feedDoc(f.uid).delete();
      Object.assign(f, next);
      ok = true;
    } catch (e) { toast('Could not change the calendar link: ' + (e.message || e.code)); }
    feedBusy = false;
    paintFeed();
    return ok;
  }

  function openCalendarLink() {
    if (feedDlg) return;
    const dlg = feedDlg = el('dialog', 'qa-dialog cf-dialog');
    dlg.setAttribute('aria-labelledby', 'cfTitle');
    dlg.addEventListener('close', () => { dlg.remove(); feedDlg = null; });
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    document.body.append(dlg);
    if (user) loadFeed(); else paintFeed();
    dlg.showModal();
    dlg.tabIndex = -1;
    dlg.focus();
  }
  function paintFeed() {
    const dlg = feedDlg;
    if (!dlg) return;
    const focused = dlg.contains(document.activeElement) && document.activeElement.dataset.cf;   // redrawing must not lose the keyboard's place
    dlg.textContent = '';
    const btn = (label, cls, fn) => { const b = el('button', cls, label); b.type = 'button'; b.disabled = feedBusy; b.dataset.cf = label; b.addEventListener('click', fn); return b; };
    const note = (text, cls) => el('p', 'cf-note' + (cls ? ' ' + cls : ''), text);
    const head = el('div', 'cf-head');
    const title = el('h3', null, 'Apple Calendar'); title.id = 'cfTitle';
    const x = btn('×', 'icon-btn bare', () => dlg.close()); x.setAttribute('aria-label', 'Close');
    head.append(title, x);
    dlg.append(head, note('See your Pomegranate dates in the Calendar app, next to your classes. They are read-only there: change things here.'));
    paintFeedBody(dlg, btn, note);
    if (focused) { const b = [...dlg.querySelectorAll('[data-cf]')].find(n => n.dataset.cf === focused); if (b) b.focus(); }
  }
  function paintFeedBody(dlg, btn, note) {
    if (!user) {
      dlg.append(note('Sign in first, so the calendar can read your synced tasks.'), btn('Sign in with Google', 'primary cf-main', () => { dlg.close(); signIn(); }));
      return;
    }
    if (feed.uid !== user.uid || feed.state === 'loading') { dlg.append(note('Loading…')); return; }
    if (feed.state === 'error') { dlg.append(note('Could not load your calendar link: ' + feed.error, 'sync-err'), btn('Try again', 'small', loadFeed)); return; }
    if (!feed.live) {
      dlg.append(note(navigator.onLine === false ? 'You are offline. Connect to the internet to set this up.'
        : 'The calendar link isn’t switched on yet, or it can’t be reached right now.', 'cf-off'), btn('Try again', 'small', loadFeed));
      if (feed.key) dlg.append(btn('Turn off my link', 'small cf-gap', () => saveFeed({ key: null })));
      return;
    }

    const pick = el('fieldset', 'cf-pick');
    pick.append(el('legend', null, 'What to show'));
    FEED_KINDS.forEach(([id, name, about]) => {
      const row = el('label', 'cf-row');
      const box = el('input'); box.type = 'checkbox'; box.dataset.cf = id;
      box.checked = feed.show.includes(id);
      box.disabled = feedBusy || (box.checked && feed.show.length === 1);   // an empty calendar would look broken
      box.addEventListener('change', () => {
        const show = FEED_KINDS.map(k => k[0]).filter(k => (k === id ? box.checked : feed.show.includes(k)));
        if (feed.key) saveFeed({ show }); else { feed.show = show; paintFeed(); }
      });
      const text = el('span'); text.append(el('b', null, name), el('small', null, about));
      row.append(box, text);
      pick.append(row);
    });
    dlg.append(pick);

    const ready = async () => !!feed.key || saveFeed({ key: newFeedKey() });   // the link is made the first time it's needed
    const add = btn('Add to Apple Calendar', IS_APPLE ? 'primary cf-main' : 'cf-main', async () => { if (await ready()) location.href = feedLink().replace(/^https:/, 'webcal:'); });
    const copy = btn('Copy link', IS_APPLE ? 'cf-main' : 'primary cf-main', async () => {
      const fresh = !feed.key;   // iPhones only allow copying straight from a tap, and making the link takes a moment
      if (!await ready()) return;
      try { await navigator.clipboard.writeText(feedLink()); toast('Calendar link copied'); }
      catch (e) {
        if (fresh) toast('Your link is ready. Tap Copy link again');
        else { dlg.querySelector('details').open = true; toast('Copying is blocked here. Select the link under Link options'); }
      }
    });
    const main = el('div', 'cf-btns');
    if (IS_APPLE) main.append(add, copy); else main.append(copy);
    dlg.append(main);
    dlg.append(note(IS_APPLE ? 'Tap Add, then Subscribe. If nothing opens, copy the link, then in Calendar choose Add Subscription Calendar (iPhone) or File → New Calendar Subscription (Mac).'
      : 'On your iPhone, open Pomegranate → More → Apple Calendar and tap Add. Or paste this link into any calendar app that takes a subscription link.'));
    dlg.append(note('Apple checks for changes on its own schedule, often about once an hour and sometimes longer, so changes here don’t show up right away.'));

    if (feed.key) {
      const more = el('details', 'cf-more');
      more.append(el('summary', null, 'Link options'), el('code', null, feedLink()), note('Anyone with this link can see what’s ticked above, so keep it to yourself.'));
      const row = el('div', 'sync-row');
      row.append(
        btn('Reset link', 'small', () => { if (confirm('Make a new calendar link? The old one stops working, so you\'ll need to add the calendar again.')) saveFeed({ key: newFeedKey() }); }),
        btn('Turn off', 'small', () => { if (confirm('Turn off the calendar link? Calendars using it stop updating.')) saveFeed({ key: null }); }));
      more.append(row);
      dlg.append(more);
    }
  }

  // The values the laptop's Claude Code status script needs in its config.json
  let idsOpen = false;   // the panel redraws on every sync; keep this section open if it was
  function robotIds(uid) {
    const wrap = el('details', 'sync-ids');
    wrap.open = idsOpen;
    wrap.addEventListener('toggle', () => { idsOpen = wrap.open; });
    wrap.append(el('summary', null, 'Desk robot: Claude Code status'));
    wrap.append(el('p', 'sync-note', 'Put these in the laptop script\'s config.json. The app only reads this doc.'));
    [['Project id', FIREBASE_CONFIG.projectId], ['Doc path', `users/${uid}/robot/claude`], ['Your user id', uid]].forEach(([label, value]) => {
      const row = el('div', 'sync-id');
      const code = el('code', null, value);
      row.append(el('span', null, label), code, copyButton(label, value, code));
      wrap.append(row);
    });
    return wrap;
  }
  function queueAll() {
    ['tasks', 'journal', 'days', 'habits', 'sleep', 'plan'].forEach(k => queueLocalNewer(k));
    if (firstLoaded.planning) queueLocalNewer('planning');
  }

  // ---------------------------------------------------------------- start
  function start() {
    primePrev();
    pruneTombs();
    renderSyncPanel();
    if (read(LS.enabled, false)) loadSdk().catch(() => {});   // was signed in before
    window.addEventListener('online', () => {
      if (!user) return;
      if (retryTimer) listen();   // listeners failed while offline: don't wait out the backoff
      queueAll(); schedule(1000);
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
    window.addEventListener('pagehide', () => flush());
  }

  return {
    start, stamp, stampMeta, stampRecap, mergedDay, mergeClips, allDayKeys, clearDays, signIn, signOut, flush, deleteCloudData, restoreBackup, openCalendarLink,
    prefetch: () => loadSdk().catch(() => {}),
    _deltaFrom: deltaFrom,   // for sync-tests.html
    get signedIn() { return !!user; },
    get enabled() { return !!read(LS.enabled, false); },   // signed in, or will be once the SDK has loaded
    isDeleted: (kind, id) => !!(tomb[kind] && tomb[kind][id]),
    // nothing more to wait for: sync is off here, or the first download is in
    get settled() { return !read(LS.enabled, false) || (!!user && ['tasks', 'journal', 'days', 'meta', 'habits', 'sleep', 'plan'].every(k => firstLoaded[k])); },
    get deviceId() { return deviceId; },
    get deviceName() { return deviceName; },
  };
})();
