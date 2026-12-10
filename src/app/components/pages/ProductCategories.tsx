import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, FolderTree, Plus, RefreshCw, Save, Power } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  parent_id: string | null;
  status: string;
  display_order: number;
  requires_drug_license: boolean;
  description?: string | null;
};

const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100";

function slugify(value: string) {
  return value.trim().toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export default function ProductCategories() {
  const [categories, setCategories] = useState<CategoryRow[]>([]);
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  const [description, setDescription] = useState("");
  const [requiresDrugLicense, setRequiresDrugLicense] = useState(false);
  const [displayOrder, setDisplayOrder] = useState("100");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const { data, error: loadError } = await supabase
      .from("product_categories")
      .select("id,name,slug,parent_id,status,display_order,requires_drug_license,description")
      .order("display_order", { ascending: true })
      .order("name", { ascending: true });
    if (loadError) setError(loadError.message);
    else setCategories((data || []) as CategoryRow[]);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const roots = useMemo(() => categories.filter(category => !category.parent_id), [categories]);
  const childrenByParent = useMemo(() => {
    const grouped = new Map<string, CategoryRow[]>();
    categories.filter(category => category.parent_id).forEach(category => {
      const current = grouped.get(category.parent_id!) || [];
      current.push(category);
      grouped.set(category.parent_id!, current);
    });
    return grouped;
  }, [categories]);

  const addCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const cleanName = name.trim();
    const slug = slugify(cleanName);
    if (!cleanName || !slug) { setError("Enter a valid category name."); return; }
    if (parentId && !roots.some(root => root.id === parentId)) {
      setError("Choose a top-level department as the parent.");
      return;
    }
    setSaving(true);
    const { error: insertError } = await supabase.from("product_categories").insert({
      name: cleanName,
      slug,
      parent_id: parentId || null,
      description: description.trim() || null,
      status: "active",
      display_order: Number(displayOrder) || 0,
      requires_drug_license: requiresDrugLicense,
      is_visible_in_storefront: true
    });
    setSaving(false);
    if (insertError) { setError(insertError.message); return; }
    setName("");
    setDescription("");
    setParentId("");
    setRequiresDrugLicense(false);
    setDisplayOrder("100");
    setNotice("Category created.");
    await load();
  };

  const toggleStatus = async (category: CategoryRow) => {
    setError("");
    setNotice("");
    const nextStatus = category.status === "active" ? "inactive" : "active";
    const affectedIds = category.parent_id
      ? [category.id]
      : [category.id, ...(childrenByParent.get(category.id) || []).map(child => child.id)];
    const { error: updateError } = await supabase.from("product_categories")
      .update({ status: nextStatus, updated_at: new Date().toISOString() })
      .in("id", affectedIds);
    if (updateError) { setError(updateError.message); return; }
    setNotice(`${category.name} is now ${nextStatus}.`);
    await load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-lg font-bold text-slate-900"><FolderTree size={19}/> Product Categories</div>
          <p className="mt-1 text-xs text-slate-500">Manage departments and assignable product categories. Vendors should assign products to leaf categories, not departments.</p>
        </div>
        <button onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50">
          <RefreshCw size={14} className={loading ? "animate-spin" : ""}/> Refresh
        </button>
      </div>

      {error && <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700"><AlertCircle size={16} className="mt-0.5 shrink-0"/>{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <form onSubmit={addCategory} className="rounded-xl border bg-white p-4 shadow-sm space-y-3">
        <div className="font-semibold text-sm text-slate-800">Add a category</div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="space-y-1 text-xs font-semibold text-slate-600">Category name
            <input value={name} onChange={event => setName(event.target.value)} placeholder="e.g. Frozen Foods" className={inputClass} required/>
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Parent department
            <select value={parentId} onChange={event => setParentId(event.target.value)} className={inputClass}>
              <option value="">Create top-level department</option>
              {roots.filter(root => root.status === "active").map(root => <option key={root.id} value={root.id}>{root.name}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Display order
            <input type="number" value={displayOrder} onChange={event => setDisplayOrder(event.target.value)} className={inputClass}/>
          </label>
          <label className="space-y-1 text-xs font-semibold text-slate-600">Description
            <input value={description} onChange={event => setDescription(event.target.value)} placeholder="Optional category description" className={inputClass}/>
          </label>
        </div>
        <label className="flex items-center gap-2 text-xs text-slate-700">
          <input type="checkbox" checked={requiresDrugLicense} onChange={event => setRequiresDrugLicense(event.target.checked)}/>
          Requires pharmacy/drug licence controls
        </label>
        <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">
          <Plus size={14}/>{saving ? "Saving…" : "Add category"}
        </button>
      </form>

      <div className="rounded-xl border bg-white shadow-sm">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="font-semibold text-sm text-slate-800">Category hierarchy</div>
          <div className="text-xs text-slate-500">{roots.length} departments · {categories.length - roots.length} assignable categories</div>
        </div>
        {loading ? <div className="p-8 text-center text-sm text-slate-500">Loading category tree…</div> : (
          <div className="divide-y">
            {roots.map(root => {
              const children = childrenByParent.get(root.id) || [];
              return <section key={root.id} className="p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-slate-900">{root.name}</div>
                    <div className="text-[11px] text-slate-500">{root.slug} · {children.length} subcategories</div>
                  </div>
                  <button onClick={() => void toggleStatus(root)} className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold ${root.status === "active" ? "text-emerald-700 border-emerald-200" : "text-slate-500"}`}>
                    <Power size={12}/>{root.status}
                  </button>
                </div>
                {children.length > 0 && <div className="mt-3 ml-3 border-l pl-4 space-y-2">
                  {children.map(child => <div key={child.id} className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-800">{child.name}</div>
                      <div className="text-[10px] text-slate-400">{child.slug}{child.requires_drug_license ? " · drug licence required" : ""}</div>
                    </div>
                    <button onClick={() => void toggleStatus(child)} className={`shrink-0 rounded-md border px-2 py-1 text-[10px] font-semibold ${child.status === "active" ? "text-emerald-700 border-emerald-200" : "text-slate-500"}`}>{child.status}</button>
                  </div>)}
                </div>}
              </section>;
            })}
          </div>
        )}
      </div>
    </div>
  );
}
