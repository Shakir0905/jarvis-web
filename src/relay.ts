// Phone/web -> <topic>-up, bot -> <topic>-dn over ntfy; a second ntfy host is the fallback.
import { Box, enc, type Pairing } from './crypto';
import { LS, sleep } from './ls';

const LIMIT = 3900;
const FALLBACK_TYPES = new Set(['reply', 'reply_options', 'reply_recovery', 'history', 'effort', 'reply_draft', 'wf_data']);
export type Ev = Record<string, any>;
// the local copy on MSI reaches bloody through an ssh tunnel (localhost:8792, fast) instead of the slow tailnet relay
const TUNNEL = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
export function viaTunnel(url: string) {
  return TUNNEL ? url.replace(/^(https|wss):\/\/[^/]+\/jarvis-music(?=\/)/, (_, p) => (p === 'wss' ? 'ws' : 'http') + '://127.0.0.1:8792') : url;
}

export class Relay {
  base: string;
  fallbackBase: string;
  ctrl = new AbortController();
  pausedUntil = 0;
  ws: WebSocket | null = null;
  wsUrl = LS.get<string>('directURL', '');
  private streaming = false;
  private reconnectTimer = 0;
  seen = new Set<string>();
  constructor(public pairing: Pairing, public box: Box, public onEvent: (e: Ev) => void, public onOnline: (on: boolean) => void) {
    this.base = pairing.server.replace(/\/+$/, '') + '/' + pairing.topic;
    const host = new URL(pairing.server).host;
    this.fallbackBase = `https://${host === 'ntfy.sh' ? 'ntfy.envs.net' : 'ntfy.sh'}/${pairing.topic}`;
  }
  start() { this.listen(this.base, false); this.listen(this.fallbackBase, true); this.direct(); }
  stop() { this.ctrl.abort(); clearTimeout(this.reconnectTimer); this.ws?.close(); this.ws = null; }

  // same sealed bodies straight from bloody over wss; ntfy is only the fallback
  setDirect(url: string) {
    if (!url || url === this.wsUrl) return;
    this.wsUrl = url; LS.set('directURL', url);
    clearTimeout(this.reconnectTimer);
    this.ws?.close(); this.ws = null; this.onOnline(this.streaming); this.direct();
  }
  // replies to a request go to the open direct sockets; ntfy is often throttled, so wait for ours first
  async directReady(ms = 10e3) {
    for (const end = Date.now() + ms; !this.ctrl.signal.aborted && this.wsUrl && this.ws?.readyState !== WebSocket.OPEN && Date.now() < end;) await sleep(200);
  }
  direct(delay = 1) {
    if (!this.wsUrl || this.ws || this.ctrl.signal.aborted) return;
    let ws: WebSocket;
    try { ws = new WebSocket(viaTunnel(this.wsUrl)); } catch { return; }
    this.ws = ws;
    let opened = false;
    ws.onopen = () => { if (this.ws !== ws) return; opened = true; delay = 1; this.onOnline(true); };
    ws.onmessage = e => { if (this.ws === ws && typeof e.data === 'string') this.deliver(e.data, false); };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.onOnline(this.streaming);
      const next = opened ? 1 : Math.min(delay * 2, 60);
      if (!this.ctrl.signal.aborted) this.reconnectTimer = window.setTimeout(() => this.direct(next), next * 1000);
    };
  }
  // bloody's own upload endpoint next to the direct socket (wss://…/chat -> https://…/up), '' when unknown
  directUp() {
    return this.wsUrl ? viaTunnel(this.wsUrl.replace(/^wss:/, 'https:').replace(/\/chat$/, '/up')) : '';
  }
  async deliver(body: string, fallback: boolean) {
    if (this.seen.has(body)) return;

    try {
      const o = await this.box.open(body);
      if (this.ctrl.signal.aborted || this.seen.has(body) || (fallback && !FALLBACK_TYPES.has(o.type))) return;
      this.seen.add(body);
      if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value as string);
      this.onEvent(o);
    } catch {}
  }

  async listen(base: string, fallback: boolean) {
    const ck = 'cursor.' + base;
    let pause = 1;
    while (!this.ctrl.signal.aborted) {
      const cur = LS.get<{ id: string; at: number } | null>(ck, null);
      const since = cur && Date.now() - cur.at < 30 * 60e3 ? cur.id : '10m';
      try {
        const r = await fetch(`${base}-dn/json?since=${encodeURIComponent(since)}`, { signal: this.ctrl.signal, cache: 'no-store' });
        if (r.status === 429) pause = Math.max(pause, 30);
        if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
        if (this.ctrl.signal.aborted) return;
        if (!fallback) { this.streaming = true; this.onOnline(true); }
        pause = 1;
        const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
        let buf = '';
        for (;;) {
          const { value, done } = await rd.read();
          if (done) break;
          buf += value;
          let i;
          while ((i = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, i);
            buf = buf.slice(i + 1);
            let ev;
            try { ev = JSON.parse(line); } catch { continue; }
            if (ev.event !== 'message') continue;
            await this.deliver(ev.message, fallback);
            if (this.ctrl.signal.aborted) return;
            LS.set(ck, { id: ev.id, at: Date.now() });
          }
        }
      } catch {
        if (this.ctrl.signal.aborted) return;
      }
      if (this.ctrl.signal.aborted) return;
      if (!fallback) { this.streaming = false; this.onOnline(this.ws?.readyState === WebSocket.OPEN); }
      await sleep(pause * 1000);
      pause = Math.min(pause * 2, fallback ? 60 : 15);
    }
  }

  async publish(obj: Ev, attachment: Uint8Array | null, base = this.base) {
    if (this.ctrl.signal.aborted) return false;
    let body = await this.box.seal(obj);
    let att = attachment ? await this.box.encrypt(attachment) : null;
    if (!att && body.length > LIMIT) {
      att = await this.box.encrypt(enc.encode(body));
      body = await this.box.seal({ type: 'sealed_request', id: obj.id });
    }
    if (this.ctrl.signal.aborted) return false;
    if (!att && base === this.base && this.ws?.readyState === WebSocket.OPEN) {
      try { this.ws.send(body); return true; } catch {}
    }
    // an attachment goes straight to bloody first: ntfy attachments run into its quotas and photos never arrived
    const up = att && base === this.base ? this.directUp() : '';
    if (up) {
      try {
        const r = await fetch(up, { method: 'PUT', headers: { 'X-Message': body, Filename: 'v.bin' }, body: att as BodyInit, signal: this.ctrl.signal, cache: 'no-store' });
        if (r.ok && (await r.json()).message === body) return true;
      } catch {}
      if (this.ctrl.signal.aborted) return false;
    }
    // plain text body = simple CORS request (no preflight, half the ntfy rate budget); attachments need headers
    const init: RequestInit = att ? { method: 'PUT', headers: { 'X-Message': body, Filename: 'v.bin' }, body: att as BodyInit }
      : { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body };
    init.signal = this.ctrl.signal;
    init.cache = 'no-store';
    try {
      const r = await fetch(base + '-up', init);
      // the relay host shares this quota with the bot when the browser runs on bloody: back off hard
      if (r.status === 429) this.pausedUntil = Date.now() + 30e3;
      if (!r.ok) return false;
      return (await r.json()).message === body;
    } catch { return false; }
  }

  // A photo goes up while its caption is typed (bloody's /up, else an ntfy topic the bot never reads); returns the
  // attachment URL the `photo` request then names. XHR for upload progress.
  async upload(data: Uint8Array, onProgress?: (k: number) => void) {
    const att = await this.box.encrypt(data);
    const up = this.directUp();
    for (const target of [...(up ? [up] : []), this.base + '-att', this.fallbackBase + '-att']) {
      if (this.ctrl.signal.aborted) return null;
      const url = await new Promise<string | null>(done => {
        const x = new XMLHttpRequest();
        x.open('PUT', target);
        x.setRequestHeader('Filename', 'v.bin');
        x.responseType = 'json';
        x.timeout = 120e3;
        if (onProgress) x.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        x.onload = () => {
          const u = x.status === 200 ? x.response?.attachment?.url : null;
          done(typeof u === 'string' && u.startsWith('https://') ? u : null);
        };
        x.onerror = x.ontimeout = x.onabort = () => done(null);
        this.ctrl.signal.addEventListener('abort', () => x.abort(), { once: true });
        x.send(new Blob([att as BlobPart]));
      });
      if (url) return url;
    }
    return null;
  }

  // Returns the request id once ntfy accepted it (or null).
  async send(type: string, fields: Ev = {}, { attachment = null as Uint8Array | null, durable = false, id = crypto.randomUUID().toUpperCase() } = {}) {
    const obj: Ev = { ...fields, v: 1, id, type, ts: Math.floor(Date.now() / 1000) };
    if (durable) obj.durable = true;
    for (let attempt = 0; attempt < 4 && !this.ctrl.signal.aborted; attempt++) {
      if (this.pausedUntil > Date.now()) await sleep(this.pausedUntil - Date.now());
      if (await this.publish(obj, attachment)) return id;
      if (attempt === 1 && await this.publish(obj, attachment, this.fallbackBase)) return id;
      await sleep(1500 * (attempt + 1));
    }
    return null;
  }
}
