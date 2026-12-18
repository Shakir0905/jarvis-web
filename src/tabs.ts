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

const project = (accent: string): TabDef => ({ screen: 'project', accent, views: ['Chat', 'Files', 'Tasks'], chat: true });

export const TABS: Record<string, TabDef> = {
  // code projects: Chat | Files (rooted at the project) | Tasks (jobs of this project only)
  bot: project('#8fd8ff'),
  shelf: project('#a9e4ff'),
  rvs: project('#6cc0ff'),
  yasner: project('#7fdde6'),
  ubuntu: project('#9cc6ff'),
  music: project('#a6d2f2'),
  // own screens
  korzina: { screen: 'food', accent: '#8ee3cf', views: ['Food'], chat: true, cards: true },
  finance: { screen: 'finance', accent: '#9ff0d2', views: ['Balance', 'Chat'], chat: true, cards: true },
  jobs: { screen: 'jobs', accent: '#7fb4ff', views: ['Pipeline', 'Chat'], chat: true, cards: true },
  flat: { screen: 'cards', accent: '#8fd0e8', views: ['Flat'], chat: true, cards: true },
  docs: { screen: 'docs', accent: '#c6e3f4', views: ['Docs'], chat: false, label: 'Docs' },
  chat: { screen: 'chat', accent: '#dbe8f2', views: ['Chat'], chat: true },
};
// a session the registry does not know yet: plain chat
const FALLBACK: TabDef = { screen: 'chat', accent: '#8fd8ff', views: ['Chat'], chat: true };
export const tabDef = (mode: string): TabDef => TABS[mode] || FALLBACK;
// tabs the app adds itself (the bot does not list them as sessions)
export const LOCAL_TABS = ['docs'];
