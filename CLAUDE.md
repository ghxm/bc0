# bc0: train price monitor for bahn.de

Personal browser extension for Chrome and Firefox (Manifest V3, plain JavaScript, no build step, one code base) that watches prices of selected Deutsche Bahn connections and notifies when a price goes under the user's alert price.

## Read first

- `tasks/todo.md` holds the current plan and progress.
- `tasks/lessons.md` holds project-specific corrections. Read it at session start.

## How it works

- Prices come from bahn.de's internal interface (`/web/api/angebote/fahrplan` for the search, a second call for fare details), called from the user's own Chrome.
- Requests from non-browser clients (curl, servers) are blocked by DB's bot filter. Do not try to disguise clients.
- Checks run in rounds, one watch at a time. The interval is set in the popup (1 to 24 hours, default 3 to 4 hours, minimum 1 hour by the user's decision). A background tab of the extension's own gets 15 seconds after loading before its first check, so DB's bot filter trusts the page (2026-11-22, after refusals every morning). On a refusal it retries once after 60 seconds, then pauses: 1 hour, doubling with each further refusal up to 24 hours (`pauseLength`, user's decision 2026-11-21, since manual refreshes often worked soon after a refusal). A successful check ends the pause and starts the next one at 1 hour again. Scheduled checks need five minutes of uninterrupted wake time and a network connection, because macOS wakes a sleeping Mac briefly every 15 minutes and checks in those wakes were refused (2026-11-15).
- A check finds the watched connection in the search answer by departure time and trains. bahn.de has no stable connection id. If a timetable update moved the arrival, the watch takes over the new arrival (user's decision, 2026-11-18, after ICE 612 moved from 12:04 to 12:06) and its card gets a note. Notes are a list per watch (`notes`, at most 5, `addNote` in `background.js`), each with a date and a × that dismisses it (user's decision, 2026-11-19). A changed departure or train still gives "not found".
- Every check attempt is logged (`log` in local storage, last 200, `logCheck` in `background.js`): time, connection, tab (`own` or `open`), how long the own tab's page was open, how long the Mac was awake, outcome and refusal text. The user saves it with "Export log" in edit mode. Ask for it when refusals need explaining.
- Recorded fares are Super Sparpreis and Sparpreis. The Flexpreis is recorded as a baseline for comparison only.
- Alerts are Chrome desktop notifications. A price notification comes only when the cheapest saver fare goes under the watch's alert price, and again only after it was above it in between (user's decision, 2026-11-16). Rises and other changes are shown in the popup only. A watch without an alert price sends no price notifications. "Not found" and "paused" notifications are sent regardless, but do not count toward the toolbar badge (user's decision, 2026-11-18). A Pushover push is a possible version 2.

## Files

- `shared.js` holds what all parts use: fare list, storage defaults, price formatting, small helpers. It is loaded before `content.js`, by `popup.html`, and by `background.js` through `importScripts`.
- `capture.js` runs in the page (main world, document start), reads the page's own search request and answer, and hands a reduced form to `content.js` once.
- `content.js` adds the "Monitor price" buttons and sends new watches to the background. Its buttons ignore scripted clicks. All interface and store texts use "monitor" wording ("Monitor price", "Price is monitored", "monitored connections", user's decision 2026-12-07 and 2026-12-08). The name says "monitor" too (renamed 2026-12-08). In code a monitored connection is still a `watch`.
- `background.js` checks every watch it is sent before storing it, schedules and runs checks, validates their results, stores readings and notifies.
- `popup.*` shows the list and plot.
- `icons/` holds the toolbar icon as an SVG source and PNG files in 16, 32, 48 and 128 px. Unread alert price notifications are counted (`unread` in storage, `countUnread` in `background.js`) and shown as a number in Chrome's red badge until the popup is opened (`showUnread` in `shared.js`). A notification click opens the list at its watch (`popup.html#watch=<id>`). To render the PNG files, take a 512 px screenshot of the SVG with headless Chrome on a transparent background and scale it down with `sips -z`. The icons use no DB logo or lettering.
- Firefox (158 or later) runs the same files. `manifest.json` lists both `service_worker` (Chrome) and `scripts` (Firefox) for the background, and `browser_specific_settings.gecko` holds the add-on id. In Chrome `background.js` loads `shared.js` through `importScripts`. The background stops when idle for 30 seconds, so `sleep` touches storage every 20 seconds during long waits. The CSV and log exports save straight from the popup in Chrome and through a tab in Firefox. The Firefox plan is in the side-session notes (`firefox-plan.md`).
- Checks run inside a bahn.de tab through `chrome.scripting.executeScript`, in the extension's isolated world. Calls from the service worker itself are refused by DB (tested 2026-11-13).
- After code changes the extension must be reloaded. Development aid: in a bahn.de tab (Claude in Chrome, the profile that has the extension; the Browser 1 or 2 labels change between sessions, so check that `XMLHttpRequest.prototype.open` is not native code there), run `document.dispatchEvent(new Event('dbpw-dev-reload'))`, then reload that tab. Check syntax of all files first. Tell the user before reloading, since an open popup closes and open bahn.de tabs need a refresh. Fallback is the reload arrow at `chrome://extensions`.

- `build.sh` packs the extension files into `dist/bc0-<version>.zip` for the stores (`dist/` is not tracked). `store/` holds the listing texts (`listing.md`), the privacy policy (`privacy.md`) and the store images (`store/images/`, made with `.claude-tmp/store-shot.html` from the popup test page with `?store`). Check the zip with `npx web-ext lint` on an unpacked copy: the only expected warning is Firefox ignoring `service_worker`.

## Releases

- `.github/workflows/check.yml` runs on every push to `main` and every pull request: syntax, `tests/background-test.js`, `build.sh` and Mozilla's lint.
- `.github/workflows/release.yml` runs on a tag `v<version>` that matches `manifest.json`. It builds the zip, creates a GitHub release with it, signs it on AMO as unlisted and attaches the signed `.xpi`, and uploads it to the Chrome Web Store for review.
- To release: raise `version` in `manifest.json`, commit, then `git tag v<version>` and `git push origin v<version>`, with the user's go-ahead.
- Store secrets, set by the user in the repository settings (never by Claude): `AMO_API_KEY`, `AMO_API_SECRET` (AMO Developer Hub), `CHROME_EXTENSION_ID`, `CHROME_PUBLISHER_ID`, `CHROME_CLIENT_ID`, `CHROME_CLIENT_SECRET`, `CHROME_REFRESH_TOKEN` (Google Cloud OAuth client and the Chrome Web Store dashboard). A store job skips itself while its secrets are missing. The first Chrome version must be uploaded by hand, since the Chrome API cannot create an item.

## Testing

- `node tests/background-test.js` runs the background part against a simulated browser, in both a Chrome and a Firefox setup. GitHub Actions runs it on every push. Run it after every change to `background.js` or `shared.js`.
- `.claude-tmp/popup-test.html` shows the popup with simulated data. Serve the project folder and open it. Its header markup mirrors `popup.html` and must be kept in step.
- `.claude-tmp/content-test.html` loads `content.js` against one made-up result card, with no contact to bahn.de. Add `?answer=limit` to simulate the 50 watch limit. Real clicks and keys are needed, since the buttons ignore scripted ones.
- `.claude-tmp/ui-review/` holds the independent UI review of 2026-11-15: `shots/` before, `after/` after the fixes, `after-shoot.sh NAME HEIGHT PRE POST` to take more.
- CSV export: opened with `?csv`, the test page clicks "Export CSV" and writes the file it would save into the page, base64-encoded. Load it in headless Chrome with `--dump-dom`, decode it, and read the result with `.claude-tmp/csv/read-check.R` (run R with `LANG=en_US.UTF-8`, since the tool shell has no language set).
- The real popup cannot be opened from outside. The user has to look at it.

## Rules

- Name is "bc0: train price monitor for bahn.de" (user's decision 2026-12-08, for the stores). No "DB" in the name, no DB logo, and texts say the extension is not affiliated with Deutsche Bahn.

- The extension is loaded unpacked by the user. Do not change browser settings.
- Git repository with a public GitHub remote, `ghxm/bc0` (created 2026-12-07, public since 2026-12-08, so the store privacy policy has a public link). No commits or pushes without the user's go-ahead. `tasks/` and `.claude-tmp/` are not tracked.
- Temporary files go to `./.claude-tmp/`.
- Stored price history is raw data. Never modify it for tests. Use a copy.
