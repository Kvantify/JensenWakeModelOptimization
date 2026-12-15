# One-command installer for Windows (run via install.bat or `make install`).
# Installs anything that is missing (C++ Build Tools, Python 3.12, Rust, Node.js),
# then sets up .venv, builds the Rust solvers and installs the frontend.
# Safe to run again at any time.
$ErrorActionPreference = 'Continue'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Set-Location -LiteralPath $PSScriptRoot

$PythonVersion = '3.12'
$NodeMinMajor = 18
$Solvers = [ordered]@{
    'optimal_rust_solver'      = 'solve_optimal'
    'greedy_rust_solver'       = 'solve_greedy'
    'random_rust_solver'       = 'solve_random'
    'local_search_rust_solver' = 'solve_local_search'
}

function Step($msg) { Write-Host ''; Write-Host "==> $msg" -ForegroundColor Cyan }
function Ok($msg) { Write-Host "[OK] $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "[!] $msg" -ForegroundColor Yellow }
function Fail($msg) {
    Write-Host ''
    Write-Host "[X] $msg" -ForegroundColor Red
    Write-Host 'Installation failed. Fix the problem above and run install.bat again.' -ForegroundColor Red
    exit 1
}
function Add-ToPath($dir) {
    if ((Test-Path -LiteralPath $dir) -and -not (($env:Path -split ';') -contains $dir)) {
        $env:Path = "$dir;$env:Path"
    }
}
function Download($url, $outFile) {
    try { Invoke-WebRequest -Uri $url -OutFile $outFile -UseBasicParsing -ErrorAction Stop }
    catch { Fail "Could not download $url. Check your internet connection. ($_)" }
}

Write-Host '=========================================='
Write-Host ' Wind Farm Optimizer - Installer (Windows)'
Write-Host '=========================================='
Write-Host 'This can take 10-30 minutes the first time. Grab a coffee.'

# ---------------------------------------------------------------------------
Step '1/6 Checking Microsoft C++ Build Tools (needed by Rust)'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
function Test-Msvc {
    if (-not (Test-Path -LiteralPath $vswhere)) { return $false }
    $found = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    return [bool]$found
}
if (-not (Test-Msvc)) {
    Warn 'C++ Build Tools not found - installing them (about 2-5 GB, can take 10+ minutes).'
    Write-Host '  Windows will ask "Do you want to allow this app to make changes?" - click Yes.'
    $vsInstaller = Join-Path $env:TEMP 'vs_BuildTools.exe'
    Download 'https://aka.ms/vs/17/release/vs_BuildTools.exe' $vsInstaller
    $vsArgs = '--quiet --wait --norestart --nocache --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended'
    try { $proc = Start-Process -FilePath $vsInstaller -ArgumentList $vsArgs -Verb RunAs -Wait -PassThru -ErrorAction Stop }
    catch { Fail 'The C++ Build Tools installer was cancelled. Run install.bat again and click Yes.' }
    if ($proc.ExitCode -ne 0 -and $proc.ExitCode -ne 3010) {
        Fail "C++ Build Tools installer failed (exit code $($proc.ExitCode))."
    }
    if (-not (Test-Msvc)) { Fail 'C++ Build Tools still not found after installing. Restart your PC and run install.bat again.' }
}
Ok 'C++ Build Tools found'

# ---------------------------------------------------------------------------
Step "2/6 Checking Python $PythonVersion"
function Test-Py312($exe) {
    if (-not $exe) { return $false }
    & $exe -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))' 2>$null | Out-Null
    return ($LASTEXITCODE -eq 0)
}
# uv (used below when Python is missing) puts python3.12 in ~\.local\bin
Add-ToPath (Join-Path $env:USERPROFILE '.local\bin')
$Python = $null
if (Get-Command py -ErrorAction SilentlyContinue) {
    $candidate = (& py "-$PythonVersion" -c 'import sys; print(sys.executable)' 2>$null | Select-Object -First 1)
    if ($LASTEXITCODE -eq 0 -and $candidate -and (Test-Py312 $candidate.Trim())) { $Python = $candidate.Trim() }
}
if (-not $Python) {
    foreach ($name in @('python3.12', 'python')) {
        $cmd = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd -and (Test-Py312 $cmd.Source)) { $Python = $cmd.Source; break }
    }
}
if (-not $Python) {
    Warn "Python $PythonVersion not found - installing it with uv (no admin rights needed)."
    if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
        $env:UV_NO_MODIFY_PATH = '1'
        powershell -NoProfile -ExecutionPolicy Bypass -Command 'irm https://astral.sh/uv/install.ps1 | iex'
        Add-ToPath (Join-Path $env:USERPROFILE '.local\bin')
        if (-not (Get-Command uv -ErrorAction SilentlyContinue)) { Fail 'Could not install uv (used to install Python).' }
    }
    uv python install $PythonVersion
    if ($LASTEXITCODE -ne 0) { Fail "Could not install Python $PythonVersion." }
    $Python = (uv python find --system $PythonVersion | Select-Object -First 1).Trim()
}
Ok "Using Python: $Python ($(& $Python --version))"

# ---------------------------------------------------------------------------
Step '3/6 Checking Rust (cargo)'
$cargoHome = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' }
Add-ToPath (Join-Path $cargoHome 'bin')
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Warn 'Rust not found - installing it with rustup (no admin rights needed).'
    $rustupInit = Join-Path $env:TEMP 'rustup-init.exe'
    Download 'https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe' $rustupInit
    & $rustupInit -y --profile minimal --default-toolchain stable
    if ($LASTEXITCODE -ne 0) { Fail 'Could not install Rust.' }
    Add-ToPath (Join-Path $cargoHome 'bin')
    if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) { Fail 'Rust was installed but cargo is not available.' }
}
Ok "Using $(cargo --version)"

# ---------------------------------------------------------------------------
Step '4/6 Setting up the Python environment (.venv)'
$VenvDir = Join-Path $PSScriptRoot '.venv'
$VenvPy = Join-Path $VenvDir 'Scripts\python.exe'
if ((Test-Path -LiteralPath $VenvPy) -and (Test-Py312 $VenvPy)) {
    Ok '.venv already exists'
} else {
    if (Test-Path -LiteralPath $VenvDir) { Remove-Item -LiteralPath $VenvDir -Recurse -Force }
    & $Python -m venv $VenvDir
    if ($LASTEXITCODE -ne 0) { Fail 'Could not create the virtual environment.' }
    Ok '.venv created'
}
$env:VIRTUAL_ENV = $VenvDir
Add-ToPath (Join-Path $VenvDir 'Scripts')

Write-Host '  Installing Python packages (this can take a few minutes)...'
& $VenvPy -m pip install --upgrade pip --quiet
& $VenvPy -m pip install -r requirements.txt --quiet
if ($LASTEXITCODE -ne 0) { Fail 'Could not install Python packages.' }
Ok 'Python packages installed'

# ---------------------------------------------------------------------------
Step '5/6 Building the Rust solvers (this is the slow part)'
$SitePackages = (& $VenvPy -c "import sysconfig; print(sysconfig.get_paths()['purelib'])").Trim()
foreach ($crate in $Solvers.Keys) {
    Write-Host "  - Building $crate..."
    $crateDir = Join-Path $PSScriptRoot "rust_src\$crate"
    $wheelDir = Join-Path $crateDir 'target\wheels'
    if (Test-Path -LiteralPath $wheelDir) { Remove-Item -LiteralPath $wheelDir -Recurse -Force }
    Push-Location -LiteralPath $crateDir
    & $VenvPy -m maturin build --release --quiet --interpreter $VenvPy
    $buildCode = $LASTEXITCODE
    Pop-Location
    if ($buildCode -ne 0) { Fail "Building $crate failed." }
    $wheel = Get-ChildItem -Path $wheelDir -Filter "$crate-*.whl" | Select-Object -First 1
    if (-not $wheel) { Fail "Wheel for $crate not found." }
    & $VenvPy -m pip install --force-reinstall --no-deps --quiet $wheel.FullName
    if ($LASTEXITCODE -ne 0) { Fail "Installing $crate failed." }
    Copy-Item -LiteralPath (Join-Path $crateDir "$crate.pyi") -Destination $SitePackages -Force
}
foreach ($crate in $Solvers.Keys) {
    & $VenvPy -c "from $crate import $($Solvers[$crate])"
    if ($LASTEXITCODE -ne 0) { Fail "$crate was built but cannot be imported." }
}
Ok 'All Rust solvers built and working'

# ---------------------------------------------------------------------------
Step '6/6 Checking Node.js and installing the frontend'
function Test-Node {
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { return $false }
    $major = & node -p "process.versions.node.split('.')[0]" 2>$null
    return ($LASTEXITCODE -eq 0 -and [int]$major -ge $NodeMinMajor)
}
if (-not (Test-Node)) {
    Warn "Node.js $NodeMinMajor+ not found - installing it inside .venv (no admin rights needed)."
    & $VenvPy -m pip install --quiet nodejs-wheel
    if ($LASTEXITCODE -ne 0) { Fail 'Could not install Node.js.' }
}
if (-not (Test-Node)) { Fail 'Node.js is still not available.' }
Ok "Using Node.js $(node --version) from $((Get-Command node).Source)"

Write-Host '  Installing frontend packages...'
Push-Location -LiteralPath (Join-Path $PSScriptRoot 'frontend')
npm ci --no-audit --no-fund --no-update-notifier --loglevel=error
$npmCode = $LASTEXITCODE
Pop-Location
if ($npmCode -ne 0) { Fail 'Could not install frontend packages.' }
Ok 'Frontend packages installed'

Write-Host ''
Write-Host '=========================================='
Write-Host ' Installation complete!' -ForegroundColor Green
Write-Host '=========================================='
Write-Host ''
Write-Host 'Start the app: double-click start.bat   (or: make start)'
Write-Host 'Stop the app:  double-click stop.bat    (or: make stop)'
Write-Host ''
exit 0
