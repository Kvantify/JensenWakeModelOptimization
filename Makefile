.PHONY: clean install run start stop configure-vscode test

# Windows uses the PowerShell scripts; macOS/Linux use the bash scripts.
ifeq ($(OS),Windows_NT)
    RUN_SCRIPT = powershell -NoProfile -ExecutionPolicy Bypass -File $(1).ps1
    VENV_PYTHON = .venv\Scripts\python.exe
else
    RUN_SCRIPT = bash ./$(1).sh
    VENV_PYTHON = .venv/bin/python
endif

clean:
ifeq ($(OS),Windows_NT)
	powershell -NoProfile -Command "Remove-Item -Recurse -Force -ErrorAction SilentlyContinue .venv, rust_src/*/target; Get-ChildItem -Recurse -Directory -Force -Include __pycache__,.pytest_cache | Remove-Item -Recurse -Force"
else
	rm -rf .venv
	rm -rf rust_src/*/target
	find . -type d -name ".pytest_cache" -exec rm -rf {} + 2>/dev/null || true
	find . -type d -name "__pycache__" -exec rm -rf {} + 2>/dev/null || true
endif

install:
	$(call RUN_SCRIPT,install)

configure-vscode:
	bash ./configure_vscode.sh

run: start

start:
	$(call RUN_SCRIPT,start)

stop:
	$(call RUN_SCRIPT,stop)

test:
	@echo "Running tests..."
	$(VENV_PYTHON) -m pytest tests/ -v
