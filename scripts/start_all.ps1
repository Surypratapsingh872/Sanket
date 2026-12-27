# Start both SanketCare backend and frontend in separate PowerShell windows
$ErrorActionPreference = "Stop"
Start-Process powershell -ArgumentList "-NoExit", "-File", "`"$PSScriptRoot\start_backend.ps1`""
Start-Process powershell -ArgumentList "-NoExit", "-File", "`"$PSScriptRoot\start_frontend.ps1`""
Write-Host "SanketCare backend (8000) and frontend (5173) launched." -ForegroundColor Green
