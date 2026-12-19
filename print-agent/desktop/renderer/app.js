const statusText = document.getElementById("status-text");
const statusMeta = document.getElementById("status-meta");
const pairingCard = document.getElementById("pairing-card");
const pairingCode = document.getElementById("pairing-code");
const printerList = document.getElementById("printer-list");
const scanMeta = document.getElementById("scan-meta");
const hardwareHint = document.getElementById("hardware-hint");
const testPrinter = document.getElementById("test-printer");
const autostart = document.getElementById("autostart");
const buttons = ["btn-scan", "btn-setup-usb", "btn-setup-lan", "btn-test"].map((id) => document.getElementById(id));

let busy = false;
let selectedPrinterName = "";

function setBusy(next) {
  busy = next;
  for (const button of buttons) button.disabled = next;
}

function hint(state) {
  const physical = (state.printers || []).filter((printer) => printer.physical !== false);
  const hardware = state.hardware || {};
  if (physical.length) return "";
  if ((hardware.devices || []).length) {
    return `USB-Drucker erkannt (${hardware.devices.join(", ")}), aber in Windows ist noch kein Drucker dafür eingerichtet. Bitte „Per USB einrichten“ drücken.`;
  }
  if ((hardware.freeUsbPorts || []).length) {
    return `USB-Druckeranschluss ${hardware.freeUsbPorts.join(", ")} ist frei. Ist der Vretti eingeschaltet und angeschlossen, bitte „Per USB einrichten“ drücken.`;
  }
  return "Kein Bondrucker gefunden. Drucker einschalten, USB-Kabel prüfen und „Erneut suchen“ drücken – oder per LAN einrichten.";
}

function render(state) {
  statusText.textContent = state.statusLabel || "Unbekannt";
  statusMeta.textContent = [
    state.computerName ? `Computer: ${state.computerName}` : null,
    state.paired ? "Gerät gekoppelt" : "Noch nicht gekoppelt",
    state.lastError ? `Hinweis: ${state.lastError}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  pairingCard.hidden = Boolean(state.paired) && !state.pairingCode;
  if (state.pairingCode) {
    pairingCard.hidden = false;
    pairingCode.textContent = state.pairingCode;
  }

  scanMeta.textContent = state.scanning
    ? "Suche läuft…"
    : state.lastScanAt
      ? `Zuletzt gesucht: ${new Date(state.lastScanAt).toLocaleTimeString("de-DE")}`
      : "";

  const printers = state.printers || [];
  printerList.innerHTML = "";
  if (!printers.length) {
    const li = document.createElement("li");
    li.textContent = state.scanning ? "Suche läuft…" : "Keine Drucker in Windows eingerichtet.";
    printerList.appendChild(li);
  }
  for (const printer of printers) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.disabled = printer.physical === false;
    button.className = printer.name === state.selectedPrinter ? "selected" : "";
    button.textContent = [
      printer.name,
      printer.online ? "bereit" : `nicht bereit${printer.status ? ` (${printer.status})` : ""}`,
      printer.port ? `Anschluss ${printer.port}` : null,
      printer.name === state.selectedPrinter ? "ausgewählt" : null,
      printer.preferred ? "Windows-Standard" : null,
      printer.physical === false ? "virtuell – wird nicht benutzt" : null,
    ]
      .filter(Boolean)
      .join(" · ");
    button.addEventListener("click", () => {
      window.pbPrinter.selectPrinter(printer.name).catch((error) => {
        statusMeta.textContent = error?.message || String(error);
      });
    });
    li.appendChild(button);
    printerList.appendChild(li);
  }
  hardwareHint.textContent = hint(state);

  const physical = printers.filter((printer) => printer.physical !== false);
  const selected = testPrinter.value;
  testPrinter.innerHTML = "";
  for (const printer of physical) {
    const option = document.createElement("option");
    option.value = printer.name;
    option.textContent = printer.name;
    testPrinter.appendChild(option);
  }
  if (physical.some((printer) => printer.name === state.selectedPrinter)) testPrinter.value = state.selectedPrinter;
  else if (physical.some((printer) => printer.name === selected)) testPrinter.value = selected;
  else {
    const vretti = physical.find((printer) => /vretti|v330|pos|80/i.test(printer.name));
    if (vretti) testPrinter.value = vretti.name;
  }
  const settingsCard = document.getElementById("print-settings-card");
  const fontSize = document.getElementById("font-size");
  const chosen = state.selectedPrinter || "";
  selectedPrinterName = chosen;
  settingsCard.hidden = !chosen;
  document.getElementById("print-settings-printer").textContent = chosen ? `Drucker: ${chosen}` : "";
  const profile = state.printerProfiles?.[chosen];
  const allowed = ["klein", "kurz", "kuerzer", "sehrkurz"];
  const size = allowed.includes(profile?.fontSize) ? profile.fontSize : "normal";
  if (document.activeElement !== fontSize) fontSize.value = size;
  document.getElementById("btn-test").disabled = busy || !physical.length;
  autostart.checked = Boolean(state.autoStart);
  const outside = document.getElementById("outside-hours");
  if (document.activeElement !== outside) outside.checked = Boolean(state.printOutsideHours);
}

async function run(action) {
  if (busy) return;
  setBusy(true);
  try {
    const result = await action();
    if (result && result.ok === false && result.error) statusMeta.textContent = result.error;
  } catch (error) {
    statusMeta.textContent = error?.message || String(error);
  } finally {
    setBusy(false);
    render(await window.pbPrinter.getState());
  }
}

window.pbPrinter.getState().then(render);
window.pbPrinter.onState(render);

document.getElementById("btn-pair").addEventListener("click", () => {
  window.pbPrinter.startPairing().catch((error) => {
    statusText.textContent = "Kopplung fehlgeschlagen";
    statusMeta.textContent = error?.message || String(error);
  });
});
document.getElementById("btn-scan").addEventListener("click", () => run(() => window.pbPrinter.scanPrinters()));
document.getElementById("btn-setup-usb").addEventListener("click", () => run(() => window.pbPrinter.setupPrinter({})));
document.getElementById("btn-setup-lan").addEventListener("click", () => {
  const ip = document.getElementById("printer-ip").value.trim();
  if (!ip) {
    statusMeta.textContent = "Bitte zuerst die IP-Adresse des Druckers eingeben.";
    return;
  }
  run(() => window.pbPrinter.setupPrinter({ ip }));
});
testPrinter.addEventListener("change", () => {
  if (!testPrinter.value) return;
  window.pbPrinter.selectPrinter(testPrinter.value).catch((error) => {
    statusMeta.textContent = error?.message || String(error);
  });
});
document.getElementById("btn-test").addEventListener("click", () => run(() => window.pbPrinter.testPrinter(testPrinter.value)));
document.getElementById("btn-restart").addEventListener("click", () => window.pbPrinter.restartAgent());
document.getElementById("btn-logs").addEventListener("click", () => window.pbPrinter.openLogs());
document.getElementById("btn-diag").addEventListener("click", async () => {
  await window.pbPrinter.copyDiagnostics();
  statusMeta.textContent = "Diagnose (ohne Geheimnisse) in die Zwischenablage kopiert.";
});
document.getElementById("btn-disconnect").addEventListener("click", () => {
  if (confirm("Diesen PC vom Bestellsystem trennen?")) window.pbPrinter.disconnect();
});
document.getElementById("font-size").addEventListener("change", (event) => {
  window.pbPrinter.setPrinterFontSize(selectedPrinterName, event.target.value).catch((error) => {
    statusMeta.textContent = error?.message || String(error);
  });
});
document.getElementById("outside-hours").addEventListener("change", (event) => {
  window.pbPrinter.setPrintOutsideHours(event.target.checked).catch((error) => {
    statusMeta.textContent = error?.message || String(error);
  });
});
autostart.addEventListener("change", () => window.pbPrinter.setAutoStart(autostart.checked));
