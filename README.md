<img src="icons/arrow-128.png" width="64" alt="">

# bc0: Train Price Monitor for bahn.de

Browser extension for Chrome and Firefox that monitors the price of train connections picked on bahn.de and notifies when the price drops below an alert price.

[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/bllcggjfjfoknlbleepiiaahbdabalpm?label=Chrome%20Web%20Store)](https://chromewebstore.google.com/detail/bllcggjfjfoknlbleepiiaahbdabalpm)
[![Firefox Add-ons](https://img.shields.io/amo/v/bc0-train-price-monitor?label=Firefox%20Add-ons)](https://addons.mozilla.org/firefox/addon/bc0-train-price-monitor/)

## Installation

- **Chrome:** [install from the Chrome Web Store](https://chromewebstore.google.com/detail/bllcggjfjfoknlbleepiiaahbdabalpm)
- **Firefox** (158 or later): [install from Firefox Add-ons](https://addons.mozilla.org/firefox/addon/bc0-train-price-monitor/)

The files of each version are also on the [releases page](https://github.com/ghxm/bc0/releases/latest).

On bahn.de, search for a connection and click "Monitor price" under a result.

## Development

Plain JavaScript, Manifest V3, no build step and no dependencies. Both browsers run the same files.

- `node tests/background-test.js` runs the tests.
- `./build.sh` packs the store zip into `dist/`.
- A tag `v<version>` matching `manifest.json` starts a release, see `.github/workflows/release.yml`.

Prices come from bahn.de's own search, run in a bahn.de tab in the browser. The extension has no server and keeps all data in the browser, see the [privacy policy](store/privacy.md).

## Notes

This project is developed with AI support (Claude Code).

bc0 is an independent project and not affiliated with Deutsche Bahn AG.

License: [MIT](LICENSE)
