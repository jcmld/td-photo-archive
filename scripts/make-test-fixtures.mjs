// Regenerates tests/fixtures/*.jpg. Developer-only; needs `sharp` (npm i -D sharp).
// The generated files are committed so the test suite does not need sharp.
import sharp from 'sharp';
import { writeFileSync, mkdirSync } from 'node:fs';

const out = new URL('../tests/fixtures/', import.meta.url);
mkdirSync(out, { recursive: true });

const xmp = (instance) => `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
    xmlns:dc="http://purl.org/dc/elements/1.1/"
    xmlns:lr="http://ns.adobe.com/lightroom/1.0/"
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    xmlns:exif="http://ns.adobe.com/exif/1.0/"
    xmp:Rating="4"
    xmp:Label="Green"
    xmpMM:DocumentID="xmp.did:1111"
    xmpMM:OriginalDocumentID="ORIG-ROE-CURVE-0001"
    xmpMM:InstanceID="${instance}"
    crs:RawFileName="JM_0412.CR3"
    exif:GPSLatitude="36,07.25N"
    exif:GPSLongitude="115,10.10W">
   <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Curved LED wall &amp; header</rdf:li></rdf:Alt></dc:title>
   <dc:description><rdf:Alt><rdf:li xml:lang="x-default">ROE BP2V2 curve, ground stacked</rdf:li></rdf:Alt></dc:description>
   <dc:subject><rdf:Bag><rdf:li>LED</rdf:li><rdf:li>ROE</rdf:li><rdf:li>load-in</rdf:li></rdf:Bag></dc:subject>
   <lr:hierarchicalSubject><rdf:Bag><rdf:li>Departments|LED|Curves</rdf:li></rdf:Bag></lr:hierarchicalSubject>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

const exif = {
  IFD0: { Make: 'Canon', Model: 'Canon EOS R5', Software: 'Adobe Photoshop Lightroom Classic 14.0', Copyright: 'John Morgan' },
  IFD2: {
    DateTimeOriginal: '2026:04:01 09:15:30', OffsetTimeOriginal: '-07:00', SubSecTimeOriginal: '25',
    LensModel: 'RF24-70mm F2.8 L IS USM', FNumber: '28/10', ISOSpeedRatings: '1600', ExposureTime: '1/125', FocalLength: '35/1',
  },
  IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '36/1 7/1 15/1', GPSLongitudeRef: 'W', GPSLongitude: '115/1 10/1 6/1' },
};

// IPTC-IIM in a Photoshop APP13 segment (UTF-8 declared).
function iptcSegment() {
  const ds = (rec, n, s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([Buffer.from([0x1c, rec, n, b.length >> 8, b.length & 255]), b]); };
  const iim = Buffer.concat([
    Buffer.concat([Buffer.from([0x1c, 1, 90, 0, 3]), Buffer.from([0x1b, 0x25, 0x47])]),
    ds(2, 5, 'GS curve'), ds(2, 25, 'Video'), ds(2, 25, 'Curved wall'), ds(2, 120, 'Upstage LED curve — Café test'),
    ds(2, 90, 'Las Vegas'), ds(2, 116, '© John Morgan'),
  ]);
  const pad = iim.length % 2 ? Buffer.from([0]) : Buffer.alloc(0);
  const res = Buffer.concat([Buffer.from('8BIM'), Buffer.from([0x04, 0x04, 0, 0]), Buffer.from([iim.length >>> 24, (iim.length >> 16) & 255, (iim.length >> 8) & 255, iim.length & 255]), iim, pad]);
  const payload = Buffer.concat([Buffer.from('Photoshop 3.0\0'), res]);
  const len = payload.length + 2;
  return Buffer.concat([Buffer.from([0xff, 0xed, len >> 8, len & 255]), payload]);
}
const withIptc = (jpg) => Buffer.concat([jpg.subarray(0, 2), iptcSegment(), jpg.subarray(2)]);

const base = sharp({ create: { width: 600, height: 400, channels: 3, background: { r: 40, g: 40, b: 40 } } })
  .composite([{ input: Buffer.from('<svg width="600" height="400"><rect x="50" y="80" width="500" height="180" fill="#d4af37"/><circle cx="300" cy="330" r="40" fill="#fff"/></svg>') }]);

const a = await base.clone().jpeg({ quality: 80 }).withExif(exif).withXmp(xmp('xmp.iid:A1')).toBuffer();
writeFileSync(new URL('lr_export.jpg', out), withIptc(a));

// Same Lightroom photo, re-edited (slightly brighter) — "updated edit"
const b = await sharp(await base.clone().png().toBuffer()).modulate({ brightness: 1.08 }).jpeg({ quality: 80 }).withExif(exif).withXmp(xmp('xmp.iid:A2')).toBuffer();
writeFileSync(new URL('lr_export_edit.jpg', out), b);

// Same Lightroom photo, square crop — "alternate crop"
const c = await sharp(await base.clone().png().toBuffer()).extract({ left: 100, top: 0, width: 400, height: 400 }).jpeg({ quality: 80 }).withExif(exif).withXmp(xmp('xmp.iid:A3')).toBuffer();
writeFileSync(new URL('lr_export_crop.jpg', out), c);

// Unrelated photo, no metadata
const d = await sharp({ create: { width: 300, height: 500, channels: 3, background: { r: 10, g: 60, b: 120 } } }).jpeg().toBuffer();
writeFileSync(new URL('plain.jpg', out), d);

console.log('fixtures written');
