import { useState } from 'react';
import { D, docOpen, emit } from '../store';
import type { Ev } from '../relay';
import { fmtSize } from '../code';

// Docs tab: the Docs store (bot: wf_docs), searchable list grouped by category, preview on the right.
// No chat here: documents are read-only; files open in a new browser tab.
const date = (t: number) => t ? new Date(t * 1000).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';

export function Docs() {
  const all = D.docs || [];
  const q = D.q.trim().toLowerCase();
  const shown = q ? all.filter(d => [d.title, d.category, d.person, d.text].join(' ').toLowerCase().includes(q)) : all;
  const groups = new Map<string, Ev[]>();
  for (const d of shown) groups.set(d.category, [...(groups.get(d.category) || []), d]);
  const sel = all.find(d => d.id === D.sel);
  return (
    <div id="docs" className={sel ? 'has-sel' : ''}>
      <div className="dlist">
        <input className="dsearch" placeholder="Search documents" value={D.q} spellCheck={false}
          onChange={e => { D.q = e.target.value; emit(); }} />
        {!D.docs && <div className="xnote">{D.error || (D.loading ? 'Loading documents' : 'No documents yet')}</div>}
        {[...groups].map(([cat, ds]) => (
          <section key={cat}>
            <div className="xsec"><span>{cat}</span><span>{ds.length}</span></div>
            {ds.map(d => (
              <button key={d.id} className={'drow' + (d.id === D.sel ? ' on' : '')} onClick={() => { D.sel = d.id; emit(); }}>
                <b>{d.title || 'Untitled'}</b><em>{[d.person, date(d.date)].filter(Boolean).join(' · ')}</em>
              </button>
            ))}
          </section>
        ))}
        {D.docs && !shown.length && <div className="xnote">Nothing found</div>}
      </div>
      {sel ? <Preview d={sel} key={sel.id} /> : <div className="dempty">{D.docs ? `${all.length} documents` : ''}</div>}
    </div>
  );
}

function Preview({ d }: { d: Ev }) {
  const [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const open = async (f: Ev) => {
    setBusy(f.id); setErr('');
    try { await docOpen(f); } catch (e) { setErr((e as Error).message); }
    setBusy('');
  };
  return (
    <div className="dprev">
      <div className="dph">
        <button className="mini dback" title="Back (Esc)" onClick={() => { D.sel = ''; emit(); }}>Back</button>
        <div><b>{d.title}</b><em>{[d.category, d.person, date(d.date)].filter(Boolean).join(' · ')}</em></div>
      </div>
      {d.text && <pre className="dtext">{d.text}</pre>}
      {d.files.length > 0 && <div className="dfiles">
        {d.files.map((f: Ev) => (
          <button key={f.id} className="dfile" title="Open in a new tab" onClick={() => open(f)} disabled={!!busy}>
            {f.thumb ? <img src={`data:image/jpeg;base64,${f.thumb}`} alt="" /> : <span className="dnothumb">{f.kind.toUpperCase()}</span>}
            <em>{busy === f.id ? 'Opening' : `${f.kind.toUpperCase()} · ${fmtSize(f.size)}`}</em>
          </button>
        ))}
      </div>}
      {err && <div className="xnote">{err}</div>}
      {!d.text && !d.files.length && <div className="xnote">Empty record</div>}
    </div>
  );
}
