# TD Photo Archive — Technical Implementation Plan

Version 1.0 · Specification v1.0 · Prepared for John Morgan, Senior Technical Director

This plan covers all five phases. Phase 1 is built and tested in this repository; Phases 2–5 are designed here so the Phase 1 schema and code already leave room for them.

---

## 1. Architecture

```
 Lightroom Classic (master catalog — never modified)
        │  JPEG exports (preset "TD Photo Archive - Standard Reference")
        ▼
 ┌──────────────────────────────────────────────────────────────┐
 │  Browser app (React + TypeScript + Vite + Tailwind, PWA)     │
 │  • reads files only (File API / ZIP) — never writes to disk  │
 │  • EXIF/XMP/IPTC parse, SHA-256, dHash, GPS strip, resize    │
 │  • duplicate preview → resumable upload                      │
 └───────────────┬──────────────────────────────────────────────┘
                 │ HTTPS, user's JWT (anon key + Supabase Auth)
                 ▼
 ┌──────────────────────────────────────────────────────────────┐
 │  Supabase                                                    │
 │  • Auth (email/password, magic link)                         │
 │  • PostgreSQL: schema + RLS on every table + RPC functions   │
 │      search_photos · dashboard_stats · record_photo_revision │
 │      bootstrap_workspace · set_photo_archive_status · purge  │
 │  • Storage: private bucket "photo-archive", RLS by workspace │
 │      {workspace}/{photo}/r1_ref.jpg  r1_thumb.jpg            │
 └───────────────┬──────────────────────────────────────────────┘
                 │ (Phase 2) service-role key, server side only
                 ▼
   Job worker (Supabase Edge Function or small Node service)
   • AI vision → structured JSON → ai_classifications
   • text & image embeddings → pgvector
   • cost estimate, approval, retry limits, pause

 (Phase 4) Desktop companion (Tauri) ── watches export folder, resumable upload, Local Only mode
 (Phase 4) Lightroom Classic plug-in (Lua, official SDK) ── publish service, persistent IDs
 (Phase 5) Other TD apps ── call search_photos / reference API with the same Supabase Auth
```

### Why this shape
- **Static frontend + Supabase** matches the existing TD apps (GitHub Pages hosting) while adding the private, multi-device storage this app needs. No server to maintain in Phase 1.
- **Security lives in the database**, not the frontend: every table and every storage object is protected by row-level security tied to the signed-in user's workspace. The public anon key cannot read anything by itself.
- **All image processing in Phase 1 happens in the browser**, so originals never leave the machine — only the reduced reference rendition and thumbnail are uploaded.
- **One search function (`search_photos`)** powers the library, search page, event and venue pages, and later the TD-app API, so behaviour is consistent everywhere.

See `docs/ARCHITECTURE_DECISIONS.md` for the reasoning behind each decision and the known limitations.

---

## 2. Repository structure

```
td-photo-archive/
├── README.md                      install · configure · develop · deploy · backup
├── CHANGELOG.md                   version history
├── package.json  vite.config.ts  tsconfig.json  index.html
├── .env.example                   environment variable template
├── .github/workflows/
│   ├── ci.yml                     unit tests + SQL/RLS tests + build on every push
│   └── deploy.yml                 GitHub Pages deploy — manual ("make it live") only
├── public/                        PWA manifest, service worker (app shell only), icons
├── src/
│   ├── main.tsx  App.tsx  router.tsx  index.css
│   ├── lib/
│   │   ├── types.ts               shared data types (mirror of the schema)
│   │   ├── featureFlags.ts        module/feature switches; unfinished = "Planned"
│   │   ├── version.ts             app version
│   │   ├── departments.ts         default hierarchy + manufacturer name suggestions
│   │   ├── backend/
│   │   │   ├── Backend.ts         storage interface used by every page
│   │   │   ├── SupabaseBackend.ts real private archive
│   │   │   ├── DemoBackend.ts     in-browser demonstration environment (starts empty)
│   │   │   └── index.ts           picks the backend
│   │   ├── import/
│   │   │   ├── jpegMetadata.ts    EXIF / XMP / IPTC reader (no dependencies)
│   │   │   ├── gpsStrip.ts        GPS removal without re-encoding
│   │   │   ├── checksum.ts        SHA-256
│   │   │   ├── zip.ts             ZIP reader (stored + deflate)
│   │   │   ├── manifest.ts        CSV / JSON manifests
│   │   │   ├── paths.ts           folder context + event matching
│   │   │   ├── duplicates.ts      duplicate classification + dHash
│   │   │   ├── record.ts          file metadata → photo row; keyword → department
│   │   │   ├── renditions.ts      thumbnail / reference / perceptual hash (canvas)
│   │   │   └── pipeline.ts        collect → analyse → commit (retry, pause, resume)
│   │   └── search/terms.ts        query → terms (mirror of SQL search_terms)
│   ├── state/AppData.tsx          reference tables (never the photo archive itself)
│   ├── ui/                        components, gallery, filters, zoom, pickers, icons
│   └── pages/                     Dashboard, Events, Library, Search, PhotoDetail,
│                                  Equipment, Departments, Venues, Import, Settings…
├── supabase/
│   ├── migrations/                0001 schema · 0002 functions · 0003 RLS · 0004 storage · 0005 vectors
│   └── tests/                     RLS + integrity tests, Supabase stubs, runner
├── tests/                         import, duplicate, pipeline/resume tests + fixtures
├── scripts/make-test-fixtures.mjs regenerates test JPEGs
└── docs/                          this plan, schema, ADRs, setup checklist, Lightroom preset, API
```

---

## 3. Database

Full table reference: `docs/DATABASE_SCHEMA.md`. All 28 tables required by spec §24 exist from the first migration set, including those used only in later phases (AI classifications, embeddings, reference boards, technical notes, processing jobs, sync records), so later phases add behaviour, not schema rewrites.

Key rules enforced **in the database** (and covered by `supabase/tests`):

| Rule | Mechanism |
|---|---|
| Private by default; no cross-workspace access | RLS on every table; storage policies keyed to `{workspace_id}/…` |
| Viewers read, owners/editors write, owner-only hard delete | `is_workspace_member` / `can_edit_workspace` / `is_workspace_owner` |
| Identical file can't be stored twice | unique `(workspace_id, checksum_sha256)` |
| Re-exported edit keeps tags/notes | `record_photo_revision()` updates file fields only; old file → `photo_revisions` |
| Original capture time is never overwritten | trigger; corrections go to `capture_at_corrected` |
| AI can't overwrite verified classifications | `protect_verified_classification` trigger |
| Every change is traceable | generic audit trigger → `audit_logs` |
| Recoverable deletion | `archive_status = 'deleted'`; owner-only `purge_deleted_photos(days)` |
| Dashboard shows real numbers | `dashboard_stats()` counts rows |

---

## 4. Phase 1 — Functional foundation (BUILT, v1.0.0)

| Spec item | Status | Where |
|---|---|---|
| Black & gold interface, responsive desktop/tablet/mobile, PWA | ✅ | `src/ui`, `src/index.css`, `public/` |
| Authentication | ✅ email+password, magic link | `pages/Login.tsx`, Supabase Auth |
| Dashboard with live statistics, department cards, active/completed events, recent imports/views | ✅ | `pages/Dashboard.tsx`, `dashboard_stats()` |
| Event management incl. families, spaces, confidentiality, cover, notes, documents, TD project IDs | ✅ | `pages/Events.tsx` |
| Photo library: grid / list / contact sheet / full-screen, paged (never whole archive) | ✅ | `ui/photos.tsx`, `ui/PhotoBrowser.tsx` |
| Import: files, multi-files, folders (nested, structure kept), ZIP, CSV/JSON manifests | ✅ | `lib/import/*`, `pages/Import.tsx` |
| EXIF / IPTC / XMP extraction; GPS removed by default | ✅ | `jpegMetadata.ts`, `gpsStrip.ts` |
| Import preview; batch event/space/phase/departments; existing-event suggestion | ✅ | `pages/Import.tsx`, `paths.ts` |
| Private image storage, thumbnails, export profiles | ✅ | `renditions.ts`, migration 0004 |
| Department management (add/rename/extend/reorder/archive) | ✅ | `pages/Departments.tsx` |
| Equipment library; create from photo; link photos to records | ✅ | `pages/Equipment.tsx`, `PhotoDetail.tsx` |
| Manual tagging, bulk assign | ✅ | `PhotoBrowser.tsx`, `DepartmentPicker.tsx` |
| Keyword search with match reasons; all spec filters except reference board | ✅ | `search_photos()`, `pages/Search.tsx` |
| Photo detail page with zoom/pan and actions | ✅ (Phase 2–4 actions shown disabled) | `pages/PhotoDetail.tsx` |
| Favorites | ✅ | |
| Duplicate detection: checksum, source id, filename+capture, perceptual, revisions | ✅ (perceptual is basic dHash) | `duplicates.ts` |
| Resumable / retryable uploads, pause | ✅ | `pipeline.ts` |
| Basic venues + rooms (full venue library is Phase 3) | ✅ | `pages/Venues.tsx` |
| CSV metadata export (confidential excluded unless authorised) | ✅ | `pages/Settings.tsx` |

### Acceptance tests (spec §30) — how each is demonstrated

| # | Test | Covered by |
|---|---|---|
| 1 | Create an event | browser e2e; UI |
| 2 | Import a folder of Lightroom JPEG exports | browser e2e (nested folder + manifest) |
| 3 | Extract capture metadata | `tests/import.test.ts` (EXIF, XMP, IPTC) |
| 4 | Chronological display | SQL test; library sort "Oldest capture first"; event pages default chronological |
| 5 | Assign departments | e2e; SQL |
| 6 | Associate photos with equipment records | e2e; SQL |
| 7 | Search camera photographs | SQL test (production camera ≠ EXIF camera) |
| 8 | Filter by event and venue | SQL test; filter panel |
| 9 | Favorites | SQL; e2e |
| 10 | Re-import identical photo without duplicate | `import.test.ts`, SQL unique index, e2e (3 of 3 skipped) |
| 11 | Correct a classification | SQL (audit log); e2e |
| 12 | Corrections survive image updates | SQL `record_photo_revision`; e2e (revision 2 keeps departments, equipment, notes, favorite) |
| 13 | Prevent unauthorized access | SQL RLS tests (other user, viewer, anonymous, storage) |
| 14 | Desktop and mobile | responsive layout; e2e mobile viewport |
| 15 | Recover from interrupted uploads | `tests/commit.test.ts` (retry, failure → resume, pause → resume, no duplicates) |
| 16 | Originals unchanged | `import.test.ts` (source bytes hash identical after processing); app only reads files |

---

## 5. Phase 2 — Intelligent archive (designed)

**Job worker.** A persistent worker (Supabase Edge Function on a schedule, or a small Node service on Fly/Render) claims rows from `processing_jobs` with `select … for update skip locked`, sets `app.actor_kind = 'ai'` for its session (so the protection triggers apply), and writes results. Duplicate-job prevention already exists (`processing_jobs_dedupe_uq`). Retry limit: `max_attempts`. Pause: status `paused`. The service-role key lives only in the worker's secrets.

**Provider interface (interchangeable).**
```ts
interface VisionProvider { id: string; model: string;
  analyse(image: Uint8Array, ctx: { departments: string[]; knownEquipment: string[] }): Promise<VisionResult>;
  estimateCostUsd(nImages: number, avgPixels: number): number | null; }
interface EmbeddingProvider { id: string; model: string; dims: number; crossModal: boolean;
  embedImage?(img: Uint8Array): Promise<number[]>; embedText?(t: string): Promise<number[]>; }
```

**Structured output** (validated with a JSON schema before storing in `ai_classifications.result`):
```json
{
  "description": "General Session stage, upstage LED wall on ground support…",
  "departments": [{ "name": "LED", "subcategory": "Ground plates", "confidence": 0.82, "evidence": "…" }],
  "equipment": [{
    "category": "LED tile", "manufacturer_suggestion": "ROE Visual", "model_suggestion": null,
    "configuration": "curved, ground stacked", "confidence": 0.64,
    "evidence": "tile shape and rear frame; no readable label", "region": { "x": 0.1, "y": 0.2, "w": 0.6, "h": 0.4 },
    "verification_status": "ai_suggested"
  }],
  "visible_text": [{ "text": "E2", "region": { … } }],
  "production_phase_suggestion": { "phase": "installation", "confidence": 0.55 },
  "room_characteristics": "ballroom, low ceiling, house rigging points visible",
  "facts": [], "suggestions": []
}
```
Prompt rules (from spec §11): never invent specifications, dimensions, weights, capacities, model numbers or certifications; unknown models stay `null` with `needs_review`; never identify people. Suggestions are inserted with `source='ai'`, `verification_status='ai_suggested'`; verified rows are untouched (trigger-enforced). Correction history = `audit_logs`.

**Classification Review queue.** Page listing `ai_suggested` / `needs_review` rows with accept / edit / reject per detection, keyboard-driven.

**Cost controls.** Before a job set: count eligible photos (respecting `ai_processing_allowed`, Restricted and Local Only), multiply by provider estimate, show it, require approval (`processing_jobs.approved_by`). Dashboard shows queued / running / completed / failed / needs review / estimated vs recorded cost.

**Semantic search.** `text_embeddings` (pgvector) of AI description + user notes + captions; `search_photos` gains a hybrid score (keyword + vector) when `FEATURES.semanticSearch` is on.

**Visual similarity.** `image_embeddings` from an image model (CLIP/SigLIP-family when cross-modal text→image search is wanted; a pure image model otherwise). "Find Similar" = cosine nearest neighbours with an HNSW index per (model, dims); upload-a-reference runs the same embedding on a temporary image that is not stored. Text-description vectors are never used as "visual" similarity.

**Duplicate enhancements.** Perceptual hash computed server-side for older imports; review UI for `similar` matches.

---

## 6. Phase 3 — Production reference tools (designed)

- **Event timeline**: days grouped by `coalesce(capture_at_corrected, capture_at)` in the event's local offset; phase bands; milestone markers (stored as technical notes with a timestamp); side-by-side timelines for two editions of an event family.
- **Reference boards**: tables exist (`reference_boards`, `_sections`, `_photos`); many boards per photo, no file copies; templates from spec §16.
- **Compare**: 2–4 photos, independent zoom; synchronized zoom via shared transform state; metadata beneath; notes saved as `technical_notes` (`target_type='reference_board'` or a compare set).
- **Venue library**: full profile + per-room history; nothing inferred from photos.
- **Technical notes & lessons learned**: `technical_notes` already supports all six target levels and seven categories; filter photos by note category.
- **Reports (PDF)**: generated in the browser (pdf-lib) — contact sheets, event/daily reports, equipment & venue guides, training docs, before/after, lessons learned, board PDFs. Black & gold covers, print-friendly interiors, configurable photos per page, page titles in Title Case. Confidential photos excluded unless authorised.

---

## 7. Phase 4 — Lightroom integration (designed)

**Desktop companion (Tauri, Rust + same React UI).** Watches a chosen Lightroom export folder (only while running — documented), queue in local SQLite, SHA-256 + resumable uploads (Supabase Storage TUS endpoint), duplicate check before upload, pause/resume/manual sync, sync history → `sync_records`. **Local Only** mode lives here: photos and their metadata stay in the local SQLite + folder; nothing is sent to cloud storage or AI. Until then the web app refuses Local Only imports (implemented).

**Lightroom Classic plug-in — `TD Photo Archive Publisher.lrplugin`.** Lua, official SDK publish service (`LrExportServiceProvider` with `supportsIncrementalPublish`):
- `sectionsForTopOfDialog` → account sign-in (OAuth device flow / Supabase PKCE), event/room/phase pickers
- `exportPresetFields` → JPEG rendition settings (defaults = Standard Reference)
- `processRenderedPhotos` → upload via HTTPS; store the archive photo id with `exportContext.publishedCollection:addPhotoByRemoteId(photo, remoteId, url, true)` — this is the persistent source-to-archive identifier, using the photo's `localIdentifier`/`uuid` from the SDK (not the catalog database)
- republish → `record_photo_revision` path (keeps tags/notes)
- `deletePhotosFromPublishedCollection` → **does not delete**: it calls a "removal request" endpoint that sets `archive_status='archived'` and writes `sync_records(action='remove_request')`; permanent removal needs explicit confirmation in the archive
- `metadataThatTriggersRepublish` → title, caption, keywords, rating
- Every SDK call is checked against the installed SDK version (`LrApplication.versionTable()`); no undocumented catalog access; never deletes originals.

"Locate in Lightroom" is enabled only when the plug-in reports a working local integration (feature flag `locateInLightroom`).

---

## 8. Phase 5 — TD application integration (designed)

Draft contract: `docs/API.md`. Other TD apps use the same Supabase project and Auth, call `search_photos` (and a few read-only views), and receive short-lived signed image URLs — they never store copies. Shared equipment identifiers come from the `equipment` table; project associations via `events.related_td_project_ids`.

---

## 9. Services, credentials and setup required from you

See `docs/SETUP_CHECKLIST.md`. Phase 1 needs only: a Supabase project (free tier is enough to start), its URL and anon key, and (optionally) GitHub Pages. No AI keys, no servers.

---

## 10. Versioning

Semantic versioning in `package.json`, `src/lib/version.ts` and `CHANGELOG.md`. Phase completions bump the minor version (Phase 2 → 1.1.0, …); database changes always ship as new numbered migration files, never edits to applied ones.
