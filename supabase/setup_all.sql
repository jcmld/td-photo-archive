-- TD Photo Archive — ALL database setup in one file (migrations in order).
-- Paste this whole file into Supabase → SQL Editor → New query → Run. Run it ONCE on a NEW project.
-- Existing projects: run only the newer migration files you haven't run yet.


-- ===================== supabase/migrations/20261203000001_core_schema.sql =====================
-- TD Photo Archive — core schema (Phase 1)
-- Migration 0001. Safe to run once on a fresh Supabase project.
-- Every table carries workspace_id so row-level security can scope all access.

create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------
create type public.confidentiality_level as enum ('standard', 'internal', 'restricted', 'local_only');
create type public.production_phase as enum (
  'site_survey', 'preproduction', 'load_in', 'rigging', 'installation', 'system_testing',
  'programming', 'rehearsals', 'show_days', 'strike', 'load_out', 'postproduction'
);
create type public.verification_status as enum ('unverified', 'ai_suggested', 'needs_review', 'verified', 'rejected');
create type public.archive_status as enum ('active', 'archived', 'deleted');
create type public.workspace_role as enum ('owner', 'editor', 'viewer');
create type public.import_item_status as enum ('pending', 'uploading', 'uploaded', 'duplicate', 'updated', 'needs_review', 'failed', 'skipped');
create type public.duplicate_kind as enum ('exact_duplicate', 'updated_edit', 'alternate_crop', 'virtual_copy', 'similar', 'independent');
create type public.note_category as enum ('observation', 'best_practice', 'installation_method', 'problem', 'corrective_action', 'recommendation', 'lessons_learned');
create type public.classification_source as enum ('user', 'ai', 'import', 'rule');

-- ---------------------------------------------------------------------------
-- Users and workspaces
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now()
);

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.workspace_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index workspace_members_user_idx on public.workspace_members (user_id);

create table public.app_settings (
  workspace_id uuid primary key references public.workspaces (id) on delete cascade,
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Venues, rooms, events
-- ---------------------------------------------------------------------------
create table public.venues (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  venue_type text not null default 'other'
    check (venue_type in ('convention_center', 'hotel', 'arena', 'theater', 'campus', 'outdoor', 'other')),
  address text,
  city text,
  state text,
  country text,
  loading_docks text,
  rigging_infrastructure text,
  power_locations text,
  foh_locations text,
  ceiling_conditions text,
  access_restrictions text,
  technical_notes text,
  related_documents jsonb not null default '[]'::jsonb,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index venues_ws_idx on public.venues (workspace_id, name);

create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  venue_id uuid not null references public.venues (id) on delete cascade,
  name text not null,
  room_type text not null default 'other'
    check (room_type in ('ballroom', 'meeting_room', 'exhibition_hall', 'theater', 'arena', 'exterior', 'back_of_house', 'other')),
  verified_dimensions text,   -- only user-entered, verified values; never inferred from photos
  technical_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (venue_id, name)
);
create index rooms_ws_idx on public.rooms (workspace_id);

create table public.event_families (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  client text,
  notes text,
  created_at timestamptz not null default now()
);
create unique index event_families_name_uq on public.event_families (workspace_id, lower(name));

create table public.events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  event_code text,                       -- user-facing Event ID (optional)
  name text not null,
  event_family_id uuid references public.event_families (id) on delete set null,
  edition_year int check (edition_year between 1950 and 2200),
  client text,
  production_company text,
  show_number text,
  event_type text,
  venue_id uuid references public.venues (id) on delete set null,
  city text,
  state text,
  country text,
  start_date date,
  end_date date,
  technical_director text,
  production_manager text,
  description text,
  confidentiality public.confidentiality_level not null default 'standard',
  cover_photo_id uuid,                   -- FK added after photos table
  production_notes text,
  lessons_learned text,
  related_documents jsonb not null default '[]'::jsonb,
  related_td_project_ids jsonb not null default '[]'::jsonb,
  archive_status public.archive_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index events_ws_date_idx on public.events (workspace_id, start_date desc);
create index events_family_idx on public.events (event_family_id);
create index events_venue_idx on public.events (venue_id);
create index events_name_trgm on public.events using gin (name gin_trgm_ops);

-- Production spaces inside an event (General Session, Breakout A, Registration...)
create table public.event_spaces (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  space_type text not null default 'custom'
    check (space_type in ('general_session', 'breakout', 'exhibition_hall', 'special_event', 'registration',
                          'backstage', 'production_office', 'exterior', 'custom')),
  name text not null,
  room_id uuid references public.rooms (id) on delete set null,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (event_id, name)
);
create index event_spaces_ws_idx on public.event_spaces (workspace_id);

-- ---------------------------------------------------------------------------
-- Departments (configurable hierarchy) and equipment
-- ---------------------------------------------------------------------------
create table public.departments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  parent_id uuid references public.departments (id) on delete cascade,  -- null = department, set = subcategory
  name text not null,
  slug text not null,
  icon text,
  sort_order int not null default 0,
  is_system boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index departments_name_uq on public.departments (workspace_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
create index departments_parent_idx on public.departments (parent_id);

create table public.equipment_categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  department_id uuid references public.departments (id) on delete set null,
  name text not null,
  created_at timestamptz not null default now()
);
create unique index equipment_categories_uq on public.equipment_categories (workspace_id, lower(name));

create table public.manufacturers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  aliases text[] not null default '{}',
  website text,
  created_at timestamptz not null default now()
);
create unique index manufacturers_uq on public.manufacturers (workspace_id, lower(name));

create table public.equipment (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  department_id uuid references public.departments (id) on delete set null,
  category_id uuid references public.equipment_categories (id) on delete set null,
  manufacturer_id uuid references public.manufacturers (id) on delete set null,
  model text not null,
  aliases text[] not null default '{}',
  specifications jsonb not null default '{}'::jsonb,  -- user-entered only
  specification_source text,
  verification_status public.verification_status not null default 'unverified',
  documentation_url text,
  representative_photo_id uuid,          -- FK added after photos table
  configuration_examples text,
  technical_notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index equipment_ws_idx on public.equipment (workspace_id);
create index equipment_model_trgm on public.equipment using gin (model gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- Import batches (declared before photos for FK)
-- ---------------------------------------------------------------------------
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  source text not null default 'files' check (source in ('files', 'folder', 'zip', 'manifest', 'companion', 'lr_plugin')),
  event_id uuid references public.events (id) on delete set null,
  venue_id uuid references public.venues (id) on delete set null,
  room_id uuid references public.rooms (id) on delete set null,
  event_space_id uuid references public.event_spaces (id) on delete set null,
  production_phase public.production_phase,
  status text not null default 'open' check (status in ('open', 'running', 'paused', 'completed', 'completed_with_errors', 'cancelled')),
  total_items int not null default 0,
  options jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create index import_batches_ws_idx on public.import_batches (workspace_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Photos
-- ---------------------------------------------------------------------------
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,

  -- source identity
  source_catalog_id text,                -- e.g. Lightroom catalog name / companion source
  lr_source_id text,                     -- persistent Lightroom/XMP identifier when available
  lr_instance_id text,                   -- xmpMM:InstanceID of this export (changes per edit)
  original_filename text not null,
  exported_filename text not null,
  relative_path text,                    -- folder path inside the import, preserved
  checksum_sha256 char(64) not null,
  perceptual_hash text,                  -- 64-bit dHash as 16 hex chars

  -- time
  capture_at timestamptz,                -- as recorded in the file (never overwritten)
  capture_at_raw text,                   -- original EXIF string
  capture_at_corrected timestamptz,      -- user correction, stored separately
  imported_at timestamptz not null default now(),
  last_synced_at timestamptz,
  import_batch_id uuid references public.import_batches (id) on delete set null,

  -- production context
  event_id uuid references public.events (id) on delete set null,
  venue_id uuid references public.venues (id) on delete set null,
  room_id uuid references public.rooms (id) on delete set null,
  event_space_id uuid references public.event_spaces (id) on delete set null,
  production_phase public.production_phase,

  -- photographic (EXIF) equipment — the camera that TOOK the picture.
  -- Equipment visible IN the picture lives in photo_equipment_associations.
  exif_camera_make text,
  exif_camera_model text,
  exif_lens_model text,
  exif_focal_length_mm numeric,
  exif_aperture numeric,
  exif_exposure_time text,
  exif_iso int,
  metadata jsonb not null default '{}'::jsonb,   -- approved EXIF/IPTC/XMP fields (no GPS unless permitted)

  -- Lightroom descriptive metadata
  lr_keywords text[] not null default '{}',
  lr_rating smallint check (lr_rating between -1 and 5),
  lr_label text,
  lr_title text,
  lr_caption text,

  -- classification
  ai_description text,
  ai_description_model text,
  user_notes text,
  classification_confidence numeric check (classification_confidence between 0 and 1),
  verification_status public.verification_status not null default 'unverified',
  is_favorite boolean not null default false,
  confidentiality public.confidentiality_level,   -- null = inherit from event
  ai_processing_allowed boolean not null default true,

  -- file
  width int,
  height int,
  file_size bigint,
  storage_path text,                     -- reference rendition in private storage
  thumbnail_path text,
  thumbnail_size bigint,
  image_revision int not null default 1,
  had_gps boolean not null default false,
  gps_retained boolean not null default false,

  archive_status public.archive_status not null default 'active',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- An identical file can only exist once per workspace.
create unique index photos_checksum_uq on public.photos (workspace_id, checksum_sha256);
create index photos_lr_source_idx on public.photos (workspace_id, lr_source_id) where lr_source_id is not null;
create index photos_filename_capture_idx on public.photos (workspace_id, lower(original_filename), capture_at);
create index photos_event_capture_idx on public.photos (workspace_id, event_id, capture_at);
create index photos_capture_idx on public.photos (workspace_id, coalesce(capture_at_corrected, capture_at) desc, id);
create index photos_venue_idx on public.photos (venue_id);
create index photos_room_idx on public.photos (room_id);
create index photos_phase_idx on public.photos (workspace_id, production_phase);
create index photos_favorite_idx on public.photos (workspace_id) where is_favorite;
create index photos_status_idx on public.photos (workspace_id, archive_status, verification_status);
create index photos_keywords_idx on public.photos using gin (lr_keywords);
create index photos_filename_trgm on public.photos using gin (original_filename gin_trgm_ops);

alter table public.events
  add constraint events_cover_photo_fk foreign key (cover_photo_id) references public.photos (id) on delete set null;
alter table public.equipment
  add constraint equipment_rep_photo_fk foreign key (representative_photo_id) references public.photos (id) on delete set null;

-- Search index kept in its own table so related-name changes (department renamed,
-- equipment confirmed) can refresh it without rewriting photo rows.
create table public.photo_search_index (
  photo_id uuid primary key references public.photos (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  parts jsonb not null default '{}'::jsonb,   -- {"Department": "...", "Equipment": "...", ...}
  document text not null default '',
  updated_at timestamptz not null default now()
);
create index photo_search_document_trgm on public.photo_search_index using gin (document gin_trgm_ops);
create index photo_search_ws_idx on public.photo_search_index (workspace_id);

create table public.photo_views (
  user_id uuid not null references auth.users (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (user_id, photo_id)
);
create index photo_views_recent_idx on public.photo_views (user_id, viewed_at desc);

create table public.photo_revisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  revision int not null,
  checksum_sha256 char(64) not null,
  exported_filename text,
  storage_path text,
  thumbnail_path text,
  width int,
  height int,
  file_size bigint,
  reason text,
  created_at timestamptz not null default now(),
  unique (photo_id, revision)
);

create table public.photo_department_associations (
  photo_id uuid not null references public.photos (id) on delete cascade,
  department_id uuid not null references public.departments (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source public.classification_source not null default 'user',
  confidence numeric check (confidence between 0 and 1),
  verification_status public.verification_status not null default 'verified',
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (photo_id, department_id)
);
create index pda_department_idx on public.photo_department_associations (department_id);

create table public.photo_equipment_associations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  equipment_id uuid references public.equipment (id) on delete set null,  -- null until matched to a confirmed record
  category_id uuid references public.equipment_categories (id) on delete set null,
  manufacturer_text text,
  model_text text,
  configuration text,
  quantity int,
  region jsonb,                          -- {x,y,w,h} normalised 0..1 when known
  evidence text,
  source public.classification_source not null default 'user',
  confidence numeric check (confidence between 0 and 1),
  verification_status public.verification_status not null default 'verified',
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pea_photo_idx on public.photo_equipment_associations (photo_id);
create index pea_equipment_idx on public.photo_equipment_associations (equipment_id);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);
create unique index tags_name_uq on public.tags (workspace_id, lower(name));

create table public.photo_tags (
  photo_id uuid not null references public.photos (id) on delete cascade,
  tag_id uuid not null references public.tags (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source public.classification_source not null default 'user',
  created_at timestamptz not null default now(),
  primary key (photo_id, tag_id)
);

-- AI results are stored raw and never applied automatically over verified data.
create table public.ai_classifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  provider text not null,
  model text not null,
  prompt_version text,
  status text not null default 'completed' check (status in ('completed', 'failed', 'superseded')),
  result jsonb not null,
  input_tokens int,
  output_tokens int,
  cost_usd numeric,
  created_at timestamptz not null default now()
);
create index ai_classifications_photo_idx on public.ai_classifications (photo_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Reference boards and technical notes (tables now; UI in Phase 3)
-- ---------------------------------------------------------------------------
create table public.reference_boards (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  template text,
  description text,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.reference_board_sections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  board_id uuid not null references public.reference_boards (id) on delete cascade,
  name text not null,
  sort_order int not null default 0
);

create table public.reference_board_photos (
  board_id uuid not null references public.reference_boards (id) on delete cascade,
  photo_id uuid not null references public.photos (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  section_id uuid references public.reference_board_sections (id) on delete set null,
  caption text,
  note text,
  sort_order int not null default 0,
  added_at timestamptz not null default now(),
  primary key (board_id, photo_id)
);

create table public.technical_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  target_type text not null check (target_type in ('photo', 'equipment', 'event', 'room', 'venue', 'reference_board')),
  target_id uuid not null,
  category public.note_category not null default 'observation',
  title text,
  body text not null,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index technical_notes_target_idx on public.technical_notes (workspace_id, target_type, target_id);

-- ---------------------------------------------------------------------------
-- Import items, processing jobs, sync records, audit log
-- ---------------------------------------------------------------------------
create table public.import_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  batch_id uuid not null references public.import_batches (id) on delete cascade,
  relative_path text not null,
  original_filename text not null,
  checksum_sha256 char(64),
  file_size bigint,
  status public.import_item_status not null default 'pending',
  duplicate_kind public.duplicate_kind,
  matched_photo_id uuid references public.photos (id) on delete set null,
  photo_id uuid references public.photos (id) on delete set null,
  planned_photo_id uuid,               -- id reserved before upload so retries reuse the same storage path
  error text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id, relative_path)
);
create index import_items_status_idx on public.import_items (batch_id, status);

create table public.processing_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  job_type text not null,
  status text not null default 'queued' check (status in ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')),
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text,
  attempts int not null default 0,
  max_attempts int not null default 3,
  locked_at timestamptz,
  locked_by text,
  error text,
  estimated_cost_usd numeric,
  approved_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  scheduled_at timestamptz not null default now(),
  finished_at timestamptz
);
-- Duplicate-job prevention: one active job per dedupe key.
create unique index processing_jobs_dedupe_uq on public.processing_jobs (workspace_id, dedupe_key)
  where dedupe_key is not null and status in ('queued', 'running', 'paused');

create table public.sync_records (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  source text not null check (source in ('companion', 'lr_plugin', 'web')),
  source_id text,
  photo_id uuid references public.photos (id) on delete set null,
  action text not null check (action in ('publish', 'republish', 'metadata_update', 'remove_request', 'remove_confirmed', 'restore', 'error')),
  status text not null default 'ok',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  workspace_id uuid,
  actor uuid,
  table_name text not null,
  record_id text,
  action text not null,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_ws_idx on public.audit_logs (workspace_id, created_at desc);
create index audit_logs_record_idx on public.audit_logs (table_name, record_id);

-- ===================== supabase/migrations/20261203000002_functions_triggers.sql =====================
-- TD Photo Archive — functions, triggers, search and workspace bootstrap
-- Migration 0002.

-- ---------------------------------------------------------------------------
-- Membership helpers (used by every RLS policy)
-- ---------------------------------------------------------------------------
create or replace function public.is_workspace_member(p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace and m.user_id = auth.uid()
  );
$$;

create or replace function public.can_edit_workspace(p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace and m.user_id = auth.uid() and m.role in ('owner', 'editor')
  );
$$;

create or replace function public.is_workspace_owner(p_workspace uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace and m.user_id = auth.uid() and m.role = 'owner'
  );
$$;

create or replace function public.try_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

-- ---------------------------------------------------------------------------
-- updated_at
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['venues','rooms','events','equipment','photos','photo_department_associations',
                           'photo_equipment_associations','reference_boards','technical_notes','import_items']
  loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Audit log
-- ---------------------------------------------------------------------------
create or replace function public.write_audit_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb;
  v_ws uuid;
  v_id text;
begin
  v_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_ws := public.try_uuid(v_row ->> 'workspace_id');
  v_id := coalesce(v_row ->> 'id', concat_ws(':', v_row ->> 'photo_id', v_row ->> 'department_id', v_row ->> 'board_id'));
  -- Skip no-op updates
  if tg_op = 'UPDATE' and to_jsonb(old) = to_jsonb(new) then
    return new;
  end if;
  insert into public.audit_logs (workspace_id, actor, table_name, record_id, action, old_data, new_data)
  values (v_ws, auth.uid(), tg_table_name, v_id, lower(tg_op),
          case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['events','event_families','event_spaces','venues','rooms','photos','departments','equipment',
                           'manufacturers','photo_department_associations','photo_equipment_associations',
                           'photo_tags','reference_boards','reference_board_photos','technical_notes','app_settings']
  loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.write_audit_log()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Protect verified classifications from automated overwrite
-- (spec §11: reprocessing must not overwrite verified user classifications)
-- ---------------------------------------------------------------------------
create or replace function public.protect_verified_classification()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if old.verification_status = 'verified' and new.source = 'ai' then
      return old;   -- silently keep the verified row
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if old.verification_status = 'verified' and coalesce(current_setting('app.actor_kind', true), '') = 'ai' then
      return null;  -- AI worker may not remove verified rows
    end if;
    return old;
  end if;
  return new;
end $$;

create trigger pda_protect_verified before update or delete on public.photo_department_associations
  for each row execute function public.protect_verified_classification();
create trigger pea_protect_verified before update or delete on public.photo_equipment_associations
  for each row execute function public.protect_verified_classification();

-- Photos: never let an automated update replace a user-entered description/notes.
create or replace function public.protect_photo_user_fields()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('app.actor_kind', true), '') = 'ai' then
    new.user_notes := old.user_notes;
    new.capture_at := old.capture_at;
    new.capture_at_corrected := old.capture_at_corrected;
    if old.verification_status = 'verified' then
      new.verification_status := old.verification_status;
      new.production_phase := old.production_phase;
    end if;
  end if;
  -- The original capture timestamp is immutable once recorded; corrections go to capture_at_corrected.
  if old.capture_at is not null and new.capture_at is distinct from old.capture_at then
    new.capture_at := old.capture_at;
  end if;
  return new;
end $$;

create trigger photos_protect_user_fields before update on public.photos
  for each row execute function public.protect_photo_user_fields();

-- ---------------------------------------------------------------------------
-- Search index maintenance
-- ---------------------------------------------------------------------------
create or replace function public.refresh_photo_search(p_photo uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_parts jsonb;
  v_ws uuid;
begin
  select p.workspace_id,
         jsonb_strip_nulls(jsonb_build_object(
           'Filename', nullif(concat_ws(' ', p.original_filename, p.exported_filename, p.relative_path), ''),
           'Title', p.lr_title,
           'Keywords', nullif(array_to_string(p.lr_keywords, ', '), ''),
           'Caption', p.lr_caption,
           'Notes', p.user_notes,
           'AI description', p.ai_description,
           'Camera (EXIF)', nullif(concat_ws(' ', p.exif_camera_make, p.exif_camera_model, p.exif_lens_model), ''),
           'Phase', replace(p.production_phase::text, '_', ' '),
           'Event', (select nullif(concat_ws(' ', e.name, e.client, e.show_number, e.event_code, e.event_type, f.name), '')
                     from events e left join event_families f on f.id = e.event_family_id where e.id = p.event_id),
           'Venue', (select nullif(concat_ws(' ', v.name, v.city, v.state), '') from venues v where v.id = p.venue_id),
           'Room', (select nullif(concat_ws(' ', r.name, s.name), '')
                    from (select 1) x
                    left join rooms r on r.id = p.room_id
                    left join event_spaces s on s.id = p.event_space_id),
           'Department', (select nullif(string_agg(distinct concat_ws(' ', parent.name, d.name), ', '), '')
                          from photo_department_associations a
                          join departments d on d.id = a.department_id
                          left join departments parent on parent.id = d.parent_id
                          where a.photo_id = p.id and a.verification_status <> 'rejected'),
           'Equipment', (select nullif(string_agg(distinct concat_ws(' ',
                                 m.name, array_to_string(m.aliases, ' '), eq.model, array_to_string(eq.aliases, ' '),
                                 c.name, a.manufacturer_text, a.model_text, a.configuration), ', '), '')
                         from photo_equipment_associations a
                         left join equipment eq on eq.id = a.equipment_id
                         left join manufacturers m on m.id = eq.manufacturer_id
                         left join equipment_categories c on c.id = coalesce(a.category_id, eq.category_id)
                         where a.photo_id = p.id and a.verification_status <> 'rejected'),
           'Tags', (select nullif(string_agg(t.name, ', '), '') from photo_tags pt join tags t on t.id = pt.tag_id where pt.photo_id = p.id)
         ))
    into v_ws, v_parts
  from photos p where p.id = p_photo;

  if v_ws is null then
    return;
  end if;

  insert into photo_search_index (photo_id, workspace_id, parts, document, updated_at)
  values (p_photo, v_ws, v_parts,
          lower((select coalesce(string_agg(value, ' '), '') from jsonb_each_text(v_parts))), now())
  on conflict (photo_id) do update
    set parts = excluded.parts, document = excluded.document, updated_at = now();
end $$;

create or replace function public.trg_refresh_photo_search_row()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.refresh_photo_search(old.photo_id);
    return old;
  end if;
  perform public.refresh_photo_search(new.photo_id);
  if tg_op = 'UPDATE' and old.photo_id <> new.photo_id then
    perform public.refresh_photo_search(old.photo_id);
  end if;
  return new;
end $$;

create or replace function public.trg_refresh_photo_search_photo()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.refresh_photo_search(new.id);
  return new;
end $$;

create trigger photos_search_refresh after insert or update of
  original_filename, exported_filename, relative_path, lr_title, lr_keywords, lr_caption, user_notes, ai_description,
  exif_camera_make, exif_camera_model, exif_lens_model, production_phase, event_id, venue_id, room_id, event_space_id
  on public.photos for each row execute function public.trg_refresh_photo_search_photo();

create trigger pda_search_refresh after insert or update or delete on public.photo_department_associations
  for each row execute function public.trg_refresh_photo_search_row();
create trigger pea_search_refresh after insert or update or delete on public.photo_equipment_associations
  for each row execute function public.trg_refresh_photo_search_row();
create trigger photo_tags_search_refresh after insert or update or delete on public.photo_tags
  for each row execute function public.trg_refresh_photo_search_row();

-- When a related record is renamed, refresh every photo that refers to it.
create or replace function public.trg_refresh_related_search()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_photo uuid;
begin
  for v_photo in
    select case tg_table_name
      when 'events' then p.id
      when 'venues' then p.id
      when 'rooms' then p.id
      when 'event_spaces' then p.id
    end
    from photos p
    where (tg_table_name = 'events' and p.event_id = new.id)
       or (tg_table_name = 'venues' and p.venue_id = new.id)
       or (tg_table_name = 'rooms' and p.room_id = new.id)
       or (tg_table_name = 'event_spaces' and p.event_space_id = new.id)
    union
    select a.photo_id from photo_department_associations a
      join departments d on d.id = a.department_id
      where tg_table_name = 'departments' and (d.id = new.id or d.parent_id = new.id)
    union
    select a.photo_id from photo_equipment_associations a
      left join equipment eq on eq.id = a.equipment_id
      where (tg_table_name = 'equipment' and a.equipment_id = new.id)
         or (tg_table_name = 'manufacturers' and eq.manufacturer_id = new.id)
         or (tg_table_name = 'equipment_categories' and (a.category_id = new.id or eq.category_id = new.id))
    union
    select pt.photo_id from photo_tags pt where tg_table_name = 'tags' and pt.tag_id = new.id
    union
    select p.id from photos p join events e on e.id = p.event_id
      where tg_table_name = 'event_families' and e.event_family_id = new.id
  loop
    if v_photo is not null then
      perform public.refresh_photo_search(v_photo);
    end if;
  end loop;
  return new;
end $$;

create trigger events_search_related after update of name, client, show_number, event_code, event_type, event_family_id on public.events
  for each row execute function public.trg_refresh_related_search();
create trigger venues_search_related after update of name, city, state on public.venues
  for each row execute function public.trg_refresh_related_search();
create trigger rooms_search_related after update of name on public.rooms
  for each row execute function public.trg_refresh_related_search();
create trigger event_spaces_search_related after update of name on public.event_spaces
  for each row execute function public.trg_refresh_related_search();
create trigger departments_search_related after update of name, parent_id on public.departments
  for each row execute function public.trg_refresh_related_search();
create trigger equipment_search_related after update of model, aliases, manufacturer_id, category_id on public.equipment
  for each row execute function public.trg_refresh_related_search();
create trigger manufacturers_search_related after update of name, aliases on public.manufacturers
  for each row execute function public.trg_refresh_related_search();
create trigger equipment_categories_search_related after update of name on public.equipment_categories
  for each row execute function public.trg_refresh_related_search();
create trigger tags_search_related after update of name on public.tags
  for each row execute function public.trg_refresh_related_search();
create trigger event_families_search_related after update of name on public.event_families
  for each row execute function public.trg_refresh_related_search();

-- ---------------------------------------------------------------------------
-- Query term normalisation for natural-language keyword search
-- "Show me curved ROE LED walls" -> {curved, roe, led, wall}
-- ---------------------------------------------------------------------------
create or replace function public.search_terms(p_query text)
returns table (term text, is_soft boolean) language sql immutable as $$
  with words as (
    select distinct w
    from regexp_split_to_table(lower(coalesce(p_query, '')), '[^[:alnum:]\.\-]+') as w
    where length(w) > 0
  ),
  filtered as (
    select w from words
    where w not in ('show','me','find','all','any','photo','photos','photograph','photographs','picture','pictures',
                    'image','images','of','the','a','an','with','for','from','in','at','on','and','or','to','my',
                    'examples','example','some','that','this','is','are','where','look','looking','get','give','list')
  )
  select case
           when w ~ '^[0-9]' then w
           when w ~ 'ies$' and length(w) > 4 then regexp_replace(w, 'ies$', 'y')
           when w ~ '(ss|us)$' then w
           when w ~ 's$' and length(w) > 3 then regexp_replace(w, 's$', '')
           else w
         end,
         w in ('setup','setups','configuration','configurations','config','configs','deployment','deployments',
               'installation','installations','layout','layouts','use','used','using','good','best')
  from filtered;
$$;

-- ---------------------------------------------------------------------------
-- search_photos: one entry point for Photo Library browsing and Intelligent Search.
-- Returns photo rows with "why it matched" reasons and the total count.
-- RLS applies because the function runs as the calling user (security invoker).
-- ---------------------------------------------------------------------------
create or replace function public.search_photos(
  p_workspace uuid,
  p_query text default null,
  p_filters jsonb default '{}'::jsonb,
  p_sort text default 'capture_desc',
  p_limit int default 100,
  p_offset int default 0
)
returns table (photo jsonb, match_reasons text[], score numeric, total_count bigint)
language plpgsql stable security invoker set search_path = public as $$
declare
  v_terms text[];
  v_soft text[];
  f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  select coalesce(array_agg(term) filter (where not is_soft), '{}'),
         coalesce(array_agg(term) filter (where is_soft), '{}')
    into v_terms, v_soft
  from public.search_terms(p_query);

  -- If the query is only soft words ("setups"), treat them as required.
  if cardinality(v_terms) = 0 and cardinality(v_soft) > 0 then
    v_terms := v_soft;
    v_soft := '{}';
  end if;

  return query
  with base as (
    select p.*, e.event_family_id as ev_family, e.client as ev_client,
           coalesce(p.confidentiality, e.confidentiality, 'standard') as eff_conf,
           si.parts as s_parts, coalesce(si.document, '') as s_doc
    from photos p
    left join events e on e.id = p.event_id
    left join photo_search_index si on si.photo_id = p.id
    where p.workspace_id = p_workspace
      and p.archive_status = coalesce((f ->> 'archive_status')::archive_status, 'active')
      and (not (f ? 'event_ids') or p.event_id = any (array(select jsonb_array_elements_text(f -> 'event_ids'))::uuid[]))
      and (not (f ? 'event_family_id') or e.event_family_id = (f ->> 'event_family_id')::uuid)
      and (not (f ? 'client') or e.client ilike (f ->> 'client'))
      and (not (f ? 'venue_id') or p.venue_id = (f ->> 'venue_id')::uuid)
      and (not (f ? 'room_id') or p.room_id = (f ->> 'room_id')::uuid)
      and (not (f ? 'event_space_id') or p.event_space_id = (f ->> 'event_space_id')::uuid)
      and (not (f ? 'phases') or p.production_phase::text = any (array(select jsonb_array_elements_text(f -> 'phases'))))
      and (not (f ? 'rating_min') or p.lr_rating >= (f ->> 'rating_min')::int)
      and (not (f ? 'verification') or p.verification_status::text = any (array(select jsonb_array_elements_text(f -> 'verification'))))
      and (not coalesce((f ->> 'favorites')::boolean, false) or p.is_favorite)
      and (not (f ? 'confidentiality') or coalesce(p.confidentiality, e.confidentiality, 'standard')::text = any (array(select jsonb_array_elements_text(f -> 'confidentiality'))))
      and (not (f ? 'date_from') or coalesce(p.capture_at_corrected, p.capture_at) >= (f ->> 'date_from')::timestamptz)
      and (not (f ? 'date_to') or coalesce(p.capture_at_corrected, p.capture_at) < ((f ->> 'date_to')::date + 1)::timestamptz)
      and (not (f ? 'department_ids') or exists (
            select 1 from photo_department_associations a join departments d on d.id = a.department_id
            where a.photo_id = p.id and a.verification_status <> 'rejected'
              and (d.id = any (array(select jsonb_array_elements_text(f -> 'department_ids'))::uuid[])
                   or d.parent_id = any (array(select jsonb_array_elements_text(f -> 'department_ids'))::uuid[]))))
      and (not coalesce((f ->> 'unclassified')::boolean, false) or not exists (
            select 1 from photo_department_associations a where a.photo_id = p.id))
      and (not (f ? 'equipment_id') or exists (
            select 1 from photo_equipment_associations a where a.photo_id = p.id and a.equipment_id = (f ->> 'equipment_id')::uuid))
      and (not (f ? 'manufacturer') or exists (
            select 1 from photo_equipment_associations a
            left join equipment eq on eq.id = a.equipment_id left join manufacturers m on m.id = eq.manufacturer_id
            where a.photo_id = p.id and (m.name ilike '%' || (f ->> 'manufacturer') || '%' or a.manufacturer_text ilike '%' || (f ->> 'manufacturer') || '%')))
      and (not (f ? 'model') or exists (
            select 1 from photo_equipment_associations a left join equipment eq on eq.id = a.equipment_id
            where a.photo_id = p.id and (eq.model ilike '%' || (f ->> 'model') || '%' or a.model_text ilike '%' || (f ->> 'model') || '%')))
      -- every required term must appear somewhere in the photo's search document
      and (cardinality(v_terms) = 0 or not exists (
            select 1 from unnest(v_terms) t where position(t in coalesce(si.document, '')) = 0))
  ),
  scored as (
    select b.*,
      (select coalesce(array_agg(distinct format('%s matched "%s"', kv.key, t) order by format('%s matched "%s"', kv.key, t)), '{}')
         from unnest(v_terms || v_soft) t
         cross join lateral jsonb_each_text(coalesce(b.s_parts, '{}'::jsonb)) kv
         where position(t in lower(kv.value)) > 0) as reasons,
      (select coalesce(sum(case kv.key
                 when 'Equipment' then 5 when 'Department' then 4 when 'Keywords' then 4 when 'Title' then 4
                 when 'Event' then 3 when 'Venue' then 3 when 'Room' then 3 when 'Caption' then 3 when 'Notes' then 3
                 when 'Tags' then 3 when 'AI description' then 2 else 1 end), 0)
         from unnest(v_terms || v_soft) t
         cross join lateral jsonb_each_text(coalesce(b.s_parts, '{}'::jsonb)) kv
         where position(t in lower(kv.value)) > 0)::numeric
        + case when b.verification_status = 'verified' then 0.5 else 0 end
        + coalesce(b.lr_rating, 0) * 0.1 as s
    from base b
  )
  select (to_jsonb(s.*) - 's_parts' - 's_doc' - 'reasons' - 's' - 'ev_family' - 'ev_client') as photo,
         s.reasons, s.s, count(*) over ()
  from scored s
  order by
    case when p_sort = 'relevance' then s.s end desc nulls last,
    case when p_sort = 'capture_asc' then coalesce(s.capture_at_corrected, s.capture_at) end asc nulls last,
    case when p_sort in ('capture_desc', 'relevance') then coalesce(s.capture_at_corrected, s.capture_at) end desc nulls last,
    case when p_sort = 'imported_desc' then s.imported_at end desc,
    case when p_sort = 'filename' then lower(s.original_filename) end asc,
    s.id
  limit least(greatest(p_limit, 1), 500) offset greatest(p_offset, 0);
end $$;

-- ---------------------------------------------------------------------------
-- Dashboard statistics — counts real rows only.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_stats(p_workspace uuid)
returns jsonb language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'total_photos', (select count(*) from photos where workspace_id = p_workspace and archive_status = 'active'),
    'total_events', (select count(*) from events where workspace_id = p_workspace and archive_status = 'active'),
    'total_venues', (select count(*) from venues where workspace_id = p_workspace and archived_at is null),
    'total_equipment', (select count(*) from equipment where workspace_id = p_workspace and archived_at is null),
    'total_departments', (select count(*) from departments where workspace_id = p_workspace and parent_id is null and archived_at is null),
    'years', (select coalesce(jsonb_agg(y order by y), '[]'::jsonb) from (
                select distinct extract(year from coalesce(capture_at_corrected, capture_at))::int as y
                from photos where workspace_id = p_workspace and archive_status = 'active'
                  and coalesce(capture_at_corrected, capture_at) is not null) yrs),
    'recently_imported_7d', (select count(*) from photos where workspace_id = p_workspace and imported_at > now() - interval '7 days' and archive_status = 'active'),
    'unclassified', (select count(*) from photos p where p.workspace_id = p_workspace and p.archive_status = 'active'
                       and not exists (select 1 from photo_department_associations a where a.photo_id = p.id)),
    'needs_verification', (select count(*) from photos where workspace_id = p_workspace and archive_status = 'active'
                       and verification_status in ('ai_suggested', 'needs_review')),
    'favorites', (select count(*) from photos where workspace_id = p_workspace and is_favorite and archive_status = 'active'),
    'deleted_recoverable', (select count(*) from photos where workspace_id = p_workspace and archive_status = 'deleted'),
    'storage_bytes', (select coalesce(sum(coalesce(file_size, 0) + coalesce(thumbnail_size, 0)), 0) from photos where workspace_id = p_workspace)
                   + (select coalesce(sum(coalesce(file_size, 0)), 0) from photo_revisions where workspace_id = p_workspace),
    'ai_jobs', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
                  select status, count(*) n from processing_jobs where workspace_id = p_workspace group by status) j),
    'department_counts', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'icon', d.icon, 'count', (
                              select count(distinct a.photo_id) from photo_department_associations a
                              join departments sd on sd.id = a.department_id
                              join photos p on p.id = a.photo_id and p.archive_status = 'active'
                              where sd.id = d.id or sd.parent_id = d.id)) order by d.sort_order), '[]'::jsonb)
                          from departments d where d.workspace_id = p_workspace and d.parent_id is null and d.archived_at is null)
  );
$$;

-- ---------------------------------------------------------------------------
-- Photo revisions: a re-exported Lightroom edit replaces the file but keeps
-- every classification, note, favorite and board membership.
-- ---------------------------------------------------------------------------
create or replace function public.record_photo_revision(p_photo uuid, p_new jsonb, p_reason text default 'updated_edit')
returns public.photos language plpgsql security invoker set search_path = public as $$
declare
  v_old public.photos;
  v_new public.photos;
begin
  select * into v_old from photos where id = p_photo for update;
  if not found then
    raise exception 'photo % not found', p_photo;
  end if;

  insert into photo_revisions (workspace_id, photo_id, revision, checksum_sha256, exported_filename, storage_path,
                               thumbnail_path, width, height, file_size, reason)
  values (v_old.workspace_id, v_old.id, v_old.image_revision, v_old.checksum_sha256, v_old.exported_filename,
          v_old.storage_path, v_old.thumbnail_path, v_old.width, v_old.height, v_old.file_size, p_reason);

  update photos set
    checksum_sha256 = coalesce(p_new ->> 'checksum_sha256', checksum_sha256),
    exported_filename = coalesce(p_new ->> 'exported_filename', exported_filename),
    lr_instance_id = coalesce(p_new ->> 'lr_instance_id', lr_instance_id),
    perceptual_hash = coalesce(p_new ->> 'perceptual_hash', perceptual_hash),
    storage_path = coalesce(p_new ->> 'storage_path', storage_path),
    thumbnail_path = coalesce(p_new ->> 'thumbnail_path', thumbnail_path),
    thumbnail_size = coalesce((p_new ->> 'thumbnail_size')::bigint, thumbnail_size),
    width = coalesce((p_new ->> 'width')::int, width),
    height = coalesce((p_new ->> 'height')::int, height),
    file_size = coalesce((p_new ->> 'file_size')::bigint, file_size),
    lr_rating = coalesce((p_new ->> 'lr_rating')::smallint, lr_rating),
    lr_title = coalesce(p_new ->> 'lr_title', lr_title),
    lr_caption = coalesce(p_new ->> 'lr_caption', lr_caption),
    lr_keywords = case when p_new ? 'lr_keywords'
                       then array(select distinct unnest(lr_keywords || array(select jsonb_array_elements_text(p_new -> 'lr_keywords'))))
                       else lr_keywords end,
    metadata = metadata || coalesce(p_new -> 'metadata', '{}'::jsonb),
    last_synced_at = now(),
    image_revision = v_old.image_revision + 1
  where id = p_photo
  returning * into v_new;

  return v_new;
end $$;

-- ---------------------------------------------------------------------------
-- Recoverable deletion
-- ---------------------------------------------------------------------------
create or replace function public.set_photo_archive_status(p_photo_ids uuid[], p_status public.archive_status)
returns int language plpgsql security invoker set search_path = public as $$
declare n int;
begin
  update photos set archive_status = p_status,
                    archived_at = case when p_status = 'active' then null else now() end
  where id = any (p_photo_ids);
  get diagnostics n = row_count;
  return n;
end $$;

-- Owner-only permanent purge of photos deleted more than p_days ago.
-- Returns the storage paths the client must remove from the bucket.
create or replace function public.purge_deleted_photos(p_workspace uuid, p_days int default 30)
returns text[] language plpgsql security definer set search_path = public as $$
declare v_paths text[];
begin
  if not public.is_workspace_owner(p_workspace) then
    raise exception 'only the workspace owner can permanently purge photos';
  end if;
  select coalesce(array_agg(x), '{}') into v_paths from (
    select unnest(array[p.storage_path, p.thumbnail_path]) x from photos p
      where p.workspace_id = p_workspace and p.archive_status = 'deleted' and p.archived_at < now() - make_interval(days => p_days)
    union all
    select unnest(array[r.storage_path, r.thumbnail_path]) from photo_revisions r join photos p on p.id = r.photo_id
      where p.workspace_id = p_workspace and p.archive_status = 'deleted' and p.archived_at < now() - make_interval(days => p_days)
  ) s where x is not null;
  delete from photos where workspace_id = p_workspace and archive_status = 'deleted' and archived_at < now() - make_interval(days => p_days);
  return v_paths;
end $$;

-- ---------------------------------------------------------------------------
-- Default classification hierarchy (spec §7). Configurable after seeding.
-- ---------------------------------------------------------------------------
create or replace function public.seed_default_departments(p_workspace uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_dept jsonb;
  v_sub text;
  v_id uuid;
  v_i int := 0;
  v_j int;
  v_data jsonb := '[
    {"n":"Cameras","i":"camera","s":["Camera bodies","Lenses","Tripods","Pedestals","Robotic cameras","CCUs","Platforms"]},
    {"n":"LED","i":"led","s":["Tiles","Processors","Distribution","Header bars","Ground plates","Curves","Support structures","Wiring"]},
    {"n":"Projection","i":"projector","s":["Projectors","Lenses","Screens","Towers","Stacking","Mounts"]},
    {"n":"Video Control","i":"switcher","s":["Switchers","Processors","Routers","Multiviewers","Racks","Playback"]},
    {"n":"Audio","i":"speaker","s":["Line arrays","Subwoofers","Front fills","Delay speakers","Consoles","Amplifiers","Microphones"]},
    {"n":"Lighting","i":"light","s":["Moving lights","Static fixtures","Consoles","Distribution","Networking","Followspots"]},
    {"n":"Rigging","i":"rigging","s":["Chain motors","Bridles","Shackles","Truss","Rigging points","Hardware"]},
    {"n":"Scenic","i":"scenic","s":["Stage sets","Fabrication","Finishes","Backdrops","Graphics"]},
    {"n":"Staging","i":"stage","s":["Decks","Stairs","Ramps","Platforms","Railings"]},
    {"n":"Power","i":"power","s":["Distribution","Feeder","Transformers","Cable routing"]},
    {"n":"Communications","i":"comms","s":["Intercom","Radios","Beltpacks","Antennas"]},
    {"n":"Networking","i":"network","s":["Switches","Fiber","Network racks","Signal infrastructure"]},
    {"n":"Seating","i":"seating","s":["Risers","Audience seating","Accessibility","Layouts"]},
    {"n":"Infrastructure","i":"infrastructure","s":["FOH","Backstage","Loading docks","Production offices"]},
    {"n":"Show Design","i":"design","s":["Completed rooms","Stage looks","Audience views"]},
    {"n":"Crew","i":"crew","s":["Production teams","Installation","Operations"]},
    {"n":"Safety","i":"safety","s":["Cable protection","Barricades","Access","Documented safety concerns"]}
  ]';
begin
  if exists (select 1 from departments where workspace_id = p_workspace) then
    return;
  end if;
  for v_dept in select * from jsonb_array_elements(v_data) loop
    v_i := v_i + 1;
    insert into departments (workspace_id, name, slug, icon, sort_order, is_system)
    values (p_workspace, v_dept ->> 'n', lower(regexp_replace(v_dept ->> 'n', '[^A-Za-z0-9]+', '-', 'g')), v_dept ->> 'i', v_i * 10, true)
    returning id into v_id;
    v_j := 0;
    for v_sub in select jsonb_array_elements_text(v_dept -> 's') loop
      v_j := v_j + 1;
      insert into departments (workspace_id, parent_id, name, slug, sort_order, is_system)
      values (p_workspace, v_id, v_sub, lower(regexp_replace(v_sub, '[^A-Za-z0-9]+', '-', 'g')), v_j * 10, true);
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- First sign-in: create the user's private workspace.
-- ---------------------------------------------------------------------------
create or replace function public.bootstrap_workspace(p_name text default 'My Production Archive')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_ws uuid;
begin
  if v_user is null then
    raise exception 'not authenticated';
  end if;

  select workspace_id into v_ws from workspace_members where user_id = v_user order by created_at limit 1;
  if v_ws is not null then
    return v_ws;
  end if;

  insert into profiles (id) values (v_user) on conflict (id) do nothing;
  insert into workspaces (name, created_by) values (coalesce(nullif(p_name, ''), 'My Production Archive'), v_user) returning id into v_ws;
  insert into workspace_members (workspace_id, user_id, role) values (v_ws, v_user, 'owner');
  insert into app_settings (workspace_id, settings) values (v_ws, jsonb_build_object(
    'export_profile', 'standard_reference',
    'reference_long_edge', 2048,
    'thumbnail_long_edge', 400,
    'jpeg_quality', 80,
    'retain_gps', false,
    'ai_provider', null,
    'ai_enabled', false
  ));
  perform public.seed_default_departments(v_ws);
  return v_ws;
end $$;

-- Record a view for "Recently viewed" on the dashboard.
create or replace function public.record_photo_view(p_photo uuid)
returns void language sql security invoker set search_path = public as $$
  insert into photo_views (user_id, photo_id, workspace_id)
  select auth.uid(), p.id, p.workspace_id from photos p where p.id = p_photo
  on conflict (user_id, photo_id) do update set viewed_at = now();
$$;

-- ===================== supabase/migrations/20261203000003_row_level_security.sql =====================
-- TD Photo Archive — row-level security (spec §26)
-- Migration 0003. Everything is private by default: a row is visible only to
-- members of its workspace; only owners/editors may change it.

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.audit_logs enable row level security;
alter table public.photo_search_index enable row level security;
alter table public.photo_views enable row level security;

create policy profiles_self on public.profiles
  for all to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy workspaces_member_read on public.workspaces
  for select to authenticated using (public.is_workspace_member(id));
create policy workspaces_owner_update on public.workspaces
  for update to authenticated using (public.is_workspace_owner(id)) with check (public.is_workspace_owner(id));
-- Workspaces are created only through bootstrap_workspace().

create policy members_read on public.workspace_members
  for select to authenticated using (public.is_workspace_member(workspace_id));
create policy members_owner_write on public.workspace_members
  for all to authenticated using (public.is_workspace_owner(workspace_id)) with check (public.is_workspace_owner(workspace_id));

-- Audit log: readable by members, written only by the security-definer trigger.
create policy audit_read on public.audit_logs
  for select to authenticated using (public.is_workspace_member(workspace_id));

-- Search index: read-only for members; maintained by triggers.
create policy search_index_read on public.photo_search_index
  for select to authenticated using (public.is_workspace_member(workspace_id));

create policy photo_views_self on public.photo_views
  for all to authenticated
  using (user_id = auth.uid() and public.is_workspace_member(workspace_id))
  with check (user_id = auth.uid() and public.is_workspace_member(workspace_id));

-- Standard workspace-scoped tables: members read, owners/editors write.
do $$
declare t text;
begin
  foreach t in array array[
    'app_settings','venues','rooms','event_families','events','event_spaces','departments','equipment_categories',
    'manufacturers','equipment','import_batches','photos','photo_revisions','photo_department_associations',
    'photo_equipment_associations','tags','photo_tags','ai_classifications','reference_boards',
    'reference_board_sections','reference_board_photos','technical_notes','import_items','processing_jobs','sync_records'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.is_workspace_member(workspace_id))', t || '_read', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.can_edit_workspace(workspace_id))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.can_edit_workspace(workspace_id)) with check (public.can_edit_workspace(workspace_id))', t || '_update', t);
  end loop;
end $$;

-- Deletes: editors may remove associations, notes and board items; permanent
-- deletion of photos, events and venues is owner-only (normal flow is archive_status).
do $$
declare t text;
begin
  foreach t in array array[
    'rooms','event_spaces','photo_department_associations','photo_equipment_associations','photo_tags',
    'reference_board_photos','reference_board_sections','technical_notes','import_items','tags'
  ] loop
    execute format('create policy %I on public.%I for delete to authenticated using (public.can_edit_workspace(workspace_id))', t || '_delete', t);
  end loop;
  foreach t in array array[
    'photos','photo_revisions','events','event_families','venues','departments','equipment','equipment_categories',
    'manufacturers','reference_boards','import_batches','ai_classifications','processing_jobs','sync_records','app_settings'
  ] loop
    execute format('create policy %I on public.%I for delete to authenticated using (public.is_workspace_owner(workspace_id))', t || '_delete', t);
  end loop;
end $$;

-- Anonymous users get nothing: no policies exist for the anon role.
revoke all on all tables in schema public from anon;
revoke execute on all functions in schema public from anon, public;
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on all functions in schema public to authenticated;

-- ===================== supabase/migrations/20261203000004_storage.sql =====================
-- TD Photo Archive — private image storage (spec §26)
-- Migration 0004. One private bucket. Object paths always start with the
-- workspace id:  {workspace_id}/{photo_id}/r{revision}_ref.jpg  and  _thumb.jpg
-- Images are only reachable with the user's session or a short-lived signed URL.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photo-archive', 'photo-archive', false, 52428800, array['image/jpeg'])
on conflict (id) do update set public = false;

create policy photo_archive_read on storage.objects
  for select to authenticated
  using (bucket_id = 'photo-archive'
         and public.is_workspace_member(public.try_uuid((storage.foldername(name))[1])));

create policy photo_archive_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'photo-archive'
              and public.can_edit_workspace(public.try_uuid((storage.foldername(name))[1])));

create policy photo_archive_update on storage.objects
  for update to authenticated
  using (bucket_id = 'photo-archive'
         and public.can_edit_workspace(public.try_uuid((storage.foldername(name))[1])))
  with check (bucket_id = 'photo-archive'
              and public.can_edit_workspace(public.try_uuid((storage.foldername(name))[1])));

-- Only the owner may permanently remove stored image files.
create policy photo_archive_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'photo-archive'
         and public.is_workspace_owner(public.try_uuid((storage.foldername(name))[1])));

-- ===================== supabase/migrations/20261203000005_embeddings_phase2.sql =====================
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

-- ===================== supabase/migrations/20261204000006_filter_no_subcategory.sql =====================
-- TD Photo Archive — migration 0006
-- Adds the "no subcategory" filter (e.g. LED photos not yet sorted into an LED subcategory)
-- to search_photos. Same function signature, so it replaces the old one in place. Safe to run once.

create or replace function public.search_photos(
  p_workspace uuid,
  p_query text default null,
  p_filters jsonb default '{}'::jsonb,
  p_sort text default 'capture_desc',
  p_limit int default 100,
  p_offset int default 0
)
returns table (photo jsonb, match_reasons text[], score numeric, total_count bigint)
language plpgsql stable security invoker set search_path = public as $$
declare
  v_terms text[];
  v_soft text[];
  f jsonb := coalesce(p_filters, '{}'::jsonb);
begin
  select coalesce(array_agg(term) filter (where not is_soft), '{}'),
         coalesce(array_agg(term) filter (where is_soft), '{}')
    into v_terms, v_soft
  from public.search_terms(p_query);

  -- If the query is only soft words ("setups"), treat them as required.
  if cardinality(v_terms) = 0 and cardinality(v_soft) > 0 then
    v_terms := v_soft;
    v_soft := '{}';
  end if;

  return query
  with base as (
    select p.*, e.event_family_id as ev_family, e.client as ev_client,
           coalesce(p.confidentiality, e.confidentiality, 'standard') as eff_conf,
           si.parts as s_parts, coalesce(si.document, '') as s_doc
    from photos p
    left join events e on e.id = p.event_id
    left join photo_search_index si on si.photo_id = p.id
    where p.workspace_id = p_workspace
      and p.archive_status = coalesce((f ->> 'archive_status')::archive_status, 'active')
      and (not (f ? 'event_ids') or p.event_id = any (array(select jsonb_array_elements_text(f -> 'event_ids'))::uuid[]))
      and (not (f ? 'event_family_id') or e.event_family_id = (f ->> 'event_family_id')::uuid)
      and (not (f ? 'client') or e.client ilike (f ->> 'client'))
      and (not (f ? 'venue_id') or p.venue_id = (f ->> 'venue_id')::uuid)
      and (not (f ? 'room_id') or p.room_id = (f ->> 'room_id')::uuid)
      and (not (f ? 'event_space_id') or p.event_space_id = (f ->> 'event_space_id')::uuid)
      and (not (f ? 'phases') or p.production_phase::text = any (array(select jsonb_array_elements_text(f -> 'phases'))))
      and (not (f ? 'rating_min') or p.lr_rating >= (f ->> 'rating_min')::int)
      and (not (f ? 'verification') or p.verification_status::text = any (array(select jsonb_array_elements_text(f -> 'verification'))))
      and (not coalesce((f ->> 'favorites')::boolean, false) or p.is_favorite)
      and (not (f ? 'confidentiality') or coalesce(p.confidentiality, e.confidentiality, 'standard')::text = any (array(select jsonb_array_elements_text(f -> 'confidentiality'))))
      and (not (f ? 'date_from') or coalesce(p.capture_at_corrected, p.capture_at) >= (f ->> 'date_from')::timestamptz)
      and (not (f ? 'date_to') or coalesce(p.capture_at_corrected, p.capture_at) < ((f ->> 'date_to')::date + 1)::timestamptz)
      and (not (f ? 'department_ids') or exists (
            select 1 from photo_department_associations a join departments d on d.id = a.department_id
            where a.photo_id = p.id and a.verification_status <> 'rejected'
              and (d.id = any (array(select jsonb_array_elements_text(f -> 'department_ids'))::uuid[])
                   or d.parent_id = any (array(select jsonb_array_elements_text(f -> 'department_ids'))::uuid[]))))
      -- "LED — no subcategory": in the department itself but in none of its subcategories
      and (not (f ? 'department_no_sub') or (
            exists (select 1 from photo_department_associations a
                    where a.photo_id = p.id and a.verification_status <> 'rejected'
                      and a.department_id = (f ->> 'department_no_sub')::uuid)
            and not exists (select 1 from photo_department_associations a join departments d on d.id = a.department_id
                    where a.photo_id = p.id and a.verification_status <> 'rejected'
                      and d.parent_id = (f ->> 'department_no_sub')::uuid)))
      and (not coalesce((f ->> 'unclassified')::boolean, false) or not exists (
            select 1 from photo_department_associations a where a.photo_id = p.id))
      and (not (f ? 'equipment_id') or exists (
            select 1 from photo_equipment_associations a where a.photo_id = p.id and a.equipment_id = (f ->> 'equipment_id')::uuid))
      and (not (f ? 'manufacturer') or exists (
            select 1 from photo_equipment_associations a
            left join equipment eq on eq.id = a.equipment_id left join manufacturers m on m.id = eq.manufacturer_id
            where a.photo_id = p.id and (m.name ilike '%' || (f ->> 'manufacturer') || '%' or a.manufacturer_text ilike '%' || (f ->> 'manufacturer') || '%')))
      and (not (f ? 'model') or exists (
            select 1 from photo_equipment_associations a left join equipment eq on eq.id = a.equipment_id
            where a.photo_id = p.id and (eq.model ilike '%' || (f ->> 'model') || '%' or a.model_text ilike '%' || (f ->> 'model') || '%')))
      -- every required term must appear somewhere in the photo's search document
      and (cardinality(v_terms) = 0 or not exists (
            select 1 from unnest(v_terms) t where position(t in coalesce(si.document, '')) = 0))
  ),
  scored as (
    select b.*,
      (select coalesce(array_agg(distinct format('%s matched "%s"', kv.key, t) order by format('%s matched "%s"', kv.key, t)), '{}')
         from unnest(v_terms || v_soft) t
         cross join lateral jsonb_each_text(coalesce(b.s_parts, '{}'::jsonb)) kv
         where position(t in lower(kv.value)) > 0) as reasons,
      (select coalesce(sum(case kv.key
                 when 'Equipment' then 5 when 'Department' then 4 when 'Keywords' then 4 when 'Title' then 4
                 when 'Event' then 3 when 'Venue' then 3 when 'Room' then 3 when 'Caption' then 3 when 'Notes' then 3
                 when 'Tags' then 3 when 'AI description' then 2 else 1 end), 0)
         from unnest(v_terms || v_soft) t
         cross join lateral jsonb_each_text(coalesce(b.s_parts, '{}'::jsonb)) kv
         where position(t in lower(kv.value)) > 0)::numeric
        + case when b.verification_status = 'verified' then 0.5 else 0 end
        + coalesce(b.lr_rating, 0) * 0.1 as s
    from base b
  )
  select (to_jsonb(s.*) - 's_parts' - 's_doc' - 'reasons' - 's' - 'ev_family' - 'ev_client') as photo,
         s.reasons, s.s, count(*) over ()
  from scored s
  order by
    case when p_sort = 'relevance' then s.s end desc nulls last,
    case when p_sort = 'capture_asc' then coalesce(s.capture_at_corrected, s.capture_at) end asc nulls last,
    case when p_sort in ('capture_desc', 'relevance') then coalesce(s.capture_at_corrected, s.capture_at) end desc nulls last,
    case when p_sort = 'imported_desc' then s.imported_at end desc,
    case when p_sort = 'filename' then lower(s.original_filename) end asc,
    s.id
  limit least(greatest(p_limit, 1), 500) offset greatest(p_offset, 0);
end $$;
