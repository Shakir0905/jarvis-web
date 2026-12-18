import { useEffect } from 'react';
import { FOOD, S, cycleTab, emit, escape, switchTo, togglePanel, useStore } from '../store';
import { focusInput } from '../focus';
import { Pair } from './Pair';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { Chat } from './Chat';
import { Composer } from './Composer';
import { FilesPanel } from './FilesPanel';
import { TasksPanel } from './TasksPanel';
import { Food } from './Food';

// Tab keys: Ctrl+Tab / Ctrl+Shift+Tab and Ctrl+PageDown/PageUp cycle (wrap), Alt+1..9 jumps, Alt+Up/Down steps.
// Alt+T tasks, Alt+F files, Esc closes. Codes, not keys: works on the Russian layout too.
function onKey(e: KeyboardEvent) {
  if (!S.pairing) return;
  const digit = /^Digit([1-9])$/.exec(e.code);
  let done = true;
  if (e.ctrlKey && !e.altKey && e.key === 'Tab') cycleTab(e.shiftKey ? -1 : 1);
  else if (e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === 'PageDown' || e.key === 'PageUp')) cycleTab(e.key === 'PageDown' ? 1 : -1);
  else if (e.altKey && !e.ctrlKey && digit) { const s = S.sessions[+digit[1] - 1]; if (s) switchTo(s.mode); }
  else if (e.altKey && !e.ctrlKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) cycleTab(e.key === 'ArrowUp' ? -1 : 1);
  else if (e.altKey && !e.ctrlKey && e.code === 'KeyT') togglePanel('tasks');
  else if (e.altKey && !e.ctrlKey && e.code === 'KeyF') togglePanel('files');
  else if (e.key === 'Escape') done = escape();
  else {
    done = false;
    const t = e.target as HTMLElement;
    if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && !t.closest?.('input,textarea,select')) focusInput();
  }
  if (done) { e.preventDefault(); e.stopPropagation(); if (e.key !== 'Escape' || !(e.target as HTMLElement).closest?.('.redit')) focusInput(); }
}

function onUp(e: MouseEvent) {
  const t = e.target as HTMLElement;
  if (!t.closest('.pop')) { if (S.pop) { S.pop = ''; emit(); } }
  if (t.closest('input,textarea,select,a,#xp .vbody,#xp .xlist') || getSelection()?.toString()) return;
  focusInput();
}

export function App() {
  useStore();
  useEffect(() => {
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('keydown', onKey, true); document.removeEventListener('mouseup', onUp); };
  }, []);
  if (!S.pairing) return <Pair />;
  return (
    <section id="app">
      <Sidebar />
      <main>
        <Header />
        {S.mode === FOOD && <Food />}
        <Chat />
        <Composer />
      </main>
      {S.panel === 'files' && <FilesPanel />}
      {S.panel === 'tasks' && <TasksPanel />}
    </section>
  );
}
