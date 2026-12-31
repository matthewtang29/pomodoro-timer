// ================================================================= START-UP
// Tabs, installable-app setup, and first render. Loaded last.

// No browser right-click menu in the app; text boxes keep theirs so copy and paste still work
document.addEventListener('contextmenu', e => {
  if (!e.target.closest('input, textarea, [contenteditable="true"]')) e.preventDefault();
});

const VIEWS = { today: 'todayView', timer: 'timerView', tasks: 'tasksView', calendar: 'calView', planning: 'planningView', journal: 'journalView', habits: 'habitsView', sleep: 'sleepView', chat: 'chatView', browse: 'browseView' };

function showTab(name) {
  if (!VIEWS[name]) name = 'timer';
  // the chat's AI runs on a computer, so a phone goes to Today instead
  if (name === 'chat' && $('chatView').hidden && window.matchMedia('(max-width: 720px)').matches) name = 'today';
  const moved = $(VIEWS[name]).hidden;
  for (const [key, id] of Object.entries(VIEWS)) $(id).hidden = key !== name;
  document.querySelectorAll('[data-tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
  editingId = null;
  if (name !== 'journal' && typeof flushJournal === 'function') flushJournal();   // keep unsaved journal text
  if (name !== 'journal' && typeof JournalVideo !== 'undefined') JournalVideo.stop('tab');   // and save a recording
  if (name === 'today') renderDashboard();   // dashboard.js
  if (name === 'tasks') { renderProjectLists(); renderTasks(); }
  if (name === 'calendar') renderCalendar();
  if (name === 'planning') renderPlanning();   // planning.js
  if (name === 'browse') renderSideNav();
  if (name === 'journal') renderJournal();
  if (name === 'habits') renderHabits();
  if (name === 'sleep') renderSleep();
  if (name === 'timer') renderTimerTask();
  if (name === 'chat') ChatPage.open();   // chatpage.js
  paintPhoneNav(name);   // mobile.js
  if (moved) window.scrollTo(0, 0);
  history.replaceState(null, '', name === 'timer' ? location.pathname + location.search : '#' + name);
}
// Redraw whatever page is open (after a restore, a goal change, or clearing history)
function refreshView() {
  const open = Object.entries(VIEWS).find(([, id]) => !$(id).hidden);
  showTab(open ? open[0] : 'timer');
}
document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
  // the Tasks button always goes back to all projects (a project in the sidebar picks one)
  if (b.dataset.tab === 'tasks' && projFilter) { projFilter = ''; qaFollowProject(); }
  showTab(b.dataset.tab);
}));

// Keyboard: arrow keys move between tabs when a tab has focus
$('tabTimer').parentElement.addEventListener('keydown', e => {
  const fwd = e.key === 'ArrowRight' || e.key === 'ArrowDown';
  if (!fwd && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') return;
  const tabs = [...document.querySelectorAll('.side-tabs [data-tab]')];
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  e.preventDefault();
  const next = tabs[(i + (fwd ? 1 : tabs.length - 1)) % tabs.length];
  next.focus();
  showTab(next.dataset.tab);
});

// Re-render at midnight-ish so "Today" stays correct if the app stays open
let lastDay = dayKey(Date.now());
setInterval(() => {
  const k = dayKey(Date.now());
  if (k !== lastDay) {
    lastDay = k;
    const open = Object.entries(VIEWS).find(([, id]) => !$(id).hidden);
    showTab(open ? open[0] : 'timer');
  }
}, 60000);

// ---------------------------------------------------------------- installable app (PWA)
const isInstalledApp = window.matchMedia('(display-mode: standalone)').matches ||
                       window.matchMedia('(display-mode: window-controls-overlay)').matches;

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const hadWorker = !!navigator.serviceWorker.controller;
  // updateViaCache: 'none' -> always check GitHub for a newer sw.js
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then(reg => reg.update())
    .catch(() => {});
  // A new version was just installed: offer to reload into it
  // (not automatic, so a running session isn't cut off)
  let offered = false;
  const offerReload = () => {
    if (offered) return;
    offered = true;
    // the small Ctrl+Space / Ctrl+0 windows: no message. They load it now if they're up and
    // idle (no half-typed task), or else the next time they're shown.
    if (IS_POPUP || IS_TIMER_POPUP) {
      updateReady = true;
      const typing = IS_POPUP && $('qaDialogInput').value.trim();
      if (!document.hidden && !typing) location.reload();
      return;
    }
    toast('A new version of the app is ready', 'Reload', () => location.reload());
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadWorker) offerReload(); });
  // the app opened from its saved copy and GitHub has a newer page
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'app-updated') offerReload(); });
}

// The Ctrl+0 timer window changes size (the hotkey helper resizes it): shrunk to its digits
// during a session, full and a little bigger while the mouse is over it. Narrow means the
// digits-only layout; otherwise everything is scaled to the window, so all of it grows.
// 222 x 76 matches WINDOWS in hotkeys/quickadd-hotkey.pyw.
if (IS_TIMER_POPUP) {
  const fitTimer = () => {
    const root = document.documentElement;
    root.classList.toggle('mt-compact', innerWidth < 190);
    root.style.setProperty('--popup-scale', String(Math.min(innerWidth / 222, innerHeight / 76)));
  };
  window.addEventListener('resize', fitTimer);
  fitTimer();
}

// The small hotkey windows are opened once and then only shown and hidden, so they'd never
// see an update after the first load: ask GitHub again each time one is shown (at most once
// a minute). A newer version installs, and offerReload above loads it.
let lastUpdateCheck = Date.now();
function checkAppUpdate() {
  if (!('serviceWorker' in navigator) || Date.now() - lastUpdateCheck < 60000) return;
  lastUpdateCheck = Date.now();
  navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
}

let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installPrompt = e;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $('installBtn').hidden = true;
});
window.addEventListener('appinstalled', () => { $('installBtn').hidden = true; toast('Installed! Open Pomegranate from your Start menu or taskbar.'); });

// ---------------------------------------------------------------- one window at a time
// The first window holds a browser lock for as long as it's open. A window opened while
// it's held (a second click on the icon, a hotkey, a shortcut) passes what it was opened
// for (start a session, add a task, a tab) to the open window and closes itself. If the
// browser won't let it close (a normal tab), it says so and offers to take over instead.
// The manifest's launch_handler does the same job inside Chrome when it applies; this is
// the backup for launches it doesn't cover.
const SingleWindow = (() => {
  const LOCK = 'pomegranate-window';
  const TAKE = 'pomegranate-take-over';
  const channel = 'BroadcastChannel' in window ? new BroadcastChannel(LOCK) : null;
  const forever = () => new Promise(() => {});

  function hold(steal) {
    let held = false;
    return navigator.locks.request(LOCK, steal ? { steal: true } : { ifAvailable: true }, lock => {
      if (!lock) { handOff(); return; }   // another window has it
      held = true;
      if (channel) channel.onmessage = e => onLaunch(e.data);
      startServices();
      handleLaunchAction();
      runPendingTimerCommand();   // a Start pressed in the Ctrl+0 mini timer before this window opened
      return forever();   // keep the lock until this window closes
    }).catch(() => {
      // the lock itself failed: run as if this browser had no locks
      if (!held) { startServices(); handleLaunchAction(); return; }
      // taken over by another window: stop saving at once, then reload, which starts nothing
      // (no timer, sync or board) and closes this window if the browser allows it
      appInert = true;
      location.reload();
    });
  }

  // this is the open window: do what the new one was opened for
  function onLaunch(msg) {
    if (msg && msg.type === 'add-task' && msg.fields && typeof msg.fields.title === 'string') {   // from the Ctrl+Space window
      const t = addTask(msg.fields);
      channel.postMessage({ type: 'task-added', ref: msg.ref });
      toast(`Added “${t.title}” · ${fmtDue(t.due)}`, 'View', () => showTab('tasks'));
      return;
    }
    if (msg && msg.type === 'timer-cmd') {   // a button in the Ctrl+0 mini timer (minitimer.js)
      if (runTimerCommand(msg.cmd)) channel.postMessage({ type: 'timer-done', ref: msg.ref });
      return;
    }
    if (!msg || msg.type !== 'launch') return;
    try { window.focus(); } catch (e) {}
    if (msg.action) runLaunchAction(msg.action, 0);
    else if (msg.tab) showTab(msg.tab);
  }

  // this is the extra window: hand over and close
  function handOff() {
    appInert = true;
    const tab = (location.hash || '').slice(1);
    if (channel) channel.postMessage({ type: 'launch', action: launchAction || '', tab: VIEWS[tab] ? tab : '' });
    window.close();
    setTimeout(() => showBlocked('Pomegranate is already open in another window.'), 300);   // still here: closing wasn't allowed
  }

  function showBlocked(text) {
    appInert = true;
    if (document.getElementById('dupOverlay')) return;
    const box = el('div', 'dup-overlay');
    box.id = 'dupOverlay';
    box.setAttribute('role', 'alertdialog');
    box.setAttribute('aria-modal', 'true');
    const card = el('div', 'dup-card box pad');
    card.append(el('h2', null, text), el('p', 'sync-note', 'Use that window, or switch to this one. The other window will close.'));
    const use = el('button', 'primary', 'Use this window');
    use.type = 'button';
    use.addEventListener('click', () => {
      try { sessionStorage.setItem(TAKE, '1'); } catch (e) {}
      location.reload();   // reload so this window starts from the latest saved data
    });
    card.append(use);
    box.append(card);
    document.body.append(box);
    use.focus();
  }

  function start() {
    if (!navigator.locks) { startServices(); handleLaunchAction(); return; }   // very old browser: no check
    let steal = false;
    try { steal = sessionStorage.getItem(TAKE) === '1'; sessionStorage.removeItem(TAKE); } catch (e) {}
    hold(steal);
  }
  return { start };
})();

// The timer, cloud sync and the board connection run only in the window that holds the lock
// above, so a second copy never ticks, syncs, uploads or saves anything.
let servicesStarted = false;
function startServices() {
  if (servicesStarted) return;
  servicesStarted = true;
  LocalTimer.start();   // the timer (always, unless BOARD_RUNS_TIMER in app.js hands it to the board)
  Sync.start();         // reconnects cloud sync if you signed in before
  TimelineMove.start(); // old timeline goals go to Planning, once (after Sync: it has to know what changed)
  // The installed app reconnects to the timer it used last time, without the port picker
  if (isInstalledApp && 'serial' in navigator) {
    navigator.serial.getPorts().then(ports => {
      if (ports.length === 1 && !port) connect(ports[0]);
    }).catch(() => {});
  }
}

// ---------------------------------------------------------------- first render
if (IS_POPUP) {
  // the Ctrl+Space window: just the quick-add box, no timer, sync or one-window check
  startPopup();
} else if (IS_TIMER_POPUP) {
  // the Ctrl+0 window: shows the app window's timer and sends it button presses
  MiniTimer.init();
} else {
  // no board link in this browser (every phone): leave the board out instead of saying so
  if (!('serial' in navigator)) document.querySelector('.device').hidden = true;
  loadSettings();
  updateTotalHint();
  qaDefaults();
  renderProjectLists();
  render();
  Notify.start();       // timer-finished alerts (settings in the ⚙ menu)
  Push.start();         // alerts while the app is closed (needs sign-in)
  showTab((location.hash || '').slice(1) || 'timer');
  SingleWindow.start();  // only one Pomegranate window at a time; starts the timer and sync; runs a shortcut's action
}

// No pinch zoom on iPhone: Safari ignores user-scalable=no in the viewport tag, so stop its
// pinch gesture here (double-tap zoom is already off via touch-action in style.css).
['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
