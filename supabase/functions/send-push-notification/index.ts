import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

type PushKeys = { public_key: string; private_key: string };
type NotificationRecord = {
  id: string;
  user_id: string;
  student_id: string | null;
  message: string;
  created_at: string;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function getVapidKeys(): Promise<PushKeys> {
  const candidate = webpush.generateVAPIDKeys();
  const { data, error } = await admin.rpc("get_or_create_push_vapid_keys", {
    p_candidate_public_key: candidate.publicKey,
    p_candidate_private_key: candidate.privateKey,
  });
  if (error) throw error;
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.public_key || !row?.private_key) {
    throw new Error("Push notification keys could not be prepared.");
  }
  return { public_key: row.public_key, private_key: row.private_key };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (!supabaseUrl || !serviceRoleKey) return json({ error: "Push service is not configured." }, 503);

  try {
    if (req.method === "GET") {
      const keys = await getVapidKeys();
      return json({ publicKey: keys.public_key });
    }

    if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

    const webhookSecret = req.headers.get("x-tagin-push-secret") ?? "";
    if (!webhookSecret) return json({ error: "Unauthorized." }, 401);
    const { data: valid, error: validationError } = await admin.rpc(
      "validate_push_webhook_secret",
      { p_candidate_secret: webhookSecret },
    );
    if (validationError || valid !== true) return json({ error: "Unauthorized." }, 401);

    const payload = await req.json().catch(() => null);
    const record = payload?.record as NotificationRecord | undefined;
    if (
      !record || typeof record.id !== "string" ||
      typeof record.user_id !== "string" ||
      typeof record.message !== "string"
    ) return json({ error: "Invalid notification event." }, 400);

    const { data: rows, error: subscriptionsError } = await admin
      .from("push_subscriptions")
      .select("endpoint,subscription")
      .eq("user_id", record.user_id);

    if (subscriptionsError) throw subscriptionsError;
    if (!rows?.length) return json({ sent: 0, expired: 0 });

    const keys = await getVapidKeys();
    webpush.setVapidDetails(
      "https://tagin.smartschoolpro2026.workers.dev/",
      keys.public_key,
      keys.private_key,
    );

    let sent = 0;
    let expired = 0;
    const results = await Promise.allSettled(rows.map(async (row) => {
      try {
        await webpush.sendNotification(
          row.subscription,
          JSON.stringify({
            id: record.id,
            title: "TagIn – Family update",
            body: record.message,
            url: "/",
          }),
          { TTL: 3600 },
        );
        sent += 1;
      } catch (error) {
        const statusCode = Number((error as { statusCode?: number })?.statusCode ?? 0);
        if (statusCode === 404 || statusCode === 410) {
          const { error: deleteError } = await admin
            .from("push_subscriptions")
            .delete()
            .eq("endpoint", row.endpoint)
            .eq("user_id", record.user_id);
          if (deleteError) throw deleteError;
          expired += 1;
          return;
        }
        throw error;
      }
    }));

    const failed = results.filter((result) => result.status === "rejected").length;
    if (failed) console.error("Push delivery failures:", failed);
    return json({ sent, expired, failed });
  } catch (error) {
    console.error("Push notification handler failed:", error);
    return json({ error: "Push notification could not be processed." }, 500);
  }
});
