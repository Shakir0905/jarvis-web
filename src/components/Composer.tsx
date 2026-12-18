import { useEffect, useRef, useState } from 'react';
import { S, label, sendPhoto, sendText } from '../store';
import { LS } from '../ls';
import { inputRef } from '../focus';

type Att = { jpg: Uint8Array; thumb: string };
const canvasOf = (img: ImageBitmap, side: number) => {
  const k = Math.min(1, side / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c;
};
// like the iPhone app: longest side 2048, JPEG 0.8; a 220 px preview for the chat bubble
async function toAtt(f: Blob): Promise<Att | null> {
  try {
    const img = await createImageBitmap(f);
    const blob = await new Promise<Blob | null>(r => canvasOf(img, 2048).toBlob(r, 'image/jpeg', 0.8));
    const thumb = canvasOf(img, 220).toDataURL('image/jpeg', 0.7);
    img.close();
    return blob ? { jpg: new Uint8Array(await blob.arrayBuffer()), thumb } : null;
  } catch { return null; }
}
const imageOf = (dt: DataTransfer | null) => [...(dt?.files || [])].find(f => f.type.startsWith('image/'));

// Enter sends, Shift+Enter breaks the line, Tab takes the suggested prompt; the draft is kept per tab.
// Ctrl+V or drag-drop of an image attaches it (one per tab), sent as a photo with the text as caption.
export function Composer() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const mode = useRef(S.mode);
  const [atts, setAtts] = useState<Record<string, Att>>({});
  const attach = async (f: Blob, m = S.mode) => { const a = await toAtt(f); if (a) setAtts(x => ({ ...x, [m]: a })); };
  const att = atts[S.mode];
  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      const f = imageOf(e.dataTransfer);
      if (f) { attach(f); ref.current?.focus(); }
    };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
  const grow = () => { const i = ref.current!; i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight, 240) + 'px'; };
  useEffect(() => {
    inputRef.current = ref.current;
    const i = ref.current!;
    i.value = LS.get('draft.' + S.mode, ''); grow(); i.focus();
    return () => { inputRef.current = null; };
  }, []);
  useEffect(() => {
    if (mode.current === S.mode) return;
    const i = ref.current!;
    LS.set('draft.' + mode.current, i.value);
    mode.current = S.mode;
    i.value = LS.get('draft.' + S.mode, ''); grow();
  });
  const send = () => {
    const i = ref.current!, v = i.value;
    if (!v.trim() && !att) return;
    i.value = ''; LS.del('draft.' + S.mode); grow();
    if (att) { const m = S.mode; setAtts(x => { const y = { ...x }; delete y[m]; return y; }); sendPhoto(att.jpg, att.thumb, v); }
    else sendText(v);
  };
  const sug = S.suggestions[S.mode];
  return (
    <div id="composer">
      {att && (
        <div className="patt">
          <img src={att.thumb} alt="" />
          <button title="Remove" onClick={() => { const m = S.mode; setAtts(x => { const y = { ...x }; delete y[m]; return y; }); ref.current?.focus(); }}>✗</button>
        </div>
      )}
      <textarea id="input" ref={ref} rows={1} placeholder={att ? 'Caption' : sug ? `${sug}  ·  Tab` : `Message ${label(S.mode)}`} spellCheck
        onPaste={e => {
          const it = [...e.clipboardData.items].find(x => x.kind === 'file' && x.type.startsWith('image/'));
          const f = it?.getAsFile();
          if (f) { e.preventDefault(); attach(f); }
        }}
        onInput={() => { grow(); LS.set('draft.' + S.mode, ref.current!.value); }}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
          else if (e.key === 'Tab' && !e.ctrlKey && !ref.current!.value && sug) { e.preventDefault(); ref.current!.value = sug; grow(); }
        }} />
    </div>
  );
}
