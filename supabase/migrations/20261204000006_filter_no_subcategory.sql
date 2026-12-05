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
