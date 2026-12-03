/**
 * Import pipeline: collect -> analyse (preview) -> commit (upload with retry/pause/resume).
 * Original files are only ever READ. Nothing is written back to the user's disk.
 */
import type { Backend } from '../backend/Backend';
import type { AppSettings, Department, EventRecord, EventSpace, ImportBatch, ImportItem, Photo } from '../types';
import { EXPORT_PROFILES } from '../types';
import { readJpegMetadata, type JpegMetadata } from './jpegMetadata';
import { sha256Hex } from './checksum';
import { listZipEntries } from './zip';
import { manifestKey, parseManifest, type ManifestRow } from './manifest';
import { suggestContextFromPath, type PathContext } from './paths';
import { classifyDuplicate, type DuplicateDecision, type DuplicateSubject } from './duplicates';
import { buildPhotoRecord, suggestDepartmentsFromKeywords, type PhotoRecord } from './record';
import { decode, makeRenditions, makeThumbnail, perceptualHash } from './renditions';

export interface SourceFile {
  relativePath: string;
  name: string;
  size: number;
  read(): Promise<Uint8Array>;
}

const RAW_EXT = /\.(cr2|cr3|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|dng|3fr|iiq|x3f|raw)$/i;
const JPEG_EXT = /\.(jpe?g)$/i;

export interface CollectResult { images: SourceFile[]; manifests: SourceFile[]; skipped: { path: string; reason: string }[] }

export async function collectSources(files: File[]): Promise<CollectResult> {
  const out: CollectResult = { images: [], manifests: [], skipped: [] };
  const add = (s: SourceFile) => {
    const base = s.name.toLowerCase();
    if (base.startsWith('.')) return;
    if (JPEG_EXT.test(base)) out.images.push(s);
    else if (/\.(csv|json)$/.test(base)) out.manifests.push(s);
    else if (RAW_EXT.test(base)) out.skipped.push({ path: s.relativePath, reason: 'RAW file — export a JPEG from Lightroom instead (RAW is not imported by default).' });
    else out.skipped.push({ path: s.relativePath, reason: 'Not a JPEG export.' });
  };
  for (const f of files) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    if (/\.zip$/i.test(f.name)) {
      const bytes = new Uint8Array(await f.arrayBuffer());
      const prefix = f.name.replace(/\.zip$/i, '');
      for (const e of listZipEntries(bytes)) {
        add({ relativePath: `${prefix}/${e.path}`, name: e.path.split('/').pop() ?? e.path, size: e.size, read: e.read });
      }
    } else {
      add({ relativePath: rel, name: f.name, size: f.size, read: async () => new Uint8Array(await f.arrayBuffer()) });
    }
  }
  out.images.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return out;
}

export async function readManifests(manifests: SourceFile[]): Promise<{ rows: Map<string, ManifestRow>; errors: string[] }> {
  const rows = new Map<string, ManifestRow>();
  const errors: string[] = [];
  for (const m of manifests) {
    const text = new TextDecoder().decode(await m.read());
    const r = parseManifest(text, m.name.toLowerCase().endsWith('.json') ? 'json' : 'csv');
    r.rows.forEach((v, k) => rows.set(k, v));
    errors.push(...r.errors.map((e) => `${m.name}: ${e}`));
  }
  return { rows, errors };
}

export type ItemAction = 'skip' | 'create' | 'update_existing';

export interface AnalysedItem {
  key: string;
  source: SourceFile;
  ok: boolean;
  error?: string;
  metadata?: JpegMetadata;
  record?: PhotoRecord;
  thumbUrl?: string;
  phash?: string;
  pathContext: PathContext;
  manifest?: ManifestRow;
  suggestedDepartmentIds: string[];
  decision?: DuplicateDecision;
  action: ItemAction;
}

async function pool<T>(items: T[], n: number, fn: (t: T, i: number) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      if (signal?.aborted) return;
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

export async function analyse(
  backend: Backend,
  sources: SourceFile[],
  opts: { departments: Department[]; settings: AppSettings; manifests: Map<string, ManifestRow>; onProgress?: (done: number, total: number) => void; signal?: AbortSignal },
): Promise<AnalysedItem[]> {
  const items: AnalysedItem[] = sources.map((s) => ({ key: s.relativePath, source: s, ok: false, pathContext: suggestContextFromPath(s.relativePath), suggestedDepartmentIds: [], action: 'create' }));
  let done = 0;

  await pool(items, 3, async (it) => {
    try {
      const bytes = await it.source.read();
      const metadata = readJpegMetadata(bytes);
      if (!metadata.isJpeg) throw new Error('File is not a valid JPEG.');
      const checksum = await sha256Hex(bytes);
      const bitmap = await decode(bytes);
      try {
        it.phash = perceptualHash(bitmap);
        it.thumbUrl = URL.createObjectURL(await makeThumbnail(bitmap, 240, 0.7));
        metadata.width ??= bitmap.width;
        metadata.height ??= bitmap.height;
      } finally {
        bitmap.close();
      }
      it.metadata = metadata;
      it.record = buildPhotoRecord({ metadata, exportedFilename: it.source.name, relativePath: it.source.relativePath, checksum,
        fileSize: bytes.length, retainGps: opts.settings.retain_gps, perceptualHash: it.phash });
      it.manifest = opts.manifests.get(manifestKey(it.source.name)) ?? opts.manifests.get(manifestKey(it.record.original_filename));
      const names = new Set((it.manifest?.departments ?? []).map((d) => d.toLowerCase()));
      const fromManifest = opts.departments.filter((d) => names.has(d.name.toLowerCase()) && !d.parent_id).map((d) => d.id);
      it.suggestedDepartmentIds = [...new Set([...suggestDepartmentsFromKeywords([...it.record.lr_keywords, ...(it.manifest?.keywords ?? [])], opts.departments), ...fromManifest])];
      it.ok = true;
    } catch (e) {
      it.error = (e as Error).message;
      it.action = 'skip';
    }
    opts.onProgress?.(++done, items.length);
  }, opts.signal);

  // Duplicate detection against the archive, then within this import.
  const good = items.filter((i) => i.ok && i.record);
  const candidates = await backend.findDuplicateCandidates({
    checksums: good.map((i) => i.record!.checksum_sha256),
    sourceIds: good.map((i) => i.record!.lr_source_id ?? '').filter(Boolean),
    filenames: good.map((i) => i.record!.original_filename),
  });
  const seenInBatch = new Map<string, AnalysedItem>();
  const batchSubjects: DuplicateSubject[] = [];
  for (const it of good) {
    const r = it.record!;
    const subject: DuplicateSubject = { checksum: r.checksum_sha256, lrSourceId: r.lr_source_id, lrInstanceId: r.lr_instance_id,
      originalFilename: r.original_filename, captureRaw: r.capture_at_raw, width: r.width, height: r.height, phash: r.perceptual_hash };
    const twin = seenInBatch.get(r.checksum_sha256);
    if (twin) {
      it.decision = { kind: 'exact_duplicate', needsReview: false, action: 'skip', reason: `Same file also appears at ${twin.key} in this import.` };
      it.action = 'skip';
      continue;
    }
    seenInBatch.set(r.checksum_sha256, it);
    it.decision = classifyDuplicate(subject, candidates);
    if (it.decision.kind === 'independent' && batchSubjects.length) {
      // Not in the archive — but is it a variant of another file in this same import?
      const inBatch = classifyDuplicate(subject, batchSubjects);
      if (inBatch.kind !== 'independent') {
        const other = inBatch.matchedId?.replace(/^batch:/, '');
        it.decision = { kind: inBatch.kind, needsReview: true, action: 'create',
                        reason: `${inBatch.reason} (matches ${other} in this import — both will be imported; marked for review).` };
      }
    }
    batchSubjects.push({ ...subject, id: `batch:${it.key}` });
    it.action = it.decision.action === 'ask' ? 'create' : it.decision.action;
    if (it.decision.matchedId?.startsWith('batch:')) it.decision.matchedId = undefined;
  }
  return items;
}

export interface CommitContext {
  event?: EventRecord | null;
  eventSpaceId?: string | null;
  venueId?: string | null;
  roomId?: string | null;
  phase?: Photo['production_phase'] | null;
  departmentIds: string[];
  createSpacesFromFolders: boolean;
  batchName: string;
  source: ImportBatch['source'];
}

export interface CommitProgress { done: number; total: number; created: number; updated: number; skipped: number; failed: number; current?: string }

export class LocalOnlyError extends Error {}

export async function commit(
  backend: Backend,
  items: AnalysedItem[],
  ctx: CommitContext,
  settings: AppSettings,
  hooks: {
    onProgress?: (p: CommitProgress) => void;
    shouldPause?: () => boolean;
    onItem?: (key: string, status: ImportItem['status'], error?: string) => void;
    /** injectable for tests; defaults to browser canvas renditions */
    render?: typeof makeRenditions;
    retryDelayMs?: number;
  },
  resume?: { batch: ImportBatch; items: ImportItem[] },
): Promise<{ batch: ImportBatch; progress: CommitProgress; paused: boolean }> {
  if (ctx.event?.confidentiality === 'local_only') {
    throw new LocalOnlyError('This event is marked Local Only. Local Only photos must never be uploaded to cloud storage, and the desktop companion that supports them is not built yet (Phase 4).');
  }
  const ws = backend.workspaceId();
  const profile = EXPORT_PROFILES.find((p) => p.key === settings.export_profile) ?? EXPORT_PROFILES[1];
  const refEdge = profile.key === 'standard_reference' ? settings.reference_long_edge : profile.longEdge;

  // Create or reuse the batch and its item rows.
  let batch: ImportBatch;
  let rows: Map<string, ImportItem>;
  if (resume) {
    batch = resume.batch;
    rows = new Map(resume.items.map((r) => [r.relative_path, r]));
    const missing = items.filter((i) => !rows.has(i.key));
    if (missing.length) {
      // New files selected during a resume are not silently added to the old batch.
      for (const m of missing) m.action = 'skip';
    }
    await backend.updateImportBatch(batch.id, { status: 'running' });
  } else {
    batch = await backend.createImportBatch({
      name: ctx.batchName, source: ctx.source, event_id: ctx.event?.id ?? null, venue_id: ctx.venueId ?? null,
      room_id: ctx.roomId ?? null, event_space_id: ctx.eventSpaceId ?? null, production_phase: ctx.phase ?? null,
      options: { department_ids: ctx.departmentIds, create_spaces_from_folders: ctx.createSpacesFromFolders, export_profile: profile.key, retain_gps: settings.retain_gps },
    }, items.map((i) => ({ relative_path: i.key, original_filename: i.record?.original_filename ?? i.source.name,
      checksum_sha256: i.record?.checksum_sha256 ?? null, file_size: i.source.size, planned_photo_id: crypto.randomUUID() })));
    rows = new Map((await backend.listImportItems(batch.id)).map((r) => [r.relative_path, r]));
  }

  // Spaces created from sub-folder names (when asked).
  const spaceCache = new Map<string, string>();
  if (ctx.createSpacesFromFolders && ctx.event) {
    for (const s of await backend.listEventSpaces(ctx.event.id)) spaceCache.set(s.name.toLowerCase(), s.id);
  }
  const spaceFor = async (it: AnalysedItem): Promise<string | null> => {
    if (!ctx.createSpacesFromFolders || !ctx.event) return ctx.eventSpaceId ?? null;
    const name = (it.manifest?.space || it.pathContext.spaceFolder || '').trim();
    if (!name) return ctx.eventSpaceId ?? null;
    const k = name.toLowerCase();
    if (!spaceCache.has(k)) {
      const created: EventSpace = await backend.saveEventSpace({ event_id: ctx.event.id, name, space_type: guessSpaceType(name), sort_order: spaceCache.size + 1 });
      spaceCache.set(k, created.id);
    }
    return spaceCache.get(k)!;
  };

  const progress: CommitProgress = { done: 0, total: items.length, created: 0, updated: 0, skipped: 0, failed: 0 };
  let paused = false;
  const restricted = ctx.event?.confidentiality === 'restricted';
  const isFinal = (s?: string) => s === 'uploaded' || s === 'updated' || s === 'duplicate' || s === 'skipped';

  await pool(items, 2, async (it) => {
    if (paused || hooks.shouldPause?.()) { paused = true; return; }
    const row = rows.get(it.key);
    progress.current = it.key;
    if (!row || isFinal(row.status)) {
      progress.done++; progress.skipped++; hooks.onProgress?.({ ...progress });
      return;
    }
    if (it.action === 'skip' || !it.ok || !it.record) {
      const status = it.ok ? 'duplicate' : 'failed';
      await backend.updateImportItem(row.id, { status, duplicate_kind: it.decision?.kind as any, matched_photo_id: it.decision?.matchedId ?? null, error: it.error ?? null });
      progress.done++; if (it.ok) progress.skipped++; else progress.failed++;
      hooks.onItem?.(it.key, status, it.error);
      hooks.onProgress?.({ ...progress });
      return;
    }

    const baseAttempts = row.attempts;   // snapshot: the row object may be updated while we retry
    let attempt = baseAttempts;
    for (;;) {
      attempt++;
      try {
        await backend.updateImportItem(row.id, { status: 'uploading', attempts: attempt });
        const bytes = await it.source.read();
        const r = await (hooks.render ?? makeRenditions)(bytes, { referenceLongEdge: refEdge, thumbnailLongEdge: settings.thumbnail_long_edge, quality: settings.jpeg_quality / 100, retainGps: settings.retain_gps });
        const token = row.planned_photo_id ?? crypto.randomUUID();
        const rec = withManifest(it.record, it.manifest);
        const fileFields = {
          checksum_sha256: rec.checksum_sha256, exported_filename: rec.exported_filename, lr_instance_id: rec.lr_instance_id,
          perceptual_hash: rec.perceptual_hash, width: rec.width, height: rec.height, file_size: r.reference.size, thumbnail_size: r.thumbnail.size,
          lr_rating: rec.lr_rating, lr_title: rec.lr_title, lr_caption: rec.lr_caption, lr_keywords: rec.lr_keywords,
          metadata: { ...rec.metadata, reference: { width: r.referenceWidth, height: r.referenceHeight, resized: r.referenceResized, profile: profile.key }, export_file_size: bytes.length },
        };

        if (it.action === 'update_existing' && it.decision?.matchedId) {
          const target = it.decision.matchedId;
          const storage_path = `${ws}/${target}/${token}_ref.jpg`;
          const thumbnail_path = `${ws}/${target}/${token}_thumb.jpg`;
          await backend.uploadImage(storage_path, r.reference);
          await backend.uploadImage(thumbnail_path, r.thumbnail);
          await backend.recordPhotoRevision(target, { ...fileFields, storage_path, thumbnail_path } as Partial<Photo>, it.decision.kind);
          await backend.updateImportItem(row.id, { status: 'updated', photo_id: target, duplicate_kind: it.decision.kind as any, matched_photo_id: target, error: null });
          progress.updated++;
          hooks.onItem?.(it.key, 'updated');
        } else {
          const id = token;
          const storage_path = `${ws}/${id}/r1_ref.jpg`;
          const thumbnail_path = `${ws}/${id}/r1_thumb.jpg`;
          await backend.uploadImage(storage_path, r.reference);
          await backend.uploadImage(thumbnail_path, r.thumbnail);
          const spaceId = await spaceFor(it);
          const phase = (it.manifest?.phase && normalisePhase(it.manifest.phase)) || ctx.phase || null;
          try {
            await backend.insertPhoto({
              id, ...rec, ...fileFields, storage_path, thumbnail_path, import_batch_id: batch.id,
              event_id: ctx.event?.id ?? null, venue_id: ctx.venueId ?? ctx.event?.venue_id ?? null, room_id: ctx.roomId ?? null,
              event_space_id: spaceId, production_phase: phase as Photo['production_phase'],
              user_notes: it.manifest?.notes ?? null, ai_processing_allowed: !restricted,
              verification_status: it.decision?.needsReview ? 'needs_review' : 'unverified',
            });
          } catch (e) {
            if (/duplicate key|photos_checksum_uq|already exists/i.test((e as Error).message)) {
              await backend.updateImportItem(row.id, { status: 'duplicate', duplicate_kind: 'exact_duplicate', error: null });
              progress.skipped++;
              hooks.onItem?.(it.key, 'duplicate');
              break;
            }
            // If the row was actually created on a previous attempt, treat as done.
            const existing = await backend.getPhotoDetail(id).catch(() => null);
            if (!existing) throw e;
          }
          if (ctx.departmentIds.length) await backend.addPhotoDepartments([id], ctx.departmentIds, 'user');
          if (it.suggestedDepartmentIds.length) await backend.addPhotoDepartments([id], it.suggestedDepartmentIds, 'import');
          await backend.updateImportItem(row.id, { status: 'uploaded', photo_id: id, duplicate_kind: (it.decision?.kind ?? 'independent') as any, matched_photo_id: it.decision?.matchedId ?? null, error: null });
          progress.created++;
          hooks.onItem?.(it.key, 'uploaded');
        }
        break;
      } catch (e) {
        const msg = (e as Error).message || String(e);
        if (attempt >= baseAttempts + 3) {
          await backend.updateImportItem(row.id, { status: 'failed', error: msg, attempts: attempt }).catch(() => undefined);
          progress.failed++;
          hooks.onItem?.(it.key, 'failed', msg);
          break;
        }
        await new Promise((res) => setTimeout(res, (hooks.retryDelayMs ?? 1000) * 2 ** (attempt - baseAttempts - 1)));
      }
    }
    progress.done++;
    hooks.onProgress?.({ ...progress });
  });

  const finalStatus = paused ? 'paused' : progress.failed ? 'completed_with_errors' : 'completed';
  await backend.updateImportBatch(batch.id, { status: finalStatus, completed_at: paused ? null : new Date().toISOString() });
  return { batch: { ...batch, status: finalStatus }, progress, paused };
}

function withManifest(rec: PhotoRecord, m?: ManifestRow): PhotoRecord {
  if (!m) return rec;
  return {
    ...rec,
    lr_title: m.title ?? rec.lr_title,
    lr_caption: m.caption ?? rec.lr_caption,
    lr_rating: m.rating ?? rec.lr_rating,
    lr_keywords: [...new Set([...rec.lr_keywords, ...(m.keywords ?? [])])],
  };
}

export function normalisePhase(p: string): string | null {
  const k = p.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const map: Record<string, string> = { loadin: 'load_in', load_in: 'load_in', loadout: 'load_out', load_out: 'load_out', show: 'show_days', show_day: 'show_days', shows: 'show_days', rehearsal: 'rehearsals', survey: 'site_survey', testing: 'system_testing', install: 'installation' };
  const v = map[k] ?? k;
  return ['site_survey', 'preproduction', 'load_in', 'rigging', 'installation', 'system_testing', 'programming', 'rehearsals', 'show_days', 'strike', 'load_out', 'postproduction'].includes(v) ? v : null;
}

export function guessSpaceType(name: string): string {
  const n = name.toLowerCase();
  if (/general session|\bgs\b|keynote|plenary/.test(n)) return 'general_session';
  if (/breakout|session room|meeting room/.test(n)) return 'breakout';
  if (/expo|exhibit|hall [a-z0-9]/.test(n)) return 'exhibition_hall';
  if (/registration|\breg\b/.test(n)) return 'registration';
  if (/backstage|green room|bOH|back of house/i.test(n)) return 'backstage';
  if (/production office|prod office/.test(n)) return 'production_office';
  if (/exterior|outdoor|outside/.test(n)) return 'exterior';
  if (/party|gala|reception|special/.test(n)) return 'special_event';
  return 'custom';
}
