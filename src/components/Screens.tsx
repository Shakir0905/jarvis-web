import { useLayoutEffect, useRef } from 'react';
import { S, viewOf } from '../store';
import { tabDef, type Screen } from '../tabs';
import { Chat } from './Chat';
import { Composer } from './Composer';
import { Food } from './Food';
import { ProjectFiles } from './FilesPanel';
import { ProjectTasks } from './TasksPanel';
import { ProjectChats } from './ChatsPanel';
import { FinanceBalance } from './Finance';
import { JobsPipeline, JobsStatus } from './Jobs';
import { Docs } from './Docs';
import { CardStrip, CardTiles, cardsOf } from './Cards';

// Screen kind (tabs.ts registry) -> what the tab shows in its current view.
// a function, not a hoisted element: a reused element is skipped by React and the chat would never re-render
const talk = () => <><Chat /><Composer /></>;
const SCREENS: Record<Screen, (view: string, mode: string) => React.ReactNode> = {
  // code projects: Chat | Files | Tasks
  project: v => v === 'Files' ? <ProjectFiles /> : v === 'Tasks' ? <ProjectTasks /> : v === 'Team' ? <ProjectChats /> : talk(),
  food: v => v === 'Chat' ? talk() : <Food />,  // Food | Chat, like Finance's Balance | Chat
  finance: v => v === 'Balance' ? <FinanceBalance /> : <><CardStrip cards={cardsOf('finance')} />{talk()}</>,
  jobs: v => v === 'Pipeline' ? <JobsPipeline /> : <><JobsStatus />{talk()}</>,
  // a tab with only its cards as data (Flat): tiles above the chat; give it its own kind once it has a data source
  cards: (_, m) => <><div className="ctop"><CardTiles cards={cardsOf(m)} mode={m} /></div>{talk()}</>,
  docs: () => <Docs />,
  chat: talk,
};

// scroll of every pane but the chat (it keeps its own) per tab + view, put back before paint on return
const kept: Record<string, Record<string, number>> = {};
const paneKey = (el: HTMLElement) => el.id ? '#' + el.id : '.' + el.className.split(' ')[0];

export function TabScreen() {
  const def = tabDef(S.mode);
  const view = viewOf();
  const at = S.mode + '/' + view;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    for (const [k, top] of Object.entries(kept[at] || {})) {
      const el = box.current?.querySelector<HTMLElement>(k);
      if (el) el.scrollTop = top;
    }
  }, [at]);
  const onScroll = (e: React.UIEvent) => {
    const el = e.target as HTMLElement;
    if (el.id !== 'chat' && (el.id || typeof el.className === 'string' && el.className)) (kept[at] ||= {})[paneKey(el)] = el.scrollTop;
  };
  // keyed by tab: a fresh screen per tab, its entry fades in (style.css .screen)
  return <div ref={box} className={'screen s-' + def.screen} key={S.mode} onScrollCapture={onScroll}>{SCREENS[def.screen](view, S.mode)}</div>;
}
