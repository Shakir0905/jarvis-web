// Header over a scrolled chat: node tools/header-shots.mjs <tag> (needs `vite preview --port 4317`), writes shots/header/<tag>-*.png
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';

const npx = homedir() + '/.npm/_npx';
const dir = readdirSync(npx).find(d => { try { createRequire(`${npx}/${d}/`).resolve('playwright-core'); return true; } catch { return false; } });
const { chromium } = createRequire(`${npx}/${dir}/`)('playwright-core');

const tag = process.argv[2] || 'now';
const line = (i) => i % 3 ? `${i}. Спросить у Влада, где лежат калибровки камер полки и кто их обновлял последним; сверить с hands3d/calib_check и прогоном на свежих кадрах.`
  : `Сводка ${i}: детектор рук на полке держит 0.91 mAP, ложные срабатывания в основном у края стеллажа.`;
const chat = [];
for (let i = 1; i <= 40; i++) chat.push({ id: 'm' + i, mine: i % 4 === 0, text: i % 4 ? [line(i), line(i + 1), line(i + 2)].join('\n\n') : 'Проверь ещё раз и скажи, что осталось' });
const seed = {
  'jw.pairing': { server: 'https://example.invalid', topic: 'test', key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' },
  'jw.sessions': [['rvs', 'KSO Guard'], ['yasner', 'Yasner'], ['shelf', 'Shelf'], ['jobs', 'Jobs'], ['bot', 'Jarvis']].map(([mode, label]) => ({ mode, label })),
  'jw.lastSession': 'shelf',
  'jw.claudeEfforts': { shelf: 'high' },
  'jw.chat.shelf': chat,
};

const browser = await chromium.launch({ executablePath: homedir() + '/.cache/ms-playwright/chromium-1243/chrome-linux64/chrome' });
for (const [name, opts] of [['desktop', { viewport: { width: 1920, height: 1080 } }],
  ['iphone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }]]) {
  const page = await browser.newPage(opts);
  await page.addInitScript(s => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, JSON.stringify(v)); }, seed);
  await page.goto('http://localhost:4317/jarvis-web/');
  await page.waitForSelector('#chat .msg');
  await page.waitForTimeout(600);
  // scroll so message text sits right under the header row (SCROLL0=1: the very top of the chat)
  await page.evaluate(top => { const c = document.getElementById('chat'); c.scrollTop = top ? 0 : c.scrollHeight / 2 + 7; }, !!process.env.SCROLL0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `shots/header/${tag}-${name}.png` });
  await page.screenshot({ path: `shots/header/${tag}-${name}-top.png`, clip: { x: 0, y: 0, width: opts.viewport.width, height: 140 } });
  await page.close();
}
await browser.close();
