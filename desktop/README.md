# Dukaan Partner for Windows

An Electron window around the live shop panel (`https://partner.thedukaanexpress.com/shop`) that can print without the print window.
Website changes show up here without a new installer; only changes in this folder need one.

- `main.js`: window, navigation rules, start with the PC, full screen
- `preload.js`: `window.DukaanDesktop`, the only thing the website can call (used by `src/lib/pos/printer.ts`)
- `printers.js`: raw ESC/POS to Windows printers (USB), network printers (port 9100) and paired Bluetooth printers (COM port)
- `rules.js`: pure rules, tested by `npm test`
- Offline: the site's `public/billing-sw.js` opens billing from its saved copy

```
npm install && npx install-electron
npm test
DUKAAN_URL=http://127.0.0.1:3000 npm start   # against a local site
npm run build                                # dist/Dukaan-Partner-Setup-<version>.exe
```

To publish: raise `version` here and in `src/lib/windows-app.ts`, and push. The "Windows app" workflow builds the installer and puts it on a GitHub release; the site's `/download/windows` leads there.

The installer isn't code-signed, so Windows shows an "unknown publisher" warning. To sign it, set `CSC_LINK` and `CSC_KEY_PASSWORD` for the build.
