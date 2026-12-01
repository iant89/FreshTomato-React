#!/bin/sh
# =============================================================================
#  install-hosted-ui.sh  —  runs ON the FreshTomato router (busybox sh)
#
#  Installs a built FreshTomato-React dist/ so the router serves it itself:
#    1. Stores the files in persistent storage (default /jffs/ft-react/app).
#    2. Copies them into /www/ext/ui (RAM) so httpd serves them at /ext/ui/.
#    3. Registers restore.sh in the router's Init script (NVRAM script_init)
#       so the copy is rebuilt after every reboot.
#
#  No firmware is flashed. The firmware's own /www is untouched; only the
#  /www/ext/ui folder is added.
#
#  Usage (on the router):
#    sh install-hosted-ui.sh --src DIR [--dest DIR] [--uninstall]
#      --src DIR    folder containing the built dist/ files (must hold index.html)
#      --dest DIR   persistent folder (default /jffs/ft-react; a USB path also works)
#      --uninstall  remove the boot hook, /www/ext/ui and the stored files
#
#  Run it from a computer with scripts/router/deploy-to-router.sh.
# =============================================================================
set -eu

SRC=""
DEST="/jffs/ft-react"
WWW="/www/ext/ui"
UNINSTALL=0
MARK="# ft-react-hosted-ui"

usage() {
  echo "usage: sh install-hosted-ui.sh --src DIR [--dest DIR] [--uninstall]" >&2
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --src) [ $# -ge 2 ] || usage; SRC="$2"; shift 2 ;;
    --dest) [ $# -ge 2 ] || usage; DEST="$2"; shift 2 ;;
    --uninstall) UNINSTALL=1; shift ;;
    -h|--help) usage ;;
    *) usage ;;
  esac
done

log() { echo "[ft-react] $*"; }
die() { echo "[ft-react] ERROR: $*" >&2; exit 1; }

command -v nvram >/dev/null 2>&1 || die "nvram not found; this script must run on a FreshTomato router."

# ---- Boot hook (NVRAM script_init, the router's Init script) ----------------
# Removes any previous line carrying our marker, then optionally adds ours back.
set_boot_hook() {
  cur="$(nvram get script_init 2>/dev/null || true)"
  kept="$(printf '%s\n' "$cur" | grep -v -F "$MARK" || true)"
  if [ "$1" = "add" ]; then
    if [ -n "$kept" ]; then
      new="$kept
sh $DEST/restore.sh $MARK"
    else
      new="sh $DEST/restore.sh $MARK"
    fi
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

if [ "$UNINSTALL" -eq 1 ]; then
  set_boot_hook remove
  rm -rf "$WWW" "$DEST"
  log "Removed $WWW and $DEST. Reboot is not required."
  exit 0
fi

[ -n "$SRC" ] || usage
[ -f "$SRC/index.html" ] || die "$SRC/index.html not found. Build the UI first (npm run build)."

# ---- Stage files into persistent storage ------------------------------------
mkdir -p "$DEST" || die "cannot create $DEST"
touch "$DEST/.write-test" 2>/dev/null || die "$DEST is not writable (is /jffs enabled, or the USB disk mounted?)"
rm -f "$DEST/.write-test"

rm -rf "$DEST/app.new"
cp -r "$SRC" "$DEST/app.new" || die "copy from $SRC failed"
rm -rf "$DEST/app"
mv "$DEST/app.new" "$DEST/app"
log "Stored UI in $DEST/app."

# ---- restore.sh: runs at boot and on install ----------------------------------
# Unquoted heredoc: $DEST and $WWW are filled in now; \$ names are evaluated at boot.
cat > "$DEST/restore.sh" <<EOF
#!/bin/sh
# Copies the hosted FreshTomato-React UI from $DEST/app into $WWW (RAM).
APP="$DEST/app"
WWW="$WWW"
i=0
while [ ! -f "\$APP/index.html" ] && [ "\$i" -lt 60 ]; do
  sleep 1
  i=\$((i + 1))
done
[ -f "\$APP/index.html" ] || exit 0
mkdir -p "\$WWW"
rm -rf "\$WWW"/*
cp -r "\$APP"/. "\$WWW"/
EOF
chmod 755 "$DEST/restore.sh"

sh "$DEST/restore.sh"
[ -f "$WWW/index.html" ] || die "copy to $WWW failed"
log "Served from $WWW (URL path /ext/ui/)."

set_boot_hook add
log "Done. Boot hook registered. Confirm the UI returns after a reboot (not yet tested on hardware)."
