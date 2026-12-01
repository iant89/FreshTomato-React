#!/usr/bin/env bash
# =============================================================================
#  deploy-to-router.sh  —  runs on YOUR computer
#
#  Builds the React UI and installs it on a FreshTomato router over SSH, so the
#  router serves it at http://<router>/ext/ui/. No firmware is flashed.
#
#  Usage:
#    scripts/router/deploy-to-router.sh <router-ip-or-host> [options]
#      --user NAME    SSH user (default: root)
#      --port N       SSH port (default: 22)
#      --dest DIR     persistent folder on the router (default: /jffs/ft-react)
#      --skip-build   reuse the existing dist/ folder
#      --uninstall    remove the hosted UI from the router
#      --keep-permissions
#                     record the served files' modes before the upload and
#                     restore them after it (see set-ui-permissions.sh)
#
#  Requires SSH enabled on the router (Administration > Services > SSH daemon).
#  Installs the same files again on every run, so re-running is safe.
# =============================================================================
set -euo pipefail

usage() { sed -n '2,18p' "$0" | sed 's/^#  \{0,1\}//'; exit 2; }

ROUTER="${1:-}"
[ -n "$ROUTER" ] || usage
shift

SSH_USER="root"
SSH_PORT="22"
DEST="/jffs/ft-react"
SKIP_BUILD=0
UNINSTALL=0
KEEP_PERMS=0
PERMS_TARGET="/www/ext/ui"
while [ $# -gt 0 ]; do
  case "$1" in
    --user) SSH_USER="$2"; shift 2 ;;
    --port) SSH_PORT="$2"; shift 2 ;;
    --dest) DEST="$2"; shift 2 ;;
    --skip-build) SKIP_BUILD=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --keep-permissions) KEEP_PERMS=1; shift ;;
    -h|--help) usage ;;
    *) echo "unknown option: $1" >&2; usage ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
STAGE="/tmp/ft-react-stage"
SSH=(ssh -p "$SSH_PORT" -o ConnectTimeout=10 "$SSH_USER@$ROUTER")

log() { echo "[deploy] $*"; }

if [ "$UNINSTALL" -eq 0 ] && [ "$SKIP_BUILD" -eq 0 ]; then
  log "Building the UI in $REPO"
  cd "$REPO"
  [ -d node_modules ] || npm ci
  npm run build
fi

if [ "$UNINSTALL" -eq 0 ]; then
  [ -f "$REPO/dist/index.html" ] || { echo "dist/index.html missing; run npm run build first." >&2; exit 1; }
fi

log "Connecting to $SSH_USER@$ROUTER:$SSH_PORT"
"${SSH[@]}" "rm -rf '$STAGE' && mkdir -p '$STAGE/app'"

if [ "$UNINSTALL" -eq 0 ]; then
  log "Uploading dist/ to the router"
  tar -C "$REPO/dist" -cf - . | "${SSH[@]}" "tar -xf - -C '$STAGE/app'"
fi

"${SSH[@]}" "cat > '$STAGE/install-hosted-ui.sh'" < "$HERE/install-hosted-ui.sh"

if [ "$KEEP_PERMS" -eq 1 ] && [ "$UNINSTALL" -eq 0 ]; then
  "${SSH[@]}" "cat > '$STAGE/set-ui-permissions.sh'" < "$HERE/set-ui-permissions.sh"
  log "Recording modes and unlocking $PERMS_TARGET"
  "${SSH[@]}" "sh '$STAGE/set-ui-permissions.sh' --target '$PERMS_TARGET' --unlock"
fi

if [ "$UNINSTALL" -eq 1 ]; then
  "${SSH[@]}" "sh '$STAGE/install-hosted-ui.sh' --dest '$DEST' --uninstall"
else
  "${SSH[@]}" "sh '$STAGE/install-hosted-ui.sh' --src '$STAGE/app' --dest '$DEST'"
  if [ "$KEEP_PERMS" -eq 1 ]; then
    log "Restoring the recorded modes on $PERMS_TARGET"
    "${SSH[@]}" "sh '$STAGE/set-ui-permissions.sh' --target '$PERMS_TARGET' --restore"
  fi
fi
"${SSH[@]}" "rm -rf '$STAGE'"
log "Finished. Open http://$ROUTER/ext/ui/ (verify this path on your router first)."
