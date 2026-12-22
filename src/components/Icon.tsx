// Stroke icons (24 grid). Bot payloads carry SF Symbol names; SF maps them to the closest one here.
const P: Record<string, string> = {
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  pan: 'M3 11h13a0 0 0 0 1 0 0 6.5 6.5 0 0 1-13 0zM16 12.5h5M7 7c0-1 1-1.5 1-3M11 7c0-1 1-1.5 1-3',
  fan: 'M12 12m-2 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 10c-1-3 0-7 3-7 2 0 2 3-1 6M14 12c3-1 7 0 7 3 0 2-3 2-6-1M12 14c1 3 0 7-3 7-2 0-2-3 1-6M10 12c-3 1-7 0-7-3 0-2 3-2 6 1',
  bag: 'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2',
  pin: 'M15 3l6 6-3 1-4 5v4l-9-9h4l5-4zM10 14l-7 7',
  truck: 'M2 6h11v10H2zM13 10h4l4 4v2h-8M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  cart: 'M3 4h2l2.5 11h10L20 7H6.5M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2M17 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  chart: 'M5 20V11M12 20V5M19 20v-6M3 20h18',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  seal: 'M12 3l2.2 1.6 2.7-.2.9 2.6 2.3 1.4-.8 2.6.8 2.6-2.3 1.4-.9 2.6-2.7-.2L12 21l-2.2-1.6-2.7.2-.9-2.6-2.3-1.4.8-2.6-.8-2.6 2.3-1.4.9-2.6 2.7.2zM8.5 12l2.5 2.5 4.5-5',
  stop: 'M7 7h10v10H7z',
  reply: 'M10 7L4 12l6 5M4 12h10a6 6 0 0 1 6 6v1',
  left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', down: 'M5 9l7 7 7-7', up: 'M5 15l7-7 7 7',
  play: 'M8 5.5v13l10.5-6.5z', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18', check: 'M5 12.5l4.5 4.5L19 7.5',
  sparkles: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z',
  fork: 'M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10M17 3c-2 1-3 4-3 7h3v11',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  swap: 'M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7',
  wand: 'M4 20L16 8M14 4v3M18.5 5.5l-2 2M20 10h-3M12 6.5h-.01',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5',
  alert: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 8v5M12 16.5h.01',
  coin: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M10 7h3.5a2.5 2.5 0 0 1 0 5H10V7zM8.5 12H13M8.5 15h5M10 12v5',
  bird: 'M16 7h.01M3.5 20L11 12M20 7l2 1-2 1M14 4a6 6 0 0 1 6 6c0 5-5 8-10 8H8l3-6',
  flame: 'M12 21c-4 0-7-3-7-7 0-4 4-6 4-11 3 2 5 4 6 7 1-1 1.5-2 1.5-3 2 2 2.5 4.5 2.5 7 0 4-3 7-7 7z',
  fish: 'M2 12c3-5 10-7 15-3l4-3v12l-4-3c-5 4-12 2-15-3zM14 11h.01',
  fries: 'M6 10h12l-2 11H8zM8 10l-1-6M11 10V3M14 10l1-6M17 10l1-4',
  bread: 'M5 11a4 4 0 0 1 0-8h14a4 4 0 0 1 0 8v9H5z',
  cup: 'M4 9h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6zM17 10h1.5a2.5 2.5 0 0 1 0 5H17M3 21h16',
  snow: 'M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2',
  power: 'M12 3v8M6.4 6.4a8 8 0 1 0 11.2 0',
  folder: 'M3 6h7l2 2h9v11H3z',
  tasks: 'M4 6l1.5 1.5L8 5M4 12l1.5 1.5L8 11M4 18l1.5 1.5L8 17M11 6h9M11 12h9M11 18h9',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  reload: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  send: 'M4 12h14M13 6l6 6-6 6',
  dot: 'M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2',
  wave: 'M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3M5 11a7 7 0 0 0 14 0M12 18v3',
};
const SF: [RegExp, string][] = [
  [/frying|pan/, 'pan'], [/fan/, 'fan'], [/fish/, 'fish'], [/bird|chicken/, 'bird'], [/flame|steak/, 'flame'],
  [/takeout|fries/, 'fries'], [/cake|bread/, 'bread'], [/cup|mug|porridge/, 'cup'], [/snow/, 'snow'], [/cart/, 'cart'],
  [/bag/, 'bag'], [/truck|box/, 'truck'], [/chart/, 'chart'], [/star/, 'star'], [/seal|check/, 'seal'], [/leaf|carrot/, 'sparkles'],
];
export const SFicon = (name?: string, fallback = 'fork') => (name && SF.find(([re]) => re.test(name))?.[1]) || fallback;

export function Icon({ n, s = 16, fill = false }: { n: string; s?: number; fill?: boolean }) {
  return (
    <svg className="ic" width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"
      fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
      <path d={P[n] || P.fork} />
    </svg>
  );
}
