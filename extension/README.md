# Jamie's Brief (Comet extension)

Opens https://jamie-catt.com/brief/ on every new tab and keeps today's calendar events and
unread mail for the three Google accounts (read-only). Installed only on Jamie's laptop.

- Extension ID: `pdhipenmfffplldiaihdfmomniffcjik` (fixed by the `key` in manifest.json)
- OAuth client (Web application): `505256316993-t3gem667tl3jm69dtrvg40s4704irepn.apps.googleusercontent.com`
- Redirect URI registered in Google Cloud: `https://pdhipenmfffplldiaihdfmomniffcjik.chromiumapp.org/`

## Install
1. In Comet open `comet://extensions`, remove the old "Comet Daily Brief" (same ID), turn on Developer mode.
2. "Load unpacked" and pick this `extension` folder.
3. Open a new tab, click the person icon, and press "connect" for each account.

## What needs a reinstall
Only changes to `background.js` or `manifest.json`. Settings (mail filter and count, declined events,
the morning refresh hour, new-tab addresses) live in `brief/config.json` on the website and apply without one.
The page lives on the website (`brief/`) and updates with every deploy.
`offline/` is a copy of `brief/`, shown only when the laptop is offline.
