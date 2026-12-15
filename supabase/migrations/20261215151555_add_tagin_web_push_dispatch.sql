create or replace function public.get_or_create_push_vapid_keys(
  p_candidate_public_key text,
  p_candidate_private_key text
)
returns table(public_key text, private_key text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_public text;
  v_private text;
begin
  if coalesce(length(p_candidate_public_key), 0) < 40
     or coalesce(length(p_candidate_private_key), 0) < 30 then
    raise exception 'Invalid VAPID key pair.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('tagin_push_vapid_keys', 0)
  );

  select decrypted_secret into v_public
  from vault.decrypted_secrets
  where name = 'tagin_vapid_public_key'
  limit 1;

  select decrypted_secret into v_private
  from vault.decrypted_secrets
  where name = 'tagin_vapid_private_key'
  limit 1;

  if v_public is null then
    perform vault.create_secret(
      p_candidate_public_key,
      'tagin_vapid_public_key',
      'TagIn Web Push VAPID public key'
    );
    v_public := p_candidate_public_key;
  end if;

  if v_private is null then
    perform vault.create_secret(
      p_candidate_private_key,
      'tagin_vapid_private_key',
      'TagIn Web Push VAPID private key'
    );
    v_private := p_candidate_private_key;
  end if;

  if v_public is null or v_private is null then
    raise exception 'VAPID keys are not available.';
  end if;

  return query select v_public, v_private;
end;
$function$;

revoke all on function public.get_or_create_push_vapid_keys(text, text) from public, anon, authenticated;
grant execute on function public.get_or_create_push_vapid_keys(text, text) to service_role;

create or replace function public.validate_push_webhook_secret(p_candidate_secret text)
returns boolean
language sql
security definer
set search_path = ''
as $function$
  select coalesce(
    exists (
      select 1
      from vault.decrypted_secrets
      where name = 'tagin_push_webhook_secret'
        and decrypted_secret = p_candidate_secret
    ),
    false
  );
$function$;

revoke all on function public.validate_push_webhook_secret(text) from public, anon, authenticated;
grant execute on function public.validate_push_webhook_secret(text) to service_role;

do $block$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'tagin_push_webhook_secret'
  ) then
    perform vault.create_secret(
      encode(gen_random_bytes(32), 'hex'),
      'tagin_push_webhook_secret',
      'Shared secret for the internal TagIn notification push webhook'
    );
  end if;
end;
$block$;

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions(user_id);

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
