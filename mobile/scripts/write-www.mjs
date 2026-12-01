// Generates www/index.html and www/offline.html for an app (run from the app folder before `cap sync`).
// The app normally loads the live site; these local pages are only shown when it can't be reached.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const DEFAULT_SERVER = "https://dukaan-app.thankfulbay-6d5f36d2.centralindia.azurecontainerapps.io";
const role = path.basename(process.cwd()); // customer | shop | rider
const server = (process.env.DUKAAN_URL ?? DEFAULT_SERVER).replace(/\/$/, "");
const APPS = {
  customer: { path: "/", color: "#15803d", name: "Dukaan Express" },
  shop: { path: "/shop", color: "#0f3d24", name: "Dukaan Partner" },
  rider: { path: "/rider", color: "#b45309", name: "Dukaan Rider" },
};
const app = APPS[role] ?? APPS.customer;
const start = `${server}${app.path}`;
const color = app.color;
const name = app.name;

const page = (body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>${name}</title>
<style>
  html,body{margin:0;height:100%;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f7faf7;color:#14261c}
  main{min-height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:32px;text-align:center;box-sizing:border-box}
  .logo{width:72px;height:72px;border-radius:20px;background:${color};display:grid;place-items:center}
  h1{font-size:20px;margin:8px 0 0} p{margin:0;color:#56695e;max-width:320px;line-height:1.5}
  button{margin-top:8px;border:0;border-radius:12px;background:${color};color:#fff;font-size:16px;font-weight:700;padding:14px 28px}
</style>
</head>
<body><main>${body}</main>
<script>
  // These pages are bundled in the app: hide the launch screen ourselves (the website normally does it), or it stays on top.
  try { window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.SplashScreen && Capacitor.Plugins.SplashScreen.hide(); } catch (e) {}
  var START = ${JSON.stringify(start)};
  var BILLING = ${JSON.stringify(`${server}/shop/billing`)};
  function retry(){ document.getElementById('msg') && (document.getElementById('msg').textContent = 'Connecting…'); location.replace(START); }
</script>
</body>
</html>`;

const logo = `<div class="logo"><svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/></svg></div>`;

mkdirSync("www", { recursive: true });
writeFileSync("www/index.html", page(`${logo}<h1>${name}</h1><p id="msg">Loading…</p><script>location.replace(START)</script>`));
// Partner app: counter billing keeps working offline (the billing page is saved on the phone by its service worker).
const billingButton =
  role === "shop"
    ? `<button style="background:#fff;color:${color};border:2px solid ${color}" onclick="location.replace(BILLING)">Open billing (works offline)</button>`
    : "";
writeFileSync(
  "www/offline.html",
  page(`${logo}<h1>You're offline</h1><p id="msg">We couldn't reach ${name}. Check your internet connection and try again.</p><button onclick="retry()">Try again</button>${billingButton}
<script>window.addEventListener('online', retry);</script>`),
);
console.log(`www written for ${role} → ${start}`);
