import { useEffect, useRef, useState } from 'react';
import { FOOD, S, escHooks, foodAct, sendText, startFryer } from '../store';
import { Icon, SFicon } from './Icon';
import { LS } from '../ls';

// Food tab as an app screen, same as the iPhone app (voice-ios App/FoodHome.swift): icon tiles on the home page,
// each opens its own page (back arrow or Esc returns). Data: the korzina cards (korzina-food / -orders / -delivery);
// actions are relay calls (food, fryer) or chat asks to the korzina session.
type Page = { p: 'home' | 'cook' | 'fryer' | 'orders' | 'delivery' | 'cart' | 'nutrition' } | { p: 'dish'; id: string };

const PROGRAMS: [string, string][] = [['Chicken', 'bird'], ['Steak', 'flame'], ['Fish', 'fish'], ['Fries', 'fries'],
  ['Bread', 'bread'], ['Porridge', 'cup'], ['Defrost', 'snow']];
// Tap + confirm = consent to this order (CLAUDE.md exception 17.12): the session checks out with the saved card
const STANDARD_ORDER = 'Стандартный заказ: собери корзину 5ka по shops/5ka_standard.tsv ' +
  '(вода, геркулес, овощи, фрукты, масло сливочное, яйца, курица Латифа халяль, халяль мясо). ' +
  'Только наполни корзину и покажи итог, оплату подтверждаю я.';
const CART: [string, string, string][] = [['Show 5ka cart', 'покажи корзину 5ka: состав и итог', 'list'],
  ['Compare shops', 'сравни мою корзину 5ka с другими магазинами', 'swap'],
  ['Suggest a basket', 'собери мне корзину на неделю под мой рацион, не оформляй', 'wand']];
const NUTRITION: [string, string, string][] = [['Week report', 'отчёт по питанию за неделю коротко', 'calendar'],
  ['What am I missing', 'чего мне не хватает в питании и что докупить', 'alert'],
  ['Spending', 'сколько я потратил на продукты за месяц', 'coin']];
const FEEDBACK = [['Perfect', 'ok'], ['Too dry', 'dry'], ['Underdone', 'raw']];

const ask = (text: string) => sendText(text, FOOD);
const buyAsk = (d: any) => `Готовим ${d.name || d.id} (dish:${d.id}): сверь продукты [${(d.need || []).join(', ')}] ` +
  'с тем, что есть дома, недостающее положи в корзину 5ka и покажи итог. Не оформляй без моего «да».';

let saved: Page = { p: 'home' };  // survives tab switches

export function Food() {
  const [page, setPage] = useState<Page>(saved);
  const go = (to: Page) => { saved = to; setPage(to); };
  const cards = S.cards.filter(c => c.home === FOOD);
  const food = cards.find(c => c.food)?.food || {};
  const orders = cards.find(c => c.id === 'korzina-orders');
  const delivery = cards.find(c => c.id === 'korzina-delivery');
  const cook = food.cook, rate = food.rate;
  const dishes: any[] = food.dishes || [];
  // tiles hide by long press / right click (unused ones), the small + tile brings them all back
  const [hidden, setHiddenS] = useState<string[]>(LS.get<string[]>('food.hide', []));
  const setHidden = (h: string[]) => { LS.set('food.hide', h); setHiddenS(h); };
  tileHide = { hidden, hide: (t: string) => setHidden([...hidden, t]) };

  useEffect(() => {
    const back = () => { if (saved.p === 'home') return false; go(saved.p === 'dish' ? { p: 'cook' } : { p: 'home' }); return true; };
    escHooks.push(back);
    return () => { escHooks.splice(escHooks.indexOf(back), 1); };
  }, []);
  // a started dish moves its page to the cooking steps
  useEffect(() => { if (cook?.dish && page.p === 'dish') go({ p: 'cook' }); }, [cook?.dish]);

  let body;
  switch (page.p) {
    case 'home': body = (
      <>
        {cook ? <Banner icon="pan" title={cook.name || 'Cooking'} sub={`Step ${(cook.i ?? 0) + 1}/${cook.n ?? 1} · ${cook.text || ''}`} onClick={() => go({ p: 'cook' })} />
          : rate ? <Banner icon="star" title="How was it?" sub={rate.name || ''} onClick={() => go({ p: 'cook' })} /> : null}
        {orders && orders.actions?.length > 0 && <Banner icon="seal" title={orders.value || 'Order'} sub={orders.sub || 'Waiting for yes'} onClick={() => go({ p: 'orders' })} />}
        <div className="ftiles">
          {hidden.length > 0 && <button className="ftile fshow" title="Show hidden tiles" onClick={() => setHidden([])}><b><Icon n="plus" s={18} /></b><em>{hidden.length} hidden</em></button>}
          <Tile title="Cook" icon="pan" sub={cook ? `Step ${(cook.i ?? 0) + 1}/${cook.n ?? 1}` : dishes.length ? `${dishes.length} dishes today` : 'Dishes of the day'} onClick={() => go({ p: 'cook' })} />
          <Tile title="Air fryer" icon="fan" sub={S.food.fryer || '7 programs'} onClick={() => go({ p: 'fryer' })} />
          <Tile title="Orders" icon="bag" sub={orders?.value || 'History'} onClick={() => go({ p: 'orders' })} />
          <Tile title="Delivery" icon="truck" sub={delivery?.value || 'Nothing on the way'} onClick={() => go({ p: 'delivery' })} />
          <Tile title="Cart" icon="cart" sub="5ka basket" onClick={() => go({ p: 'cart' })} />
          <Tile title="Nutrition" icon="chart" sub="Reports" onClick={() => go({ p: 'nutrition' })} />
        </div>
      </>
    ); break;
    case 'cook': body = (
      <>
        <Head title="Cook" icon="pan" back={() => go({ p: 'home' })} />
        {cook ? <CookPanel cook={cook} /> : rate ? <RatePanel name={rate.name || ''} dish={rate.dish || ''} /> : null}
        <Status text={S.food.status} />
        <div className="fsec">Today</div>
        {dishes.map(d => <Row key={d.id} icon={SFicon(d.icon)} title={d.name || d.id} sub={d.sub} onClick={() => go({ p: 'dish', id: d.id })} />)}
        {!dishes.length && <Status text="No dishes yet" />}
        <Row icon="sparkles" title="Something else" sub="Ask for other ideas" onClick={() => ask('предложи ещё 2-3 блюда для аэрогриля из того, что есть дома, халяль')} />
      </>
    ); break;
    case 'dish': {
      const d = dishes.find(x => x.id === page.id);
      const blocked = S.food.busy || !!cook;
      body = (
        <>
          <Head title={d?.name || 'Dish'} icon={SFicon(d?.icon)} back={() => go({ p: 'cook' })} />
          {d ? <>
            {d.sub && <div className="fbig">{d.sub}</div>}
            <div className="fsec">You need</div>
            <div className="fbox">{(d.need || []).map((n: string) => <div key={n} className="fneed">{n}</div>)}</div>
            <div className="fbtns">
              <Btn primary icon="play" disabled={blocked} onClick={() => { foodAct('start', d.id); go({ p: 'cook' }); }}>Start cooking</Btn>
              <Btn icon="cart" onClick={() => ask(buyAsk(d))}>Buy missing in 5ka</Btn>
            </div>
          </> : <Status text="This dish is no longer on today's list" />}
        </>
      );
      break;
    }
    case 'fryer': body = (
      <>
        <Head title="Air fryer" icon="fan" back={() => go({ p: 'home' })} />
        <Status text={S.food.fryer} />
        <div className="ftiles small">{PROGRAMS.map(([n, ic]) => <Tile key={n} title={n} icon={ic} sub="Start" onClick={() => startFryer(n)} />)}</div>
        <Custom />
      </>
    ); break;
    case 'orders': body = (
      <>
        <Head title="Orders" icon="bag" back={() => go({ p: 'home' })} />
        {orders && orders.actions?.length > 0 && (
          <div className="fbox">
            <div className="fbig">{orders.value || ''}</div>
            {orders.sub && <div className="fsub">{orders.sub}</div>}
            <div className="fbtns">{orders.actions.map((a: any, i: number) =>
              <Btn key={a.label} primary={i === 0} icon="check" onClick={() => ask(a.ask)}>{a.label}</Btn>)}</div>
          </div>
        )}
        <StandardOrder />
        <div className="fsec">Recent</div>
        {(orders?.lines || []).map((l: string) => <Row key={l} icon="bag" title={l} />)}
        {!orders?.lines?.length && <Status text={orders?.sub || 'No orders yet'} />}
      </>
    ); break;
    case 'delivery': body = (
      <>
        <Head title="Delivery" icon="truck" back={() => go({ p: 'home' })} />
        <div className="fbox">
          <div className="fbig">{delivery?.value || 'Nothing on the way'}</div>
          {delivery?.sub && <div className="fsub">{delivery.sub}</div>}
          {typeof delivery?.progress === 'number' && <div className="bar"><i style={{ width: `${Math.max(0, Math.min(1, delivery.progress)) * 100}%` }} /></div>}
        </div>
        {/* shown in place: tapping must not send anything to the chat */}
        {delivery?.lines?.[0] && <><div className="fsec">Courier note</div><div className="fbox">{delivery.lines[0]}</div></>}
      </>
    ); break;
    case 'cart': case 'nutrition': {
      const list = page.p === 'cart' ? CART : NUTRITION;
      body = (
        <>
          <Head title={page.p === 'cart' ? 'Cart' : 'Nutrition'} icon={page.p === 'cart' ? 'cart' : 'chart'} back={() => go({ p: 'home' })} />
          {list.map(([t, a, ic]) => <Row key={t} icon={ic} title={t} onClick={() => ask(a)} />)}
        </>
      );
    }
  }
  return <div id="food">{body}</div>;
}

function CookPanel({ cook }: { cook: any }) {
  const busy = S.food.busy;
  const i = cook.i ?? 0, n = Math.max(cook.n ?? 1, 1);
  const left = cook.end ? Math.max(0, Math.round(cook.end - Date.now() / 1000)) : null;
  return (
    <div className="fbox cook">
      <div className="frow"><Icon n="pan" /><b>{cook.name || ''}</b><span className="grow" /><em>{i + 1}/{n}</em>
        <button className="mini" title="Stop cooking" onClick={() => foodAct('stop', cook.dish || '')}><Icon n="x" s={12} /></button></div>
      <div className="bar"><i style={{ width: `${i / n * 100}%` }} /></div>
      <div className="fstep">{cook.text || ''}</div>
      {left != null ? <div className="ftimer"><b className={left > 0 ? '' : 'late'}>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b>
        <span>{left > 0 ? `then: ${cook.next || ''}` : cook.next || ''}</span></div>
        : cook.kind === 'fryer' && cook.min && cook.temp ? <div className="fbig">{cook.min} min · {cook.temp}°</div> : null}
      <div className="fbtns">
        {i > 0 && <Btn icon="left" disabled={busy} onClick={() => foodAct('back')} narrow />}
        {cook.kind === 'fryer' && !cook.end
          ? <><Btn primary icon="power" disabled={busy} onClick={() => foodAct('fryer')}>Air fryer on</Btn><Btn disabled={busy} onClick={() => foodAct('next')}>Next</Btn></>
          : <Btn primary icon="right" disabled={busy} onClick={() => foodAct('next')}>{i + 1 >= n ? 'Done' : 'Next'}</Btn>}
      </div>
    </div>
  );
}

function RatePanel({ name, dish }: { name: string; dish: string }) {
  return (
    <div className="fbox">
      <b>How was {name}?</b>
      <div className="fbtns">{FEEDBACK.map(([l, v]) => <Btn key={v} disabled={S.food.busy} onClick={() => foodAct('feedback', dish, v)}>{l}</Btn>)}</div>
    </div>
  );
}

// custom run goes straight to the bot as program "custom:<min>:<temp>", no chat
function Custom() {
  const [min, setMin] = useState(10), [temp, setTemp] = useState(180);
  return (
    <div className="fbox">
      <div className="fstepper"><span>{min} min</span><button className="mini" onClick={() => setMin(Math.max(1, min - 1))}>−</button>
        <button className="mini" onClick={() => setMin(Math.min(15, min + 1))}>+</button></div>
      <div className="fstepper"><span>{temp} °C</span><button className="mini" onClick={() => setTemp(Math.max(50, temp - 5))}>−</button>
        <button className="mini" onClick={() => setTemp(Math.min(200, temp + 5))}>+</button></div>
      <Btn primary icon="play" onClick={() => startFryer(`custom:${min}:${temp}`)}>Start {min} min · {temp} °C</Btn>
    </div>
  );
}

function StandardOrder() {
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (!confirm) return; const t = setTimeout(() => setConfirm(false), 8000); return () => clearTimeout(t); }, [confirm]);
  return confirm
    ? <div className="fbox"><div className="fsub">Fills the usual 5ka basket and checks out with the saved card</div>
        <div className="fbtns"><Btn primary icon="check" onClick={() => { setConfirm(false); ask(STANDARD_ORDER); }}>Order from 5ka</Btn>
          <Btn onClick={() => setConfirm(false)}>Cancel</Btn></div></div>
    : <div className="fbtns"><Btn primary icon="cart" onClick={() => setConfirm(true)}>Standard order</Btn></div>;
}

function Head({ title, icon, back }: { title: string; icon: string; back: () => void }) {
  return (
    <div className="fhead">
      <button className="fback" title="Back (Esc)" onClick={back}><Icon n="left" /></button>
      <Icon n={icon} s={18} /><span>{title}</span>
    </div>
  );
}
let tileHide = { hidden: [] as string[], hide: (_: string) => {} };
function Tile({ title, icon, sub, onClick }: { title: string; icon: string; sub?: string; onClick: () => void }) {
  const press = useRef(0), long = useRef(false);
  if (tileHide.hidden.includes(title)) return null;
  const hide = () => tileHide.hide(title);
  return <button className="ftile" onClick={() => { if (long.current) { long.current = false; return; } onClick(); }}
    onContextMenu={e => { e.preventDefault(); hide(); }}
    onTouchStart={() => { long.current = false; press.current = window.setTimeout(() => { long.current = true; hide(); }, 600); }}
    onTouchEnd={() => clearTimeout(press.current)} onTouchMove={() => clearTimeout(press.current)}><span className="fic"><Icon n={icon} s={20} /></span><b>{title}</b>{sub && <em>{sub}</em>}</button>;
}
function Banner({ icon, title, sub, onClick }: { icon: string; title: string; sub: string; onClick: () => void }) {
  return <button className="fbanner" onClick={onClick}><span className="fic"><Icon n={icon} s={18} /></span>
    <span className="ft"><b>{title}</b><em>{sub}</em></span><Icon n="right" s={14} /></button>;
}
function Row({ icon, title, sub, onClick }: { icon: string; title: string; sub?: string; onClick?: () => void }) {
  return <button className={'frowb' + (onClick ? '' : ' static')} onClick={onClick} disabled={!onClick}>
    <span className="fic"><Icon n={icon} s={16} /></span><span className="ft"><b>{title}</b>{sub && <em>{sub}</em>}</span>
    {onClick && <Icon n="right" s={13} />}</button>;
}
function Btn({ children, icon, primary, disabled, narrow, onClick }:
  { children?: React.ReactNode; icon?: string; primary?: boolean; disabled?: boolean; narrow?: boolean; onClick: () => void }) {
  return <button className={'fbtn' + (primary ? ' primary' : '') + (narrow ? ' narrow' : '')} disabled={disabled} onClick={onClick}>
    {icon && <Icon n={icon} s={15} />}{children}</button>;
}
const Status = ({ text }: { text?: string }) => text ? <div className="fstatus">{text}</div> : null;
