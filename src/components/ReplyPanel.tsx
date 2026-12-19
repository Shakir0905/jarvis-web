import { Icon } from './Icon';
import { useEffect, useRef, useState } from 'react';
import { useVoice } from '../voice';
import { R, S, label, replyChat, replyClose, replyDraft, replySend, replyToggle, replyOpen, incoming } from '../store';
import { ago } from '../code';

// Right panel: an incoming work-chat message with a ready reply. Send = tap; the line below asks Claude to rework it.
export function ReplyPanel() {
  const c = replyChat();
  const [ask, setAsk] = useState('');
  const [, bump] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const state = R.token ? S.sendStates[R.token] : '';
  useEffect(() => { if (state === 'sent') { const t = setTimeout(() => replyClose(), 900); return () => clearTimeout(t); } }, [state]);
  const v = useVoice(field, { onStart: () => setAsk(''), onLive: setAsk, onDone: (t, send) => { setAsk(t); if (send) go(t); } });
  const voice = v.state, mic = () => v.toggle();
  const go = (t = ask) => { const a = t.trim(); if (!a || R.busy) return; setAsk(''); replyDraft(a); };
  // voice: tap to record, tap again to stop; the recognized words go straight to Claude as the change request
  if (!R.chat || !c || R.min) {
    const inc = incoming();
    return (
      <aside id="reply" className="rail">
        <button className="mini" title="Open" onClick={() => replyToggle(false)}><Icon n="left" s={16} /></button>
        {inc.slice(0, 8).map(n => (
          <button key={n.chat.id} className="wcav new" title={n.chat.name} onClick={() => replyOpen(n.mode, n.chat.id)}>
            {n.chat.img ? <img src={n.chat.img} alt="" /> : <span>{n.chat.name.slice(0, 1).toUpperCase()}</span>}</button>
        ))}
      </aside>
    );
  }
  const more = incoming().filter(x => x.chat.id !== c.id).length;
  return (
    <aside id="reply">
      <div className="rph">
        <div className="wcav">{c.img ? <img src={c.img} alt="" /> : <span>{c.name.slice(0, 1).toUpperCase()}</span>}</div>
        <div className="rpt"><b>{c.name}</b><em>{label(R.chat.mode)} · {ago(c.at) === 'now' ? 'now' : ago(c.at) + ' ago'}{more ? ` · +${more}` : ''}</em></div>
        <button className="mini flip" title="Collapse" onClick={() => replyToggle(true)}><Icon n="left" s={16} /></button>
        <button className="mini" title="Done" onClick={() => replyClose()}><Icon n="x" s={14} /></button>
      </div>
      <div className="rpmsgs">
        {c.msgs.slice(-5).map(m => (
          <div key={m.id} className={'rpm' + (m.who === 'me' ? ' me' : '')}>
            {c.group && m.who !== 'me' && <span className="wcw">{m.who}</span>}{m.text}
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
    </aside>
  );
}
