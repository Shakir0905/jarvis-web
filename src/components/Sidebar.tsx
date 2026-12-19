import { S, T, emit, jumpGroup, label, tabGroups, unpair, cap } from '../store';
import { GROUP_ICONS, GROUP_NAMES, TAB_GROUPS, tabDef } from '../tabs';

// Each tab carries its own accent (registry); project tabs show ▷ while their jobs run and a dot when something needs the owner
export function Sidebar() {
  return (
    <aside id="side">
      <nav id="tabs">
        <svg width="0" height="0" style={{ position: 'absolute' }}><defs><linearGradient id="ig" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e6f8ff" /><stop offset="1" stopColor="#5ec4ff" /></linearGradient></defs></svg>
        {tabGroups().map((g, gi) => {
          const n = TAB_GROUPS.findIndex(t => t.includes(g[0])), on = g.includes(S.mode);
          const need = g.some(m => T.counts[m]?.attention), run = g.some(m => T.counts[m]?.running || Object.values(S.waiting).some(w => w.mode === m)), unread = g.some(m => S.unread[m]);
          return (
            <button key={gi} className={'tab' + (on ? ' on' : '') + (unread ? ' unread' : '')}
              style={{ '--acc': tabDef(on ? S.mode : g[0]).accent } as React.CSSProperties}
              title={`${GROUP_NAMES[n] ?? label(g[0])}  Ctrl+${gi + 1}`} onClick={() => jumpGroup(gi)}>
              {n >= 0 ? <svg viewBox="0 0 24 24"><path d={GROUP_ICONS[n]} /></svg> : <b className="tl">{label(g[0]).slice(0, 2)}</b>}
              {need ? <i className="tneed" title="Needs you" /> : run ? <i className="trun" title="Working" /> : null}
            </button>
          );
        })}
      </nav>
      <Limits />
    </aside>
  );
}

function Limits() {
  const l = S.limits, g = S.gptLimits;
  const alarm = !!(l.weeklyRisk || (l.lvl ?? 0) >= 2 || (l.w ?? 0) > 80 || (l.s ?? 0) > 80);
  const C = 2 * Math.PI * 15, c2 = 2 * Math.PI * 10;
  const row = (name: string, pct?: number, reset?: string) => (
    <div className="lrow"><span>{name}</span><div className="bar"><i style={{ width: `${Math.min(100, pct || 0)}%` }} /></div>
      <b>{pct ?? '–'}%</b><em>{reset || ''}</em></div>
  );
  return (
    <div className="pop">
      <div id="ring" className={alarm ? 'alarm' : ''} title="Limits" onClick={() => { S.pop = S.pop === 'limits' ? '' : 'limits'; emit(); }}>
        <svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" className="trk" /><circle cx="20" cy="20" r="15" className="arc w" strokeDasharray={`${C * (l.w || 0) / 100} ${C}`} />
          <circle cx="20" cy="20" r="10" className="trk" /><circle cx="20" cy="20" r="10" className="arc s" strokeDasharray={`${c2 * (l.s || 0) / 100} ${c2}`} /></svg>
        <div className="rtext"><b>{l.w ?? '–'}%</b><span>week</span></div>
      </div>
      {S.pop === 'limits' && (
        <div id="limitspop" className="popover">
          <div className={'lgroup' + (alarm ? ' alarm' : '')}><div className="lh">Claude</div>{row('Session', l.s, l.sr)}{row('Week', l.w, l.wr)}
            {l.msg && <div className="lmsg">{l.msg}</div>}</div>
          <div className="lgroup"><div className="lh">GPT</div>{row('Session', g.s, g.sr)}{row('Week', g.w, g.wr)}</div>
          <div className="lfoot"><span>{S.engine ? 'Engine · ' + cap(S.engine) : ''}</span><button className="mini" onClick={unpair}>Unpair</button></div>
        </div>
      )}
    </div>
  );
}
