# Setup Checklist — services, credentials and steps you need to do

Everything here is a one-time setup. Phase 1 needs **one** online service (Supabase). No AI keys, no server.

## What you need

| # | Item | Cost | Why |
|---|---|---|---|
| 1 | **Supabase account + project** | Free tier to start. Pro (about $25/month) when you pass ~1 GB of images or want daily backups | Database, sign-in, private photo storage |
| 2 | **GitHub account** (you have `jcmld`) | Free | Code repository + GitHub Pages hosting |
| 3 | **Node.js 20 or newer** on your computer | Free | Only needed to run/build the app yourself; GitHub Actions can build it for you |
| 4 | Lightroom export preset | — | `docs/LIGHTROOM_EXPORT_PRESET.md` |

Rough storage guide: Standard Reference (2,048 px, quality 80) is about 0.5–1.5 MB per photo including its thumbnail, so 100,000 photos is roughly 50–150 GB. Supabase Pro includes 100 GB, and extra storage is billed per GB.

## Credentials — what goes where

| Value | Where you find it | Where it goes | Secret? |
|---|---|---|---|
| Project URL | Supabase → Project Settings → API | `.env.local` → `VITE_SUPABASE_URL`, GitHub repo secret of the same name | No (public) |
| `anon` public key | same page | `VITE_SUPABASE_ANON_KEY` (same places) | No (public; RLS protects data) |
| `service_role` key | same page | **Nowhere in this app.** Phase 2 worker only, in its server secrets | **YES — never put it in the website or the repo** |
| Database password | set when creating the project | password manager; only for `supabase db push` / backups | **YES** |

## Steps

### A. Create the Supabase project (10 minutes)
1. https://supabase.com → **New project**. Name: `td-photo-archive`. Region: closest to you (e.g. *West US*). Save the database password in your password manager.
2. **Authentication → Providers → Email**: keep enabled. Turn **"Allow new users to sign up" OFF** after you've created your own account, so nobody else can register.
3. **Authentication → URL Configuration**: set **Site URL** to where the app will live, e.g. `https://jcmld.github.io/td-photo-archive/` (add `http://localhost:5173` under *Redirect URLs* for local testing).

### B. Create the database tables (5 minutes)
Pick **one**:
- **Easiest:** Supabase → **SQL Editor** → New query → paste the contents of each file in `supabase/migrations/` **in order** (0001 → 0005) → **Run** each one.
- **With the Supabase CLI:** `npx supabase login` → `npx supabase link --project-ref <ref>` → `npx supabase db push`.

Check: **Table Editor** shows `photos`, `events`, … and **Storage** shows a private bucket `photo-archive`.

### C. Run it on your computer (optional)
```bash
cp .env.example .env.local        # then paste URL + anon key into it
npm install
npm run dev                        # opens http://localhost:5173
```
Create your account on the sign-in page, then turn sign-ups off (step A2).

### D. Publish on GitHub Pages
1. Create the repo `jcmld/td-photo-archive` and push this code to a working branch (e.g. `dev`).
2. Repo → **Settings → Secrets and variables → Actions** → add secrets `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
3. Repo → **Settings → Pages** → Source: **GitHub Actions**.
4. When you say "make it live": merge `dev` into `main`, then **Actions → Deploy to GitHub Pages → Run workflow**. (It never deploys on its own.)
5. The site is at `https://jcmld.github.io/td-photo-archive/`. On iPhone/iPad: Share → *Add to Home Screen* ("TD Photos").

Note: the repository can be public — it contains code only, never photos or keys. The website is publicly reachable, but shows nothing without signing in.

### E. Backups (recommended once you rely on it)
See README → *Backup*. In short: Supabase Pro daily backups + a monthly `pg_dump` + a copy of the storage bucket, and Lightroom remains the master copy of every photograph.

## Later phases — what they will need

| Phase | Additional service / credential |
|---|---|
| 2 AI | A vision AI API key (provider of your choice) and an image-embedding model; a small worker (Supabase Edge Function or hosted Node service). Keys stored as server secrets only. |
| 3 Reports | Nothing new |
| 4 Lightroom | Install the desktop companion and the `.lrplugin` on your computer; no new accounts |
| 5 TD apps | Same Supabase project; each TD app gets the URL + anon key |
