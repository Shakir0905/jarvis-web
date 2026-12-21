import { useEffect, useMemo, useState } from 'react';
import { Icon, SFicon } from './Icon';
import { S, foodAct, isDelivery, pinned, sendText, type Card } from '../store';

// The bot's cards for one tab (cards/<mode>.json + auto cards), drawn the way each screen wants them:
// `full` = tiles with progress, lines and actions; `strip` = one compact line of key values above a chat.
const days = (s: string) => s.replace(/\{d:(\d{4}-\d\d-\d\d)\}/g, (_, d) =>
  String(Math.round((Date.parse(d + 'T00:00:00') - new Date().setHours(0, 0, 0, 0)) / 864e5)));
const txt = (v: unknown) => (v == null ? '' : days(String(v)));
// actions come as {"Label": "ask"} in card files or [{label, ask}] from auto cards
export const actionsOf = (c: Card): [string, string][] => Array.isArray(c.actions)
  ? c.actions.filter((a: any) => a?.label && a?.ask).map((a: any) => [a.label, a.ask])
  : c.actions && typeof c.actions === 'object' ? Object.entries(c.actions).filter(([, v]) => typeof v === 'string') as [string, string][] : [];
// cards a screen shows; "To test" / "Needs you" belong to the Tasks view of project tabs
export const cardsOf = (home: string, skip: (c: Card) => boolean = () => false) =>
  S.cards.filter(c => c.home === home && !/^(to test|needs you|last)$/i.test(String(c.title || '').trim()) && !skip(c));

export function CardTiles({ cards, mode }: { cards: Card[]; mode: string }) {
  if (!cards.length) return null;
  return (
    <div className="ctiles">
      {cards.map((c, i) => {
        const acts = actionsOf(c);
        return (
          <div key={c.id || c.title || i} className={'ctile' + (c.wide ? ' wide' : '')}>
            <div className="ct">{txt(c.title)}</div>
            {c.value != null && <div className="cv">{txt(c.value)}</div>}
            {c.sub && <div className="cs">{txt(c.sub)}</div>}
            {typeof c.progress === 'number' && <div className="bar"><i style={{ width: `${Math.max(0, Math.min(1, c.progress)) * 100}%` }} /></div>}
            {Array.isArray(c.lines) && c.lines.slice(0, 3).map((l: string, k: number) => <div key={k} className="cl">{txt(l)}</div>)}
            {acts.length > 0 && <div className="cacts">{acts.slice(0, 2).map(([l, a], k) =>
              <button key={l} className={'chip' + (k === 0 ? ' acc' : '')} onClick={() => sendText(a, mode)}>{l}</button>)}</div>}
          </div>
        );
      })}
    </div>
  );
}

export function CardStrip({ cards }: { cards: Card[] }) {
  const vals = cards.filter(c => c.value != null && c.title).slice(0, 4);
  if (!vals.length) return null;
  return (
    <div className="cstrip">
      {vals.map((c, i) => (
        <div key={c.id || i} className="csi" title={txt(c.sub)}>
          <span>{txt(c.title)}</span><b>{txt(c.value)}</b>
          {typeof c.progress === 'number' && <i className="cprog"><i style={{ width: `${Math.max(0, Math.min(1, c.progress)) * 100}%` }} /></i>}
        </div>
      ))}
    </div>
  );
}

export function ChatPins() {
  const { cards, mode } = S;
  const pins = useMemo(() => cards.filter(c => c.home === mode && pinned(c)), [cards, mode]);
  const [last, setLast] = useState(pins);
  const [id, setId] = useState<string>();
  useEffect(() => {
    if (pins.length) {
      setLast(pins);
      if (!pins.some(c => c.id === id)) setId(undefined);
    } else if (last.length) {
      const timer = setTimeout(() => { setLast([]); setId(undefined); }, 220);
      return () => clearTimeout(timer);
    }
  }, [pins, id, last.length]);

  const list = pins.length ? pins : last;
  if (!list.length) return null;
  const i = Math.max(0, list.findIndex(c => c.id === id));
  const card = list[i];
  return (
    <div className={'pins' + (pins.length ? '' : ' leaving')} inert={!pins.length}>
      <ChatPin key={card.id} card={card} />
      {list.length > 1 && <button aria-label="Next pinned card" onClick={() => setId(list[(i + 1) % list.length].id)}>
        {i + 1}/{list.length}
      </button>}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

function ChatPin({ card }: { card: Card }) {
  const [open, setOpen] = useState(false);
  const [gone, setGone] = useState('');
  const [now, setNow] = useState(Date.now);
  const { eta, start } = card;
  const timed = Number.isFinite(eta) && eta > 0 && eta < 64092211200;
  useEffect(() => {
    if (!timed) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [timed]);
  const left = eta - now / 1000;
  const sec = Math.abs(Math.ceil(left));
  const progress = timed && start > 0 && start < eta ? 1 - left / (eta - start) : card.progress;
  const lines = Array.isArray(card.lines) ? card.lines.filter(Boolean) : [];
  const delivery = isDelivery(card);
  const icon = delivery ? 'truck' : SFicon(card.icon, 'pin');
  // finished delivery: a tap means "seen", the bot drops the card (card.dismiss = food action)
  const dismiss = typeof card.dismiss === 'string' ? card.dismiss : '';
  if (dismiss && gone === card.sub) return null;
  const tap = () => { if (dismiss) { setGone(card.sub); foodAct(dismiss); } else setOpen(!open); };
  return (
    <button className="pin" disabled={!lines.length && !dismiss} aria-expanded={lines.length ? open : undefined} onClick={tap}>
      <span className="pinrow">
        <Icon n={icon} s={18} />
        <b>{txt(card.value ?? card.title)}</b>
        {card.sub && <span>{txt(card.sub)}</span>}
        {timed && (delivery && left <= 0
          ? <span className="late">ETA passed</span>
          : <time className={left < 0 ? 'late' : ''}>{left < 0 && '+'}{pad(Math.floor(sec / 60))}:{pad(sec % 60)}</time>)}
        {!!lines.length && <Icon n={open ? 'up' : 'down'} s={13} />}
      </span>
      {open && !!lines.length && <span className="pinlines">{lines.map(txt).join('\n')}</span>}
      {Number.isFinite(progress) && <span className="cprog"><i style={{ width: `${Math.max(0, Math.min(1, progress)) * 100}%` }} /></span>}
    </button>
  );
}
