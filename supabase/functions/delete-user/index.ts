import "@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get(
  "SUPABASE_SERVICE_ROLE_KEY"
);

if (
  !SUPABASE_URL ||
  !SUPABASE_ANON_KEY ||
  !SUPABASE_SERVICE_ROLE_KEY
) {
  throw new Error(
    "Required Supabase environment variables are missing."
  );
}

const supabaseAdmin = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

const supabaseAuth = createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  }
);

type AccountType =
  | "customer"
  | "rider"
  | "vendor"
  | "admin";

interface DeleteRequest {
  account_type: AccountType;
  account_id: string;
  request_id?: string;
}

function jsonResponse(
  body: Record<string, unknown>,
  status = 200
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders,
  });
}

function isValidUuid(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }

  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}


async function completeDeletionRequest(requestId: string | undefined, email: string | null, accountType: string, displayName: string, processedBy: string) {
  if (!requestId) return;
  const completedAt = new Date().toISOString();
  const { error } = await supabaseAdmin.from("account_deletion_requests")
    .update({ status: "completed", completed_at: completedAt, processed_at: completedAt, processed_by: processedBy, block_reason: null, failure_reason: null, updated_at: completedAt })
    .eq("id", requestId)
    .in("status", ["pending", "under_review", "blocked_pending_clearance", "approved", "processing"]);
  if (error) throw error;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
  const apiKey = Deno.env.get("BREVO_API_KEY");
  const sender = Deno.env.get("BREVO_SENDER");
  if (!apiKey || !sender) { console.error("Deletion completed but confirmation email configuration is missing."); return; }
  const safeName = String(displayName || "there").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c] || c));
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;padding:28px;color:#111827">
    <h2 style="color:#16a34a">Your RivoCity account has been deleted</h2>
    <p>Hello ${safeName},</p>
    <p>Your ${accountType} account deletion has been completed successfully.</p>
    <p>Your sign-in access has been removed. Certain transaction, payment, settlement and legally required records may be retained where required for accounting, fraud prevention or legal compliance.</p>
    <p>If you did not request this deletion, contact RivoCity Support immediately.</p><p>— RivoCity Support</p></div>`;
  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST", headers: { "Content-Type": "application/json", "api-key": apiKey },
    body: JSON.stringify({ sender: { email: sender, name: "RivoCity" }, to: [{ email }], subject: "RivoCity — Your account has been deleted", htmlContent: html }),
  });
  if (!response.ok) { console.error("Account deletion confirmation email failed:", await response.text()); return; }
  await supabaseAdmin.from("account_deletion_requests").update({ confirmation_email_sent_at: new Date().toISOString() }).eq("id", requestId);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", {
      status: 200,
      headers: corsHeaders,
    });
  }

  if (req.method !== "POST") {
    return jsonResponse(
      {
        success: false,
        error: "Only POST requests are allowed.",
      },
      405
    );
  }

  try {
    /*
     * ==========================================================
     * AUTHENTICATE REQUEST
     * ==========================================================
     */

    const authorization =
      req.headers.get("Authorization") ||
      req.headers.get("authorization");

    if (!authorization) {
      return jsonResponse(
        {
          success: false,
          error: "Authorization header is required.",
        },
        401
      );
    }

    if (!authorization.startsWith("Bearer ")) {
      return jsonResponse(
        {
          success: false,
          error: "Invalid authorization header.",
        },
        401
      );
    }

    const accessToken = authorization
      .replace(/^Bearer\s+/i, "")
      .trim();

    if (!accessToken) {
      return jsonResponse(
        {
          success: false,
          error: "Access token is required.",
        },
        401
      );
    }

    const {
      data: { user },
      error: userError,
    } = await supabaseAuth.auth.getUser(accessToken);

    if (userError || !user) {
      return jsonResponse(
        {
          success: false,
          error: "Invalid or expired authentication session.",
        },
        401
      );
    }

    const callerAuthUserId = user.id;

    /*
     * ==========================================================
     * VERIFY SUPER ADMIN
     * ==========================================================
     */

    const {
      data: callerAdmin,
      error: callerAdminError,
    } = await supabaseAdmin
      .from("admin_users")
      .select("id, auth_user_id, email, role, is_active")
      .eq("auth_user_id", callerAuthUserId)
      .maybeSingle();

    if (callerAdminError) {
      console.error(
        "Caller admin lookup failed:",
        callerAdminError
      );

      return jsonResponse(
        {
          success: false,
          error: "Unable to verify administrator authority.",
        },
        500
      );
    }

    if (!callerAdmin || callerAdmin.role !== "super_admin" || callerAdmin.is_active !== true) {
      return jsonResponse(
        {
          success: false,
          error:
            "Super admin authority is required for account deletion.",
        },
        403
      );
    }

    /*
     * ==========================================================
     * VALIDATE REQUEST
     * ==========================================================
     */

    let payload: DeleteRequest;

    try {
      payload = await req.json();
    } catch {
      return jsonResponse(
        {
          success: false,
          error: "Invalid JSON request body.",
        },
        400
      );
    }

    const accountType = payload?.account_type;
    const accountId = payload?.account_id;
    const requestId = payload?.request_id;

    if (
      accountType !== "customer" &&
      accountType !== "rider" &&
      accountType !== "vendor" &&
      accountType !== "admin"
    ) {
      return jsonResponse(
        {
          success: false,
          error:
            "account_type must be customer, rider, vendor, or admin.",
        },
        400
      );
    }

    if (requestId !== undefined && !isValidUuid(requestId)) {
      return jsonResponse({ success: false, error: "A valid request_id is required when supplied." }, 400);
    }

    if (!isValidUuid(accountId)) {
      return jsonResponse(
        {
          success: false,
          error: "A valid account_id is required.",
        },
        400
      );
    }

    /*
     * ==========================================================
     * RESOLVE TARGET AUTH USER
     * ==========================================================
     */

    let targetAuthUserId: string | null = null;

    if (accountType === "customer") {
      const { data, error } = await supabaseAdmin
        .from("customers")
        .select("id, auth_user_id")
        .eq("id", accountId)
        .maybeSingle();

      if (error) {
        console.error(
          "Customer lookup failed:",
          error
        );

        return jsonResponse(
          {
            success: false,
            error: "Unable to find customer account.",
          },
          500
        );
      }

      if (!data) {
        return jsonResponse(
          {
            success: false,
            error: "Customer account not found.",
          },
          404
        );
      }

      targetAuthUserId = data.auth_user_id;
    }

    if (accountType === "rider") {
      const { data, error } = await supabaseAdmin
        .from("riders")
        .select("id, auth_user_id")
        .eq("id", accountId)
        .maybeSingle();

      if (error) {
        console.error(
          "Rider lookup failed:",
          error
        );

        return jsonResponse(
          {
            success: false,
            error: "Unable to find rider account.",
          },
          500
        );
      }

      if (!data) {
        return jsonResponse(
          {
            success: false,
            error: "Rider account not found.",
          },
          404
        );
      }

      targetAuthUserId = data.auth_user_id;
    }

    if (accountType === "vendor") {
      const { data, error } = await supabaseAdmin
        .from("vendors")
        .select("id, auth_user_id")
        .eq("id", accountId)
        .maybeSingle();

      if (error) {
        console.error(
          "Vendor lookup failed:",
          error
        );

        return jsonResponse(
          {
            success: false,
            error: "Unable to find vendor account.",
          },
          500
        );
      }

      if (!data) {
        return jsonResponse(
          {
            success: false,
            error: "Vendor account not found.",
          },
          404
        );
      }

      targetAuthUserId = data.auth_user_id;
    }

    if (accountType === "admin") {
      const { data, error } = await supabaseAdmin
        .from("admin_users")
        .select("id, auth_user_id, email, role")
        .eq("id", accountId)
        .maybeSingle();

      if (error) {
        console.error(
          "Admin lookup failed:",
          error
        );

        return jsonResponse(
          {
            success: false,
            error: "Unable to find admin account.",
          },
          500
        );
      }

      if (!data) {
        return jsonResponse(
          {
            success: false,
            error: "Admin account not found.",
          },
          404
        );
      }

      /*
       * Never allow the root/super-admin account to be deleted.
       */
      if (data.role === "super_admin") {
        return jsonResponse(
          {
            success: false,
            error:
              "Super admin accounts are protected and cannot be deleted.",
          },
          403
        );
      }

      targetAuthUserId = data.auth_user_id;
    }

    /*
     * ==========================================================
     * PREVENT SELF-DELETION
     * ==========================================================
     */

    if (
      targetAuthUserId &&
      targetAuthUserId === callerAuthUserId
    ) {
      return jsonResponse(
        {
          success: false,
          error:
            "You cannot delete the currently authenticated super-admin account.",
        },
        403
      );
    }

    let deletionRequestEmail: string | null = null;
    let deletionRequestName = "there";
    if (requestId) {
      const { data: deletionRequest, error: requestError } = await supabaseAdmin
        .from("account_deletion_requests")
        .select("id,account_type,account_id,auth_user_id,status,requester_email,account_display_name,earliest_processing_at")
        .eq("id", requestId).maybeSingle();
      if (requestError) throw requestError;
      if (!deletionRequest || deletionRequest.account_type !== accountType ||
          deletionRequest.account_id !== accountId || deletionRequest.auth_user_id !== targetAuthUserId ||
          !["pending","under_review","blocked_pending_clearance","approved","processing"].includes(deletionRequest.status)) {
        return jsonResponse({ success: false, error: "The deletion request does not match this account or is no longer active." }, 409);
      }
      if (new Date(deletionRequest.earliest_processing_at).getTime() > Date.now()) {
        return jsonResponse({ success: false, error: "This account type has a minimum 24-hour clearance window before deletion can be processed." }, 409);
      }
      deletionRequestEmail = deletionRequest.requester_email;
      deletionRequestName = deletionRequest.account_display_name || "there";
    }

    /*
     * ==========================================================
     * CUSTOMER / RIDER / VENDOR PREPARATION
     * ==========================================================
     */

    if (
      accountType === "customer" ||
      accountType === "rider" ||
      accountType === "vendor"
    ) {
      const {
        data: preparationResult,
        error: preparationError,
      } = await supabaseAdmin.rpc(
        "prepare_account_deletion_checked",
        {
          p_account_type: accountType,
          p_account_id: accountId,
          p_auth_user_id: targetAuthUserId,
        }
      );

      if (preparationError) {
        console.error(
          "Account deletion preparation failed:",
          preparationError
        );

        if (requestId) {
          await supabaseAdmin.from("account_deletion_requests").update({
            status: "blocked_pending_clearance",
            block_reason: preparationError.message || "Outstanding account clearance is required.",
            failure_reason: preparationError.message || null,
            updated_at: new Date().toISOString(),
          }).eq("id", requestId);
        }

        // Clearance failures are expected business-rule blocks, not server faults.
        // Keep the request open and return a normal response so the admin UI can
        // display the exact reason without surfacing a generic Edge Function 500.
        const clearanceMessage = preparationError.message ||
          "Account clearance is required before deletion can proceed.";
        if (requestId) {
          const { error: requestUpdateError } = await supabaseAdmin
            .from("account_deletion_requests")
            .update({
              status: "blocked_pending_clearance",
              block_reason: clearanceMessage,
              failure_reason: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", requestId);
          if (requestUpdateError) {
            console.error("Could not update blocked deletion request:", requestUpdateError);
          }
        }
        return jsonResponse(
          {
            success: false,
            blocked: true,
            status: "blocked_pending_clearance",
            error: clearanceMessage,
          },
          200
        );
      }

      /*
       * Delete the Auth account if one exists.
       */
      if (targetAuthUserId) {
        const { error: deleteAuthError } =
          await supabaseAdmin.auth.admin.deleteUser(
            targetAuthUserId
          );

        if (deleteAuthError) {
          console.error(
            "Supabase Auth deletion failed:",
            deleteAuthError
          );

          if (requestId) {
            await supabaseAdmin.from("account_deletion_requests").update({
              status: "failed",
              failure_reason: deleteAuthError.message,
              updated_at: new Date().toISOString(),
            }).eq("id", requestId);
          }

          return jsonResponse(
            {
              success: false,
              error:
                "Account data was prepared, but the authentication account could not be deleted.",
            },
            500
          );
        }
      }

      if (requestId) await completeDeletionRequest(requestId, deletionRequestEmail, accountType, deletionRequestName, callerAuthUserId);

      return jsonResponse({
        success: true,
        message: `${accountType} account deleted successfully.`,
        account_type: accountType,
        account_id: accountId,
        deleted_auth_user_id: targetAuthUserId,
        preparation: preparationResult,
      });
    }

    /*
     * ==========================================================
     * ADMIN DELETION
     * ==========================================================
     */

    if (accountType === "admin") {
      /*
       * Delete the admin profile first.
       */
      const { error: adminDeleteError } =
        await supabaseAdmin
          .from("admin_users")
          .delete()
          .eq("id", accountId);

      if (adminDeleteError) {
        console.error(
          "Admin profile deletion failed:",
          adminDeleteError
        );

        return jsonResponse(
          {
            success: false,
            error:
              adminDeleteError.message ||
              "Unable to delete admin profile.",
          },
          500
        );
      }

      /*
       * Delete the corresponding Auth account.
       */
      if (targetAuthUserId) {
        const { error: deleteAuthError } =
          await supabaseAdmin.auth.admin.deleteUser(
            targetAuthUserId
          );

        if (deleteAuthError) {
          console.error(
            "Admin Auth deletion failed:",
            deleteAuthError
          );

          return jsonResponse(
            {
              success: false,
              error:
                "Admin profile was deleted, but the authentication account could not be deleted. Manual cleanup may be required.",
            },
            500
          );
        }
      }

      if (requestId) await completeDeletionRequest(requestId, deletionRequestEmail, accountType, deletionRequestName);

      return jsonResponse({
        success: true,
        message: "Admin account deleted successfully.",
        account_type: "admin",
        account_id: accountId,
        deleted_auth_user_id: targetAuthUserId,
      });
    }

    return jsonResponse(
      {
        success: false,
        error: "Unsupported account type.",
      },
      400
    );
  } catch (error) {
    console.error(
      "Unexpected delete-user error:",
      error
    );

    return jsonResponse(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Unexpected server error.",
      },
      500
    );
  }
});