// App state and the relay protocol. Plain mutable state + a version counter: handlers mutate, then emit()
// re-renders the React tree (useStore). Mirrors the iPhone app's message flow.
import { useSyncExternalStore } from 'react';
import { Box, enc, hex, parsePairing, type Pairing } from './crypto';
import { md } from './md';
import { LS } from './ls';
import { Relay, viaTunnel, type Ev } from './relay';
import { HIDDEN_TABS, LOCAL_TABS, TABS, TAB_GROUPS, tabDef } from './tabs';

export type Item = { id: string; mine: boolean; text: string; status?: string; replyTo?: string; options?: { title: string; reply: string }[]; photo?: string };
export type Session = { mode: string; label: string };
export type Waiting = { mode: string; at: number; acked: boolean; tries: number; text: string; last?: number; seen?: number; photo?: string };
export type Card = Record<string, any>;

export const FOOD = 'korzina';
export const isDelivery = (c: Card) => c.home === FOOD && c.id === 'korzina-delivery';
export const pinned = (c: Card) => c.pin ?? isDelivery(c);
const keepCard = (c: Card) => typeof c.home === 'string' && (TABS[c.home]?.cards || pinned(c));

export const S = {
  pairing: LS.get<Pairing | null>('pairing', null),
  pairError: '',
  sessions: LS.get<Session[]>('sessions', []),
  mode: LS.get<string>('lastSession', 'bot'),
  cards: (LS.get<Card[]>('cards', []) || []).filter(keepCard),
  cardsRevision: LS.get('cardsRevision', 0),
  limits: LS.get<Record<string, any>>('limits', {}),
  gptLimits: LS.get<Record<string, any>>('gptLimits', {}),
  efforts: LS.get<Record<string, string>>('efforts', {}),
  claudeEfforts: LS.get<Record<string, string>>('claudeEfforts', {}),
  engine: LS.get('engine', ''),
  waiting: LS.get<Record<string, Waiting>>('waiting', {}),
  unread: LS.get<Record<string, boolean>>('unread', {}),
  drafts: {} as Record<string, { mode: string; text: string; revision: number; at: number }>,
  suggestions: {} as Record<string, string>,
  quotes: {} as Record<string, string>,   // per tab: the message the next send replies to
  sendStates: {} as Record<string, string>,
  edits: {} as Record<string, string>,
  effortPending: null as object | null,
  online: false,
  views: LS.get<Record<string, string>>('views', {}),   // subview per tab (registry views)
  pop: '' as '' | 'effort' | 'limits',
  forceBottom: true,
  food: { status: '', busy: false, req: '', fryer: '', fryerReq: '' },
};

// ---------- render plumbing ----------
let version = 0, queued = false;
const subs = new Set<() => void>();
// hands-free voice (voice.ts) reads fresh replies aloud
export const replyHook: { fn: ((mode: string, text: string) => void) | null } = { fn: null };

export function emit() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; version++; subs.forEach(f => f()); });
}
const subscribe = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
export const useStore = () => useSyncExternalStore(subscribe, () => version);

export let relay: Relay | null = null;
const chats: Record<string, Item[]> = {};
export const chat = (m: string) => (chats[m] ??= LS.get<Item[]>('chat.' + m, []));
export const chatRevision: Record<string, number> = {};
function saveChat(m: string) {
  chatRevision[m] = (chatRevision[m] || 0) + 1;
  LS.set('chat.' + m, chat(m).slice(-80));
}
const saveWaiting = () => LS.set('waiting', S.waiting);
export const label = (m: string) => S.sessions.find(s => s.mode === m)?.label || tabDef(m).label || (m === FOOD ? 'Food' : m);
// sidebar order: by type (TAB_GROUPS), unknown sessions at the end; one list per group for the sidebar
export const tabGroups = () => {
  const all = [...S.sessions.map(s => s.mode).filter(m => !HIDDEN_TABS.includes(m)), ...LOCAL_TABS];
  const known = TAB_GROUPS.map(g => g.filter(m => all.includes(m)));
  const rest = all.filter(m => !TAB_GROUPS.some(g => g.includes(m)));
  return [...known, rest].filter(g => g.length);
};
export const tabList = () => tabGroups().flat();
export const viewOf = (m = S.mode) => { const v = tabDef(m).views; return v.includes(S.views[m]) ? S.views[m] : v[0]; };
export const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : '';

// multipart texts (history, reply, cards ...), keyed by type/re/batch; done batches are ignored
const parts = new Map<string, Record<number, string>>(), doneBatches: string[] = [];
function assemble(e: Ev): string | null {
  const of = e.of || 1;
  const key = `${e.type}|${e.mode || ''}|${e.re}|${e.batch || ''}|${of}`;
  if (doneBatches.includes(key)) return null;
  if (of === 1) { remember(key); return e.text ?? ''; }
  const got = parts.get(key) || {};
  got[e.part || 1] = e.text ?? '';
  parts.set(key, got);
  if (parts.size > 100) parts.delete(parts.keys().next().value!);
  if (Object.keys(got).length < of) return null;
  parts.delete(key);
  remember(key);
  let s = '';
  for (let i = 1; i <= of; i++) s += got[i] ?? '';
  return s;
}
function remember(k: string) { doneBatches.push(k); if (doneBatches.length > 300) doneBatches.splice(0, 100); }

// The two transports can deliver options, drafts and final replies out of order.
const finished = new Set<string>();
const pendingOptions = new Map<string, NonNullable<Item['options']>>();
// ---------- events ----------
function onEvent(e: Ev) {
  const re: string = e.re || '';
  switch (e.type) {
    case 'state': {
      if (typeof e.directURL === 'string') relay?.setDirect(e.directURL);
      if (Array.isArray(e.sessions)) {
        const seen = new Set<string>();
        S.sessions = e.sessions.filter((s: Ev) => s.mode && s.mode !== 'docs' && !seen.has(s.mode) && seen.add(s.mode))
          .map((s: Ev) => ({ mode: s.mode, label: s.label || s.mode }));
        LS.set('sessions', S.sessions);
        if (S.sessions.length && !tabList().includes(S.mode)) switchTo(S.sessions[0].mode);
      }
      if (e.limits && Object.keys(e.limits).length) setLimits(e.limits);
      if (e.gptLimits) { S.gptLimits = e.gptLimits; LS.set('gptLimits', e.gptLimits); }
      applyEfforts(e);
      if (e.engine) { S.engine = e.engine; LS.set('engine', e.engine); }
      if (e.server && S.pairing && e.server !== S.pairing.server) { S.pairing.server = e.server; LS.set('pairing', S.pairing); connect(); return; }
      break;
    }
    case 'limits': setLimits(e); break;
    case 'gptLimits': if (e.usage) { S.gptLimits = e.usage; LS.set('gptLimits', e.usage); } break;
    case 'engine': if (e.engine) { S.engine = e.engine; LS.set('engine', e.engine); } break;
    case 'effort': applyEfforts(e); S.effortPending = null; break;
    case 'transcript': { const p = wfPending.get(re); if (p) { wfPending.delete(re); clearTimeout(p.t); p.resolve(String(e.text || '')); } return; }
    case 'fixed': { const p = wfPending.get(re); if (p) { wfPending.delete(re); clearTimeout(p.t); p.resolve(String(e.text ?? '')); } return; }
    case 'wf_data': wfData(e); return;
    case 'work_chats': chatsAll(); return;
    case 'unread_counts': {
      const t = assemble(e);
      let counts: Record<string, number> = {};
      try { counts = JSON.parse(t || '').counts || {}; } catch { return; }
      let changed = false;
      for (const m of Object.keys(S.unread)) if (!counts[m]) { delete S.unread[m]; changed = true; }
      if (changed) { LS.set('unread', S.unread); emit(); }
      return;
    }
    case 'goto': if (e.mode && S.mode !== e.mode) switchTo(String(e.mode)); return;  // server asks to open a session (its result is ready)
    case 'jobs_data': jobsData(e); return;
    case 'ack': case 'live': case 'progress': markAcked(re); break;
    case 'heard': {   // the bot fixed the text (Russian typed on the English layout): the bubble shows what the session got
      const m = String(e.mode || S.waiting[re]?.mode || ''), it = m && e.text ? chat(m).find(i => i.id === re) : null;
      if (it && !it.photo) { it.text = String(e.text); if (S.waiting[re]) S.waiting[re].text = it.text; saveChat(m); emit(); }
      break;
    }
    case 'stopped': clearWaiting(re); break;
    case 'error':
      if (S.waiting[re]) {
        const m = S.waiting[re].mode;
        clearWaiting(re);
        chat(m).push({ id: 'e' + re, mine: false, text: e.text || 'Error', replyTo: re });
        saveChat(m);
      }
      break;
    case 'resend': if (S.waiting[re]) resend(re, true); break;
    case 'reply_draft': {
      if (!e.mode || !e.text || finished.has(re)) return;
      const d = S.drafts[re];
      if (!d && chat(e.mode).some(i => i.replyTo === re)) return;
      if (d && d.revision >= e.revision) return;
      S.drafts[re] = { mode: e.mode, text: e.text, revision: e.revision || 0, at: Date.now() };
      markAcked(re);
      break;
    }
    case 'reply': case 'last': {
      const text = assemble(e);
      if (text == null) break;
      const m = e.mode || S.waiting[re]?.mode;
      if (!m) break;
      // turns of one session run in order: older requests still waiting were merged into this turn or lost
      const sentAt = S.waiting[re]?.at;
      if (sentAt) for (const [id, w] of Object.entries(S.waiting)) if (id !== re && w.mode === m && w.acked && w.at < sentAt) clearWaiting(id);
      clearWaiting(re);
      const content = e.empty || !text ? 'No reply' : text;
      const c = chat(m);
      const prev = c.find(i => i.replyTo === re);
      let added = false;
      if (prev) prev.text = content;
      else {
        const last = [...c].reverse().find(i => !i.mine);
        if (last && !last.replyTo && last.text === content) last.replyTo = re;
        else { c.push({ id: 'r' + re, mine: false, text: content, replyTo: re }); added = true; }
      }
      const options = pendingOptions.get(re);
      if (options) { c.find(i => i.replyTo === re)!.options = options; pendingOptions.delete(re); }
      saveChat(m);
      if (added && m !== S.mode && !e.lookup) markUnread(m);
      if (added && !e.lookup && !e.empty && text) replyHook.fn?.(m, text);
      break;
    }
    case 'reply_options': {
      const text = assemble(e);
      if (text == null || !e.mode) break;
      try {
        const item = [...chat(e.mode)].reverse().find(i => i.replyTo === re);
        const options = JSON.parse(text);
        if (!Array.isArray(options) || !options.every(o => typeof o?.title === 'string' && typeof o.reply === 'string')) return;
        if (item) { item.options = options; saveChat(e.mode); }
        else {
          pendingOptions.set(re, options);
          if (pendingOptions.size > 100) pendingOptions.delete(pendingOptions.keys().next().value!);
        }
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
      break;
    }
    case 'today': {
      const text = assemble(e);
      if (text == null || (e.schema ?? 1) !== 1) break;
      const rev = e.revision || 0;
      if (rev && rev < S.cardsRevision) break;
      try {
        S.cards = (JSON.parse(text) as Card[]).filter(keepCard);
        S.cardsRevision = rev;
        LS.set('cards', S.cards); LS.set('cardsRevision', rev);
      } catch {}
      break;
    }
    case 'prompt_suggestion':
      if (e.mode) S.suggestions[e.mode] = (e.text || '').trim();
      break;
    case 'reply_send_state':
      if (e.target && e.state && e.state !== 'ready' && S.sendStates[e.target] !== 'sent') S.sendStates[e.target] = e.state;
      break;
    case 'fryer':
      if (re && re === S.food.fryerReq) S.food.fryer = e.text || '';
      break;
    case 'food': {
      if (!re || re !== S.food.req) break;
      S.food.req = ''; S.food.busy = false;
      const text = e.text || '';
      S.food.status = e.ok ? (!text || e.act === 'start' ? '' : text) : `Failed: ${text}`;
      requestCards();  // new dish/step state comes with the cards
      break;
    }
    default: return;
  }
  emit();
}

function setLimits(l: Ev) {
  S.limits = { s: l.s, w: l.w, sr: l.sr, wr: l.wr, lvl: l.lvl, msg: l.msg, weeklyRisk: l.weeklyRisk };
  LS.set('limits', S.limits);
}
function applyEfforts(e: Ev) {
  if (e.efforts) { S.efforts = e.efforts; LS.set('efforts', e.efforts); }
  if (e.claudeEfforts) { S.claudeEfforts = e.claudeEfforts; LS.set('claudeEfforts', e.claudeEfforts); }
}
function markAcked(id: string) {
  const w = S.waiting[id];
  if (w) w.seen = Date.now();
  if (!w || w.acked) return;
  w.acked = true; saveWaiting();
  const it = chat(w.mode).find(i => i.id === id);
  if (it) { it.status = 'sent'; saveChat(w.mode); }
}
function clearWaiting(id: string, status = 'sent') {
  delete S.drafts[id];
  finished.add(id);
  if (finished.size > 500) finished.delete(finished.values().next().value!);
  const w = S.waiting[id];
  if (!w) return;
  delete S.waiting[id]; delete photoBytes[id]; delete photoSizes[id]; delete photoExts[id]; delete photoUrls[id]; saveWaiting();
  const it = chat(w.mode).find(i => i.id === id);
  if (it) { it.status = status; saveChat(w.mode); }
}
function markUnread(m: string) { S.unread[m] = true; LS.set('unread', S.unread); }

const norm = (s: string) => (s || '').replace(/\s+/g, ' ').trim();
function mergeHistory(m: string, arr: Ev[]) {
  const hist: Item[] = arr.filter(x => typeof x.text === 'string')
    .map(x => ({ id: 'h' + hashStr((x.mine ? 'm' : 'r') + x.text), mine: !!x.mine, text: x.mine ? photoLabel(x.text) : x.text, options: x.options }));
  const local = chat(m);
  if (!hist.length && local.length) return;   // empty transcript must not wipe the chat
  // long replies come truncated in the transcript: compare by prefix
  const key = (i: Item) => (i.mine ? 'm' : 'r') + norm(i.text).slice(0, 2000);
  // anchor on the first transcript message this chat already has: messages sent from other screens
  // (Telegram, iPhone) are unknown here and must not wipe everything before them
  const localKeys = local.map(key), histKeys = hist.map(key);
  let start = local.length;
  // Repeated prompts (especially captionless photos) need separate matches.
  // Prefer the longest matching run, breaking ties in favour of the latest one.
  for (let k = 0; k < hist.length; k++) {
    let best = 0;
    for (let j = local.length - 1; j >= 0; j--) {
      if (localKeys[j] !== histKeys[k]) continue;
      let n = 1;
      while (j + n < local.length && localKeys[j + n] === histKeys[k + n]) n++;
      if (n > best) { start = j; best = n; }
      if (n === hist.length - k) break;
    }
    if (best) break;
  }
  const head = local.slice(0, start);
  const matched = new Set<Item>();
  let cursor = start;
  // keep reply links and states found locally
  const fresh: Item[] = [];
  const lastMine = hist.map(h => h.mine).lastIndexOf(true);
  const lastReply = hist.map(h => h.mine).lastIndexOf(false);
  const answered: string[] = [];   // the transcript already has a reply after it: its typing dot must not hang
  hist.forEach((h, k) => {
    const index = localKeys.indexOf(histKeys[k], cursor);
    const l = local[index];
    if (l) {
      cursor = index + 1;
      matched.add(l);
      h.id = l.id;
      h.options ??= l.options;
      h.replyTo = l.replyTo;
      h.status = l.status;
      h.photo = l.photo;
      if (h.mine && k < lastReply && S.waiting[l.id]) answered.push(l.id);
      if (!h.mine && l.text.startsWith(h.text)) h.text = l.text;
    }
    else if (!h.mine && k > lastMine && local.length) fresh.push(h);   // a reply that came only through history sync
  });
  for (const h of fresh) replyHook.fn?.(m, h.text);
  const pending = local.filter(i => i.mine && S.waiting[i.id] && !matched.has(i) && !head.includes(i));
  // replies newer than the transcript (it lags, e.g. across a restart) stay instead of vanishing
  // a reply still being written grows in the transcript: its earlier partial copies are superseded
  const covered = (i: Item) => !i.mine && hist.some(h => !h.mine && norm(h.text).startsWith(norm(i.text)));
  const tail = hist.length ? local.slice(cursor).filter(i => !pending.includes(i) && !head.includes(i) && !covered(i)) : [];
  chats[m] = [...head, ...hist, ...tail, ...pending];
  saveChat(m);
  answered.forEach(id => clearWaiting(id));
}
function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

// ---------- actions ----------
// the replied-to message as a short markdown quote
export const quoteLine = (t: string) => {
  const f = t.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('```')).join(' ');
  return f.length > 280 ? f.slice(0, 280) + '…' : f;
};

// A composer send may finish after the owner has switched tabs or selected another quote.
type ComposerSend = { quote?: string };
function showSent(m: string, composer?: ComposerSend) {
  if (composer && (m !== S.mode || viewOf(m) !== 'Chat')) return;
  if (m !== S.mode) switchTo(m);
  S.forceBottom = true;
  if (viewOf(m) !== 'Chat' && tabDef(m).views.includes('Chat')) setView('Chat', m);
}

export async function sendText(text: string, m = S.mode, composer?: ComposerSend) {
  text = text.trim();
  if (!text || !S.pairing) return;
  const q = composer ? composer.quote : S.quotes[m];
  if (q) { text = '> ' + quoteLine(q) + '\n\n' + text; if (!composer) delete S.quotes[m]; }
  const id = crypto.randomUUID().toUpperCase();
  chat(m).push({ id, mine: true, text, status: 'sending' });
  S.waiting[id] = { mode: m, at: Date.now(), acked: false, tries: relay ? 1 : 0, text };
  saveChat(m); saveWaiting();
  showSent(m, composer);
  emit();
  await relay?.send('msg', { text, mode: m, replyDrafts: true, replyFallback: true }, { durable: true, id });
}
// Photo: JPEG to the bot (type `photo`, like the iPhone app); it lands in the tab's session like a Telegram photo.
// The bot's transcript turns it into "caption\n[The user attached a photo: path]..." which history shows as `Photo · caption`.
const PHOTO_RE = /^([\s\S]*?)\n?((?:\[The user attached a photo: [^\]\n]+\]\n)+)\[Open (?:it|them) with the Read tool to see (?:it|them)\.\]$/;
const photoText = (caption: string, n = 1) => (n > 1 ? `Photos (${n})` : 'Photo') + (caption ? ' · ' + caption : '');
const photoLabel = (t: string) => { const m = PHOTO_RE.exec(t); return m ? photoText(m[1].trim(), m[2].split('\n').length - 1) : t; };
const photoBytes: Record<string, Uint8Array> = {};   // request id -> photo(s), for resends (memory only)
const photoSizes: Record<string, number[]> = {};     // request id -> album part sizes (several photos in one blob)
const photoExts: Record<string, string[]> = {};      // request id -> per-photo extension (jpg, or png kept as is)
const photoUrls: Record<string, string[]> = {};      // request id -> photos already uploaded while the caption was typed
const photoPrep = new Set<string>();                 // shown in the chat, still encoding/uploading
const photoParams = (id: string) => {
  const x = photoExts[id] || ['jpg'], same = x.every(e => e === x[0]);
  return { ext: same ? x[0] : 'jpg', ...(same ? {} : { exts: x }), ...(photoSizes[id]?.length > 1 ? { sizes: photoSizes[id] } : {}) };
};
// A pasted photo: shown at once from the local blob, encoded and uploaded in the background.
export type PhotoReady = { bytes: Uint8Array; ext: string; url: string | null };
export type PhotoAtt = { src: string; thumb?: string; prog?: number; ready: Promise<PhotoReady | null> };
const sendPhotoReq = (id: string, w: Waiting) => {
  const urls = photoUrls[id];
  return relay!.send('photo', { text: w.text, mode: w.mode, replyDrafts: true, replyFallback: true, ...photoParams(id), ...(urls ? { urls } : {}) },
    urls ? { durable: true, id } : { attachment: photoBytes[id], durable: true, id });
};
// The bubble shows the local image right away; the request goes as soon as every photo is ready (uploaded, or bytes as a fallback).
export async function sendPhoto(atts: PhotoAtt[], caption: string, m = S.mode, composer?: ComposerSend) {
  if (!S.pairing || !atts.length) return;
  caption = caption.trim();
  const id = crypto.randomUUID().toUpperCase();
  chat(m).push({ id, mine: true, text: photoText(caption, atts.length), status: 'sending', photo: atts[0].thumb || atts[0].src });
  const w: Waiting = S.waiting[id] = { mode: m, at: Date.now(), acked: false, tries: relay ? 1 : 0, text: caption, photo: 'jpg' };
  photoPrep.add(id);
  saveChat(m); saveWaiting();
  showSent(m, composer);
  emit();
  const ps = (await Promise.all(atts.map(a => a.ready))).filter((p): p is PhotoReady => !!p);
  photoPrep.delete(id);
  const it = chat(m).find(i => i.id === id);
  if (it && atts[0].thumb && it.photo !== atts[0].thumb) { it.photo = atts[0].thumb; saveChat(m); emit(); }   // history keeps the small data URL
  for (const a of atts) if (a.thumb) URL.revokeObjectURL(a.src);
  if (!ps.length) { if (S.waiting[id]) { clearWaiting(id, 'failed'); emit(); } return; }
  const bytes = new Uint8Array(ps.reduce((n, p) => n + p.bytes.length, 0));
  ps.reduce((o, p) => (bytes.set(p.bytes, o), o + p.bytes.length), 0);
  photoBytes[id] = bytes; photoSizes[id] = ps.map(p => p.bytes.length); photoExts[id] = ps.map(p => p.ext);
  if (ps.every(p => p.url)) photoUrls[id] = ps.map(p => p.url!);
  if (S.waiting[id] !== w || !relay) return;   // stopped meanwhile, or offline: the resend loop takes it
  w.last = Date.now();
  await sendPhotoReq(id, w);
}
// full: the bot could not fetch the uploaded photos, send the bytes themselves
export async function resend(id: string, full = false) {
  const w = S.waiting[id];
  if (!w || !relay || photoPrep.has(id)) return;
  w.tries = (w.tries ?? 1) + 1; w.last = Date.now(); saveWaiting();
  if (w.photo && !photoBytes[id]) { clearWaiting(id, 'failed'); emit(); return; }   // bytes lost on reload
  if (full) delete photoUrls[id];
  w.photo
    ? await sendPhotoReq(id, w)
    : await relay.send('msg', { text: w.text, mode: w.mode, replyDrafts: true, replyFallback: true }, { durable: true, id });
  const it = chat(w.mode).find(i => i.id === id);
  if (it && S.waiting[id] === w && !w.acked) { it.status = 'sending'; saveChat(w.mode); emit(); }
}
// durable requests: resend until the relay acknowledges (it de-duplicates by id)
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [id, w] of Object.entries(S.waiting)) {
    // accepted but silent for 20 min (no draft, progress or reply): the turn ended without an answer for it
    const quiet = w.acked && now - Math.max(w.seen || 0, w.at, S.drafts[id]?.at || 0) > 20 * 60e3;
    if (now - w.at > 6 * 3600e3 || quiet) { clearWaiting(id); changed = true; continue; }
    if (!w.acked && S.online && now - (w.last || w.at) > 20e3 && (w.tries || 1) < 60) { w.last = now; resend(id); }
  }
  for (const [id, d] of Object.entries(S.drafts)) if (now - d.at > 10 * 60e3 && !S.waiting[id]) { delete S.drafts[id]; changed = true; }
  if (changed) emit();
}, 5000);

export function stopRequest(id: string) {
  if (!relay) return;
  relay.send('stop', { target: id }, { durable: true });
  clearWaiting(id); emit();
}

let switchTimer = 0, settleTimer = 0, cardsAt = 0;
function requestCards() {
  if (!relay) return;
  cardsAt = Date.now();
  if (Object.keys(S.unread).length) relay.send('unread_counts');   // read on the iPhone -> the dot goes out here too
  relay.send('today');
}

// A missed push can leave either an active order or a finished one in local storage.
// Check across tabs while visible, more often past ETA, and stop on an empty snapshot.
setInterval(() => {
  if (!relay || document.hidden) return;
  const delivery = S.cards.find(isDelivery);
  if (!delivery) return;
  const now = Date.now();
  const overdue = delivery.eta > 0 && delivery.eta * 1000 <= now;
  if (now - cardsAt >= (overdue ? 60e3 : 300e3)) requestCards();
}, 5000);
// the tab shows its cached data at once; loads wait until the tab settles (Ctrl released or 200 ms idle)
// so holding Ctrl and tapping Tab only re-renders. The chat keeps its own scroll (Chat.tsx), no forced bottom.
export function settleTab() {
  if (!settleTimer) return;
  clearTimeout(settleTimer); settleTimer = 0;
  openView(viewOf());
}
export function switchTo(m: string) {
  if (m === S.mode) return;
  replySwap(S.mode, m);
  X.parked[S.mode] = X.view;
  S.mode = m; LS.set('lastSession', m); LS.set('mode', m);
  const gi = tabGroups().findIndex(g => g.includes(m));
  if (gi >= 0) LS.set('groupLast', { ...LS.get<Record<string, string>>('groupLast', {}), [gi]: m });
  delete S.unread[m]; LS.set('unread', S.unread);
  S.pop = '';
  X.view = X.parked[m] ?? null;
  emit();
  clearTimeout(settleTimer);
  settleTimer = window.setTimeout(settleTab, 200);
  // one request per settled tab (fast tab browsing must not burn the ntfy quota)
  clearTimeout(switchTimer);
  switchTimer = window.setTimeout(() => {
    const d = tabDef(S.mode);
    if (d.chat) relay?.send('switch', { mode: S.mode, layoutSchema: 1 });
    if ((d.cards || d.chat) && Date.now() - cardsAt > 60e3) requestCards();
    tasksTick();
  }, 600);
}
// Ctrl+Tab: next sub-tab inside the current group (wraps); Ctrl+1..9: group N, at the sub-tab last open there
export function cycleSub(step: number) {
  const g = tabGroups().find(g => g.includes(S.mode));
  if (!g) return cycleTab(step);
  switchTo(g[((g.indexOf(S.mode) + step) % g.length + g.length) % g.length]);
}
export function jumpGroup(n: number) {
  const g = tabGroups()[n];
  if (!g) return;
  const last = LS.get<Record<string, string>>('groupLast', {})[n];
  switchTo(g.includes(last) ? last : g[0]);
}
// Ctrl+Tab: next group (sidebar icon), landing on that group's last used tab
export function cycleGroup(step: number) {
  const gs = tabGroups(), i = gs.findIndex(g => g.includes(S.mode));
  jumpGroup(((i < 0 ? 0 : i + step) % gs.length + gs.length) % gs.length);
}
export function cycleTab(step: number) {
  const all = tabList();
  const i = all.indexOf(S.mode);
  switchTo(all[((i < 0 ? 0 : i + step) % all.length + all.length) % all.length]);
}

export function hello() {
  if (!relay) return;
  const m = tabDef(S.mode).chat ? S.mode : S.sessions[0]?.mode || 'chat';
  relay.send('hello', { layoutSchema: 1, mode: m, replyDrafts: true, replyFallback: true, uiRevision: 4102444800 });
  requestCards();
  setTimeout(tasksTick, 3000);
  openView(viewOf(), true);
}
export function refresh() {
  hello();
  if (tabDef(S.mode).chat) relay?.send('switch', { mode: S.mode, layoutSchema: 1 });
  const v = viewOf();
  if (v === 'Tasks') tasksPoll();
  if (v === 'Team') chatsPoll(true);
  if (v === 'Files') xLoad(X.tab, true);
  if (v === 'Pipeline') jobsLoad(true);
  if (v === 'Balance') budgetLoad(true);
  if (S.mode === 'docs') docsLoad(true);
}

// subviews of a tab (Chat | Files | Tasks, Balance | Chat ...): load what the view shows
export function setView(v: string, m = S.mode) {
  S.views[m] = v; LS.set('views', S.views);
  if (m === S.mode) openView(v);
  emit();
}
function openView(v: string, quiet = false) {
  if (!relay && quiet) return;
  if (v === 'Files') xLoad(X.tab);
  else if (v === 'Tasks') tasksTick();
  else if (v === 'Team') chatsTick();
  else if (v === 'Pipeline') jobsLoad();
  else if (v === 'Balance') budgetLoad();
  else if (v === 'Docs') docsLoad();
}

export function setEffort(engine: string, level: string) {
  if (!relay) return;
  const prev = { efforts: { ...S.efforts }, claudeEfforts: { ...S.claudeEfforts } };
  if (engine === 'claude') S.claudeEfforts[S.mode] = level; else S.efforts.gpt = level;
  const token = {};
  S.effortPending = token;
  emit();
  relay.send('effort', { engine, level, mode: S.mode });
  setTimeout(() => {
    if (S.effortPending !== token) return;
    S.effortPending = null; S.efforts = prev.efforts; S.claudeEfforts = prev.claudeEfforts;
    emit();
  }, 15000);
}

export function replySendStatus(token: string) {
  if (S.sendStates[token]) return;
  S.sendStates[token] = 'ready';
  relay?.send('reply_send_status', { target: token });
}
export async function sendReplyDraft(token: string, original: string) {
  if (!relay || (S.sendStates[token] || 'ready') !== 'ready') return;
  const edited = S.edits[token];
  S.sendStates[token] = 'sending'; emit();
  let ok;
  if (edited != null && edited !== original) {
    const data = enc.encode(edited);
    ok = await relay.send('reply_send', { target: token, edited: true, digest: hex(await crypto.subtle.digest('SHA-256', data)) }, { attachment: data });
  } else ok = await relay.send('reply_send', { target: token });
  if (!ok) { S.sendStates[token] = 'failed'; emit(); }
}

// ---------- food ----------
export function foodAct(act: string, dish = '', verdict = '') {
  if (S.food.busy || !relay) { if (!relay) { S.food.status = 'Not connected'; emit(); } return; }
  const id = crypto.randomUUID().toUpperCase();
  Object.assign(S.food, { req: id, busy: true, status: act === 'fryer' ? 'Starting the air fryer' : '' });
  emit();
  relay.send('food', { act, dish, verdict }, { id }).then(ok => {
    if (!ok && S.food.req === id) Object.assign(S.food, { req: '', busy: false, status: 'Relay unavailable' }), emit();
  });
  setTimeout(() => { if (S.food.req === id) { Object.assign(S.food, { req: '', busy: false, status: 'No answer from the bot' }); emit(); } }, 70e3);
}
export function startFryer(program: string) {
  if (!relay) { S.food.fryer = 'Not connected'; emit(); return; }
  const id = crypto.randomUUID().toUpperCase();
  S.food.fryerReq = id; S.food.fryer = 'Starting';
  emit();
  relay.send('fryer', { program: program.toLowerCase() }, { id }).then(ok => {
    if (!ok && S.food.fryerReq === id) { S.food.fryer = 'Relay unavailable'; emit(); }
  });
}

// ---------- wf_* requests (files, diffs, tasks) ----------
const wfPending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; t: number }>();
export function wfRequest(type: string, fields: Ev = {}, timeout = 45e3, id = crypto.randomUUID().toUpperCase()): Promise<any> {
  if (!relay) return Promise.reject(new Error('Offline'));
  const r = relay;
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => { wfPending.delete(id); reject(new Error('No answer, try again')); }, timeout);
    wfPending.set(id, { resolve, reject, t });
    r.send(type, fields, { id }).then(ok => {
      if (!ok && wfPending.has(id)) { clearTimeout(t); wfPending.delete(id); reject(new Error('Relay unavailable')); }
    });
  });
}
// Composer mic: audio -> the bot's local whisper (like the iPhone app's voice) -> text only, nothing is sent to the session.
export function transcribe(audio: Uint8Array, ext: string): Promise<string> {
  if (!relay) return Promise.reject(new Error('Offline'));
  const r = relay;
  const id = crypto.randomUUID().toUpperCase();
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => { wfPending.delete(id); reject(new Error('No answer, try again')); }, 60e3);
    wfPending.set(id, { resolve, reject, t });
    r.send('transcribe', { ext, mode: S.mode }, { attachment: audio, id }).then(ok => {
      if (!ok && wfPending.has(id)) { clearTimeout(t); wfPending.delete(id); reject(new Error('Relay unavailable')); }
    });
  });
}
// Typo fix: the bot's Claude (sonnet CLI) returns the text with wrong layout and typos fixed (the input itself on failure).
export function fixText(text: string): Promise<string> {
  if (!relay) return Promise.reject(new Error('Offline'));
  const r = relay;
  const id = crypto.randomUUID().toUpperCase();
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => { wfPending.delete(id); reject(new Error('No answer')); }, 30e3);
    wfPending.set(id, { resolve, reject, t });
    r.send('fixtext', { text, mode: S.mode, ctx: chat(S.mode).slice(-4).filter(it => it.text !== text).slice(-3).map(it => (it.mine ? 'Я: ' : 'Ассистент: ') + it.text.slice(0, 400)).join('\n') }, { id }).then(ok => {
      if (!ok && wfPending.has(id)) { clearTimeout(t); wfPending.delete(id); reject(new Error('Relay unavailable')); }
    });
  });
}
// small answers inline, big ones as an encrypted ntfy attachment (deflate-raw JSON)
async function wfData(e: Ev) {
  const p = wfPending.get(e.re);
  if (!p) return;
  wfPending.delete(e.re); clearTimeout(p.t);
  try {
    if (e.error) throw new Error(e.error);
    if (e.url) {
      if (!/^https:\/\//.test(e.url)) throw new Error('Bad attachment');
      const r = await fetch(viaTunnel(e.url), { cache: 'no-store' });
      if (!r.ok) throw new Error('Download failed');
      const box = await Box.make(S.pairing!.key);
      p.resolve((await box.inflate(new Uint8Array(await r.arrayBuffer()))).data);
    } else p.resolve(e.data);
  } catch (x) { p.reject(x as Error); }
}

// ---------- files / changes of the project tab ----------
export type XView = { kind: 'file' | 'diff' | 'turn'; title: string; loading?: boolean; error?: string; data?: any; path?: string; anchor?: string | null };
export const X = {
  tab: LS.get<'files' | 'changes'>('xp.tab', 'files'),
  split: LS.get('xp.split', false),
  raw: false,
  parked: {} as Record<string, XView | null>,
  rootIdx: {} as Record<string, number>,
  roots: {} as Record<string, string[]>,
  trees: {} as Record<string, { files: [string, number][]; truncated?: boolean }>,
  expanded: {} as Record<string, Set<string>>,
  git: {} as Record<string, any>,
  view: null as XView | null,
  loading: '',
  error: '',
};
export const xKey = () => `${S.mode}|${X.rootIdx[S.mode] ?? 0}`;

export async function xLoad(what: 'files' | 'changes', force = false) {
  const mode = S.mode, key = xKey(), root = X.rootIdx[mode] ?? 0;
  try {
    if (!X.roots[mode] || force) {
      X.loading = 'Loading'; emit();
      X.roots[mode] = (await wfRequest('wf_roots', { mode })).roots;
    }
    if (what === 'files' && (!X.trees[key] || force)) {
      X.loading = 'Loading files'; emit();
      X.trees[key] = await wfRequest('wf_tree', { mode, root });
    }
    if (what === 'changes' && (!X.git[key] || force)) {
      X.loading = 'Loading changes'; emit();
      try { X.git[key] = await wfRequest('wf_git', { mode, root }); }
      catch (e) { X.git[key] = { error: (e as Error).message }; }
    }
    X.error = '';
  } catch (e) { X.error = (e as Error).message; }
  X.loading = '';
  emit();
}

// the open file of each tab survives tab switches (parked) and reloads (xp.open)
export function xClose() {
  X.view = null;
  LS.set('xp.open', { ...LS.get<Record<string, unknown>>('xp.open', {}), [S.mode]: null });
}

export function xRestore(tries = 20) {
  if (!relay) { if (tries > 0) setTimeout(() => xRestore(tries - 1), 1000); return; }
  const o = LS.get<Record<string, { kind: XView['kind']; title: string; path?: string; commit?: string } | null>>('xp.open', {})[S.mode];
  if (!X.view && o) xOpen(o.kind, o);
}

export async function xOpen(kind: XView['kind'], args: { title: string; path?: string; commit?: string; anchor?: string | null }) {
  const mode = S.mode, root = X.rootIdx[mode] ?? 0;
  X.view = { kind, title: args.title, loading: true, anchor: args.anchor, path: args.path };
  LS.set('xp.open', { ...LS.get<Record<string, unknown>>('xp.open', {}), [mode]: kind === 'turn' ? null
    : { kind, title: args.title, path: args.path, commit: args.commit } });
  emit();
  const put = (v: XView) => {
    if (S.mode === mode) { if (X.view?.title === args.title) X.view = v; }
    else if (X.parked[mode]?.title === args.title) X.parked[mode] = v;
  };
  try {
    let d;
    if (kind === 'file') d = await wfRequest('wf_file', { mode, root, path: args.path });
    else if (kind === 'turn') d = await wfRequest('wf_turn', { mode }, 60e3);
    else d = await wfRequest('wf_diff', { mode, root, commit: args.commit || '' }, 60e3);
    put({ kind, title: args.title, data: d, path: args.path, anchor: args.anchor });
  } catch (e) {
    put({ kind, title: args.title, error: (e as Error).message });
  }
  emit();
}

// ---------- work chats of a project tab (Telegram folder, collected on the server every 2 min) ----------
export type WorkMsg = { id: number; who: string; text: string; at: number; photo?: string };
export type WorkChat = { img?: string; id: number; name: string; group: boolean; unread: number; at: number; msgs: WorkMsg[] };
export const W = { data: LS.get<Record<string, { at: number; chats: WorkChat[] }>>('chats.by', {}), error: '', busy: false, timer: 0, at: {} as Record<string, number> };
export async function chatsPoll(force = false) {
  const mode = S.mode;
  if (W.busy || !relay || (!force && Date.now() - (W.at[mode] || 0) < 55e3)) return;
  W.busy = true; W.at[mode] = Date.now();
  try { W.data[mode] = await wfRequest('wf_chats', { mode }, 40e3); LS.set('chats.by', W.data); W.error = ''; }
  catch (e) { W.error = (e as Error).message; }
  W.busy = false; emit();
}
// every minute, all project tabs at once: a new incoming message opens the reply panel on the right
export async function chatsAll() {
  if (!relay || document.hidden) return;
  try {
    const since: Record<string, number> = {}, have: number[] = [];
    for (const [m, v] of Object.entries(W.data)) { since[m] = v.at; for (const c of v.chats || []) if (c.img) have.push(c.id); }
    const d = await wfRequest('wf_chats', { mode: '*', since, have }, 40e3);
    for (const [m, v] of Object.entries(d.all || {})) {
      const old = new Map((W.data[m]?.chats || []).map(c => [c.id, c.img]));
      const n = v as { at: number; chats: WorkChat[] };
      for (const c of n.chats) if (c.img === '=') c.img = old.get(c.id) || '';
      W.data[m] = n;
    }
    LS.set('chats.by', W.data);
    if (!R.chat) { const n = incoming()[0]; if (n) replyOpen(n.mode, n.chat.id); }
    emit();
  } catch {}
}
setInterval(chatsAll, 600e3); setTimeout(chatsAll, 8e3);
const lastIn = (c: WorkChat) => [...c.msgs].reverse().find(m => m.who !== 'me');
const seenKey = (c: WorkChat) => `${c.id}:${lastIn(c)?.id || 0}`;
export const R = { chat: null as null | { mode: string; id: number }, text: '', token: '', busy: false, error: '', seen: LS.get<string[]>('reply.seen', []), min: LS.get<boolean>('reply.min', false) };
// collapse the panel to its rail (the chat stays), or expand it back (no chat: the newest incoming, else the latest work chat)
export function replyToggle(min: boolean) {
  R.min = min; LS.set('reply.min', min);
  if (!min && !replyChat()) {
    const n = incoming()[0] || (W.data[S.mode]?.chats || []).map(chat => ({ mode: S.mode, chat })).sort((a, b) => b.chat.at - a.chat.at)[0];
    if (n) { replyOpen(n.mode, n.chat.id); return; }
  }
  emit();
}
// each session keeps its own chats panel: switching tabs parks the open chat and its draft, and brings back the tab's own
type ReplySlot = { chat: null | { mode: string; id: number }; text: string; token: string; error: string };
const replySlots: Record<string, ReplySlot> = {};
function replySwap(from: string, to: string) {
  replySlots[from] = { chat: R.chat, text: R.text, token: R.token, error: R.error };
  Object.assign(R, replySlots[to] || { chat: null, text: '', token: '', error: '' }, { busy: false });
  if (!R.chat) { const n = incoming(to)[0]; if (n) replyOpen(n.mode, n.chat.id); }
}
// unread incoming messages of this session not handled yet (newest first)
export function incoming(only = S.mode) {
  const out: { mode: string; chat: WorkChat }[] = [];
  for (const [mode, v] of Object.entries(W.data)) if (mode === only) for (const c of v.chats || [])
    if (c.unread > 0 && c.msgs[c.msgs.length - 1]?.who !== 'me' && !R.seen.includes(seenKey(c))) out.push({ mode, chat: c });
  return out.sort((a, b) => b.chat.at - a.chat.at);
}
export const replyChat = () => R.chat ? W.data[R.chat.mode]?.chats.find(c => c.id === R.chat!.id) || null : null;
export function replyOpen(mode: string, id: number) {
  R.chat = { mode, id }; R.text = ''; R.token = ''; R.error = ''; R.min = false; LS.set('reply.min', false);
  replyDraft();
}
export function replyClose(done = true, next = true) {
  const c = replyChat();
  if (done && c) { R.seen = [...R.seen.filter(k => k !== seenKey(c)), seenKey(c)].slice(-300); LS.set('reply.seen', R.seen); }
  R.text = ''; R.token = '';
  if (!next) { emit(); return; }
  R.chat = null;
  const n = incoming()[0]; if (n) replyOpen(n.mode, n.chat.id);
  emit();
}
export async function replyDraft(ask = '') {
  const at = R.chat; if (!at) return;
  R.busy = true; R.error = ''; emit();
  try {
    const d = await wfRequest('wf_draft', { mode: at.mode, chat: at.id, ask, draft: ask ? R.text : '' }, 60e3);
    if (R.chat === at) { R.text = d.text; R.token = d.token; }
    else if (replySlots[at.mode]?.chat === at) Object.assign(replySlots[at.mode], { text: d.text, token: d.token });
  } catch (e) { if (R.chat === at) R.error = (e as Error).message; }
  if (R.chat === at) R.busy = false;
  emit();
}
export async function replySend() {
  if (!R.token || !R.text.trim()) return;
  const token = R.token, at = R.chat, text = R.text;
  S.edits[token] = text;
  // optimistic: the panel moves on at once; a failed send brings the chat back with the same text
  sendReplyDraft(token, '');
  replyClose(true, false);  // stay on this chat: jumping to the next incoming one looked like a wrong send
  const t0 = Date.now(), w = window.setInterval(() => {
    const st = S.sendStates[token];
    if (st === 'sent' || Date.now() - t0 > 120e3) clearInterval(w);
    else if (st === 'failed') {
      clearInterval(w); delete S.sendStates[token];
      const back = { chat: at, text, token, busy: false, error: 'Not sent, tap again' };
      if (at && at.mode !== S.mode) replySlots[at.mode] = back; else { Object.assign(R, back); emit(); }
    }
  }, 1000);
}

export function chatsTick() {
  clearTimeout(W.timer);
  if (viewOf() !== 'Team' || document.hidden) return;
  chatsPoll();
  W.timer = window.setTimeout(chatsTick, 60e3);
}

// ---------- background work of the current tab (Tasks list, sidebar ▷, header spinner) ----------
export type TaskData = { running: Ev[]; done: Ev[]; failed: Ev[]; needs: Ev[]; tests: Ev[]; version?: string };
export const T = {
  data: LS.get<Record<string, TaskData>>('tasks.by', {}),
  counts: LS.get<Record<string, { running: number; attention: number }>>('tasks.counts', {}),
  timer: 0, error: '', busy: false, at: {} as Record<string, number>,
};
// every bot session has jobs: the bot maps codex-/claude- units to their tab, unknown ones to Jarvis ("bot")
const isSession = (m: string) => S.sessions.some(s => s.mode === m);

export async function tasksPoll() {
  const mode = S.mode;
  if (T.busy || !relay || !isSession(mode)) return;
  T.busy = true; T.at[mode] = Date.now();
  try {
    const d = await wfRequest('wf_tasks', { mode, version: T.data[mode]?.version || '' }, 40e3);
    if (!d.unchanged) {
      T.data[mode] = d; T.counts = d.counts || {};
      LS.set('tasks.by', T.data); LS.set('tasks.counts', T.counts);
    }
    T.error = '';
  } catch (e) { T.error = (e as Error).message; }
  T.busy = false;
  emit();
}
// every 10 s while the page is visible, nothing while hidden (ntfy quota is shared with the bot)
export function tasksTick() {
  clearTimeout(T.timer);
  if (!isSession(S.mode) || document.hidden) return;
  if (Date.now() - (T.at[S.mode] || 0) > 9e3) tasksPoll();
  T.timer = window.setTimeout(tasksTick, 10e3);
}
export function working(mode: string) {
  return !!T.counts[mode]?.running || Object.values(S.waiting).some(w => w.mode === mode)
    || Object.values(S.drafts).some(d => d.mode === mode);
}
// header spinner: the tab's session is answering, or jobs it started still run (unit names for the tooltip)
export function workOf(m = S.mode): string[] {
  const out = Object.values(S.waiting).some(w => w.mode === m) || Object.values(S.drafts).some(d => d.mode === m) ? ['Answering'] : [];
  for (const r of T.data[m]?.running || []) out.push(r.unit || r.name);
  return out;
}

// ---------- finance: budget.md of the finance project, read through wf_file ----------
export const B = { text: LS.get('budget.text', ''), at: 0, error: '', loading: false };
export async function budgetLoad(force = false) {
  if (B.loading || (!force && Date.now() - B.at < 300e3) || !relay) return;
  B.loading = true; emit();
  try {
    const d = await wfRequest('wf_file', { mode: 'finance', root: 0, path: 'budget.md' });
    if (d.text != null) { B.text = d.text; LS.set('budget.text', d.text); B.error = ''; } else B.error = d.note || 'Unavailable';
    B.at = Date.now();
  } catch (e) { B.error = (e as Error).message; }
  B.loading = false; emit();
}

// ---------- jobs: Job Hunt catalogue (jobs_list, encrypted attachment bound to the request id) ----------
export const J = { list: LS.get<Ev[] | null>('jobs.list', null), version: LS.get('jobs.version', ''), at: 0, error: '', loading: false };
const jobsPending = new Map<string, { resolve: (v: any) => void; reject: (e: Error) => void; t: number }>();
export async function jobsLoad(force = false) {
  if (J.loading || (!force && Date.now() - J.at < 120e3) || !relay) return;
  const r = relay, id = crypto.randomUUID().toUpperCase();
  J.loading = true; emit();
  try {
    const d: any = await new Promise((resolve, reject) => {
      const t = window.setTimeout(() => { jobsPending.delete(id); reject(new Error('No answer, try again')); }, 60e3);
      jobsPending.set(id, { resolve, reject, t });
      r.send('jobs_list', { version: J.version }, { id }).then(ok => {
        if (!ok && jobsPending.has(id)) { clearTimeout(t); jobsPending.delete(id); reject(new Error('Relay unavailable')); }
      });
    });
    if (d) { J.list = d.list; J.version = d.version; LS.set('jobs.list', d.list); LS.set('jobs.version', d.version); }
    J.at = Date.now(); J.error = '';
  } catch (e) { J.error = (e as Error).message; }
  J.loading = false; emit();
}
async function jobsData(e: Ev) {
  const p = jobsPending.get(e.re);
  if (!p) return;
  jobsPending.delete(e.re); clearTimeout(p.t);
  try {
    if (e.error) throw new Error(e.error);
    if (e.unchanged) return p.resolve(null);
    if (!e.url || !/^https:\/\//.test(e.url)) throw new Error('Bad attachment');
    const r = await fetch(viaTunnel(e.url), { cache: 'no-store' });
    if (!r.ok) throw new Error('Download failed');
    const box = await Box.make(S.pairing!.key);
    const raw = await box.decrypt(new Uint8Array(await r.arrayBuffer()), enc.encode('jobs:' + e.re));
    p.resolve({ list: JSON.parse(new TextDecoder().decode(raw)), version: e.version || '' });
  } catch (x) { p.reject(x as Error); }
}

// ---------- docs: the Docs store (wf_docs list, wf_doc file) ----------
// the last list is kept locally: the tab opens filled at once even while the relay is slow or rate-limited, then refreshes
const docsCached = (() => { try { return JSON.parse(localStorage.getItem('docs') || 'null'); } catch { return null; } })();
export const D = { docs: docsCached as Ev[] | null, at: 0, error: '', loading: false, sel: '', q: '' };
export async function docsLoad(force = false) {
  if (D.loading || (!force && Date.now() - D.at < 300e3) || !relay) return;
  D.loading = true; emit();
  try {
    D.docs = (await wfRequest('wf_docs', {}, 60e3)).docs; D.at = Date.now(); D.error = '';
    try { localStorage.setItem('docs', JSON.stringify(D.docs)); } catch { /* full */ }
  } catch (e) { D.error = (e as Error).message; window.setTimeout(() => S.mode === 'docs' && docsLoad(true), 20e3); }
  D.loading = false; emit();
}
// the tab is opened inside the click (popup blockers), filled once the file arrives; no tab: download instead
export async function docOpen(file: Ev) {
  const w = window.open('', '_blank');
  let d;
  try { d = await wfRequest('wf_doc', { file: file.id }, 90e3); } catch (e) { w?.close(); throw e; }
  const bin = atob(d.b64), u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const type = d.kind === 'pdf' ? 'application/pdf' : 'image/jpeg';
  const url = URL.createObjectURL(new Blob([u8], { type }));
  if (w) w.location.href = url;
  else Object.assign(document.createElement('a'), { href: url, download: file.id }).click();
  setTimeout(() => URL.revokeObjectURL(url), 300e3);
}

// Esc: the innermost open thing closes first (popover, file view, a tab's page hook, then back to the tab's first view)
export const escHooks: (() => boolean)[] = [];
export function escape() {
  if (S.pop) S.pop = '';
  else if (viewOf() === 'Files' && X.view) xClose();
  else if (escHooks.some(f => f())) return true;
  else if (S.mode === 'docs' && D.sel) D.sel = '';
  else if (viewOf() !== tabDef(S.mode).views[0]) { setView(tabDef(S.mode).views[0]); return true; }
  else return false;
  emit();
  return true;
}

// ---------- boot ----------
let connection = 0;
export async function connect() {
  const generation = ++connection;
  S.online = false;
  relay?.stop();
  relay = null;
  emit();
  if (!S.pairing) {
    for (const timer of expiry.values()) clearTimeout(timer);
    expiry.clear();
    for (const promise of localUrls.values()) promise.then(url => URL.revokeObjectURL(url), () => {});
    localUrls.clear();
    finished.clear(); pendingOptions.clear(); parts.clear(); doneBatches.length = 0;
    return;
  }
  let box;
  try { box = await Box.make(S.pairing.key); } catch {
    if (generation !== connection) return;
    S.pairing = null; S.pairError = 'Invalid code'; emit(); return;
  }
  if (generation !== connection) return;
  S.pairError = '';
  relay = new Relay(S.pairing, box, e => { try { onEvent(e); } catch (x) { console.error(x); } }, on => {
    const was = S.online;
    S.online = on;
    if (on && !was) {
      hello();
      for (const [id, w] of Object.entries(S.waiting)) if (!w.acked && w.tries === 0) resend(id);
    }
    if (on !== was) emit();
  });
  relay.start();
  emit();
}
export function pairWith(code: string) {
  const p = parsePairing(code);
  if (!p) { S.pairError = 'Not a pairing code'; emit(); return false; }
  S.pairing = p;
  LS.set('pairing', p);
  connect();
  return true;
}
export function unpair() {
  // Outstanding durable requests belong to this pairing only.
  for (const id of Object.keys(S.waiting)) clearWaiting(id, 'failed');
  S.drafts = {};
  LS.del('directURL');
  LS.del('pairing'); S.pairing = null; S.pop = ''; connect();
}

let hiddenAt = 0;
function resumeCards() {
  if (document.hidden) return;
  const away = hiddenAt ? Date.now() - hiddenAt : 0;
  hiddenAt = 0;
  if (away > 120e3) hello();
  else if (Date.now() - cardsAt >= 5000) requestCards();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else {
    resumeCards();
    tasksTick();
  }
});
window.addEventListener('pageshow', e => { if (e.persisted) resumeCards(); });
// running-job progress and cooking timers move without events
setInterval(() => { if (viewOf() === 'Tasks' && T.data[S.mode]?.running?.length) emit(); }, 5000);
setInterval(() => { if (S.mode === FOOD && S.cards.some(c => c.food?.cook?.end)) emit(); }, 1000);

// ---------- local files linked in replies (any tab): images inline, PDFs in a new tab; blob URLs cached per path ----------
const localUrls = new Map<string, Promise<string>>();
const localUsers = new Map<string, number>();
const expiry = new Map<string, number>();
function expireLocal(path: string) {
  clearTimeout(expiry.get(path));
  if (localUsers.has(path)) return;
  expiry.set(path, window.setTimeout(() => {
    expiry.delete(path);
    localUrls.get(path)?.then(url => URL.revokeObjectURL(url), () => {});
    localUrls.delete(path);
  }, 60e3));
}
let localBusy = 0; const localQ: (() => void)[] = [];
export function localUrl(path: string): Promise<string> {
  let u = localUrls.get(path);
  if (!u) {
    const pairing = S.pairing;
    u = (async () => {
      if (localBusy >= 8) await new Promise<void>(r => localQ.push(r));
      localBusy++;
      try {
        await relay?.directReady();
        if (!pairing || pairing !== S.pairing) throw new Error('Offline');
        const id = crypto.randomUUID().toUpperCase();
        const d = await wfRequest('wf_local', { path }, /\.(mp4|m4v|mov|webm)$/i.test(path) ? 90e3 : 60e3, id);
        // bytes over the open chat socket: Local Network Access blocks fetches to the tailnet origin
        if (typeof d.b64 === 'string') return URL.createObjectURL(new Blob([Uint8Array.from(atob(d.b64), c => c.charCodeAt(0)) as BlobPart], { type: d.type }));
        if (!/^https:\/\//.test(d.url || '')) throw new Error('Bad attachment');
        const r = await fetch(viaTunnel(d.url), { cache: 'no-store' });
        if (!r.ok) throw new Error('Download failed');
        const box = await Box.make(pairing.key);
        const u8 = await box.decrypt(new Uint8Array(await r.arrayBuffer()), new TextEncoder().encode('local:' + id));
        return URL.createObjectURL(new Blob([u8 as BlobPart], { type: d.type }));
      } finally { localBusy--; localQ.shift()?.(); }
    })();
    u.then(() => { if (localUrls.get(path) === u) expireLocal(path); }, () => { if (localUrls.get(path) === u) localUrls.delete(path); });
    localUrls.set(path, u);
  }
  if (expiry.has(path)) expireLocal(path);
  return u;
}
export function hydrateLocal(root: ParentNode) {
  const cleanups: (() => void)[] = [];
  root.querySelectorAll<HTMLElement>('img.limg, video.lvid, .lhtml').forEach(el => {
    const path = el.dataset.p!;
    const media = el.querySelector('iframe') || el as HTMLImageElement | HTMLVideoElement;
    localUsers.set(path, (localUsers.get(path) || 0) + 1);
    clearTimeout(expiry.get(path));
    expiry.delete(path);
    let timer = 0, active = true;
    const go = (n: number) => {
      if (!active) return;
      localUrl(path).then(url => { if (active) media.src = url; }, () => {
        if (!active) return;
        if (n < 5) timer = window.setTimeout(() => go(n + 1), 4000 * (n + 1));
        else el.replaceWith(document.createTextNode(media instanceof HTMLImageElement ? media.alt : media.title));
      });
    };
    go(0);
    cleanups.push(() => {
      active = false;
      clearTimeout(timer);
      const left = localUsers.get(path)! - 1;
      if (left) localUsers.set(path, left);
      else { localUsers.delete(path); expireLocal(path); }
    });
  });
  return () => cleanups.forEach(cleanup => cleanup());
}
async function previewLocal(el: HTMLElement) {
  const path = el.dataset.p!;
  const name = path.split('/').pop() || path;
  const dialog = document.createElement('dialog');
  dialog.className = 'local-preview';
  dialog.setAttribute('aria-label', name);
  const body = document.createElement('div');
  body.className = 'local-content';
  body.textContent = 'Loading…';
  const header = document.createElement('div');
  header.className = 'local-toolbar';
  const title = document.createElement('span');
  title.textContent = name;
  title.title = path;
  const close = document.createElement('button');
  close.textContent = 'Close';
  close.onclick = () => dialog.close();
  header.append(title, close);
  dialog.append(header, body);
  let cleanup: (() => void) | undefined;
  dialog.onclose = () => { cleanup?.(); dialog.remove(); };
  dialog.onclick = e => {
    if (e.target === dialog) dialog.close();
    const copy = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]');
    if (copy) void navigator.clipboard.writeText(copy.dataset.copy || '');
  };
  document.body.append(dialog);
  dialog.showModal();
  try {
    const url = (el instanceof HTMLImageElement && el.src) || await localUrl(path);
    if (!dialog.open) return;
    if (el instanceof HTMLImageElement) {
      const image = new Image();
      image.src = url;
      image.alt = name;
      dialog.classList.add('lbox');
      dialog.replaceChildren(image);
      image.onclick = () => dialog.close();
    } else if (/\.pdf$/i.test(path)) {
      const frame = document.createElement('iframe');
      frame.title = name;
      frame.src = url;
      body.replaceChildren(frame);
    } else {
      const text = await (await fetch(url)).text();
      if (!dialog.open) return;
      if (/\.(md|markdown|mdx|xlsx|xlsm|csv|tsv)$/i.test(path)) {
        const article = document.createElement('article');
        article.className = 'bubble mdview';
        article.innerHTML = md(text, true).map(block => 'html' in block ? block.html : '').join('');
        body.replaceChildren(article);
        cleanup = hydrateLocal(article);
      } else {
        const pre = document.createElement('pre');
        pre.textContent = text;
        body.replaceChildren(pre);
      }
    }
  } catch {
    body.textContent = 'Preview unavailable';
  }
}
document.addEventListener('click', e => {
  const fs = (e.target as HTMLElement).closest?.('.lfs');
  if (fs) { e.preventDefault(); fs.parentElement?.querySelector('iframe')?.requestFullscreen?.(); return; }
  const el = (e.target as HTMLElement).closest?.('img.limg, a.lfile') as HTMLElement | null;
  if (!el?.dataset.p) return;
  e.preventDefault();
  void previewLocal(el);
});
// Selecting text with the mouse copies it (like the Linux primary selection); inputs are left alone.
document.addEventListener('mouseup', e => {
  if (e.button !== 0 || (e.target as HTMLElement).closest?.('input, textarea, [contenteditable]')) return;
  setTimeout(() => {
    const t = window.getSelection()?.toString().trim();
    if (t) navigator.clipboard?.writeText(t).catch(() => {});
  }, 0);
});
