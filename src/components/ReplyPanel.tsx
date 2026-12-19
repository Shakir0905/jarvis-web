import { Icon } from './Icon';
import { useEffect, useState } from 'react';
import { R, S, label, replyChat, replyClose, replyDraft, replySend, incoming } from '../store';
import { ago } from '../code';

// Right panel: an incoming work-chat message with a ready reply. Send = tap; the line below asks Claude to rework it.
export function ReplyPanel() {
  const c = replyChat();
  const [ask, setAsk] = useState('');
  const [, bump] = useState(0);
  const state = R.token ? S.sendStates[R.token] : '';
  useEffect(() => { if (state === 'sent') { const t = setTimeout(() => replyClose(), 900); return () => clearTimeout(t); } }, [state]);
  if (!R.chat || !c) return null;
  const more = incoming().filter(x => x.chat.id !== c.id).length;
  const go = () => { const a = ask.trim(); if (!a || R.busy) return; setAsk(''); replyDraft(a); };
  return (
    <aside id="reply">
      <div className="rph">
        <div className="wcav">{c.img ? <img src={c.img} alt="" /> : <span>{c.name.slice(0, 1).toUpperCase()}</span>}</div>
        <div className="rpt"><b>{c.name}</b><em>{label(R.chat.mode)} · {ago(c.at) === 'now' ? 'now' : ago(c.at) + ' ago'}{more ? ` · +${more}` : ''}</em></div>
        <button className="mini" title="Close" onClick={() => replyClose()}>✗</button>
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
        <input value={ask} placeholder={R.busy ? 'Drafting…' : 'Change it…'} onChange={e => setAsk(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
        <button className="rps" disabled={!R.token || R.busy || state === 'sending' || state === 'sent'} onClick={replySend} title="Send">
          {state === 'sent' ? '✓' : state === 'sending' ? '…' : state === 'failed' ? '↻' : <Icon n="send" s={18} />}</button>
      </div>
    </aside>
  );
}
