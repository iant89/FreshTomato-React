#!/bin/sh
# =============================================================================
#  set-ui-permissions.sh  —  runs ON the FreshTomato router (busybox sh)
#
#  Two runs around a file replacement:
#
#    Run 1 (unlock)   Records the mode, owner and group of every file and
#                     folder under TARGET in a record file under /jffs, then
#                     makes them writable (u+w) so new files can replace them.
#
#    Run 2 (restore)  After the new files are in place, sets every path that
#                     was recorded back to its original mode, owner and group,
#                     then deletes the record file. New files that had no
#                     record are listed and keep the mode they were given.
#
#  Which run happens is decided by the record file: no record = unlock,
#  record present = restore. Force one with --unlock or --restore.
#
#  Usage over SSH, from a computer:
#    ssh root@ROUTER "sh -s -- --target /www/ext/ui" < set-ui-permissions.sh
#
#  Note: root ignores permission bits when writing. This script matters when
#  the replacement runs as a non-root user, or when the bits themselves are the
#  thing being checked. If TARGET is on a read-only filesystem (squashfs, or a
#  ro bind mount), no chmod can help; the script stops and says so.
# =============================================================================
set -eu

TARGET="/www/ext/ui"
STATE_DIR="/jffs/ft-react"
MODE=""

usage() {
  echo "usage: sh set-ui-permissions.sh [--target DIR] [--unlock|--restore]" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --target) [ $# -ge 2 ] || usage; TARGET="$2"; shift 2 ;;
    --unlock) MODE="unlock"; shift ;;
    --restore) MODE="restore"; shift ;;
    -h|--help) usage ;;
    *) usage ;;
  esac
done

log() { echo "[perms] $*"; }
die() { echo "[perms] ERROR: $*" >&2; exit 1; }

[ -d "$TARGET" ] || die "$TARGET is not a folder."

# One record per target, so several targets never mix.
SAFE="$(printf '%s' "$TARGET" | tr '/ ' '__')"
STATE="$STATE_DIR/perms$SAFE.txt"
LIST="$STATE.list"

if [ -z "$MODE" ]; then
  if [ -f "$STATE" ]; then MODE="restore"; else MODE="unlock"; fi
fi

# Show the filesystem the target sits on, so a read-only mount is obvious.
MOUNT_LINE="$(awk -v t="$TARGET" '{ m=$2; if (index(t, m)==1 && length(m)>length(best)) { best=m; line=$0 } } END { print line }' /proc/mounts 2>/dev/null || true)"
[ -n "$MOUNT_LINE" ] && log "Filesystem for $TARGET: $MOUNT_LINE"

list_tree() {
  find "$TARGET" \( -type f -o -type d \) | grep -v "^$TARGET\$" || true
}

if [ "$MODE" = "unlock" ]; then
  if [ -f "$STATE" ]; then
    die "a record already exists at $STATE. Run this again (restore) after the new files are in, or delete the record to start over."
  fi
  mkdir -p "$STATE_DIR"
  touch "$TARGET/.perm-probe" 2>/dev/null || die "$TARGET is not writable. If it is a read-only filesystem, chmod cannot help: see docs/ROUTER-HOSTING.md (bind mount option)."
  rm -f "$TARGET/.perm-probe"

  list_tree > "$LIST"
  : > "$STATE.tmp"
  while IFS= read -r p; do
    printf '%s %s\n' "$(stat -c '%a %u %g' "$p")" "$p" >> "$STATE.tmp"
  done < "$LIST"
  mv "$STATE.tmp" "$STATE"
  rm -f "$LIST"

  cut -d' ' -f4- "$STATE" > "$LIST"
  count=0
  while IFS= read -r p; do
    chmod u+w "$p" 2>/dev/null || log "warn: could not make writable: $p"
    count=$((count + 1))
  done < "$LIST"
  rm -f "$LIST"
  log "Recorded $count paths in $STATE and made them writable."
  log "Replace the files now, then run this script again to restore the modes."

elif [ "$MODE" = "restore" ]; then
  [ -f "$STATE" ] || die "no record at $STATE. Run the unlock step first."

  restored=0
  missing=0
  while read -r mode uid gid path; do
    if [ ! -e "$path" ]; then
      log "missing, skipped: $path"
      missing=$((missing + 1))
      continue
    fi
    chown "$uid:$gid" "$path" 2>/dev/null || log "warn: could not chown $path"
    chmod "$mode" "$path" 2>/dev/null || log "warn: could not chmod $path"
    restored=$((restored + 1))
  done < "$STATE"

  # Paths that exist now but had no record: new files from the replacement.
  cut -d' ' -f4- "$STATE" | sort > "$STATE.recorded"
  list_tree | sort > "$STATE.now"
  new_paths="$(comm -13 "$STATE.recorded" "$STATE.now")"
  rm -f "$STATE.recorded" "$STATE.now"

  rm -f "$STATE"
  log "Restored $restored paths; $missing recorded paths were no longer present."
  if [ -n "$new_paths" ]; then
    log "New paths with no recorded mode (left as created):"
    printf '%s\n' "$new_paths" | sed 's/^/[perms]   /'
  fi
  log "Record removed. Run this script again to unlock next time."
fi
