// ================================================================= KEYBOARD SHORTCUTS
//   Ctrl+Space  add a task from any tab (a small quick-add box; Esc closes it)
//   Ctrl+0      start a 25/5 session (auto mode), from any tab. With the Windows hotkey helper
//               running (hotkeys/quickadd-hotkey.pyw), Ctrl+0 instead shows / hides the small
//               always-on-top timer everywhere in Windows (minitimer.js)
//   Space       pause / resume (on the Timer tab, handled in app.js)
// The installed app also offers "Start 25/5 session" and "Add a task" when you
// right-click its taskbar icon (or long-press it on Android): see manifest.webmanifest
// and handleLaunchAction() below.

function startClassicSession() {
  if (!status) { toast("The timer isn't ready yet"); return; }
  if (!IDLE.includes(status.state)) { toast('A session is already running'); showTab('timer'); return; }
  showTab('timer');
  ensureAudio();
  askNotificationPermission();
  send('AUTO');
  toast('Started a 25/5 session');
}

// ---------------------------------------------------------------- quick-add box
// The project is a #tag typed in the task, else the Project box. The box starts on the project
// selected on the Tasks tab, if you're there.
function qaDialogProject(p) {
  return p.project || $('qaDialogProj').value.trim().replace(/^#+\s*/, '');
}

// Due, priority, difficulty and repeat: the controls under the box, unless typed in the text
let qdPicked = {};   // controls the person changed; the rest follow the text
DIFF_VALUES.forEach(v => $('qdDiff').append(new Option(DIFF_LABEL[v], v)));
[['', 'Never'], ...Object.entries(REPEAT_LABEL)].forEach(([v, l]) => $('qdRep').append(new Option(l, v)));
[['qdDue', 'due'], ['qdPri', 'priority'], ['qdDiff', 'difficulty'], ['qdRep', 'repeat']].forEach(([id, key]) => {
  $(id).addEventListener('change', () => {
    qdPicked[key] = key === 'priority' || key === 'difficulty' ? Number($(id).value) : $(id).value;
    quickAddPreview();
  });
});
function qaDialogFields() {
  const p = parseQuickAdd($('qaDialogInput').value);
  return {
    title: p.title, due: p.due || qdPicked.due || todayKey(), priority: p.priority || qdPicked.priority || 4,
    difficulty: p.difficulty || qdPicked.difficulty || 3, project: qaDialogProject(p), repeat: p.repeat || qdPicked.repeat || '',
  };
}

function fillProjectChoices() {
  const dl = $('qaDialogProjList');
  dl.textContent = '';
  projects().forEach(p => dl.append(new Option(p)));
}

function quickAddPreview() {
  const box = $('qaDialogPreview');
  box.textContent = '';
  const raw = $('qaDialogInput').value;
  // with nothing typed yet it still shows what a task gets by default (due today, low, medium)
  const p = qaDialogFields();
  const due = p.due;
  $('qdDue').value = p.due; $('qdPri').value = isHigh(p) ? '1' : '4'; $('qdDiff').value = String(p.difficulty); $('qdRep').value = p.repeat;
  if (raw.trim()) box.append(el('span', 'chip title', p.title ? `“${p.title}”` : 'Add a task name'));
  box.append(el('span', 'chip', 'Due ' + fmtDue(due)));
  if (p.repeat) box.append(el('span', 'chip', REPEAT_LABEL[p.repeat]));
  box.append(el('span', 'chip pri-chip ' + ((p.priority || 4) <= 2 ? 'hi' : 'lo'), priLabel(p.priority || 4)));
  const d = p.difficulty || 3;
  const dc = el('span', 'chip'); dc.append(diffDots(d), DIFF_LABEL[d]); box.append(dc);
  const proj = p.project;
  if (proj) box.append(el('span', 'chip', '# ' + proj));
}

function openQuickAdd() {
  const dlg = $('qaDialog');
  if (dlg.open) return;
  $('qaDialogInput').value = '';
  qdPicked = {};
  $('qaDialogProj').value = (!$('tasksView').hidden && projFilter) || '';
  fillProjectChoices();
  quickAddPreview();
  dlg.showModal();
  $('qaDialogInput').focus();
}

// Typing "#" suggests a project in faded grey after the cursor: the most used one that starts
// with what's typed after the #. Tab (or → at the end) fills it in.
const qaGhost = (() => {
  const input = $('qaDialogInput');
  const wrap = el('span', 'qa-ghost-wrap');
  input.replaceWith(wrap);
  const ghost = el('span', 'qa-ghost');
  ghost.setAttribute('aria-hidden', 'true');
  wrap.append(input, ghost);
  let rest = '', name = '', typedLen = 0;

  function suggestion() {
    const v = input.value;
    if (input.selectionStart !== v.length || input.selectionEnd !== v.length) return '';
    const m = v.match(/(?:^|\s)#([^#]*)$/);
    if (!m) return '';
    const typed = m[1].toLowerCase();
    if (typed.includes(' ') && !projects().some(p => p.toLowerCase().startsWith(typed))) return '';
    const uses = {};
    tasks.items.forEach(t => { if (t.project) uses[t.project] = (uses[t.project] || 0) + 1; });
    const best = projects()
      .filter(p => p.toLowerCase().startsWith(typed) && p.length > typed.length)
      .sort((a, b) => (uses[b] || 0) - (uses[a] || 0) || a.localeCompare(b))[0];
    name = best || '';
    typedLen = typed.length;
    return best ? best.slice(typed.length) : '';
  }

  function update() {
    rest = suggestion();
    ghost.textContent = '';
    const cs = getComputedStyle(input);   // line up exactly with the typed text
    ghost.style.font = cs.font;
    ghost.style.letterSpacing = cs.letterSpacing;
    ghost.style.paddingLeft = cs.paddingLeft;
    if (!rest || input.scrollWidth > input.clientWidth) { rest = ''; return; }
    ghost.append(el('span', 'qa-ghost-typed', input.value), rest);
  }

  function accept() {
    if (!rest) return false;
    input.value = input.value.slice(0, input.value.length - typedLen) + name + ' ';   // the name as it's spelled
    input.setSelectionRange(input.value.length, input.value.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  input.addEventListener('input', update);
  input.addEventListener('click', update);
  input.addEventListener('keyup', e => { if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') update(); });
  input.addEventListener('blur', () => { ghost.textContent = ''; rest = ''; });
  input.addEventListener('keydown', e => {
    const atEnd = input.selectionStart === input.value.length;
    if ((e.key === 'Tab' && !e.shiftKey) || (e.key === 'ArrowRight' && atEnd)) {
      if (accept()) e.preventDefault();
    }
  });
  return { update };
})();

$('qaDialogInput').addEventListener('input', quickAddPreview);
$('qaDialogProj').addEventListener('input', quickAddPreview);
$('qaDialogForm').addEventListener('submit', e => {
  e.preventDefault();
  const fields = qaDialogFields();
  if (!fields.title) { $('qaDialogInput').focus(); return; }
  if (IS_POPUP) { popupAdd(fields); return; }
  const t = addTask(fields);
  $('qaDialog').close();
  toast(`Added “${t.title}” · ${fmtDue(t.due)}`, 'View', () => showTab('tasks'));
});
$('qaDialogCancel').addEventListener('click', () => IS_POPUP ? closePopup() : $('qaDialog').close());

// ---------------------------------------------------------------- the Ctrl+Space window
// ./?popup=add is a small window of its own (opened by hotkeys/quickadd-hotkey.pyw, which
// holds Ctrl+Space for all of Windows). It shows only the quick-add box. With the app open,
// it hands the task to that window, which adds and syncs it as usual; with no window open,
// it saves to storage (addTaskToStorage) and the app uploads it next time it opens.
// With &keep=1 the hotkey keeps this window open but hidden between uses, so it can show it
// instantly. Here "closing" just adds " (hide)" to the title, which tells the hotkey to hide it.
const IS_POPUP = document.documentElement.classList.contains('popup');
const POPUP_KEEP = IS_POPUP && new URLSearchParams(location.search).get('keep') === '1';
const POPUP_TITLE = 'Add a task · Pomegranate';
const POPUP_LOADED = Date.now();
let updateReady = false;   // a new version was downloaded (main.js): the small windows load it when next shown
const WINDOW_LOCK = 'pomegranate-window';   // held by the open app window (main.js)

async function appWindowOpen() {
  try { return navigator.locks && (await navigator.locks.query()).held.some(l => l.name === WINDOW_LOCK); }
  catch (e) { return false; }
}

// Ask the open window to add it; true once it says it did
function handToAppWindow(fields) {
  if (!('BroadcastChannel' in window)) return Promise.resolve(false);
  const ch = new BroadcastChannel(WINDOW_LOCK);
  const ref = newId();
  return new Promise(resolve => {
    const done = ok => { clearTimeout(timer); ch.close(); resolve(ok); };
    const timer = setTimeout(() => done(false), 2000);
    ch.onmessage = e => { if (e.data && e.data.type === 'task-added' && e.data.ref === ref) done(true); };
    ch.postMessage({ type: 'add-task', ref, fields });
  });
}

let popupBusy = false;
async function popupAdd(fields) {
  if (popupBusy) return;
  popupBusy = true;
  let ok;
  if (await appWindowOpen()) ok = await handToAppWindow(fields);
  else { addTaskToStorage(fields); ok = true; }
  popupBusy = false;
  if (!ok) { toast("Pomegranate didn't answer. Try again, or add it in the app."); return; }
  if (!POPUP_KEEP) { closePopup(); return; }
  // the hotkey keeps this window up until Esc or Ctrl+Space, so get ready for the next one
  $('qaDialogInput').value = '';   // the Project box stays, for adding a few to one project
  quickAddPreview();
  toast(`Added “${fields.title}”`);
  $('qaDialogInput').focus();
}

function resetPopup() {
  $('qaDialogInput').value = '';
  $('qaDialogProj').value = '';
  quickAddPreview();
}

function closePopup() {
  if (!POPUP_KEEP) { window.close(); return; }
  resetPopup();
  // the hotkey reacts to the title changing, so make sure it does
  if (document.title !== POPUP_TITLE) document.title = POPUP_TITLE;
  setTimeout(() => { document.title = POPUP_TITLE + ' (hide)'; }, 0);
}

// shown again by the hotkey
function popupShown() {
  if (POPUP_KEEP && (updateReady || Date.now() - POPUP_LOADED > 6 * 3600e3)) { location.reload(); return; }   // pick up app updates
  document.title = POPUP_TITLE;
  if (typeof checkAppUpdate === 'function') checkAppUpdate();
  tasks = loadTasks();   // projects added since, here or in the app
  fillProjectChoices();
  $('qaDialogInput').focus();
}

// The small hotkey windows don't zoom (Ctrl + plus/minus, Ctrl + scroll wheel or a touchpad
// pinch): they're sized to fit their contents exactly.
function blockZoom() {
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && ['Equal', 'Minus', 'NumpadAdd', 'NumpadSubtract'].includes(e.code)) e.preventDefault();
  });
  document.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
}

// Chrome paints the blank strip at the top of the small windows (where its title bar was) in
// the page's theme colour: make that the page's own background, so the strip blends in.
function matchFrameColour() {
  const meta = document.querySelector('meta[name="theme-color"]');
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  if (meta && bg) meta.content = bg;
}

function startPopup() {
  blockZoom();
  matchFrameColour();
  resetPopup();
  fillProjectChoices();
  $('qaDialog').show();   // not modal: it fills the window
  $('qaDialogInput').focus();
  window.addEventListener('focus', popupShown);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) popupShown(); });
  // Esc, or Ctrl+Space if it reaches this window (normally the hotkey takes it first)
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' || (e.ctrlKey && e.code === 'Space')) { e.preventDefault(); closePopup(); }
  });
}
// click on the dimmed background closes it
$('qaDialog').addEventListener('click', e => { if (e.target === $('qaDialog')) $('qaDialog').close(); });

// ---------------------------------------------------------------- keys
document.addEventListener('keydown', e => {
  if (IS_POPUP || IS_TIMER_POPUP || !e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat) return;
  if (e.code === 'Space') {            // add a task (press again to close the box)
    e.preventDefault();
    if ($('qaDialog').open) $('qaDialog').close();
    else openQuickAdd();
  } else if (e.code === 'Digit0' || e.code === 'Numpad0') {   // start 25/5 (instead of the browser's zoom reset)
    e.preventDefault();
    if ($('qaDialog').open) $('qaDialog').close();
    startClassicSession();
  }
});

// ---------------------------------------------------------------- zooming
// Page zoom is left to the browser (Ctrl/⌘ + plus/minus, Ctrl/⌘ + scroll wheel, pinch on
// a phone) so people who need larger text can have it. Ctrl+0 is the one exception: it
// starts a 25/5 session above, so the browser's "reset zoom" is reached from its menu.

// ---------------------------------------------------------------- taskbar / home-screen shortcuts
// The app is opened as ./?do=focus or ./?do=add from the shortcut menu
function runLaunchAction(action, delay) {
  // give the timer a moment to report in when the app has just started
  // (a physical timer reconnects on launch); an open window can act right away
  setTimeout(() => {
    if (action === 'focus') startClassicSession();
    else if (action === 'add') openQuickAdd();
  }, delay);
}

const launchAction = new URLSearchParams(location.search).get('do');
function handleLaunchAction() {
  if (!launchAction) return;
  const params = new URLSearchParams(location.search);
  params.delete('do');
  const q = params.toString();
  history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
  runLaunchAction(launchAction, 600);
}

// When the app is already open, the manifest's launch_handler ("focus-existing") makes
// Chrome bring that window forward instead of opening a new one, and hands the
// shortcut's URL to it here.
if ('launchQueue' in window) {
  let first = true;
  window.launchQueue.setConsumer(params => {
    const wasFirst = first;
    first = false;
    if (wasFirst && launchAction) return;   // this window was opened by that launch: already handled
    if (!params.targetURL) return;
    const url = new URL(params.targetURL);
    const action = url.searchParams.get('do');
    if (action) runLaunchAction(action, wasFirst ? 600 : 0);
    else if (url.hash && !wasFirst) showTab(url.hash.slice(1));   // Tasks / Calendar / … from the app's menu
  });
}
