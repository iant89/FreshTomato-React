#!/bin/sh
# =============================================================================
#  overlay-ui.sh  —  runs ON the FreshTomato router (busybox sh)
#
#  Fallback for a read-only target (squashfs, or a read-only mount).
#  chmod cannot make such a folder writable. A bind mount can: the folder
#  is replaced, for as long as the mount lasts, by a writable copy kept on
#  /jffs. The bind mount is re-applied at every boot by the Init script.
#
#  Steps:
#    1. Seed: if no overlay copy exists yet, copy the current TARGET contents
#       into OVERLAY (on /jffs).
#    2. Mount: bind OVERLAY over TARGET. TARGET is now writable, and writes
#       land on /jffs, so they survive reboot.
#    3. Boot hook: a line in the Init script (NVRAM script_init) runs this
#       script with --boot before the install's restore hook, so the overlay
#       is mounted first.
#
#  Usage (on the router):
#    sh overlay-ui.sh [--target DIR] [--overlay DIR]           set up now + boot hook
#    sh overlay-ui.sh --remove [--target DIR] [--overlay DIR]  unmount + drop hook
#    sh overlay-ui.sh --boot   [--target DIR] [--overlay DIR]  used by the Init hook
#
#  The overlay folder is kept on /jffs after --remove. Delete it by hand if
#  you no longer need it.
# =============================================================================
set -eu

TARGET="/www/ext/ui"
OVERLAY=""
ACTION="setup"
STATE_DIR="/jffs/ft-react"
MARK="# ft-react-overlay"

usage() {
  echo "usage: sh overlay-ui.sh [--target DIR] [--overlay DIR] [--remove|--boot]" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --target) [ $# -ge 2 ] || usage; TARGET="$2"; shift 2 ;;
    --overlay) [ $# -ge 2 ] || usage; OVERLAY="$2"; shift 2 ;;
    --remove) ACTION="remove"; shift ;;
    --boot) ACTION="boot"; shift ;;
    -h|--help) usage ;;
    *) usage ;;
  esac
done

log() { echo "[overlay] $*"; }
die() { echo "[overlay] ERROR: $*" >&2; exit 1; }

case "$TARGET" in
  /|/jffs|/jffs/*|/proc|/proc/*|/sys|/sys/*|/dev|/dev/*|/tmp|/tmp/*)
    die "refusing to overlay $TARGET" ;;
esac

if [ -z "$OVERLAY" ]; then
  SAFE="$(printf '%s' "$TARGET" | tr '/ ' '__')"
  OVERLAY="$STATE_DIR/overlay$SAFE"
fi
SELF="$STATE_DIR/overlay-ui.sh"

is_mounted() {
  grep -q " $TARGET " /proc/mounts 2>/dev/null
}

# Wait for /jffs (or another persistent path) to be usable at boot.
wait_for_store() {
  parent="$(dirname "$OVERLAY")"
  i=0
  while [ ! -d "$parent" ] && [ "$i" -lt 60 ]; do
    sleep 1
    i=$((i + 1))
  done
  mkdir -p "$parent" 2>/dev/null || die "cannot create $parent"
  touch "$parent/.overlay-probe" 2>/dev/null || die "$parent is not writable (is /jffs enabled?)"
  rm -f "$parent/.overlay-probe"
}

# Writes or removes the Init-script line. Our line goes first, so the overlay
# is mounted before any later hook (such as install-hosted-ui's restore.sh) writes to TARGET.
set_boot_hook() {
  cur="$(nvram get script_init 2>/dev/null || true)"
  kept="$(printf '%s\n' "$cur" | grep -v -F "$MARK" || true)"
  if [ "$1" = "add" ]; then
    line="sh $SELF --boot --target $TARGET --overlay $OVERLAY $MARK"
    if [ -n "$kept" ]; then new="$line
$kept"; else new="$line"; fi
  else
    new="$kept"
  fi
  if [ "$new" != "$cur" ]; then
    nvram set script_init="$new"
    nvram commit
    log "Init script updated ($1)."
  else
    log "Init script already up to date."
  fi
}

mount_overlay() {
  if is_mounted; then
    log "$TARGET already mounted from overlay."
    return 0
  fi
  [ -d "$TARGET" ] || die "$TARGET does not exist."
  wait_for_store
  if [ ! -d "$OVERLAY" ] || [ -z "$(ls -A "$OVERLAY" 2>/dev/null)" ]; then
    mkdir -p "$OVERLAY"
    cp -r "$TARGET"/. "$OVERLAY"/
    log "Seeded $OVERLAY from $TARGET."
  fi
  mount --bind "$OVERLAY" "$TARGET" || die "bind mount failed."
  touch "$TARGET/.overlay-probe" 2>/dev/null || die "$TARGET is still not writable after the bind mount."
  rm -f "$TARGET/.overlay-probe"
  log "Mounted $OVERLAY on $TARGET (writable)."
}

case "$ACTION" in
  setup)
    command -v nvram >/dev/null 2>&1 || die "nvram not found; run this on a FreshTomato router."
    mkdir -p "$STATE_DIR"
    # The boot hook needs a copy of this script on /jffs. Copy it when run from a file;
    # when piped over SSH (sh -s), upload it to $SELF first (see docs/ROUTER-HOSTING.md).
    if [ -f "$0" ] && [ "$0" != "$SELF" ]; then cp "$0" "$SELF"; fi
    [ -f "$SELF" ] || die "no copy at $SELF. Upload this script there first."
    chmod 755 "$SELF"
    mount_overlay
    set_boot_hook add
    log "Done. Re-applied at every boot by the Init script. Confirm after a reboot (not yet tested on hardware)."
    ;;
  boot)
    mount_overlay
    ;;
  remove)
    if is_mounted; then
      umount "$TARGET" || die "umount $TARGET failed; close anything using it and retry."
      log "Unmounted $TARGET."
    fi
    set_boot_hook remove
    log "Removed the boot hook. $OVERLAY was kept on /jffs."
    ;;
esac
