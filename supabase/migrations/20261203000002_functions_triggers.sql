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
