// AES-256-GCM over raw deflate JSON, same as Shared/Relay.swift and core/golos.py
export const enc = new TextEncoder(), dec = new TextDecoder();

export function b64e(u8: Uint8Array) {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, Array.from(u8.subarray(i, i + 0x8000)));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64d(s: string) {
  s = s.trim().replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const b = atob(s), u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
export const through = async (u8: Uint8Array, stream: GenericTransformStream) =>
  new Uint8Array(await new Response(new Blob([u8 as BlobPart]).stream().pipeThrough(stream as TransformStream)).arrayBuffer());
export const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');

export class Box {
  key!: CryptoKey;
  static async make(key: string) {
    const b = new Box();
    b.key = await crypto.subtle.importKey('raw', b64d(key) as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt']);
    return b;
  }
  async encrypt(u8: Uint8Array) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, u8 as BufferSource));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv); out.set(ct, 12);
    return out;
  }
  // aad: binding of a bot attachment to its request (jobs:<id>, docs:<id>)
  async decrypt(u8: Uint8Array, aad?: Uint8Array) {
    const alg: AesGcmParams = { name: 'AES-GCM', iv: u8.subarray(0, 12) as BufferSource };
    if (aad) alg.additionalData = aad as BufferSource;
    return new Uint8Array(await crypto.subtle.decrypt(alg, this.key, u8.subarray(12) as BufferSource));
  }
  async seal(obj: unknown) {
    return b64e(await this.encrypt(await through(enc.encode(JSON.stringify(obj)), new CompressionStream('deflate-raw'))));
  }
  async open(s: string) {
    return JSON.parse(dec.decode(await through(await this.decrypt(b64d(s)), new DecompressionStream('deflate-raw'))));
  }
  async inflate(u8: Uint8Array) {
    return JSON.parse(dec.decode(await through(await this.decrypt(u8), new DecompressionStream('deflate-raw'))));
  }
}

export type Pairing = { server: string; topic: string; key: string };
export function parsePairing(s: string): Pairing | null {
  const t = (s || '').trim();
  if (!t.startsWith('golos:')) return null;
  const p = t.slice(6).split('|');
  if (p.length !== 3) return null;
  try {
    const u = new URL(p[0]);
    if (!/^https?:$/.test(u.protocol) || !/^[A-Za-z0-9_-]+$/.test(p[1]) || b64d(p[2]).length !== 32) return null;
  } catch { return null; }
  return { server: p[0], topic: p[1], key: p[2] };
}
