import { Icon } from './Icon';
import { useState } from 'react';
import { J, S, setView } from '../store';
import type { Ev } from '../relay';
import { CardTiles, cardsOf } from './Cards';

// Job Hunt tab: the application pipeline from the Job Hunt catalogue (bot: jobs_list), stage by stage.
const STAGES: [string, (s: string) => boolean][] = [
  ['Shortlist', s => s === 'shortlist' || s === 'new'],
  ['Ready', s => s === 'ready'],
  ['Applying', s => s === 'applying'],
  ['Applied', s => s === 'applied'],
  ['Viewed', s => s === 'reply'],
  ['Interview', s => s === 'interview' || s === 'offer'],
  ['Rejected', s => s === 'rejected'],
];
const count = (list: Ev[], i: number) => list.filter(j => STAGES[i][1](j.status)).length;
let saved = -1;  // selected stage survives tab switches

export function JobsPipeline() {
  const list = J.list || [];
  const firstBusy = [5, 4, 3, 2, 1].find(i => count(list, i) > 0) ?? 1;
  const [sel, setSel] = useState(saved);
  const cur = sel < 0 ? firstBusy : sel;
  const pick = (i: number) => { saved = i; setSel(i); };
  const rows = list.filter(j => STAGES[cur][1](j.status));
  const funnel = cardsOf('jobs').filter(c => c.id === 'jobs-funnel');
  return (
    <div id="jobs" className="pscroll">
      <div className="funnel">
        {STAGES.map(([name], i) => (
          <button key={name} className={'fstage' + (i === cur ? ' on' : '') + (name === 'Rejected' ? ' rej' : '')} onClick={() => pick(i)}>
            <b>{count(list, i)}</b><span>{name}</span>
          </button>
        ))}
      </div>
      {!J.list && <div className="xnote">{J.error || (J.loading ? 'Loading the pipeline' : 'No data yet')}</div>}
      {J.list && J.error && <div className="xnote">{J.error} · showing last known</div>}
      <div className="jlist">
        {rows.map(j => (
          <div key={j.id} className={'jrow' + (j.archived ? ' arch' : '') + (j.unread ? ' unread' : '')}>
            <div className="jt">
              {j.sourceURL ? <a href={j.sourceURL} target="_blank" rel="noopener noreferrer">{j.title}</a> : <b>{j.title}</b>}
              <span>{[j.company, j.area].filter(Boolean).join(' · ')}</span>
            </div>
            <div className="jm">
              {j.interview ? <em className="acc">{j.interview}</em> : j.stage ? <em className="acc">{j.stage}</em> : null}
              {j.activity && <em className={j.activity === 'Failed' ? 'bad' : ''}>{j.activity === 'Failed' ? <><Icon n="x" s={12} /> Failed</> : j.activity}</em>}
              <em>{(j.applied || j.date || '').slice(0, 10)}</em>
            </div>
          </div>
        ))}
        {J.list && !rows.length && <div className="xnote">Nothing at this stage</div>}
      </div>
      {funnel.length > 0 && <><div className="psec"><span>Funnel</span></div><CardTiles cards={funnel} mode="jobs" /></>}
    </div>
  );
}

// Chat view: one line of where the search stands, tap opens the pipeline
export function JobsStatus() {
  const list = J.list;
  if (!list) return null;
  const parts = ([5, 4, 3, 1] as const).map(i => [STAGES[i][0], count(list, i)] as const).filter(([, n]) => n);
  return (
    <button className="cstrip jstatus" onClick={() => setView('Pipeline')} title="Open the pipeline">
      {parts.map(([n, c]) => <div key={n} className="csi"><span>{n}</span><b>{c}</b></div>)}
      {!S.online && <div className="csi"><span>offline</span></div>}
    </button>
  );
}
