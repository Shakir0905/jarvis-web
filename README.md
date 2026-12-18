# Jarvis web

PWA client for the Jarvis relay (same encrypted ntfy protocol as the iPhone app). React + Vite + TypeScript, static, no secrets: pairing code is entered once in the browser (or opened as `#golos:...`) and kept in localStorage (`jw.pairing`).

- `npm i`, `npm run dev` / `npm run build`, `npm run typecheck`.
- Deploy: `npm run deploy` builds and force-pushes `dist/` to the `gh-pages` branch, served at https://shakir0905.github.io/jarvis-web/ (Vite `base: '/jarvis-web/'`). Source lives on `main`.
- Icons: `python3 tools/make_icons.py` (writes to `public/icons`).

UI: session tabs on the left, chat is the main surface, no widget cards. The Food tab (`korzina`) is an app screen like the iPhone one: icon tiles (Cook, Air fryer, Orders, Delivery, Cart, Nutrition) opening sub-pages, data from the korzina cards, actions via `food` / `fryer` relay requests or chat asks.

Side panels (closed by default, one at a time):
- Tasks (Alt+T): running background jobs (progress, ETA), items that need the owner, jobs done in the last 24 h and To test lines. Opens by itself when something is running or needs the owner, until closed.
- Files (Alt+F): read-only file tree and viewer with syntax highlighting, git status, uncommitted diff, last 30 commits and what Claude edited in the last reply; unified or split diff.

Both are served by the bot (`core/webfiles.py`, `wf_*` requests) over the same relay: project roots only, no credentials/keys/sessions/data, 1 MB cap, secret values redacted.

Keys: Enter sends, Shift+Enter new line, Tab takes the suggested prompt, Esc closes popover / file view / panel / Food sub-page. Tabs: Ctrl+Tab / Ctrl+Shift+Tab and Ctrl+PageDown / Ctrl+PageUp cycle with wrap-around (also while typing), Alt+1..9 jumps, Alt+Up/Down steps. Typing anywhere goes to the input.
