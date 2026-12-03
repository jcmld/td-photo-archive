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
