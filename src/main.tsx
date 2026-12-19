import { createRoot } from 'react-dom/client';
import { App } from './components/App';
import { connect, pairWith } from './store';
import '@fontsource-variable/inter';
import '@fontsource-variable/golos-text';
import '@fontsource-variable/jetbrains-mono';
import './style.css';

const hash = decodeURIComponent(location.hash.slice(1));
if (hash.startsWith('golos:')) { history.replaceState(null, '', location.pathname); pairWith(hash); }
else connect();

createRoot(document.getElementById('root')!).render(<App />);

if ('serviceWorker' in navigator) navigator.serviceWorker.register(import.meta.env.BASE_URL + 'sw.js').catch(() => {});
