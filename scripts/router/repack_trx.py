#!/usr/bin/env python3
"""Repack a FreshTomato/Broadcom TRX firmware image with a different web UI.

Layout handled (verified against freshtomato-R6400v2-K26ARM-2026.3-AIO-128K.trx):

  TRX header   28 bytes  magic 'HDR0', total length, CRC32 (over bytes 12..end),
                         flags, version 1, partition offsets [28, rootfs, 0]
  kernel       offs[0] .. offs[1]
  rootfs       SquashFS 4.0 (xz, 128 KiB blocks, all-root), offs[1] .. +bytes_used
  tail         any bytes after the SquashFS image (kept verbatim)

The rootfs is unpacked with unsquashfs, /www is rebuilt from the stock pages
httpd and the admin login still need plus the UI build directory, then the
rootfs is repacked with mksquashfs and the TRX header is recomputed.

Requires squashfs-tools (unsquashfs, mksquashfs) on PATH. Standard library only.
Run as root so unsquashfs can restore device nodes and ownership.
"""

import argparse
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib

HDR_LEN = 28
TRX_MAGIC = b"HDR0"
SQSH_MAGIC = b"hsqs"
SQSH_BYTES_USED_OFFSET = 40
ALIGN = 4096

# Stock /www entries that must survive the swap. admin-access.asp supplies the
# _http_id anti-CSRF token the React client scrapes; the others are pages or
# assets httpd serves itself (logout, error, reboot, favicon, ext link).
# tomato.css/tomato.js/isup.jsx/spin.svg are pulled in by admin-access.asp.
KEEP = [
    "admin-access.asp",
    "error.asp",
    "logout.asp",
    "clearcookies.asp",
    "saved.asp",
    "saved-moved.asp",
    "shutdown.asp",
    "reboot.asp",
    "favicon.ico",
    "asus-bg.png",
    "tomatousb_bg.png",
    "tomato.css",
    "tomato.js",
    "isup.jsx",
    "spin.svg",
    "ext",
]


def fail(msg):
    sys.stderr.write(f"repack_trx: {msg}\n")
    sys.exit(1)


def trx_crc(buf):
    # Broadcom TRX CRC: zlib CRC32 over bytes 12..end, without the final
    # inversion. Verified against the stock R6400v2 image.
    return (zlib.crc32(buf) ^ 0xFFFFFFFF) & 0xFFFFFFFF


def parse_trx(data):
    if len(data) < HDR_LEN:
        fail("file too small for a TRX header")
    magic, length, crc = struct.unpack_from("<4sII", data, 0)
    _flags, version = struct.unpack_from("<HH", data, 12)
    offs = struct.unpack_from("<III", data, 16)
    if magic != TRX_MAGIC:
        fail("not a TRX image (missing HDR0 magic)")
    if length != len(data):
        fail(f"TRX length field {length} does not match file size {len(data)}")
    if trx_crc(data[12:length]) != crc:
        fail("TRX CRC32 mismatch; refusing to repack a corrupt image")
    if version != 1 or offs[0] != HDR_LEN or offs[2] != 0:
        fail(f"unsupported TRX layout (version {version}, offsets {offs})")
    return offs


def sqsh_bytes_used(data, start):
    if data[start:start + 4] != SQSH_MAGIC:
        fail(f"no SquashFS superblock at offset {start}")
    return struct.unpack_from("<Q", data, start + SQSH_BYTES_USED_OFFSET)[0]


def run(cmd, **kwargs):
    subprocess.run(cmd, check=True, **kwargs)


def swap_www(tree, ui_dir):
    if not os.path.isfile(os.path.join(ui_dir, "index.html")):
        fail(f"UI directory {ui_dir} has no index.html")
    www = os.path.join(tree, "www")
    staged = os.path.join(tree, "www.new")
    os.makedirs(staged)

    for rel in KEEP:
        src = os.path.join(www, rel)
        dst = os.path.join(staged, rel)
        if os.path.islink(src):
            os.symlink(os.readlink(src), dst)
        elif os.path.isdir(src):
            shutil.copytree(src, dst, symlinks=True)
        elif os.path.isfile(src):
            shutil.copy2(src, dst)
        else:
            sys.stderr.write(f"repack_trx: warning: stock /www/{rel} not found, skipped\n")

    for entry in os.listdir(ui_dir):
        if entry in KEEP:
            fail(f"UI build file '{entry}' collides with a kept stock file")
        src = os.path.join(ui_dir, entry)
        dst = os.path.join(staged, entry)
        if os.path.isdir(src):
            shutil.copytree(src, dst)
        else:
            shutil.copy2(src, dst)

    shutil.rmtree(www)
    os.rename(staged, www)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("stock_trx", help="stock TRX image (downloaded and treated as untrusted)")
    ap.add_argument("output", help="path for the repacked TRX image")
    ap.add_argument("--ui-dir", help="built React UI (vite dist); omit to repack the stock rootfs unchanged")
    ap.add_argument("--workdir", help="parent directory for scratch files (default: system temp)")
    ap.add_argument("--keep-workdir", action="store_true", help="do not delete the scratch directory")
    args = ap.parse_args()

    with open(args.stock_trx, "rb") as f:
        data = f.read()
    offs = parse_trx(data)

    kernel = data[offs[0]:offs[1]]
    sq_start = offs[1]
    sq_len = sqsh_bytes_used(data, sq_start)
    rootfs = data[sq_start:sq_start + sq_len]
    tail = data[sq_start + sq_len:]

    work = tempfile.mkdtemp(prefix="trx-repack-", dir=args.workdir)
    try:
        stock_sq = os.path.join(work, "stock.sqsh")
        with open(stock_sq, "wb") as f:
            f.write(rootfs)

        tree = os.path.join(work, "rootfs")
        run(["unsquashfs", "-no-xattrs", "-quiet", "-f", "-d", tree, stock_sq])

        if args.ui_dir:
            swap_www(tree, args.ui_dir)

        new_sq = os.path.join(work, "new.sqsh")
        env = dict(os.environ)
        env.setdefault("SOURCE_DATE_EPOCH", "0")
        run(
            [
                "mksquashfs", tree, new_sq,
                "-comp", "xz", "-b", "131072",
                "-all-root", "-noappend", "-no-xattrs", "-quiet",
            ],
            env=env,
        )
        with open(new_sq, "rb") as f:
            new_root = f.read()

        pad = (-len(new_root)) % ALIGN
        body = kernel + new_root + b"\0" * pad + tail
        total = HDR_LEN + len(body)
        if total > len(data):
            fail(f"repacked image is {total} bytes, larger than the stock image ({len(data)}); "
                 "it would not fit the firmware partition")

        rootfs_off = HDR_LEN + len(kernel)
        hdr_rest = struct.pack("<HH", 0, 1) + struct.pack("<III", HDR_LEN, rootfs_off, 0)
        crc = trx_crc(hdr_rest + body)
        image = struct.pack("<4sII", TRX_MAGIC, total, crc) + hdr_rest + body

        with open(args.output, "wb") as f:
            f.write(image)

        print(f"stock rootfs: {sq_len} bytes, new rootfs: {len(new_root)} bytes")
        print(f"wrote {args.output} ({total} bytes), CRC32 0x{crc:08x}")
    finally:
        if args.keep_workdir:
            print(f"scratch kept at {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main()
