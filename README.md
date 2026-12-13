# Gemini 4 Neon — Always High Thinking

A Tampermonkey userscript for the Gemini web app (`https://gemini.google.com`) that ensures **Gemini 4 Neon** uses thinking level **High** on page load, SPA route changes (such as starting a new chat), and manual switches to Neon.

Includes a standalone DevTools discovery snippet ([`discover.js`](discover.js)) for re-tuning selectors after any Google UI change, and a headless Chromium fixture test suite ([`tests/acceptance.sh`](tests/acceptance.sh)).

---

## Install

- **Public Gist:** <https://gist.github.com/red4711/757892fe862a0a76273bf5745c02c712>
- **One-click Tampermonkey Raw Install URL:** <https://gist.githubusercontent.com/red4711/757892fe862a0a76273bf5745c02c712/raw/gemini-neon-high.user.js>

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension (Chrome, Edge, Firefox, or Brave).
2. Open the one-click raw install URL above (Tampermonkey will prompt to install `gemini-neon-high.user.js`), or copy [`gemini-neon-high.user.js`](gemini-neon-high.user.js) into **Tampermonkey Dashboard -> Create a new script**.
3. Save (`Ctrl+S` / `Cmd+S`) and reload `https://gemini.google.com/app`.

---

## Configuration

All user-tunable settings live in the `CONFIG` block at the top of [`gemini-neon-high.user.js`](gemini-neon-high.user.js):

| Key | Default | Description |
| --- | --- | --- |
| `MODEL_LABEL` | `'Gemini 4 Neon'` | Target model display name. |
| `MODEL_ALIASES` | `['Gemini 4 Neon', '4 Neon', 'Deeper analysis']` | Case-insensitive aliases matched against mode menu items (live `/app` shows `"Deeper analysis"` with sublabel `"4 Neon"`). |
| `LEVEL_LABEL` | `'High'` | Target thinking level (`low \| medium \| high \| xhigh`). Word-boundary matching guarantees `"High"` never matches `"XHigh"`. |
| `LEVEL_ALIASES` | `['High']` | Additional locale/UI aliases if your account labels High differently. |
| `ENFORCE_MODEL` | `true` | When `true`, selects Gemini 4 Neon on load / SPA route change before setting High. Set to `false` to leave other models untouched and only enforce High whenever Neon is active or selected. |
| `SELECTORS` | `{ ... all null }` | Optional explicit CSS selector overrides captured from `discover.js` if Google changes DOM markup. |
| `STORAGE_OVERRIDES` | `[]` | Optional client-storage fast-path hooks (currently unused because Gemini persists selection server-side; see below). |
| `DEBOUNCE_MS` / `MAX_ATTEMPTS_PER_STATE` / `COOLDOWN_MS` | `350` / `3` / `1500` | Anti-loop timing guards. |
| `TOGGLE_HOTKEY` | `Alt+Shift+N` | Keyboard shortcut to pause/resume without uninstalling. |
| `DEBUG` | `false` | Set `true` for verbose `[gemini-neon-high]` console logging. |

---

## Pause / Disable (Without Uninstalling)

Choose any of the three controls:

1. **Tampermonkey menu:** Click the Tampermonkey toolbar icon on `gemini.google.com` -> **Pause Gemini 4 Neon High** (or **Resume Gemini 4 Neon High**).
2. **Keyboard shortcut:** Press `Alt+Shift+N` on `gemini.google.com` (shows a brief status toast).
3. **DevTools Console:** Run `window.__geminiNeonHigh.pause()` / `window.__geminiNeonHigh.resume()` / `window.__geminiNeonHigh.toggle()`.

Pause state persists across page reloads via `GM_setValue` (with `localStorage` fallback under key `gemini_neon_high_paused`).

---

## Exact Revert (One-Line)

**One-line revert:** In Tampermonkey Dashboard, disable or delete **Gemini 4 Neon — Always High Thinking** and reload `https://gemini.google.com/app` (optionally run `localStorage.removeItem('gemini_neon_high_paused')` in DevTools Console to remove the pause flag).

Because the script makes no permanent changes to Gemini's server-side preferences beyond selecting Neon + High through the normal UI, disabling or deleting the userscript reverts browser behavior immediately.

---

## Re-tuning After a Google UI Change (`discover.js`)

If Google changes labels, roles, or `data-test-id` attributes:

1. Open `https://gemini.google.com/app` (signed in).
2. Open DevTools Console (`F12` -> **Console**).
3. Paste the full contents of [`discover.js`](discover.js) and press **Enter**.
4. Inspect the printed JSON report (`dom.beforeOpen`, `dom.afterOpen`, `dom.afterThinkingExpand`, `storage`, and `suggestedConfigSelectors`) and copy any updated labels or CSS selectors into `CONFIG.MODEL_ALIASES`, `CONFIG.LEVEL_ALIASES`, or `CONFIG.SELECTORS` in `gemini-neon-high.user.js`.

`discover.js` runs completely standalone (no dependency on the userscript) and automatically redacts sensitive key/value patterns and never prints cookie values.

---

## Running the Local Fixture Tests

```bash
bash tests/acceptance.sh
```

Requires Node.js (v22+ with built-in `WebSocket`) and a Chromium/Chrome binary (`/usr/local/bin/chromium` or set `CHROME_BIN=/path/to/chrome`). (In the flat GitHub Gist, `tests/acceptance.sh`, `tests/fixture.html`, and `tests/run-fixture-test.mjs` are uploaded as `tests-acceptance.sh`, `tests-fixture.html`, and `tests-run-fixture-test.mjs`.)

---

## Verified / Unverified

### Verified

- **Persistence architecture (measured live on `https://gemini.google.com/app` + public client bundles):**
  - Audited `localStorage`, `sessionStorage`, `IndexedDB`, and client-readable cookies on live `https://gemini.google.com/app`. None store the active model or thinking level (`localStorage` only holds theme/banner/reset telemetry keys such as `Bard-Color-Theme` and `last_mode_reset_token`).
  - Inspected Gemini's public client-side `vLefie` bundle (`bardModeService` / `_.$J`): selected mode (preference fields `100`/`165`/`332`/`334`) and thinking level (preference field `265`) persist **server-side per account**. Driving the UI is therefore the required client-side path.
- **Mode picker DOM (measured live on unauthenticated `https://gemini.google.com/app`):**
  - `<bard-mode-switcher>` -> `button[data-test-id="bard-mode-menu-button"]` (`aria-label="Open mode picker, currently ..."`, `aria-controls="ng-menu-..."`), active label in `[data-test-id="logo-pill-label-container"]`.
  - Opening the button mounts `.cdk-overlay-pane` -> `[data-test-id="bard-mode-desktop-gem-menu"]` -> `<gem-menu role="menu" data-test-id="gem-mode-menu">` containing `<gem-menu-item role="menuitemradio" data-mode-id="..." data-test-id="bard-mode-option-...">` items including `"Deeper analysis"` / sublabel `"4 Neon"`.
- **Thinking-level picker DOM (measured from live public `TRJwtb` Angular component templates):**
  - Both layouts present in Gemini's production bundle are supported:
    1. Luminous `gem-menu` item with `value="thinking_level"` (submenu on desktop / expandable section on mobile).
    2. `<thinking-level-picker>` component (`[data-test-id="thinking-level-container"]`, `.thinking-level-header[role="menuitem"]`, `[data-test-id="thinking-level-current"]`, `[data-test-id="thinking-level-list"]`, `[data-test-id="thinking-level-option"]`, `[data-test-id="thinking-level-option-title"]`, `[data-test-id="thinking-level-check"]`).
- **Automated syntax & headless-Chromium fixture tests (`bash tests/acceptance.sh`):**
  - `node --check` passes on `gemini-neon-high.user.js`, `discover.js`, and `tests/run-fixture-test.mjs`.
  - Headless Chromium fixture suite verifies `model=Gemini 4 Neon`, `thought_level=high` across both UI layouts (`gem-menu` submenu and `<thinking-level-picker>`), confirms `"High"` does not match `"XHigh"`, confirms 0 extra clicks on prompt keystrokes, confirms SPA `history.pushState` re-application, confirms pause/resume toggle, confirms signed-out locked option stops without looping, confirms `ENFORCE_MODEL=false` triggers on manual switch to Neon, and confirms standalone `discover.js` execution.

### Unverified (Pending Live Authenticated Verification)

- **Live authenticated `https://gemini.google.com/app` session:** No authenticated Google account session was available on the build host (and no account was created or login wall bypassed). On the unauthenticated page, `4 Neon` renders locked (`aria-disabled="true"`), so the unlocked thinking-level submenu has **not** yet been clicked on a live signed-in session.
- **Account-specific display copy for High:** Inferred from the model contract (`low | medium | high | xhigh`) and `TRJwtb` templates; if your signed-in account or locale displays a different label (for example `"Extended"` instead of `"High"`), add that string to `CONFIG.LEVEL_ALIASES`.
- **Post-selection menu behavior on live signed-in session:** The fixture models both the menu closing after model selection and staying open; live authenticated timing may require adjusting `CONFIG.DEBOUNCE_MS` or `CONFIG.MENU_WAIT_MS`.

#### Live Verification Steps for the Owner

1. Install `gemini-neon-high.user.js` in Tampermonkey and open `https://gemini.google.com/app` while signed into your Google account.
2. Confirm the mode pill settles on **4 Neon** (or **Deeper analysis**) and opening the mode picker shows thinking level **High** selected.
3. In DevTools Console, run `window.__geminiNeonHigh.getState()` and confirm `status: "resolved"`, `model: "Gemini 4 Neon"`, `thought_level: "high"`.
4. If it does not resolve (for example due to localized labels or a newer A/B menu layout), paste [`discover.js`](discover.js) into DevTools Console, inspect `afterOpen` and `afterThinkingExpand`, and update `CONFIG.MODEL_ALIASES` / `CONFIG.LEVEL_ALIASES` / `CONFIG.SELECTORS`.
