#!/bin/sh
# Packs the extension files into dist/bc0-<version>.zip, the file uploaded to the Chrome and Firefox stores.
set -e
cd "$(dirname "$0")"
version=$(python3 -c "import json; print(json.load(open('manifest.json'))['version'])")
mkdir -p dist
rm -f "dist/bc0-$version.zip"
zip -q -X "dist/bc0-$version.zip" manifest.json background.js capture.js content.js popup.js shared.js \
  content.css popup.css popup.html icons/arrow-16.png icons/arrow-32.png icons/arrow-48.png icons/arrow-128.png
echo "dist/bc0-$version.zip"
