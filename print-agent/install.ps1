$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$data = Join-Path $env:ProgramData "PizzaBlitzPrintAgent"
New-Item -ItemType Directory -Force -Path $data | Out-Null
$config = Join-Path $data "config.json"
if (-not (Test-Path $config)) {
  $example = @{ apiBase = "https://www.xn--pizzblitz-t1a.online"; token = "" } | ConvertTo-Json
  Set-Content -Path $config -Value $example -Encoding utf8
  Write-Host "Tragen Sie den Admin-Token in $config ein."
}
Push-Location $here
npm install
Pop-Location
$node = (Get-Command node).Source
$script = Join-Path $here "agent.mjs"
schtasks.exe /Create /F /TN "PizzaBlitzPrintAgent" /SC ONLOGON /RL LIMITED /TR "`"$node`" `"$script`""
Write-Host "Aufgabe PizzaBlitzPrintAgent startet bei der Windows-Anmeldung."
Write-Host "Start jetzt: schtasks /Run /TN PizzaBlitzPrintAgent"
