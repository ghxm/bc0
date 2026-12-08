// Runs background.js against a simulated browser and checks its behavior. Not part of the extension.
// Usage: node tests/background-test.js
// Runs all checks twice: as Chrome loads the background (service worker with importScripts) and as Firefox does
// (shared.js and background.js loaded one after the other, no importScripts).

const fs = require('fs');
const vm = require('vm');
const path = require('path');

const mode = process.argv[2];
if (!mode) {
  let code = 0;
  for (const browser of ['chrome', 'firefox']) {
    console.log(`\n== ${browser} ==`);
    const run = require('child_process').spawnSync(process.execPath, [__filename, browser], { stdio: 'inherit' });
    if (run.status !== 0) code = 1;
  }
  console.log(code ? '\nFAILED in at least one browser' : '\nall checks passed in both browsers');
  process.exit(code);
}

const root = path.join(__dirname, '..');
const local = {};
const session = {};
const env = { trace: [], openTabs: [], results: [], calls: [], notes: [], noteIcons: [], created: 0, removed: [], online: true, badge: '', opened: [] };
const listeners = {};
const event = (name) => ({ addListener: (fn) => { (listeners[name] = listeners[name] || []).push(fn); } });

const area = (store) => ({
  get: async (keys) => {
    if (typeof keys === 'string') return keys in store ? { [keys]: structuredClone(store[keys]) } : {};
    return Object.fromEntries(Object.entries(keys).map(([k, d]) => [k, k in store ? structuredClone(store[k]) : d]));
  },
  set: async (patch) => { Object.assign(store, structuredClone(patch)); },
  remove: async (keys) => { for (const k of [].concat(keys)) delete store[k]; },
});

const chrome = {
  storage: {
    local: area(local),
    // Session storage calls are traced, to see that long waits keep the background running.
    session: Object.fromEntries(Object.entries(area(session)).map(([name, fn]) => [name, (...a) => { env.trace.push('session'); return fn(...a); }])),
  },
  alarms: { get: async () => ({ name: 'tick' }), create() {}, onAlarm: event('alarm') },
  notifications: {
    create: (id, o) => { env.notes.push(`${o.title} | ${o.message.replace(/\n/g, ' / ')}`); env.noteIcons.push(o.iconUrl); },
    clear() {},
    onClicked: event('noteClick'),
  },
  tabs: {
    query: async () => env.openTabs.map((id) => ({ id })),
    create: async ({ url }) => { env.created += 1; env.opened.push(url); return { id: 99 }; },
    get: async () => ({ status: 'complete' }),
    remove: async (id) => { env.removed.push(id); },
  },
  windows: { create: async () => ({ tabs: [{ id: 98 }] }) },
  scripting: {
    executeScript: async ({ target }) => {
      env.calls.push(target.tabId);
      // A test can hold a check open to see what else can happen meanwhile.
      if (env.gate) await env.gate;
      const result = env.results.shift();
      if (result instanceof Error) throw result;
      return [{ result }];
    },
  },
  runtime: {
    onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed'),
    getURL: (p) => `chrome-extension://x/${p}`, reload() {},
  },
  action: {
    openPopup: async () => {}, setBadgeBackgroundColor() {}, setBadgeTextColor() {},
    setBadgeText: async ({ text }) => { env.badge = text; },
  },
};

const context = vm.createContext({
  chrome, console, structuredClone, AbortSignal, Intl, Date, Math, JSON, Object, Number, String, Array, Promise, Set, Map, Boolean, Error,
  crypto: { randomUUID: () => require('crypto').randomUUID() },
  navigator: { get onLine() { return env.online; } },
  // bahn.de answers for the matching test, made up from the shape of real answers.
  fetch: (...args) => env.fetch(...args),
  // Waits are skipped, so retries and pauses between checks do not slow the test down.
  // Their length is traced.
  setTimeout: (fn, ms) => { env.trace.push(`wait ${ms}`); fn(); },
  ...(mode === 'chrome' ? { importScripts: (file) => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context) } : {}),
});
// Firefox loads the files listed in the manifest's background scripts, in that order.
const files = mode === 'chrome' ? ['background.js'] : JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8')).background.scripts;
for (const file of files) vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context);

const ask = (message, sender = {}) => new Promise((resolve) => {
  const kept = listeners.message[0](message, sender, resolve);
  if (!kept) resolve();
});
const run = (code) => vm.runInContext(code, context);
const reset = () => Object.assign(env, { results: [], calls: [], notes: [], created: 0, removed: [] });

let failed = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail ? `  (${detail})` : ''}`);
};

const ok = (ssp, sp, flex = 163.3) => ({ outcome: 'ok', ssp, sp, flex });
const refused = { outcome: 'refused', detail: 'status 403: {"code":"OPS_BLOCKED"}' };
const future = '2099-12-04T08:19:00';
const good = {
  from: 'München Hbf', to: 'Köln Hbf', dep: future, arr: '2099-12-04T14:06:00', trains: ['ICE 1010', 'ICE 926'],
  klasse: 'KLASSE_2', url: 'https://www.bahn.de/buchung/fahrplan/suche#x', threshold: 95,
  request: { abfahrtsHalt: 'A', ankunftsHalt: 'B', klasse: 'KLASSE_2', reisende: [], bahnBonusToken: 'secret', somethingNew: 1 },
};
const warmSession = () => Object.assign(session, { lastTickAt: Date.now() - 60000, awakeSince: Date.now() - 600000 });

(async () => {
  // Creating watches
  env.openTabs = [5];
  env.results = [ok(99.99, 108.99)];
  await ask({ type: 'addWatch', watch: good }, { tab: { id: 5, windowId: 1 } });
  let w = local.watches[0];
  check('a valid watch is stored and checked at once', local.watches.length === 1 && w.readings.length === 1);
  check('the check ran in the open bahn.de tab, no tab of our own', env.calls.join() === '5' && env.created === 0);
  check('only known search fields are stored', Object.keys(w.request).sort().join() === 'abfahrtsHalt,ankunftsHalt,klasse,reisende', Object.keys(w.request).join());
  check('first reading above the alert price sends no notification', env.notes.length === 0, env.notes.join());
  check('no notification leaves the badge empty and nothing unread', env.badge === '' && !local.unread);
  const answers = [
    await ask({ type: 'addWatch', watch: { ...good, url: 'https://evil.example/' } }),
    await ask({ type: 'addWatch', watch: { ...good, dep: '2099-12-05T08:19:00', from: 'x'.repeat(500) } }),
    await ask({ type: 'addWatch', watch: good }),
  ];
  check('a wrong link, an oversized text and a duplicate are not stored', local.watches.length === 1);
  check('the page is told why a watch was not stored', answers.map((a) => a && a.problem).join() === 'invalid,invalid,exists', JSON.stringify(answers));
  const kept = local.watches;
  local.watches = Array.from({ length: 50 }, (_, i) => ({ ...kept[0], id: `f${i}`, key: `f${i}` }));
  const full = await ask({ type: 'addWatch', watch: { ...good, dep: '2099-12-08T08:19:00' } });
  check('at 50 watches a new one is refused with the reason', full && full.problem === 'limit' && local.watches.length === 50);
  local.watches = kept;
  await ask({ type: 'toString' });
  await ask({ type: 'constructor' });
  check('unknown request types are ignored', local.watches.length === 1);

  // Scheduled rounds
  reset();
  local.nextCycleAt = 0;
  Object.assign(session, { lastTickAt: Date.now() - 60000, awakeSince: Date.now() - 120000 });
  await run('tick()');
  check('no check two minutes after waking', env.calls.length === 0);
  session.lastTickAt = Date.now() - 20 * 60000;
  await run('tick()');
  check('a long gap between ticks restarts the warm-up', env.calls.length === 0 && Date.now() - session.awakeSince < 1000);
  warmSession();
  env.online = false;
  await run('tick()');
  check('no check while offline', env.calls.length === 0);
  env.online = true;
  env.openTabs = [];
  env.results = [ok(89.99, 108.99)];
  await run('tick()');
  w = local.watches[0];
  check('a due round checks in a background tab and closes it', env.created === 1 && env.removed.join() === '99' && w.readings.length === 2);
  check('the next round is planned 3 to 4 hours ahead', local.nextCycleAt - Date.now() > 179 * 60000 && local.nextCycleAt - Date.now() < 241 * 60000);
  check('a drop under the alert price notifies', env.notes.length === 1 && /99,99.*→.*89,99/.test(env.notes[0]) && /Under your alert price/.test(env.notes[0]), env.notes[0]);
  check('an alert price notification counts as unread and shows 1 in the badge', env.badge === '1' && local.unread === 1, env.badge);
  check('the notification itself carries an icon file that exists', fs.existsSync(path.join(root, env.noteIcons[0])), env.noteIcons[0]);
  await run('countUnread()');
  check('a second alert price notification shows 2', env.badge === '2' && local.unread === 2, env.badge);
  env.badge = '';
  await Promise.all(listeners.startup.map((fn) => fn()));
  check('after a browser start the badge shows the unread count again', env.badge === '2');
  local.unread = 0;
  await Promise.all(listeners.startup.map((fn) => fn()));
  check('after a browser start the badge is empty when nothing is unread', env.badge === '');
  env.opened = [];
  listeners.noteClick[0](`price:${w.id}:123`);
  listeners.noteClick[0]('refused:123');
  check('a click on a price notification opens the list at its watch, the pause notification the plain list',
    env.opened[0] === `chrome-extension://x/popup.html#watch=${w.id}` && env.opened[1] === 'chrome-extension://x/popup.html', env.opened.join(' '));
  reset();
  env.results = [ok(89.99, 108.99)];
  await ask({ type: 'checkNow', id: w.id });
  check('an unchanged price under the alert price does not notify again', env.notes.length === 0 && local.watches[0].readings.length === 3);
  env.results = [ok(79.99, 108.99)];
  await ask({ type: 'checkNow', id: w.id });
  check('a further drop while under the alert price does not notify', env.notes.length === 0);
  env.results = [ok(115.99, 118.99), ok(129.99, 139.99)];
  await ask({ type: 'checkNow', id: w.id });
  await ask({ type: 'checkNow', id: w.id });
  check('rises above the alert price do not notify', env.notes.length === 0, env.notes.join());
  env.results = [ok(94.99, 108.99)];
  await ask({ type: 'checkNow', id: w.id });
  check('going under the alert price again after being above it notifies', env.notes.length === 1 && /Under your alert price/.test(env.notes[0]), env.notes.join());
  reset();

  // Refusals
  reset();
  env.results = [refused, ok(89.99, 108.99)];
  const readingsBefore = local.watches[0].readings.length;
  await ask({ type: 'checkNow', id: w.id });
  check('one refusal is retried and does not pause', env.calls.length === 2 && !(local.pausedUntil > Date.now()) && local.watches[0].readings.length === readingsBefore + 1);
  reset();
  env.results = [refused, refused];
  let unreadBefore = local.unread;
  await ask({ type: 'checkNow', id: w.id });
  const pauseHours = () => Math.round((local.pausedUntil - Date.now()) / 3600000);
  check('two refusals in a row pause for 1 hour and keep the reason', pauseHours() === 1 && /OPS_BLOCKED/.test(local.pauseReason) && /paused/.test(env.notes[0] || ''), pauseHours());
  check('the pause notification does not count toward the badge', local.unread === unreadBefore, `${unreadBefore} -> ${local.unread}`);
  reset();
  warmSession();
  local.nextCycleAt = 0;
  await run('tick()');
  check('no scheduled check while paused', env.calls.length === 0);
  env.results = [ok(89.99, 108.99)];
  await ask({ type: 'checkNow', id: w.id });
  check('a successful check ends the pause', local.pausedUntil === 0 && local.pauseReason === '');
  const hours = [];
  for (let i = 0; i < 7; i++) {
    env.results = [refused, refused];
    await ask({ type: 'checkNow', id: w.id });
    hours.push(pauseHours());
  }
  check('each further refusal doubles the pause, up to 24 hours', hours.join() === '1,2,4,8,16,24,24', hours.join());
  env.results = [ok(89.99, 108.99)];
  await ask({ type: 'checkNow', id: w.id });
  env.results = [refused, refused];
  await ask({ type: 'checkNow', id: w.id });
  check('after a successful check the next pause is 1 hour again', pauseHours() === 1, pauseHours());
  env.results = [ok(89.99, 108.99)];
  await ask({ type: 'checkNow', id: w.id });

  // A timetable update moved the arrival
  reset();
  const original = local.watches[0].arr;
  const moved = original.slice(0, 11) + '14:08:00';
  env.results = [{ ...ok(89.99, 108.99), arr: moved }];
  await ask({ type: 'checkNow', id: w.id });
  let watch = local.watches[0];
  check('a moved arrival is taken over and noted on the card, without a notification',
    watch.arr === moved && watch.key.includes('14:08') && env.notes.length === 0
    && watch.notes.length === 1 && watch.notes[0].text === `Arrival changed from ${original.slice(11, 16)} to 14:08 in a timetable update.`,
    JSON.stringify(watch.notes));
  const later = original.slice(0, 11) + '14:15:00';
  env.results = [{ ...ok(89.99, 108.99), arr: later }];
  await ask({ type: 'checkNow', id: w.id });
  watch = local.watches[0];
  check('a second move adds a second note', watch.arr === later && watch.notes.length === 2 && /14:08 to 14:15/.test(watch.notes[1].text));
  env.results = [{ ...ok(89.99, 108.99), arr: 'tomorrow' }];
  await ask({ type: 'checkNow', id: w.id });
  check('an arrival that is not a time is ignored', local.watches[0].arr === later && local.watches[0].notes.length === 2);
  for (const minute of ['20', '25', '30', '35']) {
    env.results = [{ ...ok(89.99, 108.99), arr: original.slice(0, 11) + `14:${minute}:00` }];
    await ask({ type: 'checkNow', id: w.id });
  }
  watch = local.watches[0];
  check('a card keeps at most five notes, the oldest dropped first', watch.notes.length === 5 && /14:08 to 14:15/.test(watch.notes[0].text));
  await ask({ type: 'dismissNote', id: w.id, noteId: watch.notes[2].id });
  const left = local.watches[0].notes;
  check('a dismissed note goes, the others stay', left.length === 4 && !left.some((note) => note.id === watch.notes[2].id));
  for (const note of left) await ask({ type: 'dismissNote', id: w.id, noteId: note.id });
  check('all notes can be dismissed', local.watches[0].notes.length === 0);
  env.results = [{ ...ok(89.99, 108.99), arr: original }];
  await ask({ type: 'checkNow', id: w.id });

  // The matching itself, run on a made-up search answer
  const leg = (name, dep, arr) => ({ verkehrsmittel: { typ: 'PUBLICTRANSPORT', name }, abfahrt: { sollzeit: dep }, ankunft: { sollzeit: arr } });
  const answer = (status, data) => ({ ok: status < 300, status, json: async () => data, text: async () => '' });
  env.fetch = async (url) => (url.endsWith('fahrplan')
    ? answer(201, { verbindungen: [
      { ctxRecon: 'other', verbindungsAbschnitte: [leg('ICE 600', '2099-12-04T07:28:00', '2099-12-04T12:06:00')] },
      { ctxRecon: 'mine', verbindungsAbschnitte: [leg('ICE 612', '2099-12-04T07:28:00', '2099-12-04T12:06:00')] },
    ] })
    : answer(201, { verbindungen: [{ reiseAngebote: [
      { typ: 'REISEANGEBOT', klasse: 'KLASSE_2', name: 'Super Sparpreis', preis: { betrag: 115.99 } },
      { typ: 'REISEANGEBOT', klasse: 'KLASSE_2', name: 'Sparpreis', preis: { betrag: 126.99 } },
    ] }] }));
  const found = await run(`checkInPage({ klasse: 'KLASSE_2' }, { dep: '2099-12-04T07:28:00', trains: 'ICE 612' }, 1000)`);
  check('a connection is found by departure and trains, and its new arrival is read',
    found.outcome === 'ok' && found.arr === '2099-12-04T12:06:00' && found.ssp === 115.99, JSON.stringify(found));
  const other = await run(`checkInPage({ klasse: 'KLASSE_2' }, { dep: '2099-12-04T07:30:00', trains: 'ICE 612' }, 1000)`);
  check('a changed departure still counts as not found', other.outcome === 'not_found');

  // Bad results
  reset();
  env.results = [{ outcome: 'ok', ssp: 'cheap', sp: -5, flex: 1e9 }];
  await ask({ type: 'checkNow', id: w.id });
  const last = local.watches[0].readings.at(-1);
  check('implausible fares are stored as not available', last.ssp === null && last.sp === null && last.flex === null);
  const before = local.watches[0].readings.length;
  env.results = [null];
  await ask({ type: 'checkNow', id: w.id });
  env.results = [{ outcome: 'hacked', ssp: 1 }];
  await ask({ type: 'checkNow', id: w.id });
  check('an empty or unknown result counts as a failed check', local.watches[0].readings.length === before && local.watches[0].lastOutcome === 'error');
  reset();
  env.results = [new Error('tab crashed')];
  await ask({ type: 'checkAll' });
  check('the refresh marker is cleared even when a check breaks', local.refresh === null && env.removed.includes(99));
  reset();
  env.results = [{ outcome: 'not_found' }, { outcome: 'not_found' }];
  unreadBefore = local.unread;
  await ask({ type: 'checkNow', id: w.id });
  await ask({ type: 'checkNow', id: w.id });
  check('a connection that is not found notifies once', env.notes.length === 1 && /not found/.test(env.notes[0]));
  check('the not found notification does not count toward the badge', local.unread === unreadBefore, `${unreadBefore} -> ${local.unread}`);

  // Other requests
  env.results = [ok(50, 60)];
  await ask({ type: 'addWatch', watch: { ...good, dep: '2099-12-06T08:19:00' } });
  const [a, b] = local.watches.map((x) => x.id);
  await ask({ type: 'reorder', ids: [b, a] });
  check('reorder changes the stored order', local.watches.map((x) => x.id).join() === [b, a].join());
  await ask({ type: 'setThreshold', id: a, threshold: null });
  check('the alert price can be cleared', local.watches.find((x) => x.id === a).threshold === null);
  await ask({ type: 'setInterval', minutes: 60 });
  check('the interval is stored and the next round replanned', local.intervalMinutes === 60 && local.nextCycleAt - Date.now() < 70 * 60000);
  await ask({ type: 'removeWatches', ids: [a] });
  check('a watch can be deleted', local.watches.length === 1 && local.watches[0].id === b);

  // A slow check must not hold up other requests
  reset();
  env.results = [ok(70, 80)];
  await ask({ type: 'addWatch', watch: { ...good, dep: '2099-12-07T08:19:00' } });
  const slow = local.watches.at(-1).id;
  let release;
  env.gate = new Promise((resolve) => { release = resolve; });
  env.results = [ok(71, 81)];
  const running = ask({ type: 'checkNow', id: slow });
  await new Promise((resolve) => setImmediate(resolve));
  let deleted = false;
  const deleting = ask({ type: 'removeWatches', ids: [slow] }).then(() => { deleted = true; });
  await Promise.race([deleting, new Promise((resolve) => setImmediate(() => setImmediate(resolve)))]);
  await new Promise((resolve) => setImmediate(resolve));
  check('a delete is carried out at once while a check is still running', deleted && !local.watches.some((x) => x.id === slow));
  release();
  env.gate = null;
  await running;
  check('the finished check does not bring the deleted watch back', !local.watches.some((x) => x.id === slow));

  // Check log
  reset();
  local.log = [];
  await chrome.storage.session.remove('ownTabId');
  env.openTabs = [];
  warmSession();
  env.results = [refused, ok(70, 80)];
  await ask({ type: 'checkNow', id: local.watches[0].id });
  let log = local.log;
  check('every attempt in our own tab is logged with outcome, page age and wake time',
    log.length === 2 && log.every((e) => e.tab === 'own' && Number.isInteger(e.pageAgeS) && e.awakeMin === 10)
    && log[0].outcome === 'refused' && /OPS_BLOCKED/.test(log[0].detail) && log[1].outcome === 'ok' && /→/.test(log[1].watch), JSON.stringify(log));
  env.openTabs = [5];
  env.results = [ok(70, 80)];
  await ask({ type: 'checkNow', id: local.watches[0].id });
  check('a check in a bahn.de tab that was open anyway is logged without page age', local.log.at(-1).tab === 'open' && local.log.at(-1).pageAgeS === null);
  env.results = [new Error('No tab with id: 5'), ok(70, 80)];
  await ask({ type: 'checkNow', id: local.watches[0].id });
  log = local.log;
  check('a tab that cannot run the check is logged as an error with its reason', log.at(-2).outcome === 'error' && /No tab/.test(log.at(-2).detail), JSON.stringify(log.slice(-2)));
  local.log = Array.from({ length: 200 }, (_, i) => ({ t: i }));
  env.openTabs = [];
  env.results = [ok(70, 80)];
  await ask({ type: 'checkNow', id: local.watches[0].id });
  check('the log keeps the last 200 attempts', local.log.length === 200 && local.log[0].t === 1 && local.log.at(-1).outcome === 'ok');
  env.openTabs = [5];

  // Departed connections
  reset();
  local.watches[0].dep = '2020-01-01T08:00:00';
  local.nextCycleAt = 0;
  warmSession();
  await run('tick()');
  await ask({ type: 'checkAll' });
  check('a departed connection is not checked', env.calls.length === 0);

  // Long waits and the background's lifetime
  env.trace = [];
  await run('sleep(60000)');
  check('a 60 s wait is split into 20 s steps, each followed by a storage call', env.trace.join() === 'wait 20000,session,wait 20000,session,wait 20000,session', env.trace.join());
  env.trace = [];
  await run('sleep(500)');
  check('a short wait is one step', env.trace.join() === 'wait 500,session', env.trace.join());
  reset();
  env.trace = [];
  env.openTabs = [];
  local.watches[0].dep = future;
  Object.assign(local, { pausedUntil: 0, pauseLength: 0 });
  env.results = [refused, ok(70, 80)];
  await ask({ type: 'checkNow', id: local.watches[0].id });
  const waits = env.trace.filter((t) => t.startsWith('wait')).map((t) => Number(t.slice(5)));
  check('no wait in a check with a refusal and retry is longer than 20 s', waits.length > 0 && Math.max(...waits) <= 20000, waits.join());
  check('the background starts and listens for its alarm', (listeners.alarm || []).length === 1 && typeof run('tick') === 'function');

  // Manifest for both browsers
  const both = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  check('manifest names the service worker for Chrome and shared.js before background.js for Firefox',
    both.background.service_worker === 'background.js' && both.background.scripts.join() === 'shared.js,background.js');
  check('manifest has the Firefox id, minimum version and data collection entry',
    both.browser_specific_settings.gecko.id === 'bc0@ghxm' && both.browser_specific_settings.gecko.strict_min_version
    && both.browser_specific_settings.gecko.data_collection_permissions.required.join() === 'none');

  // Icon files
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const listed = [...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon)];
  const missing = listed.filter((file) => !fs.existsSync(path.join(root, file)));
  check('every icon file the extension names exists', missing.length === 0, missing.join());

  console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
  process.exit(failed ? 1 : 0);
})();
