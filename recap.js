// ================================================================= WEEKLY RECAP
// 1. The recap: a card about the week that just ended (Monday to Sunday). It opens by itself once,
//    the first time the app is open after the week is over, and any past week can be opened again
//    from Today (computer) or Browse (phone).
// 2. The word cloud: the words used most in the journal over a week or a month. The most used word
//    is the biggest and in the middle; the rest get smaller and sit further out. It is counted and
//    drawn right here: journal text never leaves the device for it.
// Everything is read from the other pages' data. The only thing saved is the last week whose recap
// was closed (a Monday); it syncs with the settings (sync.js), so closing it on one device is enough.

const Recap = (() => {
  const SEEN_KEY = 'pomodoro-recap-seen';
  const isKey = k => typeof k === 'string' && /^\d{4}-\d\d-\d\d$/.test(k);

  // ---------------------------------------------------------------- which week
  function weekStart(k) { return shiftKey(k, -((keyToDate(k).getDay() + 6) % 7)); }   // the Monday on or before k
  function lastWeek() { return shiftKey(weekStart(todayKey()), -7); }                   // the newest finished week
  function dayName(k) { return keyToDate(k).toLocaleDateString([], { weekday: 'long' }); }

  let seen = '';
  try { const v = localStorage.getItem(SEEN_KEY); if (isKey(v)) seen = v; } catch (e) {}
  // Only ever moves forward. Returns true when it changed.
  function setSeen(monday) {
    if (!isKey(monday) || monday <= seen) return false;
    seen = monday;
    safeSetItem(SEEN_KEY, seen);
    return true;
  }
  function markSeen(monday) { if (setSeen(monday) && typeof Sync !== 'undefined') Sync.stampRecap(); }
  function forget() { seen = ''; try { localStorage.removeItem(SEEN_KEY); } catch (e) {} }   // another account's data came in

  // ---------------------------------------------------------------- a week's numbers
  function weekStats(monday) {
    const days = keysFrom(monday, 7), today = todayKey();

    const focus = days.map(k => peekDay(k).focus || 0);
    const focusSec = focus.reduce((a, b) => a + b, 0);
    const top = focus.indexOf(Math.max(...focus));
    const best = focus[top] >= 60 ? { k: days[top], sec: focus[top] } : null;

    const inWeek = tasks.items.filter(t => t.done && days.includes(dayKey(t.done)));
    const tasksByDay = days.map(k => inWeek.filter(t => dayKey(t.done) === k).length);
    const counts = {};
    inWeek.forEach(t => { if (t.project) counts[t.project] = (counts[t.project] || 0) + 1; });
    const projects = Object.entries(counts).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n || (a.name < b.name ? -1 : 1));

    const journalDays = days.map(journaledOn);
    const habitRows = habitList().map(h => ({ name: h.name, days: days.map(k => !!h.checks && h.checks[k] === 1) }))
      .map(h => ({ ...h, n: h.days.filter(Boolean).length })).filter(h => h.n > 0);

    const nights = days.map(k => sleepMinutes(sleepEntry(k)) || null);
    const slept = days.filter((k, i) => nights[i]);
    const sleepAvg = avgSleep(slept);

    const entries = days.map(journalEntry).filter(Boolean);
    const rated = entries.filter(isRated);
    const ratingAvg = rated.length ? rated.reduce((a, e) => a + ratingMid(e), 0) / rated.length : null;
    const moods = MOODS.map(m => ({ name: m.name, n: entries.filter(e => entryMoods(e).includes(m)).length }))
      .filter(m => m.n).sort((a, b) => b.n - a.n);   // equal counts keep the order of MOODS

    let points = 0, changed = false;
    days.forEach(k => { const r = countedDayPoints(k, today); points += r.pts; if (r.changed) changed = true; });
    if (changed) savePoints();

    // how much is there: days with anything on them, and single things noted down
    const habitDays = days.map((k, i) => habitRows.some(h => h.days[i]));
    const active = days.filter((k, i) => focus[i] >= 60 || tasksByDay[i] || journalDays[i] || habitDays[i] || nights[i]).length;
    const things = inWeek.length + journalDays.filter(Boolean).length + slept.length + habitRows.reduce((a, h) => a + h.n, 0);
    const quiet = active <= 1 || (things <= 3 && focusSec < 1800);

    return { monday, days, focus, focusSec, best, tasksDone: inWeek.length, tasksByDay, projects,
      journalDays, journalCount: journalDays.filter(Boolean).length, habits: habitRows,
      nights, nightCount: slept.length, sleepAvg, ratingAvg, ratedCount: rated.length, moods, points, active, quiet };
  }

  // The small note under a number: more is said as more (+2h), less just shows the other week's number.
  function compare(now, before, fmt) {
    if (!before) return '';
    return now > before ? `+${fmt(now - before)}` : now === before ? 'same' : `was ${fmt(before)}`;
  }

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
  function headline(r) {
    if (!r.active) return ['Nothing noted this week', 'A blank week is fine. The arrows go to the ones around it.'];
    if (r.quiet) return ['A quiet week', "Everyone has them. Here's what you noted down."];
    const f = r.focusSec >= 60 ? `focused for ${fmtSecs(r.focusSec)}` : '';
    const t = r.tasksDone ? `finished ${plural(r.tasksDone, 'task')}` : '';
    const kept = r.habits.reduce((a, h) => a + h.n, 0);
    const main = f || t ? `You ${[f, t].filter(Boolean).join(' and ')}`
      : r.journalCount ? `You wrote in your journal on ${plural(r.journalCount, 'day')}`
      : kept ? `You kept your habits ${plural(kept, 'time')}`
      : `You logged ${plural(r.nightCount, 'night')} of sleep`;
    const sub = r.best && r.focus.filter(s => s >= 60).length > 1 ? `${dayName(r.best.k)} was your best day, with ${fmtSecs(r.best.sec)} of focus.`
      : (f || t) && r.journalCount > 1 ? `You also wrote in your journal on ${plural(r.journalCount, 'day')}.` : '';
    return [main, sub];
  }

  // The finished week to pop up now, or null: already closed, or nothing in it
  function due() {
    const w = lastWeek();
    return seen >= w || !weekStats(w).active ? null : w;
  }

  // ---------------------------------------------------------------- counting words
  // Words that say nothing about the day. Compared without accents or apostrophes.
  const FILLER = new Set(`a an the this that these those here there where when why how what which who whom whose
    i me my mine myself we us our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it its itself
    they them their theirs themselves one ones someone somebody something anyone anybody anything everyone everybody everything nobody nothing none
    am is are was were be been being do does did done doing dont doesnt didnt have has had having havent hasnt hadnt will would shall should
    can could may might must cant cannot couldnt wouldnt shouldnt wont isnt arent wasnt werent aint im ive id youre youve youll theyre theyve weve thats whats theres hes shes lets
    and or but nor so yet if then than because cause cuz since while although though unless until till as whether either neither both
    of in on at by for with without within about against between into onto through during before after above below to from up down out off over under
    again further around across along away back near next upon toward towards among per via like
    no not only own same too very just also even still already ever never always often sometimes usually almost maybe perhaps probably actually basically literally
    honestly really quite pretty rather kinda sorta kind sort bit lot lots much many more most less least few several some any all each every other others another such enough
    else instead anyway however otherwise well okay ok yeah yes yep nope oh um uh etc
    get gets got gotten getting go goes going went gone come comes came coming make makes made making take takes took taken taking
    put puts putting let say says said saying tell told know knew known think thought thinking want wanted wants wanting need needed needs needing try tried trying tries
    see saw seen seeing look looked looking looks use used using keep kept give gave given seem seems seemed feel feels felt feeling start started starting end ended
    able gonna wanna gotta supposed
    thing things stuff way ways time times day days today yesterday tomorrow tonight week weeks month months year years now later soon once twice ago
    monday tuesday wednesday thursday friday saturday sunday
    first second last new good bad great nice big little long
    two three four five six seven eight nine ten hour hours minute minutes min mins hrs`.split(/\s+/));

  const fold = w => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');   // café -> cafe

  // The words of a text, lowercase, without filler. "mom's" -> mom, "don't" -> nothing, "l'école" -> école
  function tokens(text) {
    const out = [];
    const t = String(text || '').normalize('NFC').toLowerCase().replace(/[\u2018\u2019\u02bc\u00b4`]/g, "'")
      .replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/g, ' ');
    for (let w of t.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}']*/gu) || []) {
      if (/^\p{N}/u.test(w)) continue;                             // 10am, 2nd, 2026
      w = w.replace(/'+$/, '');
      if (/n't$/.test(w)) continue;
      w = w.replace(/'(s|ll|re|ve|d|m)$/, '').replace(/^(l|d|j|c|n|s|m|t|qu)'(?=\p{L})/u, '');
      const key = fold(w).replace(/'/g, '');
      if (FILLER.has(key) || w.length > 24) continue;
      if (w.length < (/^[\p{Script=Latin}\p{N}']+$/u.test(w) ? 3 : 2)) continue;
      out.push(w);
    }
    return out;
  }

  // What a word could be a form of: lectures -> lecture, studies / studied / studying -> study.
  // Two words are only joined when they lead to the same word, so "physics" stays "physics".
  function bases(w) {
    const out = [w];
    if (/[^s]s$/.test(w) && !/(us|is)$/.test(w) && w.length > 3) {
      out.push(w.slice(0, -1));
      if (/(s|x|z|ch|sh|o)es$/.test(w)) out.push(w.slice(0, -2));
      if (/ies$/.test(w) && w.length > 4) out.push(w.slice(0, -3) + 'y');
    }
    if (/ied$/.test(w) && w.length > 4) out.push(w.slice(0, -3) + 'y');
    const m = /^(.{3,})(ing|ed)$/.exec(w);
    if (m) {
      const s = m[1];
      if (/([^aeiou])\1$/.test(s)) out.push(s.slice(0, -1), s);          // running -> run, calling -> call
      else if (/^[^aeiou]*[aeiouy][^aeiouwxy]$/.test(s)) out.push(s + 'e');   // caring -> care, never car
      else out.push(s, s + 'e');
    }
    return out;
  }

  // days: [{ k, text }] -> [{ word, count, days: [{ k, n }] }], most used first
  function countWords(days) {
    const forms = new Map();   // exact word -> { n, days: Map(k -> n) }
    days.forEach(({ k, text }) => tokens(text).forEach(w => {
      const f = forms.get(w) || forms.set(w, { n: 0, days: new Map() }).get(w);
      f.n++;
      f.days.set(k, (f.days.get(k) || 0) + 1);
    }));
    // join the forms of one word
    const parent = new Map();
    const find = x => { while (parent.get(x) !== x) x = parent.get(x); return x; };
    const owner = new Map();
    [...forms.keys()].sort().forEach(w => {
      parent.set(w, w);
      bases(fold(w)).forEach(b => { if (owner.has(b)) parent.set(find(w), find(owner.get(b))); else owner.set(b, w); });
    });
    const groups = new Map();
    for (const w of forms.keys()) { const g = find(w); groups.set(g, [...(groups.get(g) || []), w]); }
    return [...groups.values()].map(ws => {
      // shown as the form written most; ties go to the shorter one
      ws.sort((a, b) => forms.get(b).n - forms.get(a).n || a.length - b.length || (a < b ? -1 : 1));
      const byDay = new Map();
      ws.forEach(w => forms.get(w).days.forEach((n, k) => byDay.set(k, (byDay.get(k) || 0) + n)));
      return { word: ws[0], count: ws.reduce((a, w) => a + forms.get(w).n, 0),
        days: [...byDay].map(([k, n]) => ({ k, n })).sort((a, b) => (a.k < b.k ? -1 : 1)) };
    }).sort((a, b) => b.count - a.count || b.days.length - a.days.length || mix(a.word) - mix(b.word) || (a.word < b.word ? -1 : 1));
  }
  // a fixed shuffle, so words used equally often aren't picked from the start of the alphabet
  function mix(s) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; }

  // ---------------------------------------------------------------- placing words
  const CLOUD_W = 400, CLOUD_H = 340, CLOUD_MAX = 36, CLOUD_MIN = 5, SQUASH = 0.7;
  const fromCenter = (x, y) => Math.hypot(x, y / SQUASH);   // the cloud is wider than tall

  // words from countWords, measure(word) = its width at 1px. Nothing is random: the same words
  // always give the same picture. Each word walks a spiral outward from where the more used words
  // end, to the first spot where it touches nothing. x, y are the word's middle.
  function layout(words, measure) {
    const often = words.filter(w => w.count > 1);
    const pick = (often.length >= 24 ? often : words).slice(0, CLOUD_MAX);
    if (!pick.length) return { width: CLOUD_W, height: 0, items: [] };
    const hi = pick[0].count, lo = pick[pick.length - 1].count;
    const small = pick.length < 12 ? 16 : 13;
    // a full month can be too much at these sizes: make the big words smaller until all of them fit
    let items = [];
    for (let scale = 1; scale > 0.5 && items.length < pick.length; scale -= 0.08) {
      const tried = place(pick, measure, hi, lo, small, Math.max(small + 10, Math.min(52, 24 + 5 * hi) * scale));
      if (tried.length > items.length) items = tried;
    }
    const y0 = Math.min(...items.map(o => o.y - o.h / 2)), y1 = Math.max(...items.map(o => o.y + o.h / 2));
    items.forEach(o => { o.x += CLOUD_W / 2; o.y -= y0; });
    return { width: CLOUD_W, height: y1 - y0, items };
  }
  function place(pick, measure, hi, lo, small, big) {
    const items = [];
    let cap = Infinity, ring = 0, reach = 0, prev = hi;
    pick.forEach((w, i) => {
      const want = hi === lo ? 22 : small + (big - small) * Math.sqrt((w.count - lo) / (hi - lo));
      const unit = Math.max(measure(w.word), 0.1);
      const size = Math.round(Math.min(want, cap, 340 / unit) * 10) / 10;
      if (w.count < prev) { ring = reach; prev = w.count; }
      const bw = unit * size + 8, bh = size + 3;
      for (let s = 0; ; s++) {
        const r = ring + (i ? s * 0.2 : 0), a = i * 2.4 + s * 0.33;
        if (r > 260) break;   // no room left: leave it out
        const x = r * Math.cos(a), y = r * Math.sin(a) * SQUASH;
        if (Math.abs(x) + bw / 2 > CLOUD_W / 2 || Math.abs(y) + bh / 2 > CLOUD_H / 2) continue;
        if (items.some(o => Math.abs(o.x - x) < (o.w + bw) / 2 && Math.abs(o.y - y) < (o.h + bh) / 2)) continue;
        items.push({ ...w, x, y, w: bw, h: bh, size });
        reach = Math.max(reach, fromCenter(x, y));
        // a long word shrunk to fit must not end up smaller than a less used one
        if (size < want) cap = size;
        break;
      }
    });
    return items;
  }

  let pen = null;
  function textWidth(word) {
    if (!pen) pen = document.createElement('canvas').getContext('2d');
    pen.font = '600 100px "Inter", system-ui, sans-serif';
    return pen.measureText(word).width / 100;
  }

  // ---------------------------------------------------------------- the word cloud on screen
  const button = (cls, text, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const svg = (tag, attrs) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const a in attrs) n.setAttribute(a, attrs[a]); return n; };

  function periodDays(p) {
    if (p.kind === 'week') return keysFrom(weekStart(p.k), 7);
    const first = monthStart(p.k);
    return keysBetween(first, shiftKey(addMonths(first, 1), -1));
  }
  function periodName(p) {
    const d = periodDays(p);
    return p.kind === 'week' ? sleepSpan(d[0], d[6]) : keyToDate(d[0]).toLocaleDateString([], { month: 'long', year: 'numeric' });
  }
  const written = keys => keys.map(k => ({ k, text: (journalEntry(k) || {}).text })).filter(d => typeof d.text === 'string' && d.text.trim());

  // the part of a day's text around the word
  function excerpt(text, word) {
    const flat = text.replace(/\s+/g, ' ').trim();
    const want = new Set(bases(fold(word)));
    let at = 0;
    for (const m of flat.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}'\u2019]*/gu)) {
      const t = tokens(m[0])[0];
      if (t && bases(fold(t)).some(b => want.has(b))) { at = m.index; break; }
    }
    let from = Math.max(0, at - 40);
    if (from) from = flat.indexOf(' ', from) + 1;
    const more = from + 120 < flat.length;
    return (from ? '…' : '') + (more ? flat.slice(from, from + 120).replace(/\s\S*$/, '') + '…' : flat.slice(from));
  }

  function drawCloud(box, p) {
    box.textContent = '';
    const days = written(periodDays(p));
    const words = countWords(days);
    if (words.length < CLOUD_MIN) {
      box.append(el('p', 'rc-note', days.length
        ? `Not enough written this ${p.kind} for a word cloud yet. A few more lines in the journal will do it.`
        : `No journal writing this ${p.kind}. Once you write a few lines, your most used words show up here.`));
      return;
    }
    const L = layout(words, textWidth);
    const pic = svg('svg', { viewBox: `0 0 ${L.width} ${L.height.toFixed(1)}`, class: 'rc-cloud', role: 'group', 'aria-label': `Words used most, ${periodName(p)}` });
    const list = el('div', 'rc-worddays');
    list.setAttribute('aria-live', 'polite');
    const hint = () => { list.textContent = ''; list.append(el('p', 'rc-note', 'Tap a word to see the days it comes from.')); };
    const texts = Object.fromEntries(days.map(d => [d.k, d.text]));
    let picked = null;
    L.items.forEach(o => {
      const g = svg('g', { class: 'rc-word ' + (o.count === L.items[0].count && o.count > 1 ? 'w1' : o.count * 2 > L.items[0].count ? 'w2' : 'w3'), role: 'button', tabindex: 0,
        'aria-pressed': 'false', 'aria-label': `${o.word}, used ${plural(o.count, 'time')}` });
      const t = svg('text', { x: o.x.toFixed(1), y: (o.y + o.size * 0.27).toFixed(1), 'font-size': o.size, 'text-anchor': 'middle' });
      t.textContent = o.word;
      const title = svg('title', {});
      title.textContent = `${o.word}: ${plural(o.count, 'time')}`;
      g.append(title, svg('rect', { x: (o.x - o.w / 2).toFixed(1), y: (o.y - o.h / 2).toFixed(1), width: o.w.toFixed(1), height: o.h.toFixed(1), rx: 4 }), t);
      const choose = () => {
        if (picked) picked.setAttribute('aria-pressed', 'false');
        if (picked === g) { picked = null; hint(); return; }
        picked = g;
        g.setAttribute('aria-pressed', 'true');
        list.textContent = '';
        list.append(el('h4', null, `“${o.word}” · ${plural(o.count, 'time')} on ${plural(o.days.length, 'day')}`));
        o.days.slice().reverse().forEach(({ k, n }) => {
          const b = button('rc-day', null, () => { close(); openJournal(k); });
          b.append(el('b', null, fmtDay(k, todayKey()) + (n > 1 ? ` · ${n} times` : '')), el('span', null, excerpt(texts[k], o.word)));
          list.append(b);
        });
      };
      g.addEventListener('click', choose);
      g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
      pic.append(g);
    });
    hint();
    box.append(pic, list);
  }

  // ---------------------------------------------------------------- the card
  const ARROW = { prev: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7' };
  function arrow(dir, label, off, fn) {
    const b = button('icon-btn', null, fn);
    b.setAttribute('aria-label', label);
    b.disabled = off;
    b.dataset.dir = dir;
    const s = svg('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'aria-hidden': 'true' });
    s.append(svg('path', { d: ARROW[dir] }));
    b.append(s);
    return b;
  }
  // Week / Month buttons
  function kindSeg(kind, fn) {
    const seg = el('div', 'seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Words from');
    ['week', 'month'].forEach(k => {
      const b = button(null, k === 'week' ? 'Week' : 'Month', () => fn(k));
      b.setAttribute('aria-pressed', String(k === kind));
      seg.append(b);
    });
    return seg;
  }

  let dlg = null;     // the open <dialog>, or null
  let shown = '';     // the week it was opened on (marked as seen when it closes)
  function close() { if (dlg && dlg.open) dlg.close(); }
  function openDialog(label) {
    if (!dlg) {
      const d = dlg = el('dialog', 'qa-dialog recap');
      d.addEventListener('close', () => { d.remove(); dlg = null; if (shown) markSeen(shown); shown = ''; });
      d.addEventListener('click', e => { if (e.target === d) close(); });
      d.tabIndex = -1;
      document.body.append(d);
    }
    dlg.setAttribute('aria-label', label);
    dlg.textContent = '';
    return dlg;
  }
  // after the arrows redraw the card: keep the keyboard on the same arrow
  function present(dir) {
    if (!dlg.open) dlg.showModal();
    const b = dir && dlg.querySelector(`[data-dir="${dir}"]:not(:disabled)`);
    (b || dlg).focus({ preventScroll: true });
    dlg.scrollTop = 0;
  }
  function cardHead(title, sub, prev, next) {
    const head = el('header', 'rc-head');
    const text = el('div');
    text.append(el('h3', null, title), el('p', null, sub));
    const nav = el('div', 'cal-nav');
    nav.append(prev, next);
    head.append(text, nav);
    return head;
  }
  function cardFoot() {
    const foot = el('div', 'rc-foot');
    foot.append(button('primary', 'Close', close));
    return foot;
  }

  function firstWeek() {   // the oldest week with anything in it
    const keys = pointsDayKeys().sort();
    return keys.length ? weekStart(keys[0]) : lastWeek();
  }

  function open(monday, dir) {
    if (typeof flushJournal === 'function') flushJournal();
    const w = isKey(monday) ? weekStart(monday) : lastWeek();
    const r = weekStats(w), before = weekStats(shiftKey(w, -7));
    const d = openDialog('Weekly recap');
    if (w > shown) shown = w;
    d.append(cardHead('Weekly recap', sleepSpan(w, r.days[6]),
      arrow('prev', 'Previous week', w <= firstWeek(), () => open(shiftKey(w, -7), 'prev')),
      arrow('next', 'Next week', w >= lastWeek(), () => open(shiftKey(w, 7), 'next'))));

    const [main, sub] = headline(r);
    const hl = el('div', 'rc-headline');
    hl.append(el('p', 'rc-main', main));
    if (sub) hl.append(el('p', 'rc-sub', sub));
    d.append(hl);

    // headline numbers, only the ones there are
    const nums = el('div', 'rc-nums');
    const num = (label, value, note) => { const n = el('div'); n.append(el('span', null, label), el('b', null, value)); if (note) n.append(el('small', null, note)); nums.append(n); };
    const vs = (now, then, fmt) => (r.quiet ? '' : compare(now, then, fmt));
    if (r.focusSec >= 60) num('Focus', fmtSecs(r.focusSec), vs(Math.round(r.focusSec / 60), Math.round(before.focusSec / 60), fmtDuration));
    if (r.tasksDone) num('Tasks finished', String(r.tasksDone), vs(r.tasksDone, before.tasksDone, String));
    if (r.sleepAvg) num('Average sleep', fmtSleep(r.sleepAvg), vs(r.sleepAvg, before.sleepAvg, fmtSleep));
    if (r.ratingAvg != null) num('Day rating', r.ratingAvg.toFixed(1), vs(Math.round(r.ratingAvg * 10), Math.round((before.ratingAvg || 0) * 10), n => (n / 10).toFixed(1)));
    if (r.points) num('Points', r.points.toLocaleString(), vs(r.points, before.points, n => n.toLocaleString()));
    if (nums.children.length) {
      const wrap = el('div', 'rc-numbox');
      wrap.append(nums);
      if (nums.querySelector('small')) wrap.append(el('p', 'rc-note', 'Small numbers compare with the week before'));
      d.append(wrap);
    }

    if (!r.quiet) d.append(weekGrid(r));
    else if (r.habits.length || r.journalCount) {
      d.append(chipRow('Kept up', [...(r.journalCount ? [{ name: 'Journal', n: r.journalCount }] : []), ...r.habits]));
    }
    const chips = el('div', 'rc-chipbox');
    if (r.projects.length) chips.append(chipRow('Projects', r.projects));
    if (r.moods.length) chips.append(chipRow('Moods', r.moods));
    if (chips.children.length) d.append(chips);

    // the words, when anything was written (this week or in the month around it)
    const month = { kind: 'month', k: r.days[6] };
    if (written(r.days).length || (r.active && written(periodDays(month)).length)) {
      const sec = el('section', 'rc-words');
      const paint = kind => {
        const p = kind === 'week' ? { kind, k: w } : month;
        sec.textContent = '';
        const h = el('div', 'rc-words-head');
        h.append(el('h4', null, 'Your words'), el('span', null, periodName(p)), kindSeg(kind, paint));
        const box = el('div');
        sec.append(h, box);
        drawCloud(box, p);
      };
      paint(written(r.days).length ? 'week' : 'month');
      d.append(sec);
    }
    d.append(cardFoot());
    present(dir);
  }

  function chipRow(label, list) {
    const row = el('div', 'rc-chips');
    const chips = el('div');
    list.slice(0, 4).forEach(x => { const c = el('span', 'j-mood-chip'); c.append(el('span', null, x.name), el('b', null, String(x.n))); chips.append(c); });
    if (list.length > 4) chips.append(el('span', 'rc-note', `+${list.length - 4} more`));
    row.append(el('span', 'rc-name', label), chips);
    return row;
  }

  // the week on seven columns: focus as bars, then a row each for sleep, tasks, journal and habits
  function weekGrid(r) {
    const grid = el('div', 'rc-grid');
    const row = (name, cells, count) => {
      const line = el('div', 'rc-row');
      const n = el('span', 'rc-name', name);
      n.title = name;
      line.append(n);
      cells.forEach((c, i) => {
        c.title = `${dayName(r.days[i])}: ${c.dataset.say}`;
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', `${name}, ${c.title}`);
        line.append(c);
      });
      if (count) line.setAttribute('aria-label', count);
      grid.append(line);
    };
    const cell = (cls, text, say) => { const c = el('span', cls, text); c.dataset.say = say; return c; };
    if (r.best) {
      row('Focus', r.days.map((k, i) => {
        const sec = r.focus[i], c = cell('rc-barcell' + (k === r.best.k ? ' best' : ''), null, sec ? fmtSecs(sec) : 'none');
        const bar = el('i');
        bar.style.height = sec ? Math.max(4, sec / r.best.sec * 100) + '%' : '2px';
        if (!sec) bar.className = 'none';
        c.append(bar);
        return c;
      }));
      grid.firstChild.classList.add('bars');
    }
    const names = el('div', 'rc-row rc-daynames');
    names.append(el('span'));
    r.days.forEach(k => names.append(el('span', null, WD[keyToDate(k).getDay()])));
    names.setAttribute('aria-hidden', 'true');
    grid.append(names);
    if (r.nightCount) row('Sleep', r.nights.map(m => cell('rc-num', m ? String(Math.round(m / 6) / 10) : '·', m ? fmtSleep(m) : 'not logged')));
    if (r.tasksDone) row('Tasks', r.tasksByDay.map(n => cell('rc-num', n ? String(n) : '·', plural(n, 'task'))));
    if (r.journalCount) row('Journal', r.days.map((k, i) => {
      const mark = journalMark(k);
      return cell('rc-dot' + (r.journalDays[i] ? ' yes' : '') + (mark.length > 2 ? ' range' : ''), mark, journalMarkLabel(k));
    }));
    r.habits.slice(0, 8).forEach(h => row(h.name, h.days.map(y => cell('rc-dot' + (y ? ' yes' : ''), y ? '✓' : '', y ? 'kept' : 'not marked'))));
    if (r.habits.length > 8) grid.append(el('p', 'rc-note', `and ${plural(r.habits.length - 8, 'more habit')}`));
    return grid;
  }

  // the word cloud on its own (Journal page): any week or month up to this one
  function openWords(p, dir) {
    if (typeof flushJournal === 'function') flushJournal();
    p = p || { kind: 'month', k: todayKey() };
    const d = openDialog('Your words');
    const days = periodDays(p), last = days[days.length - 1];
    const keys = Object.keys(journal.entries).filter(isKey).sort();
    d.append(cardHead('Your words', periodName(p),
      arrow('prev', `Previous ${p.kind}`, !keys.length || keys[0] >= days[0], () => openWords({ kind: p.kind, k: shiftKey(days[0], -1) }, 'prev')),
      arrow('next', `Next ${p.kind}`, last >= todayKey(), () => openWords({ kind: p.kind, k: shiftKey(last, 1) }, 'next'))));
    // switching keeps the place: a month opens on its newest week, up to this one
    d.append(kindSeg(p.kind, kind => openWords({ kind, k: last > todayKey() ? todayKey() : last })));
    const box = el('div', 'rc-words');
    d.append(box);
    drawCloud(box, p);
    d.append(cardFoot());
    present(dir);
  }

  // ---------------------------------------------------------------- opening by itself
  // Not in the small hotkey windows or a second copy of the app, not during a session (running or
  // paused, on any device), not over another dialog or Settings, not while typing or recording.
  function canShow() {
    if (IS_POPUP || IS_TIMER_POPUP || appInert || !servicesStarted || document.hidden) return false;
    if ((status && status.state in CATEGORY) || readSavedTimer()) return false;
    if (document.querySelector('dialog[open]') || !$('themeMenu').hidden || JournalVideo.recording) return false;
    const a = document.activeElement;
    return !(a && a.matches('input, textarea, select, [contenteditable="true"]'));
  }
  const started = Date.now();
  let emptyUntil = 0;   // last week had nothing in it: look again in a minute (sync may bring some)
  function check() {
    if (seen >= lastWeek() || Date.now() < emptyUntil || !canShow()) return;
    // signed in: let the other devices' data (and a recap closed there) arrive first, if it's coming
    if (!Sync.settled && navigator.onLine && Date.now() - started < 15000) return;
    const w = due();
    if (w) open(w); else emptyUntil = Date.now() + 60000;
  }
  if (!IS_POPUP && !IS_TIMER_POPUP) setInterval(check, 3000);

  // ---------------------------------------------------------------- ways in
  const today = button('small rc-open', 'Weekly recap', () => open());   // Today page, computer
  document.querySelector('#todayView .page-head').append(today);
  const browse = button('br-row', null, () => open());                   // Browse page, phone
  browse.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M8.5 16v-3.5M12 16V8.5M15.5 16v-5"/></svg>';
  browse.append(el('span', null, 'Weekly recap'));
  $('browseList').append(browse);
  $('jOnlyImportant').before(button('small rc-words-open', 'Word cloud', () => openWords()));   // Journal page

  return { weekStart, lastWeek, weekStats, compare, headline, due, countWords, tokens, layout, fromCenter, canShow, check,
    open, openWords, close, setSeen, forget, get seen() { return seen; } };
})();
