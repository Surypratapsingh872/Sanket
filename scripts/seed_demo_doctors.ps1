# Seed or reset the 3 development-only SanketCare demo doctors
param([switch]$Reset)
$ErrorActionPreference = "Stop"
Set-Location "$PSScriptRoot\..\backend"
if ($Reset) {
    .\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --reset --allow-dev
} else {
    .\.venv\Scripts\python.exe scripts\seed_demo_doctors.py --allow-dev
}
