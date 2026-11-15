// Runs in the bahn.de page before the page's own code.
// Reads the page's own search request and answer and hands the needed parts to content.js.

(() => {
  // The page uses the relative address "api/angebote/fahrplan".
  const TARGET = 'api/angebote/fahrplan';
  // Searches made before content.js listens wait here. They are handed over once, then nothing is kept.
  let waiting = [];

  // Reduces one connection of a search answer to the fields a watch needs.
  const summarize = (verbindung) => {
    const legs = verbindung.verbindungsAbschnitte;
    const last = legs[legs.length - 1];
    return {
      from: legs[0].abfahrtsOrt,
      to: last.ankunftsOrt,
      dep: legs[0].abfahrt.sollzeit,
      arr: last.ankunft.sollzeit,
      trains: legs.filter((leg) => leg.verkehrsmittel.typ === 'PUBLICTRANSPORT').map((leg) => leg.verkehrsmittel.name),
      price: verbindung.angebotsPreis ? verbindung.angebotsPreis.betrag : null,
    };
  };

  const post = (searches) => window.postMessage({ source: 'dbpw-capture', searches }, location.origin);

  const record = (requestText, answerText) => {
    let search;
    try {
      search = {
        request: JSON.parse(requestText),
        connections: (JSON.parse(answerText).verbindungen || []).map(summarize),
      };
    } catch (e) {
      // Not a search answer in the expected form.
      return;
    }
    if (waiting) waiting.push(search);
    else post([search]);
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.dbpwUrl = String(url);
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.dbpwUrl && this.dbpwUrl.includes(TARGET) && typeof body === 'string') {
      this.addEventListener('load', () => {
        if (this.status < 200 || this.status >= 300) return;
        const text = this.responseType === '' || this.responseType === 'text'
          ? this.responseText
          : JSON.stringify(this.response);
        record(body, text);
      });
    }
    return originalSend.apply(this, arguments);
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.source !== 'dbpw-content' || !waiting) return;
    post(waiting);
    waiting = null;
  });
})();
