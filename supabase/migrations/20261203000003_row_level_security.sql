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
