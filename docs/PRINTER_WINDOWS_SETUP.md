# Pizza Blitz Drucker — Windows Setup.exe

The restaurant owner installs one Windows application. No Node.js, PowerShell, or token copy is required.

## Owner experience

1. Download `PizzaBlitz-Printer-Setup.exe`.
2. Install and open **Pizza Blitz Drucker**.
3. The app shows an 8-character pairing code.
4. On the website: **Admin → Verkäufe → Drucker**.
5. Enter the code → **Computer freigeben**.
6. The app stores the device credential automatically.
7. Select the physical printer → **Drucker speichern** → **Testdruck**.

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
