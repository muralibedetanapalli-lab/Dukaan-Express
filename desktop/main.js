"use strict";
/** Dukaan Partner for Windows: the live shop panel in its own window, with direct printing. */
const path = require("node:path");
const fs = require("node:fs");
const { app, BrowserWindow, Menu, ipcMain, shell, session } = require("electron");
const { LIVE, isSite, whereTo } = require("./rules");
const printers = require("./printers");

const SITE = (!app.isPackaged && process.env.DUKAAN_URL) || LIVE;
const START = `${SITE}/shop`;
const OFFLINE = path.join(__dirname, "offline.html");
if (!app.isPackaged && process.env.DUKAAN_DATA) app.setPath("userData", process.env.DUKAAN_DATA);
app.setAppUserModelId("com.thedukaanexpress.partner");

let win = null;

// ───────────── This PC's choices ─────────────
const file = () => path.join(app.getPath("userData"), "options.json");
function options() {
  try {
    const o = JSON.parse(fs.readFileSync(file(), "utf8"));
    return { startWithPc: o.startWithPc === true, fullScreen: o.fullScreen === true };
  } catch {
    return { startWithPc: false, fullScreen: false };
  }
}
function setOptions(change) {
  const o = options();
  for (const k of ["startWithPc", "fullScreen"]) if (typeof change?.[k] === "boolean") o[k] = change[k];
  fs.writeFileSync(file(), JSON.stringify(o));
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: o.startWithPc });
  if (win && typeof change?.fullScreen === "boolean") win.setFullScreen(o.fullScreen);
  return o;
}

// ───────────── What the website may ask for (only our own pages, only the main frame) ─────────────
function handle(name, fn) {
  ipcMain.handle(`dukaan:${name}`, async (event, arg) => {
    const f = event.senderFrame;
    if (!f || f.parent || !isSite(f.url, SITE)) return { error: "Not allowed" };
    try {
      return { value: await fn(arg, event) };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  });
}
handle("printers", async (_a, event) => {
  const [installed, bluetooth] = await Promise.all([event.sender.getPrintersAsync(), printers.bluetoothPrinters()]);
  return [...installed.map((p) => ({ address: `win:${p.name}`, name: p.displayName || p.name, kind: "Windows" })), ...bluetooth];
});
handle("print", async (o) => {
  await printers.print(o?.address, Buffer.from(String(o?.data ?? ""), "base64"));
});
handle("options", () => options());
handle("setOptions", (o) => setOptions(o));

// ───────────── Window ─────────────
const outside = (url) => void shell.openExternal(url).catch(() => {});

function guard(contents) {
  contents.on("will-navigate", (e) => {
    const to = whereTo(e.url, contents.getURL(), SITE);
    if (to === "stay") return;
    e.preventDefault();
    if (to === "outside") outside(e.url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    const to = whereTo(url, contents.getURL(), SITE);
    if (to === "outside") outside(url);
    if (to !== "stay") return { action: "deny" };
    // Our own files (a PDF, a picture) and payment pages: a plain extra window without the printer bridge.
    return {
      action: "allow",
      overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { preload: undefined, sandbox: true, contextIsolation: true, nodeIntegration: false } },
    };
  });
}
app.on("web-contents-created", (_e, contents) => guard(contents));

function home() {
  win?.loadURL(START).catch(() => {}); // failures show the offline page (did-fail-load)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 480,
    minHeight: 560,
    title: "Dukaan Partner",
    backgroundColor: "#f7faf7",
    autoHideMenuBar: true,
    fullscreen: options().fullScreen,
    icon: path.join(__dirname, "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      autoplayPolicy: "no-user-gesture-required", // the kitchen's new-order beep
      backgroundThrottling: false, // keep watching for kitchen tickets while minimised
    },
  });
  if (!options().fullScreen) win.maximize();
  const w = win;
  w.webContents.on("did-fail-load", (_e, code, _d, url, mainFrame) => {
    if (!mainFrame || code === -3 || url.startsWith("file:")) return;
    void w.loadFile(OFFLINE, { query: { start: START, offline: "1" } });
  });
  w.webContents.on("render-process-gone", () => home());
  w.on("closed", () => (win = null));
  // A picture to look at while the first page loads.
  w.loadFile(OFFLINE, { query: { start: START } }).then(home, home);
}

const menu = () =>
  Menu.buildFromTemplate([
    {
      label: "Dukaan Partner",
      submenu: [
        { label: "Home", accelerator: "Alt+Home", click: home },
        { label: "Back", accelerator: "Alt+Left", click: () => win?.webContents.navigationHistory.goBack() },
        { role: "reload" },
        { type: "separator" },
        { role: "togglefullscreen", label: "Full screen" },
        { role: "resetZoom", label: "Normal size" },
        { role: "zoomIn", label: "Bigger" },
        { role: "zoomOut", label: "Smaller" },
        { type: "separator" },
        { label: `Version ${app.getVersion()}`, enabled: false },
        { role: "quit", label: "Close" },
      ],
    },
    { role: "editMenu" },
  ]);

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (!win) return createWindow();
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.whenReady().then(() => {
    const s = session.defaultSession;
    s.setUserAgent(`${s.getUserAgent().replace(/ (dukaan-partner-desktop|DukaanPartner|Electron)\/\S+/g, "")} DukaanDesktop/${app.getVersion()}`);
    const allowed = (p, url) => isSite(url, SITE) && ["notifications", "clipboard-sanitized-write", "fullscreen"].includes(p);
    s.setPermissionRequestHandler((_c, p, done, d) => done(allowed(p, d.requestingUrl)));
    s.setPermissionCheckHandler((_c, p, origin) => allowed(p, origin));
    Menu.setApplicationMenu(menu());
    createWindow();
  });
  app.on("window-all-closed", () => app.quit());
}
