import React, { useCallback, useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Clock3, RefreshCw, Trash2 } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type DeletionRequest = {
  id: string;
  account_type: string;
  account_id: string;
  requester_email: string;
  account_display_name: string | null;
  status: string;
  submitted_at: string;
  earliest_processing_at: string;
  target_completion_at: string;
  payment_clearance_required: boolean;
  background_check_required: boolean;
  block_reason: string | null;
  failure_reason: string | null;
};

const dateLabel = (value: string) => new Date(value).toLocaleString("en-IN", {
  day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

export function AccountDeletionRequests() {
  const [rows, setRows] = useState<DeletionRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data, error: queryError } = await supabase
      .from("account_deletion_requests")
      .select("id,account_type,account_id,requester_email,account_display_name,status,submitted_at,earliest_processing_at,target_completion_at,payment_clearance_required,background_check_required,block_reason,failure_reason")
      .order("submitted_at", { ascending: false });
    if (queryError) setError(queryError.message);
    else setRows((data || []) as DeletionRequest[]);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const processRequest = async (row: DeletionRequest) => {
    if (!["customer", "rider", "vendor", "admin"].includes(row.account_type)) {
      setError("This account type requires manual handling and is not eligible for this automated deletion action.");
      return;
    }
    const confirmed = window.confirm(
      `Permanently process the ${row.account_type} deletion request for ${row.requester_email}? This action cannot be undone. The backend will stop if required payment or account-clearance checks are not satisfied.`
    );
    if (!confirmed) return;
    setProcessingId(row.id);
    setError("");
    setMessage("");
    try {
      const { data, error: invokeError } = await supabase.functions.invoke("delete-user", {
        body: { account_type: row.account_type, account_id: row.account_id, request_id: row.id },
      });
      if (invokeError) throw invokeError;
      if (data?.blocked || data?.status === "blocked_pending_clearance") {
        setMessage(`Deletion remains blocked: ${data?.error || "Required account clearance is still pending."}`);
        await load();
        return;
      }
      if (!data?.success) throw new Error(data?.error || "Account deletion was not completed.");
      setMessage(`Deleted ${row.account_type} account. The completion email was triggered for ${row.requester_email}.`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not process this deletion request.");
    } finally {
      setProcessingId(null);
    }
  };

  const active = rows.filter(row => ["pending", "under_review", "blocked_pending_clearance", "approved", "processing", "failed"].includes(row.status));
  const completed = rows.filter(row => row.status === "completed");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900">Account Deletion Requests</h1>
          <p className="mt-1 text-sm text-slate-500">Review account closure requests and process deletion after payment, settlement and verification checks.</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-semibold uppercase text-slate-500">Open requests</p><p className="mt-2 text-3xl font-black">{active.length}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-semibold uppercase text-slate-500">Completed</p><p className="mt-2 text-3xl font-black">{completed.length}</p></div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5"><p className="text-xs font-semibold uppercase text-slate-500">Over target</p><p className="mt-2 text-3xl font-black">{active.filter(row => new Date(row.target_completion_at).getTime() < Date.now()).length}</p></div>
      </div>

      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{message}</div>}
      {error && <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-5 py-4"><h2 className="font-bold text-slate-900">Open and recent requests</h2></div>
        {loading ? <div className="p-10 text-center text-sm text-slate-500">Loading deletion requests…</div> : rows.length === 0 ? <div className="p-10 text-center text-sm text-slate-500">No deletion requests have been submitted.</div> : (
          <div className="divide-y divide-slate-100">
            {rows.map(row => (
              <div key={row.id} className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold uppercase text-slate-700">{row.account_type.replace("_", " ")}</span>
                    <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${row.status === "completed" ? "bg-emerald-50 text-emerald-700" : row.status === "failed" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>{row.status.replaceAll("_", " ")}</span>
                  </div>
                  <p className="mt-2 truncate font-semibold text-slate-900">{row.account_display_name || row.requester_email}</p>
                  <p className="text-sm text-slate-500">{row.requester_email}</p>
                  <p className="mt-2 text-xs text-slate-500">Submitted: {dateLabel(row.submitted_at)} · Earliest processing: {dateLabel(row.earliest_processing_at)} · Target: {dateLabel(row.target_completion_at)}</p>
                  {(row.payment_clearance_required || row.background_check_required) && (
                    <p className="mt-2 text-xs text-amber-700">Clearance required: {[
                      row.payment_clearance_required ? "payments / settlements" : "",
                      row.background_check_required ? "background / KYC checks" : "",
                    ].filter(Boolean).join(", ")}</p>
                  )}
                  {(row.block_reason || row.failure_reason) && <p className="mt-2 text-xs text-red-600">{row.block_reason || row.failure_reason}</p>}
                </div>
                {row.status !== "completed" && row.status !== "rejected" && row.status !== "cancelled" && (
                  <button onClick={() => void processRequest(row)} disabled={processingId !== null || new Date(row.earliest_processing_at).getTime() > Date.now()} className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50">
                    {processingId === row.id ? <Clock3 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    {processingId === row.id ? "Processing…" : new Date(row.earliest_processing_at).getTime() > Date.now() ? "Available after 24h" : "Process deletion"}
                  </button>
                )}
                {row.status === "completed" && <span className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Completed</span>}
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="text-xs leading-relaxed text-slate-500">Processing runs the server-side account cleanup checks. If pending earnings, settlements, KYC or linked operational records prevent safe deletion, the request remains open and the error is shown here. Historical financial and legally required records are retained where required.</p>
    </div>
  );
}
