/**
 * Removes GPS location from a JPEG without re-encoding the image.
 *
 * - EXIF: the GPS IFD is emptied (entry count set to 0, value bytes zeroed) and the
 *   GPSInfo pointer in IFD0 is neutralised. Everything else in EXIF is untouched.
 * - XMP: exif:GPS* attributes/elements are blanked with spaces of the same length,
 *   so no segment lengths change.
 *
 * Always works on a COPY — the caller's bytes (the user's Lightroom export) are never modified.
 */
import { listSegments, openTiff, readIfd } from './jpegMetadata';

const EXIF_HEADER = 'Exif\u0000\u0000';
const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\u0000';
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

function startsWith(bytes: Uint8Array, offset: number, text: string): boolean {
  for (let k = 0; k < text.length; k++) if (bytes[offset + k] !== text.charCodeAt(k)) return false;
  return true;
}

export function stripGps(input: Uint8Array): { bytes: Uint8Array; removed: boolean } {
  const bytes = new Uint8Array(input);            // copy
  let removed = false;

  for (const seg of listSegments(bytes)) {
    if (seg.marker !== 0xe1) continue;

    if (startsWith(bytes, seg.dataOffset, EXIF_HEADER)) {
      const t = openTiff(bytes, seg.dataOffset + EXIF_HEADER.length);
      if (!t) continue;
      const ifd0 = readIfd(t, t.view.getUint32(t.base + 4, t.little));
      const ptr = ifd0.entries.find((e) => e.tag === 0x8825);
      if (!ptr) continue;
      const gpsOffset = t.view.getUint32(ptr.valueOffset, t.little);
      const gps = readIfd(t, gpsOffset);
      for (const e of gps.entries) {
        const size = (TYPE_SIZES[e.type] ?? 1) * e.count;
        bytes.fill(0, e.valueOffset, e.valueOffset + size);   // zero the value (inline or out-of-line)
        bytes.fill(0, e.entryOffset, e.entryOffset + 12);     // zero the entry itself
      }
      const abs = t.base + gpsOffset;
      if (abs + 2 <= bytes.length) t.view.setUint16(abs, 0, t.little);  // GPS IFD now has 0 entries
      // Turn the GPSInfo pointer into a harmless private tag pointing nowhere.
      t.view.setUint16(ptr.entryOffset, 0xffff, t.little);
      t.view.setUint32(ptr.valueOffset, 0, t.little);
      removed = true;
    } else if (startsWith(bytes, seg.dataOffset, XMP_HEADER)) {
      const start = seg.dataOffset + XMP_HEADER.length;
      const end = seg.dataOffset + seg.dataLength;
      const xml = new TextDecoder('latin1').decode(bytes.subarray(start, end));   // 1 char == 1 byte
      const patterns = [
        /\sexif:GPS[A-Za-z]+="[^"]*"/g,
        /<exif:GPS([A-Za-z]+)(?:\s[^>]*)?>[\s\S]*?<\/exif:GPS\1>/g,
        /<exif:GPS[A-Za-z]+\s*\/>/g,
      ];
      for (const re of patterns) {
        let m: RegExpExecArray | null;
        while ((m = re.exec(xml))) {
          bytes.fill(0x20, start + m.index, start + m.index + m[0].length);
          removed = true;
        }
      }
    }
  }
  return { bytes, removed };
}
