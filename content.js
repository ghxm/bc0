// Adds a "Monitor price" button to each connection in bahn.de search results and creates watches.

const connections = new Map(); // connection key -> connection of a recorded search, with that search's request
let watched = new Map(); // connection key -> stored watch

const hhmm = (iso) => iso.slice(11, 16);
const norm = (text) => text.replace(/\s+/g, '').toUpperCase();
const pad = (n) => String(n).padStart(2, '0');

function shiftMinutes(iso, minutes) {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() + minutes);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

// Address of the current search with the watched departure as start time, so the connection is listed first.
function searchUrl(dep) {
  const setParam = (hash, name, value) => {
    const pattern = new RegExp(`([#&])${name}=[^&]*`);
    return pattern.test(hash) ? hash.replace(pattern, `$1${name}=${value}`) : `${hash}&${name}=${value}`;
  };
  return location.origin + location.pathname + setParam(setParam(location.hash, 'hd', dep), 'hza', 'D');
}

// What the background needs to create a watch. It checks every field before storing.
function newWatch(c, threshold) {
  return {
    from: c.from,
    to: c.to,
    dep: c.dep,
    arr: c.arr,
    trains: c.trains,
    klasse: c.klasse,
    // A check repeats the same search, starting just before the watched departure.
    request: { ...c.request, anfrageZeitpunkt: shiftMinutes(c.dep, -5), ankunftSuche: 'ABFAHRT' },
    url: searchUrl(c.dep),
    threshold,
  };
}

// Finds the recorded connection that a results list entry shows.
function findConnection(li, seen) {
  const times = [...li.querySelectorAll('time.reiseplan__uebersicht-uhrzeit-sollzeit')].map((t) => t.textContent.trim());
  if (times.length < 2) return null;
  const shownTrains = [...li.querySelectorAll('.test-verbindungsabschnittVisualisierung-verkehrsmittelText')]
    .map((e) => norm(e.textContent))
    .join('+');
  let candidates = [...connections.values()].filter((c) => hhmm(c.dep) === times[0] && hhmm(c.arr) === times[1]);
  // Train names on the page can be written differently. Then the times alone decide.
  const sameTrains = candidates.filter((c) => c.trains.map(norm).join('+') === shownTrains);
  if (sameTrains.length) candidates = sameTrains;
  candidates.sort((a, b) => a.dep.localeCompare(b.dep));
  // The same train on a later day appears further down the list.
  const signature = `${times[0]}|${times[1]}|${shownTrains}`;
  const position = seen.get(signature) || 0;
  seen.set(signature, position + 1);
  return candidates[position] || null;
}

// False once the extension was reloaded or removed while this page stayed open.
function extensionAlive() {
  try {
    return Boolean(chrome.runtime && chrome.runtime.id);
  } catch (e) {
    return false;
  }
}

function showStale(box) {
  box.replaceChildren(
    el('span', { className: 'dbpw-note' }, 'The price watch extension was updated. Reload this page to use it.'),
    el('button', {
      type: 'button',
      title: 'Reload this page to reconnect it to the extension',
      onclick: () => location.reload(),
    }, 'Reload page'),
  );
}

// The buttons that create a watch or open the list only react to real clicks, not to clicks made by a script.
function showForm(box, c) {
  if (!extensionAlive()) {
    showStale(box);
    return;
  }
  const input = el('input', { type: 'text', inputMode: 'decimal', placeholder: 'no alert' });
  // Starts with the price shown for this connection, so any drop below it alerts.
  if (c.price != null) input.value = c.price.toFixed(2).replace('.', ',');
  // The message sits first in the row, so it grows to the left and Save and Cancel keep their place.
  const note = el('span', { className: 'dbpw-note' });
  const say = (text, error) => {
    note.textContent = text;
    note.classList.toggle('dbpw-error', error);
  };
  const cancel = el('button', {
    type: 'button',
    title: 'Close without monitoring',
    onclick: () => showButton(box, c),
  }, 'Cancel');
  const submit = async () => {
    const threshold = parseAlertPrice(input.value);
    if (Number.isNaN(threshold)) {
      say('Enter a price or leave empty.', true);
      return;
    }
    save.disabled = cancel.disabled = true;
    say('Saving', false);
    let failure = 'Could not save. Try again.';
    try {
      // A stored watch arrives through the storage listener, which redraws this box as monitored.
      const answer = await chrome.runtime.sendMessage({ type: 'addWatch', watch: newWatch(c, threshold) });
      if (watched.has(connectionKey(c))) return;
      if (answer && answer.problem === 'limit') failure = `You already watch ${MAX_WATCHES} connections. Delete one first.`;
    } catch (e) {
      if (!extensionAlive()) {
        showStale(box);
        return;
      }
    }
    say(failure, true);
    save.disabled = cancel.disabled = false;
  };
  const save = el('button', {
    type: 'button',
    className: 'dbpw-primary',
    title: 'Start monitoring this connection',
    onclick: (event) => {
      if (event.isTrusted) submit();
    },
  }, 'Save');
  // Enter saves and Escape closes the form, only for real key presses.
  input.addEventListener('keydown', (event) => {
    if (!event.isTrusted) return;
    if (event.key === 'Enter') submit();
    if (event.key === 'Escape') showButton(box, c);
  });
  box.replaceChildren(note, el('label', { className: 'dbpw-note', title: ALERT_HINT }, 'Alert under ', input, ' €'), save, cancel);
  input.focus();
}

function showButton(box, c) {
  const watch = watched.get(connectionKey(c));
  if (!watch) {
    box.replaceChildren(el('button', {
      type: 'button',
      title: 'Record the saver fares of this connection regularly and get notified when they go under your alert price',
      onclick: (event) => {
        if (event.isTrusted) showForm(box, c);
      },
    }, 'Monitor price'));
    return;
  }
  const last = watch.readings.at(-1);
  const fares = last ? SAVER_FARES.map((fare) => `${fare.name} ${price(last[fare.key])}`).join(' · ') : 'reading prices';
  box.replaceChildren(
    el('span', { className: 'dbpw-note' }, `Price is monitored · ${fares}`),
    el('button', {
      type: 'button',
      className: 'dbpw-link',
      title: 'Open the list of monitored connections',
      onclick: (event) => {
        if (!event.isTrusted) return;
        if (extensionAlive()) chrome.runtime.sendMessage({ type: 'openList' });
        else showStale(box);
      },
    }, 'Open price watch'),
  );
}

// Gives every results list entry its button, or updates it when the watch or its last reading changed.
function decorate() {
  const seen = new Map();
  for (const li of document.querySelectorAll('li.verbindung-list__result-item')) {
    const c = findConnection(li, seen);
    const box = li.querySelector(':scope > .dbpw-box');
    if (!c) {
      if (box) box.remove();
      continue;
    }
    const key = connectionKey(c);
    const watch = watched.get(key);
    const state = watch ? `watched:${watch.readings.length}:${watch.lastCheck || 0}` : 'open';
    if (box && box.dataset.key === key && box.dataset.state === state) continue;
    if (box) box.remove();
    const fresh = el('div', { className: 'dbpw-box' });
    fresh.dataset.key = key;
    fresh.dataset.state = state;
    showButton(fresh, c);
    li.append(fresh);
  }
}

// The page changes constantly. Redrawing waits a moment, so that many changes cause one pass.
let scheduled = false;
function scheduleDecorate() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    decorate();
  }, 200);
}

async function loadWatched() {
  const { watches = [] } = await chrome.storage.local.get('watches');
  watched = new Map(watches.map((w) => [w.key, w]));
  scheduleDecorate();
}

// capture.js hands over the page's searches.
window.addEventListener('message', (event) => {
  if (event.source !== window || !event.data || event.data.source !== 'dbpw-capture') return;
  for (const { request, connections: found } of event.data.searches) {
    for (const summary of found) {
      const c = { ...summary, klasse: request.klasse, request };
      connections.set(connectionKey(c), c);
    }
  }
  scheduleDecorate();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.watches) loadWatched();
});

new MutationObserver(scheduleDecorate).observe(document.body, { childList: true, subtree: true });
window.postMessage({ source: 'dbpw-content' }, location.origin);
loadWatched();

// Development aid: a signal on this page makes the extension reload itself, so new code is picked up.
document.addEventListener('dbpw-dev-reload', () => {
  if (extensionAlive()) chrome.runtime.sendMessage({ type: 'devReload' });
});
