# TD Photo Archive

**Production Reference & Event History** · v1.0.0 (Phase 1) · part of the TD application family (TD LED, TD Projection, TD Audio, TD Lighting, TD Planner)

A private, searchable library of your production photographs. Lightroom Classic stays the master catalog. This app keeps reduced reference copies and organises them by event, venue, room, production phase, department and equipment, so you can find a useful technical photo without scrolling through thousands.

---

## In plain language

- **You export JPEGs from Lightroom** with the preset in `docs/LIGHTROOM_EXPORT_PRESET.md`, then drop the folder onto the **Import** page.
- The app **reads** those files (it never changes or deletes them), pulls out the date, camera, Lightroom title/caption/keywords/rating, **removes GPS**, makes a thumbnail, and checks for duplicates **before** anything is uploaded.
- Photos go into **your private storage** (Supabase). Only you can see them after signing in, on laptop, tablet or phone.
- You tag photos with **departments** (Cameras, LED, Audio…) and **equipment** (e.g. ROE BP2V2). Then **Search** finds them, for example "curved ROE LED walls", "camera platform FOH", "Venetian". It tells you *why* each photo matched.
- Re-export an edited photo from Lightroom and import it again: the archive **updates the same record** and keeps your tags and notes.

**What's not built yet** (visible in the menu as "Planned"): AI auto-classification and visual "find similar" (Phase 2); timelines, reference boards, compare and PDF reports (Phase 3); the Lightroom plug-in and desktop sync app (Phase 4); links from the other TD apps (Phase 5). See `docs/IMPLEMENTATION_PLAN.md`.

---

## Try it without any setup (demo mode)

If no Supabase project is configured, the app opens in **Demo mode**: everything runs in your browser tab, starts empty, and is gone when you reload. Import a few of your own JPEG exports to try the workflow. Nothing is uploaded.

```bash
npm install
npm run dev          # http://localhost:5173  → "Open demo archive"
```

---

## Install & configure (real, private archive)

Full step-by-step with screenshots-level detail: **`docs/SETUP_CHECKLIST.md`**. Summary:

1. **Supabase project** (free to start) → Project Settings → API: copy the *Project URL* and *anon public* key.
2. **Create the tables:** run `supabase/migrations/*.sql` in order in the Supabase SQL Editor, or `npx supabase link --project-ref <ref> && npx supabase db push`.
3. **Environment:** `cp .env.example .env.local` and paste the two values.
4. `npm install && npm run dev`, create your account, then turn **sign-ups off** in Supabase → Authentication.

Environment variables (`.env.example`):

| Variable | Meaning |
|---|---|
| `VITE_SUPABASE_URL` | Supabase project URL (public) |
| `VITE_SUPABASE_ANON_KEY` | Supabase anon key (public; data is protected by row-level security) |
| `VITE_BASE_PATH` | `/td-photo-archive/` on GitHub Pages, `/` elsewhere |
| `VITE_DEMO_MODE` | `true` forces demo mode |

Never put the Supabase **service_role** key, database password or any AI key in `.env.local` or the repository. Everything prefixed `VITE_` ends up in the public website.

---

## Deploy (GitHub Pages)

1. Push to a working branch. **CI** (`.github/workflows/ci.yml`) runs typecheck, unit tests, database/RLS tests and a build on every push.
2. Add repo secrets `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`; Settings → Pages → Source: *GitHub Actions*.
3. To go live: merge into `main`. The deploy workflow runs automatically on `main` only (it can also be re-run from Actions → Deploy to GitHub Pages).

Any static host works (Netlify, Cloudflare Pages, Vercel): build command `npm run build`, output `dist`, same environment variables, base path `/`.

---

## Development

```bash
npm run dev          # local dev server
npm run typecheck    # TypeScript
npm test             # import-integrity, duplicate-detection, upload/resume tests (Node, no browser)
npm run test:sql     # applies all migrations to a throwaway Postgres and runs RLS/data-access tests
                     #   needs PGHOST/PGPORT/PGUSER for a local PostgreSQL 15+ (pg_trgm, pgcrypto; pgvector optional)
npm run build        # production build → dist/
npm run fixtures     # regenerate tests/fixtures (needs `npm i -D sharp`)
```

Code map: `docs/IMPLEMENTATION_PLAN.md` §2. Data model: `docs/DATABASE_SCHEMA.md`. Decisions and limitations: `docs/ARCHITECTURE_DECISIONS.md`.

**Rules for changes**
- Database changes = **new** numbered file in `supabase/migrations/` (never edit an applied one) + a test in `supabase/tests/`.
- Unfinished modules stay behind `src/lib/featureFlags.ts` and show as "Planned".
- No fictional records in production. The demo backend starts empty.
- Bump `package.json`, `src/lib/version.ts`, `CHANGELOG.md` together.

### What the tests cover (spec §31)

| Area | Tests |
|---|---|
| Import integrity | EXIF/XMP/IPTC extraction, GPS removal without touching source bytes, ZIP structure, manifests, record mapping |
| Duplicate detection | exact re-import skipped, updated edit, alternate crop, virtual copies, filename-only ≠ duplicate, perceptual similarity |
| Upload recovery | transient errors retried, failed items resumed, pause/resume, no duplicates on resume, Local Only never uploaded |
| Authentication & data access | another user sees/writes nothing (tables, search RPC, audit log, storage), viewer is read-only, anonymous refused |
| Data rules | verified classifications protected from AI, capture time immutable, revisions keep metadata, recoverable delete, real dashboard counts |

---

## Security & privacy

- Sign-in required; every table and the image bucket use **row-level security** scoped to your workspace.
- Images are only served through **expiring signed URLs** (1 hour).
- **Confidentiality** per event: Standard, Internal Use Only, Restricted (external AI disabled), Local Only (import refused until the Phase 4 desktop companion exists, so nothing is ever uploaded).
- GPS removed by default; Lightroom's *Remove Person Info* recommended; photos are never used to identify people.
- No public galleries. Search engines are told not to index the site.
- **Audit log** of every change; **recoverable deletion** (Library → Filters → *Show deleted* → Restore).
- CSV export excludes confidential events unless you explicitly include them.

---

## Backup

Lightroom is the master copy of every photograph. The archive adds classifications, notes and equipment links, and these need backing up.

1. **Supabase Pro** daily automatic backups (Project Settings → Database → Backups). The free tier has none.
2. **Monthly database dump** (keeps everything you typed):
   ```bash
   pg_dump "postgresql://postgres:<db-password>@db.<ref>.supabase.co:5432/postgres" \
     --schema=public --no-owner -Fc -f td-photo-archive-$(date +%F).dump
   ```
   Restore into a fresh project with `pg_restore --no-owner -d <connection> file.dump` after running the migrations.
3. **Images:** they can always be re-created by re-exporting from Lightroom. To keep a copy anyway, use the Supabase CLI: `npx supabase storage cp -r ss:///photo-archive ./photo-archive-backup --experimental`.
4. **Quick metadata copy:** Settings → *Export metadata CSV*.

---

## Limitations (v1.0.0)

See `docs/ARCHITECTURE_DECISIONS.md` → *Known limitations*. The main ones: search is keyword-based until Phase 2. Resuming an interrupted import means re-selecting the same files. Lightroom persistent IDs depend on the XMP Lightroom writes until the Phase 4 plug-in. This build was verified with stand-in type definitions, PostgreSQL 16 and a Chromium end-to-end run, but not yet against a live Supabase project, so run CI once after setup.

---

Prepared by John Morgan, Senior Technical Director, Encore.
