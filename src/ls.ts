// localStorage under the 'jw.' prefix (same keys as the vanilla app, so pairing and chats survive the port)
export const LS = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem('jw.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem('jw.' + k, JSON.stringify(v)); } catch {} },
  del(k: string) { localStorage.removeItem('jw.' + k); },
};
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
