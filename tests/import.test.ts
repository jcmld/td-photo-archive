/**
 * Import-integrity and duplicate-detection tests (spec §31).
 * Run: npm test   (node --test via tsx; no browser needed)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateRawSync, crc32 } from 'node:zlib';

import { readJpegMetadata, exifDateToIso, listSegments } from '../src/lib/import/jpegMetadata';
import { stripGps } from '../src/lib/import/gpsStrip';
import { sha256Hex } from '../src/lib/import/checksum';
import { listZipEntries } from '../src/lib/import/zip';
import { parseManifest, manifestKey } from '../src/lib/import/manifest';
import { suggestContextFromPath, matchEvents, similarity } from '../src/lib/import/paths';
import { classifyDuplicate, dHashFromGray9x8, hammingHex, type DuplicateSubject } from '../src/lib/import/duplicates';
import { buildPhotoRecord } from '../src/lib/import/record';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

// ---------------------------------------------------------------------------
// Metadata extraction (acceptance test 3)
// ---------------------------------------------------------------------------
test('extracts EXIF capture and camera data', () => {
  const m = readJpegMetadata(fixture('lr_export.jpg'));
  assert.equal(m.isJpeg, true);
  assert.equal(m.width, 600);
  assert.equal(m.height, 400);
  assert.equal(m.exif.make, 'Canon');
  assert.equal(m.exif.model, 'Canon EOS R5');
  assert.equal(m.exif.lensModel, 'RF24-70mm F2.8 L IS USM');
  assert.equal(m.exif.dateTimeOriginal, '2026:04:01 09:15:30');
  assert.equal(m.exif.offsetTimeOriginal, '-07:00');
  assert.equal(m.exif.fNumber, 2.8);
  assert.equal(m.exif.iso, 1600);
  assert.equal(m.exif.exposureTime, '1/125');
  assert.equal(m.exif.focalLength, 35);
});

test('extracts Lightroom XMP: title, caption, keywords, rating, persistent ids, original raw name', () => {
  const { xmp } = readJpegMetadata(fixture('lr_export.jpg'));
  assert.equal(xmp.title, 'Curved LED wall & header');
  assert.equal(xmp.description, 'ROE BP2V2 curve, ground stacked');
  assert.deepEqual(xmp.subject, ['LED', 'ROE', 'load-in']);
  assert.deepEqual(xmp.hierarchicalSubject, ['Departments|LED|Curves']);
  assert.equal(xmp.rating, 4);
  assert.equal(xmp.label, 'Green');
  assert.equal(xmp.originalDocumentId, 'ORIG-ROE-CURVE-0001');
  assert.equal(xmp.instanceId, 'xmp.iid:A1');
  assert.equal(xmp.rawFileName, 'JM_0412.CR3');
});

test('extracts IPTC keywords and UTF-8 caption', () => {
  const { iptc } = readJpegMetadata(fixture('lr_export.jpg'));
  assert.deepEqual(iptc.keywords, ['Video', 'Curved wall']);
  assert.equal(iptc.caption, 'Upstage LED curve — Café test');
  assert.equal(iptc.city, 'Las Vegas');
  assert.equal(iptc.copyright, '© John Morgan');
});

test('detects GPS in EXIF and XMP', () => {
  const m = readJpegMetadata(fixture('lr_export.jpg'));
  assert.equal(m.hasGps, true);
  assert.ok(m.gps);
  assert.ok(Math.abs(m.gps!.latitude - 36.1208) < 0.001);
  assert.ok(m.gps!.longitude < -115);
});

test('a JPEG without metadata is handled', () => {
  const m = readJpegMetadata(fixture('plain.jpg'));
  assert.equal(m.width, 300);
  assert.equal(m.height, 500);
  assert.equal(m.hasGps, false);
  assert.deepEqual(m.xmp.subject, []);
});

test('non-JPEG bytes are rejected, not crashed on', () => {
  const m = readJpegMetadata(new TextEncoder().encode('not a jpeg at all'));
  assert.equal(m.isJpeg, false);
});

test('EXIF date conversion keeps the recorded offset', () => {
  assert.deepEqual(exifDateToIso('2026:04:01 09:15:30', '-07:00', '25'), { iso: '2026-04-01T09:15:30.250-07:00', assumedUtc: false });
  assert.deepEqual(exifDateToIso('2026:04:01 09:15:30'), { iso: '2026-04-01T09:15:30Z', assumedUtc: true });
  assert.deepEqual(exifDateToIso('0000:00:00 00:00:00'), { assumedUtc: false });
});

// ---------------------------------------------------------------------------
// GPS removal never touches the original and keeps the picture intact
// ---------------------------------------------------------------------------
test('GPS stripping removes location, keeps other metadata, and does not modify the source bytes (acceptance test 16)', async () => {
  const original = fixture('lr_export.jpg');
  const before = await sha256Hex(original);
  const { bytes, removed } = stripGps(original);
  assert.equal(removed, true);
  assert.equal(await sha256Hex(original), before, 'source bytes unchanged');
  assert.equal(bytes.length, original.length, 'same length — no re-encode');

  const after = readJpegMetadata(bytes);
  assert.equal(after.hasGps, false);
  assert.equal(after.gps, undefined);
  assert.equal(after.exif.model, 'Canon EOS R5');
  assert.equal(after.exif.dateTimeOriginal, '2026:04:01 09:15:30');
  assert.equal(after.xmp.title, 'Curved LED wall & header');
  assert.deepEqual(after.iptc.keywords, ['Video', 'Curved wall']);

  // compressed image data (from Start Of Scan) is byte-identical
  const sos = (b: Uint8Array) => { const segs = listSegments(b); const last = segs[segs.length - 1]; return last.dataOffset + last.dataLength; };
  assert.deepEqual(bytes.subarray(sos(bytes)), original.subarray(sos(original)));
});

test('GPS stripping on a file without GPS changes nothing', async () => {
  const plain = fixture('plain.jpg');
  const { bytes, removed } = stripGps(plain);
  assert.equal(removed, false);
  assert.equal(await sha256Hex(bytes), await sha256Hex(plain));
});

// ---------------------------------------------------------------------------
// Checksums
// ---------------------------------------------------------------------------
test('checksum is stable and content-based', async () => {
  const a = await sha256Hex(fixture('lr_export.jpg'));
  assert.equal(a, await sha256Hex(fixture('lr_export.jpg')));
  assert.notEqual(a, await sha256Hex(fixture('lr_export_edit.jpg')));
  assert.equal(await sha256Hex(new Uint8Array()), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
});

// ---------------------------------------------------------------------------
// Duplicate detection (acceptance test 10 + spec §25)
// ---------------------------------------------------------------------------
async function subject(name: string, id?: string, phash?: string): Promise<DuplicateSubject> {
  const bytes = fixture(name);
  const m = readJpegMetadata(bytes);
  return {
    id, checksum: await sha256Hex(bytes), lrSourceId: m.xmp.originalDocumentId, lrInstanceId: m.xmp.instanceId,
    originalFilename: m.xmp.rawFileName ?? name, captureRaw: m.exif.dateTimeOriginal, width: m.width, height: m.height, phash,
  };
}

test('identical re-import is an exact duplicate and is skipped', async () => {
  const existing = await subject('lr_export.jpg', 'p1');
  const d = classifyDuplicate(await subject('lr_export.jpg'), [existing]);
  assert.equal(d.kind, 'exact_duplicate');
  assert.equal(d.action, 'skip');
  assert.equal(d.matchedId, 'p1');
});

test('a re-edited Lightroom export updates the existing record', async () => {
  const d = classifyDuplicate(await subject('lr_export_edit.jpg'), [await subject('lr_export.jpg', 'p1')]);
  assert.equal(d.kind, 'updated_edit');
  assert.equal(d.action, 'update_existing');
  assert.equal(d.needsReview, false);
});

test('a different crop of the same source is flagged for review', async () => {
  const d = classifyDuplicate(await subject('lr_export_crop.jpg'), [await subject('lr_export.jpg', 'p1')]);
  assert.equal(d.kind, 'alternate_crop');
  assert.equal(d.needsReview, true);
});

test('two archive photos sharing a source id means virtual copies', async () => {
  const a = await subject('lr_export.jpg', 'p1');
  const b = { ...(await subject('lr_export_crop.jpg', 'p2')) };
  const d = classifyDuplicate(await subject('lr_export_edit.jpg'), [a, b]);
  assert.equal(d.kind, 'virtual_copy');
  assert.equal(d.action, 'ask');
});

test('matching filename alone is NOT treated as a duplicate', () => {
  const existing: DuplicateSubject = { id: 'p1', checksum: 'x'.repeat(64), originalFilename: 'IMG_0001.JPG', captureRaw: '2019:01:01 10:00:00' };
  const incoming: DuplicateSubject = { checksum: 'y'.repeat(64), originalFilename: 'IMG_0001.JPG', captureRaw: '2024:06:01 12:00:00' };
  const d = classifyDuplicate(incoming, [existing]);
  assert.equal(d.kind, 'independent');
  assert.equal(d.action, 'create');
});

test('filename + capture time + same picture = updated export; different picture = review', () => {
  const existing: DuplicateSubject = { id: 'p1', checksum: 'x'.repeat(64), originalFilename: 'IMG_0001.JPG', captureRaw: '2024:06:01 12:00:00', phash: 'ffff0000ffff0000', width: 300, height: 200 };
  const same = classifyDuplicate({ checksum: 'y'.repeat(64), originalFilename: 'img_0001.jpg', captureRaw: '2024:06:01 12:00:00', phash: 'ffff0000ffff0001', width: 600, height: 400 }, [existing]);
  assert.equal(same.kind, 'updated_edit');
  assert.equal(same.needsReview, false);
  const burst = classifyDuplicate({ checksum: 'z'.repeat(64), originalFilename: 'IMG_0001.JPG', captureRaw: '2024:06:01 12:00:00', phash: '0000ffff0000ffff', width: 600, height: 400 }, [existing]);
  assert.equal(burst.needsReview, true);
});

test('perceptually similar photo is imported but flagged', () => {
  const existing: DuplicateSubject = { id: 'p1', checksum: 'x'.repeat(64), originalFilename: 'A.JPG', phash: 'ffff0000ffff0000' };
  const d = classifyDuplicate({ checksum: 'y'.repeat(64), originalFilename: 'B.JPG', phash: 'ffff0000ffff00ff' }, [existing]);
  assert.equal(d.kind, 'similar');
  assert.equal(d.action, 'create');
  assert.equal(d.needsReview, true);
});

test('dHash and Hamming distance', () => {
  const ramp = Array.from({ length: 72 }, (_, i) => (i % 9) * 20);       // increasing left->right: all bits 0
  const reverse = Array.from({ length: 72 }, (_, i) => 200 - (i % 9) * 20); // decreasing: all bits 1
  assert.equal(dHashFromGray9x8(ramp), '0000000000000000');
  assert.equal(dHashFromGray9x8(reverse), 'ffffffffffffffff');
  assert.equal(hammingHex('0000000000000000', 'ffffffffffffffff'), 64);
  assert.equal(hammingHex('00000000000000f0', '0000000000000000'), 4);
  assert.equal(hammingHex(null, 'ff'), Infinity);
});

// ---------------------------------------------------------------------------
// Photo record mapping
// ---------------------------------------------------------------------------
test('photo record keeps EXIF camera separate, drops GPS by default, preserves filenames', async () => {
  const bytes = fixture('lr_export.jpg');
  const m = readJpegMetadata(bytes);
  const rec = buildPhotoRecord({ metadata: m, exportedFilename: 'JM_0412.jpg', relativePath: '2026/Summit/GS/JM_0412.jpg', checksum: await sha256Hex(bytes), fileSize: bytes.length, retainGps: false });
  assert.equal(rec.original_filename, 'JM_0412.CR3');
  assert.equal(rec.exported_filename, 'JM_0412.jpg');
  assert.equal(rec.relative_path, '2026/Summit/GS/JM_0412.jpg');
  assert.equal(rec.exif_camera_model, 'Canon EOS R5');
  assert.equal(rec.capture_at, '2026-04-01T09:15:30.250-07:00');
  assert.equal(rec.lr_rating, 4);
  assert.deepEqual(rec.lr_keywords.sort(), ['Curved wall', 'Departments|LED|Curves', 'LED', 'ROE', 'Video', 'load-in'].sort());
  assert.equal(rec.had_gps, true);
  assert.equal(rec.gps_retained, false);
  assert.equal(JSON.stringify(rec.metadata).includes('115.'), false, 'no GPS coordinates stored');
  assert.equal(rec.lr_source_id, 'ORIG-ROE-CURVE-0001');
});

// ---------------------------------------------------------------------------
// ZIP archives preserve folder structure
// ---------------------------------------------------------------------------
function makeZip(files: { path: string; data: Uint8Array; deflate?: boolean }[]): Uint8Array {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.path, 'utf8');
    const body = f.deflate ? deflateRawSync(f.data) : Buffer.from(f.data);
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(f.deflate ? 8 : 0, 8); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(f.data.length, 22); local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, body);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(f.deflate ? 8 : 0, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(body.length, 20);
    cd.writeUInt32LE(f.data.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
    central.push(cd, name);
    offset += 30 + name.length + body.length;
  }
  const cdBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, cdBuf, end]));
}

test('ZIP import reads stored and deflated JPEGs with their folders', async () => {
  const jpg = fixture('lr_export.jpg');
  const zip = makeZip([
    { path: '2026/Partner Summit 2026/General Session/JM_0412.jpg', data: jpg, deflate: true },
    { path: '2026/Partner Summit 2026/Breakout A/plain.jpg', data: fixture('plain.jpg') },
    { path: '__MACOSX/._JM_0412.jpg', data: new Uint8Array([1, 2, 3]) },
    { path: '../escape.jpg', data: new Uint8Array([1]) },
  ]);
  const entries = listZipEntries(zip);
  assert.deepEqual(entries.map((e) => e.path), ['2026/Partner Summit 2026/General Session/JM_0412.jpg', '2026/Partner Summit 2026/Breakout A/plain.jpg']);
  const out = await entries[0].read();
  assert.equal(await sha256Hex(out), await sha256Hex(jpg), 'decompressed bytes identical');
});

// ---------------------------------------------------------------------------
// Manifests and folder context
// ---------------------------------------------------------------------------
test('CSV manifest with quotes and list columns', () => {
  const csv = 'Filename,Caption,Keywords,Rating,Departments\n"JM_0412.jpg","Curve, upstage",LED;ROE,5,LED|Video Control\nplain.jpg,,,,\n';
  const { rows, errors } = parseManifest(csv, 'csv');
  assert.deepEqual(errors, []);
  const r = rows.get(manifestKey('JM_0412.JPG'))!;
  assert.equal(r.caption, 'Curve, upstage');
  assert.deepEqual(r.keywords, ['LED', 'ROE']);
  assert.equal(r.rating, 5);
  assert.deepEqual(r.departments, ['LED', 'Video Control']);
});

test('JSON manifest and bad JSON', () => {
  const ok = parseManifest(JSON.stringify({ photos: [{ filename: 'a.jpg', notes: 'n' }] }), 'json');
  assert.equal(ok.rows.get('a')!.notes, 'n');
  const bad = parseManifest('{nope', 'json');
  assert.equal(bad.rows.size, 0);
  assert.equal(bad.errors.length, 1);
});

test('folder structure suggests year, event and space; existing events are matched', () => {
  const ctx = suggestContextFromPath('2026/Google Next 2026/General Session/IMG_1.jpg');
  assert.equal(ctx.year, 2026);
  assert.equal(ctx.eventFolder, 'Google Next 2026');
  assert.equal(ctx.spaceFolder, 'General Session');

  const events = [
    { id: 'e24', name: 'Google Next 2024', edition_year: 2024 },
    { id: 'e26', name: 'Google Cloud Next 2026', edition_year: 2026 },
    { id: 'x', name: 'Honeywell GS', edition_year: 2026 },
  ];
  const m = matchEvents(ctx.eventFolder, ctx.year, events);
  assert.equal(m[0].event.id, 'e26');
  assert.ok(!m.some((x) => x.event.id === 'x'));
  assert.ok(similarity('General_Session', 'general session') > 0.95);
});

// ---------------------------------------------------------------------------
// Pipeline helpers and search terms (JS mirror of the SQL search_terms())
// ---------------------------------------------------------------------------
import { normalisePhase, guessSpaceType } from '../src/lib/import/pipeline';
import { searchTerms, matchReasons } from '../src/lib/search/terms';
import { suggestDepartmentsFromKeywords } from '../src/lib/import/record';

test('phase names from manifests and folders are normalised', () => {
  assert.equal(normalisePhase('Load-In'), 'load_in');
  assert.equal(normalisePhase('show day'), 'show_days');
  assert.equal(normalisePhase('Rehearsal'), 'rehearsals');
  assert.equal(normalisePhase('lunch'), null);
});

test('production space types are guessed from folder names', () => {
  assert.equal(guessSpaceType('General Session'), 'general_session');
  assert.equal(guessSpaceType('GS'), 'general_session');
  assert.equal(guessSpaceType('Breakout 3'), 'breakout');
  assert.equal(guessSpaceType('Expo Hall D'), 'exhibition_hall');
  assert.equal(guessSpaceType('Back of House'), 'backstage');
  assert.equal(guessSpaceType('Lando 4301'), 'custom');
});

test('natural-language queries reduce to search terms (same rules as the database)', () => {
  assert.deepEqual(searchTerms('Show me curved ROE LED walls'), { required: ['curved', 'roe', 'led', 'wall'], soft: [] });
  assert.deepEqual(searchTerms('Show me broadcast camera setups'), { required: ['broadcast', 'camera'], soft: ['setup'] });
  assert.deepEqual(searchTerms('setups'), { required: ['setup'], soft: [] });
  assert.deepEqual(searchTerms('Find equipment installations at the Venetian'), { required: ['equipment', 'venetian'], soft: ['installation'] });
  assert.deepEqual(searchTerms('Google Next 2026').required, ['google', 'next', '2026']);
});

test('match reasons name the field that matched', () => {
  const r = matchReasons({ Equipment: 'ROE Visual BP2V2', Department: 'LED Curves', Caption: 'upstage' }, ['roe', 'led']);
  assert.deepEqual(r.reasons, ['Department matched "led"', 'Equipment matched "roe"']);
  assert.ok(r.score > 0);
});

test('Lightroom keywords suggest departments only when unambiguous', () => {
  const depts = [
    { id: 'cam', name: 'Cameras', parent_id: null }, { id: 'cam-l', name: 'Lenses', parent_id: 'cam' },
    { id: 'proj', name: 'Projection', parent_id: null }, { id: 'proj-l', name: 'Lenses', parent_id: 'proj' },
    { id: 'led', name: 'LED', parent_id: null }, { id: 'led-c', name: 'Curves', parent_id: 'led' },
  ];
  assert.deepEqual(suggestDepartmentsFromKeywords(['Departments|LED|Curves'], depts), ['led-c']);
  assert.deepEqual(suggestDepartmentsFromKeywords(['Lenses'], depts), [], '"Lenses" alone is ambiguous');
  assert.deepEqual(suggestDepartmentsFromKeywords(['Projection', 'Lenses'], depts), ['proj-l']);
  assert.deepEqual(suggestDepartmentsFromKeywords(['LED'], depts), ['led']);
});
