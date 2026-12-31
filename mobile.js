// ================================================================= PHONE LAYOUT
// On a phone the sidebar is replaced by a bar along the bottom, a round + button and a More
// page that holds everything else (style.css shows them at 720px and under).
// Also the task sheet: tapping a task opens it in a card from the bottom (a dialog on a computer).

const BAR_TABS = ['today', 'calendar', 'journal', 'habits'];
const BROWSE_TABS = ['tasks', 'timer', 'planning', 'sleep'];

(() => {
  const icon = name => document.querySelector(`.side-tabs [data-tab="${name}"] svg`).cloneNode(true);
  const label = name => document.querySelector(`.side-tabs [data-tab="${name}"] span`).textContent;
  const bar = $('mBar');
  BAR_TABS.slice().reverse().forEach(name => {
    const b = el('button');
    b.type = 'button';
    b.dataset.tab = name;
    b.append(icon(name), el('span', null, label(name)));
    bar.prepend(b);
  });
  const list = $('browseList');
  BROWSE_TABS.forEach(name => {
    const b = el('button', 'br-row');
    b.type = 'button';
    b.append(icon(name), el('span', null, label(name)));
    b.addEventListener('click', () => {
      // Tasks starts from every open task: not the last project, or the Completed list this page also opens
      if (name === 'tasks') {
        if (projFilter) { projFilter = ''; qaFollowProject(); }
        if (taskView === 'done') setTaskView('all');
      }
      showTab(name);
    });
    list.append(b);
  });
  const done = el('button', 'br-row');
  done.type = 'button';
  done.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M8.5 12.2l2.4 2.4 4.6-5"/></svg>';
  done.append(el('span', null, 'Completed tasks'));
  done.addEventListener('click', () => { projFilter = ''; setTaskView('done'); showTab('tasks'); });
  list.append(done);
  const cal = el('button', 'br-row');
  cal.type = 'button';
  cal.append($('calLink').querySelector('svg').cloneNode(true), el('span', null, 'Apple Calendar'));
  cal.addEventListener('click', () => Sync.openCalendarLink());
  list.append(cal);
})();

$('mAdd').addEventListener('click', openQuickAdd);
$('sideAdd').addEventListener('click', openQuickAdd);
$('mBack').addEventListener('click', () => showTab('browse'));
$('browseSettings').addEventListener('click', () => $('themeBtn').click());

// called by showTab: which bottom button is lit, and the way back to More
function paintPhoneNav(name) {
  const inBrowse = !BAR_TABS.includes(name);
  $('mBrowse').setAttribute('aria-selected', String(inBrowse));
  $('mBack').hidden = !BROWSE_TABS.includes(name);
}

// ---------------------------------------------------------------- task sheet
let taskSheet = null;   // { id, dlg, subs }
function openTaskSheet(id) {
  const t = taskById(id);
  if (!t || taskSheet) return;
  const dlg = el('dialog', 'qa-dialog task-sheet');
  dlg.setAttribute('aria-label', `Task: ${t.title}`);
  const close = () => { if (dlg.open) dlg.close(); };
  const form = taskEditor(t, close, false);
  const tools = el('div', 'ts-tools');
  if (!t.done) {
    const focus = el('button', 'small', '▶ Start focus');
    focus.type = 'button';
    focus.addEventListener('click', () => { close(); setCurrentTask(id); showTab('timer'); });
    tools.append(focus);
  }
  const done = el('button', 'small', t.done ? 'Mark not done' : '✓ Complete');
  done.type = 'button';
  done.addEventListener('click', () => { close(); setTaskDone(id, !t.done); });
  tools.append(done);
  const subs = el('div', 'ts-subs');
  dlg.append(form, subs, tools);
  dlg.addEventListener('close', () => { dlg.remove(); taskSheet = null; refreshTaskViews(); });
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  document.body.append(dlg);
  taskSheet = { id, dlg, subs };
  paintTaskSheet();
  dlg.showModal();
  dlg.tabIndex = -1;
  dlg.focus();   // not the name box, which would bring the phone's keyboard up
}
function paintTaskSheet() {
  if (!taskSheet) return;
  const t = taskById(taskSheet.id);
  if (!t) { taskSheet.dlg.close(); return; }
  taskSheet.subs.textContent = '';
  taskSheet.subs.append(el('h4', null, 'Subtasks'), subtaskList(t));
}
