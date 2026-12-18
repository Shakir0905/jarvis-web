'use strict';
// Files / Changes side panel and the Tasks view. Read-only; the bot serves wf_* requests (core/webfiles.py)
// over the same relay: small answers inline, big ones as an encrypted ntfy attachment (deflate-raw JSON).

// ---------- requests ----------
const wfPending = new Map();
function wfRequest(type, fields = {}, timeout = 45e3) {
  if (!relay) return Promise.reject(new Error('Offline'));
  const id = crypto.randomUUID().toUpperCase();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { wfPending.delete(id); reject(new Error('No answer, try again')); }, timeout);
    wfPending.set(id, { resolve, reject, t });
    relay.send(type, fields, { id }).then(ok => {
      if (!ok && wfPending.has(id)) { clearTimeout(t); wfPending.delete(id); reject(new Error('Relay unavailable')); }
    });
  });
}
async function wfData(e) {
  const p = wfPending.get(e.re);
  if (!p) return;
  wfPending.delete(e.re); clearTimeout(p.t);
  try {
    if (e.error) throw new Error(e.error);
    if (e.url) {
      if (!/^https:\/\//.test(e.url)) throw new Error('Bad attachment');
      const r = await fetch(e.url, { cache: 'no-store' });
      if (!r.ok) throw new Error('Download failed');
      const box = await Box.make(S.pairing.key);
      const raw = await box.decrypt(new Uint8Array(await r.arrayBuffer()));
      p.resolve(JSON.parse(dec.decode(await through(raw, new DecompressionStream('deflate-raw')))).data);
    } else p.resolve(e.data);
  } catch (x) { p.reject(x); }
}

// ---------- syntax highlighting (small, per language family) ----------
const KW = {
  py: 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self',
  js: 'async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield interface type enum implements private public readonly',
  swift: 'actor as async await break case catch class continue default defer do else enum extension false fileprivate final for func guard if import in init inout internal let mutating nil open override private protocol public repeat return self Self some static struct subscript super switch throw throws true try typealias var weak where while @MainActor @Published @State @Binding @Observable',
  sh: 'if then else elif fi for while until do done case esac function in return local export readonly set unset exit echo cd source',
  go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false',
  c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false nullptr class public private protected virtual override template typename namespace using new delete this std',
  rs: 'as async await break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  sql: 'select from where and or not insert into values update set delete create table index primary key on join left right inner outer group by order limit as null is in exists distinct',
};
const LANG = {
  py: 'py', pyi: 'py', js: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', jsx: 'js', swift: 'swift', sh: 'sh', bash: 'sh', zsh: 'sh',
  go: 'go', c: 'c', h: 'c', cc: 'c', cpp: 'c', hpp: 'c', m: 'c', mm: 'c', java: 'c', kt: 'c', cs: 'c', rs: 'rs', sql: 'sql',
  json: 'json', webmanifest: 'json', css: 'css', scss: 'css', html: 'html', xml: 'html', plist: 'html', svg: 'html',
  md: 'md', yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', conf: 'yaml', service: 'yaml', timer: 'yaml', env: 'yaml',
};
const langOf = path => {
  const name = path.split('/').pop();
  if (/^(Dockerfile|Makefile)$/.test(name)) return 'sh';
  return LANG[name.includes('.') ? name.split('.').pop().toLowerCase() : ''] || '';
};
const kwSets = {};
function tokenRe(lang) {
  const str = `"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'`;
  const parts = {
    py: [`#.*`, `"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|[rbfu]{0,2}(?:${str})`],
    sh: [`#.*`, str], yaml: [`#.*|;.*`, str],
    js: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, `${str}|\`(?:[^\`\\\\]|\\\\.)*\``],
    swift: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, `"""[\\s\\S]*?"""|${str}`],
    go: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, `${str}|\`[^\`]*\``], c: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, str],
    rs: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, str], sql: [`--.*`, str], css: [`\\/\\*[\\s\\S]*?\\*\\/`, str],
    json: [`(?!)`, str], html: [`<!--[\\s\\S]*?-->`, str], md: [`(?!)`, '`[^`\\n]+`'],
  }[lang];
  if (!parts) return null;
  const tag = lang === 'html' ? '<\\/?[A-Za-z][\\w:-]*' : lang === 'md' ? '^#{1,6} .*' : '(?!)';
  return new RegExp(`(${parts[0]})|(${parts[1]})|(\\b\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b|\\b0x[\\da-f]+\\b)|([@A-Za-z_$][\\w$]*)|(${tag})`, 'gmi');
}
// returns HTML lines
function highlight(text, lang) {
  const re = text.length < 400e3 && tokenRe(lang);
  const out = [];
  let line = '';
  const push = (s, cls) => {
    const bits = s.split('\n');
    bits.forEach((b, i) => {
      if (i) { out.push(line); line = ''; }
      if (b) line += cls ? `<span class="${cls}">${esc(b)}</span>` : esc(b);
    });
  };
  if (!re) { push(text); out.push(line); return out; }
  const kw = kwSets[lang] ??= new Set((KW[lang] || '').split(' '));
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m[0] === '') { re.lastIndex++; continue; }
    push(text.slice(last, m.index));
    if (m[1]) push(m[0], 'tc');
    else if (m[2]) push(m[0], lang === 'json' && /^\s*:/.test(text.slice(re.lastIndex, re.lastIndex + 3)) ? 'tk' : 'ts');
    else if (m[3]) push(m[0], 'tn');
    else if (m[4]) push(m[0], kw.has(lang === 'sql' ? m[0].toLowerCase() : m[0]) ? 'tw'
      : /^[A-Z][a-z]/.test(m[0]) && lang !== 'md' ? 'tt' : text[re.lastIndex] === '(' ? 'tf' : '');
    else push(m[0], lang === 'md' ? 'tw' : 'tg');
    last = re.lastIndex;
  }
  push(text.slice(last));
  out.push(line);
  return out;
}

// ---------- diff ----------
function parseDiff(text) {
  const files = [];
  let f = null, oldN = 0, newN = 0;
  for (const l of text.split('\n')) {
    if (l.startsWith('diff --git ')) {
      const m = l.match(/^diff --git a\/(.+?) b\/(.+)$/);
      f = { path: m ? m[2] : l.slice(11), meta: [], lines: [], add: 0, del: 0 };
      files.push(f);
      continue;
    }
    if (!f) continue;
    const h = l.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (h) { oldN = +h[1]; newN = +h[2]; f.lines.push({ t: 'h', s: l }); continue; }
    if (!f.lines.length) {
      if (/^(new file|deleted file|rename|similarity|Binary files|# )/.test(l)) f.meta.push(l);
      continue;
    }
    if (l.startsWith('+')) { f.lines.push({ t: '+', s: l.slice(1), n: newN++ }); f.add++; }
    else if (l.startsWith('-')) { f.lines.push({ t: '-', s: l.slice(1), o: oldN++ }); f.del++; }
    else if (l.startsWith(' ')) f.lines.push({ t: ' ', s: l.slice(1), o: oldN++, n: newN++ });
    else if (l.startsWith('\\')) continue;
    else if (l.startsWith('# ')) f.meta.push(l);
  }
  return files;
}
const hl1 = (s, lang) => highlight(s, lang)[0] ?? '';
function diffHTML(text, split) {
  const files = parseDiff(text);
  if (!files.length) return '<div class="xempty">No changes</div>';
  return files.map((f, i) => {
    const lang = langOf(f.path);
    let body = '';
    if (!split) {
      body = f.lines.map(l => l.t === 'h' ? `<tr class="dh"><td colspan="3">${esc(l.s)}</td></tr>`
        : `<tr class="d${l.t === '+' ? 'a' : l.t === '-' ? 'd' : 'c'}"><td class="ln">${l.o ?? ''}</td><td class="ln">${l.n ?? ''}</td><td class="cx"><i>${l.t === ' ' ? '' : l.t}</i>${hl1(l.s, lang)}</td></tr>`).join('');
    } else {
      const rows = [];
      let dels = [], adds = [];
      const flush = () => {
        for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push([dels[k], adds[k]]);
        dels = []; adds = [];
      };
      for (const l of f.lines) {
        if (l.t === '-') dels.push(l);
        else if (l.t === '+') adds.push(l);
        else { flush(); rows.push(l.t === 'h' ? l : [l, l]); }
      }
      flush();
      const cell = (l, side) => !l ? '<td class="ln"></td><td class="cx de"></td>'
        : `<td class="ln">${side ? l.n : l.o}</td><td class="cx ${l.t === '+' ? 'da' : l.t === '-' ? 'dd' : ''}">${hl1(l.s, lang)}</td>`;
      body = rows.map(r => r.t === 'h' ? `<tr class="dh"><td colspan="4">${esc(r.s)}</td></tr>` : `<tr>${cell(r[0], 0)}${cell(r[1], 1)}</tr>`).join('');
    }
    return `<div class="dfile" id="df${i}"><div class="dfh"><span class="dpath">${esc(f.path)}</span><span class="dstat"><b class="a">+${f.add}</b> <b class="d">−${f.del}</b></span></div>
      ${f.meta.length ? `<div class="dmeta">${f.meta.map(esc).join('<br>')}</div>` : ''}
      <table class="dt${split ? ' split' : ''}">${body}</table></div>`;
  }).join('');
}

// ---------- explorer state ----------
const X = {
  open: LS.get('xp.open', innerWidth > 900),
  tab: LS.get('xp.tab', 'files'),
  split: LS.get('xp.split', false),
  rootIdx: {},          // mode -> root index
  roots: {},            // mode -> [paths]
  trees: {},            // mode|root -> {files, truncated, root}
  expanded: {},         // mode|root -> Set(dirs)
  git: {},              // mode|root -> info | {error}
  view: null,           // {kind:'file'|'diff', title, ...}
  loading: '',
  error: '',
};
const xKey = () => `${S.mode}|${X.rootIdx[S.mode] ?? 0}`;
const sessionMode = () => S.mode !== 'today' && S.mode !== 'tasks';

async function xLoad(what, force = false) {
  if (!sessionMode()) return;
  const mode = S.mode, key = xKey(), root = X.rootIdx[mode] ?? 0;
  try {
    if (!X.roots[mode] || force) {
      X.loading = 'Loading'; renderXP();
      X.roots[mode] = (await wfRequest('wf_roots', { mode })).roots;
    }
    if (what === 'files' && (!X.trees[key] || force)) {
      X.loading = 'Loading files'; renderXP();
      X.trees[key] = await wfRequest('wf_tree', { mode, root });
    }
    if (what === 'changes' && (!X.git[key] || force)) {
      X.loading = 'Loading changes'; renderXP();
      try { X.git[key] = await wfRequest('wf_git', { mode, root }); }
      catch (e) { X.git[key] = { error: e.message }; }
    }
    X.error = '';
  } catch (e) { X.error = e.message; }
  X.loading = '';
  if (S.mode === mode) renderXP();
}

async function xOpen(kind, args) {
  const mode = S.mode, root = X.rootIdx[mode] ?? 0;
  X.view = { kind, title: args.title, loading: true, anchor: args.anchor };
  renderXP();
  try {
    let d;
    if (kind === 'file') d = await wfRequest('wf_file', { mode, root, path: args.path });
    else if (kind === 'turn') d = await wfRequest('wf_turn', { mode }, 60e3);
    else d = await wfRequest('wf_diff', { mode, root, commit: args.commit || '' }, 60e3);
    if (X.view?.title !== args.title) return;
    X.view = { kind, title: args.title, data: d, path: args.path, anchor: args.anchor };
  } catch (e) {
    if (X.view?.title === args.title) X.view = { kind, title: args.title, error: e.message };
  }
  renderXP();
}

// ---------- explorer render ----------
function treeHTML() {
  const t = X.trees[xKey()];
  if (!t) return '';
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
      ? `<div class="trow dir${exp.has(clean) ? ' open' : ''}" data-dir="${esc(clean)}" style="padding-left:${pad}px"><i class="car"></i>${esc(parts.at(-1))}</div>`
      : `<div class="trow file${X.view?.path === p ? ' on' : ''}" data-file="${esc(p)}" style="padding-left:${pad + 12}px" title="${esc(p)} · ${fmtSize(size)}">${esc(parts.at(-1))}</div>`);
  }
  return rows.join('') + (t.truncated ? '<div class="xnote">List truncated</div>' : '');
}
const fmtSize = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const ago = t => { const s = Date.now() / 1000 - t; return s < 90 ? 'now' : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`; };

function changesHTML() {
  const g = X.git[xKey()];
  let h = `<div class="xsec">Last reply</div><div class="trow file" data-turn="1">What Claude changed in the last reply</div>`;
  if (!g) return h;
  if (g.error) return h + `<div class="xnote">${esc(g.error)}</div>`;
  h += `<div class="xsec">Uncommitted${g.branch ? ` · ${esc(g.branch)}` : ''}<span>${g.status.length}</span></div>`;
  h += g.status.length ? `<div class="trow file" data-unc="">All changes</div>` + g.status.map(([c, p]) =>
    `<div class="trow file" data-unc="${esc(p)}" title="${esc(p)}"><b class="gs g${c.trim()[0] || 'M'}">${esc(c.trim() || 'M')}</b>${esc(p)}</div>`).join('')
    : '<div class="xnote">Clean</div>';
  h += `<div class="xsec">Commits</div>` + g.commits.map(c =>
    `<div class="trow file commit" data-commit="${c.sha}" title="${esc(c.subject)}"><code>${c.short}</code><span>${esc(c.subject)}</span><em>${ago(c.at)}</em></div>`).join('');
  return h;
}

function viewHTML() {
  const v = X.view;
  if (!v) return '';
  const isDiff = v.kind !== 'file';
  const head = `<div class="vh"><button class="mini" data-x="back" title="Back (Esc)">←</button><span class="vt" title="${esc(v.title)}">${esc(v.title)}</span>
    ${isDiff ? `<button class="mini${X.split ? ' on' : ''}" data-x="split">${X.split ? 'Split' : 'Unified'}</button>` : ''}</div>`;
  if (v.loading) return head + '<div class="xempty">Loading</div>';
  if (v.error) return head + `<div class="xempty">${esc(v.error)}</div>`;
  const d = v.data;
  if (v.kind === 'file') {
    if (d.note) return head + `<div class="xempty">${esc(d.note)}</div>`;
    const lines = highlight(d.text, langOf(d.path));
    if (lines.length > 1 && lines.at(-1) === '') lines.pop();
    return head + `<div class="vbody"><table class="src">${lines.map((l, i) => `<tr><td class="ln">${i + 1}</td><td class="cx">${l}</td></tr>`).join('')}</table></div>`;
  }
  let sub = '';
  if (d.message) sub = `<div class="cmsg"><b>${esc(d.message.split('\n')[0])}</b>${d.message.includes('\n') ? `<pre>${esc(d.message.split('\n').slice(1).join('\n').trim())}</pre>` : ''}<em>${esc(d.author || '')} · ${ago(d.at)} ago · ${esc((d.commit || '').slice(0, 10))}</em></div>`;
  if (v.kind === 'turn') sub = `<div class="cmsg"><em>${d.edits} edit${d.edits === 1 ? '' : 's'} in the last reply${d.hidden ? ` · ${d.hidden} outside the project or hidden` : ''}</em></div>`;
  if (d.untracked > 40) sub += `<div class="xnote">${d.untracked} untracked files, first 40 shown</div>`;
  return head + `<div class="vbody">${sub}${diffHTML(d.diff || '', X.split)}</div>`;
}

function renderXP() {
  const xp = $('#xp'), btn = $('#filesbtn');
  if (!xp) return;
  const show = sessionMode() && X.open;
  btn.hidden = !sessionMode();
  btn.classList.toggle('on', show);
  xp.hidden = !show;
  document.body.classList.toggle('xpopen', show);
  if (!show) return;
  const rs = X.roots[S.mode] || [];
  const ri = X.rootIdx[S.mode] ?? 0;
  xp.classList.toggle('wide', !!X.view);
  const keepScroll = $('#xplist')?.scrollTop || 0;
  xp.innerHTML = `<div class="xh">
      <div class="seg"><button data-x="files" class="${X.tab === 'files' ? 'on' : ''}">Files</button><button data-x="changes" class="${X.tab === 'changes' ? 'on' : ''}">Changes</button></div>
      <span class="grow"></span><button class="mini" data-x="reload" title="Reload">↻</button><button class="mini" data-x="close" title="Hide panel">×</button></div>
    ${rs.length > 1 ? `<select id="xproot">${rs.map((r, i) => `<option value="${i}"${i === ri ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select>`
      : rs.length ? `<div class="xroot">${esc(rs[0])}</div>` : ''}
    <div class="xbody">
      <div id="xplist" class="xlist">${X.error ? `<div class="xnote">${esc(X.error)}</div>` : ''}${X.loading ? `<div class="xnote">${esc(X.loading)}</div>` : ''}${X.tab === 'files' ? treeHTML() : changesHTML()}</div>
      ${X.view ? `<div class="xview">${viewHTML()}</div>` : ''}
    </div>`;
  $('#xplist').scrollTop = keepScroll;
  if (X.view?.anchor != null && X.view.data) {
    const files = [...xp.querySelectorAll('.dfile .dpath')];
    const el = files.find(e => e.textContent === X.view.anchor);
    if (el) el.closest('.dfile').scrollIntoView({ block: 'start' });
    X.view.anchor = null;
  }
}

function xpShow() {
  renderXP();
  if (sessionMode() && X.open) xLoad(X.tab);
}

function bindXP() {
  $('#filesbtn').onclick = () => { X.open = !X.open; LS.set('xp.open', X.open); xpShow(); };
  const xp = $('#xp');
  xp.addEventListener('change', e => {
    if (e.target.id === 'xproot') { X.rootIdx[S.mode] = +e.target.value; X.view = null; xLoad(X.tab); renderXP(); }
  });
  xp.addEventListener('click', e => {
    const b = e.target.closest('[data-x]');
    if (b) {
      const a = b.dataset.x;
      if (a === 'files' || a === 'changes') { X.tab = a; LS.set('xp.tab', a); renderXP(); xLoad(a); }
      else if (a === 'reload') xLoad(X.tab, true);
      else if (a === 'close') { X.open = false; LS.set('xp.open', false); renderXP(); }
      else if (a === 'back') { X.view = null; renderXP(); }
      else if (a === 'split') { X.split = !X.split; LS.set('xp.split', X.split); renderXP(); }
      return;
    }
    const r = e.target.closest('.trow');
    if (!r) return;
    if (r.dataset.dir != null) {
      const exp = X.expanded[xKey()] ??= new Set();
      exp.has(r.dataset.dir) ? exp.delete(r.dataset.dir) : exp.add(r.dataset.dir);
      renderXP();
    } else if (r.dataset.file != null) xOpen('file', { path: r.dataset.file, title: r.dataset.file });
    else if (r.dataset.turn) xOpen('turn', { title: 'Last reply' });
    else if (r.dataset.unc != null) xOpen('diff', { title: 'Uncommitted', anchor: r.dataset.unc || null });
    else if (r.dataset.commit) xOpen('diff', { commit: r.dataset.commit, title: r.querySelector('span')?.textContent || r.dataset.commit });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && X.view && !e.target.closest?.('textarea')) { X.view = null; renderXP(); }
  });
}

// ---------- tasks ----------
const T = { data: LS.get('tasks', null), version: '', timer: 0, error: '', busy: false, at: 0 };
async function tasksPoll() {
  if (T.busy || !relay) return;
  T.busy = true; T.at = Date.now();
  try {
    const d = await wfRequest('wf_tasks', { version: T.version }, 40e3);
    if (!d.unchanged) { T.data = d; T.version = d.version; LS.set('tasks', d); }
    T.error = '';
  } catch (e) { T.error = e.message; }
  T.busy = false;
  renderTabs();
  if (S.mode === 'tasks') renderTasks();
}
function tasksTick() {
  clearTimeout(T.timer);
  const visible = S.mode === 'tasks' && !document.hidden;
  if (visible || Date.now() - T.at > 290e3) tasksPoll();
  T.timer = setTimeout(tasksTick, visible ? 30e3 : 300e3);  // ntfy quota is shared with the bot
}
const dur = s => s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
function renderTasks() {
  const box = $('#tasksview');
  if (!box) return;
  box.hidden = S.mode !== 'tasks';
  if (box.hidden) return;
  const d = T.data;
  if (!d) { box.innerHTML = `<div class="empty">${T.error ? esc(T.error) : 'Loading tasks'}</div>`; return; }
  const now = Date.now() / 1000;
  const group = (title, n, body) => n ? `<section class="tg"><div class="tgh">${title}<span>${n}</span></div>${body}</section>` : '';
  const needs = [...d.needs.map(x => ({ t: x.text, s: x.session })), ...d.failed.map(x => ({ t: `Failed · ${x.name}`, s: x.result || `${ago(x.at)} ago` }))];
  const running = d.running.map(r => {
    const span = Math.max(1, r.eta - r.since), p = Math.min(0.99, Math.max(0, (now - r.since) / span));
    const left = r.eta - now;
    return `<div class="titem run${p >= 0.85 ? ' fin' : ''}"><div class="trowh"><b>${esc(r.name)}</b><em>${esc(r.engine)}</em></div>
      <div class="bar"><i style="width:${(p * 100).toFixed(1)}%"></i></div>
      <div class="tsub"><span>${p >= 0.85 ? 'Finishing' : `${Math.round(p * 100)}%`} · ${dur(now - r.since)}</span><span>${left > 0 ? `ETA ~${dur(left)}` : 'any moment'}</span></div></div>`;
  }).join('');
  const done = d.done.map(x => `<div class="titem"><div class="trowh"><b>${esc(x.name)}</b><em>${ago(x.at)} ago · ${dur(x.seconds)}</em></div>${x.result ? `<div class="tres">${esc(x.result)}</div>` : ''}</div>`).join('');
  const bySession = {};
  for (const t of d.tests) (bySession[t.session] ??= []).push(t.text);
  const tests = Object.entries(bySession).map(([s, ls]) => `<div class="titem"><div class="trowh"><b>${esc(s)}</b><em>${ls.length}</em></div>${ls.map(l => `<div class="tline">${esc(l)}</div>`).join('')}</div>`).join('');
  box.innerHTML = group('Needs you', needs.length, needs.map(x => `<div class="titem need"><div class="trowh"><b>${esc(x.t)}</b><em>${esc(x.s)}</em></div></div>`).join(''))
    + group('Running', d.running.length, running)
    + group('Done · 24 h', d.done.length + d.tests.length, done + (tests ? `<div class="tsubh">To test<span>${d.tests.length}</span></div>${tests}` : ''))
    + (needs.length || d.running.length || d.done.length || d.tests.length ? '' : '<div class="empty">Nothing in the background</div>')
    + (T.error ? `<div class="xnote">${esc(T.error)}</div>` : '');
}
setInterval(() => { if (S.mode === 'tasks' && T.data?.running?.length) renderTasks(); }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.mode === 'tasks') tasksTick(); });
