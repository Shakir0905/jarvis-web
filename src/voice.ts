import { useEffect, useRef, useState } from 'react';
import { emit, sendText, transcribe, S, replyHook } from './store';

// One voice input for every text field (main composer, reply panel), same behaviour everywhere:
// tap the mic to record, tap again to stop: the text lands in the field for review.
// Space in an empty field starts recording, Space while recording stops and sends.
// On the MSI local front (localhost:8787) audio goes straight to bloody's whisper through an ssh tunnel
// (localhost:8766), re-recognized every second while speaking, so words show up live like on the iPhone.
// Anywhere else, or if the tunnel is down, the recording goes through the relay once it stops.
const MIME = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported(t)) || '';
const extOf = (mime: string) => mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
const STT = location.origin === 'http://localhost:8787' ? 'http://localhost:8766/v1/audio/transcriptions' : '';
async function direct(blob: Blob, ext: string, live: boolean) {
  const f = new FormData();
  f.append('file', blob, 'a.' + ext); f.append('model', 'whisper-1'); if (live) f.append('profile', 'jarvis-live');
  const r = await fetch(STT, { method: 'POST', body: f });
  if (!r.ok) throw new Error('stt ' + r.status);
  const t = String((await r.json()).text || '').trim();
  return /субтитр|продолжение следует|dimatorzok/i.test(t) ? '' : t;
}

type Field = HTMLInputElement | HTMLTextAreaElement;
type Voice = { el: () => Field | null; toggle: (send?: boolean) => void; recording: () => boolean; primary: boolean };
const voices = new Set<Voice>();

// Space: a recording field stops and sends; else the focused empty field starts; focus outside any field = the primary one
window.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.code !== 'Space' || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  const all = [...voices], t = e.target as HTMLElement;
  let v = all.find(x => x.recording());
  if (v) { e.preventDefault(); e.stopImmediatePropagation(); v.toggle(true); return; }
  v = all.find(x => x.el() === t) || (!t.closest?.('input,textarea,select,button,[contenteditable]') ? all.find(x => x.primary) : undefined);
  const el = v?.el();
  if (!v || !el || el.value.trim()) return;
  e.preventDefault(); e.stopImmediatePropagation(); v.toggle();
}, true);

export type VoiceHooks = {
  onStart?: () => void;                      // recording begins (remember the caret etc.)
  onLive?: (text: string) => void;           // partial text while speaking
  onDone: (text: string, send: boolean) => void;  // final text; send = stopped by Space
};

export function useVoice(ref: { current: Field | null }, hooks: VoiceHooks, primary = false) {
  const [state, setState] = useState<'' | 'rec' | 'busy'>('');
  const rec = useRef<MediaRecorder | null>(null);
  const sendAfter = useRef(false);
  const h = useRef(hooks); h.current = hooks;
  const busy = useRef(false);
  const toggle = async (send = false) => {
    if (busy.current) return;
    if (rec.current) {
      if (rec.current.state !== 'inactive') { sendAfter.current = send; rec.current.stop(); }
      return;
    }
    const field = ref.current;
    if (!field) return;
    busy.current = true;
    sendAfter.current = false;
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
    catch { return; }
    finally { busy.current = false; }
    const release = () => stream.getTracks().forEach(t => t.stop());
    if (ref.current !== field) { release(); return; }
    let r: MediaRecorder;
    try { r = new MediaRecorder(stream, MIME ? { mimeType: MIME } : undefined); }
    catch { release(); return; }
    const parts: Blob[] = [], ext = extOf(r.mimeType);
    let inFlight = false, ok = !!STT, done = false;
    h.current.onStart?.();
    r.ondataavailable = e => {
      if (e.data.size) parts.push(e.data);
      if (!ok || inFlight || done || r.state !== 'recording') return;
      inFlight = true;
      direct(new Blob(parts, { type: r.mimeType }), ext, true).then(t => { if (!done) h.current.onLive?.(t); })
        .catch(() => { ok = false; }).finally(() => { inFlight = false; });
    };
    r.onstop = async () => {
      done = true;
      release();
      rec.current = null;
      if (!parts.length) { setState(''); return; }
      busy.current = true; setState('busy');
      const blob = new Blob(parts, { type: r.mimeType });
      let t: string | null = null;
      if (STT) try { t = await direct(blob, ext, false); } catch {}
      if (t === null) try { t = (await transcribe(new Uint8Array(await blob.arrayBuffer()), ext)).trim(); } catch {}
      busy.current = false; setState('');
      h.current.onDone(t || '', sendAfter.current);
    };
    try { r.start(STT ? 1000 : undefined); } catch { release(); return; }
    rec.current = r;
    setState('rec');
  };
  const tg = useRef(toggle); tg.current = toggle;
  useEffect(() => {
    const v: Voice = { el: () => ref.current, toggle: s => { tg.current(s); }, recording: () => !!rec.current, primary };
    voices.add(v);
    return () => { voices.delete(v); if (rec.current?.state === 'recording') rec.current.stop(); };
  }, []);
  return { state, toggle };
}


// Hands-free: the mic stays on, every phrase (speech, then 0.8 s of silence) is recognized and sent to the current
// session by itself, so features can be dictated one after another. Replies stay text. Tap the wave again to stop.
// voice mode belongs to the tab it was turned on in: phrases go there whatever tab is open; turning it on in another tab moves it
export const HF = { on: false, heard: '', mode: '' };
// noise, fillers and whisper hallucinations are not sent; a lone word only if it is a real short answer
const OK1 = /^(да|нет|ок|окей|стоп|хватит|давай|хорошо|отлично|понял|работает|нравится|слышу|спасибо|продолжай|готово|верно|согласен|отмена|yes|no|stop)$/i;
function junk(t: string) {
  const w = t.toLowerCase().replace(/[^a-zа-яё0-9\s-]/gi, ' ').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return true;
  if (/субтитр|продолжение следует|dimatorzok|спасибо за просмотр|подписывайтесь|редактор субтитров/i.test(t)) return true;
  if (w.every(x => /^(м+|мм+|э+|а+|о+|у+|хм+|ну|угу|ага|ха+|ах|эх|ой|блин|так|вот)$/.test(x))) return true;
  return w.length === 1 && !OK1.test(w[0]);
}
// Replies in hands-free are read aloud: bloody's local TTS through the MSI tunnel (localhost:8767), else the browser voice.
// The mic ignores sound while a reply plays (no echo loop); speaking a new phrase after it is the next turn.
const TTS = location.origin === 'http://localhost:8787' ? 'http://localhost:8767/v1/tts' : '';
let speaking = 0, hfMode = '';
const sayQ: string[] = [];
let sayBusy = false, cur: HTMLAudioElement | null = null;
const clean = (t: string) => t.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`]*`/g, ' ').replace(/https?:\S+/g, ' ')
  .replace(/^\s*\|.*$/gm, ' ').replace(/[*_#>|]/g, ' ').replace(/\s+/g, ' ').trim();
async function sayNext() {
  if (sayBusy) return;
  const s = sayQ.shift();
  if (!s) { speaking = 0; return; }
  sayBusy = true; speaking = 1;
  try {
    if (TTS) {
      const r = await fetch(TTS, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: s, language: /[а-яё]/i.test(s) ? 'Russian' : 'Auto', wav: true }) });
      if (r.ok && r.status !== 204) {
        const url = URL.createObjectURL(await r.blob());
        await new Promise<void>(res => { cur = new Audio(url); cur.onended = cur.onerror = () => res(); cur.play().catch(() => res()); });
        URL.revokeObjectURL(url);
      }
    } else if ('speechSynthesis' in window) {
      await new Promise<void>(res => { const u = new SpeechSynthesisUtterance(s); u.lang = 'ru-RU'; u.onend = u.onerror = () => res(); speechSynthesis.speak(u); });
    }
  } catch {}
  cur = null; sayBusy = false;
  speaking = sayQ.length ? 1 : performance.now() + 400;  // a short tail so the last word's echo is not heard as speech
  sayNext();
}
const said: string[] = [];   // one reply can come twice (live event and history sync): read it once
function say(text: string) {
  const t = clean(text);
  if (!t || said.includes(t)) return;
  said.push(t); if (said.length > 20) said.shift();
  for (const p of t.match(/[^.!?…]+[.!?…]*/g) || [t]) if (p.trim()) sayQ.push(p.trim());
  sayNext();
}
function hush() { sayQ.length = 0; cur?.pause(); if ('speechSynthesis' in window) speechSynthesis.cancel(); }

let hfStop: (() => void) | null = null;
let hfRequest = 0;
export async function handsFree(on = !HF.on) {
  const request = ++hfRequest, pairing = S.pairing;
  if (!on) { hfStop?.(); return; }
  if (HF.on) { HF.mode = hfMode = S.mode; emit(); return; }
  let stream: MediaStream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { return; }
  if (request !== hfRequest || !pairing || pairing !== S.pairing) { stream.getTracks().forEach(t => t.stop()); return; }
  // the level is measured in the audio thread (ScriptProcessor), not a page timer: works with the window in the background or minimized
  const ctx = new AudioContext(), sp = ctx.createScriptProcessor(2048, 1, 1);
  ctx.createMediaStreamSource(stream).connect(sp); sp.connect(ctx.destination);  // output stays silent
  const step = 2048 / ctx.sampleRate * 1000;
  let r: MediaRecorder | null = null, parts: Blob[] = [], speech = false, quiet = 0, segStart = 0, floor = 0.005, alive = true;
  const begin = () => {
    const segment: Blob[] = parts = []; speech = false; quiet = 0; segStart = performance.now();
    r = new MediaRecorder(stream, MIME ? { mimeType: MIME } : undefined);
    r.ondataavailable = e => { if (e.data.size) segment.push(e.data); };
    r.start();
  };
  // a phrase cut mid-thought (whisper ends it with "...") waits for the next one and goes out joined with it
  const DOTS = /\s*(\.\.\.|…)$/;
  let pend = '', pendTimer = 0;
  const go = (t: string, mode: string) => { if (pairing === S.pairing && !junk(t)) { HF.heard = t; hfMode = mode; emit(); sendText(t, mode); } };
  const push = (t: string, mode: string) => {
    clearTimeout(pendTimer);
    t = [pend.replace(DOTS, ''), t].filter(Boolean).join(' '); pend = '';
    if (alive && DOTS.test(t)) { pend = t; pendTimer = window.setTimeout(() => { const p = pend; pend = ''; go(p.replace(DOTS, ''), mode); }, 4000); return; }
    go(t, mode);
  };
  const cut = (keep: boolean) => {
    const rr = r!, segment = parts, ext = extOf(rr.mimeType), mode = HF.mode;
    rr.onstop = async () => {
      if (pairing !== S.pairing || !keep || !segment.length) return;
      const blob = new Blob(segment, { type: rr.mimeType });
      let t = '';
      if (STT) try { t = await direct(blob, ext, false); } catch {}
      if (!t) try { t = (await transcribe(new Uint8Array(await blob.arrayBuffer()), ext)).trim(); } catch {}
      push(t, mode);
    };
    rr.stop();
    if (alive) begin();
  };
  sp.onaudioprocess = ev => {
    if (!alive) return;
    const buf = ev.inputBuffer.getChannelData(0);
    let e = 0; for (const x of buf) e += x * x;
    const rms = Math.sqrt(e / buf.length);
    if (!speech) floor = floor * 0.95 + Math.min(rms, 0.05) * 0.05;  // adaptive noise floor
    const loud = rms > Math.max(0.012, floor * 3);
    const now = performance.now();
    if (speaking === 1 || speaking > now) { if (!speech) segStart = now; return; }
    if (loud) { if (!speech) clearTimeout(pendTimer); speech = true; quiet = 0; }
    else if (speech) { quiet += step; if (quiet >= 1200) cut(true); }
    if (speech && now - segStart > 60e3) cut(true);         // one phrase at most a minute
    else if (!speech && now - segStart > 8e3) cut(false);   // drop long silence, keep the buffer small
  };
  try { begin(); } catch {
    sp.disconnect(); ctx.close(); stream.getTracks().forEach(t => t.stop()); return;
  }
  HF.on = true; HF.heard = ''; HF.mode = hfMode = S.mode; emit();
  replyHook.fn = (m, text) => { if (m === hfMode) say(text); };
  hfStop = () => {
    if (pairing !== S.pairing) clearTimeout(pendTimer);
    alive = false; sp.onaudioprocess = null; sp.disconnect();
    if (r && r.state !== 'inactive') cut(speech);
    stream.getTracks().forEach(t => t.stop()); ctx.close();
    HF.on = false; hfStop = null; replyHook.fn = null; hush(); emit();
  };
}
