import { useEffect, useRef } from 'react';
import { S, pairWith } from '../store';
import { parsePairing } from '../crypto';

export function Pair() {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <section id="pair">
      <div className="pairbox">
        <div className="logo" />
        <h1>Jarvis</h1>
        <textarea id="paircode" ref={ref} rows={3} placeholder="golos:…" spellCheck={false} autoComplete="off"
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); pairWith(e.currentTarget.value); } }}
          onPaste={e => { const t = e.currentTarget; setTimeout(() => { if (parsePairing(t.value)) pairWith(t.value); }); }} />
        <div className="pairrow"><span id="pairerr">{S.pairError}</span>
          <button className="primary" onClick={() => pairWith(ref.current?.value || '')}>Pair</button></div>
      </div>
    </section>
  );
}
