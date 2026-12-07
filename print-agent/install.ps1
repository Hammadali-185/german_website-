$ErrorActionPreference = "Stop"
Write-Host "Empfohlen: installieren Sie print-agent\desktop\dist\PizzaBlitz-Printer-Setup.exe"
Write-Host "Dieses Skript bleibt nur fuer technische Notfall-Installationen."
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$data = Join-Path $env:ProgramData "PizzaBlitzPrintAgent"
New-Item -ItemType Directory -Force -Path $data | Out-Null
$config = Join-Path $data "config.json"
if (-not (Test-Path $config)) {
  $example = @{ apiBase = "https://www.xn--pizzblitz-t1a.online"; token = ""; computerName = $env:COMPUTERNAME } | ConvertTo-Json
  Set-Content -Path $config -Value $example -Encoding utf8
  Write-Host "Koppeln Sie den PC ueber Admin -> Drucker (Code), oder tragen Sie einen Token in $config ein."
}
Push-Location $here
npm install
Pop-Location
$node = (Get-Command node).Source
$script = Join-Path $here "agent.mjs"
schtasks.exe /Create /F /TN "PizzaBlitzPrintAgent" /SC ONLOGON /RL LIMITED /TR "`"$node`" `"$script`""
Write-Host "Aufgabe PizzaBlitzPrintAgent startet bei der Windows-Anmeldung."
Write-Host "Start jetzt: schtasks /Run /TN PizzaBlitzPrintAgent"
