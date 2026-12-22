import { useEffect, useRef } from 'react';
import { S, X, emit, xClose, xKey, xLoad, xOpen, xRestore } from '../store';
import { LS } from '../ls';
import { md } from '../md';
import { ago, diffHTML, fmtSize, highlight, langOf } from '../code';
import { Icon } from './Icon';

// Files view of a project tab: read-only tree rooted at the project, git changes and file/diff viewer (bot: core/webfiles.py)
export function ProjectFiles() {
  const rs = X.roots[S.mode] || [];
  const ri = X.rootIdx[S.mode] ?? 0;
  useEffect(() => { xRestore(); }, [S.mode]);
  const setTab = (t: 'files' | 'changes') => { X.tab = t; LS.set('xp.tab', t); emit(); xLoad(t); };
  return (
    <section id="xp" className={'pview' + (X.view ? ' wide' : '')}>
      <div className="xh">
        <div className="seg">
          <button className={X.tab === 'files' ? 'on' : ''} onClick={() => setTab('files')}>Files</button>
          <button className={X.tab === 'changes' ? 'on' : ''} onClick={() => setTab('changes')}>Changes</button>
        </div>
        <span className="grow" />
        {rs.length > 1
          ? <select id="xproot" value={ri} onChange={e => { X.rootIdx[S.mode] = +e.target.value; xClose(); emit(); xLoad(X.tab); }}>
              {rs.map((r, i) => <option key={r} value={i}>{r}</option>)}</select>
          : rs.length ? <div className="xroot" title={rs[0]}>{rs[0]}</div> : null}
        <button className="mini" title="Reload" onClick={() => xLoad(X.tab, true)}><Icon n="reload" s={14} /></button>
      </div>
      <div className="xbody">
        <div className="xlist">
          {X.error && <div className="xnote">{X.error}</div>}
          {X.loading && <div className="xnote">{X.loading}</div>}
          {X.tab === 'files' ? <Tree /> : <Changes />}
        </div>
        {X.view && <View />}
      </div>
    </section>
  );
}

function Tree() {
  const t = X.trees[xKey()];
  if (!t) return null;
  const exp = X.expanded[xKey()] ??= new Set();
  const rows = [];
  for (const [p, size] of t.files) {
    const dir = p.endsWith('/');
    const clean = dir ? p.slice(0, -1) : p;
    const parts = clean.split('/');
    let hidden = false;
    for (let k = 1; k < parts.length; k++) if (!exp.has(parts.slice(0, k).join('/'))) { hidden = true; break; }
    if (hidden) continue;
    const pad = 8 + (parts.length - 1) * 12;
    rows.push(dir
      ? <div key={p} className={'trow dir' + (exp.has(clean) ? ' open' : '')} style={{ paddingLeft: pad }}
          onClick={() => { exp.has(clean) ? exp.delete(clean) : exp.add(clean); emit(); }}><i className="car" />{parts.at(-1)}</div>
      : <div key={p} className={'trow file' + (X.view?.path === p ? ' on' : '')} style={{ paddingLeft: pad + 12 }} title={`${p} · ${fmtSize(size)}`}
          onClick={() => xOpen('file', { path: p, title: p })}>{parts.at(-1)}</div>);
  }
  return <>{rows}{t.truncated && <div className="xnote">List truncated</div>}</>;
}

function Changes() {
  const g = X.git[xKey()];
  return (
    <>
      <div className="xsec">Last reply</div>
      <div className="trow file" onClick={() => xOpen('turn', { title: 'Last reply' })}>What Claude changed in the last reply</div>
      {g?.error && <div className="xnote">{g.error}</div>}
      {g && !g.error && <>
        <div className="xsec">Uncommitted{g.branch ? ` · ${g.branch}` : ''}</div>
        {g.status.length ? <>
          <div className="trow file" onClick={() => xOpen('diff', { title: 'Uncommitted', anchor: null })}>All changes</div>
          {g.status.map(([c, p]: [string, string]) => (
            <div key={p} className="trow file" title={p} onClick={() => xOpen('diff', { title: 'Uncommitted', anchor: p })}>
              <b className={'gs g' + (c.trim()[0] || 'M')}>{c.trim() || 'M'}</b>{p}</div>
          ))}
        </> : <div className="xnote">Clean</div>}
        <div className="xsec">Commits</div>
        {g.commits.map((c: any) => (
          <div key={c.sha} className="trow file commit" title={c.subject} onClick={() => xOpen('diff', { commit: c.sha, title: c.subject || c.sha })}>
            <code>{c.short}</code><span>{c.subject}</span><em>{ago(c.at)}</em></div>
        ))}
      </>}
    </>
  );
}

function View() {
  const v = X.view!;
  const body = useRef<HTMLDivElement>(null);
  const isDiff = v.kind !== 'file';
  useEffect(() => {
    if (v.anchor == null || !v.data || !body.current) return;
    const el = [...body.current.querySelectorAll('.dfile .dpath')].find(e => e.textContent === v.anchor);
    el?.closest('.dfile')?.scrollIntoView({ block: 'start' });
    v.anchor = null;
  });
  const head = (
    <div className="vh">
      <button className="mini" title="Back (Esc)" onClick={() => { xClose(); emit(); }}><Icon n="left" s={12} /></button>
      <span className="vt" title={v.title}>{v.title}</span>
      {!isDiff && /\.(md|markdown)$/i.test(v.data?.path || '') && <button className={'mini' + (X.raw ? ' on' : '')}
        onClick={() => { X.raw = !X.raw; emit(); }}>Raw</button>}
      {isDiff && <button className={'mini' + (X.split ? ' on' : '')} onClick={() => { X.split = !X.split; LS.set('xp.split', X.split); emit(); }}>
        {X.split ? 'Split' : 'Unified'}</button>}
    </div>
  );
  let content;
  const d = v.data;
  if (v.loading) content = <div className="xempty">Loading</div>;
  else if (v.error) content = <div className="xempty">{v.error}</div>;
  else if (v.kind === 'file') {
    if (d.note) content = <div className="xempty">{d.note}</div>;
    else if (/\.(md|markdown)$/i.test(d.path) && !X.raw) {
      const html = md(d.text, true).map(b => 'html' in b ? b.html : `<pre>${b.reply.text.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))}</pre>`).join('');
      content = <div className="vbody"><div className="bubble mdview" dangerouslySetInnerHTML={{ __html: html }} /></div>;
    } else {
      const lines = highlight(d.text, langOf(d.path));
      if (lines.length > 1 && lines.at(-1) === '') lines.pop();
      content = <div className="vbody" dangerouslySetInnerHTML={{ __html: `<table class="src">${lines.map((l, i) => `<tr><td class="ln">${i + 1}</td><td class="cx">${l}</td></tr>`).join('')}</table>` }} />;
    }
  } else {
    content = (
      <div className="vbody" ref={body}>
        {d.message && <div className="cmsg"><b>{d.message.split('\n')[0]}</b>
          {d.message.includes('\n') && <pre>{d.message.split('\n').slice(1).join('\n').trim()}</pre>}
          <em>{d.author || ''} · {ago(d.at)} ago · {(d.commit || '').slice(0, 10)}</em></div>}
        {v.kind === 'turn' && <div className="cmsg"><em>{d.edits} edit{d.edits === 1 ? '' : 's'} in the last reply{d.hidden ? ` · ${d.hidden} outside the project or hidden` : ''}</em></div>}
        {d.untracked > 40 && <div className="xnote">{d.untracked} untracked files, first 40 shown</div>}
        <div dangerouslySetInnerHTML={{ __html: diffHTML(d.diff || '', X.split) }} />
      </div>
    );
  }
  return <div className="xview">{head}{content}</div>;
}
