import { S, T, cap, emit, label, refresh, setEffort, setView, switchTo, tabGroups, viewOf, working } from '../store';
import { tabDef } from '../tabs';
import { Icon } from './Icon';
import { useLayoutEffect } from 'react';

// short names in the tab strip (owner's request)
const SHORT: Record<string, string> = { yasner: 'YS', jobs: 'JS' };
const tabName = (m: string) => SHORT[m] || label(m);

// Title (+ a spinning ring while the tab's session answers or its jobs run), the tab's own compact switch (only views the registry gives it), refresh and effort (chat tabs only).
export function Header() {
  const def = tabDef(S.mode);
  const lvl = S.claudeEfforts[S.mode] || S.efforts.claude || 'auto';

  // chat text fades out only right behind the names and Effort: hand their widths to the mask in style.css
  useLayoutEffect(() => {
    const chat = document.getElementById('chat'), title = document.getElementById('title');
    const controls = document.querySelector<HTMLElement>('.hright');
    if (!chat || !title || !controls) return;
    const measure = () => {
      const a = title.getBoundingClientRect(), left = chat.getBoundingClientRect().left;
      const width = controls.offsetWidth;
      chat.style.setProperty('--tw', (a.width / 2 + 14) + 'px');
      chat.style.setProperty('--tc', (a.left + a.width / 2 - left) + 'px');
      chat.style.setProperty('--hw', (width + 14) + 'px');
    };
    const observer = new ResizeObserver(measure);
    for (const el of [chat, title, controls, document.querySelector('.vseg')]) if (el) observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [S.mode, viewOf()]);
  return (
    <header>
      <div id="title">{(tabGroups().find(g => g.includes(S.mode)) || [S.mode]).map((m, i) => m === S.mode
        ? <span key={m} className="sub on">{tabName(m)}</span>
        : <button key={m} className={'sub' + (S.unread[m] ? ' unread' : '')} style={{ '--acc': tabDef(m).accent } as React.CSSProperties} title={i < 9 ? `Ctrl+${i + 1}` : undefined} onClick={() => switchTo(m)}>{tabName(m)}
            {T.counts[m]?.attention ? <i className="tneed" title="Needs you" /> : working(m) ? <i className="trun" title="Working" /> : null}</button>)}</div>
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
        <button key={v} role="tab" className={v === cur ? 'on' : ''} aria-selected={v === cur} title={`${v} (Alt+${v === 'Team' ? 'E' : v[0]})`} onClick={() => setView(v)}>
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
