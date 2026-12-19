import { S, T, cap, emit, label, refresh, setEffort, setView, switchTo, tabGroups, viewOf, workOf } from '../store';
import { tabDef } from '../tabs';
import { Icon } from './Icon';
import { useLayoutEffect } from 'react';

// Title (+ a spinning ring while the tab's session answers or its jobs run), the tab's own compact switch (only views the registry gives it), refresh and effort (chat tabs only).
export function Header() {
  const def = tabDef(S.mode);
  const lvl = S.claudeEfforts[S.mode] || S.efforts.claude || 'auto';
  const work = workOf();
  // chat text fades out only right behind the names and Effort: hand their widths to the mask in style.css
  useLayoutEffect(() => {
    const r = document.documentElement.style, t = document.getElementById('title'), h = document.querySelector('.hright');
    r.setProperty('--tw', (t ? t.offsetWidth / 2 + 14 : 120) + 'px');
    // the names can slide off center when the header is tight: the mask follows their real middle
    const c = document.getElementById('chat');
    if (t && c) { const a = t.getBoundingClientRect(), b = c.getBoundingClientRect(); r.setProperty('--tc', (a.left + a.width / 2 - b.left) + 'px'); }
    r.setProperty('--hw', (h ? (h as HTMLElement).offsetWidth + 14 : 120) + 'px');
  });
  return (
    <header>
      <div id="title">{(tabGroups().find(g => g.includes(S.mode)) || [S.mode]).map(m => m === S.mode
        ? <span key={m} className="sub on">{label(m)}</span>
        : <button key={m} className={'sub' + (S.unread[m] ? ' unread' : '')} style={{ '--acc': tabDef(m).accent } as React.CSSProperties} title="Ctrl+Tab" onClick={() => switchTo(m)}>{label(m)}
            {T.counts[m]?.attention ? <i className="tneed" title="Needs you" /> : T.counts[m]?.running || Object.values(S.waiting).some(w => w.mode === m) ? <i className="trun" title="Working" /> : null}</button>)}</div>
      {def.views.length > 1 && <ViewSwitch views={def.views} />}
      <div className="hright">
        <button className="icon" title="Refresh" onClick={refresh}><Icon n="reload" s={14} /></button>
        {def.chat && <div className="pop">
          <button id="bolt" className={'icon' + (S.effortPending ? ' pending' : '')} title={`Effort · ${label(S.mode)}`}
            onClick={() => { S.pop = S.pop === 'effort' ? '' : 'effort'; emit(); }}>
            <Icon n="bolt" s={14} fill /><span>{cap(lvl)}</span></button>
          {S.pop === 'effort' && <Effort />}
        </div>}
      </div>
    </header>
  );
}

// Alt+C / Alt+F / Alt+T (or Alt+[ / Alt+]) switch views; Tasks shows ▷ n while jobs run and the count of things needing the owner
function ViewSwitch({ views }: { views: string[] }) {
  const cur = viewOf();
  const c = T.counts[S.mode];
  return (
    <div className="seg vseg" role="tablist">
      {views.map(v => (
        <button key={v} role="tab" className={v === cur ? 'on' : ''} title={`${v} (Alt+${v[0]})`} onClick={() => setView(v)}>
          {v}
          {v === 'Tasks' && c?.running ? <i className="vrun"><Icon n="play" s={10} fill /> {c.running}</i> : null}
          {v === 'Tasks' && c?.attention ? <i className="vneed">{c.attention}</i> : null}
        </button>
      ))}
    </div>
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
