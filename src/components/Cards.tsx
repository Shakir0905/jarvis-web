import { S, sendText, type Card } from '../store';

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
