import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { S, chat, chatRevision, useStore, emit, hydrateLocal, fixText as remoteFix, replySendStatus, sendReplyDraft, sendText, stopRequest, type Item } from '../store';
import { CHECK_SVG, inline, md, mdCached, type Block } from '../md';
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
  if (Object.hasOwn(typo, t) || asked.has(t) || !/[а-яё]/i.test(t) || t.trim().length < 6 || t.length > 1500) return;
  asked.add(t);
  remoteFix(t).then(res => {
    asked.delete(t);
    typo[t] = res;
    const keys = Object.keys(typo); if (keys.length > 400) keys.slice(0, 100).forEach(k => delete typo[k]);
    try { localStorage.setItem(typoKey, JSON.stringify(typo)); } catch { /* full */ }
    if (res !== t) waiters.get(t)?.forEach(f => f());
  }, () => asked.delete(t));
}

function flash(el: HTMLElement) {
  if (el.tagName === 'BUTTON') { if (el.dataset.done) return; const t = el.innerHTML; el.dataset.done = '1'; el.innerHTML = CHECK_SVG; setTimeout(() => { el.innerHTML = t; delete el.dataset.done; }, 1200); }
  else { el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 600); }
}

export function Chat() {
  const box = useRef<HTMLDivElement>(null);
  const mode = S.mode;
  const stick = useRef(kept[mode] == null);
  const restore = useRef(kept[mode]);
  const drafts = Object.entries(S.drafts).filter(([, d]) => d.mode === mode);
  const typing = Object.entries(S.waiting).some(([id, w]) => w.mode === mode && !S.drafts[id]);
  const lastItem = chat(mode).at(-1);
  const sug = !typing && !drafts.length && lastItem && !lastItem.mine ? S.suggestions[mode] : '';   // suggestion chip under the last reply, right side (as in the iPhone app)

  useLayoutEffect(() => {
    const el = box.current!;
    const follow = () => { if (stick.current) el.scrollTop = el.scrollHeight; };
    if (restore.current != null) el.scrollTop = restore.current;
    else follow();
    const observer = new ResizeObserver(follow);
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!S.forceBottom) return;
    stick.current = true;
    kept[mode] = null;
    box.current!.scrollTop = box.current!.scrollHeight;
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
    clone.querySelectorAll('.olist, .meta, button, iframe, video, img').forEach(n => n.remove());
    b.appendChild(clone); clone.style.cssText = 'position:absolute;left:-9999px';
    const txt = clone.innerText.trim(); clone.remove();
    if (txt) navigator.clipboard.writeText(txt).then(() => flash(b));
  };

  return (
    <div id="chat" ref={box} onScroll={e => { const el = e.currentTarget; stick.current = nearBottom(el); kept[mode] = stick.current ? null : el.scrollTop; }} onClick={onClick}>
      <div>
        <ChatPins />
        <History mode={mode} revision={chatRevision[mode]} />
        {drafts.map(([id, d]) => (
          <div key={'d' + id} className="msg bot draft"><div className="bubble"><Draft text={d.text} /><span className="caret" /></div></div>
        ))}
        {typing && <div className="msg bot typing"><i className="glow" /></div>}
        {sug && <div className="msg sugrow"><button className="sugchip" title="Send" onClick={() => sendText(sug, mode)}>{sug}</button></div>}
      </div>
    </div>
  );
}

const Draft = memo(({ text }: { text: string }) => <Blocks blocks={md(text)} />);

// Items mutate in place. Pass field snapshots so a late reply or options update reaches its bubble.
const History = memo(function History({ mode }: { mode: string; revision: number }) {
  const items = chat(mode);
  const shown = seen[mode] ||= new Set();
  if (!shown.size) items.forEach(it => it.mine && shown.add(it.text));   // first look at the tab: history is not animated
  return items.map((it, i) => <Msg key={it.id + ':' + i} {...it} waiting={!!S.waiting[it.id]}
    last={i === items.length - 1} fresh={it.mine && i >= items.length - 2 && !shown.has(it.text)} />);
});

// the numbered choice list near the end of a reply (a short tail like "Рекомендую 2" may follow): [start, end)
const NUM = /^\s*\d+[.)]\s+\S/;
function lastList(t: string) {
  const ls = t.trimEnd().split('\n'); let e = ls.length, tail = 0;
  while (e && !NUM.test(ls[e - 1])) { if (ls[e - 1].trim() && ++tail > 2) return null; e--; }
  let b = e;
  while (b && NUM.test(ls[b - 1])) {
    b--;
    let j = b;
    while (j && !ls[j - 1].trim()) j--;
    if (j && NUM.test(ls[j - 1])) b = j;
  }
  if (e - b < 2) return null;
  let fence = '';
  for (let i = 0; i < b; i++) {
    const line = ls[i].trim();
    if (!fence) fence = line.match(/^(`{3,}|~{3,})/)?.[0] || '';
    else if (line.startsWith(fence) && /^(`+|~+)$/.test(line)) fence = '';
  }
  return fence ? null : { ls, b, e };
}

// options come as buttons: the numbered list in the text would repeat them
function noList(t: string) {
  const r = lastList(t); if (!r) return t;
  return [...r.ls.slice(0, r.b), ...r.ls.slice(r.e)].join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// a numbered list right after a question is a choice even when the bot sent no options event
function parseOpts(t: string) {
  const r = lastList(t); if (!r || !r.ls.slice(Math.max(0, r.b - 3), r.b).some(l => l.includes('?'))) return undefined;
  return r.ls.slice(r.b, r.e).filter(l => NUM.test(l)).map(x => x.replace(/^\s*\d+[.)]\s+/, '').replace(/\*\*/g, '').trim()).map(x => ({ title: x, reply: x }));
}

const Msg = memo(function Msg({ last, fresh, waiting, ...it }: Item & { last: boolean; fresh: boolean; waiting: boolean }) {
  if (it.mine) return <Mine it={it} w={waiting} fresh={fresh} />;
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
});

// the same slide as the composer: the text as typed slides out to the right, the fixed one slides back in
function Mine({ it, w, fresh }: { it: Item; w: boolean; fresh: boolean }) {
  const base = fixText(it.text);
  const [, bump] = useState(0);
  const text = Object.hasOwn(typo, base) ? typo[base] : base;
  const [stage, setStage] = useState<'' | 'out' | 'in'>(() => fresh && text !== it.text ? 'out' : '');
  useEffect(() => {
    if (Object.hasOwn(typo, base)) return;
    const f = () => { bump(n => n + 1); setStage('out'); };
    let set = waiters.get(base); if (!set) waiters.set(base, set = new Set());
    set.add(f);
    if (fresh) askTypo(base);
    return () => { set!.delete(f); if (!set!.size) waiters.delete(base); };
  }, [base, fresh]);
  useEffect(() => {
    seen[S.mode]?.add(it.text);
    if (!stage) return;
    const t = window.setTimeout(() => setStage(stage === 'out' ? 'in' : ''), stage === 'out' ? 140 : 160);
    return () => clearTimeout(t);
  }, [stage, it.text]);
  const body = useRef<HTMLParagraphElement>(null);
  const html = inline(stage === 'out' ? it.text : text).replace(/\n/g, '<br>');
  useEffect(() => hydrateLocal(body.current!), [html]);
  return (
    <div className="msg mine">
      <div className={'bubble' + (stage ? ' lay-' + stage : '')}>{it.photo && <Photo src={it.photo} />}<p ref={body} dangerouslySetInnerHTML={{ __html: html }} /></div>
      {w && (
        <div className="meta">
          {w && <button className="mini stop" title="Stop" onClick={() => stopRequest(it.id)}><Icon n="stop" s={14} /></button>}
        </div>
      )}
    </div>
  );
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return <>{blocks.map((b, i) => 'html' in b
    ? <HtmlBlock key={i} html={b.html} />
    : <ReplyCard key={b.reply.token} {...b.reply} />)}</>;
}

const HtmlBlock = memo(function HtmlBlock({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => hydrateLocal(ref.current!), [html]);
  return <div ref={ref} className="blk" dangerouslySetInnerHTML={{ __html: html }} />;
});

const fit = (t: HTMLTextAreaElement) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
const LABEL: Record<string, string> = { ready: 'Send', sending: 'Sending', sent: 'Sent', failed: 'Failed' };
function ReplyCard({ token, dest, text }: { token: string; dest: string; text: string }) {
  useStore();
  useEffect(() => replySendStatus(token), [token]);
  const st = S.sendStates[token] || 'ready';
  const v = S.edits[token] ?? text;
  const ref = useRef<HTMLTextAreaElement>(null);
  // the whole draft visible at once, no inner scroll
  useEffect(() => { const t = ref.current!; fit(t); const o = new ResizeObserver(() => fit(t)); o.observe(t.parentElement!); return () => o.disconnect(); }, []);
  return (
    <div className={'rcard' + (st === 'sent' ? ' sent' : '')}>
      <div className="rhead"><span>Reply</span><span className="rdest">{dest}</span></div>
      <textarea ref={ref} className="redit" rows={2} defaultValue={v} readOnly={st !== 'ready'}
        onChange={e => { S.edits[token] = e.target.value; fit(e.target); }} />
      <div className="ract">
        <button className="mini" title="Copy" onClick={e => { const b = e.currentTarget; navigator.clipboard.writeText(ref.current?.value || '').then(() => flash(b)); }}><Icon n="copy" s={15} /></button>
        <button className="mini rsend" title={LABEL[st] || 'Send'} disabled={st !== 'ready'} onClick={() => { sendReplyDraft(token, text); emit(); }}>
          {st === 'sent' ? <Icon n="check" s={15} /> : st === 'failed' ? <Icon n="x" s={15} /> : st === 'sending' ? '…' : <Icon n="send" s={15} />}</button>
      </div>
    </div>
  );
}

// a photo in the chat: click copies it like text messages, holding it opens it big (hold again to fold)
function Photo({ src }: { src: string }) {
  const timer = useRef(0), held = useRef(false);
  const cancel = () => clearTimeout(timer.current);
  useEffect(() => cancel, [src]);
  return <img className="mphoto" src={src} alt="" draggable={false} title="Click: copy · hold: open"
    onPointerDown={e => {
      cancel();
      const img = e.currentTarget;
      held.current = false;
      timer.current = window.setTimeout(() => { held.current = true; img.classList.toggle('big'); }, 450);
    }}
    onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
    onClick={async e => {
      e.stopPropagation();
      const img = e.currentTarget;
      if (held.current || !img.naturalWidth) return;
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d')!.drawImage(img, 0, 0);
      try {
        // Safari requires clipboard.write inside the original click.
        const png = new Promise<Blob>((resolve, reject) => c.toBlob(b => b ? resolve(b) : reject(), 'image/png'));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
        img.classList.add('copied');
        window.setTimeout(() => img.classList.remove('copied'), 600);
      } catch { /* clipboard unavailable */ }
    }} />;
}
