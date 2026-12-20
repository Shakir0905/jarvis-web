import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { S, chat, emit, hydrateLocal, fixText as remoteFix, replySendStatus, resend, sendReplyDraft, sendText, stopRequest, type Item } from '../store';
import { inline, md, mdCached, type Block } from '../md';
import { fix } from '../layout';
import { ChatPins } from './Cards';
import { Icon } from './Icon';

const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 120;
// per tab: where the chat was left (null = stuck to the bottom), restored before paint on return
const kept: Record<string, number | null> = {};
// own messages typed on the wrong layout (also from Telegram / the iPhone app) are shown fixed, display only;
// texts already on screen once are not animated again (re-render, tab switch), only a new fixed bubble at the bottom slides once
const fixed = new Map<string, string>();
const fixText = (t: string) => { let v = fixed.get(t); if (v === undefined) fixed.set(t, v = fix(t)); return v; };
const seen: Record<string, Set<string>> = {};
// after sending, the bot's Claude fixes typos too (a few seconds); results kept across reloads, one request per text
const typoKey = 'typofix';
const typo: Record<string, string> = (() => { try { return JSON.parse(localStorage.getItem(typoKey) || '{}'); } catch { return {}; } })();
const asked = new Set<string>();
const waiters = new Map<string, Set<() => void>>();  // every mounted bubble with this text (the bubble may remount on echo)
function askTypo(t: string) {
  if (t in typo || asked.has(t) || !/[а-яё]/i.test(t) || t.trim().length < 6 || t.length > 1500) return;
  asked.add(t);
  remoteFix(t).then(res => {
    typo[t] = res;
    const keys = Object.keys(typo); if (keys.length > 400) keys.slice(0, 100).forEach(k => delete typo[k]);
    try { localStorage.setItem(typoKey, JSON.stringify(typo)); } catch { /* full */ }
    if (res !== t) waiters.get(t)?.forEach(f => f());
  }, () => asked.delete(t));
}

function flash(el: HTMLElement) {
  if (el.tagName === 'BUTTON') { const t = el.textContent; el.textContent = 'Copied'; setTimeout(() => (el.textContent = t), 1200); }
  else { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 600); }
}

export function Chat() {
  const box = useRef<HTMLDivElement>(null);
  const mode = S.mode;
  const stick = useRef(kept[mode] == null);
  const restore = useRef(kept[mode]);
  const items = chat(mode);
  const shown = seen[mode] ||= new Set();
  if (!shown.size) items.forEach(it => it.mine && shown.add(it.text));   // first look at the tab: history is not animated
  const drafts = Object.entries(S.drafts).filter(([, d]) => d.mode === mode);
  const typing = Object.entries(S.waiting).some(([id, w]) => w.mode === mode && !S.drafts[id]);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && (S.forceBottom || stick.current)) { el.scrollTop = el.scrollHeight; stick.current = true; }
    else if (el && restore.current != null) el.scrollTop = restore.current;
    restore.current = null;
    S.forceBottom = false;
  });

  const onClick = (e: React.MouseEvent) => {
    const c = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]');
    if (c) { navigator.clipboard.writeText(c.dataset.copy || '').then(() => flash(c)); return; }
    // click on a message copies it, like a tap in the iPhone app (links, media, buttons and selections keep their own behaviour)
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLElement>('.msg:not(.draft) .bubble');
    if (!b || t.closest('a, button, img, video, iframe, textarea, input, .code, .olist') || String(window.getSelection() || '')) return;
    const clone = b.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('.olist, .meta').forEach(n => n.remove());
    b.appendChild(clone); clone.style.cssText = 'position:absolute;left:-9999px';
    const txt = clone.innerText.trim(); clone.remove();
    if (txt) navigator.clipboard.writeText(txt).then(() => flash(b));
  };

  return (
    <div id="chat" ref={box} onScroll={e => { const el = e.currentTarget; stick.current = nearBottom(el); kept[mode] = stick.current ? null : el.scrollTop; }} onClick={onClick}>
      <ChatPins />
      {items.map((it, i) => <Msg key={it.id + ":" + i} it={it} last={i === items.length - 1} fresh={it.mine && i >= items.length - 2 && !shown.has(it.text)} />)}
      {drafts.map(([id, d]) => (
        <div key={'d' + id} className="msg bot draft"><div className="bubble"><Blocks blocks={md(d.text)} /><span className="caret" /></div></div>
      ))}
      {typing && <div className="msg bot typing"><i className="glow" /></div>}
    </div>
  );
}

// the numbered choice list near the end of a reply (a short tail like "Рекомендую 2" may follow): [start, end)
const NUM = /^\s*\d+[.)]\s+\S/;
function lastList(t: string) {
  const ls = t.trimEnd().split('\n'); let e = ls.length, tail = 0;
  while (e && !NUM.test(ls[e - 1])) { if (ls[e - 1].trim() && ++tail > 2) return null; e--; }
  let b = e; while (b && NUM.test(ls[b - 1])) b--;
  return e - b >= 2 ? { ls, b, e } : null;
}

// options come as buttons: the numbered list in the text would repeat them
function noList(t: string) {
  const r = lastList(t); if (!r) return t;
  return [...r.ls.slice(0, r.b), ...r.ls.slice(r.e)].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// a numbered list right after a question is a choice even when the bot sent no options event
function parseOpts(t: string) {
  const r = lastList(t); if (!r || !r.ls.slice(Math.max(0, r.b - 3), r.b).some(l => l.includes('?'))) return undefined;
  return r.ls.slice(r.b, r.e).map(x => x.replace(/^\s*\d+[.)]\s+/, '').replace(/\*\*/g, '').trim()).map(x => ({ title: x, reply: x }));
}

const optKind = (t: string) => /^(да|yes|ok|ок|отлично|работает|нравится|go)\b/i.test(t) ? 'yes' : /^(нет|no|отмена|cancel|stop|не )/i.test(t) ? 'no' : '';

function Msg({ it, last, fresh }: { it: Item; last: boolean; fresh: boolean }) {
  const w = it.mine && S.waiting[it.id];
  if (it.mine) return <Mine it={it} w={!!w} fresh={fresh} />;
  const opts = it.options?.length ? it.options : parseOpts(it.text);
  return (
    <div className="msg bot">
      <div className="bubble">
        <Blocks blocks={mdCached(opts?.length ? noList(it.text) : it.text)} />
        {!!opts?.length && (
          <div className={'olist' + (last ? '' : ' old')}>{opts.map(o => <button key={o.title} onClick={() => sendText(o.reply)}>{o.title.replace(/^\s*\d+[.)]\s+/, '')}</button>)}</div>
        )}
      </div>
      <button className="rq" title="Reply" onClick={() => { S.quotes[S.mode] = it.text; emit(); document.getElementById('input')?.focus(); }}><Icon n="reply" s={15} /></button>
    </div>
  );
}

// the same slide as the composer: the text as typed slides out to the right, the fixed one slides back in
function Mine({ it, w, fresh }: { it: Item; w: boolean; fresh: boolean }) {
  const base = fixText(it.text);
  const [, bump] = useState(0);
  const text = typo[base] ?? base;
  const [stage, setStage] = useState<'' | 'out' | 'in'>(() => fresh && text !== it.text ? 'out' : '');
  useEffect(() => {
    if (base in typo) return;
    const f = () => { bump(n => n + 1); setStage('out'); };
    let set = waiters.get(base); if (!set) waiters.set(base, set = new Set());
    set.add(f);
    if (fresh) askTypo(base);
    return () => { set!.delete(f); };
  }, [base, fresh]);
  useEffect(() => {
    seen[S.mode]?.add(it.text);
    if (!stage) return;
    const t = window.setTimeout(() => setStage(stage === 'out' ? 'in' : ''), stage === 'out' ? 140 : 160);
    return () => clearTimeout(t);
  }, [stage, it.text]);
  return (
    <div className="msg mine">
      <div className={'bubble' + (stage ? ' lay-' + stage : '')}>{it.photo && <img className="mphoto" src={it.photo} alt="" title="Click: copy · hold: open" {...photoTap()} />}<p dangerouslySetInnerHTML={{ __html: inline(stage === 'out' ? it.text : text).replace(/\n/g, '<br>') }} /></div>
      {w && (
        <div className="meta">
          {w && <button className="mini stop" title="Stop" onClick={() => stopRequest(it.id)}><Icon n="stop" s={14} /></button>}
        </div>
      )}
    </div>
  );
}

function Blocks({ blocks }: { blocks: Block[] }) {
  useEffect(() => hydrateLocal());
  return <>{blocks.map((b, i) => 'html' in b
    ? <div key={i} className="blk" dangerouslySetInnerHTML={{ __html: b.html }} />
    : <ReplyCard key={b.reply.token} {...b.reply} />)}</>;
}

const LABEL: Record<string, string> = { ready: 'Send', sending: 'Sending', sent: 'Sent', failed: 'Failed' };
function ReplyCard({ token, dest, text }: { token: string; dest: string; text: string }) {
  useEffect(() => replySendStatus(token), [token]);
  const st = S.sendStates[token] || 'ready';
  const v = S.edits[token] ?? text;
  const ref = useRef<HTMLTextAreaElement>(null);
  return (
    <div className={'rcard' + (st === 'sent' ? ' sent' : '')}>
      <div className="rhead"><span>Reply</span><span className="rdest">{dest}</span></div>
      <textarea ref={ref} className="redit" rows={Math.min(10, v.split('\n').length + 1)} defaultValue={v} readOnly={st !== 'ready'}
        onChange={e => { S.edits[token] = e.target.value; }} />
      <div className="ract">
        <button className="mini" onClick={e => { const b = e.currentTarget; navigator.clipboard.writeText(ref.current?.value || '').then(() => flash(b)); }}>Copy</button>
        <button className="mini rsend" disabled={st !== 'ready'} onClick={() => { sendReplyDraft(token, text); emit(); }}>{LABEL[st] || 'Send'}</button>
      </div>
    </div>
  );
}

// a photo in the chat: click copies it like text messages, holding it opens it big (hold again to fold)
function photoTap() {
  let t = 0, held = false;
  return {
    onPointerDown: (e: React.PointerEvent<HTMLImageElement>) => { const img = e.currentTarget; held = false; t = window.setTimeout(() => { held = true; img.classList.toggle('big'); }, 450); },
    onPointerUp: () => clearTimeout(t),
    onPointerLeave: () => clearTimeout(t),
    onClick: (e: React.MouseEvent) => {
      e.stopPropagation();
      if (held) return;
      const img = e.currentTarget as HTMLImageElement, c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d')!.drawImage(img, 0, 0);
      c.toBlob(b => { if (b) navigator.clipboard.write([new ClipboardItem({ 'image/png': b })]).then(() => { img.classList.add('copied'); window.setTimeout(() => img.classList.remove('copied'), 600); }, () => {}); }, 'image/png');
    },
  };
}
