-- Keep the same attendance recipients while including the verified pickup collector
-- in the canonical notification message used by both the in-app inbox and web push.
create or replace function private.notify_guardians_attendance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student_name text;
  v_collector_name text;
  v_message text;
begin
  if new.event_type not in ('check_in', 'check_out') then
    return new;
  end if;

  select s.full_name
  into v_student_name
  from public.students s
  where s.id = new.student_id
    and s.school_id = new.school_id;

  if v_student_name is null then
    return new;
  end if;

  if new.event_type = 'check_in' then
    v_message := v_student_name || ' has arrived at school.';
  else
    v_collector_name := nullif(btrim(new.collected_by_name), '');
    if v_collector_name is not null then
      v_message := v_student_name || ' has departed from school. Authorised pickup: ' || v_collector_name || '.';
    else
      v_message := v_student_name || ' has departed from school. Authorised pickup details were not recorded.';
    end if;
  end if;

  insert into public.notifications (user_id, student_id, message)
  select recipients.user_id, new.student_id, v_message
  from (
    select g.user_id
    from public.student_guardians sg
    join public.guardians g
      on g.id = sg.guardian_id
     and g.school_id = sg.school_id
    join public.profiles p
      on p.id = g.user_id
     and p.is_active = true
    where sg.student_id = new.student_id
      and sg.school_id = new.school_id

    union

    select sm.user_id
    from public.students s
    join public.school_classes c
      on c.id = s.class_id
     and c.school_id = s.school_id
    join public.school_memberships sm
      on sm.id = c.teacher_membership_id
     and sm.school_id = c.school_id
     and sm.role = 'staff'::public.membership_role
     and sm.status = 'active'::public.membership_status
    join public.profiles p
      on p.id = sm.user_id
     and p.is_active = true
    where s.id = new.student_id
      and s.school_id = new.school_id
  ) as recipients;

  return new;
end;
$$;

revoke all on function private.notify_guardians_attendance() from public, anon, authenticated;
