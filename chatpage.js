// ================================================================= CHAT PAGE
// Draws the Chat page from Chat (chat.js). Computers only: phones have no local AI, so it isn't in the phone
// menus. Everything the AI or a task says is put on the page as plain text, never as HTML.

const ChatPage = (() => {
  const GUIDE = 'https://github.com/matthewtang29/pomodoro-timer/blob/main/CHAT-SETUP.md';
  const EXAMPLES = ['What\'s due this week?', 'Plan an hour of reading tomorrow at 3', 'How much did I focus last week?'];
  const HALTS = {
    stopped: ['The AI isn\'t running', 'Open Ollama from the Start menu, then try again. If it\'s already open, let this site connect to apps on this device when the browser asks.'],
    blocked: ['Ollama doesn\'t let this page in yet', 'It needs one setting, then a restart.'],
    nomodel: ['The AI model isn\'t installed yet', 'Ollama is running. The setup guide has the command that adds the model.'],
  };
  const log = $('chatLog'), input = $('chatInput'), form = $('chatForm');
  const drawn = new Map();   // turn -> { node, sig }, so a reply being written doesn't redraw the buttons above it
  let warming = false, slow = false, slowTimer = 0, wasBusy = false;

  const btn = (text, cls, run) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', run); return b; };
  const visible = () => !$('chatView').hidden;

  // it copies dates the way it was given them ("Fri 2026-06-19")
  const DATES = /(?:\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? )?\b(\d{4}-\d\d-\d\d)\b/g;
  const sayDate = k => keyToDate(k).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  // A small model still writes lists and **bold** now and then: lines starting with a dash become a list,
  // and the stars are dropped.
  function prose(text) {
    const box = el('div', 'ch-says');
    let ul = null;
    text.replace(/\*\*|__|^#+ /gm, '').replace(DATES, (all, k) => sayDate(k)).split('\n').forEach(line => {
      const item = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
      if (item) { if (!ul) box.append(ul = el('ul')); ul.append(el('li', null, item[1])); return; }
      ul = null;
      if (line.trim()) box.append(el('p', null, line.trim()));
    });
    return box;
  }

  function changes(t) {
    const n = t.items.length;
    if (t.state === 'waiting') {
      const card = el('section', 'ch-card');
      card.setAttribute('aria-label', 'Changes to approve');
      card.append(el('h3', null, n === 1 ? 'Make this change?' : `Make these ${n} changes?`));
      const ul = el('ul');
      t.items.forEach(i => {
        const li = el('li'), dl = el('dl');
        li.append(el('h4', null, i.title));
        i.rows.forEach(([name, from, to]) => {
          const dd = el('dd');
          if (from) { dd.append(el('span', 'sr-only', 'was '), el('s', null, from), el('span', 'sr-only', ' becomes ')); }
          dd.append(el('b', null, to || 'None'));
          dl.append(el('dt', null, name), dd);
        });
        if (i.rows.length) li.append(dl);
        if (i.note) li.append(el('p', 'ch-note', i.note));
        ul.append(li);
      });
      const acts = el('div', 'ch-acts');
      acts.append(btn('Approve', 'primary', () => Chat.approve()), btn('Not now', 'soft', () => { Chat.decline(); input.focus(); }));
      card.append(ul, acts);
      return card;
    }
    const ran = t.items.filter(i => i.ran);
    const said = { done: ran.length === 1 ? '1 change made' : `${ran.length} changes made`, undone: 'Undone', declined: 'Not changed', failed: 'Nothing was changed' }[t.state] || '';
    const box = el('div', 'ch-fin'), words = el('div');
    words.append(el('p', null, said));
    if (t.state !== 'failed') t.items.filter(i => i.ran || t.state === 'declined').forEach(i => words.append(el('p', 'ch-note', i.title + (i.rows.length ? ': ' + i.rows.map(r => r[2] || 'none').join(', ') : ''))));
    t.items.filter(i => i.problem).forEach(i => words.append(el('p', 'ch-note', `${i.title}: ${i.problem}`)));
    box.append(words);
    if (t.state === 'done' && !t.noUndo) box.append(btn('Undo', 'soft', () => Chat.undo(t)));
    return box;
  }

  const sigOf = t => t.who === 'changes' ? t.state + !!t.noUndo + t.items.map(i => i.problem || '').join('|') : t.text;
  const make = t => t.who === 'you' ? el('p', 'ch-you', t.text) : t.who === 'changes' ? changes(t) : prose(t.text);

  function drawLog() {
    const turns = Chat.turns.filter(t => t.who === 'changes' || t.text);
    for (const [t, d] of drawn) if (!turns.includes(t)) { d.node.remove(); drawn.delete(t); }
    turns.forEach(t => {
      const sig = sigOf(t), old = drawn.get(t);
      if (old && old.sig === sig) return;
      const node = make(t);
      if (old) old.node.replaceWith(node); else log.append(node);
      drawn.set(t, { node, sig });
    });
    log.setAttribute('aria-busy', String(Chat.busy));
  }

  function draw() {
    if (!visible()) return;
    const nearEnd = scrollY > end() - 140;
    const status = Chat.status, off = status === 'off', halt = HALTS[status], turns = Chat.turns, fresh = !turns.length;
    drawLog();
    $('chatOff').hidden = !off;
    $('chatStart').hidden = off || !fresh;
    $('chatTop').hidden = off || fresh;
    log.hidden = off || fresh;
    $('chatReads').hidden = off;
    document.querySelectorAll('#chatReads [data-chatswitch]').forEach(b => b.setAttribute('aria-checked', String(Chat.switchOn(b.dataset.chatswitch))));

    // under the conversation: what it's doing, or what went wrong
    const last = turns.at(-1), writing = last && last.who === 'chat' && last.text && last.writing;
    const doing = Chat.busy && !writing ? (slow ? 'Still working. The first answer after a break is slow.' : 'Thinking') : !Chat.busy && warming && !halt ? 'Getting ready. This can take up to a minute the first time.' : '';
    $('chatDoing').hidden = off || !doing;
    $('chatDoingText').textContent = doing;
    const err = !halt && !Chat.busy && Chat.error, box = $('chatError');
    box.hidden = off || !err;
    box.textContent = '';
    if (err) {
      box.append(el('p', null, err.text));
      if (err.retry) box.append(btn('Try again', 'small', () => Chat.retry()));
    }

    $('chatHalt').hidden = off || !halt;
    form.hidden = off || !!halt;
    if (halt) { $('chatHaltTitle').textContent = halt[0]; $('chatHaltText').textContent = halt[1]; }
    input.placeholder = Chat.waiting ? 'Or say what to change' : 'Ask or change something';
    const send = $('chatSend');
    send.classList.toggle('stop', Chat.busy);
    send.setAttribute('aria-label', Chat.busy ? 'Stop' : 'Send');

    if (Chat.busy !== wasBusy) {
      wasBusy = Chat.busy;
      clearTimeout(slowTimer);
      slow = false;
      if (wasBusy) slowTimer = setTimeout(() => { slow = true; draw(); }, 12000);
    }
    if (nearEnd && !fresh) toEnd();
  }
  // the end of the conversation: in a narrow window "What it can read" comes after it
  const end = () => scrollY + document.querySelector('.ch-talk').getBoundingClientRect().bottom - innerHeight + parseFloat(getComputedStyle(document.querySelector('.ch-put')).bottom || 0);
  const toEnd = () => window.scrollTo(0, end());

  async function say(text) {
    if (!text.trim() || Chat.busy) return;
    input.value = '';
    const sent = Chat.send(text);
    toEnd();
    if (!await sent && !input.value) input.value = text;   // not sent (Ollama was closed since): keep the words
  }

  async function ready() {
    if (warming) return;
    warming = true;
    draw();
    try { await Chat.warm(); } finally { warming = false; draw(); }
  }

  // called by showTab
  function open() {
    draw();
    if (Chat.status === 'off') return;
    ready();
    if (!form.hidden && matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true });
  }

  EXAMPLES.forEach(t => $('chatTry').append(btn(t, '', () => say(t))));
  Object.entries({ journal: 'Lets it read the entries you ask about.', budget: 'Lets it read the term you ask about.' }).forEach(([name, says]) => {
    const b = btn('', 'ch-switch', () => Chat.setSwitch(name, !Chat.switchOn(name)));
    b.dataset.chatswitch = name;
    b.setAttribute('role', 'switch');
    b.append(el('b', null, Chat.switches[name].name), el('i'), el('small', null, says));
    $('chatSwitches').append(b);
  });
  document.querySelectorAll('[data-chatguide]').forEach(a => { a.href = GUIDE; });
  form.addEventListener('submit', e => { e.preventDefault(); if (Chat.busy) Chat.stop(); else say(input.value); });
  $('chatNew').addEventListener('click', () => { Chat.clear(); window.scrollTo(0, 0); input.focus(); });
  $('chatOn').addEventListener('click', () => { Chat.setSwitch('on', true); open(); });
  $('chatTurnOff').addEventListener('click', () => { Chat.setSwitch('on', false); window.scrollTo(0, 0); });
  $('chatRetry').addEventListener('click', async e => {
    e.target.disabled = true;
    try { await Chat.check(); } finally { e.target.disabled = false; }
    if (Chat.status !== 'ready') { toast('Still can\'t reach the AI'); return; }
    if (Chat.error && Chat.error.retry) Chat.retry(); else ready();
    input.focus();
  });
  Chat.onChange = draw;

  return { open };
})();
