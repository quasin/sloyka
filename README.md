# Sloyka — Fresh News / Слойка — Свежие Новости

A personal news AI aggregator for the desktop: RSS/Atom feeds in, a ranked, summarized, DeepSeek-written briefing out.

Built with **Electron + TypeScript + DeepSeek** (OpenAI-compatible chat completions API).

![Sloyka main view](docs/screenshot.png)

## Features

- **Feed aggregator** — RSS 2.0, Atom and RSS 1.0/RDF feeds, HTML sanitized to readable text, duplicate stories removed, 6 preset sources (Hacker News, BBC World, The Verge, Ars Technica, TechCrunch, Meduza). Add your own feeds or import an OPML subscription file.
- **AI summaries** — every story gets a 3–5 bullet summary, key points, a "why it matters" line, tags, sentiment and a 0–100 relevance score for your interests, written by DeepSeek (`deepseek-chat` by default, `deepseek-reasoner` supported).
- **For You ranking** — stories sorted by AI relevance to your personal interest profile; "AI Rank" re-scores the latest 50 on demand.
- **AI Digest** — one click turns your top stories into a themed personal briefing with sections, item insights and clickable links back to each source. Digests are saved as history.
- **Local mode** — without an API key Sloyka still works: summaries, tags and a grouped digest are generated locally with an extractive summarizer. Every AI panel is clearly labelled as local vs. DeepSeek.
- **Reader drawer** — full excerpt, hero image, AI briefing, star, open-original, re-summarize.
- **Automatic background refresh** — configurable interval (or 0 to turn it off), auto-summarize of new stories (limit per refresh), auto-ranking of new stories when a key is configured.
- **Search, filters, unread/starred views** — persistent state in a single JSON file.
- **Russian and English output** — summaries/digests can match the article language, or be forced to English or Russian.

![AI Digest view](docs/screenshot-digest.png)

## Quick start

```bash
npm install
# npm 12+ blocks install scripts by default, so Electron's binary may not be downloaded:
node node_modules/electron/install.js

npm run build
npm start          # builds and launches the app
```

Dev loop: `npm run dev` rebuilds main/preload/renderer on change (watch mode); launch `npx electron .` separately.

### Configure DeepSeek

Either:

- open **Settings** in the app and paste an API key (stored locally), or
- export `DEEPSEEK_API_KEY` in the environment before launching.

`Test connection` in Settings verifies the key/model before saving. Advanced settings let you change the API base URL (any OpenAI-compatible `/chat/completions` endpoint).

Environment variables:

| Variable | Purpose |
| --- | --- |
| `DEEPSEEK_API_KEY` | Fallback API key when none is stored in Settings |
| `SLOYKA_DEEPSEEK_BASE_URL` | Override API base URL (e.g. a proxy or mock server) |
| `SLOYKA_DATA_DIR` | Override the data folder (default: Electron `userData`) |
| `SLOYKA_DEVTOOLS=1` | Open DevTools on launch |

### Where data lives

`<userData>/state.json` — settings, sources, articles, digests. On Linux that is `~/.config/sloyka/state.json`. The file is written atomically with mode `0600` because it may contain your API key in plain text. A corrupt state file is backed up as `state.json.corrupt-<ts>` and replaced with defaults instead of crashing the app.

Removing the app does not delete this folder; delete it to reset Sloyka.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build` | Bundle main, preload and renderer with esbuild into `dist/` |
| `npm start` | Build and launch Electron |
| `npm run dev` | esbuild watch mode for all three bundles |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm test` | Unit tests (node:test): store, feed parser, prompts/normalization, DeepSeek client against a mock fetch |
| `npm run test:e2e` | Full Electron E2E with Playwright: local feed server + mock DeepSeek server, screenshots in `e2e/artifacts/` |

## Architecture

```
src/
  shared/types.ts        Shared data model + typed IPC contract (SloykaApi)
  main/
    index.ts             App lifecycle, window, IPC handlers, refresh scheduler, AI task orchestration
    store.ts             JSON persistence, dedupe/pruning, settings sanitization
    feeds.ts             RSS/Atom/RDF + OPML parsing, HTML → text, HTTP fetching
    deepseek.ts          OpenAI-compatible chat client: retries, timeouts, JSON extraction, error messages
    ai.ts                Prompts + validation for summaries, ranking, digests; local extractive fallback
  preload/index.ts       contextBridge → window.sloyka (contextIsolation on, nodeIntegration off)
  renderer/
    index.html           Static shell
    styles.css           Dark warm theme, drawer, modal, digest styles
    app.ts               State, rendering, event delegation, settings/forms, toasts
tests/                   Unit tests
e2e/run.mjs              Playwright Electron E2E (feed server, mock DeepSeek, persistence, local mode)
```

Flow: renderer calls `window.sloyka.*` → IPC → main updates `Store` → broadcasts `app:event` (`state-changed`, `article-updated`, `refresh-*`, `ai-progress`, `digest-updated`, `toast`) → renderer re-renders touched parts.

Refresh: enabled sources fetched in parallel (20 s timeout, per-feed limit) → new items deduped and stored → `postRefreshAi` queues local or DeepSeek summaries for the newest `summarizeLimit` stories, then batch-ranks unranked stories when an API key is present.

DeepSeek integration details:

- `POST {baseUrl}/chat/completions` with `response_format: { type: "json_object" }` for every structured task.
- JSON responses are validated and normalized defensively (unknown ids dropped, relevance clamped 0–100, empty sections removed) so a sloppy model reply cannot corrupt stored state.
- One retry policy for 429/5xx/network errors with backoff; 401/402 fail immediately with a readable message.
- If an AI call fails, the story keeps a local summary and shows the error on the AI panel instead of an empty card.
- Digest prompts reference stories only by id; ids not present in the input are discarded.

## Keyboard shortcuts

`/` focus search · `r` refresh feeds · `Esc` close drawer or modal

## Notes and limitations

- Articles store the feed-provided text (up to 6000 chars); Sloyka does not scrape full article pages behind paywalls.
- The API key is stored in `state.json` (mode 0600), not in the OS keychain.
- Feed titles/descriptions vary widely; the parser handles RSS 2.0, Atom 1.0 and RSS 1.0/RDF, but a non-standard feed may still need to be added manually and verified (the Add Source dialog tests the feed before saving).
- Verified against local feed servers and a mock DeepSeek server in tests; a live DeepSeek key was not available in the build environment.

## License

MIT — see [LICENSE](LICENSE).
