#!/usr/bin/env bash

set -euo pipefail

if [ ! -d ".git" ]; then
  echo "Not in a git repository root"
  exit 1
fi

git config core.hooksPath .githooks
chmod +x .githooks/pre-commit
echo "Configured git hooks path: .githooks"
