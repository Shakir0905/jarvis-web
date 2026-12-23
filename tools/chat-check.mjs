// Offline regression checks for the browser store and message markup. Run with node tools/chat-check.mjs.
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const events = new EventTarget();
Object.assign(globalThis, {
  React, window: globalThis, location: { origin: '' }, addEventListener() {},
  document: Object.assign(events, { hidden: true }),
  localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
  fetch: async () => new Promise(() => {}),
  WebSocket: class { static OPEN = 1; close() {} },
});

try {
  const intervals = [], realInterval = globalThis.setInterval;
  globalThis.setInterval = fn => intervals.push(fn);
  const store = await server.ssrLoadModule('/src/store.ts');
  globalThis.setInterval = realInterval;
  const { S, connect, chat, unpair } = store;
  const { Box } = await server.ssrLoadModule('/src/crypto.ts');
  Box.make = async () => ({ open: async body => JSON.parse(body) });
  S.pairing = { key: 'test', server: 'https://example.invalid', topic: 'test' };

  // A delayed correction finishes during reconnect, after a tab and quote change.
  S.quotes.other = 'new quote';
  await store.sendText('test', 'other', { quote: 'previous quote' });
  assert.equal(S.mode, 'bot');
  assert.equal(S.quotes.other, 'new quote');
  const queued = chat('other').pop();
  assert.equal(queued.text, '> previous quote\n\ntest');
  assert.equal(S.waiting[queued.id].tries, 0);
  await Promise.all([connect(), connect()]);
  const relay = store.relay, sent = [];
  relay.send = async (type, fields, options) => { sent.push({ type, fields, options }); return 'test'; };
  relay.onOnline(true);
  relay.onOnline(true);
  assert.equal(sent.filter(s => s.options?.id === queued.id).length, 1);
  assert.equal(sent.filter(s => s.type === 'hello').length, 1);
  relay.onOnline(false);
  relay.onOnline(true);
  assert.equal(sent.filter(s => s.type === 'hello').length, 2);

  const event = (type, re, extra = {}) => relay.deliver(JSON.stringify({ type, re, mode: 'other', ...extra }), false);
  S.waiting.x = { mode: 'other', text: 'Hi', acked: false, at: Date.now(), tries: 1 };
  await event('reply_options', 'x', { text: JSON.stringify([{ title: 'Yes', reply: 'Yes' }]) });
  await event('reply_draft', 'x', { text: 'partial', revision: 1 });
  assert.ok(S.drafts.x);
  await event('reply', 'x', { text: 'Done' });
  assert.ok(!S.drafts.x && !S.waiting.x && S.unread.other);
  assert.equal(chat('other')[0].options[0].title, 'Yes');
  delete S.unread.other;
  await event('reply_draft', 'x', { text: 'late', revision: 2 });
  await event('reply', 'x', { text: 'Done', batch: 'duplicate' });
  assert.ok(!S.drafts.x && !S.unread.other);
  await event('reply_draft', 'y', { text: 'partial' });
  await event('stopped', 'y');
  assert.ok(!S.drafts.y);

  const items = [
    { mine: true, text: 'Photo', photo: 'a', id: 'a' },
    { mine: false, text: 'ok', id: 'b' },
    { mine: true, text: 'Photo', photo: 'c', id: 'c' },
  ];
  chat('test').push(...items);
  await event('history', 'sync-1', { mode: 'test', text: JSON.stringify(items) });
  assert.deepEqual(chat('test').map(i => i.photo), ['a', undefined, 'c']);

  const state = JSON.stringify({ type: 'state', engine: 'test' });
  await relay.deliver(state, true);
  assert.notEqual(S.engine, 'test');
  await relay.deliver(state, false);
  assert.equal(S.engine, 'test');

  const { Chat } = await server.ssrLoadModule('/src/components/Chat.tsx');
  const render = text => {
    chat(S.mode).splice(0, Infinity, { mine: false, id: 'item', text });
    return renderToStaticMarkup(React.createElement(Chat));
  };
  const choices = render('Which?\n1. A\n\n2. B');
  assert.equal((choices.match(/>A</g) || []).length, 1);
  assert.ok(choices.includes('class="olist"'));
  const code = render('Which?\n~~~\n1. A\n2. B\n~~~');
  assert.ok(code.includes('<pre>1. A') && !code.includes('class="olist"'));
  assert.ok(render('a | b\n--- | ---\nfoo | bar').includes('<td>bar</td>'));
  assert.ok(render('- outer\n  - inner').includes('outer<div class="li">inner'));
  const media = render('[html](/home/test.html) [pdf](/home/test.pdf) [image](/home/test.png) [video](/home/test.mp4)');
  for (const cls of ['lhtml', 'lfile', 'limg', 'lvid']) assert.ok(media.includes('class="' + cls + '"'));
  const files = render("лежит здесь:\n[DEFENSE.md](/home/test/DEFENSE.md)");
  assert.ok(files.includes('class="lfile" data-p="/home/test/DEFENSE.md" href="#">DEFENSE.md</a>'));
  assert.ok(render("(/home/test/main.ts),").includes('data-p="/home/test/main.ts"'));
  assert.ok(render("`/home/test/a b.txt`").includes('data-p="/home/test/a b.txt"'));
  assert.ok(!render("DEFENSE.md").includes("lfile"));
  assert.ok(!render("~~~\n/home/test/main.ts\n~~~").includes("lfile"));

  // Missed delivery pushes during a short suspension and while another tab stays open.
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  const tick = ms => { now += ms; intervals.forEach(fn => fn()); };
  const requests = () => sent.filter(s => s.type === 'today').length;
  const before = requests();
  const delivery = { home: 'korzina', id: 'korzina-delivery', value: 'On the way' };
  const cards = (revision, list) => event('today', 'cards-' + revision, { revision, text: JSON.stringify(list) });
  await cards(1, [{ ...delivery, eta: now / 1000 + 30 }]);
  document.dispatchEvent(new Event('visibilitychange'));
  tick(45000);
  assert.equal(requests(), before);
  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(requests(), before + 1);
  tick(5000);
  assert.equal(requests(), before + 1);
  tick(55000);
  assert.equal(requests(), before + 2);
  S.mode = 'korzina';
  assert.match(render('test'), /ETA passed/);
  await cards(2, [{ ...delivery, value: 'Delivered' }]);
  assert.match(render('test'), /Delivered/);
  tick(300000);
  assert.equal(requests(), before + 3);
  await cards(3, []);
  tick(300000);
  assert.equal(requests(), before + 3);
  assert.doesNotMatch(render('test'), /Delivered|ETA passed/);
  Date.now = realNow;

  const late = event('reply', 'z', { text: 'late' });
  unpair();
  await late;
  assert.equal(chat('other').length, 1);
  assert.ok(!S.online && !store.relay);
  console.log('Chat rendering and relay checks passed');
} finally {
  await server.close();
}
// The browser store registers page-lifetime polling timers.
process.exit(0);
