'use strict';
// Jarvis web: same encrypted ntfy relay as the iPhone app (Shared/Relay.swift, core/golos.py).
// Phone/web -> <topic>-up, bot -> <topic>-dn; AES-256-GCM over raw deflate JSON.

const $ = (s, r = document) => r.querySelector(s);
const enc = new TextEncoder(), dec = new TextDecoder();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const LS = {
  get(k, d) { try { const v = localStorage.getItem('jw.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('jw.' + k, JSON.stringify(v)); } catch {} },
  del(k) { localStorage.removeItem('jw.' + k); },
};

// ---------- crypto ----------
function b64e(u8) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64d(s) {
  s = s.trim().replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const b = atob(s), u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
const through = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

class Box {
  static async make(key) {
    const b = new Box();
    b.key = await crypto.subtle.importKey('raw', b64d(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
    return b;
  }
  async encrypt(u8) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, u8));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return out;
  }
  async decrypt(u8) {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.subarray(0, 12) }, this.key, u8.subarray(12)));
  }
  async seal(obj) {
    return b64e(await this.encrypt(await through(enc.encode(JSON.stringify(obj)), new CompressionStream('deflate-raw'))));
  }
  async open(s) {
    return JSON.parse(dec.decode(await through(await this.decrypt(b64d(s)), new DecompressionStream('deflate-raw'))));
  }
}

function parsePairing(s) {
  const t = (s || '').trim();
  if (!t.startsWith('golos:')) return null;
  const p = t.slice(6).split('|');
  if (p.length !== 3) return null;
  try {
    const u = new URL(p[0]);
    if (!/^https?:$/.test(u.protocol) || !/^[A-Za-z0-9_-]+$/.test(p[1]) || b64d(p[2]).length !== 32) return null;
  } catch { return null; }
  return { server: p[0], topic: p[1], key: p[2] };
}

// ---------- relay ----------
const LIMIT = 3900;
const FALLBACK_TYPES = new Set(['reply', 'reply_options', 'reply_recovery', 'history', 'effort', 'reply_draft', 'wf_data']);

class Relay {
  constructor(pairing, box, onEvent, onOnline) {
    Object.assign(this, { pairing, box, onEvent, onOnline });
    this.base = pairing.server.replace(/\/+$/, '') + '/' + pairing.topic;
    const host = new URL(pairing.server).host;
    this.fallbackBase = `https://${host === 'ntfy.sh' ? 'ntfy.envs.net' : 'ntfy.sh'}/${pairing.topic}`;
    this.ctrl = new AbortController();
  }
  start() { this.listen(this.base, false); this.listen(this.fallbackBase, true); }
  stop() { this.ctrl.abort(); }

  async listen(base, fallback) {
    const ck = 'cursor.' + base;
    let pause = 1;
    while (!this.ctrl.signal.aborted) {
      const cur = LS.get(ck, null);
      const since = cur && Date.now() - cur.at < 30 * 60e3 ? cur.id : '10m';
      try {
        const r = await fetch(`${base}-dn/json?since=${encodeURIComponent(since)}`, { signal: this.ctrl.signal, cache: 'no-store' });
        if (r.status === 429) pause = Math.max(pause, 30);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        if (!fallback) this.onOnline(true);
        pause = 1;
        const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await rd.read();
          if (done) break;
          buf += value;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            let ev;
            try { ev = JSON.parse(line); } catch { continue; }
            if (ev.event !== 'message') continue;
            try {
              const o = await this.box.open(ev.message);
              if (!fallback || FALLBACK_TYPES.has(o.type)) this.onEvent(o);
            } catch {}
            LS.set(ck, { id: ev.id, at: Date.now() });
          }
        }
      } catch (e) {
        if (this.ctrl.signal.aborted) return;
      }
      if (!fallback) this.onOnline(false);
      await sleep(pause * 1000);
      pause = Math.min(pause * 2, fallback ? 60 : 15);
    }
  }

  async publish(obj, attachment, base = this.base) {
    let body = await this.box.seal(obj);
    let att = attachment ? await this.box.encrypt(attachment) : null;
    if (!att && body.length > LIMIT) {
      att = await this.box.encrypt(enc.encode(body));
      body = await this.box.seal({ type: 'sealed_request', id: obj.id });
    }
    // plain text body = simple CORS request (no preflight, half the ntfy rate budget); attachments need headers
    const init = att ? { method: 'PUT', headers: { 'X-Message': body, Filename: 'v.bin' }, body: att }
      : { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body };
    init.cache = 'no-store';
    try {
      const r = await fetch(base + '-up', init);
      // the relay host shares this quota with the bot when the browser runs on bloody: back off hard
      if (r.status === 429) this.pausedUntil = Date.now() + 30e3;
      if (!r.ok) return false;
      return (await r.json()).message === body;
    } catch { return false; }
  }

  // Returns the request id once ntfy accepted it (or null).
  async send(type, fields = {}, { attachment = null, durable = false, id = crypto.randomUUID().toUpperCase() } = {}) {
    const obj = { ...fields, v: 1, id, type, ts: Math.floor(Date.now() / 1000) };
    if (durable) obj.durable = true;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (this.pausedUntil > Date.now()) await sleep(this.pausedUntil - Date.now());
      if (await this.publish(obj, attachment)) return id;
      if (attempt === 1 && await this.publish(obj, attachment, this.fallbackBase)) return id;
      await sleep(1500 * (attempt + 1));
    }
    return null;
  }
}

// ---------- state ----------
const S = {
  pairing: LS.get('pairing', null),
  sessions: LS.get('sessions', []),
  mode: LS.get('mode', 'today'),
  lastSession: LS.get('lastSession', 'bot'),
  cards: LS.get('cards', []),
  cardsRevision: LS.get('cardsRevision', 0),
  limits: LS.get('limits', {}),
  gptLimits: LS.get('gptLimits', {}),
  efforts: LS.get('efforts', {}),
  claudeEfforts: LS.get('claudeEfforts', {}),
  engine: LS.get('engine', ''),
  waiting: LS.get('waiting', {}),   // id -> {mode, at, acked, tries}
  unread: LS.get('unread', {}),
  drafts: {},                       // re -> {mode, text, revision, at}
  suggestions: {},
  sendStates: {},                   // reply token -> state
  edits: {},                        // reply token -> edited text
  effortPending: null,
  online: false,
};
let relay = null;
const chats = {};
const chat = m => (chats[m] ??= LS.get('chat.' + m, []));
const saveChat = m => LS.set('chat.' + m, chat(m).slice(-80));
const saveWaiting = () => LS.set('waiting', S.waiting);
const label = m => m === 'today' ? 'Today' : m === 'tasks' ? 'Tasks' : (S.sessions.find(s => s.mode === m)?.label || m);
const isView = m => m === 'today' || m === 'tasks';  // not a session tab

// multipart texts (history, reply, today ...), keyed by type/re/batch; done batches are ignored
const parts = new Map(), doneBatches = [];
function assemble(e) {
  const of = e.of || 1;
  const key = `${e.type}|${e.re}|${e.batch || ''}|${of}`;
  if (doneBatches.includes(key)) return null;
  if (of === 1) { remember(key); return e.text ?? ''; }
  const got = parts.get(key) || {};
  got[e.part || 1] = e.text ?? '';
  parts.set(key, got);
  if (Object.keys(got).length < of) return null;
  parts.delete(key);
  remember(key);
  let s = '';
  for (let i = 1; i <= of; i++) s += got[i] ?? '';
  return s;
}
function remember(k) { doneBatches.push(k); if (doneBatches.length > 300) doneBatches.splice(0, 100); }

// ---------- events ----------
function onEvent(e) {
  const re = e.re || '';
  switch (e.type) {
    case 'state': {
      if (Array.isArray(e.sessions)) {
        const seen = new Set();
        S.sessions = e.sessions.filter(s => s.mode && s.mode !== 'docs' && !seen.has(s.mode) && seen.add(s.mode))
          .map(s => ({ mode: s.mode, label: s.label || s.mode }));
        LS.set('sessions', S.sessions);
      }
      if (e.limits && Object.keys(e.limits).length) setLimits(e.limits);
      if (e.gptLimits) { S.gptLimits = e.gptLimits; LS.set('gptLimits', e.gptLimits); }
      applyEfforts(e);
      if (e.engine) { S.engine = e.engine; LS.set('engine', e.engine); }
      if (e.server && S.pairing && e.server !== S.pairing.server) { S.pairing.server = e.server; LS.set('pairing', S.pairing); connect(); return; }
      renderTabs(); renderLimits(); renderHeader();
      break;
    }
    case 'limits': setLimits(e); renderLimits(); break;
    case 'gptLimits': if (e.usage) { S.gptLimits = e.usage; LS.set('gptLimits', e.usage); renderLimits(); } break;
    case 'engine': if (e.engine) { S.engine = e.engine; LS.set('engine', e.engine); } break;
    case 'effort': applyEfforts(e); S.effortPending = null; renderHeader(); renderEffort(); break;
    case 'wf_data': wfData(e); break;
    case 'ack': case 'live': case 'progress': markAcked(re); break;
    case 'stopped': clearWaiting(re); renderChat(); break;
    case 'error':
      if (S.waiting[re]) {
        const m = S.waiting[re].mode;
        clearWaiting(re);
        chat(m).push({ id: 'e' + re, mine: false, text: e.text || 'Error', replyTo: re });
        saveChat(m); renderChat();
      }
      break;
    case 'resend': {
      const w = S.waiting[re];
      if (w) resend(re);
      break;
    }
    case 'reply_draft': {
      if (!e.mode || !e.text) break;
      const d = S.drafts[re];
      if (d && d.revision >= e.revision) break;
      S.drafts[re] = { mode: e.mode, text: e.text, revision: e.revision || 0, at: Date.now() };
      markAcked(re);
      if (e.mode === S.mode) renderChat();
      break;
    }
    case 'reply': case 'last': {
      const text = assemble(e);
      if (text == null) break;
      const m = e.mode || S.waiting[re]?.mode;
      if (!m) break;
      delete S.drafts[re];
      clearWaiting(re);
      const content = e.empty || !text ? 'No reply' : text;
      const c = chat(m);
      const prev = c.find(i => i.replyTo === re);
      if (prev) { prev.text = content; }
      else {
        const last = [...c].reverse().find(i => !i.mine);
        if (last && !last.replyTo && last.text === content) last.replyTo = re;
        else c.push({ id: 'r' + re, mine: false, text: content, replyTo: re });
      }
      saveChat(m);
      if (m !== S.mode && !e.lookup) markUnread(m);
      if (m === S.mode) renderChat();
      break;
    }
    case 'reply_options': {
      const text = assemble(e);
      if (text == null || !e.mode) break;
      try {
        const opts = JSON.parse(text);
        const item = [...chat(e.mode)].reverse().find(i => i.replyTo === re);
        if (item) { item.options = opts; saveChat(e.mode); if (e.mode === S.mode) renderChat(); }
      } catch {}
      break;
    }
    case 'history': {
      const text = assemble(e);
      if (text == null || !e.mode) break;
      let arr;
      try { arr = JSON.parse(text); } catch { break; }
      const before = chat(e.mode).filter(i => !i.mine).length;
      mergeHistory(e.mode, arr);
      // finished turns: drafts of this tab are superseded by the transcript
      for (const [id, d] of Object.entries(S.drafts)) if (d.mode === e.mode && !S.waiting[id]) delete S.drafts[id];
      if (re.startsWith('sync-') && e.mode !== S.mode && chat(e.mode).filter(i => !i.mine).length > before) markUnread(e.mode);
      if (e.mode === S.mode) renderChat();
      break;
    }
    case 'today': {
      const text = assemble(e);
      if (text == null || (e.schema ?? 1) !== 1) break;
      const rev = e.revision || 0;
      if (rev && rev < S.cardsRevision) break;
      try {
        S.cards = JSON.parse(text);
        S.cardsRevision = rev;
        LS.set('cards', S.cards); LS.set('cardsRevision', rev);
        renderCards();
      } catch {}
      break;
    }
    case 'prompt_suggestion':
      if (e.mode) { S.suggestions[e.mode] = (e.text || '').trim(); if (e.mode === S.mode) renderInputHint(); }
      break;
    case 'reply_send_state':
      if (e.target && e.state && e.state !== 'ready' && S.sendStates[e.target] !== 'sent') {
        S.sendStates[e.target] = e.state;
        updateReplyCards();
      }
      break;
  }
}

function setLimits(l) {
  S.limits = { s: l.s, w: l.w, sr: l.sr, wr: l.wr, lvl: l.lvl, msg: l.msg, weeklyRisk: l.weeklyRisk };
  LS.set('limits', S.limits);
}
function applyEfforts(e) {
  if (e.efforts) { S.efforts = e.efforts; LS.set('efforts', e.efforts); }
  if (e.claudeEfforts) { S.claudeEfforts = e.claudeEfforts; LS.set('claudeEfforts', e.claudeEfforts); }
}
function markAcked(id) {
  const w = S.waiting[id];
  if (!w || w.acked) return;
  w.acked = true; saveWaiting();
  const it = chat(w.mode).find(i => i.id === id);
  if (it) { it.status = 'sent'; saveChat(w.mode); }
  if (w.mode === S.mode) renderChat();
}
function clearWaiting(id) {
  const w = S.waiting[id];
  if (!w) return;
  delete S.waiting[id]; saveWaiting();
  const it = chat(w.mode).find(i => i.id === id);
  if (it) { it.status = 'sent'; saveChat(w.mode); }
}
function markUnread(m) { S.unread[m] = true; LS.set('unread', S.unread); renderTabs(); }

const norm = s => (s || '').replace(/\s+/g, ' ').trim();
function mergeHistory(m, arr) {
  const hist = arr.filter(x => typeof x.text === 'string')
    .map(x => ({ id: 'h' + hashStr((x.mine ? 'm' : 'r') + x.text), mine: !!x.mine, text: x.text, options: x.options }));
  const local = chat(m);
  let head = [];
  if (hist.length) {
    const first = hist[0];
    for (let j = local.length - 1; j >= 0; j--) {
      if (local[j].mine === first.mine && norm(local[j].text) === norm(first.text)) { head = local.slice(0, j); break; }
    }
  }
  // keep reply links and states found locally
  for (const h of hist) {
    const l = local.find(i => i.mine === h.mine && norm(i.text) === norm(h.text));
    if (l) { h.id = l.id; if (l.replyTo) h.replyTo = l.replyTo; if (l.status) h.status = l.status; }
  }
  const histTexts = new Set(hist.filter(h => h.mine).map(h => norm(h.text)));
  const pending = local.filter(i => i.mine && S.waiting[i.id] && !histTexts.has(norm(i.text)) && !head.includes(i));
  chats[m] = [...head, ...hist, ...pending];
  saveChat(m);
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

// ---------- actions ----------
async function sendText(text, m = S.mode) {
  text = text.trim();
  if (!text || !relay) return;
  if (isView(m)) m = S.lastSession;
  const id = crypto.randomUUID().toUpperCase();
  chat(m).push({ id, mine: true, text, status: 'sending' });
  S.waiting[id] = { mode: m, at: Date.now(), acked: false, tries: 1, text };
  saveChat(m); saveWaiting();
  if (m !== S.mode) switchTo(m); else renderChat(true);
  const ok = await relay.send('msg', { text, mode: m, replyDrafts: true, replyFallback: true }, { durable: true, id });
  if (!ok) {
    const it = chat(m).find(i => i.id === id);
    if (it && it.status === 'sending') { it.status = 'failed'; saveChat(m); renderChat(); }
  }
}
async function resend(id) {
  const w = S.waiting[id];
  if (!w || !relay) return;
  w.tries = (w.tries || 1) + 1; saveWaiting();
  const ok = await relay.send('msg', { text: w.text, mode: w.mode, replyDrafts: true, replyFallback: true }, { durable: true, id });
  const it = chat(w.mode).find(i => i.id === id);
  if (it && !w.acked) { it.status = ok ? 'sending' : 'failed'; saveChat(w.mode); if (w.mode === S.mode) renderChat(); }
}
// durable requests: resend until the relay acknowledges (it de-duplicates by id)
setInterval(() => {
  const now = Date.now();
  for (const [id, w] of Object.entries(S.waiting)) {
    if (now - w.at > 6 * 3600e3) { clearWaiting(id); continue; }
    if (!w.acked && S.online && now - (w.last || w.at) > 25e3 && (w.tries || 1) < 8) { w.last = now; resend(id); }
  }
  for (const [id, d] of Object.entries(S.drafts)) if (now - d.at > 10 * 60e3 && !S.waiting[id]) delete S.drafts[id];
}, 5000);

function stopRequest(id) {
  if (!relay) return;
  relay.send('stop', { target: id }, { durable: true });
  clearWaiting(id); delete S.drafts[id]; renderChat();
}

let switchTimer = 0, todayAt = 0;
function switchTo(m) {
  if (m === S.mode) return;
  S.mode = m; LS.set('mode', m);
  if (!isView(m)) { S.lastSession = m; LS.set('lastSession', m); }
  delete S.unread[m]; LS.set('unread', S.unread);
  renderAll();
  // one request per settled tab (fast Alt+arrow browsing must not burn the ntfy quota)
  clearTimeout(switchTimer);
  switchTimer = setTimeout(() => {
    if (S.mode === 'today') { if (Date.now() - todayAt > 60e3) { todayAt = Date.now(); relay?.send('today'); } }
    else if (S.mode !== 'tasks') relay?.send('switch', { mode: S.mode, layoutSchema: 1 });
  }, 600);
  $('#input')?.focus();
}

function hello() {
  if (!relay) return;
  relay.send('hello', { layoutSchema: 1, mode: isView(S.mode) ? S.lastSession : S.mode, replyDrafts: true,
    replyFallback: true, uiRevision: 4102444800 });
  todayAt = Date.now();
  relay.send('today');
  setTimeout(tasksTick, 3000);  // Tasks badge, then every few minutes
}

function setEffort(engine, level) {
  if (!relay) return;
  const prev = { efforts: { ...S.efforts }, claudeEfforts: { ...S.claudeEfforts } };
  if (engine === 'claude') S.claudeEfforts[S.lastSession] = level; else S.efforts.gpt = level;
  const token = {};
  S.effortPending = token;
  renderHeader(); renderEffort();
  relay.send('effort', { engine, level, mode: S.lastSession });
  setTimeout(() => {
    if (S.effortPending !== token) return;
    S.effortPending = null; S.efforts = prev.efforts; S.claudeEfforts = prev.claudeEfforts;
    renderHeader(); renderEffort();
  }, 15000);
}

async function sendReplyDraft(token) {
  if (!relay || (S.sendStates[token] || 'ready') !== 'ready') return;
  const card = document.querySelector(`.rcard[data-token="${token}"]`);
  const original = card?.dataset.original ?? '';
  const edited = S.edits[token];
  S.sendStates[token] = 'sending'; updateReplyCards();
  let ok;
  if (edited != null && edited !== original) {
    const data = enc.encode(edited);
    ok = await relay.send('reply_send', { target: token, edited: true, digest: hex(await crypto.subtle.digest('SHA-256', data)) }, { attachment: data });
  } else ok = await relay.send('reply_send', { target: token });
  if (!ok) { S.sendStates[token] = 'failed'; updateReplyCards(); }
}

// ---------- markdown ----------
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function inline(s) {
  return s.split(/(`[^`\n]+`)/).map(p => {
    if (p.length > 2 && p[0] === '`' && p.endsWith('`')) {
      const c = p.slice(1, -1);
      return `<code class="copy" data-copy="${esc(c)}" title="Copy">${esc(c)}</code>`;
    }
    return esc(p)
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(?<!href=")(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"&])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }).join('');
}
function md(text) {
  const L = text.replace(/\r\n/g, '\n').split('\n');
  let html = '', para = [];
  const flush = () => { if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; };
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    const fence = l.match(/^(`{3,})\s*(.*)$/);
    if (fence) {
      flush();
      const f = fence[1], info = fence[2].trim(), body = [];
      i++;
      while (i < L.length && !(L[i].startsWith(f) && /^`+\s*$/.test(L[i]))) body.push(L[i++]);
      const code = body.join('\n');
      const rid = info.match(/^reply-id ([a-f0-9]{32}) (.+)$/);
      if (rid) html += replyCard(rid[1], rid[2], code);
      else html += `<div class="code"><button class="mini copybtn" data-copy="${esc(code)}">Copy</button><pre>${esc(code)}</pre></div>`;
      continue;
    }
    const qn = l.match(/^([^\n]{1,120}):\s*$/);
    if (qn && /^>/.test(L[i + 1] || '')) {
      flush();
      const body = [];
      while (i + 1 < L.length && /^>/.test(L[i + 1])) body.push(L[++i].replace(/^> ?/, ''));
      html += `<div class="quote"><div class="qname">${esc(qn[1])}</div><div>${body.map(inline).join('<br>')}</div></div>`;
      continue;
    }
    if (/^>/.test(l)) {
      flush();
      const body = [l.replace(/^> ?/, '')];
      while (i + 1 < L.length && /^>/.test(L[i + 1])) body.push(L[++i].replace(/^> ?/, ''));
      html += `<div class="quote">${body.map(inline).join('<br>')}</div>`;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || '')) {
      flush();
      const row = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      let t = `<div class="tablewrap"><table><thead><tr>${row(l).map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>`;
      i++;
      while (i + 1 < L.length && /^\s*\|.*\|\s*$/.test(L[i + 1])) t += `<tr>${row(L[++i]).map(c => `<td>${c}</td>`).join('')}</tr>`;
      html += t + '</tbody></table></div>';
      continue;
    }
    const h = l.match(/^#{1,6}\s+(.*)$/);
    if (h) { flush(); html += `<p><b>${inline(h[1])}</b></p>`; continue; }
    const li = l.match(/^(\s*)[-*•]\s+(.*)$/);
    if (li) { flush(); html += `<div class="li" style="margin-left:${Math.min(li[1].length, 8) * 6}px">${inline(li[2])}</div>`; continue; }
    if (!l.trim()) { flush(); continue; }
    para.push(l);
  }
  flush();
  return html;
}
function replyCard(token, dest, text) {
  if (!S.sendStates[token]) { S.sendStates[token] = 'ready'; relay?.send('reply_send_status', { target: token }); }
  const v = S.edits[token] ?? text;
  return `<div class="rcard" data-token="${token}" data-original="${esc(text)}">
    <div class="rhead"><span>Reply</span><span class="rdest">${esc(dest)}</span></div>
    <textarea class="redit" rows="${Math.min(10, v.split('\n').length + 1)}">${esc(v)}</textarea>
    <div class="ract"><button class="mini copybtn" data-copyfrom="1">Copy</button><button class="mini rsend">Send</button></div>
  </div>`;
}
function updateReplyCards() {
  document.querySelectorAll('.rcard').forEach(c => {
    const st = S.sendStates[c.dataset.token] || 'ready';
    const b = c.querySelector('.rsend');
    b.textContent = { ready: 'Send', sending: 'Sending', sent: '✓ Sent', failed: '✗ Failed' }[st] || 'Send';
    b.disabled = st !== 'ready';
    c.classList.toggle('sent', st === 'sent');
    c.querySelector('.redit').readOnly = st !== 'ready';
  });
}

// ---------- render ----------
const htmlCache = new Map();
function msgHTML(text) {
  let h = htmlCache.get(text);
  if (h === undefined || text.includes('reply-id ')) { h = md(text); htmlCache.set(text, h); if (htmlCache.size > 400) htmlCache.clear(); }
  return h;
}

function renderAll() { renderTabs(); renderHeader(); renderCards(); renderChat(true); renderLimits(); renderInputHint(); renderTasks(); xpShow(); if (S.mode === 'tasks') tasksTick(); }

function renderTabs() {
  const nav = $('#tabs');
  if (!nav) return;
  const running = T.data?.running?.length || 0, needs = (T.data?.needs?.length || 0) + (T.data?.failed?.length || 0);
  const items = [{ mode: 'today', label: 'Today' }, { mode: 'tasks', label: 'Tasks', count: running, alert: needs }, ...S.sessions];
  nav.innerHTML = items.map((s, i) => `<button class="tab${s.mode === S.mode ? ' on' : ''}${S.unread[s.mode] ? ' unread' : ''}${Object.values(S.waiting).some(w => w.mode === s.mode) ? ' busy' : ''}" data-mode="${esc(s.mode)}" title="${i < 9 ? 'Alt+' + (i + 1) : ''}">${esc(s.label)}${s.count ? `<span class="cnt">${s.count}</span>` : ''}${s.alert ? `<span class="cnt alert">${s.alert}</span>` : ''}</button>`).join('');
}

function renderHeader() {
  const t = $('#title');
  if (!t) return;
  t.textContent = label(S.mode);
  const lvl = S.claudeEfforts[S.lastSession] || S.efforts.claude || 'auto';
  const b = $('#bolt');
  b.querySelector('span').textContent = cap(lvl);
  b.classList.toggle('pending', !!S.effortPending);
  b.title = `Effort · ${label(S.lastSession)}`;
  $('#composer').classList.toggle('hidden', false);
}
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';

function renderEffort() {
  const p = $('#effortpop');
  if (p.hidden) return;
  const row = (engine, levels, cur) => `<div class="erow"><span class="elabel">${engine === 'claude' ? 'Claude' : 'GPT'}</span>${
    ['auto', ...levels].map(l => `<button class="chip${l === cur ? ' on' : ''}" data-engine="${engine}" data-level="${l}">${l === 'xhigh' ? 'XHigh' : cap(l)}</button>`).join('')}</div>`;
  p.innerHTML = row('claude', ['low', 'medium', 'high', 'max'], S.claudeEfforts[S.lastSession] || 'auto')
    + row('gpt', ['low', 'medium', 'high', 'xhigh', 'max'], S.efforts.gpt || 'auto');
}

function renderCards() {
  const box = $('#cards');
  if (!box) return;
  const today = S.mode === 'today';
  const list = S.mode === 'tasks' ? [] : S.cards.filter(c => today ? !c.home : c.home === S.mode)
    .filter(c => !(c.id === 'app-update' || c.food));
  list.sort((a, b) => (b.wide ? 1 : 0) - (a.wide ? 1 : 0));
  box.innerHTML = list.map(cardHTML).join('');
  box.hidden = !list.length;
  document.body.classList.toggle('todaymode', today);
}
function cardHTML(c) {
  const eta = c.eta ? etaText(c.eta) : '';
  const prog = typeof c.progress === 'number' ? `<div class="bar"><i style="width:${Math.max(0, Math.min(1, c.progress)) * 100}%"></i></div>` : '';
  const bars = Array.isArray(c.bars) ? c.bars.map(b => {
    const tot = Math.max(1, b.total || b.segs?.reduce((a, s) => a + (s.n || 0), 0) || 1);
    return `<div class="fbar"><span>${esc(String(b.label || ''))}</span><div>${(b.segs || []).map((s, i) => `<i class="s${i % 5}" style="width:${(s.n || 0) / tot * 100}%" title="${esc(String(s.k))} ${s.n}"></i>`).join('')}</div></div>`;
  }).join('') : '';
  const lines = Array.isArray(c.lines) && c.lines.length ? `<div class="clines">${c.lines.slice(0, 8).map(l => `<div>${esc(String(l))}</div>`).join('')}</div>` : '';
  const live = Array.isArray(c.live) && c.live.length ? `<div class="clines">${c.live.slice(0, 6).map(l => `<div>${esc(String(l.title || l.text || ''))}</div>`).join('')}</div>` : '';
  const clickable = c.actions?.length || c.ask || c.url || c.link;
  return `<div class="card${c.wide ? ' wide' : ''}${c.urgent ? ' urgent' : ''}${clickable ? ' click' : ''}" data-id="${esc(String(c.id))}">
    <div class="ctitle">${esc(c.key ? `${c.key} · ${c.status || ''}` : c.title || '')}</div>
    ${c.value ? `<div class="cvalue">${esc(String(c.value))}</div>` : ''}
    ${c.key && c.title ? `<div class="csub">${esc(c.title)}</div>` : ''}
    ${c.sub ? `<div class="csub">${esc(String(c.sub))}</div>` : ''}
    ${eta ? `<div class="csub">${eta}</div>` : ''}
    ${prog}${bars || lines}${live}
  </div>`;
}
function etaText(t) {
  const s = t - Date.now() / 1000;
  if (s <= 0) return 'any moment';
  return s < 90 ? `~${Math.round(s)} s` : `~${Math.round(s / 60)} min`;
}

function nearBottom(el) { return el.scrollHeight - el.scrollTop - el.clientHeight < 120; }
function renderChat(forceBottom = false) {
  const box = $('#chat');
  if (!box) return;
  const today = isView(S.mode);
  $('#chatwrap').hidden = today;
  if (today) return;
  const stick = forceBottom || nearBottom(box);
  const items = chat(S.mode);
  let html = items.map(it => {
    const w = it.mine && S.waiting[it.id];
    const st = it.mine ? (it.status === 'failed' ? '<span class="st bad" title="Not sent, click to retry">✗</span>'
      : w && !w.acked ? '<span class="st dim">·</span>' : it.status ? '<span class="st">✓</span>' : '') : '';
    const stop = w ? `<button class="mini stop" data-stop="${it.id}" title="Stop">✗</button>` : '';
    const opts = !it.mine && it.options?.length && it === items[items.length - 1]
      ? `<div class="opts">${it.options.map(o => `<button class="chip opt" data-reply="${esc(o.reply)}">${esc(o.title)}</button>`).join('')}</div>` : '';
    return `<div class="msg ${it.mine ? 'mine' : 'bot'}" data-id="${esc(it.id)}"${it.status === 'failed' ? ' data-retry="1"' : ''}>
      <div class="bubble">${it.mine ? `<p>${inline(it.text).replace(/\n/g, '<br>')}</p>` : msgHTML(it.text)}${opts}</div>
      ${it.mine ? `<div class="meta">${stop}${st}</div>` : ''}</div>`;
  }).join('');
  const drafts = Object.entries(S.drafts).filter(([, d]) => d.mode === S.mode);
  for (const [, d] of drafts) html += `<div class="msg bot draft"><div class="bubble">${md(d.text)}<span class="caret"></span></div></div>`;
  const waiting = Object.entries(S.waiting).filter(([id, w]) => w.mode === S.mode && !S.drafts[id]);
  if (waiting.length) html += `<div class="msg bot typing"><div class="bubble"><i></i><i></i><i></i></div></div>`;
  if (!items.length && !drafts.length) html = `<div class="empty">${esc(label(S.mode))}</div>`;
  box.innerHTML = html;
  updateReplyCards();
  if (stick) box.scrollTop = box.scrollHeight;
  renderTabs();
}

function renderInputHint() {
  const i = $('#input');
  if (!i) return;
  const sug = S.suggestions[S.mode];
  i.placeholder = sug ? `${sug}  ·  Tab` : (isView(S.mode) ? `Message ${label(S.lastSession)}` : 'Message');
}

function renderLimits() {
  const l = S.limits, g = S.gptLimits;
  const alarm = l.weeklyRisk || (l.lvl ?? 0) >= 2 || (l.w ?? 0) > 80 || (l.s ?? 0) > 80;
  const ring = $('#ring');
  if (ring) {
    const C = 2 * Math.PI * 15, c2 = 2 * Math.PI * 10;
    ring.innerHTML = `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" class="trk"/><circle cx="20" cy="20" r="15" class="arc w" stroke-dasharray="${C * (l.w || 0) / 100} ${C}"/>
      <circle cx="20" cy="20" r="10" class="trk"/><circle cx="20" cy="20" r="10" class="arc s" stroke-dasharray="${c2 * (l.s || 0) / 100} ${c2}"/></svg>
      <div class="rtext"><b>${l.w ?? '–'}%</b><span>week</span></div>`;
    ring.classList.toggle('alarm', !!alarm);
  }
  const p = $('#limitspop');
  if (p && !p.hidden) {
    const row = (name, pct, reset) => `<div class="lrow"><span>${name}</span><div class="bar"><i style="width:${Math.min(100, pct || 0)}%"></i></div><b>${pct ?? '–'}%</b><em>${esc(reset || '')}</em></div>`;
    p.innerHTML = `<div class="lgroup${alarm ? ' alarm' : ''}"><div class="lh">Claude</div>${row('Session', l.s, l.sr)}${row('Week', l.w, l.wr)}${l.msg ? `<div class="lmsg">${esc(l.msg)}</div>` : ''}</div>
      <div class="lgroup"><div class="lh">GPT</div>${row('Session', g.s, g.sr)}${row('Week', g.w, g.wr)}</div>
      <div class="lfoot"><span>${esc(S.engine ? 'Engine · ' + cap(S.engine) : '')}</span><button class="mini" id="unpair">Unpair</button></div>`;
  }
}

// ---------- boot ----------
async function connect() {
  relay?.stop();
  relay = null;
  if (!S.pairing) { showPairing(); return; }
  let box;
  try { box = await Box.make(S.pairing.key); } catch { showPairing('Invalid code'); return; }
  $('#pair').hidden = true;
  $('#app').hidden = false;
  relay = new Relay(S.pairing, box, e => { try { onEvent(e); } catch (x) { console.error(x); } }, on => {
    const was = S.online;
    S.online = on;
    if (on && !was) hello();
  });
  relay.start();
  renderAll();
}

function showPairing(err = '') {
  $('#app').hidden = true;
  $('#pair').hidden = false;
  $('#pairerr').textContent = err;
  $('#paircode').focus();
}
function pairWith(code) {
  const p = parsePairing(code);
  if (!p) { showPairing('Not a pairing code'); return false; }
  S.pairing = p;
  LS.set('pairing', p);
  connect();
  return true;
}

function bind() {
  $('#pairbtn').onclick = () => pairWith($('#paircode').value);
  $('#paircode').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pairWith(e.target.value); } });
  $('#paircode').addEventListener('paste', e => setTimeout(() => { if (parsePairing(e.target.value)) pairWith(e.target.value); }));

  $('#tabs').onclick = e => { const b = e.target.closest('.tab'); if (b) switchTo(b.dataset.mode); };

  const input = $('#input');
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 240) + 'px'; };
  input.addEventListener('input', () => { grow(); LS.set('draft.' + S.mode, input.value); });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const v = input.value;
      if (!v.trim()) return;
      input.value = ''; LS.del('draft.' + S.mode); grow();
      sendText(v);
    } else if (e.key === 'Tab' && !input.value && S.suggestions[S.mode]) {
      e.preventDefault();
      input.value = S.suggestions[S.mode]; grow();
    }
  });
  $('#send').onclick = () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

  $('#bolt').onclick = e => { e.stopPropagation(); const p = $('#effortpop'); p.hidden = !p.hidden; $('#limitspop').hidden = true; renderEffort(); };
  $('#effortpop').onclick = e => { const b = e.target.closest('.chip'); if (b) setEffort(b.dataset.engine, b.dataset.level); e.stopPropagation(); };
  $('#ring').onclick = e => { e.stopPropagation(); const p = $('#limitspop'); p.hidden = !p.hidden; $('#effortpop').hidden = true; renderLimits(); };
  $('#limitspop').onclick = e => {
    e.stopPropagation();
    if (e.target.id === 'unpair') {
      LS.del('pairing'); S.pairing = null; relay?.stop(); relay = null; $('#limitspop').hidden = true; showPairing();
    }
  };
  $('#refresh').onclick = () => { hello(); if (!isView(S.mode)) relay?.send('switch', { mode: S.mode, layoutSchema: 1 }); if (S.mode === 'tasks') tasksPoll(); };
  document.addEventListener('click', e => {
    if (!e.target.closest('.pop')) { $('#effortpop').hidden = true; $('#limitspop').hidden = true; closeSheet(); }
  });

  $('#chat').addEventListener('click', e => {
    const copy = e.target.closest('[data-copy],[data-copyfrom]');
    if (copy) {
      const text = copy.dataset.copyfrom ? copy.closest('.rcard').querySelector('.redit').value : copy.dataset.copy;
      navigator.clipboard.writeText(text).then(() => flash(copy));
      return;
    }
    const send = e.target.closest('.rsend');
    if (send) { sendReplyDraft(send.closest('.rcard').dataset.token); return; }
    const stop = e.target.closest('[data-stop]');
    if (stop) { stopRequest(stop.dataset.stop); return; }
    const opt = e.target.closest('.opt');
    if (opt) { sendText(opt.dataset.reply); return; }
    const retry = e.target.closest('[data-retry] .st');
    if (retry) resend(retry.closest('.msg').dataset.id);
  });
  $('#chat').addEventListener('input', e => {
    if (e.target.classList.contains('redit')) S.edits[e.target.closest('.rcard').dataset.token] = e.target.value;
  });

  $('#cards').addEventListener('click', e => {
    const el = e.target.closest('.card');
    const c = el && S.cards.find(x => String(x.id) === el.dataset.id);
    if (!c) return;
    e.stopPropagation();
    if (c.actions?.length || c.link) openSheet(c, el);
    else if (c.url) window.open(c.url.replace(/^x-safari-/, ''), '_blank', 'noopener');
    else if (c.ask) sendText(c.ask, c.mode || (S.mode === 'today' ? S.lastSession : S.mode));
    else if (c.mode && S.mode === 'today') switchTo(c.mode);
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { $('#effortpop').hidden = true; $('#limitspop').hidden = true; closeSheet(); }
    if (e.altKey && /^[1-9]$/.test(e.key)) {
      const all = ['today', 'tasks', ...S.sessions.map(s => s.mode)];
      const m = all[+e.key - 1];
      if (m) { e.preventDefault(); switchTo(m); }
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const all = ['today', 'tasks', ...S.sessions.map(s => s.mode)];
      const i = all.indexOf(S.mode) + (e.key === 'ArrowUp' ? -1 : 1);
      if (all[i]) { e.preventDefault(); switchTo(all[i]); }
    }
  });

  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now();
    else if (hiddenAt && Date.now() - hiddenAt > 120e3) hello();
  });
  setInterval(() => { if (S.cards.some(c => c.eta)) renderCards(); }, 15000);
}

function openSheet(c, el) {
  closeSheet();
  const s = document.createElement('div');
  s.className = 'sheet pop';
  const acts = (c.actions || []).map((a, i) => `<button class="chip" data-i="${i}">${esc(a.label)}</button>`).join('');
  s.innerHTML = `<div class="stitle">${esc(c.key ? `${c.key} · ${c.title}` : c.title || '')}</div>${c.sub ? `<div class="csub">${esc(c.sub)}</div>` : ''}
    <div class="sacts">${acts}${c.link ? `<a class="chip" href="${esc(c.link)}" target="_blank" rel="noopener">Open</a>` : ''}</div>`;
  s.onclick = e => {
    e.stopPropagation();
    const b = e.target.closest('button[data-i]');
    if (!b) return;
    const a = c.actions[+b.dataset.i];
    closeSheet();
    sendText(a.ask, a.mode || c.mode || c.home || (S.mode === 'today' ? S.lastSession : S.mode));
  };
  const r = el.getBoundingClientRect();
  s.style.left = Math.min(r.left, innerWidth - 340) + 'px';
  s.style.top = Math.min(r.bottom + 6, innerHeight - 160) + 'px';
  document.body.appendChild(s);
}
function closeSheet() { document.querySelectorAll('.sheet').forEach(s => s.remove()); }
function flash(el) { const t = el.textContent; if (el.tagName === 'BUTTON') { el.textContent = '✓ Copied'; setTimeout(() => (el.textContent = t), 1200); } else { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 600); } }

// restore per-tab input drafts
const _switchTo = switchTo;
switchTo = function (m) {
  const i = $('#input');
  if (i) LS.set('draft.' + S.mode, i.value);
  _switchTo(m);
  if (i) { i.value = LS.get('draft.' + S.mode, ''); i.dispatchEvent(new Event('input')); }
};

window.addEventListener('DOMContentLoaded', () => {
  bind(); bindXP();
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash.startsWith('golos:')) { history.replaceState(null, '', location.pathname); pairWith(hash); }
  else connect();
  $('#input').value = LS.get('draft.' + S.mode, '');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
});
