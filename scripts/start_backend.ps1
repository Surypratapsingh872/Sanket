# Start SanketCare / MED-04 FastAPI Backend on all interfaces (0.0.0.0:8000)
$ErrorActionPreference = "Stop"
Set-Location "$PSScriptRoot\..\backend"
$env:USE_TF = "0"
$env:TRANSFORMERS_NO_TF = "1"
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
