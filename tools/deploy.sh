#!/bin/sh
# Build and publish dist/ to the gh-pages branch (GitHub Pages source: gh-pages /).
set -e
cd "$(dirname "$0")/.."
npx vite build
touch dist/.nojekyll
# local copy on MSI first: instant, no GitHub Pages lag (skipped if MSI is offline)
rsync -a --delete -e "ssh -o ConnectTimeout=5" dist/ msi:.local/share/jarvis-www/jarvis-web/ && echo "MSI updated" || echo "MSI offline"
rev=$(git rev-parse --short HEAD)
tmp=$(mktemp -d)
cp -r dist/. "$tmp"
cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$OLDPWD" config user.name)" -c user.email="$(git -C "$OLDPWD" config user.email)" commit -q -m "Deploy $rev"
git push -q -f "$(git -C "$OLDPWD" remote get-url origin)" gh-pages
cd - >/dev/null
rm -rf "$tmp"
echo "Deployed $rev"
