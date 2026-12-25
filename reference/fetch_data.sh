#!/usr/bin/env bash
# Data: Open GTA 6 Map by fbritoferreira and contributors, CC BY 4.0
set -euo pipefail
cd "$(dirname "$0")"
for f in roads locations land surface rails categories; do
  curl -fsSL "https://raw.githubusercontent.com/fbritoferreira/gta6/main/public/data/$f.json" -o "$f.json"
done
