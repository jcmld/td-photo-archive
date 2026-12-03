/**
 * Reads EXIF, XMP and IPTC metadata from JPEG bytes without any dependencies.
 * Works in the browser and in Node (tests). Never modifies the input.
 *
 * Only what TD Photo Archive needs is decoded; everything else is ignored.
 */

export interface ExifData {
  make?: string;
  model?: string;
  lensMake?: string;
  lensModel?: string;
  focalLength?: number;
  fNumber?: number;
  exposureTime?: string;
  iso?: number;
  dateTimeOriginal?: string;      // raw "YYYY:MM:DD HH:MM:SS"
  offsetTimeOriginal?: string;    // "+02:00"
  subSecTimeOriginal?: string;
  software?: string;
  artist?: string;
  copyright?: string;
  imageDescription?: string;
  orientation?: number;
}

export interface XmpData {
  title?: string;
  description?: string;
  subject: string[];               // flat keywords
  hierarchicalSubject: string[];   // Lightroom "A|B|C"
  rating?: number;
  label?: string;
  creator?: string;
  rights?: string;
  createDate?: string;
  documentId?: string;
  originalDocumentId?: string;
  instanceId?: string;
  rawFileName?: string;            // crs:RawFileName — original file Lightroom exported from
  preservedFileName?: string;
  city?: string;
  state?: string;
  country?: string;
  location?: string;
  hasGps: boolean;
}

export interface IptcData {
  objectName?: string;
  caption?: string;
  keywords: string[];
  byline?: string;
  copyright?: string;
  headline?: string;
  city?: string;
  sublocation?: string;
  state?: string;
  country?: string;
}

export interface JpegMetadata {
  isJpeg: boolean;
  width?: number;
  height?: number;
  exif: ExifData;
  xmp: XmpData;
  iptc: IptcData;
  hasGps: boolean;
  gps?: { latitude: number; longitude: number };
}

const XMP_HEADER = 'http://ns.adobe.com/xap/1.0/\u0000';
const EXIF_HEADER = 'Exif\u0000\u0000';
const PHOTOSHOP_HEADER = 'Photoshop 3.0\u0000';

const utf8 = new TextDecoder('utf-8', { fatal: false });
const latin1 = new TextDecoder('latin1');

export interface JpegSegment {
  marker: number;
  /** offset of the 0xFF marker byte */
  offset: number;
  /** offset of the first payload byte (after the 2 length bytes) */
  dataOffset: number;
  /** payload length (excluding the 2 length bytes) */
  dataLength: number;
}

/** Lists APPn/SOF segments up to the start of scan. */
export function listSegments(bytes: Uint8Array): JpegSegment[] {
  const segs: JpegSegment[] = [];
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return segs;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) break;
    let marker = bytes[i + 1];
    while (marker === 0xff && i + 2 < bytes.length) {  // fill bytes
      i++;
      marker = bytes[i + 1];
    }
    if (marker === 0xd9 || marker === 0xda) break;       // EOI / SOS
    if (marker >= 0xd0 && marker <= 0xd7) { i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (len < 2 || i + 2 + len > bytes.length) break;
    segs.push({ marker, offset: i, dataOffset: i + 4, dataLength: len - 2 });
    i += 2 + len;
  }
  return segs;
}

function startsWith(bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false;
  for (let k = 0; k < text.length; k++) if (bytes[offset + k] !== text.charCodeAt(k)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// TIFF / EXIF
// ---------------------------------------------------------------------------
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

export interface TiffView {
  view: DataView;
  base: number;     // absolute offset of the TIFF header in the file
  little: boolean;
}

export interface IfdEntry {
  tag: number;
  type: number;
  count: number;
  /** absolute file offset where the value bytes live */
  valueOffset: number;
  /** absolute file offset of this 12-byte entry */
  entryOffset: number;
}

export function openTiff(bytes: Uint8Array, base: number): TiffView | null {
  if (base + 8 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = view.getUint16(base);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return null;
  if (view.getUint16(base + 2, little) !== 42) return null;
  return { view, base, little };
}

export function readIfd(t: TiffView, ifdOffset: number): { entries: IfdEntry[]; next: number } {
  const { view, base, little } = t;
  const abs = base + ifdOffset;
  if (ifdOffset <= 0 || abs + 2 > view.byteLength) return { entries: [], next: 0 };
  const count = view.getUint16(abs, little);
  const entries: IfdEntry[] = [];
  for (let k = 0; k < count; k++) {
    const e = abs + 2 + k * 12;
    if (e + 12 > view.byteLength) break;
    const tag = view.getUint16(e, little);
    const type = view.getUint16(e + 2, little);
    const cnt = view.getUint32(e + 4, little);
    const size = (TYPE_SIZES[type] ?? 1) * cnt;
    const valueOffset = size <= 4 ? e + 8 : base + view.getUint32(e + 8, little);
    if (valueOffset + size > view.byteLength) continue;
    entries.push({ tag, type, count: cnt, valueOffset, entryOffset: e });
  }
  const nextPos = abs + 2 + count * 12;
  const next = nextPos + 4 <= view.byteLength ? view.getUint32(nextPos, little) : 0;
  return { entries, next };
}

function readValue(t: TiffView, e: IfdEntry): string | number | number[] | undefined {
  const { view, little } = t;
  const o = e.valueOffset;
  switch (e.type) {
    case 2: {
      const raw = new Uint8Array(view.buffer, view.byteOffset + o, e.count);
      const end = raw.indexOf(0);
      return utf8.decode(end >= 0 ? raw.subarray(0, end) : raw).trim();
    }
    case 3: return e.count === 1 ? view.getUint16(o, little) : Array.from({ length: e.count }, (_, k) => view.getUint16(o + 2 * k, little));
    case 4: return e.count === 1 ? view.getUint32(o, little) : Array.from({ length: e.count }, (_, k) => view.getUint32(o + 4 * k, little));
    case 5:
    case 10: {
      const vals: number[] = [];
      for (let k = 0; k < e.count; k++) {
        const num = e.type === 5 ? view.getUint32(o + 8 * k, little) : view.getInt32(o + 8 * k, little);
        const den = e.type === 5 ? view.getUint32(o + 8 * k + 4, little) : view.getInt32(o + 8 * k + 4, little);
        vals.push(den === 0 ? 0 : num / den);
      }
      return e.count === 1 ? vals[0] : vals;
    }
    case 7: case 1: return e.count === 1 ? view.getUint8(o) : undefined;
    default: return undefined;
  }
}

function rationalString(t: TiffView, e: IfdEntry): string | undefined {
  if (e.type !== 5) return undefined;
  const num = t.view.getUint32(e.valueOffset, t.little);
  const den = t.view.getUint32(e.valueOffset + 4, t.little);
  if (!den) return undefined;
  if (num >= den) return String(Math.round((num / den) * 10) / 10);
  return num === 1 ? `1/${den}` : `1/${Math.round(den / num)}`;
}

function dmsToDecimal(v: unknown, ref: unknown): number | undefined {
  if (!Array.isArray(v) || v.length < 3) return undefined;
  const dec = v[0] + v[1] / 60 + v[2] / 3600;
  return ref === 'S' || ref === 'W' ? -dec : dec;
}

interface ExifResult { exif: ExifData; hasGps: boolean; gps?: { latitude: number; longitude: number }; width?: number; height?: number }

function parseExif(bytes: Uint8Array, seg: JpegSegment): ExifResult {
  const out: ExifResult = { exif: {}, hasGps: false };
  const t = openTiff(bytes, seg.dataOffset + EXIF_HEADER.length);
  if (!t) return out;
  const first = t.view.getUint32(t.base + 4, t.little);
  const ifd0 = readIfd(t, first);
  let exifPtr = 0;
  let gpsPtr = 0;
  const str = (e: IfdEntry) => { const v = readValue(t, e); return typeof v === 'string' && v ? v : undefined; };
  for (const e of ifd0.entries) {
    switch (e.tag) {
      case 0x010f: out.exif.make = str(e); break;
      case 0x0110: out.exif.model = str(e); break;
      case 0x010e: out.exif.imageDescription = str(e); break;
      case 0x0112: out.exif.orientation = readValue(t, e) as number; break;
      case 0x0131: out.exif.software = str(e); break;
      case 0x013b: out.exif.artist = str(e); break;
      case 0x8298: out.exif.copyright = str(e); break;
      case 0x8769: exifPtr = readValue(t, e) as number; break;
      case 0x8825: gpsPtr = readValue(t, e) as number; break;
    }
  }
  if (exifPtr) {
    for (const e of readIfd(t, exifPtr).entries) {
      switch (e.tag) {
        case 0x9003: out.exif.dateTimeOriginal = str(e); break;
        case 0x9011: out.exif.offsetTimeOriginal = str(e); break;
        case 0x9291: out.exif.subSecTimeOriginal = str(e); break;
        case 0x829a: out.exif.exposureTime = rationalString(t, e); break;
        case 0x829d: out.exif.fNumber = round(readValue(t, e) as number, 1); break;
        case 0x8827: { const v = readValue(t, e); out.exif.iso = Array.isArray(v) ? v[0] : (v as number); break; }
        case 0x920a: out.exif.focalLength = round(readValue(t, e) as number, 1); break;
        case 0xa433: out.exif.lensMake = str(e); break;
        case 0xa434: out.exif.lensModel = str(e); break;
        case 0xa002: out.width = readValue(t, e) as number; break;
        case 0xa003: out.height = readValue(t, e) as number; break;
      }
    }
  }
  if (gpsPtr) {
    const gps = readIfd(t, gpsPtr).entries;
    out.hasGps = gps.length > 0;
    const get = (tag: number) => { const e = gps.find((x) => x.tag === tag); return e ? readValue(t, e) : undefined; };
    const lat = dmsToDecimal(get(2), get(1));
    const lon = dmsToDecimal(get(4), get(3));
    if (lat !== undefined && lon !== undefined) out.gps = { latitude: lat, longitude: lon };
  }
  return out;
}

function round(n: number | undefined, d: number) {
  if (typeof n !== 'number' || !isFinite(n)) return undefined;
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

// ---------------------------------------------------------------------------
// XMP (regex-based: works without DOMParser)
// ---------------------------------------------------------------------------
export function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function escapeRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function xmpSimple(xml: string, name: string): string | undefined {
  const attr = new RegExp(`\\s${escapeRe(name)}="([^"]*)"`).exec(xml);
  if (attr) return decodeXmlEntities(attr[1]).trim() || undefined;
  const el = new RegExp(`<${escapeRe(name)}(?:\\s[^>]*)?>([^<]*)</${escapeRe(name)}>`).exec(xml);
  if (el) return decodeXmlEntities(el[1]).trim() || undefined;
  return undefined;
}

function xmpList(xml: string, name: string): string[] {
  const block = new RegExp(`<${escapeRe(name)}(?:\\s[^>]*)?>([\\s\\S]*?)</${escapeRe(name)}>`).exec(xml);
  if (!block) return [];
  const items: string[] = [];
  const li = /<rdf:li(?:\s[^>]*)?>([\s\S]*?)<\/rdf:li>/g;
  let m: RegExpExecArray | null;
  while ((m = li.exec(block[1]))) {
    const v = decodeXmlEntities(m[1]).trim();
    if (v) items.push(v);
  }
  return items;
}

function xmpLangAlt(xml: string, name: string): string | undefined {
  const items = xmpList(xml, name);
  return items[0];
}

export function parseXmp(xml: string): XmpData {
  const rating = xmpSimple(xml, 'xmp:Rating');
  return {
    title: xmpLangAlt(xml, 'dc:title'),
    description: xmpLangAlt(xml, 'dc:description'),
    subject: xmpList(xml, 'dc:subject'),
    hierarchicalSubject: xmpList(xml, 'lr:hierarchicalSubject'),
    rating: rating !== undefined && rating !== '' && !isNaN(Number(rating)) ? Number(rating) : undefined,
    label: xmpSimple(xml, 'xmp:Label'),
    creator: xmpList(xml, 'dc:creator')[0],
    rights: xmpLangAlt(xml, 'dc:rights'),
    createDate: xmpSimple(xml, 'xmp:CreateDate'),
    documentId: xmpSimple(xml, 'xmpMM:DocumentID'),
    originalDocumentId: xmpSimple(xml, 'xmpMM:OriginalDocumentID'),
    instanceId: xmpSimple(xml, 'xmpMM:InstanceID'),
    rawFileName: xmpSimple(xml, 'crs:RawFileName'),
    preservedFileName: xmpSimple(xml, 'xmpMM:PreservedFileName'),
    city: xmpSimple(xml, 'photoshop:City'),
    state: xmpSimple(xml, 'photoshop:State'),
    country: xmpSimple(xml, 'photoshop:Country'),
    location: xmpSimple(xml, 'Iptc4xmpCore:Location'),
    hasGps: /exif:GPS(Latitude|Longitude)/.test(xml),
  };
}

// ---------------------------------------------------------------------------
// IPTC-IIM inside Photoshop APP13
// ---------------------------------------------------------------------------
function parseIptc(bytes: Uint8Array, seg: JpegSegment): IptcData {
  const out: IptcData = { keywords: [] };
  const end = seg.dataOffset + seg.dataLength;
  let i = seg.dataOffset + PHOTOSHOP_HEADER.length;
  while (i + 12 <= end) {
    if (!startsWith(bytes, i, '8BIM')) break;
    const id = (bytes[i + 4] << 8) | bytes[i + 5];
    const nameLen = bytes[i + 6];
    let p = i + 7 + nameLen;
    if ((nameLen + 1) % 2 === 1) p++;            // pascal string padded to even length
    const size = (bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3];
    p += 4;
    if (size < 0 || p + size > end) break;
    if (id === 0x0404) readIim(bytes, p, p + size, out);
    i = p + size + (size % 2);
  }
  return out;
}

function readIim(bytes: Uint8Array, start: number, end: number, out: IptcData) {
  let i = start;
  let isUtf8 = true;
  const decode = (b: Uint8Array) => (isUtf8 ? utf8 : latin1).decode(b).trim();
  while (i + 5 <= end && bytes[i] === 0x1c) {
    const record = bytes[i + 1];
    const ds = bytes[i + 2];
    const len = (bytes[i + 3] << 8) | bytes[i + 4];
    const v = bytes.subarray(i + 5, i + 5 + len);
    i += 5 + len;
    if (record === 1 && ds === 90) isUtf8 = v.length >= 3 && v[0] === 0x1b && v[1] === 0x25 && v[2] === 0x47;
    if (record !== 2) continue;
    const s = decode(v);
    switch (ds) {
      case 5: out.objectName = s; break;
      case 25: if (s) out.keywords.push(s); break;
      case 80: out.byline = s; break;
      case 90: out.city = s; break;
      case 92: out.sublocation = s; break;
      case 95: out.state = s; break;
      case 101: out.country = s; break;
      case 105: out.headline = s; break;
      case 116: out.copyright = s; break;
      case 120: out.caption = s; break;
    }
  }
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------
export function readJpegMetadata(bytes: Uint8Array): JpegMetadata {
  const result: JpegMetadata = {
    isJpeg: bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8,
    exif: {},
    xmp: { subject: [], hierarchicalSubject: [], hasGps: false },
    iptc: { keywords: [] },
    hasGps: false,
  };
  if (!result.isJpeg) return result;

  for (const seg of listSegments(bytes)) {
    if (seg.marker === 0xe1 && startsWith(bytes, seg.dataOffset, EXIF_HEADER)) {
      const ex = parseExif(bytes, seg);
      result.exif = { ...result.exif, ...stripUndefined(ex.exif) };
      result.hasGps ||= ex.hasGps;
      if (ex.gps) result.gps = ex.gps;
      result.width ??= ex.width;
      result.height ??= ex.height;
    } else if (seg.marker === 0xe1 && startsWith(bytes, seg.dataOffset, XMP_HEADER)) {
      const xml = utf8.decode(bytes.subarray(seg.dataOffset + XMP_HEADER.length, seg.dataOffset + seg.dataLength));
      result.xmp = parseXmp(xml);
      result.hasGps ||= result.xmp.hasGps;
    } else if (seg.marker === 0xed && startsWith(bytes, seg.dataOffset, PHOTOSHOP_HEADER)) {
      result.iptc = parseIptc(bytes, seg);
    } else if (isSof(seg.marker) && seg.dataLength >= 5) {
      // SOF: precision(1) height(2) width(2) — authoritative pixel size
      result.height = (bytes[seg.dataOffset + 1] << 8) | bytes[seg.dataOffset + 2];
      result.width = (bytes[seg.dataOffset + 3] << 8) | bytes[seg.dataOffset + 4];
    }
  }
  return result;
}

function isSof(m: number) {
  return m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as Partial<T>;
}

/**
 * Converts an EXIF date ("2026:04:01 09:15:00") plus optional offset into an ISO string.
 * Without an offset the time is treated as UTC and flagged so the UI can say so.
 */
export function exifDateToIso(raw?: string, offset?: string, subSec?: string): { iso?: string; assumedUtc: boolean } {
  if (!raw) return { assumedUtc: false };
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!m) return { assumedUtc: false };
  const [, y, mo, d, h, mi, s] = m;
  if (y === '0000') return { assumedUtc: false };
  const ms = subSec ? `.${subSec.replace(/\D/g, '').padEnd(3, '0').slice(0, 3)}` : '';
  const off = offset && /^[+-]\d{2}:\d{2}$/.test(offset) ? offset : null;
  return { iso: `${y}-${mo}-${d}T${h}:${mi}:${s}${ms}${off ?? 'Z'}`, assumedUtc: !off };
}
