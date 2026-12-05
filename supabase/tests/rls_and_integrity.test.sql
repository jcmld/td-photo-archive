-- RLS, import-integrity and classification-protection tests.
-- Run via supabase/tests/run_sql_tests.sh (fails on the first broken assertion).

\set userA '''aaaaaaaa-0000-4000-8000-000000000001'''
\set userB '''bbbbbbbb-0000-4000-8000-000000000002'''
\set userV '''cccccccc-0000-4000-8000-000000000003'''

insert into auth.users (id, email) values
  (:userA, 'a@test.local'), (:userB, 'b@test.local'), (:userV, 'viewer@test.local');

create or replace function pg_temp.assert(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'ASSERTION FAILED: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;
grant execute on function pg_temp.assert(boolean, text) to authenticated, anon;
set client_min_messages = notice;
\pset tuples_only on
\pset format unaligned

-- ===== User A: bootstrap and build a small record set =====================
set role authenticated;
select set_config('request.jwt.claim.sub', :userA, false);

select public.bootstrap_workspace('A archive') as ws_a \gset
select set_config('test.ws_a', :'ws_a', false);
select pg_temp.assert(public.bootstrap_workspace('again') = :'ws_a', 'bootstrap is idempotent');
select pg_temp.assert((select count(*) from departments where workspace_id = :'ws_a' and parent_id is null) = 17,
                      '17 default departments seeded');
select pg_temp.assert((select count(*) from departments d join departments p on p.id = d.parent_id
                        where p.name = 'LED' and d.workspace_id = :'ws_a') = 8, 'LED has 8 subcategories');

insert into venues (workspace_id, name, city, state) values (:'ws_a', 'Venetian Expo', 'Las Vegas', 'NV') returning id as venue_a \gset
insert into event_families (workspace_id, name, client) values (:'ws_a', 'Partner Summit', 'Client X') returning id as fam_a \gset
insert into events (workspace_id, name, event_family_id, edition_year, client, venue_id, start_date, end_date, confidentiality)
  values (:'ws_a', 'Partner Summit 2026', :'fam_a', 2026, 'Client X', :'venue_a', '2026-04-01', '2026-04-03', 'standard')
  returning id as event_a \gset
insert into event_spaces (workspace_id, event_id, space_type, name) values (:'ws_a', :'event_a', 'general_session', 'General Session')
  returning id as space_a \gset

insert into photos (workspace_id, original_filename, exported_filename, checksum_sha256, capture_at, capture_at_raw,
                    event_id, venue_id, event_space_id, lr_caption, lr_keywords, exif_camera_make, exif_camera_model,
                    storage_path, thumbnail_path, file_size)
values (:'ws_a', 'JM_0001.CR3', 'JM_0001.jpg', repeat('a', 64), '2026-04-01 09:15:00+00', '2026:04:01 09:15:00',
        :'event_a', :'venue_a', :'space_a', 'Curved wall from house left', '{"load-in","stage left"}', 'Canon', 'EOS R5',
        :'ws_a' || '/p1/r1_ref.jpg', :'ws_a' || '/p1/r1_thumb.jpg', 1000)
returning id as photo_a \gset

insert into photos (workspace_id, original_filename, exported_filename, checksum_sha256, capture_at, event_id, lr_caption)
values (:'ws_a', 'JM_0002.CR3', 'JM_0002.jpg', repeat('b', 64), '2026-04-02 10:00:00+00', :'event_a', 'FOH camera platform')
returning id as photo_b \gset

select id as dept_led_tiles from departments d where d.workspace_id = :'ws_a' and d.name = 'Tiles' \gset
select id as dept_cameras from departments d where d.workspace_id = :'ws_a' and d.name = 'Cameras' and parent_id is null \gset
insert into photo_department_associations (photo_id, department_id, workspace_id, source, verification_status)
  values (:'photo_a', :'dept_led_tiles', :'ws_a', 'user', 'verified');
insert into photo_department_associations (photo_id, department_id, workspace_id, source, verification_status)
  values (:'photo_b', :'dept_cameras', :'ws_a', 'user', 'verified');

insert into manufacturers (workspace_id, name) values (:'ws_a', 'ROE Visual') returning id as mfr_roe \gset
insert into equipment (workspace_id, manufacturer_id, model) values (:'ws_a', :'mfr_roe', 'Black Pearl BP2V2') returning id as eq_bp \gset
insert into photo_equipment_associations (workspace_id, photo_id, equipment_id, configuration, source, verification_status)
  values (:'ws_a', :'photo_a', :'eq_bp', 'curved, ground supported', 'user', 'verified') returning id as pea_a \gset

-- ----- search --------------------------------------------------------------
select pg_temp.assert((select count(*) from search_photos(:'ws_a', 'Show me curved ROE LED walls')) = 1,
                      'natural-language search finds the curved ROE LED photo only');
select pg_temp.assert((select match_reasons from search_photos(:'ws_a', 'curved ROE LED walls')) @> array['Equipment matched "roe"', 'Department matched "led"'],
                      'search returns why the photo matched');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', 'camera setups')) = 1,
                      'camera search matches the production-camera photo, not the EXIF camera that took a photo; "setups" is a soft word (acceptance test 7)');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', 'Partner Summit 2026')) = 2, 'event-name search');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', 'Venetian')) = 1, 'venue search');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null, jsonb_build_object('department_ids', jsonb_build_array(:'dept_cameras')))) = 1,
                      'department filter includes subcategories');
select pg_temp.assert((select (photo ->> 'id')::uuid from search_photos(:'ws_a', null, '{}', 'capture_asc') limit 1) = :'photo_a',
                      'chronological ordering (acceptance test 4)');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null, jsonb_build_object('event_ids', jsonb_build_array(:'event_a'), 'venue_id', :'venue_a'))) = 1,
                      'filter by event and venue (acceptance test 8)');

-- "no subcategory" filter: photo B is in Cameras (top level) only
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null, jsonb_build_object('department_no_sub', :'dept_cameras'))) = 1,
                      'department with no subcategory filter finds photos not yet in a subcategory');
select id as dept_led from departments where workspace_id = :'ws_a' and name = 'LED' and parent_id is null \gset
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null, jsonb_build_object('department_no_sub', :'dept_led'))) = 0,
                      'photo already in an LED subcategory is not listed as LED with no subcategory');

-- renaming a department refreshes the search index
update departments set name = 'LED Panels' where id = :'dept_led_tiles';
select pg_temp.assert((select count(*) from search_photos(:'ws_a', 'panels')) = 1, 'renamed subcategory is searchable');

-- ----- favorites ------------------------------------------------------------
update photos set is_favorite = true where id = :'photo_a';
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null, '{"favorites": true}')) = 1, 'favorites filter (acceptance test 9)');

-- ----- duplicate prevention --------------------------------------------------
do $$
begin
  insert into photos (workspace_id, original_filename, exported_filename, checksum_sha256)
  values ((select workspace_id from workspace_members where user_id = auth.uid()), 'copy.jpg', 'copy.jpg', repeat('a', 64));
  raise exception 'ASSERTION FAILED: duplicate checksum was accepted';
exception when unique_violation then
  raise notice 'ok - identical file cannot create a second record (acceptance test 10)';
end $$;

-- ----- classification correction + protection --------------------------------
update photo_department_associations set source = 'ai', verification_status = 'ai_suggested'
  where photo_id = :'photo_a' and department_id = :'dept_led_tiles';
select pg_temp.assert((select verification_status from photo_department_associations where photo_id = :'photo_a' and department_id = :'dept_led_tiles') = 'verified',
                      'AI cannot overwrite a verified classification');
-- user correction: move photo B from Cameras to Camera platforms
select id as dept_platforms from departments where workspace_id = :'ws_a' and name = 'Platforms'
  and parent_id = (select id from departments where workspace_id = :'ws_a' and name = 'Cameras') \gset
delete from photo_department_associations where photo_id = :'photo_b' and department_id = :'dept_cameras';
insert into photo_department_associations (photo_id, department_id, workspace_id) values (:'photo_b', :'dept_platforms', :'ws_a');
select pg_temp.assert((select count(*) from audit_logs where table_name = 'photo_department_associations' and action = 'delete') >= 1,
                      'classification correction is recorded in the audit log (acceptance test 11)');

-- ----- updated Lightroom edit keeps metadata ---------------------------------
update photos set user_notes = 'Used 30 lb ballast per plate' where id = :'photo_a';
select pg_temp.assert((select (r).image_revision from (select record_photo_revision(:'photo_a',
        jsonb_build_object('checksum_sha256', repeat('c', 64), 'storage_path', :'ws_a' || '/p1/r2_ref.jpg', 'lr_keywords', jsonb_build_array('curve'))) r) s) = 2,
                      'updated edit becomes revision 2');
select pg_temp.assert((select count(*) from photo_department_associations where photo_id = :'photo_a') = 1
                      and (select user_notes from photos where id = :'photo_a') = 'Used 30 lb ballast per plate'
                      and (select is_favorite from photos where id = :'photo_a')
                      and (select count(*) from photo_equipment_associations where photo_id = :'photo_a') = 1,
                      'classifications, notes, favorites and equipment survive an image update (acceptance test 12)');
select pg_temp.assert((select lr_keywords from photos where id = :'photo_a') @> '{"load-in","curve"}', 'Lightroom keywords merged, not replaced');
select pg_temp.assert((select count(*) from photo_revisions where photo_id = :'photo_a' and checksum_sha256 = repeat('a', 64)) = 1,
                      'previous file recorded in photo_revisions');

-- original capture time is immutable; corrections are stored separately
update photos set capture_at = '2030-01-01', capture_at_corrected = '2026-04-01 08:00+00' where id = :'photo_a';
select pg_temp.assert((select capture_at from photos where id = :'photo_a') = '2026-04-01 09:15:00+00'
                      and (select capture_at_corrected from photos where id = :'photo_a') = '2026-04-01 08:00+00',
                      'original capture timestamp retained; correction stored separately');

-- ----- storage path scoping ---------------------------------------------------
insert into storage.objects (bucket_id, name) values ('photo-archive', :'ws_a' || '/p1/r1_ref.jpg');

-- ----- recoverable deletion ---------------------------------------------------
select set_photo_archive_status(array[:'photo_b']::uuid[], 'deleted');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null)) = 1, 'deleted photos leave the library');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null, '{"archive_status": "deleted"}')) = 1, 'deleted photos are recoverable');
select set_photo_archive_status(array[:'photo_b']::uuid[], 'active');

select pg_temp.assert((dashboard_stats(:'ws_a') ->> 'total_photos')::int = 2
                      and (dashboard_stats(:'ws_a') ->> 'total_events')::int = 1
                      and (dashboard_stats(:'ws_a') -> 'years') = '[2026]'::jsonb,
                      'dashboard reflects actual records');

-- add a viewer to workspace A
reset role;
insert into workspace_members (workspace_id, user_id, role) values (:'ws_a', :userV, 'viewer');

-- ===== User B: must see nothing of A =========================================
set role authenticated;
select set_config('request.jwt.claim.sub', :userB, false);
select public.bootstrap_workspace('B archive') as ws_b \gset
select pg_temp.assert(:'ws_b' <> :'ws_a', 'second user gets a separate workspace');
select pg_temp.assert((select count(*) from photos where workspace_id = :'ws_a') = 0, 'user B cannot read A''s photos (acceptance test 13)');
select pg_temp.assert((select count(*) from events) = 0, 'user B sees no events of A');
select pg_temp.assert((select count(*) from search_photos(:'ws_a', null)) = 0, 'search RPC respects RLS');
select pg_temp.assert((select count(*) from storage.objects where name like :'ws_a' || '/%') = 0, 'user B cannot list A''s image files');
select pg_temp.assert((select count(*) from audit_logs where workspace_id = :'ws_a') = 0, 'user B cannot read A''s audit log');

do $$
begin
  insert into photos (workspace_id, original_filename, exported_filename, checksum_sha256)
  values (current_setting('test.ws_a')::uuid, 'x.jpg', 'x.jpg', repeat('d', 64));
  raise exception 'ASSERTION FAILED: B inserted into A';
exception when insufficient_privilege or check_violation or not_null_violation then
  raise notice 'ok - user B cannot write into A''s workspace';
end $$;

do $$
declare n int;
begin
  update photos set user_notes = 'hacked' where true;
  get diagnostics n = row_count;
  perform pg_temp.assert(n = 0, 'user B updates affect zero rows of A');
end $$;

do $$
begin
  insert into storage.objects (bucket_id, name)
  values ('photo-archive', current_setting('test.ws_a') || '/evil/x.jpg');
  raise exception 'ASSERTION FAILED: upload outside own workspace accepted';
exception when insufficient_privilege or check_violation then
  raise notice 'ok - uploads into another workspace''s folder are refused';
end $$;
do $$
begin
  insert into storage.objects (bucket_id, name) values ('photo-archive', 'not-a-workspace/x.jpg');
  raise exception 'ASSERTION FAILED: upload outside any workspace folder accepted';
exception when insufficient_privilege or check_violation then
  raise notice 'ok - uploads outside a workspace folder are refused';
end $$;

-- ===== Viewer on A: read-only ================================================
select set_config('request.jwt.claim.sub', :userV, false);
select pg_temp.assert((select count(*) from photos where workspace_id = :'ws_a') = 2, 'viewer can read workspace A');
do $$
declare n int;
begin
  update photos set is_favorite = false where true;
  get diagnostics n = row_count;
  perform pg_temp.assert(n = 0, 'viewer cannot modify photos');
end $$;

-- ===== Anonymous: nothing =====================================================
reset role;
set role anon;
do $$
begin
  perform count(*) from public.photos;
  raise exception 'ASSERTION FAILED: anon read photos';
exception when insufficient_privilege then
  raise notice 'ok - anonymous access is refused';
end $$;
reset role;
