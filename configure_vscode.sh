#!/bin/bash

# Create .vscode directory if it doesn't exist
mkdir -p .vscode

# Write settings.json (overwrite existing file)
cat > .vscode/settings.json << 'EOF'
{
    "python.defaultInterpreterPath": "${workspaceFolder}/.venv/bin/python",
    "python.terminal.activateEnvironment": true,
    "python.analysis.extraPaths": [
        "${workspaceFolder}/src"
    ],
    "python.analysis.indexing": true,
    "python.analysis.autoImportCompletions": true
}
EOF

echo ".vscode/settings.json has been created or overwritten successfully."
