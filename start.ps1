# Starts the backend (port 5001) and frontend (port 8080) on Windows.
# Run via start.bat or `make start`. Press Ctrl+C (or run stop.bat) to stop.
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
Set-Location -LiteralPath $PSScriptRoot

$BackendPort = 5001
$FrontendPort = 8080

function Stop-Tree($procId) {
    if ($procId) { & taskkill.exe /F /T /PID $procId 2>$null | Out-Null }
}
function Get-PortOwners($port) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 }
}
function Test-Port($port) { return [bool](Get-PortOwners $port) }

Write-Host 'Starting Wind Farm Optimizer'
Write-Host '=================================='

$VenvDir = Join-Path $PSScriptRoot '.venv'
$VenvPy = Join-Path $VenvDir 'Scripts\python.exe'
if (-not (Test-Path -LiteralPath $VenvPy)) {
    Write-Host 'The app is not installed yet. Double-click install.bat first (or run: make install).' -ForegroundColor Red
    exit 1
}
# Activate the venv: it may also provide node/npm (installed by install.ps1)
$env:VIRTUAL_ENV = $VenvDir
$env:Path = "$(Join-Path $VenvDir 'Scripts');$env:Path"
# The backend prints emoji; avoid UnicodeEncodeError on non-UTF-8 Windows consoles
$env:PYTHONUTF8 = '1'

foreach ($port in @($BackendPort, $FrontendPort)) {
    foreach ($owner in (Get-PortOwners $port)) {
        Write-Host "Stopping existing server on port $port (PID $owner)"
        Stop-Tree $owner
    }
}

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'frontend\node_modules'))) {
    Write-Host 'Installing frontend dependencies...'
    Push-Location -LiteralPath (Join-Path $PSScriptRoot 'frontend')
    npm ci --no-audit --no-fund --no-update-notifier --loglevel=error
    Pop-Location
}

Write-Host ''
Write-Host "Starting backend API server on http://localhost:$BackendPort"
$backend = Start-Process -FilePath $VenvPy -ArgumentList 'backend\api_server.py' -NoNewWindow -PassThru

Write-Host 'Waiting for backend to start (the first start can take a minute)...'
for ($i = 0; $i -lt 120; $i++) {
    if ($backend.HasExited) {
        Write-Host 'Backend exited during startup. Check the output above for errors.' -ForegroundColor Red
        exit 1
    }
    try {
        Invoke-WebRequest -Uri "http://127.0.0.1:$BackendPort/health" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop | Out-Null
        Write-Host "Backend is up on port $BackendPort" -ForegroundColor Green
        break
    } catch { Start-Sleep -Milliseconds 500 }
}

Write-Host "Starting frontend dev server on http://localhost:$FrontendPort"
$frontend = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npm run dev' `
    -WorkingDirectory (Join-Path $PSScriptRoot 'frontend') -NoNewWindow -PassThru

@{ backendPid = $backend.Id; backendPort = $BackendPort; frontendPid = $frontend.Id; frontendPort = $FrontendPort } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $PSScriptRoot 'run_config.json') -Encoding ASCII

$url = "http://localhost:$FrontendPort/"
for ($i = 0; $i -lt 60; $i++) {
    if (Test-Port $FrontendPort) {
        Write-Host "Frontend is up on port $FrontendPort" -ForegroundColor Green
        if ($env:OPEN_BROWSER -ne '0') {
            Write-Host "Opening $url in your browser..."
            Start-Process $url
        }
        break
    }
    Start-Sleep -Seconds 1
}

Write-Host ''
Write-Host "The app is running at $url" -ForegroundColor Green
Write-Host 'Press Ctrl+C in this window (or double-click stop.bat) to stop it.'
Write-Host ''

try {
    while (-not $backend.HasExited -and -not $frontend.HasExited) { Start-Sleep -Seconds 1 }
} finally {
    Write-Host ''
    Write-Host 'Shutting down servers...'
    Stop-Tree $backend.Id
    Stop-Tree $frontend.Id
    Remove-Item -LiteralPath (Join-Path $PSScriptRoot 'run_config.json') -ErrorAction SilentlyContinue
    Write-Host 'Done!'
}
