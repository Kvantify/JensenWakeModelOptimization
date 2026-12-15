#!/usr/bin/env bash
# One-command installer for macOS and Linux.
# Installs anything that is missing (C compiler, Python 3.12, Rust, Node.js),
# then sets up .venv, builds the Rust solvers and installs the frontend.
# Safe to run again at any time.
set -euo pipefail
cd "$(dirname "$0")"

PYTHON_VERSION="3.12"
NODE_MIN_MAJOR=18
SOLVERS="optimal_rust_solver:solve_optimal greedy_rust_solver:solve_greedy random_rust_solver:solve_random local_search_rust_solver:solve_local_search"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[1;34m'
NC='\033[0m'

step() { echo ""; echo -e "${BLUE}==> $1${NC}"; }
ok()   { echo -e "${GREEN}✓ $1${NC}"; }
warn() { echo -e "${YELLOW}! $1${NC}"; }
fail() {
    echo ""
    echo -e "${RED}✗ $1${NC}"
    echo -e "${RED}Installation failed. Fix the problem above and run 'make install' again.${NC}"
    exit 1
}

as_root() {
    if [ "$(id -u)" -eq 0 ]; then
        "$@"
    elif command -v sudo >/dev/null 2>&1; then
        echo "  (you may be asked for your computer password - typing is invisible, just press Enter when done)"
        sudo "$@"
    else
        fail "Need administrator rights to run: $*"
    fi
}

# Installs system packages on Linux. Pass "build-tools" for a C compiler + make.
linux_install() {
    local pkgs=() p
    if command -v apt-get >/dev/null 2>&1; then
        for p in "$@"; do [ "$p" = build-tools ] && pkgs+=(build-essential) || pkgs+=("$p"); done
        as_root apt-get update -y
        as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y "${pkgs[@]}"
    elif command -v dnf >/dev/null 2>&1 || command -v yum >/dev/null 2>&1; then
        local pm; pm=$(command -v dnf >/dev/null 2>&1 && echo dnf || echo yum)
        for p in "$@"; do [ "$p" = build-tools ] && pkgs+=(gcc gcc-c++ make) || pkgs+=("$p"); done
        as_root "$pm" install -y "${pkgs[@]}"
    elif command -v pacman >/dev/null 2>&1; then
        for p in "$@"; do [ "$p" = build-tools ] && pkgs+=(base-devel) || pkgs+=("$p"); done
        as_root pacman -Sy --needed --noconfirm "${pkgs[@]}"
    elif command -v zypper >/dev/null 2>&1; then
        for p in "$@"; do [ "$p" = build-tools ] && pkgs+=(gcc gcc-c++ make) || pkgs+=("$p"); done
        as_root zypper --non-interactive install "${pkgs[@]}"
    elif command -v apk >/dev/null 2>&1; then
        for p in "$@"; do [ "$p" = build-tools ] && pkgs+=(build-base) || pkgs+=("$p"); done
        as_root apk add "${pkgs[@]}"
    else
        fail "Could not detect your package manager. Please install these yourself: $*"
    fi
}

echo "=========================================="
echo " Wind Farm Optimizer - Installer"
echo "=========================================="
echo "This can take 5-15 minutes the first time. Grab a coffee."

# ---------------------------------------------------------------------------
step "1/6 Checking system tools (C compiler, curl, lsof)"
case "$(uname -s)" in
    Darwin)
        if ! xcode-select -p >/dev/null 2>&1; then
            warn "Apple Command Line Tools are missing - opening the installer."
            echo "  A window will pop up: click 'Install' and accept. This script waits for it to finish."
            xcode-select --install >/dev/null 2>&1 || true
            until xcode-select -p >/dev/null 2>&1; do sleep 10; done
        fi
        ok "Apple Command Line Tools found"
        ;;
    Linux)
        missing=()
        { command -v cc >/dev/null 2>&1 && command -v make >/dev/null 2>&1; } || missing+=(build-tools)
        command -v curl >/dev/null 2>&1 || missing+=(curl)
        command -v lsof >/dev/null 2>&1 || missing+=(lsof)
        if [ ${#missing[@]} -gt 0 ]; then
            warn "Installing missing system packages: ${missing[*]}"
            linux_install "${missing[@]}"
        fi
        ok "System tools found"
        ;;
    *)
        fail "This script is for macOS and Linux. On Windows, double-click install.bat instead."
        ;;
esac

# ---------------------------------------------------------------------------
step "2/6 Checking Python $PYTHON_VERSION"
is_py312() { "$1" -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))' >/dev/null 2>&1; }

# uv (used below when Python is missing) puts python3.12 in ~/.local/bin
export PATH="$HOME/.local/bin:$PATH"
PYTHON=""
for candidate in "python$PYTHON_VERSION" python3 python; do
    if command -v "$candidate" >/dev/null 2>&1 && is_py312 "$(command -v "$candidate")"; then
        PYTHON="$(command -v "$candidate")"
        break
    fi
done

if [ -z "$PYTHON" ]; then
    warn "Python $PYTHON_VERSION not found - installing it with uv (no admin rights needed)."
    if ! command -v uv >/dev/null 2>&1; then
        curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh \
            || fail "Could not install uv (used to install Python). Check your internet connection."
    fi
    uv python install "$PYTHON_VERSION" || fail "Could not install Python $PYTHON_VERSION."
    PYTHON="$(uv python find --system "$PYTHON_VERSION")"
fi
ok "Using Python: $PYTHON ($("$PYTHON" --version))"

# ---------------------------------------------------------------------------
step "3/6 Checking Rust (cargo)"
if [ -f "$HOME/.cargo/env" ]; then
    # shellcheck disable=SC1091
    . "$HOME/.cargo/env"
fi
if ! command -v cargo >/dev/null 2>&1; then
    warn "Rust not found - installing it with rustup (no admin rights needed)."
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal \
        || fail "Could not install Rust. Check your internet connection."
    # shellcheck disable=SC1091
    . "$HOME/.cargo/env"
fi
ok "Using $(cargo --version)"

# ---------------------------------------------------------------------------
step "4/6 Setting up the Python environment (.venv)"
VENV_PY=".venv/bin/python"
if [ -x "$VENV_PY" ] && is_py312 "$VENV_PY"; then
    ok ".venv already exists"
else
    rm -rf .venv
    "$PYTHON" -m venv .venv || fail "Could not create the virtual environment."
    ok ".venv created"
fi
# shellcheck disable=SC1091
source .venv/bin/activate

echo "  Installing Python packages (this can take a few minutes)..."
python -m pip install --upgrade pip --quiet
python -m pip install -r requirements.txt --quiet || fail "Could not install Python packages."
ok "Python packages installed"

# ---------------------------------------------------------------------------
step "5/6 Building the Rust solvers (this is the slow part)"
SITE_PACKAGES="$(python -c 'import sysconfig; print(sysconfig.get_paths()["purelib"])')"
for entry in $SOLVERS; do
    crate="${entry%%:*}"
    echo "  - Building $crate..."
    (
        cd "rust_src/$crate" &&
        rm -rf target/wheels &&
        maturin build --release --quiet --interpreter "$(command -v python)" &&
        python -m pip install --force-reinstall --no-deps --quiet target/wheels/"$crate"-*.whl &&
        cp "$crate.pyi" "$SITE_PACKAGES/"
    ) || fail "Building $crate failed."
done

for entry in $SOLVERS; do
    crate="${entry%%:*}"
    func="${entry##*:}"
    python -c "from $crate import $func" || fail "$crate was built but cannot be imported."
done
ok "All Rust solvers built and working"

# ---------------------------------------------------------------------------
step "6/6 Checking Node.js and installing the frontend"
node_ok() {
    command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1 \
        && [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge "$NODE_MIN_MAJOR" ]
}
if ! node_ok; then
    warn "Node.js $NODE_MIN_MAJOR+ not found - installing it inside .venv (no admin rights needed)."
    python -m pip install --quiet nodejs-wheel || fail "Could not install Node.js."
    hash -r
fi
node_ok || fail "Node.js is still not available."
ok "Using Node.js $(node --version) from $(command -v node)"

echo "  Installing frontend packages..."
(cd frontend && npm ci --no-audit --no-fund --no-update-notifier --loglevel=error) || fail "Could not install frontend packages."
ok "Frontend packages installed"

echo ""
echo "=========================================="
echo -e "${GREEN} Installation complete!${NC}"
echo "=========================================="
echo ""
echo "Start the app with:   make start      (or: bash start.sh)"
echo "Stop it with:         make stop       (or: bash stop.sh)"
echo ""
