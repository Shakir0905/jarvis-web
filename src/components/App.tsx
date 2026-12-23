import { Icon } from './Icon';
import { ReplyPanel } from './ReplyPanel';
import { useEffect, useState } from 'react';
import { S, cycleGroup, cycleTab, tabGroups, emit, escape, setView, settleTab, switchTo, tabList, useStore, viewOf } from '../store';
import { tabDef } from '../tabs';
import { handsFree } from '../voice';
import { focusInput } from '../focus';
import { Pair } from './Pair';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { TabScreen } from './Screens';

// Ctrl+B toggles the sidebar. Tabs are grouped: Ctrl+Tab / Ctrl+Shift+Tab cycle groups, Ctrl+1..9 picks a tab inside the current group; Ctrl+PageDown/PageUp cycle all (wrap), Alt+1..9 jumps, Alt+Up/Down steps.
// Views of the current tab: Alt+<first letter> (Alt+C chat, Alt+F files, Alt+T tasks, Alt+B balance, Alt+P pipeline),
// Alt+[ / Alt+] step through them. Esc closes. Codes, not keys: works on the Russian layout too.
function onKey(e: KeyboardEvent) {
  if (document.querySelector('dialog.local-preview[open]')) return;
  if (!S.pairing || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.metaKey) return;
  const digit = /^Digit([1-9])$/.exec(e.code);
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1];
  const views = tabDef(S.mode).views;
  const byLetter = e.altKey && !e.ctrlKey && letter ? views.find(v => (v === 'Team' ? 'E' : v[0]) === letter) : undefined;
  let done = true;
  if (e.ctrlKey && !e.altKey && !e.shiftKey && e.code === 'KeyB') toggleSide();
  else if (e.ctrlKey && !e.altKey && e.key === 'Tab') cycleGroup(e.shiftKey ? -1 : 1);
  else if (e.ctrlKey && !e.altKey && !e.shiftKey && digit) { const m = tabGroups().find(g => g.includes(S.mode))?.[+digit[1] - 1]; if (m) switchTo(m); else done = false; }  // Ctrl+N: N-th tab of the current group
  else if (e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === 'PageDown' || e.key === 'PageUp')) cycleTab(e.key === 'PageDown' ? 1 : -1);
  else if (e.altKey && !e.ctrlKey && digit) { const m = tabList()[+digit[1] - 1]; if (m) switchTo(m); else done = false; }
  else if (e.altKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) cycleTab(e.key === 'ArrowUp' ? -1 : 1);
  else if (byLetter && views.length > 1) setView(byLetter);
  else if (e.altKey && !e.ctrlKey && (e.code === 'BracketLeft' || e.code === 'BracketRight') && views.length > 1) {
    const i = views.indexOf(viewOf());
    setView(views[(i + (e.code === 'BracketRight' ? 1 : -1) + views.length) % views.length]);
  }
  else if (e.key === 'Escape') done = escape();
  else {
    done = false;
    const t = e.target as HTMLElement;
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && !t.closest?.('input,textarea,select,[contenteditable],button,a')) focusInput();
  }
  if (done) { e.preventDefault(); e.stopPropagation(); if (e.key !== 'Escape' || !(e.target as HTMLElement).closest?.('.redit')) focusInput(); }
}

// Ctrl+B hides/shows the tab sidebar (by key code: any layout), remembered across reloads
function toggleSide() {
  const off = !document.getElementById('app')?.classList.toggle('noside') ? '' : '1';
  localStorage.setItem('noside', off);
}

// Ctrl released after Ctrl+Tab browsing: load the tab now instead of waiting for the idle timer
function onKeyUp(e: KeyboardEvent) { if (e.key === 'Control') settleTab(); }

function onUp(e: MouseEvent) {
  const t = e.target as HTMLElement;
  if (!t.closest('.pop')) { if (S.pop) { S.pop = ''; emit(); } }
  if (matchMedia('(pointer: coarse)').matches || t.closest('input,textarea,select,a,.pview,#docs,.pscroll') || getSelection()?.toString()) return;
  focusInput();
}

// A newer build is live (index.html points to another bundle): a small pill says Ctrl+R, click reloads
function useUpdate() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const mine = document.querySelector<HTMLScriptElement>('script[src*="assets/index-"]')?.src.split('/').pop();
    if (!mine) return;
    const check = () => fetch(import.meta.env.BASE_URL + 'index.html?v=' + Date.now(), { cache: 'no-store' }).then(r => r.text())
      .then(h => { const live = /assets\/(index-[\w-]+\.js)/.exec(h)?.[1]; if (live && live !== mine) setReady(true); }, () => {});
    const t = window.setInterval(check, 10e3);
    window.addEventListener('focus', check);
    return () => { clearInterval(t); window.removeEventListener('focus', check); };
  }, []);
  return ready;
}

export function App() {
  const update = useUpdate();
  useStore();
  useEffect(() => { if (!S.pairing) handsFree(false); }, [S.pairing]);
  useEffect(() => {
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKeyUp, true);
      document.removeEventListener('mouseup', onUp);
    };
  }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !matchMedia('(pointer: coarse)').matches) return;
    const root = document.getElementById('root')!;
    const size = () => {
      if (viewport.scale !== 1) return;
      root.style.height = viewport.height + 'px';
      root.style.top = viewport.offsetTop + 'px';
    };
    size();
    viewport.addEventListener('resize', size);
    viewport.addEventListener('scroll', size);
    return () => {
      viewport.removeEventListener('resize', size);
      viewport.removeEventListener('scroll', size);
      root.style.height = root.style.top = '';
    };
  }, []);
  if (!S.pairing) return <Pair />;
  const def = tabDef(S.mode);
  // work projects tint the whole window (sidebar included) with their accent (style.css main), the rest stay plain
  const tint = def.screen === 'project' ? def.accent : 'transparent';
  return (
    <section id="app" className={localStorage.getItem('noside') ? 'noside' : ''} style={{ '--tint': tint } as React.CSSProperties}>
      <Sidebar />
      <main style={{ '--acc': def.accent } as React.CSSProperties}>
        <Header />
        <TabScreen />
      </main>
      <ReplyPanel />
      {update && <button id="update" title="New version" onClick={() => location.reload()}><Icon n="reload" s={16} /></button>}
    </section>
  );
}
