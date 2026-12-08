// Lists the watches with current fares, stats and a price history plot.

const INK = { muted: '#898781', label: '#52514e', grid: '#e1e0d9', axis: '#c3c2b7', surface: '#ffffff' };
const HOUR = 3600000;
const NOTICES = {
  not_found: 'This connection was not found at the last check.',
  error: 'The last check failed. It will be tried again.',
};
const COLUMNS = [
  ['Fare', ''],
  ['Now', 'Price at the last check'],
  ['First', 'Price at the first check of this connection'],
  ['Low', 'Lowest price recorded'],
  ['High', 'Highest price recorded'],
];
// Shapes for buttons and card handles, each one path drawn in a 16 by 16 box.
const ICONS = {
  grip: [2.2, 6.7, 11.2].map((y) => [5.5, 10.5].map((x) => `M${x} ${y}a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z`).join('')).join(''),
  closed: 'M5.5 3v10L12 8z',
  open: 'M3 5.5h10L8 12z',
  bin: 'M6 1.5h4l.6 1.2H13.5v1.5h-11V2.7h2.9L6 1.5zM3.6 5.4h8.8l-.6 8a1.2 1.2 0 0 1-1.2 1.1H5.4a1.2 1.2 0 0 1-1.2-1.1l-.6-8zm2.5 1.7v5.3h1.1V7.1H6.1zm2.7 0v5.3h1.1V7.1H8.8z',
  pen: 'M11.2 1.6l3.2 3.2-8.6 8.6-3.9.7.7-3.9 8.6-8.6zm0 2.2L4 11l-.3 1.3L5 12l7.2-7.2-1-1z',
  bell: 'M8 1.5a4 4 0 0 0-4 4v2.6L2.6 11v1h10.8v-1L12 8.1V5.5a4 4 0 0 0-4-4zM6.5 13a1.5 1.5 0 0 0 3 0z',
};

const [list, schedule, refreshAll, exportButton, exportLogButton, editButton, toggleAll, sortSelect, intervalSelect] =
  ['watches', 'schedule', 'refresh-all', 'export', 'export-log', 'edit', 'toggle-all', 'sort', 'interval'].map((id) => document.getElementById(id));

const when = (t) =>
  new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const send = (type, fields) => chrome.runtime.sendMessage({ type, ...fields });
const currentPrice = (watch) => (watch.readings.length ? cheapestSaver(watch.readings.at(-1)) : null);
// Whether the Flexpreis line is drawn in the graphs. Switched by clicking the Flexpreis row of a table.
const flexShown = () => localStorage.getItem('showFlex') !== 'no';
const latestFlex = (watch) => (flexShown() && watch.readings.findLast((r) => r.flex != null)?.flex) || null;

// Delete buttons on the cards are shown only while edit mode is on. It is off whenever the popup opens.
let editing = false;
// Set while a card is dragged.
let draggedId = null;
// Set when a redraw was held back. It then runs when the drag or the typing ends.
let renderWaiting = false;
// Graphs to draw once their cards are in the page, because a canvas has no size before that.
let plots = [];
// A watch to open and point out, set when the list is opened from a notification.
let target = new URLSearchParams(location.hash.slice(1)).get('watch');
// The watch whose alert price was just saved, so its Save button reads "Saved" for a moment.
let saved = { id: null, at: 0 };

// Marks a control so that a redraw can give the focus back to its replacement.
function focusKey(node, key) {
  node.dataset.focus = key;
  return node;
}

// What the price slot of a card says when there is no saver fare to show, with its tooltip.
function missingPrice(watch) {
  if (watch.lastOutcome === 'not_found') return ['not found', 'This connection was not found at the last check.'];
  if (watch.readings.length) return ['no saver fare', 'No saver fare was available at the last check.'];
  return ['not checked yet', 'No price has been read yet.'];
}

function icon(name) {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(space, 'path');
  path.setAttribute('fill-rule', 'evenodd');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

function niceStep(range) {
  const raw = range / 3;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const factor = raw / magnitude;
  return (factor <= 1 ? 1 : factor <= 2 ? 2 : factor <= 5 ? 5 : 10) * magnitude;
}

function plotGeometry(canvas, watch) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const margin = { left: 46, right: 10, top: 8, bottom: 20 };
  const readings = watch.readings;
  const values = [...readings.flatMap((r) => SAVER_FARES.map((fare) => r[fare.key])), watch.threshold, latestFlex(watch)]
    .filter((value) => value != null);
  const pad = Math.max((Math.max(...values) - Math.min(...values)) * 0.15, 2);
  const low = Math.min(...values) - pad;
  const high = Math.max(...values) + pad;
  const t0 = readings[0].t;
  const tLast = readings.at(-1).t;
  // The time axis spans at least an hour, so a single reading is not stretched across the plot.
  const span = Math.max(tLast - t0, HOUR);
  // Points keep 6 px distance from the left and right ends of the axis.
  return {
    width, height, margin, low, high, t0, tLast,
    x: (t) => margin.left + 6 + ((t - t0) / span) * (width - margin.left - margin.right - 12),
    y: (v) => margin.top + ((high - v) / (high - low)) * (height - margin.top - margin.bottom),
  };
}

// Draws one step line per saver fare. A price holds until the next reading shows a different one.
function drawPlot(canvas, watch, hoverIndex) {
  const g = plotGeometry(canvas, watch);
  const ratio = window.devicePixelRatio || 1;
  canvas.width = g.width * ratio;
  canvas.height = g.height * ratio;
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  ctx.font = '11px system-ui, sans-serif';
  const left = g.margin.left;
  const right = g.width - g.margin.right;
  const bottom = g.height - g.margin.bottom;

  const text = (label, x, y, align, baseline) => {
    ctx.fillStyle = INK.label;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(label, x, y);
  };
  // A horizontal line across the plot, optionally dashed.
  const rule = (y, color, dash = [], width = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  // A label at the right end of a line, above or below it, on a white box so no line runs through it.
  // It moves left when the latest price marker would sit under it.
  const lineLabel = (label, y, below, markersY) => {
    const top = below ? y + 2 : y - 15;
    const end = markersY.some((m) => m + 6 > top && m - 6 < top + 13) ? right - 16 : right;
    const width = ctx.measureText(label).width;
    ctx.fillStyle = INK.surface;
    ctx.fillRect(end - width - 3, top, width + 6, 13);
    text(label, end, below ? y + 3 : y - 3, 'right', below ? 'top' : 'bottom');
  };
  const marker = (reading, fare, radius) => {
    for (const [color, r] of [[INK.surface, radius + 2], [fare.color, radius]]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(g.x(reading.t), g.y(reading[fare.key]), r, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const step = niceStep(g.high - g.low);
  const tick = new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: step < 1 ? 2 : 0 });
  for (let v = Math.ceil(g.low / step) * step; v <= g.high; v += step) {
    rule(g.y(v), INK.grid);
    text(tick.format(v), left - 6, g.y(v), 'right', 'middle');
  }
  rule(bottom, INK.axis);
  text(when(g.t0), left, bottom + 5, 'left', 'top');
  if (g.tLast - g.t0 >= HOUR) text(when(g.tLast), right, bottom + 5, 'right', 'top');
  const alertY = watch.threshold != null ? g.y(watch.threshold) : null;
  const flexY = latestFlex(watch) ? g.y(latestFlex(watch)) : null;
  if (alertY != null) rule(alertY, INK.muted, [4, 3]);
  if (flexY != null) rule(flexY, INK.muted, [1.5, 3], 1.5);

  if (hoverIndex != null) {
    ctx.strokeStyle = INK.axis;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(g.x(watch.readings[hoverIndex].t), g.margin.top);
    ctx.lineTo(g.x(watch.readings[hoverIndex].t), bottom);
    ctx.stroke();
  }

  for (const fare of SAVER_FARES) {
    ctx.strokeStyle = fare.color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    let previous = null;
    for (const reading of watch.readings) {
      const value = reading[fare.key];
      if (value != null && previous == null) ctx.moveTo(g.x(reading.t), g.y(value));
      if (value != null && previous != null) {
        ctx.lineTo(g.x(reading.t), g.y(previous));
        ctx.lineTo(g.x(reading.t), g.y(value));
      }
      previous = value;
    }
    ctx.stroke();

    // With many readings only the latest gets a marker.
    watch.readings.forEach((reading, index) => {
      if (reading[fare.key] == null) return;
      if (index === hoverIndex) marker(reading, fare, 5);
      else if (watch.readings.length <= 30 || index === watch.readings.length - 1) marker(reading, fare, 4);
    });
  }

  // Labels sit above their lines. Where the two would overlap, the lower line gets its label underneath.
  const latest = watch.readings.at(-1);
  const latestY = SAVER_FARES.map((fare) => latest[fare.key]).filter((value) => value != null).map(g.y);
  const close = alertY != null && flexY != null && Math.abs(alertY - flexY) < 16;
  if (alertY != null) lineLabel('alert price', alertY, close && alertY >= flexY, latestY);
  if (flexY != null) lineLabel('Flexpreis', flexY, close && flexY > alertY, latestY);
}

function swatch(fare) {
  const node = el('span', { className: 'swatch' });
  if (fare.reference) node.style.borderTop = `2px dotted ${fare.color}`;
  else node.style.background = fare.color;
  return node;
}

function buildPlot(watch) {
  const tip = el('div', { className: 'tip', hidden: true });
  const canvas = el('canvas', {
    role: 'img',
    ariaLabel: 'Graph of the saver fares over time',
    onmousemove: (event) => {
      const g = plotGeometry(canvas, watch);
      const distance = (reading) => Math.abs(g.x(reading.t) - event.offsetX);
      const nearest = watch.readings.reduce((best, reading, index) => (distance(reading) < distance(watch.readings[best]) ? index : best), 0);
      const reading = watch.readings[nearest];
      drawPlot(canvas, watch, nearest);
      tip.replaceChildren(
        el('div', {}, when(reading.t)),
        ...SAVER_FARES.map((fare) => el('div', {}, swatch(fare), `${fare.name}: ${price(reading[fare.key])}`)),
      );
      tip.hidden = false;
      // The tip sits on the side of the crosshair that has more room.
      const x = g.x(reading.t);
      tip.style.left = x < g.width / 2 ? `${x + 8}px` : '';
      tip.style.right = x < g.width / 2 ? '' : `${g.width - x + 8}px`;
    },
    onmouseleave: () => {
      tip.hidden = true;
      drawPlot(canvas, watch, null);
    },
  });
  plots.push(() => drawPlot(canvas, watch, null));
  return el('div', { className: 'plot' }, canvas, tip);
}

function buildTable(watch) {
  const head = el('tr', {}, ...COLUMNS.map(([label, title]) => el('th', { title }, label)));
  const rows = FARES.map((fare) => {
    const values = watch.readings.map((r) => r[fare.key]).filter((value) => value != null);
    const stats = values.length
      ? [watch.readings.at(-1)[fare.key], values[0], Math.min(...values), Math.max(...values)]
      : [null, null, null, null];
    const row = el('tr', {}, el('td', {}, swatch(fare), fare.name), ...stats.map((value) => el('td', {}, price(value))));
    if (!fare.reference) return row;
    // The Flexpreis row doubles as the switch for its line in the graphs.
    const toggle = () => {
      localStorage.setItem('showFlex', flexShown() ? 'no' : 'yes');
      render();
    };
    return focusKey(Object.assign(row, {
      className: flexShown() ? 'switch' : 'switch off',
      title: `Click to ${flexShown() ? 'hide' : 'show'} the Flexpreis line in the graphs`,
      tabIndex: 0,
      role: 'button',
      ariaPressed: String(flexShown()),
      onclick: toggle,
      onkeydown: (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        toggle();
      },
    }), 'flex');
  });
  return el('table', {}, head, ...rows);
}

// A red delete button that asks once before it deletes. The first click shows the question, the second deletes.
// The second click only counts after half a second, so a double-click does not delete.
// The question goes away again on Escape, when the focus leaves the button, or after four seconds.
function deleteButton(question, title, ids, resting = icon('bin')) {
  let armedAt = 0;
  let timer;
  const disarm = () => {
    clearTimeout(timer);
    armedAt = 0;
    button.replaceChildren(resting);
    button.ariaLabel = title;
  };
  const button = el('button', {
    type: 'button',
    className: 'danger',
    title,
    ariaLabel: title,
    onclick: () => {
      if (!armedAt) {
        armedAt = Date.now();
        button.textContent = question;
        button.ariaLabel = question;
        timer = setTimeout(disarm, 4000);
      } else if (Date.now() - armedAt > 500) {
        send('removeWatches', { ids });
      }
    },
    onkeydown: (event) => {
      if (event.key === 'Escape' && armedAt) {
        event.preventDefault();
        disarm();
      }
    },
    onblur: () => {
      if (armedAt) disarm();
    },
  }, resting);
  return button;
}

const deleteWatch = (watch, question) => deleteButton(question, 'Stop monitoring this connection and delete its price history', [watch.id]);

// Runs a redraw that was held back while the alert price field had the focus.
function redrawIfWaiting() {
  if (renderWaiting) render();
}

// The alert price row of an expanded card, and the note shown under it for an invalid entry.
function buildControls(watch) {
  const past = isPast(watch);
  const checkLabel = past ? 'This connection has departed' : 'Check this connection now';
  const note = el('p', { className: 'note', hidden: true }, 'Enter a price or leave empty.');
  const input = focusKey(el('input', {
    type: 'text',
    inputMode: 'decimal',
    placeholder: 'no alert',
    value: watch.threshold == null ? '' : watch.threshold.toFixed(2).replace('.', ','),
    onkeydown: (event) => {
      if (event.key === 'Enter') saveAlert();
    },
  }), 'alert');
  const justSaved = saved.id === watch.id && Date.now() - saved.at < 2000;
  const saveButton = focusKey(el('button', {
    type: 'button',
    title: 'Save the alert price',
    onclick: () => saveAlert(),
  }, justSaved ? 'Saved' : 'Save'), 'save');

  function saveAlert() {
    const threshold = parseAlertPrice(input.value);
    note.hidden = !Number.isNaN(threshold);
    if (Number.isNaN(threshold)) {
      input.focus();
      return;
    }
    saved = { id: watch.id, at: Date.now() };
    saveButton.textContent = 'Saved';
    setTimeout(() => {
      saveButton.textContent = 'Save';
    }, 2000);
    send('setThreshold', { id: watch.id, threshold });
    redrawIfWaiting();
  }

  const row = el('div', { className: 'controls' },
    el('label', { title: ALERT_HINT }, 'Alert under ', input, ' €'),
    saveButton,
    el('span', { className: 'spacer' }),
    focusKey(el('button', {
      type: 'button',
      className: 'symbol',
      disabled: past,
      title: checkLabel,
      ariaLabel: checkLabel,
      onclick: (event) => {
        event.currentTarget.disabled = true;
        send('checkNow', { id: watch.id });
        redrawIfWaiting();
      },
    }, '↻'), 'check'),
    focusKey(deleteWatch(watch, 'Delete with history?'), 'delete'));
  return [row, note];
}

// Sign left of the price: the cheapest saver fare now against the first reading. A dot means unchanged.
function buildTrend(watch) {
  const prices = watch.readings.map(cheapestSaver);
  const now = prices.at(-1);
  const first = prices.find((value) => value != null);
  if (now == null) return '';
  const previous = prices.at(-2);
  const lastMove = previous != null && previous !== now
    ? ` At the last check it went ${now < previous ? 'down' : 'up'} by ${price(Math.abs(now - previous))}.`
    : '';
  if (now === first) return el('span', { className: 'trend flat', title: `Same price as at the first reading.${lastMove}` }, '•');
  const down = now < first;
  return el('span', {
    className: down ? 'trend down' : 'trend up',
    title: `${down ? 'Down' : 'Up'} ${price(Math.abs(first - now))} since the first reading (${price(first)}).${lastMove}`,
  }, down ? '▼' : '▲');
}

function buildDetails(watch) {
  const checked = watch.lastCheck ? `Last checked ${when(watch.lastCheck)}` : 'Not checked yet';
  const count = watch.readings.length === 1 ? '1 reading' : `${watch.readings.length} readings`;
  // A graph is drawn only when it has a line to show.
  const drawable = watch.readings.some((r) => SAVER_FARES.some((fare) => r[fare.key] != null)) || latestFlex(watch);
  return [
    watch.readings.length ? buildTable(watch) : '',
    drawable ? buildPlot(watch) : '',
    ...buildControls(watch),
    el('p', { className: 'foot' },
      el('span', {}, `${checked} · ${count}`),
      focusKey(el('a', {
        href: watch.url, target: '_blank', rel: 'noreferrer', title: 'Open this search on bahn.de in a new tab',
      }, 'Open on bahn.de'), 'link')),
  ];
}

// Which cards are expanded is remembered between openings of the popup.
const expandedIds = () => new Set(JSON.parse(localStorage.getItem('expanded') || '[]'));
const storeExpandedIds = (ids) => localStorage.setItem('expanded', JSON.stringify([...ids]));

// A card is dragged by its handle and dropped above or below another card.
function enableDrag(card, handle) {
  const id = card.dataset.id;
  const clearMarks = () => {
    for (const node of list.querySelectorAll('.drop-before, .drop-after')) node.classList.remove('drop-before', 'drop-after');
  };
  handle.addEventListener('dragstart', (event) => {
    draggedId = id;
    event.dataTransfer.effectAllowed = 'move';
    // Firefox starts a drag only when it carries data.
    event.dataTransfer.setData('text/plain', id);
    event.dataTransfer.setDragImage(card, 12, 12);
    card.classList.add('dragging');
  });
  handle.addEventListener('dragend', () => {
    draggedId = null;
    card.classList.remove('dragging');
    clearMarks();
    if (renderWaiting) render();
  });
  card.addEventListener('dragover', (event) => {
    if (!draggedId || draggedId === id) return;
    event.preventDefault();
    const box = card.getBoundingClientRect();
    clearMarks();
    card.classList.add(event.clientY > box.top + box.height / 2 ? 'drop-after' : 'drop-before');
  });
  card.addEventListener('drop', (event) => {
    if (!draggedId || draggedId === id) return;
    event.preventDefault();
    const ids = [...list.querySelectorAll('.watch')].map((node) => node.dataset.id).filter((other) => other !== draggedId);
    ids.splice(ids.indexOf(id) + (card.classList.contains('drop-after') ? 1 : 0), 0, draggedId);
    // The order on screen, with the moved card, becomes the custom order. A sorted view switches to Custom.
    localStorage.setItem('sort', 'custom');
    send('reorder', { ids });
  });
}

// A note on a card, such as a moved arrival, with its date and a button that dismisses it.
function buildNote(watch, note) {
  const day = new Date(note.t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return el('p', { className: 'status note-row' },
    el('span', {}, `${day}: ${note.text}`),
    el('button', {
      type: 'button',
      className: 'dismiss',
      title: 'Dismiss this note',
      ariaLabel: 'Dismiss this note',
      onclick: () => send('dismissNote', { id: watch.id, noteId: note.id }),
    }, '×'));
}

// A card shows its heading with the current cheapest saver fare. Clicking the heading shows or hides the details.
function buildCard(watch, expanded, draggable) {
  const dep = new Date(watch.dep);
  // Such as "Fri 4 Dec", with the year added only when it is not the current one: "Sun 3 Jan 2027".
  const year = dep.getFullYear() !== new Date().getFullYear() ? ` ${dep.getFullYear()}` : '';
  const day = dep.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) + year;
  const sub = `${day}, ${watch.dep.slice(11, 16)} to ${watch.arr.slice(11, 16)} · ${watch.trains.join(', ')} · ${watch.klasse === 'KLASSE_1' ? '1st' : '2nd'} class`;
  const now = currentPrice(watch);
  const [missing, missingTitle] = missingPrice(watch);
  // Without a saver fare the slot shows the Flexpreis of the last check, marked as such.
  // A connection that was not found shows that instead, since its last Flexpreis is out of date.
  const flexNow = now == null && watch.lastOutcome !== 'not_found' ? watch.readings.at(-1)?.flex ?? null : null;
  const under = watch.threshold != null && now != null && now < watch.threshold;
  const alertNote = `Under your alert price of ${price(watch.threshold)}.`;
  const trend = buildTrend(watch);
  // What a screen reader says for the heading: route, price, trend, alert and the connection.
  const priceSpoken = now != null ? price(now) : flexNow != null ? `No saver fare, Flexpreis ${price(flexNow)}` : missing;
  const spoken = [`${watch.from} to ${watch.to}`, priceSpoken, trend && trend.title, under && alertNote, sub]
    .filter(Boolean)
    .map((part) => part.replace(/\.$/, ''))
    .join('. ');
  const heading = focusKey(el('button', {
    type: 'button',
    className: 'heading',
    title: expanded ? 'Hide details' : 'Show details',
    ariaLabel: spoken,
    ariaExpanded: expanded,
    onclick: () => {
      const ids = expandedIds();
      if (!ids.delete(watch.id)) ids.add(watch.id);
      storeExpandedIds(ids);
      render();
    },
  },
  el('span', { className: 'chevron' }, icon(expanded ? 'open' : 'closed')),
  // Each station name shortens on its own when space is tight, so bell, sign and price keep their place.
  el('span', { className: 'title', title: `${watch.from} → ${watch.to}` },
    el('span', { className: 'station' }, watch.from), '→', el('span', { className: 'station' }, watch.to)),
  el('span', { className: 'quote' },
    under ? el('span', { className: 'bell', title: alertNote }, icon('bell')) : '',
    trend,
    now != null
      ? el('strong', { className: 'now', title: 'Cheapest saver fare at the last check' }, price(now))
      : flexNow != null
        ? el('span', { className: 'now flex', title: 'No saver fare at the last check. Flexpreis shown.' },
          el('span', { className: 'fare-tag' }, 'Flex'), price(flexNow))
        : el('span', { className: 'now missing', title: missingTitle }, missing)),
  el('span', { className: 'sub' }, sub)), 'heading');

  const handle = draggable
    ? el('span', { className: 'handle grip', draggable: true, title: 'Drag to reorder' }, icon('grip'))
    : el('span', { className: 'handle' });
  const notice = NOTICES[watch.lastOutcome];
  const card = el('section', { className: expanded ? 'watch' : 'watch collapsed' },
    // The question in the heading is short, so the connection name keeps its room.
    el('div', { className: 'head' }, handle, heading, editing ? focusKey(deleteWatch(watch, 'Delete?'), 'delete-head') : ''),
    el('div', { className: 'body' },
      notice ? el('p', { className: 'status' }, notice) : '',
      ...(watch.notes || []).map((note) => buildNote(watch, note)),
      ...(expanded ? buildDetails(watch) : [])));
  card.dataset.id = watch.id;
  if (draggable) enableDrag(card, handle);
  return card;
}

// Connections whose departure has passed sit in their own section, closed until clicked. They are not dragged.
function buildPastSection(past, open, expanded) {
  const bar = el('div', { className: 'past-bar' }, focusKey(el('button', {
    type: 'button',
    className: 'past-toggle',
    title: 'Connections that have departed. They are no longer checked.',
    ariaExpanded: open,
    onclick: () => {
      localStorage.setItem('pastOpen', open ? 'no' : 'yes');
      render();
    },
  }, icon(open ? 'open' : 'closed'), `Past (${past.length})`), 'past'));
  if (!open) return el('section', { className: 'past' }, bar);
  bar.append(focusKey(deleteButton(`Delete ${past.length} with history?`,
    'Delete all departed connections and their price history', past.map((watch) => watch.id), 'Delete all past'), 'delete-past'));
  return el('section', { className: 'past' }, bar, ...past.map((watch) => buildCard(watch, expanded.has(watch.id), false)));
}

function sortWatches(watches, mode) {
  const byDeparture = (a, b) => a.dep.localeCompare(b.dep);
  const priceOf = (watch) => currentPrice(watch) ?? Infinity;
  if (mode === 'departure') return [...watches].sort(byDeparture);
  if (mode === 'price') return [...watches].sort((a, b) => priceOf(a) - priceOf(b) || byDeparture(a, b));
  return watches;
}

// The status line under the settings, as text and tooltip.
function scheduleNote({ watches, queue, nextCycleAt, pausedUntil, pauseReason, refresh }) {
  const now = Date.now();
  const clock = (t) => (new Date(t).toDateString() === new Date(now).toDateString()
    ? new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    : new Date(t).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }));
  // Departed connections are not checked, so without upcoming ones there is no schedule to show.
  if (!watches.some((watch) => !isPast(watch))) return ['', ''];
  if (refresh) return [`Checking ${refresh.done + 1} of ${refresh.total}`, ''];
  if (now < pausedUntil) {
    return [`Checks paused until ${clock(pausedUntil)}. bahn.de refused a check.`,
      `bahn.de refused a price check twice in a row${pauseReason ? ` (${pauseReason})` : ''}. `
      + 'Scheduled checks are paused. A successful check ends the pause, for example one started with the circular arrow at the top.',
      true];
  }
  if (queue.length) return ['Checking now', ''];
  return [`Next check ${clock(Math.max(nextCycleAt, now))}`,
    'Checks run only while Chrome is running, the Mac has been awake for five minutes and is online.'];
}

// A point in time as local time with its distance from UTC, such as 2026-11-15T12:07:19+01:00.
function localTime(t) {
  const offset = -new Date(t).getTimezoneOffset();
  const two = (n) => String(Math.abs(n)).padStart(2, '0');
  const local = new Date(t + offset * 60000).toISOString().slice(0, 19);
  return `${local}${offset < 0 ? '-' : '+'}${two(Math.trunc(offset / 60))}:${two(offset % 60)}`;
}

// The price history as CSV text: one row per check of a watch, missing fares as empty cells.
// Rows as CSV text: comma separated, quoted where needed, empty cells for missing values.
function csvText(rows) {
  const cell = (value) => {
    const text = value == null ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(',') + '\r\n').join('');
}

// Hands CSV text to the browser as a download named after today's date.
function download(name, rows) {
  const file = URL.createObjectURL(new Blob([csvText(rows)], { type: 'text/csv;charset=utf-8' }));
  el('a', { href: file, download: `${name}-${localTime(Date.now()).slice(0, 10)}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(file), 10000);
}

function buildCsv(watches) {
  const rows = [['watch_id', 'from', 'to', 'departure', 'arrival', 'trains', 'class', 'alert_price', 'checked_at',
    'super_sparpreis', 'sparpreis', 'flexpreis']];
  for (const watch of watches) {
    for (const reading of watch.readings) {
      rows.push([watch.id, watch.from, watch.to, watch.dep, watch.arr, watch.trains.join(' + '), watch.klasse.slice(-1),
        watch.threshold, localTime(reading.t), reading.ssp, reading.sp, reading.flex]);
    }
  }
  return rows;
}

// The check log: one row per attempt, with the tab used, how long its page was open and how long the Mac was awake.
function buildLog(log) {
  return [['checked_at', 'connection', 'tab', 'page_age_s', 'awake_min', 'outcome', 'detail'],
    ...log.map((entry) => [localTime(entry.t), entry.watch, entry.tab, entry.pageAgeS, entry.awakeMin, entry.outcome, entry.detail])];
}

async function render() {
  // A redraw would remove a card being dragged or an alert price being typed.
  if (draggedId || document.activeElement.matches('.controls input')) {
    renderWaiting = true;
    return;
  }
  renderWaiting = false;
  const state = await chrome.storage.local.get(STORED);
  const { watches } = state;
  intervalSelect.value = state.intervalMinutes;
  sortSelect.value = localStorage.getItem('sort') || 'custom';
  const [note, noteTitle, paused] = scheduleNote(state);
  schedule.textContent = note;
  schedule.title = noteTitle;
  schedule.classList.toggle('paused', Boolean(paused));
  for (const control of [editButton, toggleAll]) control.hidden = !watches.length;
  refreshAll.hidden = !watches.some((watch) => !isPast(watch));
  exportButton.hidden = !editing || !watches.length;
  exportLogButton.hidden = !editing;
  refreshAll.disabled = Boolean(state.refresh);
  editButton.classList.toggle('active', editing);
  editButton.ariaPressed = editing;
  editButton.title = editing ? 'Finish editing' : 'Edit the list: show the delete buttons and the CSV export';
  if (!watches.length) {
    list.replaceChildren(el('p', { className: 'empty' }, 'No connections monitored yet. Search on bahn.de and click "Monitor price" under a connection.'));
    return;
  }

  const sorted = sortWatches(watches, sortSelect.value);
  const upcoming = sorted.filter((watch) => !isPast(watch));
  const past = sorted.filter(isPast);
  // A departed watch opened from a notification opens the Past section.
  if (target && past.some((watch) => watch.id === target)) localStorage.setItem('pastOpen', 'yes');
  const pastOpen = localStorage.getItem('pastOpen') === 'yes';
  const shown = pastOpen ? sorted : upcoming;
  const expanded = expandedIds();
  const allExpanded = shown.length > 0 && shown.every((watch) => expanded.has(watch.id));
  toggleAll.hidden = !shown.length;
  toggleAll.textContent = allExpanded ? 'Collapse all' : 'Expand all';
  toggleAll.title = allExpanded ? 'Collapse every card' : 'Show the details of every card';
  toggleAll.onclick = () => {
    storeExpandedIds(allExpanded ? [] : shown.map((watch) => watch.id));
    render();
  };
  // The control with the focus is found again after the redraw by its card and kind.
  const focused = document.activeElement;
  const focusedCard = focused.closest('.watch');
  const refocus = list.contains(focused) && focused.dataset.focus
    ? `${focusedCard ? `.watch[data-id="${CSS.escape(focusedCard.dataset.id)}"] ` : ''}[data-focus="${focused.dataset.focus}"]`
    : null;
  plots = [];
  list.replaceChildren(
    ...upcoming.map((watch) => buildCard(watch, expanded.has(watch.id), true)),
    upcoming.length ? '' : el('p', { className: 'empty' }, 'No upcoming connections are monitored.'),
    past.length ? buildPastSection(past, pastOpen, expanded) : '',
  );
  for (const draw of plots) draw();
  if (refocus) list.querySelector(refocus)?.focus();
  if (target) {
    const card = list.querySelector(`.watch[data-id="${CSS.escape(target)}"]`);
    card?.classList.add('target');
    card?.scrollIntoView({ block: 'start' });
    target = null;
  }
}

refreshAll.onclick = () => {
  refreshAll.disabled = true;
  send('checkAll');
};
const exports = {
  csv: async () => download('db-price-watch', buildCsv((await chrome.storage.local.get(STORED)).watches)),
  log: async () => download('db-price-watch-log', buildLog((await chrome.storage.local.get({ log: [] })).log)),
};
// A download from the toolbar popup can fail in Firefox, so there the list opens in a tab, which saves the file.
const isFirefox = chrome.runtime.getURL('').startsWith('moz-extension:');
async function exportFile(kind) {
  if (!isFirefox || (await chrome.tabs.getCurrent())) exports[kind]();
  else chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html#export=${kind}`) });
}
exportButton.onclick = () => exportFile('csv');
exportLogButton.onclick = () => exportFile('log');
editButton.onclick = () => {
  editing = !editing;
  render();
};
sortSelect.onchange = () => {
  localStorage.setItem('sort', sortSelect.value);
  render();
};
intervalSelect.onchange = () => send('setInterval', { minutes: Number(intervalSelect.value) });
list.addEventListener('focusout', (event) => {
  // Focus moving from the alert price field to a button of the same row: that button runs the redraw after it has acted.
  const row = event.target.closest('.controls');
  if (row && event.relatedTarget && row.contains(event.relatedTarget)) return;
  redrawIfWaiting();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') render();
});
editButton.append(icon('pen'));
// Opening the popup marks notifications as read.
showUnread(0);
chrome.storage.local.set({ unread: 0 });
// A watch named in the address, from a notification click, starts expanded.
if (target) storeExpandedIds([...expandedIds(), target]);
render();
// A list opened for an export saves the file once. The address is cleared, so a reload does not save it again.
const exportKind = new URLSearchParams(location.hash.slice(1)).get('export');
if (Object.hasOwn(exports, exportKind)) {
  history.replaceState(null, '', location.pathname + location.search);
  exports[exportKind]();
}
