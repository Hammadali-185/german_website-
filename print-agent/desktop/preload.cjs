const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("pbPrinter", {
  getState: () => ipcRenderer.invoke("state:get"),
  startPairing: () => ipcRenderer.invoke("pairing:start"),
  openLogs: () => ipcRenderer.invoke("logs:open"),
  copyDiagnostics: () => ipcRenderer.invoke("logs:diagnostics"),
  setAutoStart: (enabled) => ipcRenderer.invoke("autostart:set", enabled),
  setPrintOutsideHours: (enabled) => ipcRenderer.invoke("printer:outside-hours", enabled),
  selectPrinter: (printerName) => ipcRenderer.invoke("printer:select", printerName),
  setPrinterFontSize: (printerName, fontSize) => ipcRenderer.invoke("printer:font-size", { printerName, fontSize }),
  restartAgent: () => ipcRenderer.invoke("agent:restart"),
  disconnect: () => ipcRenderer.invoke("device:disconnect"),
  scanPrinters: () => ipcRenderer.invoke("printers:scan"),
  setupPrinter: (options) => ipcRenderer.invoke("printer:setup", options),
  testPrinter: (printerName) => ipcRenderer.invoke("printer:test", printerName),
  onState: (handler) => {
    const listener = (_event, state) => handler(state);
    ipcRenderer.on("state", listener);
    return () => ipcRenderer.removeListener("state", listener);
  },
});
