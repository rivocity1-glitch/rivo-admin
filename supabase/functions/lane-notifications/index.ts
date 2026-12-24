import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

type Action = "list" | "mark_read" | "mark_all_read" | "delete";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST required." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anonKey || !serviceRoleKey) {
      return json({ error: "Lane notification service is not configured." }, 500);
    }

    const authorization = req.headers.get("Authorization") || "";
    const accessToken = authorization.replace(/^Bearer\\s+/i, "").trim();
    if (!accessToken) return json({ error: "Authentication required." }, 401);

    const authClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: { user }, error: authError } = await authClient.auth.getUser(accessToken);
    if (authError || !user) return json({ error: "Your session is invalid or expired." }, 401);

    const db = createClient(url, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: picker, error: pickerError } = await db
      .from("picker_profiles")
      .select("id")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (pickerError) throw pickerError;
    if (!picker?.id) return json({ error: "This account is not registered as a Lane Picker." }, 403);

    const { data: workers, error: workersError } = await db
      .from("vendor_workers")
      .select("id")
      .eq("auth_user_id", user.id)
      .eq("status", "active");
    if (workersError) throw workersError;

    // Admin broadcasts target picker_profiles.id; task-generated notifications
    // target vendor_workers.id. Both identifiers are owned by this verified user.
    const recipientIds = [...new Set([picker.id, ...(workers || []).map((worker) => worker.id)])];
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "list") as Action;

    if (action === "list") {
      const { data, error } = await db
        .from("notifications")
        .select("id,recipient_id,recipient_type,title,message,type,is_read,created_at,action_url,priority,reference_id,metadata")
        .eq("recipient_type", "picker")
        .in("recipient_id", recipientIds)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return json({ success: true, notifications: data || [] });
    }

    if (action === "mark_read" || action === "delete") {
      const notificationId = typeof body?.notificationId === "string" ? body.notificationId : "";
      if (!notificationId) return json({ error: "A notification ID is required." }, 400);

      const update = action === "mark_read"
        ? { is_read: true }
        : { deleted_at: new Date().toISOString() };
      const { data, error } = await db
        .from("notifications")
        .update(update)
        .eq("id", notificationId)
        .eq("recipient_type", "picker")
        .in("recipient_id", recipientIds)
        .select("id");
      if (error) throw error;
      if (!data?.length) return json({ error: "Notification not found for this Picker." }, 404);
      return json({ success: true });
    }

    if (action === "mark_all_read") {
      const { error } = await db
        .from("notifications")
        .update({ is_read: true })
        .eq("recipient_type", "picker")
        .in("recipient_id", recipientIds)
        .eq("is_read", false)
        .is("deleted_at", null);
      if (error) throw error;
      return json({ success: true });
    }

    return json({ error: "Unsupported notification action." }, 400);
  } catch (error) {
    console.error("lane-notifications failed:", error);
    return json({ error: error instanceof Error ? error.message : "Lane notification request failed." }, 500);
  }
});
