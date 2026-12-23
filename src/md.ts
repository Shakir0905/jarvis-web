// Small markdown for bot replies -> escaped HTML blocks; reply-id fences become interactive reply cards.
export const COPY_SVG = '<svg class="ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 9h11v11H9zM5 15H4V4h11v1"/></svg>';
export const CHECK_SVG = '<svg class="ic" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// status glyphs in text (✓ ✗ ▷ ↻ ＋) drawn as crisp line icons instead of font characters
const GLYPH: Record<string, [string, string]> = {
  '✓': ['ok', 'M5 12.5l4.5 4.5L19 7.5'], '✔': ['ok', 'M5 12.5l4.5 4.5L19 7.5'],
  '✗': ['no', 'M6 6l12 12M18 6L6 18'], '✕': ['no', 'M6 6l12 12M18 6L6 18'], '✘': ['no', 'M6 6l12 12M18 6L6 18'],
  '▷': ['run', 'M8 5.5v13l10.5-6.5z'], '▶': ['run', 'M8 5.5v13l10.5-6.5z'],
  '↻': ['re', 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7'], '＋': ['add', 'M12 5v14M5 12h14'],
};
export const glyphs = (h: string) => h.replace(/[✓✔✗✕✘▷▶↻＋]\uFE0F?/g, c => { const [k, d] = GLYPH[c[0]]; return `<svg class="gi gi-${k}" viewBox="0 0 24 24" aria-label="${c[0]}"><path d="${d}"/></svg>`; });

// local files the bot links to: images load inline over the relay (wf_local), other files open in the preview
const IMG = /\.(png|jpe?g|gif|webp)$/i;
function localRef(label: string, p: string) {
  let path = p; try { path = decodeURIComponent(p); } catch { /* keep */ }
  const d = esc(path);
  label = esc(label);
  if (IMG.test(path)) return `<img class="limg" data-p="${d}" alt="${label}" title="${label}">`;
  // HTML (3D models, pages): live inside the chat in a sandboxed frame (opaque origin: no access to the app)
  if (/\.html?$/i.test(path)) return `<span class="lhtml" data-p="${d}"><button class="lfs" title="Fullscreen">Fullscreen</button><iframe sandbox="allow-scripts allow-pointer-lock" allow="fullscreen" title="${label}"></iframe></span>`;
  if (/\.(mp4|m4v|mov|webm)$/i.test(path)) return `<video class="lvid" data-p="${d}" controls playsinline preload="metadata" title="${label}"></video>`;
  return `<a class="lfile" data-p="${d}" href="#">${label}</a>`;
}

// Match links in the source only. Running autolink or glyph substitution on
// rendered HTML can nest anchors or insert SVG markup into title attributes.
function links(text: string): string {
  if (!text.includes('/') && !text.includes('**')) return glyphs(esc(text));
  const pattern = /\*\*([^*]+)\*\*|!?\[((?:\\.|[^\]\\\n])+)\]\(((?:https?:\/\/|~?\/)[^)\s]+)\)|(^|[\s("'«])((?:~|\/home)\/[^\s<>"'«»`]+[^\s<>"'«»`.,;:!?)}\]\/])|(https?:\/\/[^\s<>"']*[^\s<>.,;:!?)\]'"&])/gi;
  let html = '', start = 0;
  for (const match of text.matchAll(pattern)) {
    const [raw, bold, label, href, prefix, file, url] = match;
    html += glyphs(esc(text.slice(start, match.index)));
    start = match.index! + raw.length;
    if (bold) { html += `<b>${links(bold)}</b>`; continue; }
    if (prefix) html += esc(prefix);
    const path = href || file || url;
    const name = label ? label.replace(/\\(.)/g, '$1') : file ? file.split('/').pop()! : url;
    html += /^https?:\/\//i.test(path)
      ? `<a href="${esc(path)}" target="_blank" rel="noopener">${glyphs(esc(name)).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')}</a>`
      : localRef(name, path);
  }
  return html + glyphs(esc(text.slice(start)));
}

export function inline(s: string) {
  return s.split(/(`[^`\n]+`)/).map((p, i) => {
    if (i % 2) {
      const raw = p.slice(1, -1);
      if (/^(?:~|\/home)\/[^\n]+[^/\s]$/.test(raw)) return localRef(raw, raw);
      const c = esc(raw);
      return `<code class="copy" data-copy="${c}" title="Copy">${c}</code>`;
    }
    return links(p);
  }).join('');
}

export type Block = { html: string } | { reply: { token: string; dest: string; text: string } };

// Ignore escaped separators and pipes inside inline code. Outer pipes are optional.
function tableRow(line: string) {
  const cells: string[] = [];
  let cell = '', separated = false;
  for (const [part] of line.trim().matchAll(/\\.|`[^`]+`|[^\\|`]+|./g)) {
    if (part === '|') {
      if (cell || separated) cells.push(cell.trim());
      separated = true;
      cell = '';
    } else cell += part === '\\|' ? '|' : part;
  }
  if (cell) cells.push(cell.trim());
  return separated ? cells : [];
}

export function md(text: string, doc = false): Block[] {
  const L = text.replace(/\r\n/g, '\n').split('\n');
  const out: Block[] = [];
  let html = '', para: string[] = [];
  const flush = () => { if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; };
  const levels: number[] = [];
  const closeLists = (indent = -1) => {
    while (levels.length && levels[levels.length - 1] >= indent) {
      flush();
      levels.pop();
      html += '</div>';
    }
  };
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    if (!l.trim()) { flush(); continue; }
    const indent = l.slice(0, l.search(/\S/)).replace(/\t/g, '    ').length;
    closeLists(indent);
    const li = l.match(/^\s*([-*+•]|\d+[.)])\s+(.*)$/);
    if (li) {
      flush();
      levels.push(indent);
      // Preserve explicit numbers when copying the bubble as plain text.
      const ordered = li[1].length > 1;
      html += ordered ? `<div style="padding-left:2em"><span style="display:inline-block;min-width:2em;margin-left:-2em">${li[1]} </span>` : '<div class="li">';
      html += inline(li[2]);
      continue;
    }
    const fence = l.match(/^([ \t]*)(`{3,}|~{3,})\s*(.*)$/);
    if (fence) {
      flush();
      const [, padding, f, info] = fence;
      const body: string[] = [];
      i++;
      while (i < L.length) {
        const end = L[i].trim();
        if (end.startsWith(f) && /^(`+|~+)$/.test(end)) break;
        const line = L[i++];
        body.push(line.slice(Math.min(padding.length, line.search(/\S|$/))));
      }
      const code = body.join('\n');
      const rid = info.trim().match(/^reply-id ([a-f0-9]{32}) (.+)$/);
      if (rid && !doc) { closeLists(); if (html) out.push({ html }); html = ''; out.push({ reply: { token: rid[1], dest: rid[2], text: code } }); }
      else html += `<div class="code"><button class="mini copybtn" title="Copy" data-copy="${esc(code)}">${COPY_SVG}</button><pre>${esc(code)}</pre></div>`;
      continue;
    }
    const qn = l.match(/^([^\n]{1,120}):\s*$/);
    if (qn && /^>/.test(L[i + 1] || '')) {
      flush();
      const body: string[] = [];
      while (i + 1 < L.length && /^>/.test(L[i + 1])) body.push(L[++i].replace(/^> ?/, ''));
      html += `<div class="quote"><div class="qname">${esc(qn[1])}</div><div>${body.map(inline).join('<br>')}</div></div>`;
      continue;
    }
    if (/^>/.test(l)) {
      flush();
      const body = [l.replace(/^> ?/, '')];
      while (i + 1 < L.length && /^>/.test(L[i + 1])) body.push(L[++i].replace(/^> ?/, ''));
      html += `<div class="quote">${body.map(inline).join('<br>')}</div>`;
      continue;
    }
    if (l.includes('|') && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || '')) {
      const header = tableRow(l), divider = tableRow(L[i + 1]);
      if (header.length && header.length === divider.length && divider.every(c => /^:?-{2,}:?$/.test(c))) {
        flush();
        html += `<div class="tablewrap"><table><thead><tr>${header.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>`;
        i++;
        while (L[i + 1]?.includes('|')) {
          const cells = tableRow(L[i + 1]);
          if (!cells.length) break;
          html += `<tr>${cells.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`;
          i++;
        }
        html += '</tbody></table></div>';
        continue;
      }
    }
    const h = l.match(/^(#{1,6})\s+(.*)$/);
    if (h) { flush(); html += doc ? `<h${Math.min(h[1].length, 4)}>${inline(h[2])}</h${Math.min(h[1].length, 4)}>` : `<p><b>${inline(h[2])}</b></p>`; continue; }
    para.push(l);
  }
  closeLists();
  flush();
  if (html) out.push({ html });
  return out;
}

const cache = new Map<string, Block[]>();
export function mdCached(text: string) {
  const cached = cache.get(text);
  if (cached) return cached;
  const b = md(text);
  cache.set(text, b);
  if (cache.size > 400) cache.delete(cache.keys().next().value!);
  return b;
}
