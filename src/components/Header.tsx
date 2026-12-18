import { S, cap, emit, label, refresh, setEffort, tasksNeeds, togglePanel } from '../store';
import { Icon } from './Icon';

export function Header() {
  const lvl = S.claudeEfforts[S.mode] || S.efforts.claude || 'auto';
  const needs = tasksNeeds();
  return (
    <header>
      <div id="title">{label(S.mode)}</div>
      <div className="hright">
        <button className={'icon' + (S.panel === 'tasks' ? ' on' : '')} title="Tasks (Alt+T)" onClick={() => togglePanel('tasks')}>
          <Icon n="tasks" s={15} />{needs > 0 && <span className="need">{needs}</span>}</button>
        <button className={'icon' + (S.panel === 'files' ? ' on' : '')} title="Files and changes (Alt+F)" onClick={() => togglePanel('files')}>
          <Icon n="folder" s={15} /></button>
        <button className="icon" title="Refresh" onClick={refresh}><Icon n="reload" s={14} /></button>
        <div className="pop">
          <button id="bolt" className={'icon' + (S.effortPending ? ' pending' : '')} title={`Effort · ${label(S.mode)}`}
            onClick={() => { S.pop = S.pop === 'effort' ? '' : 'effort'; emit(); }}>
            <Icon n="bolt" s={14} fill /><span>{cap(lvl)}</span></button>
          {S.pop === 'effort' && <Effort />}
        </div>
      </div>
    </header>
  );
}

function Effort() {
  const row = (engine: string, levels: string[], cur: string) => (
    <div className="erow"><span className="elabel">{engine === 'claude' ? 'Claude' : 'GPT'}</span>
      {['auto', ...levels].map(l => (
        <button key={l} className={'chip' + (l === cur ? ' on' : '')} onClick={() => setEffort(engine, l)}>{l === 'xhigh' ? 'XHigh' : cap(l)}</button>
      ))}</div>
  );
  return (
    <div id="effortpop" className="popover">
      {row('claude', ['low', 'medium', 'high', 'max'], S.claudeEfforts[S.mode] || 'auto')}
      {row('gpt', ['low', 'medium', 'high', 'xhigh', 'max'], S.efforts.gpt || 'auto')}
    </div>
  );
}
