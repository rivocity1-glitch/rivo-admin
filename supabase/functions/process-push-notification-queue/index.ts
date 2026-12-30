import { createClient } from "npm:@supabase/supabase-js@2";

type QueueItem = {
  queue_id: string;
  notification_id: string;
  attempt_number: number;
};

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
};

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-push-dispatch-secret, authorization, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

let cachedAccessToken: { value: string; expiresAt: number } | null = null;
const FCM_REQUEST_TIMEOUT_MS = 8000;
const BATCH_CONCURRENCY = 8;

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function pemToBytes(pem: string): ArrayBuffer {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes.buffer;
}

async function getGoogleAccessToken(account: ServiceAccount): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.value;
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claims = base64Url(new TextEncoder().encode(JSON.stringify({
    iss: account.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: account.token_uri || "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })));
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(account.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned),
  ));
  const assertion = `${unsigned}.${base64Url(signature)}`;

  const response = await fetch(account.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const payload = await response.json();
  if (!response.ok || !payload.access_token) {
    throw new Error(`Google OAuth token exchange failed (${response.status}).`);
  }
  cachedAccessToken = {
    value: payload.access_token,
    expiresAt: Date.now() + Number(payload.expires_in || 3600) * 1000,
  };
  return payload.access_token as string;
}

async function resolveAuthUser(recipientType: string, recipientId: string) {
  const profiles: Record<string, { table: string; appId: string }> = {
    customer: { table: "customers", appId: "customer" },
    rider: { table: "riders", appId: "rider" },
    vendor: { table: "vendors", appId: "vendor" },
    admin: { table: "admin_users", appId: "admin" },
    picker: { table: "picker_profiles", appId: "lane" },
  };
  const profile = profiles[recipientType];
  if (!profile) return null;

  const { data, error } = await db.from(profile.table)
    .select("auth_user_id")
    .eq("id", recipientId)
    .maybeSingle();
  if (error) throw error;
  if (data?.auth_user_id) {
    return { authUserId: data.auth_user_id as string, appId: profile.appId };
  }

  // Picker notifications use vendor_workers.id as recipient_id. Picker profiles
  // receive Lane pushes; a vendor-owner self-pick uses the Vendor Portal instead.
  if (recipientType === "picker") {
    const { data: worker, error: workerError } = await db.from("vendor_workers")
      .select("auth_user_id")
      .eq("id", recipientId)
      .maybeSingle();
    if (workerError) throw workerError;
    if (!worker?.auth_user_id) return null;

    const { data: picker, error: pickerError } = await db.from("picker_profiles")
      .select("id")
      .eq("auth_user_id", worker.auth_user_id)
      .maybeSingle();
    if (pickerError) throw pickerError;
    if (picker) {
      return { authUserId: worker.auth_user_id as string, appId: "lane" };
    }

    const { data: vendor, error: vendorError } = await db.from("vendors")
      .select("id")
      .eq("auth_user_id", worker.auth_user_id)
      .maybeSingle();
    if (vendorError) throw vendorError;
    if (vendor) {
      return { authUserId: worker.auth_user_id as string, appId: "vendor" };
    }

    return { authUserId: worker.auth_user_id as string, appId: "lane" };
  }
  return null;
}

async function sendToFcm(
  projectId: string,
  accessToken: string,
  token: string,
  identifierType: string,
  platform: string,
  notification: any,
) {
  const data: Record<string, string> = {
    notification_id: String(notification.id),
    title: String(notification.title || "RivoCity").slice(0, 120),
    body: String(notification.message || "You have a new notification.").slice(0, 1000),
    type: String(notification.type || "general").slice(0, 64),
    priority: "normal",
    action_url: String(notification.action_url || "").slice(0, 1024),
    reference_id: String(notification.reference_id || "").slice(0, 128),
  };

  const target = identifierType === "fid" ? { fid: token } : { token };
  const message: Record<string, unknown> = { ...target, data };
  if (platform === "web") {
    // Web uses data-only messages; the service worker displays a normal shade notification.
    message.webpush = { headers: { TTL: "3600", Urgency: "normal" } };
  } else {
    message.notification = {
      title: data.title,
      body: data.body,
    };
    // Keep FCM transport priority high so Doze devices wake promptly while using
    // normal notification_priority so Android places alerts calmly in the shade
    // without intrusive heads-up or full-screen popups for routine order updates.
    message.android = {
      priority: "high",
      notification: {
        sound: "default",
        notification_priority: "PRIORITY_DEFAULT",
        tag: data.notification_id,
      },
    };
    if (platform === "ios") {
      message.apns = { headers: { "apns-priority": "10" }, payload: { aps: { sound: "default" } } };
    }
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FCM_REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ message }),
        signal: controller.signal,
      },
    );
  } catch (err) {
    clearTimeout(timeout);
    const reason = err instanceof Error ? err.message : "Network error contacting FCM";
    return { ok: false, invalidToken: false, permanentFailure: false, error: reason };
  }
  clearTimeout(timeout);

  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = body?.error;
    const code = String(error?.details?.[0]?.errorCode || error?.status || "");
    const errorMessage = String(error?.message || `FCM request failed (${response.status})`);
    const normalizedMessage = errorMessage.toLowerCase();
    const invalidToken = code === "UNREGISTERED"
      || code === "NOT_FOUND"
      || normalizedMessage === "notregistered"
      || normalizedMessage.includes("not registered")
      || normalizedMessage.includes("unregistered");
    const permanentFailure = invalidToken || code === "INVALID_ARGUMENT";
    console.warn("FCM delivery rejected", {
      notificationId: notification.id,
      recipientType: notification.recipient_type,
      targetProjectId: projectId,
      identifierType,
      platform,
      httpStatus: response.status,
      fcmStatus: String(error?.status || ""),
      fcmErrorCode: code,
      errorMessage,
    });
    const formattedError = code ? `${code}: ${errorMessage}` : errorMessage;
    return { ok: false, invalidToken, permanentFailure, error: formattedError };
  }
  return { ok: true, messageId: body?.name as string | undefined };
}

async function completeQueue(
  queueId: string,
  result: "sent" | "skipped" | "retry" | "failed",
  errorMessage: string | null,
) {
  const { error } = await db.rpc("complete_notification_push", {
    p_queue_id: queueId,
    p_result: result,
    p_error: errorMessage,
  });
  if (error) throw error;
}

async function processItem(item: QueueItem, account: ServiceAccount, accessToken: string) {
  const { data: notification, error: notificationError } = await db.from("notifications")
    .select("id,recipient_id,recipient_type,title,message,type,priority,reference_id,metadata,action_url,deleted_at")
    .eq("id", item.notification_id)
    .maybeSingle();

  if (notificationError) throw notificationError;
  if (!notification || notification.deleted_at) {
    await completeQueue(item.queue_id, "skipped", "Notification missing or deleted.");
    return "skipped";
  }

  const recipient = await resolveAuthUser(
    String(notification.recipient_type || ""),
    String(notification.recipient_id),
  );
  if (!recipient) {
    await completeQueue(item.queue_id, "skipped", "No matching authenticated recipient profile.");
    return "skipped";
  }

  const { data: devices, error: deviceError } = await db.from("push_device_tokens")
    .select("id,token,platform,identifier_type")
    .eq("auth_user_id", recipient.authUserId)
    .eq("app_id", recipient.appId)
    .eq("provider", "fcm")
    .eq("is_active", true);
  if (deviceError) throw deviceError;

  if (!devices?.length) {
    console.info("Push skipped: no active device token", {
      queueId: item.queue_id,
      notificationId: notification.id,
      recipientType: notification.recipient_type,
      appId: recipient.appId,
    });
    await completeQueue(item.queue_id, "skipped", "Recipient has no active FCM device token.");
    return "skipped";
  }

  // Send to all active devices for this recipient in parallel.
  const results = await Promise.all(
    devices.map(async (device) => ({
      device,
      result: await sendToFcm(
        account.project_id,
        accessToken,
        device.token,
        device.identifier_type,
        device.platform,
        notification,
      ),
    })),
  );

  let delivered = 0;
  let allPermanentFailures = true;
  const failures: string[] = [];
  const invalidTokenIds: string[] = [];

  for (const { device, result } of results) {
    if (result.ok) {
      delivered += 1;
      allPermanentFailures = false;
    } else {
      failures.push(result.error || "FCM delivery failed");
      if (!result.permanentFailure) {
        allPermanentFailures = false;
      }
      if (result.invalidToken) {
        invalidTokenIds.push(device.id);
      }
    }
  }

  if (invalidTokenIds.length > 0) {
    await db.from("push_device_tokens")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .in("id", invalidTokenIds);
  }

  if (delivered > 0) {
    console.info("Push delivered", {
      queueId: item.queue_id,
      notificationId: notification.id,
      recipientType: notification.recipient_type,
      appId: recipient.appId,
      delivered,
      failed: failures.length,
    });
    await completeQueue(
      item.queue_id,
      "sent",
      failures.length ? failures.join("; ").slice(0, 2000) : null,
    );
    return "sent";
  }

  const finalStatus = allPermanentFailures || item.attempt_number >= 5 ? "failed" : "retry";
  console.warn("Push delivery unsuccessful", {
    queueId: item.queue_id,
    notificationId: notification.id,
    recipientType: notification.recipient_type,
    appId: recipient.appId,
    attempt: item.attempt_number,
    finalStatus,
    errors: failures,
  });
  await completeQueue(
    item.queue_id,
    finalStatus,
    failures.join("; ").slice(0, 2000) || "All FCM deliveries failed.",
  );
  return finalStatus;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required." }, 405);

  const expectedSecret = Deno.env.get("PUSH_DISPATCH_SECRET");
  const suppliedSecret = req.headers.get("x-push-dispatch-secret");
  if (!expectedSecret || !suppliedSecret || suppliedSecret !== expectedSecret) {
    return json({ error: "Unauthorized dispatcher." }, 401);
  }

  try {
    const rawServiceAccount = Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON");
    if (!rawServiceAccount) return json({ error: "Firebase service account is not configured." }, 500);
    const account = JSON.parse(rawServiceAccount) as ServiceAccount;
    if (!account.project_id || !account.client_email || !account.private_key) {
      return json({ error: "Firebase service account JSON is incomplete." }, 500);
    }

    const { data: items, error: claimError } = await db.rpc("claim_notification_push_batch", {
      p_batch_size: 25,
    });
    if (claimError) throw claimError;

    const queueItems = (items || []) as QueueItem[];
    if (!queueItems.length) {
      return json({ success: true, claimed: 0, sent: 0, skipped: 0, failed: 0 });
    }

    const accessToken = await getGoogleAccessToken(account);
    const summary = { claimed: queueItems.length, sent: 0, skipped: 0, failed: 0 };

    // Process queue items in parallel chunks to minimize end-to-end delivery latency.
    for (let i = 0; i < queueItems.length; i += BATCH_CONCURRENCY) {
      const chunk = queueItems.slice(i, i + BATCH_CONCURRENCY);
      const settled = await Promise.all(
        chunk.map(async (item) => {
          try {
            return await processItem(item, account, accessToken);
          } catch (error) {
            const message = error instanceof Error ? error.message : "Unknown push processing error.";
            await completeQueue(item.queue_id, item.attempt_number >= 5 ? "failed" : "retry", message);
            return "failed";
          }
        }),
      );
      for (const result of settled) {
        if (result === "sent") summary.sent += 1;
        else if (result === "skipped") summary.skipped += 1;
        else summary.failed += 1;
      }
    }

    return json({ success: true, ...summary });
  } catch (error) {
    console.error("process-push-notification-queue failed:", error);
    return json({ error: error instanceof Error ? error.message : "Push queue processing failed." }, 500);
  }
});
