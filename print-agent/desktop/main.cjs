const { app, BrowserWindow, Tray, Menu, nativeImage, ipcMain, shell, clipboard } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { pathToFileURL } = require("node:url");

const DEFAULT_API_BASE = "https://www.xn--pizzblitz-t1a.online";
const SINGLE_INSTANCE = app.requestSingleInstanceLock();

let mainWindow = null;
let tray = null;
let agentCore = null;
let runner = null;
let pairingTimer = null;
let state = {
  paired: false,
  pairingCode: null,
  claimToken: null,
  expiresAt: null,
  computerName: os.hostname().slice(0, 80) || "Restaurant-PC",
  apiBase: DEFAULT_API_BASE,
  printers: [],
  statusLabel: "Startet…",
  lastError: null,
  autoStart: true,
};

function agentRoot() {
  if (app.isPackaged) return path.join(process.resourcesPath, "agent");
  return path.resolve(__dirname, "..");
}

function programDataRoot() {
  return process.env.PROGRAMDATA
    ? path.join(process.env.PROGRAMDATA, "PizzaBlitzPrintAgent")
    : path.join(app.getPath("userData"), "PizzaBlitzPrintAgent");
}

function configPath() {
  return path.join(programDataRoot(), "config.json");
}

function logPath() {
  return path.join(programDataRoot(), "agent.log");
}

function publishState(patch = {}) {
  state = { ...state, ...patch };
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("state", state);
  updateTray();
}

async function loadAgentCore() {
  if (agentCore) return agentCore;
  const moduleUrl = pathToFileURL(path.join(agentRoot(), "agent-core.mjs")).href;
  agentCore = await import(moduleUrl);
  return agentCore;
}

function readConfigFile() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), "utf8"));
  } catch {
    return null;
  }
}

async function ensureConfigScaffold() {
  fs.mkdirSync(programDataRoot(), { recursive: true });
  if (!fs.existsSync(configPath())) {
    fs.writeFileSync(
      configPath(),
      `${JSON.stringify({ apiBase: DEFAULT_API_BASE, token: "", computerName: state.computerName }, null, 2)}\n`,
      "utf8",
    );
  }
}

async function refreshFromDisk() {
  await ensureConfigScaffold();
  const config = readConfigFile();
  const paired = Boolean(config?.token);
  publishState({
    paired,
    apiBase: config?.apiBase || DEFAULT_API_BASE,
    computerName: config?.computerName || state.computerName,
    statusLabel: paired ? "Verbunden – warte auf Aufträge" : "Nicht gekoppelt",
    autoStart: app.getLoginItemSettings().openAtLogin,
  });
  return paired;
}

async function startRunner() {
  const core = await loadAgentCore();
  if (runner) runner.stop();
  runner = core.createAgentRunner({
    onStatus: (info) => {
      if (info.ok) {
        publishState({
          printers: (info.printers || []).map((printer) => ({
            ...printer,
            physical: !/microsoft print to pdf|xps document writer|onenote|fax|adobe pdf|cutepdf|pdf24|foxit/i.test(printer.name),
          })),
          statusLabel: "Verbunden – Druckdienst aktiv",
          lastError: null,
        });
      } else {
        publishState({ statusLabel: "Verbindungsproblem", lastError: info.error || "Unbekannter Fehler" });
      }
    },
  });
  runner.start();
}

async function stopRunner() {
  if (runner) runner.stop();
  runner = null;
}

async function beginPairing() {
  clearInterval(pairingTimer);
  const core = await loadAgentCore();
  publishState({ statusLabel: "Kopplung wird vorbereitet…", lastError: null });
  const started = await core.startPairing(state.apiBase || DEFAULT_API_BASE, state.computerName);
  publishState({
    paired: false,
    pairingCode: started.pairingCode,
    claimToken: started.claimToken,
    expiresAt: started.expiresAt,
    statusLabel: "Code eingeben auf der Website",
  });
  pairingTimer = setInterval(() => {
    void pollPairing();
  }, 2500);
  await pollPairing();
}

async function pollPairing() {
  if (!state.claimToken) return;
  const core = await loadAgentCore();
  try {
    const status = await core.pairingStatus(state.apiBase || DEFAULT_API_BASE, state.claimToken);
    if (status.status === "pending") {
      publishState({ statusLabel: "Warte auf Freigabe in Admin → Drucker" });
      return;
    }
    if (status.status === "expired") {
      clearInterval(pairingTimer);
      publishState({ pairingCode: null, claimToken: null, statusLabel: "Code abgelaufen – bitte neu starten", lastError: "Kopplung abgelaufen" });
      return;
    }
    if (status.status === "consumed") {
      clearInterval(pairingTimer);
      publishState({ pairingCode: null, claimToken: null, statusLabel: "Kopplung bereits abgeschlossen" });
      return;
    }
    if (status.status === "approved") {
      const completed = await core.completePairing(state.apiBase || DEFAULT_API_BASE, state.claimToken);
      await core.saveConfig(
        {
          apiBase: completed.apiBase || DEFAULT_API_BASE,
          token: completed.token,
          computerName: completed.agent?.name || state.computerName,
        },
        configPath(),
      );
      clearInterval(pairingTimer);
      publishState({
        paired: true,
        pairingCode: null,
        claimToken: null,
        statusLabel: "Gerät gekoppelt",
        computerName: completed.agent?.name || state.computerName,
        apiBase: completed.apiBase || DEFAULT_API_BASE,
      });
      await startRunner();
    }
  } catch (error) {
    // Still pending is surfaced as 409 sometimes; keep polling unless hard failure.
    const message = error instanceof Error ? error.message : String(error);
    if (/noch nicht freigegeben|PAIRING_PENDING/i.test(message)) {
      publishState({ statusLabel: "Warte auf Freigabe in Admin → Drucker" });
      return;
    }
    publishState({ lastError: message });
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 780,
    height: 860,
    show: true,
    autoHideMenuBar: true,
    icon: path.join(__dirname, "assets", "logo.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
  mainWindow.on("close", (event) => {
    if (!app.isQuiting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
}

function updateTray() {
  if (!tray) return;
  tray.setToolTip(`Pizza Blitz Drucker – ${state.statusLabel}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: state.statusLabel, enabled: false },
      { type: "separator" },
      {
        label: "Drucker-App öffnen",
        click: () => {
          if (!mainWindow) createWindow();
          mainWindow.show();
          mainWindow.focus();
        },
      },
      { label: "Druckdienst neu starten", click: () => void restartAgent() },
      { type: "separator" },
      {
        label: "Beenden",
        click: () => {
          app.isQuiting = true;
          app.quit();
        },
      },
    ]),
  );
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "assets", "logo.png"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon.resize({ width: 16, height: 16 }));
  updateTray();
  tray.on("double-click", () => {
    if (!mainWindow) createWindow();
    mainWindow.show();
  });
}

async function restartAgent() {
  await stopRunner();
  if (state.paired) {
    publishState({ statusLabel: "Druckdienst startet neu…" });
    await startRunner();
  }
}

async function disconnectDevice() {
  clearInterval(pairingTimer);
  await stopRunner();
  await ensureConfigScaffold();
  const core = await loadAgentCore();
  await core.saveConfig({ apiBase: DEFAULT_API_BASE, token: "", computerName: state.computerName }, configPath());
  publishState({
    paired: false,
    pairingCode: null,
    claimToken: null,
    printers: [],
    statusLabel: "Gerät getrennt – bitte neu koppeln",
  });
}

function registerIpc() {
  ipcMain.handle("state:get", async () => state);
  ipcMain.handle("pairing:start", async () => {
    await beginPairing();
    return state;
  });
  ipcMain.handle("logs:open", async () => {
    await ensureConfigScaffold();
    if (!fs.existsSync(logPath())) fs.writeFileSync(logPath(), "", "utf8");
    await shell.openPath(logPath());
  });
  ipcMain.handle("logs:diagnostics", async () => {
    const config = readConfigFile() || {};
    const diag = {
      appVersion: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      computerName: state.computerName,
      apiBase: config.apiBase || state.apiBase,
      paired: Boolean(config.token),
      tokenPrefix: config.token ? String(config.token).slice(0, 12) : null,
      printers: state.printers.map((printer) => ({ name: printer.name, online: printer.online, preferred: printer.preferred })),
      statusLabel: state.statusLabel,
      lastError: state.lastError,
      logPath: logPath(),
    };
    clipboard.writeText(JSON.stringify(diag, null, 2));
    return true;
  });
  ipcMain.handle("autostart:set", async (_event, enabled) => {
    app.setLoginItemSettings({ openAtLogin: Boolean(enabled), path: process.execPath });
    publishState({ autoStart: Boolean(enabled) });
    return true;
  });
  ipcMain.handle("agent:restart", async () => {
    await restartAgent();
    return state;
  });
  ipcMain.handle("device:disconnect", async () => {
    await disconnectDevice();
    return state;
  });
}

if (!SINGLE_INSTANCE) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    process.chdir(agentRoot());
    registerIpc();
    createTray();
    createWindow();
    app.setLoginItemSettings({ openAtLogin: true, path: process.execPath });
    const paired = await refreshFromDisk();
    if (paired) await startRunner();
    else {
      publishState({ statusLabel: "Bitte koppeln" });
      await beginPairing().catch((error) => {
        publishState({ statusLabel: "Kopplung nicht gestartet", lastError: error instanceof Error ? error.message : String(error) });
      });
    }
  });

  app.on("before-quit", () => {
    app.isQuiting = true;
    clearInterval(pairingTimer);
    if (runner) runner.stop();
  });

  app.on("window-all-closed", (event) => {
    event.preventDefault();
  });
}
