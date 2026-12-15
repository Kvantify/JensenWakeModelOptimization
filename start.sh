#!/bin/bash

# Startup script for Wind Farm Optimizer
# This script starts both the backend API server and the frontend dev server

cd "$(dirname "$0")"

echo "🌬️  Starting Wind Farm Optimizer"
echo "=================================="

# Stop existing servers if running
echo "🔍 Checking for existing servers..."

# Kill existing backend server (Python API on port 5001)
EXISTING_BACKEND=$(lsof -ti:5001)
if [ ! -z "$EXISTING_BACKEND" ]; then
    echo "⚠️  Stopping existing backend server (PID: $EXISTING_BACKEND)"
    kill -9 $EXISTING_BACKEND 2>/dev/null
    sleep 1
fi

# Kill existing frontend server (Vite on port 8080)
EXISTING_FRONTEND=$(lsof -ti:8080)
if [ ! -z "$EXISTING_FRONTEND" ]; then
    echo "⚠️  Stopping existing frontend server (PID: $EXISTING_FRONTEND)"
    kill -9 $EXISTING_FRONTEND 2>/dev/null
    sleep 1
fi

echo "✅ Ready to start fresh servers"
echo ""

# Check if virtual environment exists
if [ ! -d ".venv" ]; then
    echo "❌ Virtual environment not found!"
    echo "Please run: make install   (or: bash install.sh)"
    exit 1
fi

# Activate the venv first: it may also provide node/npm (installed by install.sh)
source .venv/bin/activate
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

# Check if node_modules exists in frontend
if [ ! -d "frontend/node_modules" ]; then
    echo "📦 Installing frontend dependencies..."
    cd frontend && npm install && cd ..
fi

echo ""
echo "Starting backend API server on http://localhost:5001"
echo "Starting frontend dev server on http://localhost:8080"
echo ""
echo "Press Ctrl+C to stop both servers"
echo ""

# Start backend in background
BACKEND_PORT=5001
python backend/api_server.py &
BACKEND_PID=$!

# Wait for the backend to answer health checks (first start compiles Numba kernels)
echo "⏳ Waiting for backend to start..."
for i in {1..60}; do
    if ! kill -0 $BACKEND_PID 2>/dev/null; then
        echo "❌ Backend exited during startup. Check the output above for errors."
        exit 1
    fi
    if curl -sf "http://localhost:$BACKEND_PORT/health" >/dev/null 2>&1; then
        echo "✅ Backend is up on port $BACKEND_PORT"
        break
    fi
    sleep 0.5
done

# Start frontend in background
cd frontend
FRONTEND_PORT=8080
npm run dev &
FRONTEND_PID=$!
cd ..

# Wait for frontend to actually start and bind to port
echo "⏳ Waiting for frontend to start..."
for i in {1..10}; do
    sleep 1
    if lsof -ti:$FRONTEND_PORT >/dev/null 2>&1; then
        echo "✅ Frontend is up on port $FRONTEND_PORT"
        # Optionally open the frontend in a browser (set OPEN_BROWSER=0 to disable)
        OPEN_BROWSER=${OPEN_BROWSER:-1}
        if [ "$OPEN_BROWSER" -eq 1 ]; then
            URL="http://localhost:$FRONTEND_PORT/"
            echo "🌐 Opening $URL in your default browser..."
            if command -v xdg-open >/dev/null 2>&1; then
                # Linux (Ubuntu etc.)
                xdg-open "$URL" >/dev/null 2>&1 &
            elif command -v sensible-browser >/dev/null 2>&1; then
                # Debian/Ubuntu alternative
                sensible-browser "$URL" >/dev/null 2>&1 &
            elif command -v wslview >/dev/null 2>&1; then
                # WSL: open in Windows default browser
                wslview "$URL" >/dev/null 2>&1 &
            elif command -v open >/dev/null 2>&1; then
                # macOS
                open "$URL" >/dev/null 2>&1 &
            elif command -v cmd.exe >/dev/null 2>&1; then
                # Windows (Git Bash/Cygwin/MSYS)
                cmd.exe /c start "$URL"
            else
                echo "ℹ️  Could not auto-open a browser. Please open: $URL"
            fi
        fi
        break
    fi
done

# Write configuration to file
cat > run_config.json <<EOF
{
  "backendPid": $BACKEND_PID,
  "backendPort": $BACKEND_PORT,
  "frontendPid": $FRONTEND_PID,
  "frontendPort": $FRONTEND_PORT
}
EOF

echo "📝 Configuration saved to run_config.json"

# Function to cleanup on exit
cleanup() {
    echo ""
    echo "Shutting down servers..."
    # Try graceful SIGTERM on process groups and children
    if kill -0 $BACKEND_PID 2>/dev/null; then
        pkill -P $BACKEND_PID 2>/dev/null || true
        kill -TERM $BACKEND_PID 2>/dev/null || true
    fi
    if kill -0 $FRONTEND_PID 2>/dev/null; then
        pkill -P $FRONTEND_PID 2>/dev/null || true
        kill -TERM $FRONTEND_PID 2>/dev/null || true
    fi
    # Fallback hard kill
    sleep 1
    kill -KILL $BACKEND_PID 2>/dev/null || true
    kill -KILL $FRONTEND_PID 2>/dev/null || true
    echo "Done!"
    exit 0
}

# Trap Ctrl+C and cleanup
trap cleanup INT TERM

# Wait for both processes
wait
