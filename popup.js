// Lists the watches with current fares, stats and a price history plot.

const INK = { muted: '#898781', grid: '#e1e0d9', axis: '#c3c2b7', surface: '#ffffff' };
const HOUR = 3600000;
const NOTICES = {
  not_found: 'This connection was not found at the last check.',
  error: 'The last check failed. It will be tried again.',
};
const COLUMNS = [
  ['Fare', ''],
  ['Now', 'Price at the last check'],
  ['First', 'Price at the first reading of this watch'],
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

const [list, schedule, refreshAll, exportButton, editButton, toggleAll, sortSelect, intervalSelect] =
  ['watches', 'schedule', 'refresh-all', 'export', 'edit', 'toggle-all', 'sort', 'interval'].map((id) => document.getElementById(id));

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
    ctx.fillStyle = INK.muted;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(label, x, y);
  };
  // A horizontal line across the plot, optionally dashed and with a label above its right end.
  const rule = (y, color, dash = [], label = '', width = 1) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
    ctx.setLineDash([]);
    text(label, right, y - 2, 'right', 'bottom');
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
  if (watch.threshold != null) rule(g.y(watch.threshold), INK.muted, [4, 3], 'alert price');
  if (latestFlex(watch)) rule(g.y(latestFlex(watch)), INK.muted, [1.5, 3], 'Flexpreis', 1.5);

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
    return Object.assign(row, {
      className: flexShown() ? 'switch' : 'switch off',
      title: `Click to ${flexShown() ? 'hide' : 'show'} the Flexpreis line in the graphs`,
      tabIndex: 0,
      role: 'button',
      onclick: toggle,
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') toggle();
      },
    });
  });
  return el('table', {}, head, ...rows);
}

// A red bin that asks once before it deletes. The first click shows the question, the second deletes.
// The second click only counts after half a second, so a double-click does not delete.
function deleteButton(question, title, ids) {
  let armedAt = 0;
  const button = el('button', {
    type: 'button',
    className: 'danger',
    title,
    ariaLabel: title,
    onclick: () => {
      if (!armedAt) {
        armedAt = Date.now();
        button.textContent = question;
      } else if (Date.now() - armedAt > 500) {
        send('removeWatches', { ids });
      }
    },
  }, icon('bin'));
  return button;
}

const deleteWatch = (watch, question) => deleteButton(question, 'Delete this watch and its price history', [watch.id]);

function buildControls(watch) {
  const past = isPast(watch);
  const input = el('input', {
    type: 'text',
    inputMode: 'decimal',
    placeholder: 'none',
    value: watch.threshold == null ? '' : String(watch.threshold).replace('.', ','),
  });
  return el('div', { className: 'controls' },
    el('label', { title: ALERT_HINT }, 'Alert under ', input, ' EUR'),
    el('button', {
      type: 'button',
      title: 'Save the alert price',
      onclick: () => {
        const threshold = parseAlertPrice(input.value);
        if (!Number.isNaN(threshold)) send('setThreshold', { id: watch.id, threshold });
      },
    }, 'Save'),
    el('span', { className: 'spacer' }),
    el('button', {
      type: 'button',
      className: 'symbol',
      disabled: past,
      title: past ? 'This connection has departed' : 'Read the prices of this connection now',
      ariaLabel: 'Check this connection now',
      onclick: (event) => {
        event.currentTarget.disabled = true;
        send('checkNow', { id: watch.id });
      },
    }, '↻'),
    deleteWatch(watch, 'Delete with history?'));
}

// Sign left of the price: the cheapest saver fare now against the first reading. A dot means unchanged.
function buildTrend(watch) {
  const prices = watch.readings.map(cheapestSaver);
  const now = prices.at(-1);
  const first = prices.find((value) => value != null);
  if (now == null) {
    const title = prices.length ? 'No saver fare was available at the last check.' : 'No price has been read yet.';
    return el('span', { className: 'trend flat', title }, '•');
  }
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
  return [
    buildTable(watch),
    watch.readings.some((r) => FARES.some((fare) => r[fare.key] != null)) ? buildPlot(watch) : '',
    buildControls(watch),
    el('p', { className: 'foot' },
      el('span', {}, `${checked} · ${count}`),
      el('a', { href: watch.url, target: '_blank', rel: 'noreferrer', title: 'Open this search on bahn.de in a new tab' }, 'Open on bahn.de')),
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

// A card shows its heading with the current cheapest saver fare. Clicking the heading shows or hides the details.
function buildCard(watch, expanded, draggable) {
  const day = new Date(watch.dep).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const now = currentPrice(watch);
  const heading = el('button', {
    type: 'button',
    className: 'heading',
    title: expanded ? 'Hide details' : 'Show details',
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
    watch.threshold != null && now != null && now < watch.threshold
      ? el('span', { className: 'bell', title: `Under your alert price of ${price(watch.threshold)}.` }, icon('bell'))
      : '',
    buildTrend(watch),
    el('strong', { className: 'now', title: 'Cheapest saver fare at the last check' }, price(now))),
  el('span', { className: 'sub' },
    `${day}, ${watch.dep.slice(11, 16)} to ${watch.arr.slice(11, 16)} · ${watch.trains.join(', ')} · ${watch.klasse === 'KLASSE_1' ? '1st' : '2nd'} class`));

  const handle = draggable
    ? el('span', { className: 'handle grip', draggable: true, title: 'Drag to reorder' }, icon('grip'))
    : el('span', { className: 'handle' });
  const notice = NOTICES[watch.lastOutcome];
  const card = el('section', { className: expanded ? 'watch' : 'watch collapsed' },
    el('div', { className: 'head' }, handle, heading, editing ? deleteWatch(watch, 'Delete?') : ''),
    el('div', { className: 'body' }, notice ? el('p', { className: 'status' }, notice) : '', ...(expanded ? buildDetails(watch) : [])));
  card.dataset.id = watch.id;
  if (draggable) enableDrag(card, handle);
  return card;
}

// Connections whose departure has passed sit in their own section, closed until clicked. They are not dragged.
function buildPastSection(past, open, expanded) {
  const bar = el('div', { className: 'past-bar' }, el('button', {
    type: 'button',
    className: 'past-toggle',
    title: 'Connections that have departed. They are no longer checked.',
    ariaExpanded: open,
    onclick: () => {
      localStorage.setItem('pastOpen', open ? 'no' : 'yes');
      render();
    },
  }, `${open ? '▾' : '▸'} Past (${past.length})`));
  if (!open) return el('section', { className: 'past' }, bar);
  const removeAll = deleteButton(`Delete ${past.length} with history?`,
    'Delete all departed connections and their price history', past.map((watch) => watch.id));
  removeAll.replaceChildren('Delete all past');
  bar.append(removeAll);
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
    : when(t));
  if (!watches.length) return ['', ''];
  if (refresh) return [`Checking ${refresh.done + 1} of ${refresh.total}`, ''];
  if (now < pausedUntil) {
    return [`Paused until ${clock(pausedUntil)} after a refused check. Refresh to resume.`,
      `bahn.de refused a price check twice in a row${pauseReason ? ` (${pauseReason})` : ''}. `
      + 'Scheduled checks are paused. A successful check ends the pause, for example with the refresh button.'];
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
function buildCsv(watches) {
  const cell = (value) => {
    const text = value == null ? '' : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const rows = [['watch_id', 'from', 'to', 'departure', 'arrival', 'trains', 'class', 'alert_price', 'checked_at',
    'super_sparpreis', 'sparpreis', 'flexpreis']];
  for (const watch of watches) {
    for (const reading of watch.readings) {
      rows.push([watch.id, watch.from, watch.to, watch.dep, watch.arr, watch.trains.join(' + '), watch.klasse.slice(-1),
        watch.threshold, localTime(reading.t), reading.ssp, reading.sp, reading.flex]);
    }
  }
  return rows.map((row) => row.map(cell).join(',') + '\r\n').join('');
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
  [schedule.textContent, schedule.title] = scheduleNote(state);
  for (const control of [refreshAll, editButton, toggleAll]) control.hidden = !watches.length;
  exportButton.hidden = !editing || !watches.length;
  refreshAll.disabled = Boolean(state.refresh);
  editButton.classList.toggle('active', editing);
  editButton.ariaPressed = editing;
  editButton.title = editing ? 'Finish editing and hide the delete buttons' : 'Edit the list: show a delete button on every card';
  if (!watches.length) {
    list.replaceChildren(el('p', { className: 'empty' }, 'No watches yet. Open a search on bahn.de and click "Monitor price" under a connection.'));
    return;
  }

  const sorted = sortWatches(watches, sortSelect.value);
  const upcoming = sorted.filter((watch) => !isPast(watch));
  const past = sorted.filter(isPast);
  const pastOpen = localStorage.getItem('pastOpen') === 'yes';
  const shown = pastOpen ? sorted : upcoming;
  const expanded = expandedIds();
  const allExpanded = shown.length > 0 && shown.every((watch) => expanded.has(watch.id));
  toggleAll.textContent = allExpanded ? 'Collapse all' : 'Expand all';
  toggleAll.title = allExpanded ? 'Collapse every card' : 'Show the details of every card';
  toggleAll.onclick = () => {
    storeExpandedIds(allExpanded ? [] : shown.map((watch) => watch.id));
    render();
  };
  plots = [];
  list.replaceChildren(
    ...upcoming.map((watch) => buildCard(watch, expanded.has(watch.id), true)),
    upcoming.length ? '' : el('p', { className: 'empty' }, 'No upcoming connections are being watched.'),
    past.length ? buildPastSection(past, pastOpen, expanded) : '',
  );
  for (const draw of plots) draw();
}

refreshAll.onclick = () => {
  refreshAll.disabled = true;
  send('checkAll');
};
exportButton.onclick = async () => {
  const { watches } = await chrome.storage.local.get(STORED);
  const file = URL.createObjectURL(new Blob([buildCsv(watches)], { type: 'text/csv;charset=utf-8' }));
  el('a', { href: file, download: `db-price-watch-${localTime(Date.now()).slice(0, 10)}.csv` }).click();
  URL.revokeObjectURL(file);
};
editButton.onclick = () => {
  editing = !editing;
  render();
};
sortSelect.onchange = () => {
  localStorage.setItem('sort', sortSelect.value);
  render();
};
intervalSelect.onchange = () => send('setInterval', { minutes: Number(intervalSelect.value) });
list.addEventListener('focusout', () => {
  if (renderWaiting) render();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') render();
});
editButton.append(icon('pen'));
// Opening the popup marks notifications as read.
showToolbarIcon(false);
chrome.storage.local.set({ unread: false });
render();
