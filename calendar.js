// ================================================================= CALENDAR
// Two views: Month and Year (twelve small months).
// Month view: each day shows its day rating and productivity score as plain numbers and
// the tasks due that day. Every cell is the same size; starred days get a green outline.
// Clicking a day opens its details (all its tasks) below the grid.

let calMonth = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
let calSelected = dayKey(Date.now());
const CAL_TASKS = 3;   // task lines a cell has room for (style.css .cal-cell height)
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function tasksDueOn(k) {
  return sortTasks(tasks.items.filter(t => t.due === k));
}

// Which view the Calendar tab shows: 'month' (the day grid) or 'year' (twelve small months)
let calView = 'month';
try { const v = localStorage.getItem('pomodoro-calview'); if (['month', 'year'].includes(v)) calView = v; } catch (e) {}

function renderCalendar() {
  document.querySelectorAll('[data-calview]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.calview === calView)));
  const isMonth = calView === 'month';
  $('calGrid').hidden = !isMonth;
  $('calLegends').hidden = !isMonth;
  $('calDay').hidden = !isMonth;
  $('calYear').hidden = calView !== 'year';
  const unit = isMonth ? 'month' : 'year';
  $('calPrev').setAttribute('aria-label', `Previous ${unit}`);
  $('calNext').setAttribute('aria-label', `Next ${unit}`);
  if (calView === 'year') return renderCalYear();
  renderCalMonth();
}

function setCalView(v) {
  calView = v;
  try { localStorage.setItem('pomodoro-calview', v); } catch (e) {}
  renderCalendar();
}

// ----------------------------------------------------------------- year view
// Twelve small months in a 3-wide grid (Jan-Mar, Apr-Jun, ...). Today is a filled circle,
// starred days get a green ring, days with open tasks due get a dot. Clicking a day or a
// month name opens that month.
const DOW1 = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

function renderCalYear() {
  const y = calMonth.getFullYear();
  const today = dayKey(Date.now());
  const now = new Date();
  $('calTitle').textContent = String(y);
  const box = $('calYear');
  box.textContent = '';
  const dueDays = new Set(tasks.items.filter(t => t.due && !t.done).map(t => t.due));
  const keyDays = pnKeyDays();

  for (let m = 0; m < 12; m++) {
    const mon = el('section', 'cy-month');
    const cur = y === now.getFullYear() && m === now.getMonth();
    const name = el('button', 'cy-name' + (cur ? ' cur' : ''), MONTH_NAMES[m].slice(0, 3));
    name.type = 'button';
    name.setAttribute('aria-label', `Open ${MONTH_NAMES[m]} ${y}`);
    name.addEventListener('click', () => { calMonth = new Date(y, m, 1); setCalView('month'); });
    mon.append(name);

    const grid = el('div', 'cy-grid');
    DOW1.forEach(d => grid.append(el('span', 'cy-dow', d)));
    const lead = (new Date(y, m, 1).getDay() + 6) % 7;
    for (let i = 0; i < lead; i++) grid.append(el('span'));
    const days = new Date(y, m + 1, 0).getDate();
    for (let d = 1; d <= days; d++) {
      const date = new Date(y, m, d);
      const k = dayKey(date);
      const jx = typeof journalEntry === 'function' ? journalEntry(k) : null;
      const imp = typeof isImportant === 'function' && isImportant(jx);
      const key = keyDays.get(k);
      const b = el('button', 'cy-day' + (k === today ? ' today' : '') + (imp ? ' important' : '') + (key ? ' key' : '') + (dueDays.has(k) ? ' due' : ''), String(d));
      if (key) b.title = key.join(' · ');
      b.type = 'button';
      const label = [date.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })];
      if (key) label.push(`key date: ${key.join(', ')}`);
      if (imp) label.push('important day');
      if (dueDays.has(k)) label.push('tasks due');
      b.setAttribute('aria-label', label.join(', '));
      b.addEventListener('click', () => {
        calSelected = k;
        editingId = null;
        calMonth = new Date(y, m, 1);
        setCalView('month');
      });
      grid.append(b);
    }
    mon.append(grid);
    box.append(mon);
  }
  fitCalYear();
}

// Shrink the day circles until all twelve months fit between the header and the bottom
// of the window (and each month fits its column). Runs after render and on resize.
function fitCalYear() {
  const box = $('calYear');
  if (box.hidden || !box.firstChild) return;
  const cols = getComputedStyle(box).gridTemplateColumns.split(' ').length;
  if (cols < 4) { box.style.removeProperty('--cyd'); return; }   // phones: 2 or 1 across, scrolling is fine
  const colW = box.querySelector('.cy-grid').clientWidth;
  const room = window.innerHeight - box.getBoundingClientRect().top - 16;
  let d = Math.min(28, Math.floor(colW / 7));
  box.style.setProperty('--cyd', d + 'px');
  while (d > 12 && box.scrollHeight > room) {
    d -= 1;
    box.style.setProperty('--cyd', d + 'px');
  }
}
window.addEventListener('resize', () => { if (calView === 'year' && !$('calView').hidden) fitCalYear(); });

// ----------------------------------------------------------------- month view
function renderCalMonth() {
  const today = dayKey(Date.now());
  $('calTitle').textContent = `${MONTH_NAMES[calMonth.getMonth()]} ${calMonth.getFullYear()}`;
  const grid = $('calGrid');
  grid.textContent = '';
  DOW.forEach(d => grid.append(el('div', 'cal-dow', d)));
  const keyDays = pnKeyDays();

  // start on the Monday on/before the 1st; show whole weeks
  const start = new Date(calMonth);
  start.setDate(1 - ((calMonth.getDay() + 6) % 7));
  const last = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 0);
  const cells = Math.ceil((((calMonth.getDay() + 6) % 7) + last.getDate()) / 7) * 7;

  for (let i = 0; i < cells; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const k = dayKey(d);
    const inMonth = d.getMonth() === calMonth.getMonth();
    const cell = el('button', 'cal-cell' + (inMonth ? '' : ' out') + (k === today ? ' today' : '') + (k === calSelected ? ' sel' : ''));
    cell.type = 'button';

    const top = el('div', 'c-top');
    top.append(el('span', 'c-date', String(d.getDate())));
    const badges = el('span', 'c-badges');
    const sc = dayScore(k);
    // plain numbers only: no rating colors, icons or emojis. Every cell is the same size;
    // tasks that don't fit are counted, and clicking the day lists them all below.
    const je = typeof journalEntry === 'function' ? journalEntry(k) : null;
    if (je && isRated(je)) {
      const mb = el('span', 'c-mood', ratingText(ratingLo(je), ratingHi(je)));
      mb.title = 'Day rating';
      badges.append(mb);
    }
    if (sc) {
      const sb = el('span', 'c-score', String(sc.score));
      sb.title = 'Productivity score';
      badges.append(sb);
    }
    top.append(badges);
    cell.append(top);
    // important (starred) days: a green outline, whatever the calendar shows
    const jx = typeof journalEntry === 'function' ? journalEntry(k) : null;
    const imp = typeof isImportant === 'function' && isImportant(jx);
    if (imp) cell.classList.add('important');
    const mchips = jx && typeof entryMoods === 'function' && entryMoods(jx).length ? true : null;

    // key dates (starred in Planning, pnKeyDays in planning.js): the cell is tinted and names the first one
    const key = keyDays.get(k);
    if (key) { cell.classList.add('key'); cell.append(el('div', 'c-key', key.join(' · '))); }
    const due = tasksDueOn(k);
    const room = key ? CAL_TASKS - 1 : CAL_TASKS;
    const fit = due.length > room ? room - 1 : room;   // leave a line for "+N more"
    due.slice(0, fit).forEach(t => cell.append(el('div', 'c-task' + (t.done ? ' done' : ''), t.title)));
    if (due.length > fit) cell.append(el('div', 'c-more', `+${due.length - fit} more`));
    if (due.length) {
      const dots = el('div', 'c-dots');
      due.slice(0, 6).forEach(t => dots.append(el('i', t.done ? 'done' : null)));
      cell.append(dots);
    }

    const label = [d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })];
    if (key) label.push(`key date: ${key.join(', ')}`);
    if (imp) label.push('important day');
    if (mchips) label.push(`feeling ${moodNames(jx)}`);
    if (je) label.push(isRated(je) ? `day rated ${ratingText(ratingLo(je), ratingHi(je))} out of 10` : 'journal written, not rated');
    const jc = je ? entryClips(je) : null;
    if (jc) label.push(`${jc.n} video clip${jc.n === 1 ? '' : 's'}, ${fmtClipLen(jc.dur)}`);
    if (sc) label.push(`productivity score ${sc.score}`);
    if (due.length) label.push(`${due.length} task${due.length > 1 ? 's' : ''} due`);
    cell.setAttribute('aria-label', label.join(', '));
    cell.setAttribute('aria-pressed', String(k === calSelected));
    cell.addEventListener('click', () => {
      calSelected = k;
      editingId = null;
      if (!inMonth) calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
      renderCalendar();
    });
    grid.append(cell);
  }
  renderCalDay();
}

function renderCalDay() {
  const k = calSelected;
  const today = dayKey(Date.now());
  const box = $('calDay');
  box.textContent = '';
  const d = keyToDate(k);

  const head = el('div', 'day-head');
  const je0 = typeof journalEntry === 'function' ? journalEntry(k) : null;
  const h3 = el('h3', null, d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
  head.append(h3);
  const sc = dayScore(k);
  if (sc) {
    const s = el('span', 'score-label');
    s.append('Score ', el('b', null, String(sc.score)));
    head.append(s);
  } else if (k > today) {
    head.append(el('span', 'score-label', 'Upcoming'));
  }
  box.append(head);

  // journal entry for the day
  const je = typeof journalEntry === 'function' ? journalEntry(k) : null;
  if (je || k <= today) {
    const jbox = el('div', 'day-journal');
    const jh = el('div', 'day-journal-head');
    const jt = el('b', null, 'Journal');
    jh.append(jt);
    if (je) jh.append(isRated(je) ? el('span', 'day-rating', `${ratingText(ratingLo(je), ratingHi(je))}/10`) : el('span', 'j-unrated', 'Not rated'));
    const imp = isImportant(je);
    const star = el('button', 'small j-star-btn', imp ? 'Important' : 'Mark important');
    star.type = 'button';
    star.setAttribute('aria-pressed', String(imp));
    star.title = imp ? 'Unstar this day' : 'Star this day so it stands out on the calendar';
    star.addEventListener('click', () => {
      setImportant(k, !imp);
      renderCalendar();
      toast(imp ? 'Unstarred' : 'Marked as an important day');
    });
    jh.append(star);
    const jbtn = el('button', 'small', je ? 'Edit' : 'Write about this day');
    jbtn.type = 'button';
    jbtn.classList.add('j-edit-btn');
    jbtn.addEventListener('click', () => openJournal(k));
    jh.append(jbtn);
    jbox.append(jh);
    const chips = je ? moodChips(je) : null;
    if (chips) jbox.append(chips);
    if (je && je.text) jbox.append(el('p', 'day-journal-text', je.text));
    const jc = je ? entryClips(je) : null;
    if (jc) jbox.append(el('p', 'day-journal-clips', `${jc.n} video clip${jc.n === 1 ? '' : 's'} · ${fmtClipLen(jc.dur)}`));
    box.append(jbox);
  }

  // sleep: the night that ended this morning
  const se = typeof sleepEntry === 'function' ? sleepEntry(k) : null;
  if (se || k <= today) {
    const sbox = el('div', 'day-sleep');
    sbox.append(el('b', null, 'Sleep'));
    if (se) {
      const min = sleepMinutes(se);
      sbox.append(
        el('span', 's-badge ' + sleepCls(min), fmtSleep(min)),
        el('span', 'day-sleep-times', `${fmtTimeOfDay(se.bed)} – ${fmtTimeOfDay(se.wake)}` + (se.quality ? ` · ${QUALITY_WORD[se.quality]}` : '')),
      );
    } else {
      sbox.append(el('span', 'day-sleep-times', 'Not logged'));
    }
    const sbtn = el('button', 'small', se ? 'Edit' : 'Log sleep');
    sbtn.type = 'button';
    sbtn.addEventListener('click', () => openSleep(k));
    sbox.append(sbtn);
    box.append(sbox);
  }

  const day = peekDay(k);
  if (deskOf(day) >= 1) {
    const stats = el('div', 'day-stats');
    [['Desk time', fmtSecs(deskOf(day))], ['Focused', fmtSecs(day.focus)], ['Break', fmtSecs(day.brk)], ['Focus blocks', String(day.blocks)]]
      .forEach(([l, v]) => { const c = el('div'); c.append(el('b', null, v), el('span', null, l)); stats.append(c); });
    box.append(stats);
  }
  if (sc) {
    const parts = el('div', 'score-parts');
    parts.style.marginTop = '12px';
    renderScoreParts(parts, sc);
    box.append(parts);
  }

  // tasks due that day
  const due = tasksDueOn(k);
  box.append(el('h4', 'day-sub', due.length ? `Tasks due (${due.filter(t => t.done).length}/${due.length} done)` : 'Tasks due'));
  if (!due.length) box.append(el('div', 'task-empty', k < today ? 'No tasks were due this day.' : 'Nothing due yet.'));
  due.forEach(t => box.append(t.id === editingId
    ? taskEditor(t, renderCalendar)
    : taskRow(t, { hideDue: true, onEdit: renderCalendar })));

  // tasks finished that day but due another day
  const extra = tasks.items.filter(t => t.done && dayKey(t.done) === k && t.due !== k);
  if (extra.length) {
    box.append(el('h4', 'day-sub', 'Also finished'));
    extra.forEach(t => box.append(taskRow(t, { onEdit: renderCalendar })));
  }

  // quick add for this day
  if (k >= today) {
    const form = el('form', 'day-add');
    const input = el('input');
    input.placeholder = `Add a task for ${fmtDue(k)}… (!high d3 #course work too)`;
    input.setAttribute('aria-label', 'New task for this day');
    const btn = el('button', 'small primary', 'Add');
    btn.type = 'submit';
    form.append(input, btn);
    form.addEventListener('submit', e => {
      e.preventDefault();
      const p = parseQuickAdd(input.value);
      if (!p.title) return;
      addTask({ title: p.title, due: p.due || k, priority: p.priority, difficulty: p.difficulty, project: p.project, repeat: p.repeat });
      renderCalendar();
      setTimeout(() => { const i = $('calDay').querySelector('.day-add input'); if (i) i.focus(); }, 0);
    });
    box.append(form);
  }

  // sessions
  if ((day.sessions || []).length) {
    box.append(el('h4', 'day-sub', 'Sessions'));
    const ul = el('ul', 'sessions');
    renderSessions(day, ul, '');
    box.append(ul);
  }
}

// month view steps a month; year steps a year
function calStep(dir) {
  const n = calView === 'month' ? 1 : 12;
  calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + dir * n, 1);
  renderCalendar();
}
$('calPrev').addEventListener('click', () => calStep(-1));
$('calNext').addEventListener('click', () => calStep(1));
document.querySelectorAll('[data-calview]').forEach(b => b.addEventListener('click', () => setCalView(b.dataset.calview)));
$('calLink').addEventListener('click', () => Sync.openCalendarLink());
$('calToday').addEventListener('click', () => {
  const d = new Date();
  calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
  calSelected = dayKey(d);
  renderCalendar();
});

