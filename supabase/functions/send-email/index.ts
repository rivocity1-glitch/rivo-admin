import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const authClient = createClient(supabaseUrl, anonKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const db = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[character] || character));

function validEmail(value: unknown): value is string {
  return typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

async function requireAdminPermission(userId: string, module: string, action: string) {
  const { data: admin, error } = await db.from("admin_users")
    .select("id,role,is_active")
    .eq("auth_user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!admin || admin.is_active !== true) return false;
  if (admin.role === "super_admin") return true;

  const { data: permission, error: permissionError } = await db.from("admin_user_permissions")
    .select("id")
    .eq("admin_user_id", admin.id)
    .eq("module", module)
    .eq("action", action)
    .maybeSingle();
  if (permissionError) throw permissionError;
  return !!permission;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Only POST requests are allowed." }, 405);

  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
    const token = authorization.slice(7).trim();
    if (!token) return json({ error: "Authentication required." }, 401);

    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    const user = authData?.user;
    if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

    const body = await req.json();
    const type = String(body?.type ?? "");
    let to = "";
    let emailSubject = "";
    let emailHtml = "";

    if (type === "vendor-registered") {
      const { data: vendor, error } = await db.from("vendors")
        .select("email,owner_name,shop_name,shop_code,status")
        .eq("auth_user_id", user.id)
        .maybeSingle();
      if (error) throw error;
      if (!vendor || String(vendor.status).toLowerCase() !== "pending" ||
          !user.email || String(vendor.email).toLowerCase() !== user.email.toLowerCase()) {
        return json({ error: "This session is not linked to a pending vendor registration." }, 403);
      }
      to = vendor.email;
      emailSubject = "RivoCity — Your vendor registration was received";
      emailHtml = `
        <div style="font-family:Arial,sans-serif;max-width:650px;margin:auto;padding:30px;background:#fff;border:1px solid #e5e7eb;border-radius:12px">
          <h1 style="color:#16a34a">Registration received</h1>
          <p>Hello <strong>${escapeHtml(vendor.owner_name)}</strong>,</p>
          <p>Your store registration has been received and is awaiting RivoCity approval.</p>
          <p><strong>Shop:</strong> ${escapeHtml(vendor.shop_name)}</p>
          <p><strong>Vendor code:</strong> ${escapeHtml(vendor.shop_code)}</p>
          <p>We will notify you when your store is approved.</p>
        </div>`;
    } else if (type === "vendor-approved") {
      if (!await requireAdminPermission(user.id, "vendors", "approve")) {
        return json({ error: "Active vendor-approval permission is required." }, 403);
      }
      const vendorId = String(body?.vendor_id ?? "");
      const { data: vendor, error } = await db.from("vendors")
        .select("email,owner_name,shop_name,shop_code,status")
        .eq("id", vendorId)
        .maybeSingle();
      if (error) throw error;
      if (!vendor || String(vendor.status).toLowerCase() !== "approved" || !validEmail(vendor.email)) {
        return json({ error: "Approved vendor record not found." }, 404);
      }
      to = vendor.email;
      emailSubject = "Welcome to RivoCity — Your store has been approved";
      emailHtml = `
        <div style="font-family:Arial,sans-serif;max-width:650px;margin:auto;padding:30px;background:#fff;border:1px solid #e5e7eb;border-radius:12px">
          <h1 style="color:#16a34a">Welcome to RivoCity</h1>
          <p>Hello <strong>${escapeHtml(vendor.owner_name)}</strong>,</p>
          <p>Your store has been approved and is now active on RivoCity.</p>
          <p><strong>Shop:</strong> ${escapeHtml(vendor.shop_name)}</p>
          <p><strong>Vendor code:</strong> ${escapeHtml(vendor.shop_code)}</p>
          <p>Sign in with the password you created during registration.</p>
        </div>`;
    } else if (type === "rider-approved") {
      if (!await requireAdminPermission(user.id, "riders", "approve")) {
        return json({ error: "Active rider-approval permission is required." }, 403);
      }
      const riderId = String(body?.rider_id ?? "");
      const { data: rider, error } = await db.from("riders")
        .select("email,rider_name,rider_code,status,kyc_status")
        .eq("id", riderId)
        .maybeSingle();
      if (error) throw error;
      if (!rider || String(rider.status).toLowerCase() !== "active" ||
          String(rider.kyc_status).toLowerCase() !== "verified" || !validEmail(rider.email)) {
        return json({ error: "Verified rider record not found." }, 404);
      }
      to = rider.email;
      emailSubject = "Welcome to RivoCity — Your rider account is approved";
      emailHtml = `
        <div style="font-family:Arial,sans-serif;max-width:650px;margin:auto;padding:30px;background:#fff;border:1px solid #e5e7eb;border-radius:12px">
          <h1 style="color:#16a34a">Rider account approved</h1>
          <p>Hello <strong>${escapeHtml(rider.rider_name)}</strong>,</p>
          <p>Your KYC has been verified and your rider account is active.</p>
          <p><strong>Rider code:</strong> ${escapeHtml(rider.rider_code)}</p>
          <p>You can now sign in to RivoCity Rider.</p>
        </div>`;
    } else if (type === "admin-reply") {
      if (!await requireAdminPermission(user.id, "feedback", "edit")) {
        return json({ error: "Active feedback-management permission is required." }, 403);
      }
      if (!validEmail(body?.to)) return json({ error: "A valid recipient email is required." }, 400);
      const subject = String(body?.subject ?? "").trim();
      const html = String(body?.html ?? "");
      if (!subject || subject.length > 200 || !html || html.length > 30000) {
        return json({ error: "Email subject or content is invalid." }, 400);
      }
      to = body.to.trim().toLowerCase();
      emailSubject = subject;
      emailHtml = html;
    } else {
      return json({ error: "Unsupported email type." }, 400);
    }

    if (!validEmail(to)) return json({ error: "Recipient email is invalid." }, 400);
    const apiKey = Deno.env.get("BREVO_API_KEY");
    const sender = Deno.env.get("BREVO_SENDER");
    if (!apiKey || !sender) return json({ error: "Email service is not configured." }, 500);

    const response = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-key": apiKey },
      body: JSON.stringify({
        sender: { email: sender, name: "RivoCity" },
        to: [{ email: to }],
        subject: emailSubject,
        htmlContent: emailHtml,
      }),
    });
    const result = await response.text();
    return new Response(result, {
      status: response.status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("send-email failed:", error);
    return json({ error: error instanceof Error ? error.message : "Unable to send email." }, 500);
  }
});
