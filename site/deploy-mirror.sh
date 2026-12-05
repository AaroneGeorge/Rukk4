#!/usr/bin/env bash
# Builds the site and releases it as the Dokku app rukka (https://rukka.tailcdec7a.ts.net), without GitHub.
set -euo pipefail
site=$(cd "$(dirname "$0")" && pwd)
cd "$site"
bun run build
ctx=$(mktemp -d)
trap 'rm -rf "$ctx"' EXIT
cp -r dist "$ctx/dist"
cp mirror/Dockerfile "$ctx/Dockerfile"
script_hash=$(python3 - <<'PY'
import base64, hashlib, re
html = open('dist/index.html').read()
print(' '.join("'sha256-%s'" % base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
               for s in re.findall(r'<script>(.*?)</script>', html, re.S)))
PY
)
connect=$(node --input-type=module -e "
import { readFileSync } from 'node:fs';
const src = readFileSync('src/config.ts', 'utf8');
const urls = [...src.matchAll(/'(https:\/\/[^']+)'/g)].map((m) => new URL(m[1]).origin);
console.log([...new Set(urls)].join(' '));
")
sed -e "s|__SCRIPT_HASH__|$script_hash|" -e "s|__CONNECT__|$connect|" mirror/nginx.conf.template > "$ctx/nginx.conf"
tag="rukka-site:$(date +%Y%m%d%H%M%S)"
sudo docker build -t "$tag" "$ctx"
sudo dokku git:from-image rukka "$tag"
