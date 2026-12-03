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
