// Syntax highlighting (small, per language family) and git diff parsing for the Files panel.
import { esc } from './md';

const KW: Record<string, string> = {
  py: 'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self',
  js: 'async await break case catch class const continue debugger default delete do else export extends false finally for from function if import in instanceof let new null of return static super switch this throw true try typeof undefined var void while with yield interface type enum implements private public readonly',
  swift: 'actor as async await break case catch class continue default defer do else enum extension false fileprivate final for func guard if import in init inout internal let mutating nil open override private protocol public repeat return self Self some static struct subscript super switch throw throws true try typealias var weak where while @MainActor @Published @State @Binding @Observable',
  sh: 'if then else elif fi for while until do done case esac function in return local export readonly set unset exit echo cd source',
  go: 'break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var nil true false',
  c: 'auto break case char const continue default do double else enum extern float for goto if inline int long register return short signed sizeof static struct switch typedef union unsigned void volatile while bool true false nullptr class public private protected virtual override template typename namespace using new delete this std',
  rs: 'as async await break const continue crate else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while',
  sql: 'select from where and or not insert into values update set delete create table index primary key on join left right inner outer group by order limit as null is in exists distinct',
};
const LANG: Record<string, string> = {
  py: 'py', pyi: 'py', js: 'js', mjs: 'js', cjs: 'js', ts: 'js', tsx: 'js', jsx: 'js', swift: 'swift', sh: 'sh', bash: 'sh', zsh: 'sh',
  go: 'go', c: 'c', h: 'c', cc: 'c', cpp: 'c', hpp: 'c', m: 'c', mm: 'c', java: 'c', kt: 'c', cs: 'c', rs: 'rs', sql: 'sql',
  json: 'json', webmanifest: 'json', css: 'css', scss: 'css', html: 'html', xml: 'html', plist: 'html', svg: 'html',
  md: 'md', yml: 'yaml', yaml: 'yaml', toml: 'yaml', ini: 'yaml', conf: 'yaml', service: 'yaml', timer: 'yaml', env: 'yaml',
};
export const langOf = (path: string) => {
  const name = path.split('/').pop() || '';
  if (/^(Dockerfile|Makefile)$/.test(name)) return 'sh';
  return LANG[name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''] || '';
};
const kwSets: Record<string, Set<string>> = {};
function tokenRe(lang: string) {
  const str = `"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'`;
  const parts = ({
    py: [`#.*`, `"""[\\s\\S]*?"""|'''[\\s\\S]*?'''|[rbfu]{0,2}(?:${str})`],
    sh: [`#.*`, str], yaml: [`#.*|;.*`, str],
    js: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, `${str}|\`(?:[^\`\\\\]|\\\\.)*\``],
    swift: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, `"""[\\s\\S]*?"""|${str}`],
    go: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, `${str}|\`[^\`]*\``], c: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, str],
    rs: [`\\/\\/.*|\\/\\*[\\s\\S]*?\\*\\/`, str], sql: [`--.*`, str], css: [`\\/\\*[\\s\\S]*?\\*\\/`, str],
    json: [`(?!)`, str], html: [`<!--[\\s\\S]*?-->`, str], md: [`(?!)`, '`[^`\\n]+`'],
  } as Record<string, string[]>)[lang];
  if (!parts) return null;
  const tag = lang === 'html' ? '<\\/?[A-Za-z][\\w:-]*' : lang === 'md' ? '^#{1,6} .*' : '(?!)';
  return new RegExp(`(${parts[0]})|(${parts[1]})|(\\b\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b|\\b0x[\\da-f]+\\b)|([@A-Za-z_$][\\w$]*)|(${tag})`, 'gmi');
}
// returns HTML lines
export function highlight(text: string, lang: string) {
  const re = text.length < 400e3 && tokenRe(lang);
  const out: string[] = [];
  let line = '';
  const push = (s: string, cls = '') => {
    s.split('\n').forEach((b, i) => {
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

type DLine = { t: 'h' | '+' | '-' | ' '; s: string; o?: number; n?: number };
type DFile = { path: string; meta: string[]; lines: DLine[]; add: number; del: number };
export function parseDiff(text: string) {
  const files: DFile[] = [];
  let f: DFile | null = null, oldN = 0, newN = 0;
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
const hl1 = (s: string, lang: string) => highlight(s, lang)[0] ?? '';
export function diffHTML(text: string, split: boolean) {
  const files = parseDiff(text);
  if (!files.length) return '<div class="xempty">No changes</div>';
  return files.map((f, i) => {
    const lang = langOf(f.path);
    let body = '';
    if (!split) {
      body = f.lines.map(l => l.t === 'h' ? `<tr class="dh"><td colspan="3">${esc(l.s)}</td></tr>`
        : `<tr class="d${l.t === '+' ? 'a' : l.t === '-' ? 'd' : 'c'}"><td class="ln">${l.o ?? ''}</td><td class="ln">${l.n ?? ''}</td><td class="cx"><i>${l.t === ' ' ? '' : l.t}</i>${hl1(l.s, lang)}</td></tr>`).join('');
    } else {
      const rows: (DLine | [DLine?, DLine?])[] = [];
      let dels: DLine[] = [], adds: DLine[] = [];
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
      const cell = (l: DLine | undefined, side: number) => !l ? '<td class="ln"></td><td class="cx de"></td>'
        : `<td class="ln">${side ? l.n : l.o}</td><td class="cx ${l.t === '+' ? 'da' : l.t === '-' ? 'dd' : ''}">${hl1(l.s, lang)}</td>`;
      body = rows.map(r => !Array.isArray(r) ? `<tr class="dh"><td colspan="4">${esc(r.s)}</td></tr>` : `<tr>${cell(r[0], 0)}${cell(r[1], 1)}</tr>`).join('');
    }
    return `<div class="dfile" id="df${i}"><div class="dfh"><span class="dpath">${esc(f.path)}</span><span class="dstat"><b class="a">+${f.add}</b> <b class="d">−${f.del}</b></span></div>
      ${f.meta.length ? `<div class="dmeta">${f.meta.map(esc).join('<br>')}</div>` : ''}
      <table class="dt${split ? ' split' : ''}">${body}</table></div>`;
  }).join('');
}

export const fmtSize = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
export const ago = (t: number) => { const s = Date.now() / 1000 - t; return s < 90 ? 'now' : s < 5400 ? `${Math.round(s / 60)} min` : s < 129600 ? `${Math.round(s / 3600)} h` : `${Math.round(s / 86400)} d`; };
export const dur = (s: number) => s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
