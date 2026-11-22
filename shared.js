// Helpers used by the page script, the background part and the popup.

const FARES = [
  { key: 'ssp', name: 'Super Sparpreis', color: '#2a78d6' },
  { key: 'sp', name: 'Sparpreis', color: '#eb6834' },
  // The Flexpreis is a baseline for comparison, not a fare that is watched.
  { key: 'flex', name: 'Flexpreis', color: '#898781', reference: true },
];
const SAVER_FARES = FARES.filter((fare) => !fare.reference);

// Everything kept in local storage, with the value each entry starts with.
const STORED = {
  watches: [], queue: [], nextCycleAt: 0, pausedUntil: 0, pauseReason: '', pauseLength: 0, intervalMinutes: 210, refresh: null,
  // Notifications sent since the popup was last opened.
  unread: 0,
};

const ALERT_HINT = 'You are notified when the cheapest saver fare goes under this price. Leave empty for no price notifications.';

const euro = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' });
const price = (value) => (value == null ? 'n/a' : euro.format(value));

// The lower of the two saver fares of a reading, or null.
function cheapestSaver(reading) {
  const fares = SAVER_FARES.map((fare) => reading[fare.key]).filter((value) => value != null);
  return fares.length ? Math.min(...fares) : null;
}

const isPast = (watch) => new Date(watch.dep).getTime() <= Date.now();

const MAX_WATCHES = 50;

// Shows the number of unread notifications in Chrome's red badge on the toolbar icon. No badge at zero.
function showUnread(count) {
  chrome.action.setBadgeBackgroundColor({ color: '#ec0016' });
  chrome.action.setBadgeTextColor({ color: '#ffffff' });
  return chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
}

const connectionKey = (c) => [c.klasse, c.dep, c.arr, c.trains.join('+')].join('|');

// Reads an alert price field: null when empty, the number when valid, NaN otherwise.
function parseAlertPrice(text) {
  const value = Number(text.trim().replace(',', '.'));
  return text.trim() === '' ? null : value > 0 ? value : NaN;
}

function el(tag, props, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
