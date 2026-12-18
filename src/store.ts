// App state and the relay protocol. Plain mutable state + a version counter: handlers mutate, then emit()
// re-renders the React tree (useStore). Mirrors the iPhone app's message flow.
import { useSyncExternalStore } from 'react';
import { Box, enc, hex, parsePairing, type Pairing } from './crypto';
import { LS } from './ls';
import { Relay, type Ev } from './relay';

export type Item = { id: string; mine: boolean; text: string; status?: string; replyTo?: string; options?: { title: string; reply: string }[] };
export type Session = { mode: string; label: string };
export type Waiting = { mode: string; at: number; acked: boolean; tries: number; text: string; last?: number };
export type Card = Record<string, any>;
export type Panel = 'tasks' | 'files' | null;

export const FOOD = 'korzina';

export const S = {
  pairing: LS.get<Pairing | null>('pairing', null),
  pairError: '',
  sessions: LS.get<Session[]>('sessions', []),
  mode: LS.get<string>('lastSession', 'bot'),
  cards: (LS.get<Card[]>('cards', []) || []).filter(c => c.home === FOOD),   // Food tab only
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
  sendStates: {} as Record<string, string>,
  edits: {} as Record<string, string>,
  effortPending: null as object | null,
  online: false,
  panel: null as Panel,
  pop: '' as '' | 'effort' | 'limits',
  forceBottom: true,
  food: { status: '', busy: false, req: '', fryer: '', fryerReq: '' },
};
if (S.mode === 'today' || S.mode === 'tasks') S.mode = S.sessions[0]?.mode || 'bot';

// ---------- render plumbing ----------
let version = 0, queued = false;
const subs = new Set<() => void>();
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
const saveChat = (m: string) => LS.set('chat.' + m, chat(m).slice(-80));
const saveWaiting = () => LS.set('waiting', S.waiting);
export const label = (m: string) => S.sessions.find(s => s.mode === m)?.label || (m === FOOD ? 'Food' : m);
export const cap = (s: string) => s ? s[0].toUpperCase() + s.slice(1) : '';

// multipart texts (history, reply, today ...), keyed by type/re/batch; done batches are ignored
const parts = new Map<string, Record<number, string>>(), doneBatches: string[] = [];
function assemble(e: Ev): string | null {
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
function remember(k: string) { doneBatches.push(k); if (doneBatches.length > 300) doneBatches.splice(0, 100); }

// ---------- events ----------
function onEvent(e: Ev) {
  const re: string = e.re || '';
  switch (e.type) {
    case 'state': {
      if (Array.isArray(e.sessions)) {
        const seen = new Set<string>();
        S.sessions = e.sessions.filter((s: Ev) => s.mode && s.mode !== 'docs' && !seen.has(s.mode) && seen.add(s.mode))
          .map((s: Ev) => ({ mode: s.mode, label: s.label || s.mode }));
        LS.set('sessions', S.sessions);
        if (S.sessions.length && !S.sessions.some(s => s.mode === S.mode)) switchTo(S.sessions[0].mode);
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
    case 'wf_data': wfData(e); return;
    case 'ack': case 'live': case 'progress': markAcked(re); break;
    case 'stopped': clearWaiting(re); break;
    case 'error':
      if (S.waiting[re]) {
        const m = S.waiting[re].mode;
        clearWaiting(re);
        chat(m).push({ id: 'e' + re, mine: false, text: e.text || 'Error', replyTo: re });
        saveChat(m);
      }
      break;
    case 'resend': if (S.waiting[re]) resend(re); break;
    case 'reply_draft': {
      if (!e.mode || !e.text) break;
      const d = S.drafts[re];
      if (d && d.revision >= e.revision) break;
      S.drafts[re] = { mode: e.mode, text: e.text, revision: e.revision || 0, at: Date.now() };
      markAcked(re);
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
      if (prev) prev.text = content;
      else {
        const last = [...c].reverse().find(i => !i.mine);
        if (last && !last.replyTo && last.text === content) last.replyTo = re;
        else c.push({ id: 'r' + re, mine: false, text: content, replyTo: re });
      }
      saveChat(m);
      if (m !== S.mode && !e.lookup) markUnread(m);
      break;
    }
    case 'reply_options': {
      const text = assemble(e);
      if (text == null || !e.mode) break;
      try {
        const item = [...chat(e.mode)].reverse().find(i => i.replyTo === re);
        if (item) { item.options = JSON.parse(text); saveChat(e.mode); }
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
      // widget cards are not shown; only the Food tab reads its korzina cards (dishes, orders, delivery)
      const text = assemble(e);
      if (text == null || (e.schema ?? 1) !== 1) break;
      const rev = e.revision || 0;
      if (rev && rev < S.cardsRevision) break;
      try {
        S.cards = (JSON.parse(text) as Card[]).filter(c => c.home === FOOD);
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
      todayAt = Date.now(); relay?.send('today');  // new dish/step state comes with the cards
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
  if (!w || w.acked) return;
  w.acked = true; saveWaiting();
  const it = chat(w.mode).find(i => i.id === id);
  if (it) { it.status = 'sent'; saveChat(w.mode); }
}
function clearWaiting(id: string) {
  const w = S.waiting[id];
  if (!w) return;
  delete S.waiting[id]; saveWaiting();
  const it = chat(w.mode).find(i => i.id === id);
  if (it) { it.status = 'sent'; saveChat(w.mode); }
}
function markUnread(m: string) { S.unread[m] = true; LS.set('unread', S.unread); }

const norm = (s: string) => (s || '').replace(/\s+/g, ' ').trim();
function mergeHistory(m: string, arr: Ev[]) {
  const hist: Item[] = arr.filter(x => typeof x.text === 'string')
    .map(x => ({ id: 'h' + hashStr((x.mine ? 'm' : 'r') + x.text), mine: !!x.mine, text: x.text, options: x.options }));
  const local = chat(m);
  let head: Item[] = [];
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
function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

// ---------- actions ----------
export async function sendText(text: string, m = S.mode) {
  text = text.trim();
  if (!text || !relay) return;
  const id = crypto.randomUUID().toUpperCase();
  chat(m).push({ id, mine: true, text, status: 'sending' });
  S.waiting[id] = { mode: m, at: Date.now(), acked: false, tries: 1, text };
  saveChat(m); saveWaiting();
  if (m !== S.mode) switchTo(m); else S.forceBottom = true;
  emit();
  const ok = await relay.send('msg', { text, mode: m, replyDrafts: true, replyFallback: true }, { durable: true, id });
  if (!ok) {
    const it = chat(m).find(i => i.id === id);
    if (it && it.status === 'sending') { it.status = 'failed'; saveChat(m); emit(); }
  }
}
export async function resend(id: string) {
  const w = S.waiting[id];
  if (!w || !relay) return;
  w.tries = (w.tries || 1) + 1; saveWaiting();
  const ok = await relay.send('msg', { text: w.text, mode: w.mode, replyDrafts: true, replyFallback: true }, { durable: true, id });
  const it = chat(w.mode).find(i => i.id === id);
  if (it && !w.acked) { it.status = ok ? 'sending' : 'failed'; saveChat(w.mode); emit(); }
}
// durable requests: resend until the relay acknowledges (it de-duplicates by id)
setInterval(() => {
  const now = Date.now();
  let changed = false;
  for (const [id, w] of Object.entries(S.waiting)) {
    if (now - w.at > 6 * 3600e3) { clearWaiting(id); changed = true; continue; }
    if (!w.acked && S.online && now - (w.last || w.at) > 25e3 && (w.tries || 1) < 8) { w.last = now; resend(id); }
  }
  for (const [id, d] of Object.entries(S.drafts)) if (now - d.at > 10 * 60e3 && !S.waiting[id]) { delete S.drafts[id]; changed = true; }
  if (changed) emit();
}, 5000);

export function stopRequest(id: string) {
  if (!relay) return;
  relay.send('stop', { target: id }, { durable: true });
  clearWaiting(id); delete S.drafts[id]; emit();
}

let switchTimer = 0, todayAt = 0;
export function switchTo(m: string) {
  if (m === S.mode) return;
  S.mode = m; LS.set('lastSession', m); LS.set('mode', m);
  delete S.unread[m]; LS.set('unread', S.unread);
  S.forceBottom = true; S.pop = '';
  X.view = null;
  emit();
  if (S.panel === 'files') xLoad(X.tab);
  // one request per settled tab (fast tab browsing must not burn the ntfy quota)
  clearTimeout(switchTimer);
  switchTimer = window.setTimeout(() => {
    relay?.send('switch', { mode: S.mode, layoutSchema: 1 });
    if (S.mode === FOOD && Date.now() - todayAt > 60e3) { todayAt = Date.now(); relay?.send('today'); }
  }, 600);
}
export function cycleTab(step: number) {
  const all = S.sessions.map(s => s.mode);
  if (!all.length) return;
  const i = all.indexOf(S.mode);
  switchTo(all[((i < 0 ? 0 : i + step) % all.length + all.length) % all.length]);
}

export function hello() {
  if (!relay) return;
  relay.send('hello', { layoutSchema: 1, mode: S.mode, replyDrafts: true, replyFallback: true, uiRevision: 4102444800 });
  todayAt = Date.now();
  relay.send('today');
  setTimeout(tasksTick, 3000);
}
export function refresh() {
  hello();
  relay?.send('switch', { mode: S.mode, layoutSchema: 1 });
  if (S.panel === 'tasks') tasksPoll();
  if (S.panel === 'files') xLoad(X.tab, true);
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
export function wfRequest(type: string, fields: Ev = {}, timeout = 45e3): Promise<any> {
  if (!relay) return Promise.reject(new Error('Offline'));
  const r = relay;
  const id = crypto.randomUUID().toUpperCase();
  return new Promise((resolve, reject) => {
    const t = window.setTimeout(() => { wfPending.delete(id); reject(new Error('No answer, try again')); }, timeout);
    wfPending.set(id, { resolve, reject, t });
    r.send(type, fields, { id }).then(ok => {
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
      const r = await fetch(e.url, { cache: 'no-store' });
      if (!r.ok) throw new Error('Download failed');
      const box = await Box.make(S.pairing!.key);
      p.resolve((await box.inflate(new Uint8Array(await r.arrayBuffer()))).data);
    } else p.resolve(e.data);
  } catch (x) { p.reject(x as Error); }
}

// ---------- files / changes panel ----------
export type XView = { kind: 'file' | 'diff' | 'turn'; title: string; loading?: boolean; error?: string; data?: any; path?: string; anchor?: string | null };
export const X = {
  tab: LS.get<'files' | 'changes'>('xp.tab', 'files'),
  split: LS.get('xp.split', false),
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

export async function xOpen(kind: XView['kind'], args: { title: string; path?: string; commit?: string; anchor?: string | null }) {
  const mode = S.mode, root = X.rootIdx[mode] ?? 0;
  X.view = { kind, title: args.title, loading: true, anchor: args.anchor, path: args.path };
  emit();
  try {
    let d;
    if (kind === 'file') d = await wfRequest('wf_file', { mode, root, path: args.path });
    else if (kind === 'turn') d = await wfRequest('wf_turn', { mode }, 60e3);
    else d = await wfRequest('wf_diff', { mode, root, commit: args.commit || '' }, 60e3);
    if (X.view?.title !== args.title) return;
    X.view = { kind, title: args.title, data: d, path: args.path, anchor: args.anchor };
  } catch (e) {
    if (X.view?.title === args.title) X.view = { kind, title: args.title, error: (e as Error).message };
  }
  emit();
}

// ---------- tasks panel ----------
export const T = {
  data: LS.get<any>('tasks', null), version: '', timer: 0, error: '', busy: false, at: 0,
  auto: false,                                   // panel was opened by the app, not by the owner
  dismissed: LS.get('tasks.dismissed', ''),      // what was on the panel when the owner closed it
};
// running jobs and things waiting for the owner: the only reason to open the panel unasked
export function tasksAttention() {
  const d = T.data;
  if (!d) return '';
  return [...(d.running || []).map((r: Ev) => 'r' + r.name), ...(d.needs || []).map((x: Ev) => 'n' + x.text),
    ...(d.failed || []).map((x: Ev) => 'f' + x.name)].join('|');
}
export const tasksNeeds = () => (T.data?.needs?.length || 0) + (T.data?.failed?.length || 0);

export async function tasksPoll() {
  if (T.busy || !relay) return;
  T.busy = true; T.at = Date.now();
  try {
    const d = await wfRequest('wf_tasks', { version: T.version }, 40e3);
    if (!d.unchanged) { T.data = d; T.version = d.version; LS.set('tasks', d); }
    T.error = '';
  } catch (e) { T.error = (e as Error).message; }
  T.busy = false;
  const att = tasksAttention();
  if (att && att !== T.dismissed && !S.panel) { S.panel = 'tasks'; T.auto = true; }
  else if (!att && S.panel === 'tasks' && T.auto) S.panel = null;
  emit();
}
export function tasksTick() {
  clearTimeout(T.timer);
  const visible = S.panel === 'tasks' && !document.hidden;
  if (visible || Date.now() - T.at > 290e3) tasksPoll();
  T.timer = window.setTimeout(tasksTick, visible ? 30e3 : 300e3);  // ntfy quota is shared with the bot
}

export function openPanel(p: Panel) {
  if (S.panel === 'tasks' && p !== 'tasks') { T.dismissed = tasksAttention(); LS.set('tasks.dismissed', T.dismissed); }
  S.panel = p; T.auto = false;
  if (p === 'tasks') tasksTick();
  if (p === 'files') xLoad(X.tab);
  emit();
}
export const togglePanel = (p: Exclude<Panel, null>) => openPanel(S.panel === p ? null : p);

// Esc: the innermost open thing closes first (popover, file view, side panel, then a page hook like Food's back)
export const escHooks: (() => boolean)[] = [];
export function escape() {
  if (S.pop) S.pop = '';
  else if (S.panel === 'files' && X.view) X.view = null;
  else if (S.panel) { openPanel(null); return true; }
  else return escHooks.some(f => f());
  emit();
  return true;
}

// ---------- boot ----------
export async function connect() {
  relay?.stop();
  relay = null;
  if (!S.pairing) { emit(); return; }
  let box;
  try { box = await Box.make(S.pairing.key); } catch { S.pairing = null; S.pairError = 'Invalid code'; emit(); return; }
  S.pairError = '';
  relay = new Relay(S.pairing, box, e => { try { onEvent(e); } catch (x) { console.error(x); } }, on => {
    const was = S.online;
    S.online = on;
    if (on && !was) hello();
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
  LS.del('pairing'); S.pairing = null; S.pop = ''; relay?.stop(); relay = null; emit();
}

let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else {
    if (hiddenAt && Date.now() - hiddenAt > 120e3) hello();
    if (S.panel === 'tasks') tasksTick();
  }
});
// running-job progress and cooking timers move without events
setInterval(() => { if (S.panel === 'tasks' && T.data?.running?.length) emit(); }, 5000);
setInterval(() => { if (S.mode === FOOD && S.cards.some(c => c.food?.cook?.end)) emit(); }, 1000);
