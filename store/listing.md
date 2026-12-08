# Store listing texts

Texts for the Chrome Web Store and addons.mozilla.org (AMO) forms. Upload `dist/bc0-<version>.zip`, made with `./build.sh`.

## Name

bc0: train price monitor for bahn.de

## Short description (Chrome, at most 132 characters, same as the manifest)

Monitors prices of train connections the user picks on bahn.de and notifies below an alert price. Not affiliated with Deutsche Bahn.

## Summary (AMO, at most 250 characters)

The extension checks the price of train connections the user picks on bahn.de every few hours and notifies the user when the price drops below the alert price. All data stays in the browser. Not affiliated with Deutsche Bahn.

## Description

The extension checks the price of train connections the user picks on bahn.de and notifies the user when the price drops below an alert price the user sets.

On bahn.de, every search result gets a "Monitor price" button. The user clicks it, enters an alert price (the current price is already filled in) and saves. The extension then checks the Super Sparpreis and Sparpreis of all monitored connections every 1 to 24 hours. If the cheaper of the two drops below the alert price, the user gets a desktop notification.

The toolbar popup lists all monitored connections with the current price, the lowest and highest price so far and a price chart. The Flexpreis is shown for comparison. The user can export the price history as a CSV file.

The extension runs its checks in the user's browser, in a bahn.de tab, and only while the browser is open. If bahn.de refuses a check, the extension waits between one hour and one day before trying again. If a connection disappears from the timetable, the extension notifies the user.

The extension has no server. All data stays in the user's browser and the extension sends nothing to the developer or anyone else. The only requests the extension makes are bahn.de searches for the connections the user picked.

bc0 is an independent project and not affiliated with Deutsche Bahn AG.

## Category

- Chrome: Travel if offered, otherwise Shopping
- AMO: Shopping

## Single purpose (Chrome)

Monitors the price of train connections the user picks on bahn.de and notifies the user when the price drops below the user's alert price.

## Permission justifications (Chrome)

- storage: Stores the monitored connections, their price history and the settings in the browser.
- alarms: Schedules the price checks.
- scripting: Runs the price check in a bahn.de tab, so bahn.de itself makes the search.
- notifications: Notifies the user when a price drops below the alert price or a connection is no longer found.
- Host permission https://www.bahn.de/*: Adds the "Monitor price" button to bahn.de search results, reads the connection the user picks and repeats the search for each check. No other site is accessed.
- Remote code: No. All code is in the package.

## Data usage (Chrome privacy tab, AMO data collection)

- Data collected: none. Only the bahn.de searches leave the browser.
- Certify that data is not sold, not used for unrelated purposes and not used for creditworthiness or lending.
- AMO: the manifest already declares `data_collection_permissions` as `none`.

## Privacy policy URL

https://github.com/ghxm/bc0/blob/main/store/privacy.md

## Images

In `store/images/`: two screenshots at 1280 x 800 for both stores and the small promo tile at 440 x 280 for Chrome. The icon is `icons/arrow-128.png`.
