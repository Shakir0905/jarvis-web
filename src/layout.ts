// Wrong keyboard layout: text typed on the English layout that is really Russian ("ghbdtn" -> "привет").
// Key positions map both ways; detection compares common-bigram and common-word scores of both readings.
const EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,./`QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?~@#$^&";
const RU = 'йцукенгшщзхъфывапролджэячсмитьбю.ёЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,Ё"№;:?';
const toRu = new Map([...EN].map((c, i) => [c, RU[i]]));
const toEn = new Map([...RU].map((c, i) => [c, EN[i]]));
const conv = (s: string, m: Map<string, string>) => [...s].map(c => m.get(c) ?? c).join('');

const RU_BI = new Set(('ст но то на ен ов ни ра во ко по ал ре ли ер от пр ет ос не ан ор го ак ла ка ть ро ва ле ол ит де ог ри ве ом ин те ел ' +
  'та за ес да ой ий из ат сл ми ки ск об ам ем ым мо ее ви ди ны ег ил ей ас ма ше ло ня ча вы ры же сь бы ые че ду лы ля ту ги ну ую ру ' +
  'ши вс ед им уж ад би бо ик ез ив ще ия ие кт ик ае ая ах ба бе бл бр ва вл вн во вр вс вт ге гл гр да дв ди дн до др ду ед ей ем ен ет ех ещ ' +
  'жа жд же жи жн за зд зн зо иб ив ид иж из ий ик ил им ин ир ис ит их иш йт ка ке кл ко кр ку ла ле ли лн ло лу ль лю ля ме мн мо му мы мя ' +
  'на нд не ни но нт ну ны нь ня об ов ог од ое ож оз ой ок ол ом он оп ор ос от ох оч ош па пе пи пл по пр пу ра ре ри ро ру ры рь ря са св ' +
  'се си ск сл см сн со сп ср ст су сы сь ся та тв те ти то тр ту ты ть тя уд уж ук ул ум ун ур ус ут уч фо ха хо це чи чн чт ша ши ще ыв ' +
  'ые ым ых ьк ьн ьс ют юд яв яз ял ям яс ят эт чк чу ую юс шк ощ мм ьш ву бя еб зв юб ющ щи ач ыл ыт шл шн шо жу ца ци ье ью лу уш ай ой ей уй').split(' '));
const EN_BI = new Set(('th he in er an re on at en nd ti es or te of ed is it al ar st to nt ng se ha as ou io le ve co me de hi ri ro ic ne ea ' +
  'ra ce li ch ll be ma si om ur ca el ta la ns di fo ho pe ec pr no ct us ac ot il tr ly nc et ut ss so rs un lo wa ge ie wh ee wi em ad ol ' +
  'rt po we na ul ni ts mo ow pa im mi ai sh ir su id os iv ia am fi ci vi pl ig tu ev ld ry mp fe bl ab gh ty op wo sa ay ex ke fr oo av ag ' +
  'if ap gr od bo sp rd do uc bu ei ov by rm ep tt oc fa ef cu rn sc gi da yo cr cl du ga qu ue ff ba ey ls va um pp ua up lu go ht ru ug ' +
  'ds lt pi rc rr eg au ck ew mu br bi pt ak pu ui rg ib tl ny ki rk ys ob mm fu ph og ms ye ud mb ip ub oi rl gu dr hr cc tw ft wn nu af ' +
  'hu nn eo vo rv nf xp gn sm fl iz ok my gl aw ju oa sy sl ps jo lf je nk kn gs dy hy ze ks xt ik dd cy sk xi oy ws wr').split(' '));
const RU_W = new Set(('и в не на я что он с как а то это все она так его но да ты к у же вы за бы по только ее мне было вот от меня еще нет о из ' +
  'ему теперь когда даже ну ли если уже или ни быть был до вас опять вам ведь там потом себя ничего может они тут где есть надо для мы ' +
  'тебя их чем была сам без чего раз тоже себе под будет тогда кто этот того потому какой здесь один мой чтобы сейчас можно при после ' +
  'больше через эти нас про много хорошо этой лучше нельзя всегда конечно привет дела спасибо пожалуйста давай сделай нужно проверь ' +
  'посмотри работает почему сколько сегодня завтра ок ладно тебя зовут слушай').split(' '));
const EN_W = new Set(('the be to of and a in that have i it for not on with he as you do at this but his by from they we say her she or an will ' +
  'my one all would there their what so up out if about who get which go me when make can like time no just him know take people into year ' +
  'your good some could them see other than then now look only come its over think also back after use two how our work first well way even ' +
  'new want because any these give day most us is are was were has had did does been am hi hello hey ok yes thanks please let run build test ' +
  'fix check git npm cd ls sudo where why should here more need still yet very much really sure right').split(' '));

// share of letters in known words or common bigrams (0..1), and share of words that are common words
function score(text: string, bi: Set<string>, words: Set<string>, letters: RegExp) {
  let total = 0, good = 0, n = 0, common = 0;
  for (const w of text.toLowerCase().split(letters).filter(Boolean)) {
    n++;
    if (words.has(w)) { common++; good += w.length; total += w.length; continue; }
    if (w.length < 2) continue;
    let g = 0;
    for (let i = 0; i < w.length - 1; i++) if (bi.has(w.slice(i, i + 2))) g++;
    good += (g / (w.length - 1)) * w.length; total += w.length;
  }
  return { s: total ? good / total : 0, common: n ? common / n : 0 };
}

// Russian reading of a Latin-only text, or null when it is (or may be) real English, a command, a URL or code.
export function detect(text: string): string | null {
  const t = text.trim();
  if (!/^[A-Za-z\s[\];',./`?&!-]+$/.test(t) || (t.match(/[A-Za-z]/g) || []).length < 3) return null;
  if (/^[/!]|\/\S|www\.|(^|\s)-/.test(t)) return null;
  const ru = conv(text, toRu);
  const r = score(ru, RU_BI, RU_W, /[^а-яё]+/), e = score(t, EN_BI, EN_W, /[^a-z]+/);
  const known = ru.toLowerCase().split(/[^а-яё]+/).filter(Boolean).every(w => RU_W.has(w));
  if (e.common >= 0.34 || r.s < 0.6 || r.s - e.s < (known ? 0.1 : 0.3)) return null;
  if (t.replace(/[^A-Za-z]/g, '').length < 5 && !known) return null;  // short: only well-known words
  return ru;
}

// Double Shift: the whole text to the other layout (the dominating alphabet decides the direction).
export function toggle(text: string) {
  const cyr = (text.match(/[а-яё]/gi) || []).length, lat = (text.match(/[a-z]/gi) || []).length;
  return conv(text, cyr > lat ? toEn : toRu);
}
