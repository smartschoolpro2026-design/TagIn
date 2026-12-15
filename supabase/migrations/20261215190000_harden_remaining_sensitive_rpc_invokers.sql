-- Move the remaining privileged public RPC implementations into the private
-- schema. Keep the public RPC signatures stable as SECURITY INVOKER wrappers.
-- Each private implementation retains the original authentication and
-- school/family authorization checks. No table data is modified.

create or replace function private.get_attendance_reconciliation_impl(p_school_id uuid)
returns table(
  student_id uuid,
  student_name text,
  class_name text,
  latest_event_type text,
  latest_event_at timestamp with time zone,
  previous_event_type text,
  has_duplicate_checkins boolean,
  has_invalid_checkouts boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode='28000';
  end if;
  if not (
    private.is_platform_admin()
    or private.has_school_role(p_school_id, array['school_admin']::public.membership_role[])
  ) then
    raise exception 'Only a school administrator can review attendance reconciliation.' using errcode='42501';
  end if;

  return query
  with base as (
    select e.id, e.student_id, e.event_type, e.created_at,
      lag(e.event_type) over (partition by e.school_id,e.student_id order by e.created_at,e.id) as prev_event
    from public.scan_events e
    where e.school_id=p_school_id and e.event_type in ('check_in','check_out')
  ),
  ranked as (
    select b.*,
      row_number() over (partition by b.student_id order by b.created_at desc,b.id desc) as rn
    from base b
  ),
  flags as (
    select b.student_id,
      bool_or(b.event_type='check_in' and b.prev_event='check_in') as duplicate_in,
      bool_or(b.event_type='check_out' and b.prev_event is distinct from 'check_in') as invalid_out
    from base b
    group by b.student_id
  )
  select s.id,s.full_name,coalesce(s.class_name,''),r.event_type,r.created_at,r.prev_event,
    coalesce(f.duplicate_in,false),coalesce(f.invalid_out,false)
  from public.students s
  left join ranked r on r.student_id=s.id and r.rn=1
  left join flags f on f.student_id=s.id
  where s.school_id=p_school_id and s.active=true
  order by case when r.event_type='check_in' then 0 else 1 end, r.created_at asc nulls last, s.full_name;
end;
$function$;

create or replace function private.get_or_create_parent_student_qr_impl(
  p_student_id uuid, p_token text, p_token_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_student public.students%rowtype;
  v_token text;
  v_hash text;
  v_reference text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select s.* into v_student
  from public.students s
  where s.id=p_student_id and s.active=true and exists (
    select 1
    from public.guardians g
    join public.student_guardians sg on sg.guardian_id=g.id and sg.school_id=g.school_id
    where g.user_id=auth.uid() and g.school_id=s.school_id and sg.student_id=s.id
  )
  limit 1;

  if not found then
    raise exception 'This child is not linked to your family account or is inactive';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_student.id::text,0));
  select q.token,q.token_hash,q.reference_code
    into v_token,v_hash,v_reference
  from private.student_qr_secrets q
  where q.student_id=v_student.id
  for update;

  if v_token is null then
    if coalesce(length(p_token),0)<40 or coalesce(length(p_token_hash),0)<>64 then
      raise exception 'Invalid QR credential';
    end if;
    v_token:=p_token;
    v_hash:=p_token_hash;
    v_reference:='TG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));

    update public.tags
      set status='revoked',revoked_at=now()
    where school_id=v_student.school_id
      and student_id=v_student.id
      and tag_type='bag'
      and status='active';

    insert into public.tags(school_id,student_id,token_hash,tag_type,status)
    values(v_student.school_id,v_student.id,v_hash,'bag','active');

    insert into private.student_qr_secrets(student_id,school_id,token,token_hash,reference_code)
    values(v_student.id,v_student.school_id,v_token,v_hash,v_reference);
  end if;

  return jsonb_build_object('token',v_token,'student_id',v_student.id,'reference_code',v_reference);
end;
$function$;

create or replace function private.get_or_create_student_qr_impl(
  p_student_id uuid, p_token text, p_token_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_student public.students%rowtype;
  v_token text;
  v_hash text;
  v_reference text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select s.* into v_student
  from public.students s
  where s.id=p_student_id and s.active=true;

  if not found then raise exception 'Student is unavailable'; end if;

  if not (
    private.is_platform_admin()
    or private.has_school_role(v_student.school_id,array['school_admin']::public.membership_role[])
  ) then
    raise exception 'Not permitted to manage this student QR';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_student.id::text,0));
  select q.token,q.token_hash,q.reference_code
    into v_token,v_hash,v_reference
  from private.student_qr_secrets q
  where q.student_id=v_student.id
  for update;

  if v_token is null then
    if coalesce(length(p_token),0)<40 or coalesce(length(p_token_hash),0)<>64 then
      raise exception 'Invalid QR credential';
    end if;
    v_token:=p_token;
    v_hash:=p_token_hash;
    v_reference:='TG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));

    update public.tags
      set status='revoked',revoked_at=now()
    where school_id=v_student.school_id
      and student_id=v_student.id
      and tag_type='bag'
      and status='active';

    insert into public.tags(school_id,student_id,token_hash,tag_type,status)
    values(v_student.school_id,v_student.id,v_hash,'bag','active');

    insert into private.student_qr_secrets(student_id,school_id,token,token_hash,reference_code)
    values(v_student.id,v_student.school_id,v_token,v_hash,v_reference);
  end if;

  return jsonb_build_object('token',v_token,'student_id',v_student.id,'reference_code',v_reference);
end;
$function$;

create or replace function private.replace_student_qr_impl(
  p_student_id uuid, p_token text, p_token_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_student public.students%rowtype;
  v_reference text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;

  select s.* into v_student
  from public.students s
  where s.id=p_student_id and s.active=true;

  if not found then raise exception 'Student is unavailable'; end if;

  if not (
    private.is_platform_admin()
    or private.has_school_role(v_student.school_id,array['school_admin']::public.membership_role[])
  ) then
    raise exception 'Not permitted to replace this student QR';
  end if;

  if coalesce(length(p_token),0)<40 or coalesce(length(p_token_hash),0)<>64 then
    raise exception 'Invalid QR credential';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_student.id::text,0));
  select q.reference_code into v_reference
  from private.student_qr_secrets q
  where q.student_id=v_student.id
  for update;

  if v_reference is null then
    v_reference:='TG-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  end if;

  update public.tags
    set status='revoked',revoked_at=now()
  where school_id=v_student.school_id
    and student_id=v_student.id
    and tag_type='bag'
    and status='active';

  insert into public.tags(school_id,student_id,token_hash,tag_type,status)
  values(v_student.school_id,v_student.id,p_token_hash,'bag','active');

  insert into private.student_qr_secrets(student_id,school_id,token,token_hash,reference_code,updated_at)
  values(v_student.id,v_student.school_id,p_token,p_token_hash,v_reference,now())
  on conflict(student_id) do update
    set school_id=excluded.school_id,token=excluded.token,token_hash=excluded.token_hash,updated_at=now();

  return jsonb_build_object('token',p_token,'student_id',v_student.id,'reference_code',v_reference);
end;
$function$;

-- Keep the privileged implementations inaccessible to PUBLIC and anon.
revoke all on function private.get_attendance_reconciliation_impl(uuid) from public, anon;
revoke all on function private.get_or_create_parent_student_qr_impl(uuid,text,text) from public, anon;
revoke all on function private.get_or_create_student_qr_impl(uuid,text,text) from public, anon;
revoke all on function private.replace_student_qr_impl(uuid,text,text) from public, anon;

grant execute on function private.get_attendance_reconciliation_impl(uuid) to authenticated;
grant execute on function private.get_or_create_parent_student_qr_impl(uuid,text,text) to authenticated;
grant execute on function private.get_or_create_student_qr_impl(uuid,text,text) to authenticated;
grant execute on function private.replace_student_qr_impl(uuid,text,text) to authenticated;

-- Stable public API: callers still use the same RPC names and argument shapes.
create or replace function public.get_attendance_reconciliation(p_school_id uuid)
returns table(
  student_id uuid,
  student_name text,
  class_name text,
  latest_event_type text,
  latest_event_at timestamp with time zone,
  previous_event_type text,
  has_duplicate_checkins boolean,
  has_invalid_checkouts boolean
)
language sql
security invoker
set search_path = ''
as $$
  select * from private.get_attendance_reconciliation_impl(p_school_id);
$$;

create or replace function public.get_or_create_parent_student_qr(
  p_student_id uuid, p_token text, p_token_hash text
) returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.get_or_create_parent_student_qr_impl(p_student_id,p_token,p_token_hash);
$$;

create or replace function public.get_or_create_student_qr(
  p_student_id uuid, p_token text, p_token_hash text
) returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.get_or_create_student_qr_impl(p_student_id,p_token,p_token_hash);
$$;

create or replace function public.replace_student_qr(
  p_student_id uuid, p_token text, p_token_hash text
) returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select private.replace_student_qr_impl(p_student_id,p_token,p_token_hash);
$$;

revoke all on function public.get_attendance_reconciliation(uuid) from public, anon;
revoke all on function public.get_or_create_parent_student_qr(uuid,text,text) from public, anon;
revoke all on function public.get_or_create_student_qr(uuid,text,text) from public, anon;
revoke all on function public.replace_student_qr(uuid,text,text) from public, anon;

grant execute on function public.get_attendance_reconciliation(uuid) to authenticated;
grant execute on function public.get_or_create_parent_student_qr(uuid,text,text) to authenticated;
grant execute on function public.get_or_create_student_qr(uuid,text,text) to authenticated;
grant execute on function public.replace_student_qr(uuid,text,text) to authenticated;
