import { Icon } from './Icon';
import { useEffect, useRef, useState } from 'react';
import { R, S, transcribe, label, replyChat, replyClose, replyDraft, replySend, replyToggle, replyOpen, incoming } from '../store';
import { ago } from '../code';

// Right panel: an incoming work-chat message with a ready reply. Send = tap; the line below asks Claude to rework it.
export function ReplyPanel() {
  const c = replyChat();
  const [ask, setAsk] = useState('');
  const [, bump] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const [voice, setVoice] = useState('');
  const state = R.token ? S.sendStates[R.token] : '';
  useEffect(() => { if (state === 'sent') { const t = setTimeout(() => replyClose(), 900); return () => clearTimeout(t); } }, [state]);
  const go = (t = ask) => { const a = t.trim(); if (!a || R.busy) return; setAsk(''); replyDraft(a); };
  // voice: tap to record, tap again to stop; the recognized words go straight to Claude as the change request
  const mic = async () => {
    if (rec.current) { rec.current.stop(); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return; }
    const r = new MediaRecorder(stream), parts: Blob[] = [];
    r.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    r.onstop = async () => {
      stream.getTracks().forEach(t => t.stop()); rec.current = null;
      if (!parts.length) { setVoice(''); return; }
      setVoice('busy');
      const ext = /ogg/.test(r.mimeType) ? 'ogg' : /mp4/.test(r.mimeType) ? 'm4a' : 'webm';
      try { go(await transcribe(new Uint8Array(await new Blob(parts, { type: r.mimeType }).arrayBuffer()), ext)); } catch {}
      setVoice('');
    };
    rec.current = r; r.start(); setVoice('rec');
  };
  // Space in the empty change line starts voice, Space while recording stops and sends (like the main input)
  const micRef = useRef(mic); micRef.current = mic;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      const t = e.target as HTMLElement;
      if (!rec.current && !(t.matches?.('#reply .rpa input') && !(t as HTMLInputElement).value.trim())) return;
      e.preventDefault(); e.stopImmediatePropagation(); micRef.current();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, []);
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
        <button className="mini" title="Done" onClick={() => replyClose()}>✗</button>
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
        <input value={ask} placeholder={voice === 'rec' ? 'Listening…' : R.busy ? 'Drafting…' : 'Change it…'} onChange={e => setAsk(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); go(); } }} />
        <button className={'mini rpv' + (voice ? ' ' + voice : '')} title={voice === 'rec' ? 'Stop' : 'Voice'} onClick={mic} disabled={voice === 'busy'}>
          {voice === 'busy' ? '…' : <Icon n="mic" s={16} />}</button>
        <button className="rps" disabled={!R.token || R.busy || state === 'sending' || state === 'sent'} onClick={replySend} title="Send">
          {state === 'sent' ? '✓' : state === 'sending' ? '…' : state === 'failed' ? '↻' : <Icon n="send" s={18} />}</button>
      </div>
    </aside>
  );
}
