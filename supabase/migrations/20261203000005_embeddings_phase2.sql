-- TD Photo Archive — embedding tables for Phase 2 (semantic + visual search)
-- Migration 0005. Requires the pgvector extension (enabled by default on Supabase).
-- Tables are created now so the schema is complete; nothing writes to them until
-- Phase 2 is switched on. Dimensions are stored per row so providers stay interchangeable;
-- an index is created per (provider, model, dims) when Phase 2 is configured.

create extension if not exists vector;

create table public.text_embeddings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  source text not null check (source in ('ai_description', 'user_notes', 'combined')),
  provider text not null,
  model text not null,
  dims int not null,
  embedding vector not null,
  content_hash text not null,          -- skip re-embedding unchanged text
  created_at timestamptz not null default now(),
  unique (photo_id, source, provider, model)
);

-- Image embeddings are a separate table: text-description vectors are NOT treated
-- as visual similarity (spec §14).
create table public.image_embeddings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  image_revision int not null,
  provider text not null,
  model text not null,
  dims int not null,
  cross_modal boolean not null default false,  -- true when the model shares a text/image space (e.g. CLIP-family)
  embedding vector not null,
  created_at timestamptz not null default now(),
  unique (photo_id, image_revision, provider, model)
);

alter table public.text_embeddings enable row level security;
alter table public.image_embeddings enable row level security;

do $$
declare t text;
begin
  foreach t in array array['text_embeddings', 'image_embeddings'] loop
    execute format('create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.can_edit_workspace(workspace_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.can_edit_workspace(workspace_id))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.can_edit_workspace(workspace_id))', t || '_delete', t);
  end loop;
end $$;

revoke all on public.text_embeddings, public.image_embeddings from anon;
grant select, insert, update, delete on public.text_embeddings, public.image_embeddings to authenticated;
