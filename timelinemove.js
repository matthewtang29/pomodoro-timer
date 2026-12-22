// ================================================================= OLD TIMELINE GOALS
// The Calendar's Timeline is gone: its goals now live in Planning. This moves them once, on each
// device that still has some, and also reads goals from old files (a backup, "Copy all goals").
//
// Old shape: a list of goals { id, year, section, title, sub?, from, to, items?, areas?: [{ id,
// title, sub?, items, children? }] } with months 0-11, and items { id, text, when?: 'Jan 4',
// note?, done?, star? }.
//
// Where things go
// - Locking in: each goal and each of its areas becomes a project, its steps go along.
// - Personal growth, Relationship: each step becomes a line in Personal, grouped by its goal.
// - Term: a dated step goes to the term its date is in; the rest go to the term(s) of the goal's months.
// - A project of the same name already in that term wins. Steps only the old goal had are kept
//   beside its steps (project.oldSteps), so they stay visible.
// - Ids are made from the old ids, so two devices (or a second run) end up with one copy.
//
// The old data is kept as it was under pomegranate-goals-backup.

const TimelineMove = (() => {
  const OLD_KEY = 'pomegranate-goals';
  const BACKUP_KEY = 'pomegranate-goals-backup';
  const ALONE_KEY = 'pomegranate-goals-moved-signed-out';   // moved before this device had seen the account's plans
  const SECTIONS = { growth: 'Personal growth', rel: 'Relationship' };   // anything else is Locking in
  const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

  const str = v => (v == null ? '' : String(v)).trim();
  const list = v => (Array.isArray(v) ? v.filter(isPlainObj) : []);
  const norm = s => str(s).toLowerCase().replace(/\s+/g, ' ');
  const copy = o => JSON.parse(JSON.stringify(o));
  const lines = (...a) => a.filter(Boolean).join('\n');

  // ---------------------------------------------------------------- dates and terms
  function realDate(y, m, d) {
    const x = new Date(y, m, d);
    return x.getMonth() === m && x.getDate() === d ? `${y}-${pad2(m + 1)}-${pad2(d)}` : '';
  }
  // "Jan 17" -> { date, exact }. "Early Apr", "May–Jun" -> a date near it, not exact (the wording is
  // kept as a note). "Weekly" -> no date.
  function parseWhen(s, year) {
    s = str(s);
    const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s);
    if (iso) { const date = realDate(+iso[1], iso[2] - 1, +iso[3]); return { date, exact: !!date }; }
    const m = /^(?:(early|mid|late)[\s-]+)?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?(?!\d))?(?:,?\s+(\d{4})(?!\d))?(?![a-z])/i.exec(s);
    if (!m) return { date: '', exact: !s };
    const day = m[3] ? +m[3] : { early: 5, mid: 15, late: 25 }[(m[1] || 'mid').toLowerCase()];
    const date = realDate(m[4] ? +m[4] : year, MON.indexOf(m[2].toLowerCase()), day);
    return { date, exact: !!date && !!m[3] && m[0].length === s.length };
  }
  const termOf = date => `${date.slice(0, 4)}-${PN_TERMS.find(t => date.slice(5, 7) - 1 <= t.to).id}`;
  // a goal's year and months, made safe
  function spanOf(g) {
    const month = (v, d) => (Number.isInteger(v) && v >= 0 && v <= 11 ? v : d);
    const year = Number.isInteger(g.year) && g.year >= 1000 && g.year <= 9999 ? g.year : new Date().getFullYear();
    const from = month(g.from, 0), to = Math.max(from, month(g.to, from));
    const terms = PN_TERMS.filter(t => t.from <= to && t.to >= from);
    const whole = terms[0].from === from && terms[terms.length - 1].to === to;
    const months = from === to ? MONTH_NAMES[from] : `${MO[from]} – ${MO[to]}`;
    return { year, terms: terms.map(t => `${year}-${t.id}`), whole, months };
  }

  // ---------------------------------------------------------------- ids
  function hash(s) {
    let h = 5381;
    for (const c of s) h = (h * 33 ^ c.codePointAt(0)) >>> 0;
    return h.toString(36);
  }
  // an old id as part of a new one. A missing or odd one is replaced by a hash of what it named
  function keyOf(x, path) {
    const id = str(x.id);
    if (/^[A-Za-z0-9_-]{1,45}$/.test(id)) return id;
    return 'x' + hash(id || path);
  }

  // ---------------------------------------------------------------- goals -> planning items
  function convert(goals) {
    const out = [];
    const used = new Set();
    const uniq = id => { let n = id, i = 2; while (used.has(n)) n = `${id}-${i++}`; used.add(n); return n; };
    // the cloud refuses a name over 2000 characters: the full text goes to the note
    const named = o => { if (o.name.length > 1900) { o.note = lines(o.name, o.note); o.name = o.name.slice(0, 1900) + '…'; } return o; };
    const stepOf = (it, path, year) => {
      const w = parseWhen(it.when, year);
      const s = { id: keyOf(it, path), text: str(it.text) || '(no text)', when: w.date, done: !!it.done };
      const note = lines(str(it.note), w.exact ? '' : `When: ${str(it.when)}`);
      if (note) s.note = note;
      if (it.star) s.star = true;
      return s;
    };

    list(goals).forEach(g => {
      const span = spanOf(g);
      const title = str(g.title) || 'Untitled goal';
      const root = `${span.year}/${title}`;
      const section = SECTIONS[g.section];
      const kids = n => list(n.areas).concat(list(n.children));

      const project = (n, name, path, isGoal) => {
        const steps = list(n.items).map((it, i) => stepOf(it, `${path}/${i}/${str(it.text)}`, span.year));
        const subs = kids(n);
        if (isGoal || steps.length || str(n.sub) || !subs.length) {
          const place = s => (s.when ? termOf(s.when) : span.terms[0]);
          const terms = [...new Set([...(isGoal || !steps.length ? span.terms : []), ...steps.map(place)])].sort();
          const ofGoal = /^(winter|spring|summer|fall) term$/i.test(title) ? '' : `Part of “${title}”`;
          const note = isGoal ? (span.whole ? '' : `Planned for ${span.months}`) : ofGoal;
          terms.forEach(term => {
            const p = { id: uniq(`tl-${keyOf(n, path)}-${term}`), term, type: 'project', name, goal: str(n.sub), due: '', done: false, steps: steps.filter(s => place(s) === term) };
            if (note) p.note = note;
            out.push(named(p));
          });
        }
        subs.forEach((c, i) => {
          const t = str(c.title) || 'Untitled area';
          project(c, isGoal ? t : `${name}: ${t}`, `${path}/${i}/${t}`, false);
        });
      };

      const personal = (n, name, group, path) => {
        const steps = list(n.items).map((it, i) => stepOf(it, `${path}/${i}/${str(it.text)}`, span.year));
        const subs = kids(n);
        const sub = str(n.sub);
        // the goal's months, unless its name or its steps' dates already say when
        const months = span.whole || norm(name).startsWith(span.months.slice(0, 3).toLowerCase()) ? '' : span.months;
        const label = `${group} · ${name}${sub ? `: ${sub}` : ''}`;
        const heading = months && steps.some(s => !s.when) ? `${label} (${months})` : label;
        steps.forEach(s => {
          const it = { id: uniq(`tl-${s.id}`), term: s.when ? termOf(s.when) : span.terms[0], type: 'personal', name: s.text, done: s.done, group: heading };
          if (s.when) it.when = s.when;
          if (s.note) it.note = s.note;
          if (s.star) it.star = true;
          out.push(named(it));
        });
        if (!steps.length && !subs.length) {
          span.terms.forEach(term => {
            const it = { id: uniq(`tl-${keyOf(n, path)}-${term}`), term, type: 'personal', name, done: false, group };
            const note = lines(sub, months && `Planned for ${months}`);
            if (note) it.note = note;
            out.push(named(it));
          });
        }
        subs.forEach((c, i) => { const t = str(c.title) || 'Untitled area'; personal(c, t, label, `${path}/${i}/${t}`); });
      };

      if (section) personal(g, title, section, root); else project(g, title, root, true);
    });
    return out;
  }

  // ---------------------------------------------------------------- into a project that's already there
  // The project in Planning wins. Whatever only the old one says is added beside it, never over it.
  // same: it is this very goal, moved earlier, so what was changed since is on purpose.
  function mergeProject(have, old, same) {
    const addNote = (o, t) => { if (t && !norm(o.note).includes(norm(t))) o.note = lines(o.note, t); };
    if (!same) {
      if (old.goal && norm(old.goal) !== norm(have.goal)) { if (have.goal) addNote(have, `Old timeline: ${old.goal}`); else have.goal = old.goal; }
      if (old.due && !have.due) have.due = old.due;
      addNote(have, old.note);
    }
    const extra = [];
    const taken = new Set();
    const spare = list(have.oldSteps);
    old.steps.concat(list(old.oldSteps)).forEach(s => {
      const at = have.steps.find(x => x.id === s.id) || have.steps.find(x => !taken.has(x) && norm(x.text) === norm(s.text));
      if (at) {
        taken.add(at);
        if (s.done) at.done = true;
        if (same) return;
        if (s.star) at.star = true;
        if (s.when && !at.when) at.when = s.when;
        else if (s.when && s.when !== at.when) addNote(at, `Old timeline date: ${MO[s.when.slice(5, 7) - 1]} ${+s.when.slice(8)}`);
        addNote(at, s.note);
        return;
      }
      const kept = spare.find(x => x.id === s.id);
      if (kept) { if (s.done) kept.done = true; } else extra.push(s);
    });
    if (extra.length) have.oldSteps = spare.concat(extra);
    return extra.length;
  }
  const sameName = (items, p) => items.find(i => i.type === 'project' && i.term === p.term && i.id !== p.id && norm(i.name) === norm(p.name));

  // Goals plus the planning items there are now -> { items, report }. Changes nothing itself.
  function move(goals, planningItems, isDeleted = () => false) {
    const items = copy(planningItems);
    const before = Object.values(items);   // two old goals of one name stay two projects
    const report = { added: [], merged: [], deleted: [] };
    const last = {};
    convert(goals).forEach(it => {
      const have = items[it.id] || (it.type === 'project' ? sameName(before, it) : null);
      if (have) {
        const same = have.id === it.id;
        let extra = 0;
        if (it.type === 'project') extra = mergeProject(have, it, same);
        else if (it.done) have.done = true;
        report.merged.push({ term: have.term, type: it.type, name: have.name, extra });
        return;
      }
      if (isDeleted(it.id)) { report.deleted.push(it); return; }
      const k = it.term + it.type;
      if (!(k in last)) last[k] = Math.max(0, ...before.filter(i => i.term === it.term && i.type === it.type).map(i => i.order || 0));
      it.order = ++last[k];
      items[it.id] = it;
      report.added.push(it);
    });
    return { items, report };
  }

  // Moved projects that now sit next to a project of the same name (a plan file loaded after the
  // move, or the account's plans arriving later) go into that project
  function fold(planningItems) {
    const items = copy(planningItems);
    let n = 0;
    Object.values(items).filter(i => i.type === 'project' && i.id.startsWith('tl-')).forEach(p => {
      const have = sameName(Object.values(items).filter(i => !i.id.startsWith('tl-')), p);
      if (!have) return;
      mergeProject(have, p, false);
      delete items[p.id];
      n++;
    });
    return n ? items : null;
  }

  // ---------------------------------------------------------------- the message
  function describe(report) {
    const rows = [];
    const terms = [...new Set([...report.added, ...report.merged].map(i => i.term))]
      .sort((a, b) => a.slice(0, 4) - b.slice(0, 4) || PN_TERMS.findIndex(t => a.endsWith(t.id)) - PN_TERMS.findIndex(t => b.endsWith(t.id)));
    terms.forEach(term => {
      const of = (l, type) => l.filter(i => i.term === term && i.type === type);
      const name = pnTermName(term);
      const projects = of(report.added, 'project'), personal = of(report.added, 'personal'), merged = of(report.merged, 'project');
      if (projects.length) rows.push(`${name}, Projects: ${projects.map(p => p.name).join(', ')}`);
      if (personal.length) rows.push(`${name}, Personal: ${personal.length} line${personal.length === 1 ? '' : 's'} from ${[...new Set(personal.map(p => p.group.split(' · ')[0]))].join(' and ')}`);
      if (merged.length) rows.push(`${name}, already in Projects, so yours stayed: ${merged.map(m => m.name).join(', ')}`);
      merged.filter(m => m.extra).forEach(m => rows.push(`${m.name}: ${m.extra} step${m.extra === 1 ? '' : 's'} only the timeline had. Open the project to see ${m.extra === 1 ? 'it' : 'them'} under its own steps`));
    });
    if (report.deleted.length) rows.push(`Left out because you already deleted ${report.deleted.length === 1 ? 'it' : 'them'} in Planning: ${report.deleted.map(i => i.name).join(', ')}`);
    return { rows, first: terms[0] };
  }
  function show(report, undo) {
    const { rows, first } = describe(report);
    const old = document.getElementById('tlMoved'); if (old) old.remove();
    const d = el('dialog', 'qa-dialog tl-moved');
    d.id = 'tlMoved';
    d.setAttribute('aria-labelledby', 'tlMovedTitle');
    const h = el('h3', null, 'Your timeline goals are in Planning now');
    h.id = 'tlMovedTitle';
    const ul = el('ul');
    rows.forEach(r => ul.append(el('li', null, r)));
    if (!rows.length) ul.append(el('li', null, 'Everything in it was already there.'));
    const btns = el('div', 'tm-btns');
    btns.append(pnBtn('Open Planning', () => {
      d.remove();
      if (first) { const [y, s] = first.split('-'); pnGo({ year: Number(y), season: s, tab: 'projects' }); }
      showTab('planning');
    }, 'small primary'), pnBtn('OK', () => d.remove()));
    if (undo) btns.append(pnBtn('Undo', () => { d.remove(); undo(); }));
    d.append(h, ul, el('p', 'sync-note', undo ? 'Nothing else in Planning changed.' : 'A copy of the old timeline is kept on this device.'), btns);
    d.addEventListener('close', () => d.remove());
    document.body.append(d);
    d.showModal();
  }

  function put(items) {
    const before = planning.items;
    planning.items = items;
    if (savePlanning()) return true;
    planning.items = before;   // storage full: nothing moved
    return false;
  }
  function redraw() {
    refreshPlanning();
    if (!$('calView').hidden) renderCalendar();
  }

  // ---------------------------------------------------------------- once per device
  const pending = () => localStorage.getItem(OLD_KEY) !== null;
  // ready: the account's plans are here (or this device is signed out), so nothing newer can be missed
  function run(signedOut) {
    if (!pending() || appInert) return;
    const raw = localStorage.getItem(OLD_KEY);
    let goals = null;
    try { goals = JSON.parse(raw); } catch (e) {}
    const any = list(goals).length > 0;
    if (any || !Array.isArray(goals)) {
      // never over an older backup
      const kept = localStorage.getItem(BACKUP_KEY);
      const key = kept === null || kept === raw ? BACKUP_KEY : `${BACKUP_KEY}-${Date.now()}`;
      if (!safeSetItem(key, raw) || localStorage.getItem(key) !== raw) return;   // no backup, no move
    }
    if (any) {
      pnFlush();
      const { items, report } = move(goals, planning.items, id => Sync.isDeleted('planning', id));
      if (!put(items)) return;
      if (signedOut) safeSetItem(ALONE_KEY, '1');
      localStorage.removeItem(OLD_KEY);   // from here it can't run again
      redraw();
      show(report);
    } else localStorage.removeItem(OLD_KEY);
    localStorage.removeItem('pomegranate-tl-section');
  }
  // at start (main.js): signed in, wait for the first download (sync.js calls synced)
  function start() { if (!Sync.enabled) run(true); }
  function synced() {
    if (localStorage.getItem(ALONE_KEY) !== null) {
      pnFlush();
      const items = fold(planning.items);
      if (items && !put(items)) return;
      localStorage.removeItem(ALONE_KEY);
      if (items) redraw();
    }
    run(false);
  }

  // ---------------------------------------------------------------- goals from a file
  const isGoal = g => isPlainObj(g) && typeof g.title === 'string' && Number.isInteger(g.year) && Number.isInteger(g.from) && Number.isInteger(g.to);
  // the goals in a parsed file, or null: "Copy all goals" text, one goal, or a backup holding goals
  function goalsIn(data) {
    const l = Array.isArray(data) ? data : isGoal(data) ? [data] : isPlainObj(data) && Array.isArray(data.goals) ? data.goals : [];
    return l.some(isGoal) ? l : null;
  }
  // restoring: part of a backup, so things deleted here since stay deleted when signed in
  function load(goals, restoring) {
    pnFlush();
    const before = copy(planning.items);
    const { items, report } = move(goals, planning.items, id => !!restoring && Sync.signedIn && Sync.isDeleted('planning', id));
    if (!put(items)) return;
    redraw();
    show(report, restoring ? null : () => { put(before); redraw(); });
  }

  return { start, run, synced, move, fold, load, goalsIn, parseWhen, describe, get pending() { return pending(); } };
})();
