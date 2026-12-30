import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? "";
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function decode(value: string): Uint8Array {
  const padded = value + "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
}
function encode(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function toJwk(publicKey: string, privateKey: string) {
  const point = decode(publicKey);
  const scalar = decode(privateKey);
  if (point.length !== 65 || point[0] !== 4 || scalar.length !== 32) throw new Error("Invalid VAPID key format.");
  const x = encode(point.slice(1, 33));
  const y = encode(point.slice(33, 65));
  const d = encode(scalar);
  return {
    publicKey: { kty: "EC", crv: "P-256", alg: "ES256", x, y, key_ops: ["verify"], ext: true } as JsonWebKey,
    privateKey: { kty: "EC", crv: "P-256", alg: "ES256", x, y, d, key_ops: ["sign"], ext: true } as JsonWebKey,
  };
}
async function loadVapidKeys() {
  const pair = await webpush.generateVapidKeys({ extractable: true });
  const exported = await webpush.exportVapidKeys(pair);
  const publicKey = await webpush.exportApplicationServerKey(pair);
  const privateKey = exported.privateKey.d;
  if (!privateKey) throw new Error("Unable to prepare VAPID keys.");
  const { data, error } = await admin.rpc("get_or_create_push_vapid_keys", {
    p_candidate_public_key: publicKey,
    p_candidate_private_key: privateKey,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.public_key || !row?.private_key) throw new Error("Push keys unavailable.");
  return webpush.importVapidKeys(toJwk(row.public_key, row.private_key), { extractable: false });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  if (!url || !anonKey || !serviceKey) return json({ error: "Push test is not configured." }, 503);
  try {
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in to TagIn before testing." }, 401);
    const token = authorization.slice(7);
    const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Your TagIn session is invalid. Sign in again." }, 401);

    const { data: rows, error } = await admin.from("push_subscriptions")
      .select("endpoint,subscription")
      .eq("user_id", authData.user.id)
      .like("endpoint", "%fcm.googleapis.com%")
      .order("created_at", { ascending: false })
      .limit(1);
    if (error) throw error;
    if (!rows?.length) return json({ sent: 0, expired: 0, failed: 0, androidSubscriptions: 0,
      message: "No Android FCM subscription is saved for this signed-in account." });

    const vapidKeys = await loadVapidKeys();
    const server = await webpush.ApplicationServer.new({
      contactInformation: "https://tagin.smartschoolpro2026.workers.dev/",
      vapidKeys,
    });
    const results = await Promise.allSettled(rows.map(async row => {
      const subscriber = server.subscribe(row.subscription);
      await subscriber.pushTextMessage(JSON.stringify({
        title: "TagIn Android test",
        body: "This is a test notification for this Android device. No attendance record was created.",
        url: "/",
      }), { ttl: 300, urgency: webpush.Urgency.High });
    }));
    const sent = results.filter(r => r.status === "fulfilled").length;
    const failed = results.filter(r => r.status === "rejected").length;
    return json({ sent, expired: 0, failed, androidSubscriptions: rows.length,
      message: "Test sent only to Android FCM subscriptions for this signed-in account. No attendance or inbox record was created." });
  } catch (error) {
    console.error("Android push test failed:", error);
    return json({ error: "The Android push test could not be sent." }, 500);
  }
});