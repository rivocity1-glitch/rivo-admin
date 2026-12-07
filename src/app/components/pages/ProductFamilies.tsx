import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Search, RefreshCw, Package, AlertCircle, ChevronDown } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type Family = {
  id: string;
  name: string;
  brand: string | null;
  manufacturer: string | null;
  category_id: string | null;
  image_url: string | null;
  status: string | null;
};

type Variant = {
  id: string;
  universal_product_id: string;
  name: string;
  pack_size: string | null;
  unit: string | null;
  product_variant: string | null;
  packaging_type: string | null;
  barcode: string | null;
  mrp: number | null;
  status: string;
  source_universal_product_id: string | null;
  display_order: number | null;
  image_url: string | null;
};

const PAGE_SIZE = 500;

export default function ProductFamilies() {
  const [families, setFamilies] = useState<Family[]>([]);
  const [variants, setVariants] = useState<Variant[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [total, setTotal] = useState(0);
  const [expandedFamilies, setExpandedFamilies] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      let request = supabase
        .from("universal_product_families")
        .select("id,name,brand,manufacturer,category_id,image_url,status", { count: "exact" })
        .order("name")
        .range(0, PAGE_SIZE - 1);

      const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        const safe = token.replace(/[,%()]/g, "");
        if (safe) {
          request = request.or(
            `name.ilike.%${safe}%,brand.ilike.%${safe}%,manufacturer.ilike.%${safe}%`
          );
        }
      }

      const result = await request;
      if (result.error) throw result.error;

      const rows = (result.data || []) as Family[];
      setFamilies(rows);
      setTotal(result.count || 0);

      const ids = rows.map((family) => family.id);
      if (!ids.length) {
        setVariants([]);
        return;
      }

      // Supabase/PostgREST commonly caps a response at 1,000 rows.
      // Fetch all matching variants in pages so families near the end of the
      // catalogue are not incorrectly displayed with zero variants.
      const allVariants: Variant[] = [];
      for (let from = 0; ; from += 1000) {
        const page = await supabase
          .from("universal_product_variants")
          .select(
            "id,universal_product_id,name,pack_size,unit,product_variant,packaging_type,barcode,mrp,status,source_universal_product_id,display_order,image_url"
          )
          .in("universal_product_id", ids)
          .order("display_order", { ascending: true })
          .order("name", { ascending: true })
          .range(from, from + 999);

        if (page.error) throw page.error;
        const pageRows = (page.data || []) as Variant[];
        allVariants.push(...pageRows);
        if (pageRows.length < 1000) break;
      }
      setVariants(allVariants);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Could not load product families.";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  const variantsByFamily = useMemo(() => {
    const grouped = new Map<string, Variant[]>();
    for (const variant of variants) {
      const current = grouped.get(variant.universal_product_id) || [];
      current.push(variant);
      grouped.set(variant.universal_product_id, current);
    }
    return grouped;
  }, [variants]);

  const missingCategoryCount = families.filter((family) => !family.category_id).length;
  const missingImageCount = families.filter((family) => !family.image_url).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Universal Product Families</h2>
          <p className="text-xs text-slate-500">
            Parent products and exact purchasable variants. Legacy SKU records are preserved.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          aria-label="Refresh product families"
          className="rounded-lg border bg-white px-3 py-2 text-slate-600 disabled:opacity-50"
        >
          <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
        </button>
      </div>

      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search family, brand or manufacturer..."
          className="w-full rounded-lg border px-3 py-2 pl-9 text-sm"
        />
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          {total.toLocaleString()} families · {variants.length.toLocaleString()} variants loaded
          {total > families.length ? ` · showing first ${families.length} families` : ""}
        </span>
        <span>
          {missingCategoryCount} missing category · {missingImageCount} missing image
        </span>
      </div>

      {loading ? (
        <div className="p-8 text-center text-sm text-slate-500">Loading complete family data…</div>
      ) : families.length === 0 ? (
        <div className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">
          No product families found.
        </div>
      ) : (
        <div className="space-y-3">
          {families.map((family) => {
            const children = variantsByFamily.get(family.id) || [];
            return (
              <section key={family.id} className="overflow-hidden rounded-xl border bg-white">
                <div className="flex items-center gap-3 border-b bg-slate-50 p-3">
                  <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-lg border bg-white">
                    {family.image_url ? (
                      <img src={family.image_url} alt="" className="h-full w-full object-contain" />
                    ) : (
                      <Package className="text-slate-300" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900">{family.name}</div>
                    <div className="text-xs text-slate-500">
                      {family.brand || "No brand"} · {family.manufacturer || "Manufacturer not set"}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedFamilies((current) => {
                      const next = new Set(current);
                      if (next.has(family.id)) next.delete(family.id);
                      else next.add(family.id);
                      return next;
                    })}
                    aria-expanded={expandedFamilies.has(family.id)}
                    className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                  >
                    {children.length} Variants
                    <ChevronDown size={14} className={expandedFamilies.has(family.id) ? "rotate-180 transition-transform" : "transition-transform"} />
                  </button>
                </div>

                {expandedFamilies.has(family.id) && (
                  children.length === 0 ? (
                    <div className="p-3 text-xs text-amber-700">
                      No variants are linked to this family. Review its legacy catalogue mappings before adding anything.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="text-slate-500">
                          <tr>
                            {["Product", "Pack", "Product variant", "Packaging", "Barcode", "MRP", "Status"].map((label) => (
                              <th key={label} className="p-2">{label}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {children.map((variant) => (
                            <tr key={variant.id}>
                              <td className="p-2">
                                <div className="flex h-12 w-12 items-center justify-center overflow-hidden rounded-md border bg-white">
                                  {variant.image_url ? <img src={variant.image_url} alt="" className="h-full w-full object-contain" /> : <Package size={16} className="text-slate-300" />}
                                </div>
                              </td>
                              <td className="p-2 font-medium">
                                {variant.pack_size || variant.name || "—"}
                                {variant.unit ? ` · ${variant.unit}` : ""}
                              </td>
                              <td className="p-2">{variant.product_variant || "—"}</td>
                              <td className="p-2">{variant.packaging_type || "—"}</td>
                              <td className="p-2">{variant.barcode || "—"}</td>
                              <td className="p-2">{variant.mrp == null ? "—" : `₹${variant.mrp}`}</td>
                              <td className="p-2">{variant.status}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
