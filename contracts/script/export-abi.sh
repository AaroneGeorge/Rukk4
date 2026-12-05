#!/usr/bin/env bash
# Writes abi/Rukka.json: the Rukka ABI plus every IRukkaErrors error (some are raised by encoded selector).
set -euo pipefail
cd "$(dirname "$0")/.."
target="${1:-Rukka}"
forge build --silent
python3 - "$target" <<'PY'
import json, subprocess, sys
def abi(name):
    return json.loads(subprocess.check_output(["forge", "inspect", name, "abi", "--json"]))
items, seen = [], set()
for entry in abi(sys.argv[1]) + abi("IRukkaErrors"):
    key = (entry["type"], entry.get("name"), json.dumps(entry.get("inputs", [])))
    if key not in seen:
        seen.add(key)
        items.append(entry)
order = {"constructor": 0, "function": 1, "event": 2, "error": 3}
items.sort(key=lambda e: (order.get(e["type"], 4), e.get("name", "")))
with open("abi/Rukka.json", "w") as f:
    json.dump(items, f, indent=2)
    f.write("\n")
print(f"abi/Rukka.json: {len(items)} entries from {sys.argv[1]} + IRukkaErrors")
PY
