# Store listing texts

Texts to paste into the Chrome Web Store and addons.mozilla.org (AMO) forms. Upload `dist/bc0-<version>.zip`, made with `./build.sh`.

## Name

bc0: train price watch for bahn.de

## Short description (Chrome summary, at most 132 characters, same as the manifest)

Watches saver fares of train connections you pick on bahn.de and alerts you under your price. Not affiliated with Deutsche Bahn.

## Summary (AMO, at most 250 characters)

Pick train connections on bahn.de and bc0 checks their Super Sparpreis and Sparpreis every few hours. You get a notification when the cheapest saver fare goes under your alert price. All data stays in your browser. Not affiliated with Deutsche Bahn.

## Description

Saver fares on bahn.de change often. bc0 watches the connections you care about, so you do not have to search again and again.

How it works:
- Search for a connection on bahn.de as usual. Under each result there is a "Monitor price" button.
- Click it and enter an alert price. The price shown for the connection is filled in for you.
- bc0 checks the Super Sparpreis and Sparpreis of every watched connection, once every 1 to 24 hours (you choose).
- When the cheapest saver fare goes under your alert price, you get a desktop notification.
- The toolbar popup lists your connections with the current price, the lowest and highest price seen, and a small price graph. The Flexpreis is shown for comparison.
- Export the price history as a CSV file.

Good to know:
- Checks run in your own browser, in a bahn.de tab, the same way a search of your own would. They only run while the browser is open.
- bahn.de sometimes refuses automated checks. bc0 then waits before trying again, from one hour up to a day.
- If a connection disappears from the timetable, bc0 tells you.

Privacy: bc0 has no server. Your watched connections, prices and settings are stored only in your browser. bc0 sends nothing to its developer or to anyone else. The only requests it makes are bahn.de searches for the connections you chose.

bc0 is an independent project. It is not affiliated with, endorsed by or connected to Deutsche Bahn AG. "bahn.de" names the website it works with.

## Category

- Chrome: Travel (if offered), otherwise Shopping
- AMO: Shopping

## Single purpose (Chrome)

Monitor the price of train connections the user picks on bahn.de and notify the user when the price drops under the user's alert price.

## Permission justifications (Chrome)

- storage: Saves the user's watched connections, their price history and settings in the browser.
- alarms: Schedules the regular price checks.
- scripting: Runs the price check inside a bahn.de tab, so the search is made by the website itself in the user's session.
- notifications: Tells the user when a price goes under their alert price, or when a connection is no longer found.
- Host permission https://www.bahn.de/*: Adds the "Monitor price" button to bahn.de search results, reads the listed connections when the user clicks it, and repeats the search for the price checks. No other site is accessed.
- Remote code: No. All code is in the package.

## Data usage (Chrome privacy tab, AMO data collection)

- Data collected: none. Nothing leaves the user's browser except the bahn.de searches the extension makes on the user's behalf.
- Certify: not sold to third parties, not used for unrelated purposes, not used for creditworthiness or lending.
- AMO: the manifest already declares `data_collection_permissions` as `none`.

## Privacy policy URL

Public link to `store/privacy.md` (to be decided).

## Screenshots and images

In `store/images/`: screenshots at 1280 x 800 for both stores, the small promo tile at 440 x 280 for Chrome, the icon at 128 x 128 from `icons/arrow-128.png`.
