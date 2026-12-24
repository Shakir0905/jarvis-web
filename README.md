# Jarvis web

PWA client for the Jarvis relay (same encrypted ntfy protocol as the iPhone app). React + Vite + TypeScript, static, no secrets: pairing code is entered once in the browser (or opened as `#golos:...`) and kept in localStorage (`jw.pairing`).

- `npm i`, `npm run dev` / `npm run build`, `npm run typecheck`.
- Deploy: `npm run deploy` builds and force-pushes `dist/` to the `gh-pages` branch, served at https://shakir0905.github.io/jarvis-web/ (Vite `base: '/jarvis-web/'`). Source lives on `main`.
- Icons: `python3 tools/make_icons.py` (writes to `public/icons`).

UI: session tabs on the left, no widget cards, no Today tab. Every tab has its own screen from the registry in `src/tabs.ts` (tab id -> screen kind, Ice-palette accent, subviews, data needs); `src/components/Screens.tsx` maps screen kinds to components. Unknown sessions fall back to plain chat.

- Project tabs (Jarvis/bot, Shelf, KSO Guard, Yasner, Ubuntu, Music): compact switch Chat | Files | Tasks. Files: read-only tree rooted at that project, git status, uncommitted diff, last 30 commits, what Claude edited in the last reply (unified/split). Tasks: background jobs of that project only (running, finishing, done in 24 h, failed, needs you, To test); the switch shows ▷ n while jobs run, the sidebar marks tabs with running jobs or something waiting.
- Food (`korzina`): app screen like the iPhone one (Cook, Air fryer, Orders, Delivery, Cart, Nutrition) above the chat.
- Finance: Balance (escrow, card, savings, payoff tiles from the finance cards + budget.md notes) | Chat with a compact balance strip.
- Jobs: Pipeline (Job Hunt catalogue by stage: Shortlist, Ready, Applying, Applied, Viewed, Interview, Rejected; funnel card) | Chat with a status line.
- Flat: its cards above the chat (extension point: give it its own screen kind once it has a data source).
- Docs (app-only tab): Docs store list by category with search, preview with text and thumbnails, files open in a new tab. No chat.
- Chat: plain chat.

Data comes from the bot over the same relay: `core/webfiles.py` (`wf_roots/tree/file/git/diff/turn`, `wf_tasks` with `mode` = jobs of that tab + per-tab counts, `wf_docs`/`wf_doc`; project roots only, no credentials/keys/sessions/data, size caps, secret values redacted), `jobs_list` (Job Hunt) and the cards payload (`today` request, Food/Finance/Jobs/Flat only).

Keys: Enter sends, Shift+Enter new line, Ctrl+V or drag-drop of an image attaches it (thumbnail with ✗ shown at once from the local blob; in the background it is scaled to 2560 px JPEG 0.85, small PNGs kept, and uploaded straight to bloody (`/up` next to the direct socket; ntfy `<topic>-att` only as a fallback, its quotas lost photos) with a thin progress line; Send never waits: the bubble shows the image, the `photo` request names the uploaded `urls` once they are up, bytes as a fallback, also PUT to bloody's `/up` first; the text becomes the caption; Russian typed on the English layout is also fixed by the bot, which sends `heard` with the fixed text for the bubble), Tab takes the suggested prompt, Esc closes popover / file view / Food sub-page / Docs preview, then returns to the tab's first view. Tabs: Ctrl+Tab / Ctrl+Shift+Tab and Ctrl+PageDown / Ctrl+PageUp cycle with wrap-around (also while typing), Alt+1..9 jumps, Alt+Up/Down steps. Views of a tab: Alt+first letter (C chat, F files, T tasks, B balance, P pipeline), Alt+[ / Alt+] step. Typing anywhere goes to the input.
