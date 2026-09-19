#!/usr/bin/env bash

set -euo pipefail

if [ ! -e ".git" ]; then
  echo "Not in a git repository root"
  exit 1
fi

git config core.hooksPath .githooks
chmod +x .githooks/pre-commit .githooks/commit-msg
echo "Configured git hooks path: .githooks"
