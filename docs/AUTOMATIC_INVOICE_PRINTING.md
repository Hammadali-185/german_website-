# Automatic thermal POS receipt printing

The website cannot open the printer attached to the owner's PC. Checkout saves the order and shows it in the admin portal. The same placement creates the **A4 invoice** (unchanged) and, when automatic printing is on, one **thermal POS receipt** print job. The owner does not have to open the portal. A Windows program on the owner's PC pulls that job over HTTPS and hands it to the thermal printer connected there. The customer is not waiting on that printer.

## Two-document system

| Document | Purpose | How it is produced |
| --- | --- | --- |
| **A4 invoice** | Existing customer/admin invoice | `InvoiceDocument` / `InvoicePrintSheet`, 14 mm margins, browser **Drucken**, `pdf-lib` PDF download. **Unchanged.** |
| **Thermal POS receipt** | Kitchen/counter slip on 80 mm (optional 58 mm) roll | `ThermalReceiptDocument` / `ThermalReceiptPrintSheet`, queued as `PrintJob` with `paper=ROLL_80` (or `ROLL_58`), printed by the Windows agent via `/agent-receipt/{jobId}`. |

Do not use `window.print()` for automatic thermal printing. Do not replace A4 invoice printing with the thermal layout.

Automatic printing is on from the start. An administrator can turn it off under **Admin → Drucker**. Paper width defaults to **80 mm**; **58 mm** is available only when the physical printer requires it.

## Architecture

```text
Checkout
  → saves the order (PostgreSQL)
  → issues the existing A4 invoice snapshot
  → when automatic printing is on: one PrintJob (ROLL_80 / ROLL_58), dedupeKey AUTO
  → customer response does not wait for the printer
Windows agent
  → heartbeat lists installed printers
  → claims the oldest pending job
  → opens /agent-receipt/{jobId} (thermal layout from the invoice snapshot)
  → Edge writes a narrow PDF of that page
  → pdf-to-printer / SumatraPDF submits it to the named Windows thermal printer (no forced A4 paper size)
  → reports SUBMITTED, or PRINTED only if the spooler reports completion
Admin → Rechnungen
  → browser Drucken / PDF download still use the A4 InvoiceDocument
  → „Bon nachdrucken“ queues another thermal job from the same snapshot
Admin → Drucker
  → register computer, select thermal printer, paper width, auto-print, test bon, history, retry
```

Receipt content comes from the saved invoice snapshot (items, extras, discounts, delivery fee, totals, payment, notes). Historical prices are never recalculated from the current menu. No VAT or tax numbers are invented.

`SUBMITTED` means Windows accepted the document. `PRINTED` means the Windows spooler reported completion. Neither status proves that a person saw paper come out.

## Database

Print tables are created/updated by `ensurePrintStorage()` (and matching backend migrations). Relevant fields:

| Model | Purpose |
| --- | --- |
| `PrintSettings` | `autoPrint`, `paper` (`ROLL_80` default, or `ROLL_58`), `defaultPrinterId` |
| `PrintAgent` / `PrintDevice` | Restaurant PC and Windows printer names |
| `PrintIntent` | One `AUTO` marker per placed order |
| `PrintJob` | Queue with `paper`, statuses `PENDING` → `PROCESSING` → `SUBMITTED` / `PRINTED` / `FAILED` |

`PrintJob (invoiceId, dedupeKey)` is unique. Automatic jobs use `AUTO`. Reprints use `REPRINT:<uuid>`. Test bons have no invoice.

QA orders (`[PB-QA]` / `pb-qa-`) do not create a print intent.

## Windows agent

Directory: `print-agent/`.

The claim response carries `mode`, chosen from **Admin → Drucker → Druckermodell**:

| Model setting | Mode | How the agent prints |
| --- | --- | --- |
| `VRETTI_V330M` (default) | `ESCPOS` | Fetches `/api/print-agent/jobs/{id}/receipt?claim=…` (lines already wrapped to 48/32 columns from the invoice snapshot), builds ESC/POS bytes (init, Chinese mode off, PC850, bold/double size, feed, partial cut) and writes them RAW to the Windows spooler. |
| `ESCPOS_GENERIC` | `ESCPOS` | Same, for another ESC/POS receipt printer. |
| `WINDOWS_DRIVER` | `DRIVER_PDF` | Opens `/agent-receipt/{id}`, Edge renders a narrow PDF, SumatraPDF prints it through the Windows driver. |

ESC/POS is used only because the restaurant's printer (Vretti V330M) documents ESC/POS support on its label. Commands are limited to ones that are widely supported; the cash drawer is not opened.

After a RAW job is accepted, the agent watches that Windows job for up to 10 seconds: if it leaves the queue the job is reported `SPOOLER_COMPLETED` (shown as „Gedruckt“; still not proof of paper), if Windows reports an error (printer off, paper out) the job is reported `SUBMITTED` with that error — the bytes stay in the Windows queue and print when the printer is back, so the job is not sent twice.

Reliability on the PC:
- Jobs are claimed only when this computer's saved printer is online; otherwise they stay `PENDING` in PostgreSQL (offline handling, no attempts used).
- A computer never takes jobs for a printer saved on another computer that is still running.
- The result report is retried 5 times. The PC keeps `printed-jobs.json` (last 500 job ids); if the server re-delivers a job this PC already printed (e.g. after an internet outage), it is reported, not printed again. An admin **Erneut versuchen** resets attempts and prints deliberately.
- Printer list is rescanned every 15–20 s; heartbeat every 15 s.

The agent does not open a public inbound port.

Preferred install: `PizzaBlitz-Printer-Setup.exe` (see `docs/PRINTER_WINDOWS_SETUP.md`). Pair with a short code under **Admin → Drucker**.

Logs: `C:\ProgramData\PizzaBlitzPrintAgent\agent.log` (job ids and errors, not tokens or full receipt bodies).

## Admin

**Drucker** shows registered computers, connection status (seen within 45 seconds), default thermal printer, paper width, automatic printing, test bon, job history, and retry for failed/submitted jobs.

**Rechnungen** keeps A4 browser print and PDF download. **Bon nachdrucken** queues a thermal reprint only.

## Security

- Agent routes `/api/print-agent/*` use `Authorization: Bearer pbpa_...` (no browser CSRF cookie).
- Tokens are hashed at rest, shown once (or issued only to the desktop app after pairing), rotatable and revocable.
- Job documents require the claiming agent plus claim token.
- Admin printer routes stay behind the admin session and CSRF.

## Tests

```powershell
cd D:\projects\pizzaa\frontend
npx vitest run src/server/services/printing/__tests__/print-queue.test.ts
npx tsc --noEmit
cd D:\projects\pizzaa\print-agent
node --test delay.test.mjs
```

Automated tests use isolated orders and delete them. They do not send output to a physical printer. Restaurant verification: pair the PC, select the thermal printer, run **Testdruck**, place one local order with automatic printing on, then confirm 80 mm output and German characters.

## Limits

- Windows 10/11 with the thermal printer already installed and printing from Windows.
- Physical paper output must be verified on the restaurant device; spooler acceptance is not proof of paper.
- Socket.IO does not push printer events on the current Vercel deployment; Admin polls.
- A4 invoice design, numbering, PDF download, and browser Drucken must remain unchanged.
