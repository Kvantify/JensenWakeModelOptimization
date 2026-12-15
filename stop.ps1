# Stops the backend and frontend servers on Windows. Run via stop.bat or `make stop`.
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot

function Stop-Tree($procId) {
    if ($procId) { & taskkill.exe /F /T /PID $procId 2>$null | Out-Null }
}

Write-Host 'Stopping Wind Farm Optimizer'
Write-Host '=================================='

$ports = @(5001, 8080, 5173)
$configFile = Join-Path $PSScriptRoot 'run_config.json'
if (Test-Path -LiteralPath $configFile) {
    $config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
    foreach ($procId in @($config.backendPid, $config.frontendPid)) {
        if ($procId) { Write-Host "Stopping PID $procId"; Stop-Tree $procId }
    }
    $ports = @($config.backendPort, $config.frontendPort) + $ports | Where-Object { $_ } | Select-Object -Unique
    Remove-Item -LiteralPath $configFile -ErrorAction SilentlyContinue
}

foreach ($port in $ports) {
    $owners = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique | Where-Object { $_ -gt 0 }
    foreach ($owner in $owners) {
        Write-Host "Stopping process $owner on port $port"
        Stop-Tree $owner
    }
}
Write-Host 'Done.' -ForegroundColor Green
