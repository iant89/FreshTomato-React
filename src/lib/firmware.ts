/**
 * Client-side checks before a firmware image is sent to the router. The router also
 * checks the image, but a bad upload still costs a reflash, so refuse obvious mistakes here.
 *
 * - extension .trx, .bin or .chk (what the classic Upgrade page accepts)
 * - at least 1 MB (upgrade.c refuses smaller files)
 * - starts with the TRX magic "HDR0" (standard Broadcom TRX header)
 */
export const FIRMWARE_MIN_BYTES = 1024 * 1024;
export const FIRMWARE_MAX_BYTES = 64 * 1024 * 1024;

export async function checkFirmwareFile(file: File): Promise<string | null> {
  if (!/\.(trx|bin|chk)$/i.test(file.name)) return 'The file must end in .trx, .bin or .chk.';
  if (file.size < FIRMWARE_MIN_BYTES) return 'This file is smaller than 1 MB, so it is not a firmware image.';
  if (file.size > FIRMWARE_MAX_BYTES) return 'This file is larger than 64 MB, so it is not a router firmware image.';
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const magic = String.fromCharCode(...head);
  if (magic !== 'HDR0') return 'This file does not start with the TRX header (HDR0). Use the image built for this router.';
  return null;
}
