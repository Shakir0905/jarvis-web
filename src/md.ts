// Small markdown for bot replies -> escaped HTML blocks; reply-id fences become interactive reply cards.
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

// status glyphs in text (✓ ✗ ▷ ↻ ＋) drawn as crisp line icons instead of font characters
const GLYPH: Record<string, [string, string]> = {
  '✓': ['ok', 'M5 12.5l4.5 4.5L19 7.5'], '✔': ['ok', 'M5 12.5l4.5 4.5L19 7.5'],
  '✗': ['no', 'M6 6l12 12M18 6L6 18'], '✕': ['no', 'M6 6l12 12M18 6L6 18'], '✘': ['no', 'M6 6l12 12M18 6L6 18'],
  '▷': ['run', 'M8 5.5v13l10.5-6.5z'], '▶': ['run', 'M8 5.5v13l10.5-6.5z'],
  '↻': ['re', 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7'], '＋': ['add', 'M12 5v14M5 12h14'],
};
export const glyphs = (h: string) => h.replace(/[✓✔✗✕✘▷▶↻＋]\uFE0F?/g, c => { const [k, d] = GLYPH[c[0]]; return `<svg class="gi gi-${k}" viewBox="0 0 24 24" aria-label="${c[0]}"><path d="${d}"/></svg>`; });

// local files the bot links to: images load inline over the relay (wf_local), PDFs open on click
const IMG = /\.(png|jpe?g|gif|webp)$/i;
function localRef(label: string, p: string) {
  let path = p; try { path = decodeURIComponent(p.replace(/&amp;/g, '&')); } catch { /* keep */ }
  const d = esc(path);
  if (IMG.test(path)) return `<img class="limg" data-p="${d}" alt="${label}" title="${label}">`;
  // HTML (3D models, pages): live inside the chat in a sandboxed frame (opaque origin: no access to the app)
  if (/\.html?$/i.test(path)) return `<span class="lhtml" data-p="${d}"><button class="lfs" title="Fullscreen">⤢</button><iframe sandbox="allow-scripts allow-pointer-lock" allow="fullscreen" title="${label}"></iframe></span>`;
  if (/\.(mp4|m4v|mov|webm)$/i.test(path)) return `<video class="lvid" data-p="${d}" controls playsinline preload="metadata" title="${label}"></video>`;
  if (/\.pdf$/i.test(path)) return `<a class="lfile" data-p="${d}" href="#">${label}</a>`;
  return label;
}

export function inline(s: string) {
  return s.split(/(`[^`\n]+`)/).map(p => {
    if (p.length > 2 && p[0] === '`' && p.endsWith('`')) {
      const c = p.slice(1, -1);
      return `<code class="copy" data-copy="${esc(c)}" title="Copy">${esc(c)}</code>`;
    }
    return glyphs(esc(p))
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
      .replace(/\[((?:\\.|[^\]\n])+)\]\(((?:\/|~\/)[^)\s]+)\)/g, (_m, l: string, p: string) => localRef(l.replace(/\\(.)/g, '$1'), p))
      .replace(/(^|[\s(])((?:~|\/home)\/[^\s<>"']+\.(?:png|jpe?g|gif|webp|mp4|m4v|mov|webm))(?![\w])/gi, (_m, pre: string, p: string) => pre + localRef(p.split('/').pop()!, p))
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
      .replace(/(?<!href=")(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"&])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  }).join('');
}

export type Block = { html: string } | { reply: { token: string; dest: string; text: string } };

export function md(text: string): Block[] {
  const L = text.replace(/\r\n/g, '\n').split('\n');
  const out: Block[] = [];
  let html = '', para: string[] = [];
  const flush = () => { if (para.length) html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; };
  for (let i = 0; i < L.length; i++) {
    const l = L[i];
    const fence = l.match(/^(`{3,})\s*(.*)$/);
    if (fence) {
      flush();
      const f = fence[1], info = fence[2].trim(), body: string[] = [];
      i++;
      while (i < L.length && !(L[i].startsWith(f) && /^`+\s*$/.test(L[i]))) body.push(L[i++]);
      const code = body.join('\n');
      const rid = info.match(/^reply-id ([a-f0-9]{32}) (.+)$/);
      if (rid) { if (html) out.push({ html }); html = ''; out.push({ reply: { token: rid[1], dest: rid[2], text: code } }); }
      else html += `<div class="code"><button class="mini copybtn" data-copy="${esc(code)}">Copy</button><pre>${esc(code)}</pre></div>`;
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
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|?\s*:?-{2,}/.test(L[i + 1] || '')) {
      flush();
      const row = (r: string) => r.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      let t = `<div class="tablewrap"><table><thead><tr>${row(l).map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>`;
      i++;
      while (i + 1 < L.length && /^\s*\|.*\|\s*$/.test(L[i + 1])) t += `<tr>${row(L[++i]).map(c => `<td>${c}</td>`).join('')}</tr>`;
      html += t + '</tbody></table></div>';
      continue;
    }
    const h = l.match(/^#{1,6}\s+(.*)$/);
    if (h) { flush(); html += `<p><b>${inline(h[1])}</b></p>`; continue; }
    const li = l.match(/^(\s*)[-*•]\s+(.*)$/);
    if (li) { flush(); html += `<div class="li" style="margin-left:${Math.min(li[1].length, 8) * 6}px">${inline(li[2])}</div>`; continue; }
    if (!l.trim()) { flush(); continue; }
    para.push(l);
  }
  flush();
  if (html) out.push({ html });
  return out;
}

const cache = new Map<string, Block[]>();
export function mdCached(text: string) {
  let b = cache.get(text);
  if (!b) { b = md(text); cache.set(text, b); if (cache.size > 400) cache.clear(); }
  return b;
}
