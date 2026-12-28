#!/bin/sh
set -eu
cd "$(dirname "$0")"
node -e 'const [m,v]=process.versions.node.split(".").map(Number); if(m<22 || (m===22 && v<18)) throw Error("Install Node.js 22.18 or later")'
python3 --version
npm ci --no-fund --no-audit
node scripts/render.mjs --help
