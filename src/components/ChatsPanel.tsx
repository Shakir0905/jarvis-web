import { Icon } from './Icon';
import { useEffect, useRef, useState } from 'react';
import { S, W, label, chatsPoll, replyOpen, hydrateLocal, type WorkMsg, type WorkChat } from '../store';
import { ago } from '../code';

export function MessageBody({ message }: { message: WorkMsg }) {
  const { photo, text } = message;
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (photo && root.current) return hydrateLocal(root.current);
  }, [photo]);
  return <>
    {photo && <span ref={root} key={photo}>
      <img className="limg" data-p={photo} alt="Photo" style={{ maxHeight: 160, maxWidth: '100%', borderRadius: 6 }} />
    </span>}
    {text === '<photo>' ? (photo ? null : 'Photo') : text}
  </>;
}

// Team view of a project tab: latest messages of its work chats (the project's Telegram folder), newest first.
const link = (c: WorkChat) => {
  const top = c.msgs[c.msgs.length - 1]?.id || '';
  if (!c.group) return `tg://user?id=${c.id}`;
  const s = String(c.id);
  return s.startsWith('-100') ? `tg://privatepost?channel=${s.slice(4)}&post=${top}` : '';
};

export function ProjectChats() {
  const d = W.data[S.mode];
  const [open, setOpen] = useState<Record<number, boolean>>({});
  return (
    <section id="tp" className="pview">
      <div className="xh">
        <span className="ph">{label(S.mode)} · work chats</span><span className="grow" />
        <button className="mini" title="Reload" onClick={() => chatsPoll(true)}>{W.busy ? '…' : <Icon n="reload" s={14} />}</button>
      </div>
      <div className="tbody">
        {!d && <div className="xnote">{W.error || 'Loading'}</div>}
        {d && !d.chats.length && <div className="xnote">No messages in 14 days</div>}
        {d?.chats.map(c => {
          const all = !!open[c.id], msgs = all ? c.msgs : c.msgs.slice(-3), href = link(c);
          return (
            <div key={c.id} className={'titem wc' + (c.unread ? ' unread' : '')} onClick={e => {
              if ((e.target as Element).closest('img.limg')) return;
              replyOpen(S.mode, c.id);
              setOpen({ ...open, [c.id]: true });
            }}>
              <div className="wcav">{c.img ? <img src={c.img} alt="" /> : <span>{c.name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 1).toUpperCase()}</span>}</div>
              <div className="wcb">
              <div className="trowh">
                <b>{href ? <a href={href} onClick={e => e.stopPropagation()}>{c.name}</a> : c.name}{c.unread > 0 && <i className="wcn">{c.unread}</i>}</b>
                <em>{ago(c.at) === "now" ? "now" : ago(c.at) + " ago"}</em>
              </div>
              {msgs.map(m => (
                <div key={m.id} className={'wcm' + (m.who === 'me' ? ' me' : '')}>
                  {c.group || m.who === 'me' ? <span className="wcw">{m.who === 'me' ? 'Me' : m.who}</span> : null}<MessageBody message={m} />
                </div>
              ))}
              </div>
            </div>
          );
        })}
        {d && W.error && <div className="xnote">{W.error}</div>}
      </div>
    </section>
  );
}
