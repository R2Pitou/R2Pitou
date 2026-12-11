# Starts the local Medium -> Working-Draft publisher.
# Creates tools/publisher/.venv if missing, installs requirements, starts the
# server on 127.0.0.1 with verbose output and opens the browser.
#
#   powershell -ExecutionPolicy Bypass -File tools\publisher\start-publisher.ps1 [-Port 8765]

param([int]$Port = 8765)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$venv = Join-Path $here ".venv"
$py = Join-Path $venv "Scripts\python.exe"

if (-not (Test-Path $py)) {
    Write-Host "Creating virtual environment in $venv" -ForegroundColor Cyan
    if (Get-Command py -ErrorAction SilentlyContinue) {
        & py -3 -m venv $venv
    } elseif (Get-Command python -ErrorAction SilentlyContinue) {
        & python -m venv $venv
    } else {
        throw "Python 3 was not found. Install it from https://www.python.org/downloads/ and try again."
    }
    if ($LASTEXITCODE -ne 0) { throw "Could not create the virtual environment." }
}

Write-Host "Installing requirements" -ForegroundColor Cyan
& $py -m pip install --disable-pip-version-check -r (Join-Path $here "requirements.txt")
if ($LASTEXITCODE -ne 0) { throw "pip install failed." }

$url = "http://127.0.0.1:$Port/"
Write-Host "Starting publisher at $url (Ctrl+C to stop)" -ForegroundColor Green
# server.py opens the browser itself once it is listening.
& $py -u (Join-Path $here "server.py") --port $Port
