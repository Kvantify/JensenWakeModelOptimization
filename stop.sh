#!/bin/bash

# Stop script for Wind Farm Optimizer
# Attempts graceful shutdown of backend (Flask on 5001) and frontend (Vite on 5173/8080)

cd "$(dirname "$0")"

echo "🛑  Stopping Wind Farm Optimizer"
echo "=================================="

kill_by_pid() {
    local PID=$1
    if [ -z "$PID" ]; then
        return
    fi
    if kill -0 $PID 2>/dev/null; then
        echo "  Killing PID $PID and its children..."
        # Kill all child processes first
        pkill -9 -P $PID 2>/dev/null || true
        # Kill the entire process group
        local PGID=$(ps -o pgid= -p "$PID" 2>/dev/null | tr -d ' ')
        if [ ! -z "$PGID" ]; then
            kill -9 -$PGID 2>/dev/null || true
        fi
        # Kill the main process
        kill -9 $PID 2>/dev/null || true
        sleep 0.5
    fi
}

kill_by_port() {
    local PORT=$1
    local PIDS=$(lsof -ti:$PORT)
    if [ ! -z "$PIDS" ]; then
        echo "Stopping processes on port $PORT: $PIDS"
        for PID in $PIDS; do
            kill_by_pid $PID
        done
    fi
}

stop_port_with_retries() {
    local PORT=$1
    local ATTEMPTS=3
    local SLEEP_SECS=0.5
    for i in $(seq 1 $ATTEMPTS); do
        local PIDS=$(lsof -ti:$PORT)
        if [ -z "$PIDS" ]; then
            echo "✅ Port $PORT is free."
            return 0
        fi
        echo "Attempt $i: stopping port $PORT (PIDs: $PIDS)"
        for PID in $PIDS; do
            kill_by_pid $PID
        done
        sleep $SLEEP_SECS
    done

    # Final check and force kill if still running
    local REMAINING=$(lsof -ti:$PORT)
    if [ ! -z "$REMAINING" ]; then
        echo "⚠️  Force killing remaining processes on port $PORT: $REMAINING"
        for PID in $REMAINING; do
            kill -9 $PID 2>/dev/null || true
            pkill -9 -P $PID 2>/dev/null || true
        done
        sleep 0.5
    fi

    if lsof -ti:$PORT >/dev/null 2>&1; then
        echo "⚠️  Port $PORT still in use. You may need to kill processes manually."
        return 1
    fi
    echo "✅ Port $PORT is free."
    return 0
}

if [ -f "run_config.json" ]; then
    echo "Using run_config.json for dynamic ports"
    json_val() { sed -n "s/.*\"$1\": *\([0-9][0-9]*\).*/\1/p" run_config.json; }
    BACKEND_PORT=$(json_val backendPort)
    FRONTEND_PORT=$(json_val frontendPort)
    BACKEND_PID=$(json_val backendPid)
    FRONTEND_PID=$(json_val frontendPid)

    # Stop backend
    if [ "$BACKEND_PID" != "null" ] && [ ! -z "$BACKEND_PID" ]; then
        echo "🔻 Stopping backend (PID $BACKEND_PID on port $BACKEND_PORT)"
        kill_by_pid $BACKEND_PID
    fi
    if [ "$BACKEND_PORT" != "null" ] && [ ! -z "$BACKEND_PORT" ]; then
        stop_port_with_retries $BACKEND_PORT
    else
        stop_port_with_retries 5001
    fi

    # Stop frontend - be more aggressive
    if [ "$FRONTEND_PID" != "null" ] && [ ! -z "$FRONTEND_PID" ]; then
        echo "🔻 Stopping frontend (PID $FRONTEND_PID on port $FRONTEND_PORT)"
        kill_by_pid $FRONTEND_PID
    fi
    if [ "$FRONTEND_PORT" != "null" ] && [ ! -z "$FRONTEND_PORT" ]; then
        stop_port_with_retries $FRONTEND_PORT
    else
        # Fallback to common ports
        echo "🔻 Stopping frontend on fallback ports"
        stop_port_with_retries 8080
        stop_port_with_retries 5173
    fi

    # Clean up the config file
    rm -f run_config.json
    echo "📝 Removed run_config.json"
else
    echo "run_config.json not found; using default ports"
    echo "🔻 Stopping backend (port 5001)"
    stop_port_with_retries 5001
    echo "🔻 Stopping frontend (port 8080)"
    stop_port_with_retries 8080
    echo "🔻 Stopping frontend (alternate port 5173)"
    stop_port_with_retries 5173
fi

echo "✅ Done."
