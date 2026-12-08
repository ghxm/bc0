<img src="icons/arrow-128.png" width="64" alt="">

# bc0: train price monitor for bahn.de

Browser extension for Chrome and Firefox that monitors the price of train connections picked on bahn.de and notifies when the price drops below an alert price.

## Installation

Store versions are not available yet. Download the files from the [latest release](https://github.com/ghxm/bc0/releases/latest):

- Firefox (158 or later): open the `.xpi` file of the release in Firefox and confirm. The file is signed by Mozilla, so the add-on stays installed.
- Chrome: download the `.zip` file and unzip it. Open `chrome://extensions`, turn on Developer mode, click "Load unpacked" and select the unzipped folder.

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
