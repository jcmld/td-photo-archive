/**
 * Minimal ZIP reader (stored + deflate) using the platform DecompressionStream.
 * Reads the central directory, so folder structure inside the archive is preserved.
 * ZIP64 archives (> 4 GB or > 65,535 entries) are rejected with a clear message.
 */

export interface ZipEntry {
  path: string;
  size: number;
  read(): Promise<Uint8Array>;
}

export class ZipError extends Error {}

export function listZipEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Find End Of Central Directory (scan back over a possible comment).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('Not a ZIP archive (no end-of-directory record found).');
  const total = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (total === 0xffff || cdOffset === 0xffffffff) {
    throw new ZipError('This ZIP uses the ZIP64 format (very large archive). Unzip it and import the folder instead.');
  }

  const dec = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new ZipError('Corrupt ZIP central directory.');
    const method = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    const path = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (path.endsWith('/')) continue;                         // directory
    if (path.startsWith('__MACOSX/') || path.split('/').some((s) => s.startsWith('.'))) continue;
    if (path.includes('..')) continue;                        // never trust path traversal

    entries.push({
      path,
      size,
      read: async () => {
        if (view.getUint32(localOffset, true) !== 0x04034b50) throw new ZipError(`Corrupt entry ${path}`);
        const ln = view.getUint16(localOffset + 26, true);
        const le = view.getUint16(localOffset + 28, true);
        const start = localOffset + 30 + ln + le;
        const raw = bytes.subarray(start, start + compSize);
        if (method === 0) return raw.slice();
        if (method === 8) return inflateRaw(raw);
        throw new ZipError(`Unsupported compression method ${method} for ${path}`);
      },
    });
  }
  return entries;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
