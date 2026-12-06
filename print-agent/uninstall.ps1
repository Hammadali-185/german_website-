schtasks /End /TN "PizzaBlitzPrintAgent" 2>$null | Out-Null
schtasks /Delete /TN "PizzaBlitzPrintAgent" /F | Out-Host
Write-Host "Die geplante Aufgabe wurde entfernt. config.json unter ProgramData bleibt erhalten."
