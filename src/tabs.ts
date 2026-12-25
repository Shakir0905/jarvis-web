// Per-tab registry: every tab has its own screen, accent (Ice palette), subviews and data needs.
// The screen component for each `screen` kind is mapped in components/Screens.tsx.
// To give a new tab its own layout: add an entry here (and a screen kind there if it needs a new one).

export type Screen = 'project' | 'food' | 'finance' | 'jobs' | 'docs' | 'cards' | 'chat';
export type TabDef = {
  screen: Screen;
  accent: string;          // Ice palette shade, drives --acc on the whole tab
  views: string[];         // subviews of the compact switch; first is the default; one view = no switch
  chat: boolean;           // has a Claude session (composer, effort, relay switch)
  cards?: boolean;         // reads its cards from the bot's `today` payload (home === mode)
  label?: string;          // for tabs the bot does not list (Docs)
};

const project = (accent: string): TabDef => ({ screen: 'project', accent, views: ['Chat', 'Team', 'Files', 'Tasks'], chat: true });

export const TABS: Record<string, TabDef> = {
  // work projects only: Chat | Files (rooted at the project) | Tasks (jobs of this project only)
  shelf: project('#3DDC84'),
  yasner: project('#4A90FF'),
  rvs: project('#FF8A3D'),
  // own screens
  korzina: { screen: 'food', accent: '#8ee3cf', views: ['Food', 'Chat'], chat: true, cards: true },
  finance: { screen: 'finance', accent: '#9ff0d2', views: ['Balance', 'Chat'], chat: true, cards: true },
  jobs: { screen: 'jobs', accent: '#7fb4ff', views: ['Pipeline', 'Chat'], chat: true, cards: true },
  flat: { screen: 'chat', accent: '#8fd0e8', views: ['Chat'], chat: true },
  docs: { screen: 'docs', accent: '#c6e3f4', views: ['Docs'], chat: false, label: 'Docs' },
  chat: { screen: 'chat', accent: '#dbe8f2', views: ['Chat'], chat: true },
};
// a session the registry does not know yet: plain chat
const FALLBACK: TabDef = { screen: 'chat', accent: '#8fd8ff', views: ['Chat'], chat: true };
export const tabDef = (mode: string): TabDef => TABS[mode] || FALLBACK;
// tabs the app adds itself (the bot does not list them as sessions)
export const LOCAL_TABS = ['docs'];
// sessions the owner hid from the app (the bot still keeps them)
export const HIDDEN_TABS = ['shelf'];

// Sidebar: icons instead of names, grouped by type (assistant, work, life, system); Alt+N and Ctrl+Tab follow this order
export const TAB_GROUPS: string[][] = [
  ['rvs', 'yasner', 'jobs'], ['chat', 'finance', 'flat', 'korzina'], ['bot'], ['music'], ['docs'],
];
// 24x24 stroke icons (SVG path data)
export const TAB_ICONS: Record<string, string> = {
  bot: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 8a4 4 0 1 0 0 8a4 4 0 1 0 0-8',
  chat: 'M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z',
  rvs: 'M12 3l8 3v6c0 5-3.5 8-8 9c-4.5-1-8-4-8-9V6z',
  shelf: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5l8-4.5M12 12v9',
  yasner: 'M12 3l9 5l-9 5l-9-5zM3 13l9 5l9-5',
  jobs: 'M4 7h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18',
  finance: 'M4 6h15a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3 10h17M15 15h2',
  korzina: 'M3 4h2l2.4 11h11l2-8H6M9 19.5a1 1 0 1 0 0 .01M17 19.5a1 1 0 1 0 0 .01',
  flat: 'M3 11l9-7l9 7M5 9.5V20h5v-6h4v6h5V9.5',
  music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0M20 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  docs: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4',
  ubuntu: 'M6 5h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM8 10l3 2l-3 2M13 15h3',
};
// group icons for the sidebar: assistant, work, life, system
export const GROUP_ICONS = [
  'M5.5 8h13a2 2 0 0 1 2 2v7.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8M3.5 13.5h17',
  'M12 4c4.7 0 8.5 3.1 8.5 7s-3.8 7-8.5 7c-1 0-2-.1-2.9-.4L5 19.5l1.2-3.4C4.6 14.8 3.5 13 3.5 11c0-3.9 3.8-7 8.5-7zM8.5 11h.01M12 11h.01M15.5 11h.01',
  'M8 6h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM10 10h4v4h-4zM9.5 3v3M14.5 3v3M9.5 18v3M14.5 18v3M3 9.5h3M3 14.5h3M18 9.5h3M18 14.5h3',
  TAB_ICONS.music, TAB_ICONS.docs,
];
export const GROUP_NAMES = ['Work', 'Life', 'Tech', 'Music', 'Docs'];
