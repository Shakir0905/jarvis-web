import { useEffect, useRef, useState } from 'react';
import { S, label, sendPhoto, sendText, transcribe } from '../store';
import { LS } from '../ls';
import { inputRef } from '../focus';
import { detect, toggle } from '../layout';
import { Icon } from './Icon';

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
const MIME = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported(t)) || '';
const extOf = (mime: string) => mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';

// Enter sends, Shift+Enter breaks the line, Tab takes the suggested prompt; the draft is kept per tab.
// Ctrl+V or drag-drop of an image attaches it (one per tab), sent as a photo with the text as caption.
// Mic: tap to record, tap to stop; the bot's whisper text lands in the input for review, never sent by itself.
// Latin text that reads as Russian typed on the English layout is converted after a 700 ms pause; double Shift toggles by hand.
export function Composer() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const mode = useRef(S.mode);
  const [atts, setAtts] = useState<Record<string, Att>>({});
  const attach = async (f: Blob, m = S.mode) => { const a = await toAtt(f); if (a) setAtts(x => ({ ...x, [m]: a })); };
  const att = atts[S.mode];
  const [rec, setRec] = useState<'' | 'rec' | 'busy'>('');
  const recorder = useRef<MediaRecorder | null>(null);
  const lay = useRef({ timer: 0, hold: false, shift: 0, anim: false });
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
  const save = () => LS.set('draft.' + S.mode, ref.current!.value);
  // whole-text replacement through the editing stack, so Ctrl+Z brings the original back
  const replace = (next: string) => {
    const i = ref.current!;
    i.focus(); i.select();
    if (!document.execCommand('insertText', false, next)) i.value = next;
    i.setSelectionRange(next.length, next.length);
    grow(); save();
  };
  // Telegram-like: the text slides out to the right, the converted one slides back in
  const swap = (from: string, next: string) => {
    const i = ref.current!, L = lay.current;
    if (L.anim) return;
    L.anim = true;
    i.classList.add('lay-out');
    window.setTimeout(() => {
      i.classList.remove('lay-out');
      if (i.value === from) replace(next);
      i.classList.add('lay-in');
      window.setTimeout(() => { i.classList.remove('lay-in'); L.anim = false; }, 160);
    }, 140);
  };
  const autoLayout = () => {
    const L = lay.current, v = ref.current!.value;
    clearTimeout(L.timer);
    if (!v) { L.hold = false; return; }
    if (L.hold) return;
    L.timer = window.setTimeout(() => {
      const now = ref.current?.value;
      if (now !== v) return;
      // only the Latin tail after the last Cyrillic text, so typing on after a conversion keeps working
      const [, head = '', tail = v] = /^([\s\S]*[а-яё][^a-z]*)([a-z][^а-яё]*)$/i.exec(v) || [];
      const next = detect(tail);
      if (next) swap(v, head + next);
    }, 700);
  };
  const insert = (text: string, m: string) => {
    if (!text) return;
    if (m !== S.mode) { const d: string = LS.get('draft.' + m, ''); LS.set('draft.' + m, d + (d && !/\s$/.test(d) ? ' ' : '') + text); return; }
    const i = ref.current!;
    const a = i.selectionStart, before = i.value.slice(0, a);
    i.focus();
    const t = (before && !/\s$/.test(before) ? ' ' : '') + text;
    if (!document.execCommand('insertText', false, t)) i.setRangeText(t, a, i.selectionEnd, 'end');
    lay.current.hold = true;   // spoken text is never layout-converted
    grow(); save();
  };
  const mic = async () => {
    if (rec === 'busy') return;
    if (recorder.current) { recorder.current.stop(); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return; }
    const r = new MediaRecorder(stream, MIME ? { mimeType: MIME } : undefined);
    const parts: Blob[] = [], m = S.mode;
    r.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    r.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      recorder.current = null;
      if (!parts.length) { setRec(''); return; }
      setRec('busy');
      const blob = new Blob(parts, { type: r.mimeType });
      try { insert((await transcribe(new Uint8Array(await blob.arrayBuffer()), extOf(r.mimeType))).trim(), m); } catch {}
      setRec('');
    };
    recorder.current = r;
    r.start();
    setRec('rec');
  };
  useEffect(() => () => recorder.current?.stop(), []);
  const send = () => {
    const i = ref.current!, v = i.value;
    if (!v.trim() && !att) return;
    i.value = ''; LS.del('draft.' + S.mode); grow();
    clearTimeout(lay.current.timer); lay.current.hold = false;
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
        onInput={e => {
          grow(); save();
          if ((e.nativeEvent as InputEvent).inputType === 'historyUndo') lay.current.hold = true;   // undone conversion stays as typed
          autoLayout();
        }}
        onKeyDown={e => {
          const L = lay.current;
          if (e.key === 'Shift' && !e.repeat) {
            if (Date.now() - L.shift < 400 && ref.current!.value) {
              L.shift = 0; clearTimeout(L.timer); L.hold = true;
              swap(ref.current!.value, toggle(ref.current!.value));
            } else L.shift = Date.now();
            return;
          }
          L.shift = 0;
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
          else if (e.key === 'Tab' && !e.ctrlKey && !ref.current!.value && sug) { e.preventDefault(); ref.current!.value = sug; grow(); }
        }} />
      <button className={'icon mic' + (rec ? ' ' + rec : '')} title={rec === 'rec' ? 'Stop' : rec === 'busy' ? 'Recognizing' : 'Voice input'} onClick={mic}>
        <Icon n="mic" s={16} />
      </button>
    </div>
  );
}
