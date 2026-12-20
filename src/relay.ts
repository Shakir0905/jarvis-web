// Phone/web -> <topic>-up, bot -> <topic>-dn over ntfy; a second ntfy host is the fallback.
import { Box, enc, type Pairing } from './crypto';
import { LS, sleep } from './ls';

const LIMIT = 3900;
const FALLBACK_TYPES = new Set(['reply', 'reply_options', 'reply_recovery', 'history', 'effort', 'reply_draft', 'wf_data']);
export type Ev = Record<string, any>;

export class Relay {
  base: string;
  fallbackBase: string;
  ctrl = new AbortController();
  pausedUntil = 0;
  ws: WebSocket | null = null;
  wsUrl = LS.get<string>('directURL', '');
  seen = new Set<string>();
  constructor(public pairing: Pairing, public box: Box, public onEvent: (e: Ev) => void, public onOnline: (on: boolean) => void) {
    this.base = pairing.server.replace(/\/+$/, '') + '/' + pairing.topic;
    const host = new URL(pairing.server).host;
    this.fallbackBase = `https://${host === 'ntfy.sh' ? 'ntfy.envs.net' : 'ntfy.sh'}/${pairing.topic}`;
  }
  start() { this.listen(this.base, false); this.listen(this.fallbackBase, true); this.direct(); }
  stop() { this.ctrl.abort(); this.ws?.close(); }

  // same sealed bodies straight from bloody over wss; ntfy is only the fallback
  setDirect(url: string) {
    if (!url || url === this.wsUrl) return;
    this.wsUrl = url; LS.set('directURL', url);
    this.ws?.close(); this.ws = null; this.direct();
  }
  // replies to a request go to the open direct sockets; ntfy is often throttled, so wait for ours first
  async directReady(ms = 10e3) {
    for (const end = Date.now() + ms; this.wsUrl && this.ws?.readyState !== WebSocket.OPEN && Date.now() < end;) await sleep(200);
  }
  direct(delay = 1) {
    if (!this.wsUrl || this.ws || this.ctrl.signal.aborted) return;
    const ws = new WebSocket(this.wsUrl);
    this.ws = ws;
    let opened = false;
    ws.onopen = () => { opened = true; delay = 1; this.onOnline(true); };
    ws.onmessage = e => { if (typeof e.data === 'string') this.deliver(e.data, false); };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      const next = opened ? 1 : Math.min(delay * 2, 60);
      if (!this.ctrl.signal.aborted) setTimeout(() => this.direct(next), next * 1000);
    };
  }
  async deliver(body: string, fallback: boolean) {
    if (this.seen.has(body)) return;
    this.seen.add(body);
    if (this.seen.size > 500) this.seen.delete(this.seen.values().next().value as string);
    try {
      const o = await this.box.open(body);
      if (!fallback || FALLBACK_TYPES.has(o.type)) this.onEvent(o);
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
        if (!fallback && !this.ws) this.onOnline(true);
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
            LS.set(ck, { id: ev.id, at: Date.now() });
          }
        }
      } catch {
        if (this.ctrl.signal.aborted) return;
      }
      if (!fallback && this.ws?.readyState !== WebSocket.OPEN) this.onOnline(false);
      await sleep(pause * 1000);
      pause = Math.min(pause * 2, fallback ? 60 : 15);
    }
  }

  async publish(obj: Ev, attachment: Uint8Array | null, base = this.base) {
    let body = await this.box.seal(obj);
    let att = attachment ? await this.box.encrypt(attachment) : null;
    if (!att && body.length > LIMIT) {
      att = await this.box.encrypt(enc.encode(body));
      body = await this.box.seal({ type: 'sealed_request', id: obj.id });
    }
    if (!att && base === this.base && this.ws?.readyState === WebSocket.OPEN) {
      try { this.ws.send(body); return true; } catch {}
    }
    // plain text body = simple CORS request (no preflight, half the ntfy rate budget); attachments need headers
    const init: RequestInit = att ? { method: 'PUT', headers: { 'X-Message': body, Filename: 'v.bin' }, body: att as BodyInit }
      : { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body };
    init.cache = 'no-store';
    try {
      const r = await fetch(base + '-up', init);
      // the relay host shares this quota with the bot when the browser runs on bloody: back off hard
      if (r.status === 429) this.pausedUntil = Date.now() + 30e3;
      if (!r.ok) return false;
      return (await r.json()).message === body;
    } catch { return false; }
  }

  // Returns the request id once ntfy accepted it (or null).
  async send(type: string, fields: Ev = {}, { attachment = null as Uint8Array | null, durable = false, id = crypto.randomUUID().toUpperCase() } = {}) {
    const obj: Ev = { ...fields, v: 1, id, type, ts: Math.floor(Date.now() / 1000) };
    if (durable) obj.durable = true;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (this.pausedUntil > Date.now()) await sleep(this.pausedUntil - Date.now());
      if (await this.publish(obj, attachment)) return id;
      if (attempt === 1 && await this.publish(obj, attachment, this.fallbackBase)) return id;
      await sleep(1500 * (attempt + 1));
    }
    return null;
  }
}
