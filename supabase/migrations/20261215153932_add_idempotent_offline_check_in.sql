-- Offline check-in replay with server-side authorization and idempotency.
-- This is intentionally limited to school arrival events. Checkout and pickup
-- verification continue to require a live connection.

create or replace function private.record_offline_check_in(
  p_event_id uuid,
  p_school_id uuid,
  p_student_id uuid,
  p_token_hash text,
  p_captured_at timestamptz
)
returns public.scan_events
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_student public.students%rowtype;
  v_tag_id uuid := null;
  v_existing public.scan_events%rowtype;
  v_latest public.scan_events%rowtype;
  v_event public.scan_events%rowtype;
begin
  if v_actor is null then
    raise exception 'Authentication required.' using errcode = '28000';
  end if;

  if p_event_id is null or p_school_id is null or p_student_id is null or p_captured_at is null then
    raise exception 'Offline check-in details are incomplete.' using errcode = '22023';
  end if;

  if p_captured_at > now() + interval '5 minutes'
     or p_captured_at < now() - interval '24 hours' then
    raise exception 'This offline check-in is outside the allowed time window and needs staff review.'
      using errcode = '22023';
  end if;

  if not (
    private.is_platform_admin()
    or private.has_school_role(
      p_school_id,
      array['school_admin','gate_staff']::public.membership_role[]
    )
    or private.has_staff_permission(p_school_id, 'gate.scan')
    or private.has_staff_permission(p_school_id, 'gate.check_in')
  ) then
    raise exception 'You are not permitted to check students in for this school.'
      using errcode = '42501';
  end if;

  if p_token_hash is not null then
    if p_token_hash !~ '^[0-9a-f]{64}$' then
      raise exception 'The scanned student QR code is invalid.' using errcode = '22023';
    end if;

    select t.id
      into v_tag_id
    from public.tags t
    where t.school_id = p_school_id
      and t.student_id = p_student_id
      and t.token_hash = p_token_hash
      and t.status = 'active';

    if v_tag_id is null then
      raise exception 'The student QR code is no longer active. This check-in needs staff review.'
        using errcode = '22023';
    end if;
  end if;

  select s.*
    into v_student
  from public.students s
  where s.id = p_student_id
    and s.school_id = p_school_id
    and s.active = true
  for update;

  if not found then
    raise exception 'Active student not found in this school. This check-in needs staff review.'
      using errcode = 'P0002';
  end if;

  -- A retry with the same event ID returns the original row only when every
  -- identity field matches. A reused ID with different data is rejected.
  select e.*
    into v_existing
  from public.scan_events e
  where e.id = p_event_id;

  if found then
    if v_existing.school_id = p_school_id
       and v_existing.student_id = p_student_id
       and v_existing.event_type = 'check_in'
       and v_existing.scanned_by = v_actor
       and v_existing.tag_id is not distinct from v_tag_id
       and v_existing.created_at = p_captured_at then
      return v_existing;
    end if;

    raise exception 'This offline event ID has already been used for a different attendance record.'
      using errcode = '23505';
  end if;

  -- Never backdate an arrival over a later attendance action. Retain it on
  -- the device for staff review instead of changing the student's timeline.
  if exists (
    select 1
    from public.scan_events e
    where e.school_id = p_school_id
      and e.student_id = p_student_id
      and e.event_type in ('check_in','check_out')
      and e.created_at > p_captured_at
  ) then
    raise exception 'A newer attendance record exists. This offline check-in needs staff review.'
      using errcode = '23514';
  end if;

  select e.*
    into v_latest
  from public.scan_events e
  where e.school_id = p_school_id
    and e.student_id = p_student_id
    and e.event_type in ('check_in','check_out')
    and e.created_at <= p_captured_at
  order by e.created_at desc, e.id desc
  limit 1;

  if v_latest.event_type = 'check_in' then
    raise exception 'The student was already checked in at that time. This offline item needs staff review.'
      using errcode = '23505';
  end if;

  insert into public.scan_events (
    id, school_id, student_id, tag_id, event_type, scanned_by, created_at
  )
  values (
    p_event_id, p_school_id, p_student_id, v_tag_id, 'check_in', v_actor, p_captured_at
  )
  returning * into v_event;

  return v_event;
end;
$function$;

revoke all on function private.record_offline_check_in(uuid, uuid, uuid, text, timestamptz)
  from public, anon;
grant execute on function private.record_offline_check_in(uuid, uuid, uuid, text, timestamptz)
  to authenticated;

create or replace function public.record_offline_check_in(
  p_event_id uuid,
  p_school_id uuid,
  p_student_id uuid,
  p_token_hash text,
  p_captured_at timestamptz
)
returns public.scan_events
language sql
security invoker
set search_path = ''
as $function$
  select private.record_offline_check_in(
    p_event_id, p_school_id, p_student_id, p_token_hash, p_captured_at
  );
$function$;

revoke all on function public.record_offline_check_in(uuid, uuid, uuid, text, timestamptz)
  from public, anon;
grant execute on function public.record_offline_check_in(uuid, uuid, uuid, text, timestamptz)
  to authenticated;

comment on function public.record_offline_check_in(uuid, uuid, uuid, text, timestamptz)
  is 'Idempotently replays a previously captured offline student check-in. Never use for checkout or pickup.';
