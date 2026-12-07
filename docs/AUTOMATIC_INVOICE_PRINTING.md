# Automatic invoice printing

The website cannot open the printer attached to the owner's PC. Checkout saves the order and shows it in the admin portal. The same placement creates the invoice and one print job. The owner does not have to open the portal. A Windows program on the owner's PC pulls that job over HTTPS and hands the PDF to the printer connected there. The customer is not waiting on that printer.

Automatic printing is on from the start. An administrator can turn it off under **Admin → Drucker** and turn it back on later.

## Existing architecture

Orders and invoices already live in PostgreSQL through Prisma. `createOrder` saves the order and payment. Invoice numbers and line snapshots are created by `issueInvoiceForOrder`. The admin page **Rechnungen** can still open `/admin/invoices/{id}/print`, which calls `window.print()`, and can still download the `pdf-lib` PDF. Those paths are unchanged.

The public site runs on Vercel. `schedulePublish()` does not emit Socket.IO there. Admin screens already learn about order changes by polling. Printer status uses that same database and a 20-second poll. A `print.status` outbox row is still written so a self-hosted Socket.IO process can drain it later. The database remains the source of truth.

There is no VAT rate and no tax number in the restaurant settings unless the owner types them into invoice settings. The invoice states that no VAT breakdown is configured. Nothing in this system invents one.

## New architecture

```text
Checkout
  → saves the order and shows it in the admin portal
  → one PrintIntent, one invoice, and, when automatic printing is on, one PrintJob
  → the admin portal does not have to be open
  → a later status change does not create a second job
Windows agent
  → heartbeat lists installed printers (bearer token, not a browser cookie)
  → selects the connected printer automatically
  → claims the oldest pending job
  → opens the existing A4 invoice page
  → Edge writes a PDF of that page
  → pdf-to-printer / SumatraPDF submits it to the named Windows printer
  → reports SUBMITTED, or PRINTED only if the spooler reports completion
Admin → Drucker
  → the automatic-printing switch applies to new confirmed orders
  → turning it off leaves existing invoices and queued jobs in place
```

`SUBMITTED` means Windows accepted the document. `PRINTED` means the Windows spooler reported completion. Neither status proves that a person saw paper come out. The spooler cannot promise exactly-once physical output. Jobs are deduplicated in the database; a crash can still produce a second Windows spooler entry, which an administrator can see and retry deliberately.

## Database

Migration: `backend/prisma/migrations/20261206140000_print_jobs/migration.sql`.

The running Next.js app also applies the same SQL from `ensurePrintStorage()` the first time printing is used, so production does not require a separate manual migration before the first checkout.

| Model | Purpose |
| --- | --- |
| `PrintSettings` | `autoPrint` starts on. The admin can turn it off. Jobs use the existing A4 invoice. |
| `PrintAgent` | Restaurant computer. Only the SHA-256 of the token is stored |
| `PrintDevice` | A Windows printer name reported by that computer |
| `PrintIntent` | One row per placed order. The admin portal does not have to be open |
| `PrintJob` | `PENDING`, `PROCESSING`, `SUBMITTED`, `PRINTED`, `FAILED` |

`PrintJob (invoiceId, dedupeKey)` is unique. The automatic job uses `AUTO`. A reprint uses `REPRINT:<id>`. A test page has no invoice.

A job left in `PROCESSING` for more than 3 minutes returns to `PENDING` until `maxAttempts` (5). After that it becomes `FAILED`.

QA orders (`[PB-QA]` or idempotency `pb-qa-`) do not create a print intent.

## Print queue

`queueConfirmedPrint` runs when checkout saves the order. It issues the invoice, then creates the automatic job only when automatic printing is on. The same order keeps one `AUTO` intent and one `AUTO` job, so a repeated status update, an API retry, or an admin page refresh does not print it again. The print program on the owner's PC collects the job by itself. A failure is stored on the intent and does not cancel the order. The next checkout retry or agent claim can finish an intent that has not been marked processed.

Turning automatic printing off does not delete invoices or jobs that are already queued. An order confirmed while the switch is off still gets its invoice, and turning the switch back on does not print that order afterwards.

The agent uses the connected Windows printer on its own. Microsoft Print to PDF and other virtual queues are not chosen. An administrator can still pick a different physical printer under **Admin → Drucker**.

Cancelling or rejecting an order stops jobs that are still `PENDING`. A job already claimed may still reach Windows.

Repeated checkout with the same idempotency key does not create a second order, invoice, or automatic job.

## Windows agent

Directory: `print-agent/`.

The agent is plain Node.js. It does not open a browser. It only makes outbound HTTPS calls. It does not listen on a public port.

Printer discovery uses `Get-Printer`. PDF submission uses the `pdf-to-printer` package, which drives SumatraPDF against the Windows printer driver. USB and network printers both work when Windows already has a driver for them. The program does not contain a driver for a specific printer model.

The agent opens `/agent-invoice/{jobId}` and prints that page. The page renders `InvoiceDocument` with the same A4 print rules as **Rechnungen → Drucken**. It does not resize the invoice or build a separate 80 mm layout. Edge writes a PDF of that page, and the Windows printer driver receives that PDF. Edge is given a short time budget so an open connection cannot hold the print. If the driver does not accept the file within 25 seconds, the job is marked failed and can be retried. A driver that opens a save dialog, such as Microsoft Print to PDF, is not a silent restaurant printer.

### Install

Preferred: build and give the owner `PizzaBlitz-Printer-Setup.exe` (see `docs/PRINTER_WINDOWS_SETUP.md`). The app pairs with a short code in **Admin → Drucker** and stores credentials under `%ProgramData%\PizzaBlitzPrintAgent\`.

Advanced / Node-based install (technicians only):

```powershell
cd D:\projects\pizzaa\print-agent
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

Legacy token paste still works via `config.json`, but pairing is preferred. Revoking the computer in the admin panel invalidates the token immediately.

```powershell
schtasks /Run /TN PizzaBlitzPrintAgent
schtasks /End /TN PizzaBlitzPrintAgent
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

The scheduled task starts at Windows logon for the current user, because that user can see the installed printers. After a reboot, printing resumes when that user signs in. Unsent jobs stay `PENDING` in PostgreSQL.

Logs: `C:\ProgramData\PizzaBlitzPrintAgent\agent.log`. The log stores job ids and errors, not the token and not the invoice body.

Dependencies, from the repository root and the agent folder:

```powershell
cd D:\projects\pizzaa\frontend
npm install
npx prisma generate --schema prisma/schema.prisma

cd D:\projects\pizzaa\backend
npx prisma migrate deploy --schema prisma/schema.prisma

cd D:\projects\pizzaa\print-agent
npm install
node --test delay.test.mjs
node agent.mjs
```

`migrate deploy` was run against the local database `localhost:5432/pizzablitz`. Do not point it at production from this machine. The website also creates the same tables on first use through `ensurePrintStorage()`, so a checkout does not depend on that command having been run on Neon first.

## Admin

**Drucker** shows the queue, whether the agent was seen in the last 45 seconds, and each printer as **Verbunden** or **Drucker nicht verbunden**. Connection is not the same thing as a finished print.

Job labels:

| Status | Label |
| --- | --- |
| `PENDING` | Warteschlange |
| `PROCESSING` | Wird gedruckt |
| `SUBMITTED` | Druckauftrag gesendet |
| `PRINTED` | Gedruckt |
| `FAILED` | Druck fehlgeschlagen |

Administrators can choose the default printer and turn automatic printing on or off. They can queue a test page, retry a failed or submitted job, and request a reprint from **Rechnungen**. The manual browser print and the PDF download stay on that page. Automatic printing uses the existing A4 `InvoiceDocument` layout.

## Security

- Agent routes are `/api/print-agent/*` and require `Authorization: Bearer pbpa_...`. They do not use the browser CSRF cookie. The bearer token is the credential.
- Tokens are random, stored as SHA-256, shown once, and can be rotated or revoked.
- A job document is returned only to the agent that claimed it, and only with the claim token.
- Agent requests are rate-limited per IP and per agent.
- Admin printer routes stay behind the existing admin session and CSRF checks.
- The agent does not open an inbound printer port.

## Tests

```powershell
cd D:\projects\pizzaa\frontend
npx vitest run src/server/services/printing/__tests__/print-queue.test.ts
npx tsc --noEmit
cd D:\projects\pizzaa\print-agent
node --test delay.test.mjs
```

The automated test uses isolated orders and deletes them. It does not send a document to a physical printer. A real printer still has to be checked in the restaurant: register the computer, select the printer, print the test page, then place one local order with automatic printing on.

## Hardware and limits

- Windows 10 or 11 with the printer already installed and printing from Notepad or another Windows app.
- Node.js on that PC.
- The printer driver must accept the A4 PDF produced from the existing invoice page. A generic text-only thermal driver may reject that PDF. In that case the status becomes **Druck fehlgeschlagen** and the error is kept on the job.
- No kitchen ticket printer protocol (ESC/POS) is implemented separately from the Windows driver.
- Socket.IO does not push printer events on the current Vercel deployment. The admin screen updates on its 20-second poll, and sooner when the existing order poll sees the order timestamp change.
- VAT breakdown, tax number, and VAT id appear only when they are already stored in invoice settings.
- Automatic printing starts enabled. An administrator can turn it off under **Drucker** and turn it back on later. Turning it off does not delete invoices or queued jobs.
- Physical paper output was not verified in this workspace.
