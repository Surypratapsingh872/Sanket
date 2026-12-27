# Start SanketCare / MED-04 Vite Frontend on all interfaces (0.0.0.0:5173)
$ErrorActionPreference = "Stop"
Set-Location "$PSScriptRoot\.."
npm run dev -- --host --port 5173
