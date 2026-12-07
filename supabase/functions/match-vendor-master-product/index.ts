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
const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
function norm(value: unknown): string {
  return String(value ?? "").normalize("NFKD").toLowerCase()
    .replace(/zero\\s*calorie|zero\\s*calories|no\\s*sugar/g, "zero sugar")
    .replace(/\\bcoke\\b/g, "coca cola")
    .replace(/(\\d+(?:\\.\\d+)?)\\s*(millilit(?:er|re)s?|ml)\\b/g, "$1ml")
    .replace(/(\\d+(?:\\.\\d+)?)\\s*(lit(?:er|re)s?|ltr|l)\\b/g, (_, n) => `${Number(n) * 1000}ml`)
    .replace(/(\\d+(?:\\.\\d+)?)\\s*(kilograms?|kgs?|kg)\\b/g, (_, n) => `${Number(n) * 1000}g`)
    .replace(/(\\d+(?:\\.\\d+)?)\\s*(grams?|gms?|gm|g)\\b/g, "$1g")
    .replace(/[^\\p{L}\\p{N}]+/gu, " ").trim().replace(/\\s+/g, " ");
}
function packNorm(value: unknown): string {
  const match = norm(value).replace(/ /g, "").match(/^([0-9]+(?:\\.[0-9]+)?)(ml|l|ltr|g|gm|kg)$/);
  if (!match) return norm(value);
  let amount = Number(match[1]), unit = match[2];
  if (unit === "l" || unit === "ltr") { amount *= 1000; unit = "ml"; }
  if (unit === "kg") { amount *= 1000; unit = "g"; }
  if (unit === "gm") unit = "g";
  return `${amount}${unit}`;
}
function image(value: unknown): string | null {
  return typeof value === "string" && /^https?:\\/\\//i.test(value.trim()) ? value.trim() : null;
}
function extractPack(value: string): string {
  const m = value.match(/\\b(\\d+(?:\\.\\d+)?)\\s*(ml|millilit(?:er|re)s?|l|ltr|lit(?:er|re)s?|g|gm|grams?|kg)\\b/i);
  return m ? `${m[1]} ${m[2]}` : "";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i, "").trim();
    if (!token) return json({ error: "Authentication required" }, 401);
    const { data: auth, error: authError } = await authClient.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Invalid or expired session" }, 401);
    const { data: vendor, error: vendorError } = await db.from("vendors").select("id").eq("auth_user_id", auth.user.id).maybeSingle();
    if (vendorError || !vendor) return json({ error: "Vendor account not found" }, 403);

    const body = await req.json();
    const name = String(body?.name ?? "").trim();
    const brand = String(body?.brand ?? "").trim();
    const enteredPack = String(body?.pack_size ?? body?.weight ?? "").trim() || extractPack(name);
    const barcode = String(body?.barcode ?? "").replace(/\\s+/g, "");
    if (name.length < 3) return json({ status: "unmatched", candidates: [], reason: "Enter at least 3 characters." });

    // Pull legacy SKU records because the vendor-link RPC intentionally links
    // the selected legacy SKU to its canonical family + variant IDs.
    const { data: masters, error: masterError } = await db.from("universal_products")
      .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,image_url,status")
      .eq("status", "active").limit(5000);
    if (masterError) throw masterError;
    const masterRows = masters || [];
    const ids = masterRows.map((row: any) => row.id);
    const { data: aliases, error: aliasError } = await db.from("universal_product_aliases")
      .select("universal_product_id,alias,alias_name,normalized_alias,brand_normalized,pack_normalized,variant_normalized")
      .in("universal_product_id", ids).limit(10000);
    if (aliasError) throw aliasError;
    const aliasRows = aliases || [];

    const queryNorm = norm(name);
    const queryTokens = queryNorm.split(" ").filter((t) => t.length > 1);
    const pack = enteredPack ? packNorm(enteredPack) : "";
    const candidates = masterRows.map((m: any) => {
      const masterPack = m.pack_size || m.weight || "";
      const aliasList = aliasRows.filter((a: any) => a.universal_product_id === m.id);
      const exactAlias = aliasList.some((a: any) => norm(a.normalized_alias || a.alias_name || a.alias) === queryNorm);
      const searchable = norm([m.name, m.brand, m.product_variant, m.packaging_type, masterPack, ...aliasList.map((a: any) => a.alias_name || a.alias)].join(" "));
      const searchableTokens = new Set(searchable.split(" "));
      const hits = queryTokens.filter((t) => searchableTokens.has(t)).length;
      const nameMatch = norm(m.name) === queryNorm || exactAlias;
      const brandMatch = !brand || norm(m.brand) === norm(brand) || queryNorm.includes(norm(m.brand || "__missing__"));
      const packMatch = !pack || packNorm(masterPack) === pack;
      const variantText = norm([m.product_variant, m.packaging_type].filter(Boolean).join(" "));
      const queryHasVariant = /zero sugar|diet coke|original|zero calorie/.test(queryNorm);
      const variantMatch = !queryHasVariant || (variantText && queryNorm.includes(variantText.replace("zero calorie", "zero sugar")));
      const barcodeMatch = !!barcode && !!m.barcode && barcode === String(m.barcode).replace(/\\s+/g, "");
      const score = hits + (nameMatch ? 3 : 0) + (brandMatch ? 2 : 0) + (packMatch && pack ? 2 : 0) + (variantMatch ? 2 : 0) + (barcodeMatch ? 10 : 0);
      const exact = (barcodeMatch || (packMatch && variantMatch && (exactAlias || (brandMatch && hits >= Math.min(2, queryTokens.length)))));
      return {
        id: m.id, name: m.name, brand: m.brand, pack_size: masterPack,
        unit: m.unit, packaging_type: m.packaging_type || m.product_variant,
        product_variant: m.product_variant, image_url: image(m.image_url),
        exact, score, barcode_match: barcodeMatch,
      };
    }).filter((m: any) => m.score >= 3)
      .sort((a: any, b: any) => Number(b.exact) - Number(a.exact) || b.score - a.score)
      .slice(0, 10);

    // Enrich suggestions with canonical family/variant identity and prefer the
    // variant image, falling back to the parent family's approved image.
    const sourceIds = candidates.map((c: any) => c.id);
    const { data: familyMembers, error: familyError } = await db.from("universal_product_family_members")
      .select("source_universal_product_id,family_id").in("source_universal_product_id", sourceIds);
    if (familyError) throw familyError;
    const familyBySource = new Map((familyMembers || []).map((r: any) => [r.source_universal_product_id, r.family_id]));
    const familyIds = [...new Set((familyMembers || []).map((r: any) => r.family_id))];
    const { data: variantRows, error: variantError } = await db.from("universal_product_variants")
      .select("id,universal_product_id,source_universal_product_id,name,pack_size,product_variant,packaging_type,image_url,status")
      .in("source_universal_product_id", sourceIds).eq("status", "active");
    if (variantError) throw variantError;
    const variantsBySource = new Map((variantRows || []).map((v: any) => [v.source_universal_product_id, v]));
    const { data: families, error: familiesError } = familyIds.length
      ? await db.from("universal_product_families").select("id,name,brand,image_url").in("id", familyIds)
      : { data: [], error: null };
    if (familiesError) throw familiesError;
    const familyById = new Map((families || []).map((f: any) => [f.id, f]));

    const enriched = candidates.map((c: any) => {
      const familyId = familyBySource.get(c.id);
      const variant: any = variantsBySource.get(c.id);
      const family: any = familyById.get(familyId);
      return {
        ...c,
        family_id: familyId || null,
        family_name: family?.name || c.name,
        universal_variant_id: variant?.id || null,
        image_url: image(variant?.image_url) || c.image_url || image(family?.image_url),
        pack_size: variant?.pack_size || c.pack_size,
        product_variant: variant?.product_variant || c.product_variant,
      };
    });
    const exact = enriched.filter((c: any) => c.exact);
    if (exact.length === 1) return json({ status: "exact", match: exact[0], candidates: enriched });
    if (exact.length > 1) return json({ status: "review", candidates: enriched, reason: "Multiple catalogue SKUs match. Select the correct variant." });
    return json({ status: enriched.length ? "review" : "unmatched", candidates: enriched,
      reason: enriched.length ? "Similar products found. Confirm the exact pack and variant before linking." : "No matching master product found. Continue as a vendor-exclusive listing or request catalogue addition." });
  } catch (error) {
    console.error("match-vendor-master-product failed", error);
    return json({ error: error instanceof Error ? error.message : "Product matching failed" }, 500);
  }
});
