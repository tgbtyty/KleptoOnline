#!/usr/bin/env bash
# Update + rebuild + restart Klepto Kitties. Safe to run as often as you like.
#
# Run it ON the droplet, from the project folder (the one containing app/ and server/):
#     cd /opt/klepto && sudo ./deploy/deploy.sh
#
# When run with sudo, the download/build steps run as the user who owns the
# project folder (normally "klepto"), and only the service restart runs as root.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OWNER="$(stat -c %U "$ROOT")"
echo "==> Project folder: $ROOT (owner: $OWNER)"

# Run a command as the folder owner (so files never end up owned by root).
as_owner() {
  if [ "$(id -un)" = "$OWNER" ]; then
    bash -c "$1"
  else
    sudo -u "$OWNER" -H bash -c "$1"
  fi
}

# 1. Get the latest code (only if this is a git checkout).
if [ -d "$ROOT/.git" ]; then
  echo "==> Pulling latest code"
  as_owner "cd '$ROOT' && git pull --ff-only"
else
  echo "==> Not a git checkout - skipping pull (copy new files in yourself)"
fi

# 2. Build the web app into app/dist
echo "==> Building the app"
as_owner "cd '$ROOT/app' && npm ci && npm run build"

# 3. Install server dependencies (production only)
echo "==> Installing server dependencies"
as_owner "cd '$ROOT/server' && npm ci --omit=dev"

# 4. Restart the service (if it is installed)
if systemctl cat klepto >/dev/null 2>&1; then
  echo "==> Restarting klepto service"
  sudo systemctl restart klepto
  sleep 2
  if curl -fsS http://localhost:8080/health; then
    echo
    echo "==> All good! The game is updated."
  else
    echo "!! Health check failed. See the logs with: journalctl -u klepto -n 50"
    exit 1
  fi
else
  echo "==> klepto.service is not installed yet - see deploy/README.md (step 6)"
fi
