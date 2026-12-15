import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseAnonKey, supabaseUrl } from './supabase';

export type StudentExportFormat = 'pdf' | 'csv';

type StudentExportOptions = {
  client: SupabaseClient;
  schoolId: string;
  password: string;
  format: StudentExportFormat;
  recordCount: number;
  filters: Record<string, string | number | null>;
};

/**
 * Verify the currently signed-in administrator without replacing the active
 * Supabase session, then require the export audit record before any file is
 * produced. The password is sent only to Supabase Auth and is never stored.
 */
export async function verifyAndRecordStudentExport({
  client,
  schoolId,
  password,
  format,
  recordCount,
  filters,
}: StudentExportOptions): Promise<void> {
  const { data, error: userError } = await client.auth.getUser();
  const user = data.user;
  if (userError || !user) {
    throw new Error('Your TagIn session could not be verified. Sign in again and retry.');
  }

  // TagIn uses phone-first sign-in where available, with email as a fallback.
  const identity = user.phone
    ? { phone: user.phone }
    : user.email
      ? { email: user.email }
      : null;
  if (!identity) {
    throw new Error('This account has no phone or email sign-in identity for password verification. Export is blocked.');
  }

  let response: Response;
  try {
    response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: supabaseAnonKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...identity, password }),
    });
    // Consume and discard the temporary Auth response. Never install its
    // session in the running app or expose its access/refresh tokens.
    await response.text();
  } catch {
    throw new Error('TagIn could not verify your password because the connection failed. Please try again.');
  }

  if (!response.ok) {
    await client.rpc('record_audit_export_attempt', {
      p_school_id: schoolId,
      p_format: format,
      p_record_count: recordCount,
      p_filters: filters,
      p_success: false,
    });
    throw new Error('Password verification failed. No file was downloaded or printed.');
  }

  const { error: auditError } = await client.rpc('record_audit_export_attempt', {
    p_school_id: schoolId,
    p_format: format,
    p_record_count: recordCount,
    p_filters: filters,
    p_success: true,
  });
  if (auditError) {
    throw new Error('The export could not be recorded in the audit history, so no file was produced.');
  }
}
