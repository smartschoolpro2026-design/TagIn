import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.0";
const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function jsonResponse(status: number, body: Record<string, unknown>) { return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" } }); }
function normalizePhone(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 40) return null;
  let p = value.trim().replace(/[ ().-]/g, "");
  if (p.startsWith("00")) p = "+" + p.slice(2);
  if (p.length === 11 && p[0] === "0") p = "+234" + p.slice(1);
  if (!p.startsWith("+") || p.length < 9 || p.length > 16 || !Array.from(p.slice(1)).every(c => c >= "0" && c <= "9")) return null;
  return p;
}
async function authAlias(phone: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(phone));
  const hex = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  return "u-" + hex + "@login.tagin.invalid";
}
async function recordLoginAttempt(admin: ReturnType<typeof createClient>, phone: string, action: string) {
  const { data: target } = await admin.from("profiles").select("id,full_name").eq("phone", phone).maybeSingle();
  if (!target) {
    await admin.from("audit_logs").insert({ actor_user_id: null, action, entity_type: "auth_attempt", metadata: { reason: action === "auth.login_failed" ? "invalid_credentials" : "account_blocked", attempted_account_exists: false } });
    return;
  }
  const { data: memberships } = await admin.from("school_memberships").select("school_id").eq("user_id", target.id);
  const schoolIds = [...new Set((memberships ?? []).map(item => item.school_id))];
  const records = (schoolIds.length ? schoolIds : [null]).map(school_id => ({
    school_id, actor_user_id: null, action, entity_type: "auth_attempt", entity_id: target.id,
    metadata: { reason: action === "auth.login_failed" ? "invalid_credentials" : "account_blocked", attempted_account_exists: true, attempted_name: target.full_name },
  }));
  await admin.from("audit_logs").insert(records);
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse(405, { error: "Method not allowed" });
  let body: { phone?: unknown; password?: unknown; schoolSlug?: unknown };
  try { body = await req.json(); } catch { return jsonResponse(400, { error: "Invalid request" }); }
  const phone = normalizePhone(body.phone);
  const password = typeof body.password === "string" ? body.password : "";
  if (!phone || !password || password.length > 128) return jsonResponse(401, { error: "Phone number or password is incorrect" });
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return jsonResponse(503, { error: "Authentication service is temporarily unavailable. Please try again." });
  const admin = createClient(url, service, { auth: { autoRefreshToken: false, persistSession: false } });
  const client = createClient(url, anon, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = await authAlias(phone);
  let data;
  let error;
  try {
    const result = await client.auth.signInWithPassword({ email, password });
    data = result.data;
    error = result.error;
  } catch {
    return jsonResponse(503, { error: "TagIn could not reach its authentication service. Your password has not been rejected. Please try again shortly." });
  }
  if (error || !data?.session) {
    const status = typeof (error as { status?: unknown } | null)?.status === "number" ? (error as { status: number }).status : 0;
    if (status === 429) return jsonResponse(429, { error: "Too many sign-in attempts. Please wait a little and try again." });
    if (status === 400 || status === 401) {
      await recordLoginAttempt(admin, phone, "auth.login_failed");
      return jsonResponse(401, { error: "Phone number or password is incorrect" });
    }
    console.error("TagIn authentication provider failure", { status: status || "unknown" });
    return jsonResponse(503, { error: "TagIn's authentication service is temporarily unavailable. Your password has not been rejected. Please try again shortly." });
  }
  const { data: profile, error: profileError } = await admin.from("profiles").select("is_active,must_change_password,temporary_password_expires_at").eq("id", data.user.id).maybeSingle();
  if (profileError || !profile || profile.is_active !== true) {
    await recordLoginAttempt(admin, phone, "auth.login_blocked");
    return jsonResponse(403, { error: "This account is inactive. Contact your school administrator." });
  }
  if (profile.must_change_password && profile.temporary_password_expires_at && new Date(profile.temporary_password_expires_at).getTime() < Date.now()) {
    return jsonResponse(403, { error: "This temporary password has expired. Contact your school administrator to request a new one." });
  }

  if (body.schoolSlug !== undefined) {
    const schoolSlug = typeof body.schoolSlug === "string" ? body.schoolSlug.trim().toLowerCase() : "";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(schoolSlug)) {
      return jsonResponse(400, { error: "This school portal link is invalid." });
    }
    const { data: school, error: schoolError } = await admin.from("schools").select("id,status").eq("slug", schoolSlug).maybeSingle();
    if (schoolError) return jsonResponse(503, { error: "We could not verify this school portal. Please try again." });
    if (!school || school.status !== "active") return jsonResponse(403, { error: "This school portal is unavailable." });
    const [{ data: membership }, { data: guardian }] = await Promise.all([
      admin.from("school_memberships").select("id").eq("school_id", school.id).eq("user_id", data.user.id).eq("status", "active").maybeSingle(),
      admin.from("guardians").select("id").eq("school_id", school.id).eq("user_id", data.user.id).maybeSingle(),
    ]);
    if (!membership && !guardian) return jsonResponse(403, { error: "This account is not assigned to this school's portal. Check that you are using the correct school link." });
  }

  return jsonResponse(200, { session: data.session });
});