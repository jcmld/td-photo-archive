/**
 * Maps extracted file metadata to a photos-table row.
 * The camera that TOOK the picture goes to exif_* columns only; equipment visible
 * in the picture is never inferred from EXIF.
 */
import { exifDateToIso, type JpegMetadata } from './jpegMetadata';

export interface PhotoRecordInput {
  metadata: JpegMetadata;
  exportedFilename: string;
  relativePath?: string;
  checksum: string;
  fileSize: number;
  retainGps: boolean;
  perceptualHash?: string;
  sourceCatalogId?: string;
}

export interface PhotoRecord {
  original_filename: string;
  exported_filename: string;
  relative_path: string | null;
  checksum_sha256: string;
  perceptual_hash: string | null;
  source_catalog_id: string | null;
  lr_source_id: string | null;
  lr_instance_id: string | null;
  capture_at: string | null;
  capture_at_raw: string | null;
  exif_camera_make: string | null;
  exif_camera_model: string | null;
  exif_lens_model: string | null;
  exif_focal_length_mm: number | null;
  exif_aperture: number | null;
  exif_exposure_time: string | null;
  exif_iso: number | null;
  metadata: Record<string, unknown>;
  lr_keywords: string[];
  lr_rating: number | null;
  lr_label: string | null;
  lr_title: string | null;
  lr_caption: string | null;
  width: number | null;
  height: number | null;
  file_size: number;
  had_gps: boolean;
  gps_retained: boolean;
}

const nn = <T>(v: T | undefined | null): T | null => (v === undefined || v === '' ? null : (v as T));

function clean(o: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
}

export function buildPhotoRecord(input: PhotoRecordInput): PhotoRecord {
  const { metadata: m } = input;
  const capture = exifDateToIso(m.exif.dateTimeOriginal, m.exif.offsetTimeOriginal, m.exif.subSecTimeOriginal);
  const keywords = Array.from(new Set([...m.xmp.subject, ...m.xmp.hierarchicalSubject, ...m.iptc.keywords].map((k) => k.trim()).filter(Boolean)));

  const metadata = clean({
    exif: clean({
      make: m.exif.make, model: m.exif.model, lens_make: m.exif.lensMake, lens_model: m.exif.lensModel,
      focal_length: m.exif.focalLength, f_number: m.exif.fNumber, exposure_time: m.exif.exposureTime, iso: m.exif.iso,
      date_time_original: m.exif.dateTimeOriginal, offset_time_original: m.exif.offsetTimeOriginal,
      software: m.exif.software, artist: m.exif.artist, copyright: m.exif.copyright, orientation: m.exif.orientation,
    }),
    iptc: clean({
      object_name: m.iptc.objectName, headline: m.iptc.headline, byline: m.iptc.byline, copyright: m.iptc.copyright,
      city: m.iptc.city, sublocation: m.iptc.sublocation, state: m.iptc.state, country: m.iptc.country,
    }),
    xmp: clean({
      label: m.xmp.label, creator: m.xmp.creator, rights: m.xmp.rights, create_date: m.xmp.createDate,
      document_id: m.xmp.documentId, original_document_id: m.xmp.originalDocumentId, instance_id: m.xmp.instanceId,
      raw_file_name: m.xmp.rawFileName, preserved_file_name: m.xmp.preservedFileName,
      city: m.xmp.city, state: m.xmp.state, country: m.xmp.country, location: m.xmp.location,
      hierarchical_keywords: m.xmp.hierarchicalSubject,
    }),
    capture_time_assumed_utc: capture.assumedUtc || undefined,
    gps: input.retainGps && m.gps ? m.gps : undefined,
  });

  return {
    original_filename: m.xmp.rawFileName || m.xmp.preservedFileName || input.exportedFilename,
    exported_filename: input.exportedFilename,
    relative_path: nn(input.relativePath),
    checksum_sha256: input.checksum,
    perceptual_hash: nn(input.perceptualHash),
    source_catalog_id: nn(input.sourceCatalogId),
    lr_source_id: nn(m.xmp.originalDocumentId || m.xmp.documentId),
    lr_instance_id: nn(m.xmp.instanceId),
    capture_at: nn(capture.iso),
    capture_at_raw: nn(m.exif.dateTimeOriginal),
    exif_camera_make: nn(m.exif.make),
    exif_camera_model: nn(m.exif.model),
    exif_lens_model: nn(m.exif.lensModel),
    exif_focal_length_mm: nn(m.exif.focalLength),
    exif_aperture: nn(m.exif.fNumber),
    exif_exposure_time: nn(m.exif.exposureTime),
    exif_iso: nn(m.exif.iso),
    metadata,
    lr_keywords: keywords,
    lr_rating: m.xmp.rating ?? null,
    lr_label: nn(m.xmp.label),
    lr_title: nn(m.xmp.title || m.iptc.objectName),
    lr_caption: nn(m.xmp.description || m.iptc.caption || m.exif.imageDescription),
    width: nn(m.width),
    height: nn(m.height),
    file_size: input.fileSize,
    had_gps: m.hasGps,
    gps_retained: input.retainGps && m.hasGps,
  };
}

export interface DepartmentLite { id: string; name: string; parent_id: string | null }

/**
 * Suggests departments from Lightroom keywords. A keyword (or a level of a
 * hierarchical keyword "Departments|LED|Curves") that exactly equals a department
 * or subcategory name is suggested. Subcategory matches require the parent to
 * appear too, so "Lenses" alone stays ambiguous (Cameras vs Projection).
 */
export function suggestDepartmentsFromKeywords(keywords: string[], departments: DepartmentLite[]): string[] {
  const levels = new Set<string>();
  const chains: string[][] = [];
  for (const k of keywords) {
    const parts = k.split('|').map((p) => p.trim().toLowerCase()).filter(Boolean);
    parts.forEach((p) => levels.add(p));
    chains.push(parts);
  }
  const byId = new Map(departments.map((d) => [d.id, d]));
  const out = new Set<string>();
  for (const d of departments) {
    const name = d.name.toLowerCase();
    if (!levels.has(name)) continue;
    if (!d.parent_id) { out.add(d.id); continue; }
    const parent = byId.get(d.parent_id);
    if (parent && chains.some((c) => c.includes(name) && c.includes(parent.name.toLowerCase()))) out.add(d.id);
    else if (parent && levels.has(parent.name.toLowerCase())) out.add(d.id);
  }
  // drop a parent when one of its subcategories was matched
  for (const id of Array.from(out)) {
    const d = byId.get(id);
    if (d?.parent_id && out.has(d.parent_id)) out.delete(d.parent_id);
  }
  return Array.from(out);
}
