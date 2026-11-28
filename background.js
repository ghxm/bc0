// Background part: stores watches, checks prices on a schedule and notifies on changes.

// Chrome runs this file as a service worker and loads shared.js here. Firefox loads both files as listed in the manifest.
if (typeof importScripts === 'function') importScripts('shared.js');

const BAHN_HOME = 'https://www.bahn.de/';
// After refusals checks pause, first for an hour. Each further refusal before a successful check
// doubles the pause, up to a day. A successful check starts over at an hour.
const FIRST_PAUSE_MS = 60 * 60 * 1000;
const LONGEST_PAUSE_MS = 24 * 60 * 60 * 1000;
const REFUSAL_RETRY_MS = 60000;
const REFRESH_PAUSE_MS = 4000;
const CALL_TIMEOUT_MS = 20000;
// After its tab reports loaded, a page gets this long to finish starting up before a check.
const SETTLE_MS = 15000;
// Scheduled checks start only once the computer has been awake this long. A sleeping Mac wakes
// for up to three minutes at a time, and checks during those wakes get refused.
const WARM_UP_MS = 5 * 60 * 1000;
// Ticks arrive every minute. A longer gap means the computer slept or Chrome was closed.
const TICK_GAP_MS = 150 * 1000;
// The parts of a search that a check repeats. Nothing else from a recorded search is stored.
const REQUEST_FIELDS = [
  'abfahrtsHalt', 'ankunftsHalt', 'anfrageZeitpunkt', 'ankunftSuche', 'klasse', 'produktgattungen', 'reisende',
  'schnelleVerbindungen', 'sitzplatzOnly', 'bikeCarriage', 'autonomeReservierungOnly',
  'reservierungsKontingenteVorhanden', 'nurFahrbareVerbindungen', 'nurDeutschlandTicketVerbindungen',
  'deutschlandTicketVorhanden', 'zwischenhalte', 'minUmstiegszeit', 'maxUmstiege',
];

// The background stops when idle for 30 s, also during a timer. Long waits make a storage call every 20 s to keep it running.
const KEEP_ALIVE_MS = 20000;
async function sleep(ms) {
  for (let left = ms; left > 0; left -= KEEP_ALIVE_MS) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(left, KEEP_ALIVE_MS)));
    await chrome.storage.session.get('ownTabId');
  }
}
const load = () => chrome.storage.local.get(STORED);
const save = (patch) => chrome.storage.local.set(patch);
// The next round starts one interval from now, shifted by up to a seventh either way.
const nextRound = (minutes) => Date.now() + minutes * (6 / 7 + (Math.random() * 2) / 7) * 60000;

// A line in which jobs run one after another.
function lane() {
  let last = Promise.resolve();
  return (job) => {
    const result = last.then(() => job());
    last = result.catch((e) => console.error(e));
    return result;
  };
}
// Changes to the stored watches are short. They wait only for each other, so that none overwrites another.
const writing = lane();
// Price checks take long. They run one at a time in a line of their own and hold up nothing else.
const checking = lane();

// Runs in a bahn.de tab, in the extension's own script environment, which the page cannot reach.
// Repeats the search, finds the watched connection and reads its fares and its current arrival time.
// The connection is recognized by departure time and trains. The arrival may have moved in a timetable update.
async function checkInPage(request, target, timeout) {
  const post = async (path, body) => {
    const response = await fetch('/web/api/angebote/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    if (response.ok) return { status: response.status, data: await response.json() };
    return { status: response.status, data: null, text: (await response.text()).slice(0, 120) };
  };
  const refused = (answer) => ({ outcome: 'refused', detail: `status ${answer.status}: ${answer.text}` });
  try {
    const search = await post('fahrplan', request);
    if (search.status === 403) return refused(search);
    if (!search.data) return { outcome: 'error' };
    const match = (search.data.verbindungen || []).find((v) => {
      const legs = v.verbindungsAbschnitte;
      const trains = legs
        .filter((leg) => leg.verkehrsmittel.typ === 'PUBLICTRANSPORT')
        .map((leg) => leg.verkehrsmittel.name)
        .join('+');
      return legs[0].abfahrt.sollzeit === target.dep && trains === target.trains;
    });
    if (!match) return { outcome: 'not_found' };

    const detail = await post('recon', {
      klasse: request.klasse,
      reisende: request.reisende,
      ctxRecon: match.ctxRecon,
      reservierungsKontingenteVorhanden: Boolean(request.reservierungsKontingenteVorhanden),
      nurDeutschlandTicketVerbindungen: Boolean(request.nurDeutschlandTicketVerbindungen),
      deutschlandTicketVorhanden: Boolean(request.deutschlandTicketVorhanden),
    });
    if (detail.status === 403) return refused(detail);
    if (!detail.data) return { outcome: 'error' };

    const offers = detail.data.verbindungen[0].reiseAngebote || [];
    const bundleId = (offer) => offer.gesamtAngebotsKontext && offer.gesamtAngebotsKontext.gesamtAngebotsId;
    // Fares that are only valid together with a BahnCard purchase share a bundle with that purchase.
    const withPurchase = new Set(offers.filter((o) => o.typ !== 'REISEANGEBOT').map(bundleId));
    const cheapest = (pattern) => {
      const prices = offers
        .filter((o) => o.typ === 'REISEANGEBOT' && o.klasse === request.klasse && pattern.test(o.name))
        .filter((o) => !withPurchase.has(bundleId(o)))
        .map((o) => o.preis.betrag);
      return prices.length ? Math.min(...prices) : null;
    };
    const legs = match.verbindungsAbschnitte;
    return {
      outcome: 'ok',
      arr: legs[legs.length - 1].ankunft.sollzeit,
      ssp: cheapest(/^Super Sparpreis/),
      sp: cheapest(/^Sparpreis/),
      flex: cheapest(/^Flexpreis/),
    };
  } catch (e) {
    return { outcome: 'error' };
  }
}

// The check log keeps the last checks with how they were made, to find out when and why bahn.de refuses.
const MAX_LOG = 200;

async function logCheck(watch, tab, result) {
  const { ownTabOpenedAt, awakeSince } = await chrome.storage.session.get({ ownTabOpenedAt: 0, awakeSince: 0 });
  const now = Date.now();
  const { outcome, detail } = acceptResult(result);
  const entry = {
    t: now,
    watch: watchTitle(watch),
    // 'own' is the extension's background tab, 'open' a bahn.de tab that was open anyway.
    tab,
    pageAgeS: tab === 'own' && ownTabOpenedAt ? Math.round((now - ownTabOpenedAt) / 1000) : null,
    awakeMin: awakeSince ? Math.round((now - awakeSince) / 60000) : null,
    outcome,
    detail,
  };
  await writing(async () => {
    const { log } = await chrome.storage.local.get({ log: [] });
    await chrome.storage.local.set({ log: [...log, entry].slice(-MAX_LOG) });
  });
}

// Runs one check in a bahn.de tab and logs it. A tab that is gone or cannot run scripts is logged as an error.
async function runInTab(tabId, watch, tab) {
  let result;
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      func: checkInPage,
      args: [watch.request, { dep: watch.dep, trains: watch.trains.join('+') }, CALL_TIMEOUT_MS],
    });
    result = injection.result;
  } catch (e) {
    await logCheck(watch, tab, { outcome: 'error', detail: e.message });
    throw e;
  }
  await logCheck(watch, tab, result);
  return result;
}

async function openOwnTab() {
  let tab;
  try {
    tab = await chrome.tabs.create({ url: BAHN_HOME, active: false });
  } catch (e) {
    // Chrome is running without a window.
    tab = (await chrome.windows.create({ url: BAHN_HOME, focused: false })).tabs[0];
  }
  await chrome.storage.session.set({ ownTabId: tab.id, ownTabOpenedAt: Date.now() });
  // Waits up to 25 seconds for the page to load, then gives it time to settle, so bahn.de trusts it before the first check.
  for (let i = 0; i < 50 && (await chrome.tabs.get(tab.id)).status !== 'complete'; i++) await sleep(500);
  await sleep(SETTLE_MS);
  return tab.id;
}

async function closeOwnTab() {
  const { ownTabId } = await chrome.storage.session.get('ownTabId');
  if (ownTabId === undefined) return;
  await chrome.storage.session.remove('ownTabId');
  await chrome.tabs.remove(ownTabId).catch(() => {});
}

// Runs the check in our own tab. After a refusal it waits and tries once more.
async function runInOwnTab(tabId, watch) {
  const result = await runInTab(tabId, watch, 'own');
  if (!result || result.outcome !== 'refused') return result;
  await sleep(REFUSAL_RETRY_MS);
  return runInTab(tabId, watch, 'own');
}

// Runs the check in a bahn.de tab: our own if a round has one open, else one that is open anyway,
// else a new background tab. A refusal only counts when it comes from our own tab, twice in a row.
async function runCheck(watch) {
  const { ownTabId } = await chrome.storage.session.get('ownTabId');
  if (ownTabId !== undefined) {
    try {
      return await runInOwnTab(ownTabId, watch);
    } catch (e) {
      await chrome.storage.session.remove('ownTabId');
    }
  }
  for (const tab of await chrome.tabs.query({ url: BAHN_HOME + '*', status: 'complete', discarded: false })) {
    try {
      const result = await runInTab(tab.id, watch, 'open');
      if (result && result.outcome !== 'refused') return result;
    } catch (e) {
      // Tab is gone or cannot run scripts. Try the next one.
    }
  }
  return runInOwnTab(await openOwnTab(), watch);
}

function notify(id, title, message) {
  chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/arrow-128.png', title, message });
}

// Counts an alert price notification as unread, which the toolbar badge shows. Other notifications are not counted.
async function countUnread() {
  const unread = Number((await load()).unread) + 1;
  await save({ unread });
  showUnread(unread);
}

function watchTitle(watch) {
  const day = new Date(watch.dep).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${watch.from} → ${watch.to}, ${day} ${watch.dep.slice(11, 16)}`;
}

// Tells that the cheapest saver fare went under the alert price, with both fares and their move since the previous check.
function notifyPrice(watch, previous, reading) {
  const lines = SAVER_FARES.map(({ key, name }) => (
    previous && previous[key] !== reading[key]
      ? `${name}: ${price(previous[key])} → ${price(reading[key])}`
      : `${name}: ${price(reading[key])}`
  ));
  lines.push(`Lowest seen: ${price(Math.min(...watch.readings.map(cheapestSaver).filter((value) => value != null)))}`);
  lines.push(`Under your alert price of ${price(watch.threshold)}.`);
  notify(`price:${watch.id}:${reading.t}`, watchTitle(watch), lines.join('\n'));
  countUnread();
}

// Notes kept per watch for its card, the oldest dropped first.
const MAX_NOTES = 5;

// Adds a note to the card of a watch, which stays until it is dismissed in the popup.
function addNote(watch, t, text) {
  watch.notes = [...(watch.notes || []), { id: crypto.randomUUID(), t, text }].slice(-MAX_NOTES);
}

const isTime = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d$/.test(value);

// Reduces whatever a check returned to a known outcome with plausible fares and arrival time.
function acceptResult(result) {
  const fare = (value) => (Number.isFinite(value) && value > 0 && value < 10000 ? value : null);
  const known = result && ['ok', 'not_found', 'refused'].includes(result.outcome);
  return {
    outcome: known ? result.outcome : 'error',
    arr: known && isTime(result.arr) ? result.arr : null,
    ssp: known ? fare(result.ssp) : null,
    sp: known ? fare(result.sp) : null,
    flex: known ? fare(result.flex) : null,
    detail: String((result && result.detail) || '').slice(0, 200),
  };
}

// Builds the watch to store from what a bahn.de page sent. Returns null if anything is not as expected.
function acceptWatch(sent) {
  const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
  if (!sent || typeof sent !== 'object') return null;
  const { from, to, dep, arr, trains, klasse, request, url, threshold } = sent;
  const expected = text(from, 100) && text(to, 100) && isTime(dep) && isTime(arr)
    && Array.isArray(trains) && trains.length > 0 && trains.length <= 10 && trains.every((t) => text(t, 40))
    && ['KLASSE_1', 'KLASSE_2'].includes(klasse)
    && request && typeof request === 'object' && !Array.isArray(request)
    && text(url, 3000) && url.startsWith(BAHN_HOME)
    && (threshold === null || (Number.isFinite(threshold) && threshold > 0 && threshold < 10000));
  if (!expected) return null;
  const kept = Object.fromEntries(REQUEST_FIELDS.filter((field) => field in request).map((field) => [field, request[field]]));
  kept.klasse = klasse;
  if (JSON.stringify(kept).length > 10000) return null;
  const watch = { from, to, dep, arr, trains, klasse, request: kept, url, threshold, readings: [] };
  return { id: crypto.randomUUID(), key: connectionKey(watch), ...watch };
}

// Checks one watch. The check runs first, then its result is stored in a short step of its own.
async function checkWatch(id) {
  const watch = (await load()).watches.find((w) => w.id === id);
  if (!watch || isPast(watch)) return;
  let result;
  try {
    result = acceptResult(await runCheck(watch));
  } catch (e) {
    result = acceptResult();
  }
  await writing(() => storeResult(id, result));
}

// Stores the result of a check and notifies where needed.
async function storeResult(id, result) {
  const state = await load();
  const watch = state.watches.find((w) => w.id === id);
  // The watch may have been deleted while its check ran.
  if (!watch) return;
  const now = Date.now();
  const patch = { watches: state.watches };

  if (result.outcome === 'ok') {
    // bahn.de answers, so a pause from an earlier refusal ends and the next one starts short again.
    if (state.pausedUntil > now || state.pauseLength) Object.assign(patch, { pausedUntil: 0, pauseReason: '', pauseLength: 0 });
    const previous = watch.readings.at(-1);
    const reading = { t: now, ssp: result.ssp, sp: result.sp, flex: result.flex };
    watch.readings.push(reading);
    const cheapest = cheapestSaver(reading);
    const under = watch.threshold != null && cheapest != null && cheapest < watch.threshold;
    // Price notifications come only for the alert price: once when the cheapest saver fare goes under it,
    // and again only after it has been above it in between. Other changes are shown in the popup only.
    if (under && !watch.alerted) notifyPrice(watch, previous, reading);
    watch.alerted = under;
    // A timetable update moved the arrival. The watch follows it, and its card gets a note.
    if (result.arr && result.arr !== watch.arr) {
      addNote(watch, now, `Arrival changed from ${watch.arr.slice(11, 16)} to ${result.arr.slice(11, 16)} in a timetable update.`);
      watch.arr = result.arr;
      watch.key = connectionKey(watch);
    }
  } else if (result.outcome === 'not_found' && watch.lastOutcome !== 'not_found') {
    notify(`missing:${watch.id}:${now}`, watchTitle(watch), 'This connection was not found in the search. The timetable may have changed.');
  } else if (result.outcome === 'refused') {
    const pauseLength = state.pauseLength ? Math.min(state.pauseLength * 2, LONGEST_PAUSE_MS) : FIRST_PAUSE_MS;
    Object.assign(patch, { pausedUntil: now + pauseLength, pauseLength, pauseReason: result.detail, queue: [] });
    const until = new Date(patch.pausedUntil).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    notify(`refused:${now}`, 'DB price watch paused', `bahn.de refused a price check. Checks are paused until ${until}.`);
  }
  watch.lastCheck = now;
  watch.lastOutcome = result.outcome;
  await save(patch);
}

// Checks a watch and closes our own tab unless a round still needs it.
async function checkAndTidy(id) {
  await checkWatch(id);
  if (!(await load()).queue.length) await closeOwnTab();
}

// Runs every minute. Starts a round of checks when one is due and checks one watch per run.
async function tick() {
  const state = await load();
  const now = Date.now();
  // Kept in session storage, so the popup is not redrawn every minute.
  const seen = await chrome.storage.session.get({ lastTickAt: 0, awakeSince: 0 });
  const awakeSince = now - seen.lastTickAt > TICK_GAP_MS ? now : seen.awakeSince;
  await chrome.storage.session.set({ lastTickAt: now, awakeSince });
  // Just woken, offline or paused: the round stays due, and a tab of our own is not left open.
  if (now - awakeSince < WARM_UP_MS || !navigator.onLine || now < state.pausedUntil) {
    await closeOwnTab();
    return;
  }
  let { queue, nextCycleAt } = state;
  if (!queue.length) {
    const due = state.watches.filter((w) => !isPast(w)).map((w) => w.id);
    if (!due.length || now < nextCycleAt) return;
    queue = due;
    nextCycleAt = nextRound(state.intervalMinutes);
  }
  const id = queue.shift();
  await save({ queue, nextCycleAt });
  await checkAndTidy(id);
}

// Stores a new watch. Returns its id, or the reason it was not stored: 'invalid', 'limit' or 'exists'.
async function storeWatch(sent) {
  const state = await load();
  const watch = acceptWatch(sent);
  if (!watch) return { problem: 'invalid' };
  if (state.watches.length >= MAX_WATCHES) return { problem: 'limit' };
  if (state.watches.some((w) => w.key === watch.key)) return { problem: 'exists' };
  const patch = { watches: [...state.watches, watch] };
  if (state.nextCycleAt < Date.now()) patch.nextCycleAt = nextRound(state.intervalMinutes);
  await save(patch);
  return { id: watch.id };
}

const updateWatches = (edit) => writing(async () => save({ watches: edit((await load()).watches) }));

// Checks every upcoming watch right away, one after another with a short pause, and reports progress.
// Counts as a round, so the next scheduled round is planned from now.
async function checkAll() {
  const state = await load();
  const ids = state.watches.filter((w) => !isPast(w)).map((w) => w.id);
  await save({ queue: [], nextCycleAt: nextRound(state.intervalMinutes) });
  try {
    for (let i = 0; i < ids.length; i++) {
      await save({ refresh: { done: i, total: ids.length } });
      await checkWatch(ids[i]);
      if (Date.now() < (await load()).pausedUntil) break;
      if (i < ids.length - 1) await sleep(REFRESH_PAUSE_MS);
    }
  } finally {
    await save({ refresh: null });
    await closeOwnTab();
  }
}

// What the page script and the popup can ask for. Each request is answered when its job is done.
const jobs = {
  // Answers with the reason when the watch was not stored.
  addWatch: async (message) => {
    const { id, problem } = await writing(() => storeWatch(message.watch));
    if (problem) return { problem };
    await checking(() => checkAndTidy(id));
    return {};
  },
  checkNow: (message) => checking(() => checkAndTidy(message.id)),
  checkAll: () => checking(checkAll),
  removeWatches: (message) => updateWatches((watches) => watches.filter((w) => !message.ids.includes(w.id))),
  // Puts the watches into the given order. Watches not named keep their place at the end.
  reorder: (message) => updateWatches((watches) => {
    const rank = (watch) => (message.ids.includes(watch.id) ? message.ids.indexOf(watch.id) : message.ids.length);
    return [...watches].sort((a, b) => rank(a) - rank(b));
  }),
  dismissNote: (message) => updateWatches((watches) => {
    const watch = watches.find((w) => w.id === message.id);
    if (watch) watch.notes = (watch.notes || []).filter((note) => note.id !== message.noteId);
    return watches;
  }),
  setThreshold: (message) => updateWatches((watches) => {
    const watch = watches.find((w) => w.id === message.id);
    if (watch) Object.assign(watch, { threshold: message.threshold, alerted: false });
    return watches;
  }),
  setInterval: (message) => save({ intervalMinutes: message.minutes, nextCycleAt: nextRound(message.minutes) }),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'openList') {
    // Opens the popup in the window the click came from. Where Chrome refuses that, the list opens in a tab.
    chrome.action.openPopup({ windowId: sender.tab.windowId })
      .catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('popup.html') }));
  }
  // Development aid: reloads the extension on a signal from a bahn.de tab.
  if (message.type === 'devReload') chrome.runtime.reload();
  if (!Object.hasOwn(jobs, message.type)) return false;
  jobs[message.type](message).then(sendResponse, () => sendResponse());
  return true;
});

// When the browser or the extension starts, a progress marker left over from an interrupted refresh
// is cleared and the badge is set again, since Chrome does not keep it.
async function start() {
  await save({ refresh: null });
  showUnread(Number((await load()).unread));
}
chrome.runtime.onStartup.addListener(start);
chrome.runtime.onInstalled.addListener(start);

chrome.alarms.get('tick').then((alarm) => alarm || chrome.alarms.create('tick', { periodInMinutes: 1 }));
chrome.alarms.onAlarm.addListener(() => checking(tick));

// A click opens the list at the watch the notification was about. The pause notification opens the plain list.
chrome.notifications.onClicked.addListener((id) => {
  const [kind, watchId] = id.split(':');
  const anchor = ['price', 'missing'].includes(kind) ? `#watch=${watchId}` : '';
  chrome.tabs.create({ url: chrome.runtime.getURL('popup.html' + anchor) });
  chrome.notifications.clear(id);
});
