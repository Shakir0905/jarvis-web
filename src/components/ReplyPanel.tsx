import { MessageBody } from './ChatsPanel';
import { Icon } from './Icon';
import { useEffect, useRef, useState } from 'react';
import { useVoice } from '../voice';
import { R, S, W, label, replyChat, replyClose, replyDraft, replySend, replyToggle, replyOpen, incoming } from '../store';
import { ago } from '../code';

// Right panel: an incoming work-chat message with a ready reply. Send = tap; the line below asks Claude to rework it.
export function ReplyPanel() {
  const c = replyChat();
  const [ask, setAsk] = useState('');
  const [, bump] = useState(0);
  const messages = useRef<HTMLDivElement>(null);
  const latest = c?.msgs.at(-1)?.id;
  useEffect(() => {
    const list = messages.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [c?.id, latest, R.min]);
  const field = useRef<HTMLInputElement>(null);
  const state = R.token ? S.sendStates[R.token] : '';
  useEffect(() => { if (state === 'sent') { const t = setTimeout(() => replyClose(), 900); return () => clearTimeout(t); } }, [state]);
  const v = useVoice(field, { onStart: () => setAsk(''), onLive: setAsk, onDone: (t, send) => { setAsk(t); if (send) go(t); } });
  const voice = v.state, mic = () => v.toggle();
  const go = (t = ask) => { const a = t.trim(); if (!a || R.busy) return; setAsk(''); replyDraft(a); };
  // voice: tap to record, tap again to stop; the recognized words go straight to Claude as the change request
  if (!R.chat || !c || R.min) {
    const inc = incoming();
    // collapsed: no panel at all, only a floating arrow at the right edge; a glowing light on it when a chat waits for a reply
    const open = () => inc.length ? replyOpen(inc[0].mode, inc[0].chat.id) : replyToggle(false);
    return (
      <button id="replyarrow" className={inc.length ? 'new' : ''} title={inc.length ? inc[0].chat.name : 'Open'} onClick={open}>
        <Icon n="left" s={16} />{inc.length > 0 && <i className="glow" />}
      </button>
    );
  }
  const inc = incoming(), waiting = new Set(inc.map(x => x.chat.id));
  const more = inc.filter(x => x.chat.id !== c.id).length;
  // Telegram-like rail: every work chat of this session, waiting ones first, tap opens it
  const chats = [...(W.data[S.mode]?.chats || [])].sort((a, b) => +waiting.has(b.id) - +waiting.has(a.id) || b.at - a.at);
  return (
    <aside id="reply">
      <nav className="rprail">
        {chats.map(x => (
          <button key={x.id} className={'wcav' + (x.id === c.id ? ' on' : '')} title={x.name}
            onClick={() => x.id !== c.id && replyOpen(S.mode, x.id)}>
            {x.img ? <img src={x.img} alt="" /> : <span>{x.name.slice(0, 1).toUpperCase()}</span>}
            {waiting.has(x.id) && x.id !== c.id && <i className="glow" />}
          </button>
        ))}
      </nav>
      <div className="rpmain">
      <div className="rph">
        <div className="wcav">{c.img ? <img src={c.img} alt="" /> : <span>{c.name.slice(0, 1).toUpperCase()}</span>}</div>
        <div className="rpt"><b>{c.name}</b><em>{label(R.chat.mode)} · {ago(c.at) === 'now' ? 'now' : ago(c.at) + ' ago'}{more ? ` · +${more}` : ''}</em></div>
        <button className="mini flip" title="Collapse" onClick={() => replyToggle(true)}><Icon n="left" s={16} /></button>
      </div>
      <div className="rpmsgs" ref={messages} onLoad={e => {
        const list = e.currentTarget;
        if (list.scrollHeight - list.scrollTop - list.clientHeight <= 170) list.scrollTop = list.scrollHeight;
      }}>
        {c.msgs.slice(-5).map(m => (
          <div key={m.id} className={'rpm' + (m.who === 'me' ? ' me' : '')}>
            {c.group && m.who !== 'me' && <span className="wcw">{m.who}</span>}<MessageBody message={m} />
          </div>
        ))}
      </div>
      <textarea className="rpd" value={R.busy && !R.text ? '' : R.text} placeholder={R.busy ? 'Drafting…' : R.error || ''}
        onChange={e => { R.text = e.target.value; S.edits[R.token] = R.text; bump(x => x + 1); }} />
      <div className="rpa">
        <input ref={field} value={ask} placeholder={voice === 'rec' ? 'Listening…' : R.busy ? 'Drafting…' : 'Change it…'} onChange={e => setAsk(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
        <button className={'mini rpv' + (voice ? ' ' + voice : '')} title={voice === 'rec' ? 'Stop' : 'Voice'} onClick={mic} disabled={voice === 'busy'}>
          {voice === 'busy' ? '…' : <Icon n="mic" s={16} />}</button>
        <button className="rps" disabled={!R.token || R.busy || state === 'sending' || state === 'sent'} onClick={replySend} title="Send">
          {state === 'sent' ? <Icon n="check" s={18} /> : state === 'sending' ? '…' : state === 'failed' ? <Icon n="reload" s={16} /> : <Icon n="send" s={18} />}</button>
      </div>
      </div>
    </aside>
  );
}
