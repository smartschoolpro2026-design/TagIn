-- Keep the public RPC as an invoker. The private implementation remains
-- SECURITY DEFINER because it writes to the protected audit log, and it
-- performs its own auth.uid(), active-account, and school/platform-admin checks.
--
-- The authenticated role needs EXECUTE on the private implementation for the
-- invoker wrapper to delegate to it. The private schema is not exposed through
-- the Supabase Data API, and the helper rejects unauthenticated callers.

grant execute on function private.record_audit_export_attempt(
  uuid, text, integer, jsonb, boolean
) to authenticated;

create or replace function public.record_audit_export_attempt(
  p_school_id uuid,
  p_format text,
  p_record_count integer,
  p_filters jsonb,
  p_success boolean
) returns void
language sql
security invoker
set search_path = ''
as $$
  select private.record_audit_export_attempt(
    p_school_id, p_format, p_record_count, p_filters, p_success
  );
$$;

revoke all on function public.record_audit_export_attempt(
  uuid, text, integer, jsonb, boolean
) from public, anon;

grant execute on function public.record_audit_export_attempt(
  uuid, text, integer, jsonb, boolean
) to authenticated;
