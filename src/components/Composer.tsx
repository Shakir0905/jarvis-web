import { useEffect, useRef, useState } from 'react';
import { S, fixText, label, sendPhoto, sendText, transcribe } from '../store';
import { LS } from '../ls';
import { inputRef } from '../focus';
import { fix } from '../layout';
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
// Russian typed on the English layout is fixed in the whole text (mixed too) after a 700 ms pause and again right before sending.
// Then Cyrillic text goes to the bot for a typo fix (DeepSeek flash), applied only if the input is still the same; Send waits for it up to 1.5 s.
export function Composer() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const mode = useRef(S.mode);
  const [atts, setAtts] = useState<Record<string, Att>>({});
  const attach = async (f: Blob, m = S.mode) => { const a = await toAtt(f); if (a) setAtts(x => ({ ...x, [m]: a })); };
  const att = atts[S.mode];
  const [rec, setRec] = useState<'' | 'rec' | 'busy'>('');
  const recorder = useRef<MediaRecorder | null>(null);
  const lay = useRef({ timer: 0, hold: false, anim: false });
  // typo fixes: done results by text (a fixed text maps to itself), the in-flight one
  const typo = useRef({ done: new Map<string, string>(), text: '', p: null as Promise<string> | null });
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
    // while typing: each finished word sends the text so far for a typo fix (one request at a time), applied to that prefix
    if (/[\s.,!?]$/.test(v) && !typo.current.p) askTypo(fix(v));
    L.timer = window.setTimeout(() => {
      const now = ref.current?.value;
      if (now !== v) return;
      const next = fix(v);
      if (next !== v) swap(v, next);
      askTypo(next);
    }, 700);
  };
  const askTypo = (v: string) => {
    const T = typo.current;
    if (T.done.has(v) || T.text === v || !/[а-яё]/i.test(v) || v.trim().length < 6) return;
    const p = fixText(v).then(res => {
      if (T.done.size > 200) T.done.clear();
      T.done.set(v, res); T.done.set(res, res);
      return res;
    }, () => v);
    T.text = v; T.p = p;
    p.then(res => {
      if (T.p === p) { T.text = ''; T.p = null; }
      const apply = (tries: number) => {
        const i = ref.current;
        if (!i || res === v || lay.current.hold || !i.value.startsWith(v)) return;
        if (lay.current.anim) { if (tries) window.setTimeout(() => apply(tries - 1), 160); return; }
        if (i.value === v) { swap(v, res); return; }
        // kept typing meanwhile: fix the part that was checked, keep the new tail and the caret
        const d = res.length - v.length, a = i.selectionStart ?? i.value.length, b = i.selectionEnd ?? a;
        i.value = res + i.value.slice(v.length);
        i.setSelectionRange(a + d, b + d);
        grow(); save();
      };
      apply(3);
    });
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
  // Mic. On the MSI local front (localhost:8787) audio goes straight to bloody's whisper through an ssh tunnel
  // (localhost:8766), re-recognized every second while speaking, so words show up live like on the iPhone.
  // Anywhere else, or if the tunnel is down, the recording goes through the relay once it stops.
  const STT = location.origin === 'http://localhost:8787' ? 'http://localhost:8766/v1/audio/transcriptions' : '';
  const direct = async (blob: Blob, ext: string, live: boolean) => {
    const f = new FormData();
    f.append('file', blob, 'a.' + ext); f.append('model', 'whisper-1'); if (live) f.append('profile', 'jarvis-live');
    const r = await fetch(STT, { method: 'POST', body: f });
    if (!r.ok) throw new Error('stt ' + r.status);
    const t = String((await r.json()).text || '').trim();
    return /субтитр|продолжение следует|dimatorzok/i.test(t) ? '' : t;
  };
  // Space while recording: stop and send the recognized text right away
  const sendAfter = useRef(false);
  const sendRef = useRef<() => void>(() => {});
  const micRef = useRef<() => void>(() => {});
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
      if (!recorder.current && ((e.target as HTMLElement).closest?.('#reply') || document.querySelector('#reply .rpv.rec'))) return;  // reply panel has its own
      if (!recorder.current) {
        // Space in an empty input starts recording
        const i = ref.current, t = e.target as HTMLElement;
        if (!i || i.value.trim() || (t !== i && t.closest?.('input,textarea,select,button'))) return;
        e.preventDefault(); e.stopPropagation(); micRef.current(); return;
      }
      e.preventDefault(); e.stopPropagation();
      sendAfter.current = true; recorder.current.stop();
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  }, []);
  const mic = async () => {
    if (rec === 'busy') return;
    sendAfter.current = false;
    if (recorder.current) { recorder.current.stop(); return; }
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return; }
    const r = new MediaRecorder(stream, MIME ? { mimeType: MIME } : undefined);
    const parts: Blob[] = [], m = S.mode, ext = extOf(r.mimeType), i = ref.current!;
    const at = i.selectionStart, before = i.value.slice(0, at), after = i.value.slice(i.selectionEnd);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    let busy = false, ok = !!STT, done = false;
    const show = (t: string) => {
      if (S.mode !== m) return;
      i.value = before + (t ? lead + t : '') + after;
      const c = (before + (t ? lead + t : '')).length; i.setSelectionRange(c, c);
      lay.current.hold = true; grow();
    };
    r.ondataavailable = e => {
      if (e.data.size) parts.push(e.data);
      if (!ok || busy || done || r.state !== 'recording') return;
      busy = true;
      direct(new Blob(parts, { type: r.mimeType }), ext, true).then(t => { if (!done) show(t); }).catch(() => { ok = false; }).finally(() => { busy = false; });
    };
    r.onstop = async () => {
      done = true;
      stream.getTracks().forEach(t => t.stop());
      recorder.current = null;
      if (!parts.length) { setRec(''); return; }
      setRec('busy');
      const blob = new Blob(parts, { type: r.mimeType });
      if (STT) {
        try { const t = await direct(blob, ext, false); show(t); if (S.mode !== m) insert(t, m); save(); setRec(''); if (sendAfter.current && S.mode === m) sendRef.current(); return; } catch { show(''); }
      }
      try { insert((await transcribe(new Uint8Array(await blob.arrayBuffer()), ext)).trim(), m); } catch {}
      setRec('');
      if (sendAfter.current && S.mode === m) sendRef.current();
    };
    recorder.current = r;
    r.start(STT ? 1000 : undefined);
    setRec('rec');
  };
  useEffect(() => () => recorder.current?.stop(), []);
  sendRef.current = () => send();
  micRef.current = () => { mic(); };
  const send = () => {
    const i = ref.current!, hold = lay.current.hold, v = hold ? i.value : fix(i.value);   // an undone fix is sent as typed
    if (!v.trim() && !att) return;
    const m = S.mode, T = typo.current, a = att;
    i.value = ''; LS.del('draft.' + m); grow();
    clearTimeout(lay.current.timer); lay.current.hold = false;
    if (a) setAtts(x => { const y = { ...x }; delete y[m]; return y; });
    const go = (t: string) => a ? sendPhoto(a.jpg, a.thumb, t, m) : sendText(t, m);
    // the input is already free: a typo fix still in flight for this exact text gets up to 1.5 s
    if (hold) go(v);
    else if (T.done.has(v)) go(T.done.get(v)!);
    else if (T.text === v && T.p) Promise.race([T.p, new Promise<string>(r => window.setTimeout(() => r(v), 1500))]).then(go);
    else go(v);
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
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
          else if (e.key === 'Tab' && !e.ctrlKey && !ref.current!.value && sug) { e.preventDefault(); ref.current!.value = sug; grow(); }
        }} />
      <button className={'icon mic' + (rec ? ' ' + rec : '')} title={rec === 'rec' ? 'Stop' : rec === 'busy' ? 'Recognizing' : 'Voice input'} onClick={mic}>
        <Icon n="mic" s={16} />
      </button>
    </div>
  );
}
