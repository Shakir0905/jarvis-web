#!/bin/sh
# Build and publish dist/ to the gh-pages branch (GitHub Pages source: gh-pages /).
set -e
cd "$(dirname "$0")/.."
npx vite build
touch dist/.nojekyll
# local copy on MSI first: instant, no GitHub Pages lag (skipped if MSI is offline)
# the reverse tunnel (socks :1080) is fast; the tailnet route to msi is a slow relay, kept as fallback
MSI_SOCKS='ssh -o BatchMode=yes -o ConnectTimeout=6 -o LogLevel=ERROR -o ProxyCommand="nc -X 5 -x 127.0.0.1:1080 %h %p" -o HostKeyAlias=msi'
{ rsync -a --delete -e "$MSI_SOCKS" dist/ shakir@127.0.0.1:.local/share/jarvis-www/jarvis-web/ ||
  rsync -a --delete -e "ssh -o ConnectTimeout=5" dist/ msi:.local/share/jarvis-www/jarvis-web/; } && echo "MSI updated" || echo "MSI offline"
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
