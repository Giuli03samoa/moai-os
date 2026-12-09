#!/bin/bash
# Started by launchd (it.moaiathletics.os.app). Waits for the database, applies pending migrations,
# rebuilds when the code changed since the last build, then serves MOAI OS on http://127.0.0.1:3000 (this Mac only).
set -euo pipefail
cd "$(dirname "$0")/../.."
export PATH="__NODE_DIR__:/usr/bin:/bin:/usr/sbin:/sbin"
for i in $(seq 1 120); do nc -z 127.0.0.1 54329 2>/dev/null && break; sleep 1; done
npx prisma migrate deploy
# /usr/bin/git is Xcode's shim: after an Xcode update it exits 69 until the licence is accepted.
# Prefer the Command Line Tools git, and never let git stop the service.
GIT=git
[ -x /Library/Developer/CommandLineTools/usr/bin/git ] && GIT=/Library/Developer/CommandLineTools/usr/bin/git
HEAD="$("$GIT" rev-parse HEAD 2>/dev/null || echo nogit)$( { "$GIT" status --porcelain 2>/dev/null || echo nogit; } | shasum | cut -c1-12)"
if [ ! -f .next/BUILD_ID ] || [ "$(cat .local/built-head 2>/dev/null)" != "$HEAD" ]; then
  echo "$(date '+%F %T') build di produzione…"
  npm run build
  mkdir -p .local && echo "$HEAD" > .local/built-head
fi
# Only this Mac can reach it directly; the phone goes through Tailscale (tailscale serve → 127.0.0.1:3000).
exec node_modules/.bin/next start -p 3000 -H 127.0.0.1
