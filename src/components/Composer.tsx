import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { S, chat, emit, fixText, label, quoteLine, relay, sendPhoto, sendText, type PhotoAtt } from '../store';
import { useVoice, HF, handsFree } from '../voice';
import { LS } from '../ls';
import { inputRef } from '../focus';
import { fix } from '../layout';
import { Icon } from './Icon';

// TabScreen remounts on every tab switch. Keep unsent photos with the pairing.
type PhotoDraft = { atts?: PhotoAtt[] };
const photos = new WeakMap<object, Map<string, PhotoDraft>>();
function photoDraft(pairing: object, mode: string) {
  let tabs = photos.get(pairing);
  if (!tabs) photos.set(pairing, tabs = new Map());
  let draft = tabs.get(mode);
  if (!draft) tabs.set(mode, draft = {});
  return draft;
}
const canvasOf = (img: ImageBitmap, side: number) => {
  const k = Math.min(1, side / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c;
};
const MAX_SIDE = 2560, KEEP_PNG = 1.5e6;
// longest side 2560, JPEG 0.85 (a small PNG screenshot goes as is); a 220 px data URL for the chat history
async function encode(f: Blob, att: PhotoAtt) {
  let img: ImageBitmap | undefined;
  try {
    img = await createImageBitmap(f);
    att.thumb = canvasOf(img, 220).toDataURL('image/jpeg', 0.7);
    if (f.type === 'image/png' && f.size <= KEEP_PNG && Math.max(img.width, img.height) <= MAX_SIDE)
      return { bytes: new Uint8Array(await f.arrayBuffer()), ext: 'png' };
    const canvas = canvasOf(img, MAX_SIDE);
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.85));
    return blob ? { bytes: new Uint8Array(await blob.arrayBuffer()), ext: 'jpg' } : null;
  } catch { return null; } finally { img?.close(); }
}
// shown at once from the local blob; encoded and uploaded while the caption is typed (thin progress line on the thumbnail)
function prepare(f: Blob): PhotoAtt {
  const att: PhotoAtt = { src: URL.createObjectURL(f), ready: Promise.resolve(null) };
  att.ready = encode(f, att).then(async e => {
    if (!e) return null;
    let shown = 0;
    att.prog = 0; emit();
    const url = relay ? await relay.upload(e.bytes, k => { att.prog = k; if (Date.now() - shown > 100) { shown = Date.now(); emit(); } }) : null;
    delete att.prog; emit();
    return { ...e, url };
  });
  return att;
}
const imagesOf = (dt: DataTransfer | null) => [...(dt?.files || [])].filter(f => f.type.startsWith('image/'));
const MAX_PHOTOS = 8;
// the owner's own messages in this tab, newest first: quote prefix dropped, a photo gives its caption, repeats collapsed
function sentTexts(mode: string) {
  const out: string[] = [];
  for (let k = chat(mode).length - 1; k >= 0; k--) {
    const x = chat(mode)[k];
    if (!x.mine) continue;
    const t = x.text.replace(/^> [^\n]*\n\n/, '').replace(/^Photos?(?: \(\d+\))?(?: · |$)/, '').trim();
    if (t && t !== out[out.length - 1]) out.push(t);
  }
  return out;
}

// Enter sends, Shift+Enter breaks the line, Tab takes the suggested prompt; the draft is kept per tab.
// ArrowUp in an empty field (or with the caret at its start) recalls the previous message sent in this tab, like Claude Code:
// more Up goes back, Down forward and finally to the draft, Esc brings the draft back; an edited recall is sent as a new message.
// Ctrl+V or drag-drop of images attaches them (up to 8 per tab), sent as one album with the text as caption;
// Send never waits for the upload: the bubble shows the local image, the request follows once the photos are up.
// Mic: tap to record, tap to stop; the bot's whisper text lands in the input for review, never sent by itself.
// Russian typed on the English layout is fixed in the whole text (mixed too) after a 700 ms pause and again right before sending.
// Then Cyrillic text goes to the bot for a typo fix (DeepSeek flash), applied only if the input is still the same; Send waits for it up to 1.5 s.
export function Composer() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const mode = S.mode, pairing = S.pairing!;
  const photo = photoDraft(pairing, mode);
  const attach = (fs: Blob[]) => {
    const add = fs.slice(0, MAX_PHOTOS - (photo.atts?.length || 0)).map(prepare);
    if (!add.length) return;
    photo.atts = [...(photo.atts || []), ...add];
    for (const x of add) x.ready.then(r => { if (!r && photo.atts?.includes(x)) { photo.atts = photo.atts.filter(y => y !== x); URL.revokeObjectURL(x.src); emit(); } });   // not an image after all
    emit();
  };
  const atts = photo.atts || [], att = atts.length > 0;
  const lay = useRef({ timer: 0, animation: 0, retry: 0, hold: false, anim: false });
  const reset = () => {
    const l = lay.current;
    clearTimeout(l.timer); clearTimeout(l.animation); clearTimeout(l.retry);
    l.hold = l.anim = false;
    ref.current?.classList.remove('lay-out', 'lay-in');
    typo.current = { done: new Map(), text: '', p: null };
  };
  // typo fixes: done results by text (a fixed text maps to itself), the in-flight one
  const typo = useRef({ done: new Map<string, string>(), text: '', p: null as Promise<string> | null });
  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return;
      e.preventDefault();
      const fs = imagesOf(e.dataTransfer);
      if (fs.length) { attach(fs); ref.current?.focus(); }
    };
    window.addEventListener('dragover', over); window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);
  const grow = () => { const i = ref.current!; i.style.height = 'auto'; i.style.height = Math.min(i.scrollHeight, 240) + 'px'; };
  // input history: k = index in list (-1 = the draft), shown = the recalled text as put in the field
  const hist = useRef({ k: -1, list: [] as string[], draft: '', shown: '' });
  const recall = (k: number) => {
    const i = ref.current!, H = hist.current;
    reset();
    H.k = k;
    i.value = H.shown = k < 0 ? H.draft : H.list[k];
    i.setSelectionRange(i.value.length, i.value.length);
    grow();
    if (k < 0) save();   // a recalled text stays out of the saved draft until it is edited
  };
  const browse = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const i = e.currentTarget, H = hist.current, v = i.value;
    if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
    const a = i.selectionStart, b = i.selectionEnd, untouched = H.k >= 0 && v === H.shown;
    if (e.key === 'ArrowUp') {
      if (untouched ? v.lastIndexOf('\n', a - 1) >= 0 : v && !(a === 0 && b === 0)) return false;
      if (!untouched) { H.list = sentTexts(mode); H.draft = v; H.k = -1; }
      if (H.k + 1 >= H.list.length) return untouched;   // the oldest one: stay put
      recall(H.k + 1);
      return true;
    }
    if (e.key === 'ArrowDown') {
      if (!untouched || v.indexOf('\n', b) >= 0) return false;
      recall(H.k - 1);
      return true;
    }
    if (e.key === 'Escape' && H.k >= 0) { recall(-1); return true; }
    return false;
  };
  useLayoutEffect(() => {
    const i = inputRef.current = ref.current!;
    hist.current = { k: -1, list: [], draft: '', shown: '' };
    i.value = LS.get('draft.' + mode, ''); grow();
    if (!matchMedia('(pointer: coarse)').matches) i.focus({ preventScroll: true });
    return () => { inputRef.current = null; reset(); };
  }, [mode]);
  const save = () => LS.set('draft.' + mode, ref.current!.value);
  // whole-text replacement through the editing stack, so Ctrl+Z brings the original back
  const replace = (next: string) => {
    const i = ref.current!;
    if (document.activeElement === i) {
      i.select();
      if (!document.execCommand('insertText', false, next)) i.value = next;
    } else i.value = next;
    i.setSelectionRange(next.length, next.length);
    grow(); save();
  };
  // Telegram-like: the text slides out to the right, the converted one slides back in
  const swap = (from: string, next: string) => {
    const i = ref.current!, L = lay.current;
    if (L.anim) return;
    L.anim = true;
    i.classList.add('lay-out');
    L.animation = window.setTimeout(() => {
      i.classList.remove('lay-out');
      if (!L.hold && i.value === from) replace(next);
      i.classList.add('lay-in');
      L.animation = window.setTimeout(() => { i.classList.remove('lay-in'); L.anim = false; }, 160);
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
    clearTimeout(lay.current.retry);
    const p = fixText(v).then(res => {
      if (T.done.size > 200) T.done.clear();
      T.done.set(v, res); T.done.set(res, res);
      return res;
    }, () => v);
    T.text = v; T.p = p;
    p.then(res => {
      if (T.p !== p || T !== typo.current) return;
      T.text = ''; T.p = null;
      const apply = (tries: number) => {
        const i = ref.current;
        if (T !== typo.current || T.p || !i || res === v || lay.current.hold || !i.value.startsWith(v)) return;
        if (lay.current.anim) { if (tries) lay.current.retry = window.setTimeout(() => apply(tries - 1), 160); return; }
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
  // Mic (shared voice.ts): live words at the caret, final text kept for review; stopped by Space = sent
  const vs = useRef({ m: '', before: '', after: '', lead: '', last: '' });
  const show = (t: string) => {
    const i = ref.current, v = vs.current;
    if (!i || S.mode !== v.m || i.value !== v.last) return false;
    v.last = i.value = v.before + (t ? v.lead + t : '') + v.after;
    const c = (v.before + (t ? v.lead + t : '')).length; i.setSelectionRange(c, c);
    lay.current.hold = true; grow();
    return true;
  };
  const voice = useVoice(ref, {
    onStart: () => {
      const i = ref.current;
      if (!i) return;
      reset();
      const at = i.selectionStart, before = i.value.slice(0, at);
      vs.current = { m: mode, last: i.value, before, after: i.value.slice(i.selectionEnd), lead: before && !/\s$/.test(before) ? ' ' : '' };
    },
    onLive: show,
    onDone: (t, send) => {
      const m = vs.current.m;
      if (!m || pairing !== S.pairing) return;
      if (S.mode !== m) {
        const d = LS.get<string>('draft.' + m, '');
        if (t) LS.set('draft.' + m, d + (d && !/\s$/.test(d) ? ' ' : '') + t);
        return;
      }
      if (!show(t)) return;
      save();
      if (t && send) sendMessage();
    },
  }, true);
  const rec = voice.state, mic = () => voice.toggle();
  const sendMessage = () => {
    const i = ref.current!;
    const hold = lay.current.hold, v = hold ? i.value : fix(i.value);   // an undone fix is sent as typed
    const m = mode, T = typo.current, a = photo.atts?.length ? photo.atts : null;
    if (!v.trim() && !a) return;
    i.value = ''; LS.del('draft.' + m); grow();
    reset(); hist.current.k = -1;
    const context = { quote: S.quotes[m] };
    if (a) delete photo.atts;
    else delete S.quotes[m];
    if (a || context.quote) emit();
    const go = (t: string) => {
      if (pairing !== S.pairing) return;
      if (a) sendPhoto(a, t, m, context); else sendText(t, m, context);
    };
    // the input is already free: a typo fix still in flight for this exact text gets up to 1.5 s
    if (hold) go(v);
    else if (T.done.has(v)) go(T.done.get(v)!);
    else if (T.text === v && T.p) Promise.race([T.p, new Promise<string>(r => window.setTimeout(() => r(v), 1500))]).then(go);
    else go(v);
  };
  const sug = S.suggestions[S.mode] || 'Чё там';  // owner's default when Claude predicts nothing
  return (
    <div id="composer">
      {S.quotes[S.mode] && (
        <div className="pquote"><span>{quoteLine(S.quotes[S.mode])}</span>
          <button title="Cancel reply" onClick={() => { delete S.quotes[S.mode]; emit(); }}><Icon n="x" s={14} /></button></div>
      )}
      {att && (
        <div className="pattrow">{atts.map(x => (
          <div className="patt" key={x.src}>
            <img src={x.src} alt="" />
            {x.prog !== undefined && <i className="pprog" style={{ transform: `scaleX(${x.prog})` }} />}
            <button title="Remove" onClick={() => { photo.atts = atts.filter(y => y !== x); URL.revokeObjectURL(x.src); emit(); ref.current?.focus({ preventScroll: true }); }}><Icon n="x" s={14} /></button>
          </div>))}
        </div>
      )}
      <textarea id="input" ref={ref} rows={1} placeholder={att ? 'Caption' : sug ? `${sug}  ·  Tab` : `Message ${label(S.mode)}`} spellCheck
        onPaste={e => {
          const fs = [...e.clipboardData.items].filter(x => x.kind === 'file' && x.type.startsWith('image/')).map(x => x.getAsFile()).filter((f): f is File => !!f);
          if (fs.length) { e.preventDefault(); attach(fs); }
        }}
        onCompositionStart={reset}
        onInput={e => {
          grow(); save();
          if ((e.nativeEvent as InputEvent).isComposing) { clearTimeout(lay.current.timer); return; }
          if ((e.nativeEvent as InputEvent).inputType === 'historyUndo') lay.current.hold = true;   // undone conversion stays as typed
          autoLayout();
        }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (browse(e)) e.preventDefault();
          else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
          else if (e.key === 'Tab' && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && !e.currentTarget.value && sug) {
            e.preventDefault(); e.currentTarget.value = sug; grow(); save();
          }
        }} />
      <button className={'icon wave' + (HF.on ? (HF.mode === S.mode ? ' hf' : ' hfaway') : '')} title={!HF.on ? 'Voice mode: just talk, each phrase is sent' : HF.mode === S.mode ? 'Voice mode on · tap to stop' : 'Voice mode is on in another tab · tap to move it here'} onClick={() => handsFree(!(HF.on && HF.mode === S.mode))}>
        <Icon n="wave" s={17} />
      </button>
      <button className={'icon mic' + (rec ? ' ' + rec : '')} title={rec === 'rec' ? 'Stop' : rec === 'busy' ? 'Recognizing' : 'Dictate'} onClick={mic}>
        <Icon n="mic" s={17} />
      </button>
    </div>
  );
}
