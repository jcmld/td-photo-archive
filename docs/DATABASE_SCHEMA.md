# Database Schema

PostgreSQL on Supabase. Source of truth: `supabase/migrations/*.sql` (this page is the readable summary).
Every table except `profiles`, `workspaces` and `audit_logs` has `workspace_id`, and row-level security scopes all access to members of that workspace.

## Relationships

```
auth.users ─┬─ profiles
            └─ workspace_members ── workspaces ──┬── app_settings
                                                 ├── venues ── rooms
                                                 ├── event_families
                                                 ├── events ──┬── event_spaces (→ rooms)
                                                 │            └── cover_photo → photos
                                                 ├── departments (self-referencing: parent_id = subcategory)
                                                 ├── manufacturers
                                                 ├── equipment_categories (→ departments)
                                                 ├── equipment (→ department, category, manufacturer, representative photo)
                                                 ├── import_batches ── import_items (→ photos)
                                                 ├── photos ──┬── photo_revisions
                                                 │  (→ event, │── photo_department_associations ── departments   (many-to-many)
                                                 │   venue,   │── photo_equipment_associations ── equipment     (many-to-many, + free text)
                                                 │   room,    │── photo_tags ── tags                               (many-to-many)
                                                 │   space,   │── photo_search_index (1:1, trigger-maintained)
                                                 │   batch)   │── ai_classifications, text_embeddings, image_embeddings
                                                 │            └── photo_views (per user, "recently viewed")
                                                 ├── reference_boards ── reference_board_sections
                                                 │                    └─ reference_board_photos ── photos (many-to-many, no file copies)
                                                 ├── technical_notes (target_type + target_id: photo/equipment/event/room/venue/board)
                                                 ├── processing_jobs, sync_records
                                                 └── audit_logs
```

## Tables

| Table | Purpose | Notable columns / rules |
|---|---|---|
| `profiles` | one row per user | `id` = `auth.users.id` |
| `workspaces` | an archive; created by `bootstrap_workspace()` on first sign-in | |
| `workspace_members` | who can use a workspace | `role`: owner / editor / viewer |
| `app_settings` | per-workspace settings JSON | export profile, long edges, quality, `retain_gps`, AI provider |
| `venues` | reusable venue profiles | docks, rigging, power, FOH, ceiling, access, notes — user-entered only |
| `rooms` | rooms in a venue | `verified_dimensions` (user-verified only) |
| `event_families` | recurring shows (e.g. "Google Next") | unique name per workspace |
| `events` | permanent production record | all spec §6 fields; `confidentiality`; `edition_year`; `related_documents`, `related_td_project_ids` (JSON) |
| `event_spaces` | General Session, breakouts, registration… | `space_type`, optional `room_id` |
| `departments` | configurable classification hierarchy | `parent_id` null = department, set = subcategory; seeded with spec §7 |
| `equipment_categories` | e.g. "LED processor" | optional department |
| `manufacturers` | names + aliases | |
| `equipment` | confirmed production equipment | `specifications` JSON (user-entered), `specification_source`, `verification_status` |
| `import_batches` | one import run | context (event/space/phase), `status`, `options` |
| `import_items` | one file in a batch | `status`, `duplicate_kind`, `attempts`, `planned_photo_id` (stable storage path across retries) |
| `photos` | the archive record | see below |
| `photo_revisions` | previous files after a Lightroom re-edit | revision, checksum, paths, reason |
| `photo_department_associations` | photo ↔ department/subcategory | `source` (user/ai/import/rule), `confidence`, `verification_status` |
| `photo_equipment_associations` | equipment **visible in** a photo | `equipment_id` (confirmed record) or free-text manufacturer/model, configuration, quantity, region, evidence |
| `tags`, `photo_tags` | free tags | |
| `photo_search_index` | denormalised search text with labelled parts | maintained by triggers; trigram index |
| `photo_views` | recently viewed, per user | |
| `ai_classifications` | raw AI results (Phase 2) | never applied over verified data |
| `text_embeddings`, `image_embeddings` | pgvector (Phase 2) | separate tables: text vectors are not visual similarity |
| `reference_boards`, `reference_board_sections`, `reference_board_photos` | Phase 3 boards | |
| `technical_notes` | notes at 6 levels, 7 categories | |
| `processing_jobs` | Phase 2 job queue | unique active `dedupe_key`; `max_attempts`; `estimated_cost_usd`; `approved_by` |
| `sync_records` | companion / plug-in history (Phase 4) | |
| `audit_logs` | every insert/update/delete on key tables | written only by trigger |

### `photos` columns (grouped)

- **Identity:** `id`, `source_catalog_id`, `lr_source_id` (xmpMM:OriginalDocumentID / DocumentID), `lr_instance_id`, `original_filename` (crs:RawFileName when present), `exported_filename`, `relative_path`, `checksum_sha256` (unique per workspace), `perceptual_hash` (64-bit dHash)
- **Time:** `capture_at` (immutable once set), `capture_at_raw` (EXIF string), `capture_at_corrected` (user), `imported_at`, `last_synced_at`
- **Context:** `event_id`, `venue_id`, `room_id`, `event_space_id`, `production_phase`, `import_batch_id`
- **Photographic equipment (EXIF — the camera that took the photo):** `exif_camera_make`, `exif_camera_model`, `exif_lens_model`, focal length, aperture, exposure, ISO, `metadata` (approved EXIF/IPTC/XMP JSON; GPS only if retention enabled)
- **Lightroom:** `lr_keywords[]`, `lr_rating`, `lr_label`, `lr_title`, `lr_caption`
- **Classification:** `ai_description`, `user_notes`, `classification_confidence`, `verification_status`, `is_favorite`, `confidentiality` (null = inherit event), `ai_processing_allowed`
- **File:** `width`, `height`, `file_size`, `storage_path`, `thumbnail_path`, `thumbnail_size`, `image_revision`, `had_gps`, `gps_retained`
- **Lifecycle:** `archive_status` (active / archived / deleted), `archived_at`

Equipment *visible in* the picture is never stored on the photo row — it lives in `photo_equipment_associations`, so observed equipment and EXIF equipment can't be confused.

## Functions (RPC)

| Function | Security | Use |
|---|---|---|
| `bootstrap_workspace(name)` | definer | first sign-in: workspace, owner membership, settings, default departments |
| `search_photos(workspace, query, filters, sort, limit, offset)` | invoker (RLS applies) | library, search, event/venue/equipment pages; returns photo, `match_reasons[]`, score, total |
| `search_terms(query)` | immutable | natural-language → required/soft terms |
| `dashboard_stats(workspace)` | invoker | live counts |
| `record_photo_revision(photo, fields, reason)` | invoker | Lightroom re-edit → new revision, classifications kept |
| `set_photo_archive_status(ids, status)` | invoker | delete / restore |
| `purge_deleted_photos(workspace, days)` | definer, owner-only | permanent removal; returns storage paths to delete |
| `record_photo_view(photo)` | invoker | recently viewed |
| `refresh_photo_search(photo)` | definer (trigger use) | rebuild search document |

## Indexes for large archives (100,000+ photos)

Composite `(workspace_id, capture)`, `(workspace_id, event_id, capture_at)`, checksum unique, `lr_source_id`, lower(filename)+capture, phase, favourites (partial), status, GIN on keywords, trigram on filename and on the search document, plus FK indexes. Galleries page through `search_photos` 120 rows at a time; the browser never holds the archive.
