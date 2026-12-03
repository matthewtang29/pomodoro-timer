// ================================================================= MINI TIMER (Ctrl+0)
// ./?popup=timer is a small always-on-top window of its own, shown and hidden by the global
// Ctrl+0 hotkey (hotkeys/quickadd-hotkey.pyw keeps it above other windows). Before a session:
// pick Classic / Deep / Exam and press Start. During one: alarm-clock digits, Pause, Exit.
//
// The timer itself runs in the app window (LocalTimer). This window only shows it, from the
// state LocalTimer saves in localStorage, and sends button presses to the app window. With
// no app window open, it leaves the press in localStorage and asks the hotkey to open the
// app (minimised), which then carries it out (runPendingTimerCommand below).
//
// The app-window side (runTimerCommand, runPendingTimerCommand) is at the bottom.

const IS_TIMER_POPUP = document.documentElement.classList.contains('popup-timer');
const PENDING_TIMER_KEY = 'pomegranate-pending-timer';
const TIMER_CMD = /^(AUTO|PAUSE|RESUME|EXIT|YES|NO|START (\d+) (\d+) (\d+))$/;

const MiniTimer = (() => {
  const TITLE = 'Timer · Pomegranate';
  const KEEP = new URLSearchParams(location.search).get('keep') === '1';
  const LOADED = Date.now();
  const STATE_KEY = 'pomodoro-local-timer';   // saved by LocalTimer (localtimer.js)
  const MODE_KEY = 'pomegranate-mini-mode';
  const PRESETS = { classic: [25, 5, 4], deep: [50, 10, 3], exam: [150, 30, 2] };   // same as the Timer page
  const IN_SESSION = ['GETREADY', 'FOCUS', 'REST', 'PAUSED', 'FOCUS_DONE', 'CHECKPOINT', 'CONTINUE'];

  let mode = 'classic';
  let note = '', noteUntil = 0;
  let busy = false;

  function customSettings() {
    try {
      const s = JSON.parse(localStorage.getItem('pomodoro-settings'));
      if (s && s.focus && s.brk && s.cycles) return [+s.focus, +s.brk, +s.cycles];
    } catch (e) {}
    return [25, 5, 4];
  }
  const modeSettings = m => PRESETS[m] || customSettings();

  function savedState() {
    try {
      const d = JSON.parse(localStorage.getItem(STATE_KEY));
      if (d && IN_SESSION.includes(d.st) && Date.now() - d.savedAt < 12 * 3600e3) return d;
    } catch (e) {}
    return null;
  }

  // Where the session is now. LocalTimer saves at each change, but a minimised app window
  // may only check the clock once a minute, so step through what's due the same way it does.
  function project(s, now) {
    s = { ...s };
    for (let i = 0; i < 50; i++) {
      if (s.st === 'GETREADY' && now >= s.phaseEnd) { s.st = 'FOCUS'; s.phaseEnd += s.focus * 60000; }
      else if (s.st === 'FOCUS' && now >= s.phaseEnd) {
        if (!s.auto && s.cycle >= s.cycles) return null;   // finished
        s.st = 'REST'; s.phaseEnd += 2000 + s.brk * 60000;
      }
      else if (s.st === 'FOCUS_DONE' && now >= s.screenEnd) { s.st = 'REST'; s.phaseEnd = s.screenEnd + s.brk * 60000; }
      else if (s.st === 'REST' && now >= s.phaseEnd) {
        if (s.auto) { s.st = 'CONTINUE'; return s; }
        s.st = 'GETREADY'; s.cycle++; s.phaseEnd += 1500 + 6000;
      }
      else if (s.st === 'CHECKPOINT' && now >= s.screenEnd) {
        if (s.auto) { s.st = 'CONTINUE'; return s; }
        s.st = 'GETREADY'; s.cycle++; s.phaseEnd = s.screenEnd + 6000;
      }
      else return s;
    }
    return s;
  }

  function secsLeft(s, now) {
    if (s.st === 'PAUSED') return Math.ceil(s.pausedLeft / 1000);
    if (s.st === 'GETREADY') return Math.max(0, Math.floor((s.phaseEnd - now) / 1000));
    if (s.st === 'FOCUS' || s.st === 'REST') return Math.max(0, Math.ceil((s.phaseEnd - now) / 1000));
    return 0;
  }

  function phaseText(s) {
    const cyc = s.auto ? ` ${s.cycle}` : ` ${s.cycle}/${s.cycles}`;
    if (s.st === 'GETREADY') return 'Get ready';
    if (s.st === 'FOCUS') return 'Focus' + cyc;
    if (s.st === 'REST' || s.st === 'FOCUS_DONE') return 'Break' + cyc;
    if (s.st === 'PAUSED') return 'Paused · ' + (s.pausedFrom === 'REST' ? 'break' : 'focus');
    if (s.st === 'CONTINUE') return 'Cycle done. Keep going?';
    return 'Break over';
  }

  // "d FOCUS 1796... 0 0 25 5 1 4 0": theme, then what project() needs (quickadd-hotkey.pyw reads it)
  function sessionTag(s) {
    const t = document.documentElement.dataset.theme;
    const dark = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    const n = v => Math.round(+v || 0);
    return [dark ? 'd' : 'l', s.st, n(s.phaseEnd), n(s.pausedLeft), n(s.screenEnd), n(s.focus), n(s.brk),
            n(s.cycle), n(s.cycles), s.auto ? 1 : 0].join(' ');
  }

  function render() {
    const now = Date.now();
    const raw = savedState();
    const s = raw && project(raw, now);
    const running = !!s;
    $('mtModes').hidden = running;
    $('mtClock').hidden = !running;
    $('miniTimer').dataset.phase = !s ? 'idle' : s.st === 'PAUSED' ? 'paused' : (s.st === 'REST' || s.st === 'FOCUS_DONE') ? 'rest' : 'focus';

    if (running) {
      $('mtPhase').textContent = phaseText(s);
      const secs = secsLeft(s, now);
      setSegClock($('mtTime'), s.st === 'GETREADY' ? String(secs) : fmtClock(secs));
      const total = s.st === 'GETREADY' ? 6
        : s.st === 'FOCUS' || (s.st === 'PAUSED' && s.pausedFrom === 'FOCUS') ? s.focus * 60
        : s.st === 'REST' || s.st === 'PAUSED' ? s.brk * 60 : 0;
      $('mtBar').style.transform = `scaleX(${total ? Math.max(0, Math.min(1, secs / total)) : 0})`;
    } else {
      document.querySelectorAll('#mtModes [data-mode]').forEach(btn => btn.setAttribute('aria-checked', String(btn.dataset.mode === mode)));
    }

    // During a session (except "Keep going?", which needs its buttons) the hotkey helper hides
    // this window and draws just the digits itself, smaller than Chrome allows a window to be,
    // until you point at them. The title tells it the session as saved, and it counts down on
    // its own: a hidden page only gets to run about once a minute.
    const title = running && s.st !== 'CONTINUE' ? `${TITLE} (mini ${sessionTag(raw)})` : TITLE;
    if (document.title !== title && (document.title === TITLE || document.title.startsWith(TITLE + ' (mini'))) document.title = title;

    const cont = running && s.st === 'CONTINUE';
    const paused = running && s.st === 'PAUSED';
    $('mtStart').textContent = cont ? 'Next' : 'Start';
    $('mtStart').disabled = busy || (running && !cont);
    $('mtPause').textContent = paused ? 'Resume' : 'Pause';
    $('mtPause').disabled = busy || !(paused || (running && (s.st === 'FOCUS' || s.st === 'REST')));
    $('mtExit').textContent = cont ? 'Finish' : 'Exit';
    $('mtExit').disabled = busy || !running;

    if (note && now > noteUntil) note = '';
    $('mtNote').textContent = note;
    $('mtNote').hidden = !note;
  }

  function say(text, ms) { note = text; noteUntil = Date.now() + (ms || 4000); render(); }

  // Ask the app window to do it; true once it says it did
  function handToApp(cmd) {
    if (!('BroadcastChannel' in window)) return Promise.resolve(false);
    const ch = new BroadcastChannel(WINDOW_LOCK);
    const ref = newId();
    return new Promise(resolve => {
      const done = ok => { clearTimeout(timer); ch.close(); resolve(ok); };
      const timer = setTimeout(() => done(false), 2000);
      ch.onmessage = e => { if (e.data && e.data.type === 'timer-done' && e.data.ref === ref) done(true); };
      ch.postMessage({ type: 'timer-cmd', ref, cmd });
    });
  }

  // Changing the title tells the hotkey something: " (hide)" hide this window, " (open)" open the app
  function signal(what) {
    if (!KEEP && what === 'hide') { window.close(); return; }
    if (document.title !== TITLE) document.title = TITLE;
    setTimeout(() => {
      document.title = `${TITLE} (${what})`;
      if (what === 'open') setTimeout(() => { document.title = TITLE; }, 500);
    }, 0);
  }

  async function command(cmd) {
    if (busy) return;
    busy = true;
    render();
    if (await appWindowOpen()) {
      const ok = await handToApp(cmd);
      busy = false;
      if (!ok) say("Pomegranate didn't answer. Try again.");
      else render();
      return;
    }
    // no app window: leave it for the app, and ask the hotkey to open the app
    safeSetItem(PENDING_TIMER_KEY, JSON.stringify({ cmd, at: Date.now() }));
    busy = false;
    say('Opening Pomegranate…', 15000);
    signal('open');
  }

  function start() {
    const s = savedState() && project(savedState(), Date.now());
    if (s && s.st === 'CONTINUE') { command('YES'); return; }
    const [f, b, c] = modeSettings(mode);
    command(`START ${f} ${b} ${c}`);
  }
  function pause() {
    const s = savedState() && project(savedState(), Date.now());
    if (s) command(s.st === 'PAUSED' ? 'RESUME' : 'PAUSE');
  }
  function exit() {
    const s = savedState() && project(savedState(), Date.now());
    if (s) command(s.st === 'CONTINUE' ? 'NO' : 'EXIT');
  }

  // The app window was closed: close this one too. Only when it goes from open to closed
  // (so Ctrl+0 still shows it with the app closed, to start a session), and only after two
  // checks in a row, so the app reloading for an update doesn't count.
  let appWasOpen = false, appMissing = 0;
  async function followApp() {
    if (document.hidden) return;
    const open = await appWindowOpen();
    if (open) { appWasOpen = true; appMissing = 0; return; }
    if (appWasOpen && ++appMissing >= 2) { appWasOpen = false; appMissing = 0; signal('hide'); }
  }

  // shown again by the hotkey
  function shown() {
    if (KEEP && (updateReady || Date.now() - LOADED > 6 * 3600e3) && !busy) { location.reload(); return; }   // pick up app updates
    document.title = TITLE;
    if (typeof checkAppUpdate === 'function') checkAppUpdate();
    if (!document.hidden) { appWasOpen = false; appMissing = 0; }   // an app closed while this was hidden doesn't count
    render();
  }

  function init() {
    try { if (PRESETS[localStorage.getItem(MODE_KEY)]) mode = localStorage.getItem(MODE_KEY); } catch (e) {}
    $('miniTimer').hidden = false;
    blockZoom();
    matchFrameColour();
    document.querySelectorAll('#mtModes [data-mode]').forEach(btn => btn.addEventListener('click', () => {
      mode = btn.dataset.mode;
      safeSetItem(MODE_KEY, mode);
      render();
    }));
    $('mtStart').addEventListener('click', start);
    $('mtPause').addEventListener('click', pause);
    $('mtExit').addEventListener('click', exit);
    document.addEventListener('keydown', e => {
      // only Ctrl+0 closes it (normally the hotkey takes the key first and hides the window)
      if (e.ctrlKey && (e.code === 'Digit0' || e.code === 'Numpad0')) { e.preventDefault(); signal('hide'); }
      else if (e.code === 'Space' && e.target.tagName !== 'BUTTON') { e.preventDefault(); pause(); }
      else if (e.key === 'Enter' && e.target.tagName !== 'BUTTON' && !$('mtStart').disabled) start();
    });
    // the app window saved a change (started, paused, next phase…)
    window.addEventListener('storage', e => {
      if (e.key === STATE_KEY || e.key === 'pomodoro-settings') {
        if (e.key === STATE_KEY && savedState() && note === 'Opening Pomegranate…') note = '';
        render();
      }
    });
    window.addEventListener('focus', shown);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) shown(); });
    setInterval(render, 250);
    setInterval(followApp, 1500);
    render();
  }

  return { init };
})();

// ---------------------------------------------------------------- app-window side
// A press from the mini timer (over the window channel, see SingleWindow in main.js)
function runTimerCommand(cmd) {
  const m = typeof cmd === 'string' && cmd.match(TIMER_CMD);
  if (!m) return false;
  if (m[2]) {   // START: use the same settings in the app, so its preset shows as picked
    inputs.focus.value = m[2]; inputs.brk.value = m[3]; inputs.cycles.value = m[4];
    customOpen = false;
    saveSettings();
  }
  if ((m[2] || cmd === 'AUTO') && status && !IDLE.includes(status.state)) { toast('A session is already running'); return true; }
  askNotificationPermission();
  send(cmd);
  return true;
}

// A press left by the mini timer while no app window was open (it then had this one opened)
function runPendingTimerCommand() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(PENDING_TIMER_KEY)); localStorage.removeItem(PENDING_TIMER_KEY); } catch (e) {}
  if (p && typeof p.cmd === 'string' && Date.now() - p.at < 60000) setTimeout(() => runTimerCommand(p.cmd), 600);
}
