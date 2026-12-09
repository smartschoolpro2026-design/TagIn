alter table public.schools add column if not exists logo_url text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('school-branding', 'school-branding', true, 2097152, array['image/png','image/jpeg','image/webp','image/svg+xml'])
on conflict (id) do update
set public = true,
    file_size_limit = 2097152,
    allowed_mime_types = array['image/png','image/jpeg','image/webp','image/svg+xml'];

drop policy if exists "Platform admins upload school branding" on storage.objects;
create policy "Platform admins upload school branding"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'school-branding'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.platform_role = 'super_admin'
      and p.is_active = true
  )
);

drop policy if exists "Platform admins update school branding" on storage.objects;
create policy "Platform admins update school branding"
on storage.objects for update to authenticated
using (
  bucket_id = 'school-branding'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.platform_role = 'super_admin'
      and p.is_active = true
  )
)
with check (
  bucket_id = 'school-branding'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.platform_role = 'super_admin'
      and p.is_active = true
  )
);

drop policy if exists "Platform admins delete school branding" on storage.objects;
create policy "Platform admins delete school branding"
on storage.objects for delete to authenticated
using (
  bucket_id = 'school-branding'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.platform_role = 'super_admin'
      and p.is_active = true
  )
);
