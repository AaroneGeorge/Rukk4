#!/usr/bin/env bash
# Builds the image from sdk/ + agents/ and releases it to the Dokku app rukka-agents.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
ctx=$(mktemp -d)
trap 'rm -rf "$ctx"' EXIT
for d in sdk agents; do
  mkdir -p "$ctx/$d"
  cp -r "$root/$d/package.json" "$root/$d/bun.lock" "$root/$d/src" "$ctx/$d/"
done
cp "$root/agents/Dockerfile" "$ctx/Dockerfile"
tag="rukka-agents:$(date +%Y%m%d%H%M%S)"
sudo docker build -t "$tag" "$ctx"
sudo dokku git:from-image rukka-agents "$tag"
