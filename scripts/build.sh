#!/usr/bin/env bash
# Builds admin/ (-> /backoffice) and menu/ (-> /treatments) independently,
# then assembles both outputs under one root dist/ so a single Vercel
# project can serve them both from one domain. See root vercel.json for
# the path rewrites and CLAUDE.md for the overall structure.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> Building admin/ (-> /backoffice)"
(cd admin && npm install && npm run build)

echo "==> Building menu/ (-> /treatments)"
(cd menu && npm install && npm run build)

echo "==> Assembling dist/"
rm -rf dist
mkdir -p dist/backoffice dist/treatments
cp -r admin/dist/. dist/backoffice/
cp -r menu/dist/. dist/treatments/

echo "==> Done: dist/backoffice (admin), dist/treatments (menu)"
