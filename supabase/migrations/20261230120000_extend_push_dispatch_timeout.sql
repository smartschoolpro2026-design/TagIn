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
    timeout_milliseconds := 10000
  ) into v_request_id;

  return new;
exception
  when others then
    raise warning 'TagIn push dispatch could not be queued (SQLSTATE %).', SQLSTATE;
    return new;
end;
$function$;
