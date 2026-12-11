# PowerShell on Workhorse (Windows).
# Starts the local article editor for working-draft.org:
#   1. creates tools\publisher\.venv if it is missing,
#   2. installs requirements.txt with python -m pip,
#   3. starts the server on 127.0.0.1 with verbose logs and opens the browser.
# Publishing uses your normal git over SSH (1Password SSH agent). No tokens.
#
#   powershell -ExecutionPolicy Bypass -File tools\publisher\start-publisher.ps1 [-Port 8765]

param([int]$Port = 8765)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$venv = Join-Path $here ".venv"
$py = Join-Path $venv "Scripts\python.exe"

if (Test-Path $py) {
    Write-Host "Using existing virtual environment: $venv" -ForegroundColor Cyan
} else {
    # Lists matching programs; an empty result is not an error.
    $launcher = Get-Command -Name "py*", "python*" -CommandType Application |
        Where-Object { $_.Name -in @("py.exe", "python.exe") } |
        Select-Object -First 1
    if (-not $launcher) { throw "Python 3 was not found (looked for py.exe and python.exe). Install it from https://www.python.org/downloads/" }
    Write-Host "Creating virtual environment with $($launcher.Source): $venv" -ForegroundColor Cyan
    if ($launcher.Name -eq "py.exe") { & $launcher.Source -3 -m venv $venv } else { & $launcher.Source -m venv $venv }
    if ($LASTEXITCODE -ne 0) { throw "Creating the virtual environment failed (exit $LASTEXITCODE)." }
}

Write-Host "Installing requirements" -ForegroundColor Cyan
& $py -m pip install --disable-pip-version-check -r (Join-Path $here "requirements.txt")
if ($LASTEXITCODE -ne 0) { throw "pip install failed (exit $LASTEXITCODE)." }

Write-Host "Starting the editor at http://127.0.0.1:$Port/ (Ctrl+C to stop)" -ForegroundColor Green
& $py -u (Join-Path $here "server.py") --port $Port
if ($LASTEXITCODE -ne 0) { throw "The editor server stopped with exit code $LASTEXITCODE." }
