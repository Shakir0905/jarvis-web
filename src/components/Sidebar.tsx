import { S, emit, switchTo, unpair, cap } from '../store';

export function Sidebar() {
  return (
    <aside id="side">
      <nav id="tabs">
        {S.sessions.map((s, i) => (
          <button key={s.mode} className={'tab' + (s.mode === S.mode ? ' on' : '') + (S.unread[s.mode] ? ' unread' : '')}
            title={i < 9 ? `Alt+${i + 1}` : ''} onClick={() => switchTo(s.mode)}>{s.label}</button>
        ))}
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
