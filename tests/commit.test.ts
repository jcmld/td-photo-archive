/**
 * Upload pipeline: retries, failure recovery, resume without duplicates (acceptance test 15),
 * and Local Only protection. Uses the in-memory DemoBackend with simulated network failures.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DemoBackend } from '../src/lib/backend/DemoBackend';
import { commit, LocalOnlyError, type AnalysedItem } from '../src/lib/import/pipeline';
import { readJpegMetadata } from '../src/lib/import/jpegMetadata';
import { sha256Hex } from '../src/lib/import/checksum';
import { buildPhotoRecord } from '../src/lib/import/record';
import { suggestContextFromPath } from '../src/lib/import/paths';
import { DEFAULT_SETTINGS } from '../src/lib/types';

const fakeRender = async (bytes: Uint8Array) => ({
  reference: new Blob([bytes as BlobPart]), referenceWidth: 600, referenceHeight: 400, referenceResized: false,
  thumbnail: new Blob([new Uint8Array(10)]), phash: '0000000000000000', sourceWidth: 600, sourceHeight: 400,
});

async function item(name: string, path: string): Promise<AnalysedItem> {
  const bytes = new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
  const metadata = readJpegMetadata(bytes);
  return {
    key: path, ok: true, action: 'create', suggestedDepartmentIds: [], pathContext: suggestContextFromPath(path), metadata,
    source: { relativePath: path, name, size: bytes.length, read: async () => bytes },
    record: buildPhotoRecord({ metadata, exportedFilename: name, relativePath: path, checksum: await sha256Hex(bytes), fileSize: bytes.length, retainGps: false }),
    decision: { kind: 'independent', needsReview: false, action: 'create', reason: 'New photo.' },
  };
}

const ctx = { departmentIds: [], createSpacesFromFolders: false, batchName: 'test', source: 'folder' as const };

test('transient upload errors are retried; a lasting failure is recorded and recovered by resuming', async () => {
  const be = new DemoBackend();
  await be.signInWithPassword('t@test');
  const items = [await item('lr_export.jpg', 'a/lr_export.jpg'), await item('plain.jpg', 'a/plain.jpg')];

  // lr_export: fails twice then succeeds (retry). plain: fails every time during the first run ("network down").
  let lrFails = 2;
  let networkDownForPlain = true;
  const realUpload = be.uploadImage.bind(be);
  be.uploadImage = async (path, data) => {
    if (path.includes(items[0].source.name) || (await data.arrayBuffer()).byteLength === items[0].source.size) {
      if (lrFails-- > 0) throw new Error('fetch failed');
    } else if (networkDownForPlain && data.size === items[1].source.size) {
      throw new Error('fetch failed');
    }
    return realUpload(path, data);
  };

  const first = await commit(be, items, ctx, DEFAULT_SETTINGS, { render: fakeRender, retryDelayMs: 1 });
  assert.equal(first.progress.created, 1, 'retried upload succeeded');
  assert.equal(first.progress.failed, 1);
  assert.equal(first.batch.status, 'completed_with_errors');
  const rows = await be.listImportItems(first.batch.id);
  assert.equal(rows.find((r) => r.relative_path === 'a/plain.jpg')!.status, 'failed');
  assert.match(rows.find((r) => r.relative_path === 'a/plain.jpg')!.error!, /fetch failed/);

  // Network back: resume the same batch with the same files.
  networkDownForPlain = false;
  const again = [await item('lr_export.jpg', 'a/lr_export.jpg'), await item('plain.jpg', 'a/plain.jpg')];
  const second = await commit(be, again, ctx, DEFAULT_SETTINGS, { render: fakeRender, retryDelayMs: 1 }, { batch: first.batch, items: rows });
  assert.equal(second.progress.created, 1, 'only the failed item is uploaded');
  assert.equal(second.progress.skipped, 1, 'already-uploaded item is not uploaded twice');
  assert.equal(second.batch.status, 'completed');
  const page = await be.searchPhotos('', {}, 'capture_asc', 50, 0);
  assert.equal(page.total, 2, 'exactly two photos, no duplicates');
});

test('pausing stops between files and the batch can be resumed', async () => {
  const be = new DemoBackend();
  await be.signInWithPassword('t@test');
  const items = [await item('lr_export.jpg', 'b/1.jpg'), await item('plain.jpg', 'b/2.jpg'), await item('lr_export_crop.jpg', 'b/3.jpg')];
  let n = 0;
  const first = await commit(be, items, ctx, DEFAULT_SETTINGS, { render: fakeRender, shouldPause: () => n++ >= 1 });
  assert.equal(first.paused, true);
  assert.equal(first.batch.status, 'paused');
  const done = (await be.searchPhotos('', {}, 'capture_asc', 50, 0)).total;
  assert.ok(done >= 1 && done < 3);
  const resumed = await commit(be, items, ctx, DEFAULT_SETTINGS, { render: fakeRender }, { batch: first.batch, items: await be.listImportItems(first.batch.id) });
  assert.equal(resumed.paused, false);
  assert.equal((await be.searchPhotos('', {}, 'capture_asc', 50, 0)).total, 3);
});

test('Local Only events are never uploaded', async () => {
  const be = new DemoBackend();
  await be.signInWithPassword('t@test');
  const ev = await be.saveEvent({ name: 'Secret launch', confidentiality: 'local_only' });
  let uploads = 0;
  be.uploadImage = async () => { uploads++; };
  await assert.rejects(commit(be, [await item('plain.jpg', 'c/plain.jpg')], { ...ctx, event: ev }, DEFAULT_SETTINGS, { render: fakeRender }), LocalOnlyError);
  assert.equal(uploads, 0);
});

test('Restricted events disable external AI processing on import', async () => {
  const be = new DemoBackend();
  await be.signInWithPassword('t@test');
  const ev = await be.saveEvent({ name: 'Board meeting', confidentiality: 'restricted' });
  await commit(be, [await item('plain.jpg', 'd/plain.jpg')], { ...ctx, event: ev }, DEFAULT_SETTINGS, { render: fakeRender });
  const p = (await be.searchPhotos('', {}, 'capture_asc', 5, 0)).hits[0].photo;
  assert.equal(p.ai_processing_allowed, false);
});

test('chronological order puts undated photos last in both directions (demo matches SQL nulls last)', async () => {
  const be = new DemoBackend();
  await be.signInWithPassword('t@test');
  await commit(be, [await item('plain.jpg', 'e/plain.jpg'), await item('lr_export.jpg', 'e/lr.jpg')], ctx, DEFAULT_SETTINGS, { render: fakeRender });
  const asc = (await be.searchPhotos('', {}, 'capture_asc', 10, 0)).hits.map((h) => h.photo.exported_filename);
  const desc = (await be.searchPhotos('', {}, 'capture_desc', 10, 0)).hits.map((h) => h.photo.exported_filename);
  assert.deepEqual(asc, ['lr_export.jpg', 'plain.jpg']);
  assert.deepEqual(desc, ['lr_export.jpg', 'plain.jpg']);
});
