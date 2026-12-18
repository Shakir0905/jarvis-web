// Wrong-layout fix checks: node tools/layout-check.ts (npm test)
import { fix } from '../src/layout.ts';

const cases: [string, string][] = [
  ['ghbdtn rfr ltkf', 'привет как дела'],
  // as typed: "wytnhe yfdht[e" has swapped letters ("цнетру навреху"), typos are not corrected
  ['bvz drkflrb gj wytnhe yfdht[e', 'имя вкладки по цнетру навреху'],
  ['bvz drkflrb gj wtynhe yfdth[e', 'имя вкладки по центру наверху'],
  // the layout part only; "о й еж" / "то" are typos, left as typed
  ['он в о й еж сети nj nj ;t dfqafq', 'он в о й еж сети то то же вайфай'],
  ['Ghbdtn? rfr ltkf&', 'Привет, как дела?'],
  ["'nj ,eltn hf,jnfnm", 'это будет работать'],
  ['z ltkf.', 'я делаю'],
  ['ghbdtn rfr ltkf/ xnj ltkftim', 'привет как дела. что делаешь'],
  ['сделай deploy и commit', 'сделай deploy и commit'],
  ['Tech Lead, CV и LLM', 'Tech Lead, CV и LLM'],
  ['ghjdthm Tech Lead d CV', 'проверь Tech Lead в CV'],
  ['npm run build', 'npm run build'],
  ['fix the bug in Composer.tsx', 'fix the bug in Composer.tsx'],
  ['lets check how deploy works tomorrow', 'lets check how deploy works tomorrow'],
  ['/model sonnet', '/model sonnet'],
  ['открой https://github.com/foo/bar', 'открой https://github.com/foo/bar'],
  ['запусти `npm run dev` gjnjv', 'запусти `npm run dev` потом'],
  ['~/PROJECTS/jarvis-web src/layout.ts', '~/PROJECTS/jarvis-web src/layout.ts'],
  // sent from Telegram / iPhone, fixed in the chat bubble; typos kept as typed ("преред", "отпаврки", "исчправлять")
  ['ghthtl b gjckt jngfdhrb nj;t vj;yj bcxghfdkznm', 'преред и после отпаврки тоже можно исчправлять'],
  ['gthtl b gjckt jnghfdrb nj;t vj;yj bcghfdkznm', 'перед и после отправки тоже можно исправлять'],
  ['ok', 'ok'],
  ['asdf', 'asdf'],
];
let bad = 0;
for (const [input, want] of cases) {
  const got = fix(input);
  if (got !== want) { bad++; console.log(`FAIL  ${input}\n  got  ${got}\n  want ${want}`); }
}
console.log(bad ? `${bad} of ${cases.length} failed` : `all ${cases.length} passed`);
process.exit(bad ? 1 : 0);
