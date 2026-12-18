import { B, S } from '../store';
import { mdCached } from '../md';
import { CardTiles, cardsOf } from './Cards';

// Finance tab, Balance view: escrow / card / savings / payoff tiles from the finance cards,
// then the budget notes themselves (~/PROJECTS/finance/budget.md, read-only through wf_file).
export function FinanceBalance() {
  const cards = cardsOf('finance');
  const notes = B.text ? mdCached(B.text) : [];
  return (
    <div id="finance" className="pscroll">
      {cards.length ? <CardTiles cards={cards} mode="finance" /> : <div className="xnote">No balance yet</div>}
      <div className="psec"><span>Budget notes</span><em>budget.md{B.loading ? ' · loading' : ''}</em></div>
      {B.error && !B.text && <div className="xnote">{B.error}</div>}
      <div className="notes">{notes.map((b, i) => 'html' in b ? <div key={i} className="blk" dangerouslySetInnerHTML={{ __html: b.html }} /> : null)}</div>
      {!S.online && <div className="xnote">Offline · last known data</div>}
    </div>
  );
}
