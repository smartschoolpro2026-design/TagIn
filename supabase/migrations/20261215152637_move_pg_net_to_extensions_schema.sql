do $migration$
declare
  v_extension_schema text;
  v_pending_requests bigint;
begin
  select n.nspname
    into v_extension_schema
  from pg_extension e
  join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pg_net';

  if v_extension_schema = 'public' then
    select count(*) into v_pending_requests
    from net.http_request_queue;

    if v_pending_requests > 0 then
      raise exception 'Cannot relocate pg_net while % HTTP requests are pending.', v_pending_requests;
    end if;

    execute 'drop trigger if exists send_push_notification_after_insert on public.notifications';
    execute 'drop function if exists private.dispatch_notification_push()';
    execute 'drop extension pg_net';
    execute 'create extension pg_net with schema "extensions"';
  elsif v_extension_schema is null then
    execute 'create extension pg_net with schema "extensions"';
  end if;
end;
$migration$;

create or replace function private.dispatch_notification_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_secret text;
  v_request_id bigint;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets
  where name = 'tagin_push_webhook_secret'
  limit 1;

  if v_secret is null then
    return new;
  end if;

  select net.http_post(
    url := 'https://wlkqsivehfwogdquodxx.supabase.co/functions/v1/send-push-notification',
    body := jsonb_build_object(
      'record', jsonb_build_object(
        'id', new.id,
        'user_id', new.user_id,
        'student_id', new.student_id,
        'message', new.message,
        'created_at', new.created_at
      )
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-tagin-push-secret', v_secret
    ),
    timeout_milliseconds := 1000
  ) into v_request_id;

  return new;
exception
  when others then
    raise warning 'TagIn push dispatch could not be queued (SQLSTATE %).', SQLSTATE;
    return new;
end;
$function$;

drop trigger if exists send_push_notification_after_insert on public.notifications;
create trigger send_push_notification_after_insert
after insert on public.notifications
for each row execute function private.dispatch_notification_push();

revoke all on function private.dispatch_notification_push() from public, anon, authenticated;
