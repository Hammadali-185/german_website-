const statusText = document.getElementById("status-text");
const statusMeta = document.getElementById("status-meta");
const pairingCard = document.getElementById("pairing-card");
const pairingCode = document.getElementById("pairing-code");
const printerList = document.getElementById("printer-list");
const autostart = document.getElementById("autostart");

function render(state) {
  statusText.textContent = state.statusLabel || "Unbekannt";
  statusMeta.textContent = [
    state.computerName ? `Computer: ${state.computerName}` : null,
    state.apiBase ? `Server: ${state.apiBase}` : null,
    state.lastError ? `Hinweis: ${state.lastError}` : null,
    state.paired ? "Gerät gekoppelt" : "Noch nicht gekoppelt",
  ]
    .filter(Boolean)
    .join(" · ");

  pairingCard.hidden = Boolean(state.paired) && !state.pairingCode;
  if (state.pairingCode) {
    pairingCard.hidden = false;
    pairingCode.textContent = state.pairingCode;
  }

  const printers = state.printers || [];
  printerList.innerHTML = "";
  if (!printers.length) {
    const li = document.createElement("li");
    li.textContent = "Keine Drucker erkannt. Bitte Drucker in Windows installieren.";
    printerList.appendChild(li);
  } else {
    for (const printer of printers) {
      const li = document.createElement("li");
      li.textContent = `${printer.name}${printer.online ? "" : " (offline)"}${printer.preferred ? " · Windows-Standard" : ""}${
        printer.physical === false ? " · virtuell" : ""
      }`;
      printerList.appendChild(li);
    }
  }

  autostart.checked = Boolean(state.autoStart);
}

window.pbPrinter.getState().then(render);
window.pbPrinter.onState(render);

document.getElementById("btn-pair").addEventListener("click", () => {
  window.pbPrinter.startPairing().catch((error) => {
    statusText.textContent = "Kopplung fehlgeschlagen";
    statusMeta.textContent = error?.message || String(error);
  });
});
document.getElementById("btn-restart").addEventListener("click", () => window.pbPrinter.restartAgent());
document.getElementById("btn-logs").addEventListener("click", () => window.pbPrinter.openLogs());
document.getElementById("btn-diag").addEventListener("click", async () => {
  await window.pbPrinter.copyDiagnostics();
  statusMeta.textContent = "Diagnose (ohne Geheimnisse) in die Zwischenablage kopiert.";
});
document.getElementById("btn-disconnect").addEventListener("click", () => {
  if (confirm("Diesen PC vom Bestellsystem trennen?")) window.pbPrinter.disconnect();
});
autostart.addEventListener("change", () => window.pbPrinter.setAutoStart(autostart.checked));
