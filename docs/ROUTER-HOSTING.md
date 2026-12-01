# Hosting the React UI on the router

This runs the FreshTomato-React UI from the router itself, so you open
`http://<router>/ext/ui/` instead of running a dev server on a computer. The
router is not reflashed. The install adds one folder, `/www/ext/ui`, and a boot
hook that refills it after every reboot.

> **Status:** the scripts and the same-origin build have been checked locally
> (build, typecheck, and a sandboxed install/restore/uninstall against a fake
> `nvram`). They have **not** been run on a live router yet. See
> [Still to verify on a router](#still-to-verify-on-a-router).

## How it works

| Piece | What it does |
| --- | --- |
| `npm run build` | Writes `dist/` (about 450 KB). Asset paths are relative, and the app uses hash routing, so it works from any folder. |
| Same-origin mode | In a production build, an empty **Router IP Address** means "this router". Requests go to `/shell.cgi`, `/tomato.cgi` and the other endpoints on the same host, with no proxy and no CORS. In `npm run dev` the empty address still uses the `/api/router` dev proxy. |
| `scripts/router/install-hosted-ui.sh` | Runs on the router (busybox `sh`). Stores `dist/` in `/jffs/ft-react/app`, copies it to `/www/ext/ui`, and registers `restore.sh` in the Init script (NVRAM `script_init`). |
| `scripts/router/deploy-to-router.sh` | Runs on your computer. Builds, uploads `dist/` over SSH, and runs the install script on the router. |

## Install

Requirements: SSH enabled on the router, and JFFS enabled so `/jffs` is
persistent. Both are settings in the router's own admin pages (check the
Administration section; menu names differ between FreshTomato builds).

```sh
scripts/router/deploy-to-router.sh 192.168.1.1
```

Options: `--user`, `--port`, `--dest DIR` (for example a USB path such as
`/mnt/sda1/ft-react`), `--skip-build` to reuse `dist/`, `--uninstall`.

The script is safe to run again. It replaces the stored files and does not add a
second boot hook.

Then open `http://192.168.1.1/ext/ui/`, go to **Router Connection**, leave the
IP address empty, and enter the router's admin username and password.

## Uninstall

```sh
scripts/router/deploy-to-router.sh 192.168.1.1 --uninstall
```

This removes the boot hook, `/www/ext/ui` and the stored files. No reboot is needed.

## Notes and limits

- **Credentials.** The UI sends the username and password saved in Router
  Connection, as it does today. It does not reuse the browser's cached Basic
  auth session, because browsers do not expose that to scripts.
- **Explicit addresses.** When hosted on the router, use an empty address.
  Typing the router's IP into the same page makes a cross-origin request, which
  FreshTomato blocks because it sends no CORS headers.
- **USB destination.** `--dest` on a USB disk only works if the disk is mounted
  before the Init script runs. `restore.sh` waits up to 60 seconds for the files
  to appear, but it does not mount anything.
- **Init script.** The install appends one line to the Init script, tagged
  `# ft-react-hosted-ui`. Do not remove that tag, or the next install will add a
  second copy. Uninstall removes it.
- **No firmware changes.** Nothing here flashes firmware or changes the
  firmware's own `/www` pages.

## Still to verify on a router

1. `/www/ext/` is served by httpd as `/ext/`, and `index.html` loads with relative assets.
2. The Init script (`script_init`) runs at boot, after `/jffs` is mounted, and `restore.sh` restores `/www/ext/ui`.
3. `nvram set script_init=...` and `nvram commit` work from SSH on the target firmware build.
4. The UI connects in same-origin mode: discovery of `_http_id`, `shell.cgi`, `tomato.cgi` writes, and `status-data.jsx`.
5. The UI survives a reboot after install, and the uninstall leaves the router clean.

## File permissions around an update

`scripts/router/set-ui-permissions.sh` (run on the router) handles two runs around
a file replacement:

1. **Unlock.** The first run records the mode, owner and group of every file
   and folder under `/www/ext/ui` into `/jffs/ft-react/`, then makes them writable.
2. **Restore.** The second run sets the recorded paths back to their original
   modes and owners, and lists any new files that had no record.

From a computer, the deploy script does both runs around the upload:

```sh
scripts/router/deploy-to-router.sh 192.168.1.1 --keep-permissions
```

Or run it by hand:

```sh
ssh root@192.168.1.1 "sh -s -- --target /www/ext/ui --unlock" < scripts/router/set-ui-permissions.sh
# ... replace the files ...
ssh root@192.168.1.1 "sh -s -- --target /www/ext/ui --restore" < scripts/router/set-ui-permissions.sh
```

**Read-only filesystems.** Root ignores permission bits when writing, so this
script only matters if the replacement runs as a non-root user or the bits are
themselves what needs to change. If the target is on a read-only filesystem
(squashfs, or a read-only bind mount), no `chmod` can help. The script stops
and prints the filesystem it found. In that case, a bind mount from `/jffs` is
the workable route, and it has to be set up again on every boot.

## Read-only target: boot-time bind mount

Use this when the target is on a read-only filesystem, so the permissions
script can't help. `scripts/router/overlay-ui.sh` seeds a writable copy on
`/jffs`, bind-mounts it over the target, and re-applies the mount at every
boot.

Upload and set up (replace the IP and target as needed):

```sh
ssh root@192.168.1.1 "mkdir -p /jffs/ft-react && cat > /jffs/ft-react/overlay-ui.sh && sh /jffs/ft-react/overlay-ui.sh --target /www/ext/ui" < scripts/router/overlay-ui.sh
```

This copies the current folder into `/jffs/ft-react/overlay_*`, mounts it over the
target, and adds a line tagged `# ft-react-overlay` to the Init script. The
line goes first, so the mount is in place before the hosted-UI restore hook
writes into the target.

- Writes to the target now land on `/jffs`, so you can replace files as in
  the permissions steps. Changes persist across reboots.
- Remove the mount and the Init line with
  `sh /jffs/ft-react/overlay-ui.sh --remove --target /www/ext/ui`. The overlay
  folder on `/jffs` is kept. Delete it by hand if you don't need it.
- The script refuses `/`, `/jffs`, `/proc`, `/sys`, `/dev` and `/tmp`. Overlaying
  all of `/www` (`--target /www`) replaces the stock UI, so do that only once you
  are sure.

Not yet tested on hardware: the Init-script order, and whether the boot-time
mount survives on the target firmware.
