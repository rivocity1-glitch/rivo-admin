import { useState } from "react";
import { AlertCircle, CheckCircle2, ExternalLink, Loader2, Link2, ShieldAlert } from "lucide-react";

type TestResult = {
  status?: number;
  statusText?: string;
  body?: string;
  contentType?: string;
  durationMs?: number;
  error?: string;
};

export function PosApiTester() {
  const [endpoint, setEndpoint] = useState("");
  const [result, setResult] = useState<TestResult | null>(null);
  const [testing, setTesting] = useState(false);

  async function testEndpoint() {
    setResult(null);
    let parsed: URL;
    try {
      parsed = new URL(endpoint.trim());
      if (parsed.protocol !== "https:") throw new Error("Only HTTPS endpoints are allowed.");
    } catch (error) {
      setResult({ error: error instanceof Error ? error.message : "Enter a valid HTTPS URL." });
      return;
    }

    setTesting(true);
    const started = performance.now();
    try {
      // Safe, non-mutating connectivity probe only. Do not POST to an unknown endpoint.
      const response = await fetch(parsed.toString(), {
        method: "GET",
        headers: { Accept: "application/json" },
        mode: "cors",
        cache: "no-store",
      });
      const body = await response.text();
      setResult({
        status: response.status,
        statusText: response.statusText,
        body: body.slice(0, 12000),
        contentType: response.headers.get("content-type") || undefined,
        durationMs: Math.round(performance.now() - started),
      });
    } catch (error) {
      setResult({
        durationMs: Math.round(performance.now() - started),
        error: error instanceof Error ? error.message : "Request failed. The browser may have blocked it due to CORS or network policy.",
      });
    } finally {
      setTesting(false);
    }
  }

  const successful = result?.status !== undefined && result.status >= 200 && result.status < 300;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <div className="flex items-center gap-2 text-sm font-semibold text-[#16A34A]">
          <Link2 className="h-4 w-4" /> External POS / ERP Integration
        </div>
        <h1 className="mt-2 text-2xl font-bold text-[#0F172A]">POS API Tester</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Run a safe connectivity check on an API endpoint supplied by a vendor before planning a POS or inventory integration.
        </p>
      </div>

      <div className="rounded-xl border border-green-200 bg-green-50 p-4 text-sm text-green-900">
        <p className="font-semibold">BB99 integration configured</p>
        <p className="mt-1 text-xs leading-5">
          The BB99 product feed integration is already connected. This utility is retained for checking additional vendor POS / ERP endpoints; it does not run inventory synchronisation or modify stock.
        </p>
      </div>

      <section className="rounded-xl border border-[#E2E8F0] bg-white p-6 shadow-sm space-y-4">
        <div>
          <label htmlFor="pos-endpoint" className="mb-2 block text-xs font-bold text-[#334155]">Vendor API endpoint URL</label>
          <input
            id="pos-endpoint"
            type="url"
            value={endpoint}
            onChange={(event) => setEndpoint(event.target.value)}
            placeholder="https://vendor.example.com/api/..."
            className="w-full rounded-lg border border-[#CBD5E1] px-3 py-3 text-sm text-[#0F172A] outline-none focus:border-[#22C55E] focus:ring-2 focus:ring-[#22C55E]/15"
          />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={testEndpoint}
            disabled={testing || !endpoint.trim()}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#16A34A] px-4 text-sm font-semibold text-white hover:bg-[#15803D] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
            {testing ? "Testing URL..." : "Test URL"}
          </button>
          <span className="text-xs text-[#64748B]">Safe connectivity probe: GET only</span>
        </div>
      </section>

      <div className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0" />
        <div>
          <p className="font-semibold">Safe inspection mode</p>
          <p className="mt-1 text-xs leading-5">
            The tester sends a GET request without credentials or a request body. It will not import products,
            change stock, or modify either database. Never enter a service-role key, partner token, password, or other secret here.
            A GET failure does not prove the API is unusable: some APIs require POST, authentication, parameters,
            or browser CORS permission. This page only checks basic reachability; it does not validate a complete POS integration.
          </p>
        </div>
      </div>

      {result && (
        <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-4">
            <div className="flex items-center gap-2">
              {result.error || !successful
                ? <AlertCircle className="h-5 w-5 text-amber-600" />
                : <CheckCircle2 className="h-5 w-5 text-green-600" />}
              <h2 className="text-sm font-bold text-[#0F172A]">Test result</h2>
            </div>
            {result.status !== undefined && (
              <span className={`rounded-full px-3 py-1 text-xs font-bold ${successful ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-800"}`}>
                HTTP {result.status} {result.statusText}
              </span>
            )}
          </div>
          <div className="space-y-3 p-5">
            {result.durationMs !== undefined && <p className="text-xs text-[#64748B]">Duration: {result.durationMs} ms</p>}
            {result.contentType && <p className="text-xs text-[#64748B]">Content-Type: {result.contentType}</p>}
            {result.error && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{result.error}</p>}
            {result.body && (
              <div>
                <p className="mb-2 text-xs font-bold text-[#475569]">Response body</p>
                <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-[#0F172A] p-4 text-xs leading-5 text-[#E2E8F0]">{result.body}</pre>
              </div>
            )}
            {!result.error && !result.body && <p className="text-sm text-[#64748B]">The server returned an empty response body.</p>}
          </div>
        </section>
      )}
    </div>
  );
}
