# Pizza Blitz Drucker — Windows Setup.exe

The restaurant owner installs one Windows application. No Node.js, PowerShell, or token copy is required.

## Owner experience

1. Download `PizzaBlitz-Printer-Setup.exe`.
2. Install and open **Pizza Blitz Drucker**.
3. The app shows an 8-character pairing code.
4. On the website: **Admin → Verkäufe → Drucker**.
5. Enter the code → **Computer freigeben**.
6. The app stores the device credential automatically.
7. Select the **thermal POS printer** → choose **80 mm** (or 58 mm only if required) → **Drucker speichern** → **Testdruck**.

Automatic jobs print the **POS Bon** (thermal receipt). The A4 invoice under **Rechnungen** stays manual (browser Drucken / PDF).

## Vretti V330M (restaurant printer)

The V330M is an 80 mm ESC/POS printer (USB, LAN, RS232). The app sends the receipt as ESC/POS bytes through the Windows spooler (RAW), using code page PC850 for German umlauts and a partial cut at the end. No Vretti driver is required.

1. Switch the printer on, insert 80 mm paper, connect the USB cable to the cash PC (or the LAN cable to the router).
2. In the app **Pizza Blitz Drucker**: the section **Drucker in Windows** shows what Windows sees. If the Vretti is not listed, click **Per USB einrichten** (LAN: type the IP from the printer's self-test slip → **Per LAN einrichten**). Windows asks once for administrator permission. The app creates a printer named „Vretti V330M“ with the built-in „Generic / Text Only“ driver on the USB or TCP/IP port.
3. Click **Testdruck (lokal)**. A slip with „Ä Ö Ü ä ö ü ß“ and a 48-character ruler must come out and be cut.
4. On the website: **Admin → Drucker** → Druckermodell **Vretti V330M (80 mm, ESC/POS)** (default) → select „Vretti V330M“ → **Drucker speichern** → **Testdruck**.

If the Vretti driver from the manufacturer is already installed, that Windows printer can be selected instead; RAW ESC/POS works through it as well. For a printer without ESC/POS choose **Anderer Drucker (Windows-Treiber, PDF)**.

Self-test (printer side): on most ESC/POS printers of this type, holding FEED while switching on prints a self-test slip with the interface settings and LAN IP. Check the Vretti manual if this does not work.

### Pairing troubleshooting

- The app polls the pairing status every 3 seconds and fetches a new code automatically when a code expires.
- „Website nicht erreichbar“: check the PC's internet connection; the app keeps retrying.
- After **Computer freigeben** the app shows „Gerät gekoppelt“ within a few seconds and the computer appears under **Admin → Drucker**. Printers appear there after the next heartbeat (≈15 s).

Production API base used by the installer:

`https://www.xn--pizzblitz-t1a.online`

## Security

- Pairing codes are random, hashed at rest, expire in 10 minutes, and are single-use.
- The permanent `pbpa_…` token is returned only to the desktop app after approval (`/api/print-agent/pairing/complete`).
- The admin browser never receives the permanent token.
- Only authenticated admins can approve pairing.
- Revoking a computer in Admin invalidates the token immediately.

## Build the installer (developer machine)

```powershell
cd D:\projects\pizzaa\print-agent
npm install

cd D:\projects\pizzaa\print-agent\desktop
npm install
npm run dist
```

Output:

`print-agent/desktop/dist/PizzaBlitz-Printer-Setup.exe`

Do not commit `dist/`, local `config.json`, or tokens.

Optional code signing: configure a purchased Windows Authenticode certificate in `electron-builder` (`win.certificateFile` / CI secrets). Unsigned installs still work but show a SmartScreen warning.

## Upgrade

Install a newer Setup.exe over the previous version. Pairing credentials in `%ProgramData%\PizzaBlitzPrintAgent\config.json` are kept. The app uses a single-instance lock and login-item autostart.

## Uninstall

Use Windows Apps & Features → Pizza Blitz Drucker. ProgramData logs/credentials remain unless removed manually.

## Logs / diagnostics

- Log: `C:\ProgramData\PizzaBlitzPrintAgent\agent.log`
- In the app: **Diagnose kopieren** (no full token, no customer data)

## Advanced / legacy

`print-agent/install.ps1` remains for technicians. Prefer the Setup.exe for the restaurant.
