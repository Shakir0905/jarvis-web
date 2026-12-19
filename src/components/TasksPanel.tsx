import { Icon } from './Icon';
import { S, T, label, tasksPoll } from '../store';
import { ago, dur } from '../code';

// Tasks view of a project tab: background jobs of this project only (bot: wf_tasks with mode).
// Running -> Finishing (>= 85 % of the expected time) -> Done; failures and "needs you" lines on top.
export function ProjectTasks() {
  const d = T.data[S.mode];
  const now = Date.now() / 1000;
  const needs = d ? [...d.needs.map(x => ({ t: x.text, s: '', bad: false })),
    ...d.failed.map(x => ({ t: x.name, s: x.result || `${ago(x.at)} ago`, bad: true }))] : [];
  const empty = d && !needs.length && !d.running.length && !d.done.length && !d.tests.length;
  return (
    <section id="tp" className="pview">
      <div className="xh">
        <span className="ph">{label(S.mode)} · background work</span><span className="grow" />
        <button className="mini" title="Reload" onClick={tasksPoll}>{T.busy ? '…' : <Icon n="reload" s={14} />}</button>
      </div>
      <div className="tbody">
        {!d && <div className="xnote">{T.error || 'Loading'}</div>}
        {needs.length > 0 && <section className="tg"><div className="tgh">Needs you</div>
          {needs.map((x, i) => <div key={i} className={'titem need' + (x.bad ? ' bad' : '')}>
            <b>{x.bad && <i className="sym bad"><Icon n="x" s={12} /></i>}{x.t}</b>{x.s && <em>{x.s}</em>}</div>)}</section>}
        {d && d.running.length > 0 && <section className="tg"><div className="tgh">Running</div>
          {d.running.map(r => {
            const p = Math.min(0.99, Math.max(0, (now - r.since) / Math.max(1, r.eta - r.since)));
            const left = r.eta - now, fin = p >= 0.85;
            return (
              <div key={r.name + r.since} className={'titem run' + (fin ? ' fin' : '')}>
                <div className="trowh"><b><i className="sym">{fin ? <Icon n="reload" s={12} /> : <Icon n="play" s={11} fill />}</i>{r.name}</b><em>{r.engine}</em></div>
                <div className="bar"><i style={{ width: `${(p * 100).toFixed(1)}%` }} /></div>
                <div className="tsub"><span>{fin ? 'Finishing' : `${Math.round(p * 100)}%`} · {dur(now - r.since)}</span>
                  <span>{left > 0 ? `ETA ~${dur(left)}` : 'any moment'}</span></div>
              </div>
            );
          })}</section>}
        {d && (d.done.length > 0 || d.tests.length > 0) && <section className="tg"><div className="tgh">Done · 24 h</div>
          {d.done.map((x, i) => (
            <div key={i} className="titem"><div className="trowh"><b><i className="sym ok"><Icon n="check" s={12} /></i>{x.name}</b><em>{ago(x.at)} ago · {dur(x.seconds)}</em></div>
              {x.result && <div className="tres">{x.result}</div>}</div>
          ))}
          {d.tests.length > 0 && <>
            <div className="tsubh">To test</div>
            <div className="titem">{d.tests.map((t, i) => <div key={i} className="tline">{t.text}</div>)}</div>
          </>}</section>}
        {empty && <div className="xnote">Nothing in the background for {label(S.mode)}</div>}
        {d && T.error && <div className="xnote">{T.error}</div>}
      </div>
    </section>
  );
}
