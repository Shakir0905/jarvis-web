import { T, openPanel } from '../store';
import { ago, dur } from '../code';
import { Icon } from './Icon';

// Background work at a glance (bot: wf_tasks). Empty groups are not shown.
export function TasksPanel() {
  const d = T.data;
  const now = Date.now() / 1000;
  const needs = d ? [...d.needs.map((x: any) => ({ t: x.text, s: x.session })),
    ...d.failed.map((x: any) => ({ t: `Failed · ${x.name}`, s: x.result || `${ago(x.at)} ago` }))] : [];
  const bySession: Record<string, string[]> = {};
  for (const t of d?.tests || []) (bySession[t.session] ??= []).push(t.text);
  const empty = d && !needs.length && !d.running.length && !d.done.length && !d.tests.length;
  return (
    <aside id="tp">
      <div className="xh"><span className="ph">Tasks</span><span className="grow" />
        <button className="mini" title="Close (Esc)" onClick={() => openPanel(null)}><Icon n="x" s={12} /></button></div>
      <div className="tbody">
        {!d && <div className="xnote">{T.error || 'Loading'}</div>}
        {needs.length > 0 && <section className="tg"><div className="tgh">Needs you</div>
          {needs.map((x, i) => <div key={i} className="titem need"><b>{x.t}</b><em>{x.s}</em></div>)}</section>}
        {d?.running.length > 0 && <section className="tg"><div className="tgh">Running</div>
          {d.running.map((r: any) => {
            const p = Math.min(0.99, Math.max(0, (now - r.since) / Math.max(1, r.eta - r.since)));
            const left = r.eta - now, fin = p >= 0.85;
            return (
              <div key={r.name} className={'titem run' + (fin ? ' fin' : '')}>
                <div className="trowh"><b>{r.name}</b><em>{r.engine}</em></div>
                <div className="bar"><i style={{ width: `${(p * 100).toFixed(1)}%` }} /></div>
                <div className="tsub"><span>{fin ? 'Finishing' : `${Math.round(p * 100)}%`} · {dur(now - r.since)}</span>
                  <span>{left > 0 ? `ETA ~${dur(left)}` : 'any moment'}</span></div>
              </div>
            );
          })}</section>}
        {d && (d.done.length > 0 || d.tests.length > 0) && <section className="tg"><div className="tgh">Done · 24 h</div>
          {d.done.map((x: any, i: number) => (
            <div key={i} className="titem"><div className="trowh"><b>{x.name}</b><em>{ago(x.at)} ago · {dur(x.seconds)}</em></div>
              {x.result && <div className="tres">{x.result}</div>}</div>
          ))}
          {d.tests.length > 0 && <div className="tsubh">To test</div>}
          {Object.entries(bySession).map(([s, ls]) => (
            <div key={s} className="titem"><div className="trowh"><b>{s}</b></div>{ls.map((l, i) => <div key={i} className="tline">{l}</div>)}</div>
          ))}</section>}
        {empty && <div className="xnote">Nothing in the background</div>}
        {d && T.error && <div className="xnote">{T.error}</div>}
      </div>
    </aside>
  );
}
