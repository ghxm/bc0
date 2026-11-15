# DB price watch

Personal Chrome extension (Manifest V3, plain JavaScript, no build step) that watches prices of selected Deutsche Bahn connections and notifies on changes.

## Read first

- `tasks/todo.md` holds the current plan and progress.
- `tasks/lessons.md` holds project-specific corrections. Read it at session start.

## How it works

- Prices come from bahn.de's internal interface (`/web/api/angebote/fahrplan` for the search, a second call for fare details), called from the user's own Chrome.
- Requests from non-browser clients (curl, servers) are blocked by DB's bot filter. Do not try to disguise clients.
- Checks run in rounds, one watch at a time. The interval is set in the popup (1 to 24 hours, default 3 to 4 hours, minimum 1 hour by the user's decision). On a refusal it retries once after 15 seconds, then pauses for 24 hours. A successful check ends the pause. Scheduled checks need five minutes of uninterrupted wake time and a network connection, because macOS wakes a sleeping Mac briefly every 15 minutes and checks in those wakes were refused (2026-11-15).
- Recorded fares are Super Sparpreis and Sparpreis. The Flexpreis is recorded as a baseline for comparison only.
- Alerts are Chrome desktop notifications. A Pushover push is a possible version 2.

## Files

- `shared.js` holds what all parts use: fare list, storage defaults, price formatting, small helpers. It is loaded before `content.js`, by `popup.html`, and by `background.js` through `importScripts`.
- `capture.js` runs in the page (main world, document start), reads the page's own search request and answer, and hands a reduced form to `content.js` once.
- `content.js` adds the Monitor buttons and sends new watches to the background. Its buttons ignore scripted clicks.
- `background.js` checks every watch it is sent before storing it, schedules and runs checks, validates their results, stores readings and notifies.
- `popup.*` shows the list and plot.
- Checks run inside a bahn.de tab through `chrome.scripting.executeScript`, in the extension's isolated world. Calls from the service worker itself are refused by DB (tested 2026-11-13).
- After code changes the extension must be reloaded. Development aid: in a bahn.de tab (Claude in Chrome, the profile listed as Browser 2), run `document.dispatchEvent(new Event('dbpw-dev-reload'))`, then reload that tab. Check syntax of all files first. Tell the user before reloading, since an open popup closes and open bahn.de tabs need a refresh. Fallback is the reload arrow at `chrome://extensions`.

## Testing

- `node .claude-tmp/background-test.js` runs the background part against a simulated browser. Run it after every change to `background.js` or `shared.js`.
- `.claude-tmp/popup-test.html` shows the popup with simulated data. Serve the project folder and open it. Its header markup mirrors `popup.html` and must be kept in step.
- The real popup cannot be opened from outside. The user has to look at it.

## Rules

- The extension is loaded unpacked by the user. Do not change browser settings.
- No git repository and no commits unless the user asks.
- Temporary files go to `./.claude-tmp/`.
- Stored price history is raw data. Never modify it for tests. Use a copy.
