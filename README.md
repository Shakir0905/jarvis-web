# Jarvis web

PWA client for the Jarvis relay (same encrypted ntfy protocol as the iPhone app). Static files, no secrets: pairing code is entered once in the browser and kept in localStorage.

Icons: `python3 tools/make_icons.py`.

Files panel (session tabs, folder button in the header): read-only file tree and viewer with syntax highlighting, git status, uncommitted diff, last 30 commits and what Claude edited in the last reply; unified or split diff. Tasks tab: running background jobs (progress, ETA), jobs done in the last 24 h, To test lines and items that need the owner. Both are served by the bot (`core/webfiles.py`, `wf_*` requests) over the same relay: project roots only, no credentials/keys/sessions/data, 1 MB cap, secret values redacted.
