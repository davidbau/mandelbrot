#!/bin/bash
# Puts the main branch on https://mandelbrot.page/. Push it to GitHub first.
# The page that was there before is kept in the home directory on the server.
set -euo pipefail
cd "$(dirname "$0")/.."

git fetch -q origin main
ssh mandelbrot.page 'set -e
  site=/srv/www/mandelbrot.page
  cd ~/git/mandelbrot
  git pull -q --ff-only origin main
  cp "$site/index.html" ~/mandelbrot-previous.html
  sudo -n cp -R index.html coverage "$site/"'

if curl -sf https://mandelbrot.page/ | cmp - <(git show origin/main:index.html); then
  echo "https://mandelbrot.page/ now has $(git log -1 --format="%h %s" origin/main)"
else
  echo "https://mandelbrot.page/ differs from main" >&2
  exit 1
fi
