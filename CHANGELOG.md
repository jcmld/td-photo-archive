# Changelog

All notable changes. Versions follow [Semantic Versioning](https://semver.org): Phase completions bump the minor version.

## [1.0.6] — 2026-12-04

### Changed
- Library filters: **Department** and **Subcategory** are now two separate dropdowns. Department: All / None / departments A–Z. Subcategory (enabled once a department is chosen): All / None (no subcategory yet) / subcategories A–Z.

## [1.0.5] — 2026-12-04

### Changed
- Header and sidebar now match the TD family (TD Plan layout): 232 px left rail with the gold TD PHOTO icon, name and version; text menu with gold active bar and phase tags; storage note and sign-out at the bottom; sticky header with large gold title, live counts (or event details), "TD PHOTO" label and quick photo search. Phone: ☰ opens the rail.
- Sign-in screen uses the new TD PHOTO icon.
- Departments and subcategories are always listed alphabetically (filters, selection bar, Dashboard, Departments page, pickers, photo badges, thumbnail icons). Manual reordering removed.

## [1.0.4] — 2026-12-04

### Added
- Department filter: **None (no department yet)** as the second option, and **"<Department>: none (no subcategory yet)"** under each department's "(all)" option.
- Database migration 0006 (`search_photos` gains the `department_no_sub` filter).

## [1.0.3] — 2026-12-04

### Changed
- When the library is filtered to a department (or one of its subcategories), the selection bar offers that department's **subcategories** as one-click buttons, with "Show all departments" to switch back.

## [1.0.2] — 2026-12-04

### Added
- Photo Library **Select** mode: tap or click thumbnails to select them (works on iPad/iPhone); Cmd/Ctrl-click and Shift-click range on desktop; Cmd/Ctrl+A selects all on screen; Esc exits.
- **Select all N** matching photos (whole filtered set, up to 10,000), not only those on screen.
- **One-click department bar** for the selection: Add or Remove a department or subcategory on every selected photo; shows how many selected photos already have each one.
- Department icons on each thumbnail; **No department yet** quick filter in the toolbar.
- Bulk **Event / venue / room / phase** editor (venue and room can now be set independently of the event; fields can be cleared).

## [1.0.1] — 2026-12-04

### Changed
- New gold "TD PHOTO" app icon (home screen, browser tab, install icon).

## [1.0.0] — 2026-12-03 — Phase 1: Functional foundation

### Added
- Black & gold responsive interface (desktop, tablet, mobile) installable as a PWA ("TD Photos").
- Supabase sign-in (email + password, magic link) and a private workspace per user.
- Dashboard with live counts, department cards, active/upcoming and completed events, recently imported and recently viewed photos.
- Events: full production record (spec §6), event families for recurring shows, production spaces, confidentiality levels, cover photo, notes, lessons learned, related documents and TD project IDs.
- Photo Library: grid, list, contact sheet and full-screen views; paged loading; shift-click range selection; bulk assign event/space/phase/departments; favorites; recoverable delete/restore.
- Import: files, folders (structure kept), drag-and-drop, ZIP archives, CSV/JSON manifests; EXIF/XMP/IPTC extraction; GPS removed by default; preview with duplicate checks; folder-name event matching and automatic production spaces; retry, pause, resume.
- Duplicate detection: exact checksum, Lightroom/XMP source id, original filename + capture time, perceptual hash; updated edits become revisions that keep classifications, equipment, notes and favorites; alternate crops, virtual copies and look-alikes are flagged for review with a choice of target.
- Departments: default hierarchy from spec §7; add, rename, reorder, extend, archive.
- Equipment Library: records with user-entered specifications and a required source; create from a photo; link photos.
- Venues and rooms (basic library).
- Search: natural-language keyword search across metadata, departments, equipment, events, venues and notes, with "why it matched" on every result; all spec §13 filters except reference boards.
- Photo detail: zoom/pan, full screen, keyboard navigation, metadata editing, department and equipment editing, change history, revisions, EXIF camera kept separate from visible equipment.
- Settings: export profiles, GPS retention, CSV metadata export (confidential excluded unless authorised), feature status.
- Demo mode: in-browser demonstration environment, starts empty, nothing saved.
- Database: 5 migrations, RLS on every table and the storage bucket, audit log, protection triggers, search, dashboard, revision and purge functions.
- Tests: 33 unit/pipeline tests, 37 SQL/RLS checks, end-to-end browser run in demo mode.
- Docs: implementation plan, database schema, architecture decisions, setup checklist, Lightroom preset, draft API.

### Not yet available (shown as "Planned")
Phase 2 AI classification, OCR, semantic & visual search, review queue · Phase 3 timeline, boards, compare, PDF reports · Phase 4 Lightroom plug-in, desktop companion, Local Only · Phase 5 TD-app API.
