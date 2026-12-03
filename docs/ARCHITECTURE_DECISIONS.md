# Architecture Decisions & Known Limitations

Short records of the important decisions (ADR format) and what they mean in practice.

---

### ADR-001 · Supabase (Postgres + Auth + Storage) as the only backend in Phase 1
**Decision.** Use Supabase for database, sign-in and private image storage; host the frontend as a static site (GitHub Pages, like the other TD apps).
**Why.** Private multi-device access without running a server; row-level security gives real per-user isolation; Postgres handles 100k+ rows and supports pgvector for Phase 2.
**Consequence.** The anon key in the website is public by design; protection comes from RLS (tested in `supabase/tests`). The service-role key must never be in the frontend.

### ADR-002 · All Phase 1 image processing in the browser
**Decision.** Metadata parsing, SHA-256, perceptual hash, GPS removal, thumbnail/reference generation happen client-side before upload.
**Why.** Originals never leave the machine; no server cost; works immediately.
**Consequence.** Very large batches are limited by the device (they run 2–3 files at a time, so memory stays bounded, but a phone is slower than a laptop). A server-side worker arrives with Phase 2 for re-processing older imports.

### ADR-003 · Own EXIF/XMP/IPTC, ZIP and GPS-strip code (no libraries)
**Decision.** Small dependency-free readers in `src/lib/import/`.
**Why.** Full control over what is read, testable in Node, no supply-chain risk for a private archive, and GPS can be removed **without re-encoding** (pixels untouched).
**Consequence.** Only the fields the archive needs are decoded. ZIP64 archives (> 4 GB) are rejected with a message — import the unzipped folder instead.

### ADR-004 · Reference rendition rules
**Decision.** If an export is already within the chosen long edge, store the file as-is (GPS stripped unless retained); otherwise resize on a canvas (sRGB JPEG, quality 80). Never upscale. Thumbnail always 400 px.
**Why.** Lightroom's export is already the right size when the preset is used, so its embedded metadata survives untouched.
**Consequence.** Canvas-resized copies carry no embedded metadata — the database record keeps it.

### ADR-005 · Search: labelled search document + trigram, one SQL function
**Decision.** A trigger-maintained `photo_search_index` holds labelled parts (Filename, Title, Keywords, Caption, Notes, Department, Equipment, Event, Venue, Room, Tags…). `search_photos()` requires every meaningful word to appear somewhere, and reports which part matched.
**Why.** Gives "why it matched" for every result, handles natural-language queries ("Show me curved ROE LED walls"), and is indexable.
**Consequence.** Phase 1 search is keyword-based. It finds what Lightroom keywords, captions, departments, equipment and notes describe. Semantic and visual search come in Phase 2. The EXIF camera is deliberately labelled "Camera (EXIF)", so a search for "camera" matches production cameras, not every photo taken with a camera.

### ADR-006 · Duplicate detection evidence order
**Decision.** checksum → persistent source id → original filename + capture time → perceptual hash → independent. Filename alone is never treated as a duplicate.
**Consequence.** Exact re-imports are skipped automatically. Re-edits become a new revision of the same record, and tags, notes, favourites, equipment and boards are kept. Crops, virtual copies and look-alikes are imported but flagged, and the preview lets you choose.

### ADR-007 · Capture time is stored as recorded
**Decision.** EXIF wall-clock time + EXIF offset → stored instant; displayed in the offset it was recorded in. Without an offset, the time is stored as recorded (shown with a note). Corrections go to a separate column.
**Consequence.** A photo shot at 09:15 in Las Vegas shows 09:15 to you in any time zone.

### ADR-008 · Hash routing, no router library
**Decision.** `#/library`, `#/photo/<id>` etc.
**Why.** Works on GitHub Pages without server rewrites; fewer dependencies.

### ADR-009 · Demonstration environment = in-memory backend that starts empty
**Decision.** `DemoBackend` implements the same interface and is clearly bannered.
**Why.** Spec §31: no fictional records in production. Demo mode lets you try the app with your own JPEGs before Supabase is set up, and nothing persists.

### ADR-010 · Feature flags for unfinished modules
**Decision.** Navigation shows Phase 2–5 modules as "Planned · P#" and they cannot be opened; Phase 2–4 actions on the photo page are visibly disabled with a tooltip.
**Why.** Spec §31: don't present non-functional features as complete.

### ADR-011 · Deletion is recoverable
**Decision.** Delete = `archive_status='deleted'`; restore from Library → "Show deleted". Only the owner can permanently purge (after N days) via `purge_deleted_photos()`.

---

## Known limitations in v1.0.0

1. **Not yet built:** AI classification, OCR, semantic & visual search, review queue (Phase 2); timeline, boards, compare, PDF reports, full venue library, technical-notes UI beyond photo notes (Phase 3); desktop companion, Lightroom plug-in, Local Only storage, "Locate in Lightroom" (Phase 4); TD-app API (Phase 5).
2. **Lightroom identifiers.** Without the plug-in, the "source id" comes from XMP (`xmpMM:OriginalDocumentID`/`DocumentID`) when Lightroom writes it. If an export lacks it, re-edits are matched by original filename + capture time + appearance, and uncertain matches go to review.
3. **Browser folder import** reads the folder you pick at that moment; it cannot watch a folder (that's the Phase 4 companion).
4. **Resuming an interrupted import** requires selecting the same files again (browsers don't keep file access between sessions). Already-uploaded files are skipped.
5. **Perceptual similarity** is a simple 64-bit difference hash. It is good at spotting re-exports, less good at "similar scene" (Phase 2 image embeddings).
6. **HEIC/PNG/TIFF/RAW** are not imported. Export JPEGs from Lightroom (by design, spec §9).
7. **Single owner workspace.** The schema supports editors and viewers; inviting members needs a small admin UI (later), or an SQL insert today.
8. **Very large single exports** (> 50 MB per file) exceed the storage bucket limit set in migration 0004; adjust if you use Original Resolution exports of very large files.
9. **Not built or tested here:** `npm install` / `vite build` against the real npm packages, and a live Supabase project. The code was typechecked against stand-in type definitions, the database was tested on PostgreSQL 16 with Supabase auth/storage stand-ins, and the UI was tested end-to-end in Chromium in demo mode. Run `npm run build` and the CI workflow once after installing.
