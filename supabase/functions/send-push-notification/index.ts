import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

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

function decodeBase64Url(value: string): Uint8Array {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeBase64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function vapidKeysToJwk(publicKey: string, privateKey: string) {
  const point = decodeBase64Url(publicKey);
  const scalar = decodeBase64Url(privateKey);
  if (point.length !== 65 || point[0] !== 4 || scalar.length !== 32) {
    throw new Error("Stored VAPID key format is invalid.");
  }

  const x = encodeBase64Url(point.slice(1, 33));
  const y = encodeBase64Url(point.slice(33, 65));
  const d = encodeBase64Url(scalar);
  return {
    publicKey: {
      kty: "EC",
      crv: "P-256",
      alg: "ES256",
      x,
      y,
      key_ops: ["verify"],
      ext: true,
    } as JsonWebKey,
    privateKey: {
      kty: "EC",
      crv: "P-256",
      alg: "ES256",
      x,
      y,
      d,
      key_ops: ["sign"],
      ext: true,
    } as JsonWebKey,
  };
}

async function getVapidKeys(): Promise<PushKeys> {
  const candidatePair = await webpush.generateVapidKeys({ extractable: true });
  const exported = await webpush.exportVapidKeys(candidatePair);
  const candidatePublic = await webpush.exportApplicationServerKey(candidatePair);
  const candidatePrivate = exported.privateKey.d;
  if (!candidatePrivate) throw new Error("A VAPID private key could not be generated.");

  const { data, error } = await admin.rpc("get_or_create_push_vapid_keys", {
    p_candidate_public_key: candidatePublic,
    p_candidate_private_key: candidatePrivate,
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
      await webpush.importVapidKeys(
        vapidKeysToJwk(keys.public_key, keys.private_key),
        { extractable: false },
      );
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

    // Enrich checkout push previews with the collector recorded on the
    // matching attendance event. Keep the stored/in-app notification unchanged.
    let pushBody = record.message;
    if (record.student_id) {
      const { data: checkout } = await admin
        .from("scan_events")
        .select("collected_by_name")
        .eq("student_id", record.student_id)
        .eq("event_type", "check_out")
        .lte("created_at", record.created_at)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (checkout?.collected_by_name?.trim()) {
        const { data: student } = await admin
          .from("students")
          .select("full_name")
          .eq("id", record.student_id)
          .maybeSingle();
        const collectorName = checkout.collected_by_name.trim();
        const studentName = student?.full_name?.trim();
        pushBody = studentName
          ? `Collected by ${collectorName} - ${studentName} signed out.`
          : `Collected by ${collectorName}. ${record.message}`;
      }
    }

    const { data: rows, error: subscriptionsError } = await admin
      .from("push_subscriptions")
      .select("endpoint,subscription")
      .eq("user_id", record.user_id);

    if (subscriptionsError) throw subscriptionsError;
    if (!rows?.length) return json({ sent: 0, expired: 0, failed: 0 });

    const keys = await getVapidKeys();
    const vapidKeys = await webpush.importVapidKeys(
      vapidKeysToJwk(keys.public_key, keys.private_key),
      { extractable: false },
    );
    const appServer = await webpush.ApplicationServer.new({
      contactInformation: "https://tagin.smartschoolpro2026.workers.dev/",
      vapidKeys,
    });

    let sent = 0;
    let expired = 0;
    const results = await Promise.allSettled(rows.map(async (row) => {
      try {
        const subscriber = appServer.subscribe(row.subscription);
        await subscriber.pushTextMessage(
          JSON.stringify({
            id: record.id,
            title: "TagIn – Family update",
            body: pushBody,
            url: "/",
          }),
          { ttl: 3600 },
        );
        sent += 1;
      } catch (error) {
        if (error instanceof webpush.PushMessageError && error.isGone()) {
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
