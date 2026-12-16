#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/firmware
for file in manifest.json s9ke.wasm; do
  source_path="$(node -e "process.stdout.write(require.resolve('@inkwing/engine/build/firmware/$file'))")"
  cp "$source_path" "build/firmware/$file"
done
