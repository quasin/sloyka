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
- **Reader drawer & full article** — full excerpt, hero image, AI briefing, star, open-original, re-summarize. With a 2Captcha MCP key Sloyka also renders the full article page into a single-file HTML (images and CSS inlined), strips cookie banners, popups and ad containers, saves it locally, and opens it in a large reader inside the main window ("Полная новость" / "Full article"). With the Russian interface and a DeepSeek key the full article is translated into Russian as well.
- **Automatic background refresh** — configurable interval (or 0 to turn it off), auto-summarize of new stories (limit per refresh), auto-ranking of new stories when a key is configured.
- **Tray icon** — always visible in the system tray with Show / Hide / Refresh / Quit actions; minimizing the window hides it to the tray, clicking the icon brings it back.
- **Installers for Linux, Windows and macOS** — electron-builder config producing AppImage/deb, NSIS installer and dmg/zip (see Building installers).
- **Auto-update from GitHub Releases** — packaged AppImage and Windows installer builds check [github.com/quasin/sloyka/releases](https://github.com/quasin/sloyka/releases) on startup and every 6 hours, download new versions in the background and offer a one-click restart (sidebar button, or *Check for updates* in Settings and Help).
- **Search, filters, unread/starred views** — persistent state in a single JSON file.
- **English and Russian interface** — switch the UI language with the EN/RU toggle in the sidebar footer or in Settings (Auto follows the system locale). The whole interface, dates, plurals, dialogs, toasts and error messages are localized.
- **Automatic Russian translation** — with the Russian interface and a DeepSeek key, Sloyka translates every news title and article text into Russian, regenerates existing AI summaries in Russian and writes digests in Russian. The original title and text stay available (translated text has an "Оригинал" expander), and translations are cached in state so switching back to English restores the originals instantly.
- **Local mode without a key** — Russian UI still works, but news stays in its original language (Sloyka tells you a key is needed for translation).

![AI Digest view](docs/screenshot-digest.png)

Russian interface with translated news:

![Russian interface](docs/screenshot-ru.png)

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
| `npm test` | Unit tests (node:test): store, feed parser, prompts/normalization, translation, i18n/plurals, DeepSeek client against a mock fetch |
| `npm run test:e2e` | Full Electron E2E with Playwright: local feed server + mock DeepSeek server, English + Russian interface + translation + local mode, screenshots in `e2e/artifacts/` |
| `npm run icons` | Regenerate app/tray icons in `assets/` from the SVG sources (Inkscape or ImageMagick + Python) |
| `npm run dist` | Build installers for the current platform into `release/` (electron-builder) |
| `npm run dist:linux` | Linux AppImage + `.deb` |
| `npm run dist:win` | Windows NSIS installer (x64) |
| `npm run dist:mac` | macOS `.dmg` + `.zip` |
| `npm run release` | Build for the current platform and publish a GitHub Release (needs `GH_TOKEN`) |

## Building installers

Distributions are built with [electron-builder](https://www.electron.build/), configured in the `build` section of `package.json`. Output goes to `release/` (gitignored) as `Sloyka-<version>-<os>-<arch>.<ext>`.

```bash
npm run dist:linux   # release/Sloyka-<version>-linux-x86_64.AppImage, Sloyka-<version>-linux-amd64.deb
npm run dist:win     # release/Sloyka-<version>-win-x64.exe (NSIS installer)
npm run dist:mac     # release/Sloyka-<version>-mac-<arch>.dmg / .zip
```

- **Linux** builds on any Linux host (verified here: AppImage + deb; the deb installs `/usr/share/applications/sloyka.desktop` and hicolor icons).
- **Windows** installers can be built on Windows, or on Linux with `wine` installed (NSIS needs wine; without it the build stops at `wine process failed ENOENT`). The unpacked app is produced either way in `release/win-unpacked/`.
- **macOS** builds must run on macOS (`.dmg`/`.zip`, category `public.app-category.news`). No signing/notarization certificate is configured, so builds are unsigned/ad-hoc; sign and notarize before distributing.
- **CI releases**: pushing a `v<version>` tag runs `.github/workflows/release.yml`, which builds Linux x64/arm64, Windows x64/arm64 and macOS x64/arm64 on GitHub-hosted runners and uploads all installers plus `latest-linux.yml`, `latest-linux-arm64.yml`, `latest.yml` and `latest-mac.yml` to the GitHub Release. Release notes are always written in English.
- Bundle contents: `dist/` (main/preload/renderer) + `package.json` in an asar; tray and window icons are shipped via `extraResources` in `resources/assets/`.
- Icons: `assets/icon.svg` (app icon → `icon.png` 1024, `icon.ico`, `icon.icns`) and `assets/tray*.svg` (tray icons; macOS uses a monochrome template image). Regenerate with `npm run icons`.

## Auto-update

Releases are published to GitHub Releases and consumed by [electron-updater](https://www.electron.build/auto-update) (`publish` in `package.json` points at `quasin/sloyka`).

- On launch (after ~5 s) and every 6 hours a packaged AppImage or Windows NSIS install checks the latest GitHub Release, downloads the update in the background and shows **Restart to update to X.Y.Z** in the sidebar footer. On quit the update is installed automatically (`autoInstallOnAppQuit`).
- **Settings → Updates** and **Help → Check for Updates…** trigger a manual check and show the current status.
- Supported builds: **AppImage** on Linux (requires the `APPIMAGE` env var, set by the AppImage runtime) and **Windows NSIS** installer. The `.deb` package, unpacked/dev runs and unsigned macOS builds do not self-update — they report the "update manually from GitHub Releases" message instead.
- Publishing: bump `version` in `package.json`, commit, tag `v<version>`, and push the tag. The `Release` GitHub Actions workflow builds Linux x64/arm64, Windows x64/arm64 and macOS x64/arm64 installers and uploads them (with `latest-*.yml` metadata) to the GitHub Release; the release description is written in English. For a local single-platform publish, run `GH_TOKEN=$(gh auth token) npm run release`.

## Tray icon

The tray (system notification area) icon is always present while Sloyka runs, independent of the window state. Its menu offers **Show Sloyka**, **Hide to tray**, **Refresh feeds** and **Quit**; clicking the tray icon or launching Sloyka a second time restores the window. Minimizing the window hides it to the tray instead of the taskbar (if no tray icon can be created, e.g. an unsupported desktop environment, the window minimizes normally). Menu labels follow the interface language. Closing the window still quits on Windows/Linux (on macOS the app stays in the Dock, as usual).

## Architecture

```
src/
  shared/types.ts        Shared data model + typed IPC contract (SloykaApi)
  main/
    index.ts             App lifecycle, window, tray, IPC handlers, refresh scheduler, AI task orchestration
    updater.ts           electron-updater wrapper: GitHub Releases checks, download progress, quit-and-install
    store.ts             JSON persistence, dedupe/pruning, settings sanitization
    feeds.ts             RSS/Atom/RDF + OPML parsing, HTML → text, HTTP fetching
    deepseek.ts          OpenAI-compatible chat client: retries, timeouts, JSON extraction, error messages
    ai.ts                Prompts + validation for summaries, ranking, digests, Russian translation; local extractive fallback
    deepseek.ts          Localized API errors; shared by all AI tasks
  shared/i18n.ts         EN/RU message catalogue, resolveUiLanguage(), Russian pluralization
  preload/index.ts       contextBridge → window.sloyka (contextIsolation on, nodeIntegration off)
  renderer/
    index.html           Static shell
    styles.css           Dark warm theme, drawer, modal, digest styles
    app.ts               State, rendering, event delegation, settings/forms, toasts, i18n
tests/                   Unit tests
e2e/run.mjs              Playwright Electron E2E (feed server, mock DeepSeek, persistence, local mode)
```

Flow: renderer calls `window.sloyka.*` → IPC → main updates `Store` → broadcasts `app:event` (`state-changed`, `article-updated`, `refresh-*`, `ai-progress`, `digest-updated`, `toast`) → renderer re-renders touched parts.

Localization & translation flow: `settings.uiLanguage` is `auto | en | ru`; both renderer (`navigator.language`) and main (`app.getLocale()`) resolve it the same way. Main derives the AI output language from the resolved UI language (`ru` → Russian prompts). When the Russian interface is active with a DeepSeek key:

- new/re-summarized stories send the Russian language rule in the analyze/rank/digest prompt and record `summaryLang` on the article;
- switching to Russian (or saving settings while in Russian) queues `translateRecentMissing()` and `refreshRussianSummaries()` for recent stories: a dedicated `translateArticleWithAi()` call stores `ruTitle`/`ruContent`/`translationStatus`, and summaries made under another language rule are regenerated in Russian; stories already written in Russian (`isRussianArticle()`, Cyrillic letter share ≥ 30%) are skipped and never sent for translation;
- the renderer shows `ruTitle`/`ruContent` when the UI is Russian (falling back to the original while translation is pending or unavailable), with a translation chip, an error note, and a collapsible original text;
- without an API key nothing is translated and the original text is shown.

Refresh: enabled sources fetched in parallel (20 s timeout, per-feed limit) → new items deduped and stored → `postRefreshAi` batch-ranks every unranked story (all pages of 50) when an API key is present, then auto-summarizes every `idle` story with DeepSeek (three at a time, newest first). Without a key it assigns local heuristic relevance scores and queues local extractive summaries for every `idle` story; saving settings also triggers this pass.

DeepSeek integration details:

- `POST {baseUrl}/chat/completions` with `response_format: { type: "json_object" }` for every structured task (summaries, ranking, digests and Russian translation).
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
- Russian translation covers the article title, up to ~3500 characters of feed text, and (when a full article has been loaded) its readable text blocks; the full original remains accessible via "Оригинал" / "Open original".
- Full-article cleanup removes cookie banners, popups and common ad containers/iframes by DOM structure and heuristics; unusual site-specific popups may still require clicking "Refresh" after the site changes its markup.
- Translation and re-summarizing existing stories on first switch to Russian consume DeepSeek tokens (bounded to the 12–15 most recent stories per switch/save).
- Verified against local feed servers and a mock DeepSeek server in tests; a live DeepSeek key was not available in the build environment.

## License

MIT — see [LICENSE](LICENSE).
