import React, { useCallback, useEffect, useState } from "react";
import { supabase } from "../../../lib/supabase";
import { RefreshCw, Eye, EyeOff, Plus, ToggleLeft, ToggleRight } from "lucide-react";

type ProductCategory = { id: string; name: string; slug: string; status: string; is_visible_in_storefront: boolean; is_featured: boolean; display_order: number };
type BusinessCategory = { id: string; name: string; slug: string; status: string; display_order: number };
type Banner = { id: string; title: string; image_url: string; redirect_url: string | null; is_active: boolean };

export function WebsiteControlCenter() {
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [businessCategories, setBusinessCategories] = useState<BusinessCategory[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [bannerTitle, setBannerTitle] = useState("");
  const [bannerImage, setBannerImage] = useState("");
  const [bannerUrl, setBannerUrl] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    const [products, businesses, bannerRows] = await Promise.all([
      supabase.from("product_categories").select("id,name,slug,status,is_visible_in_storefront,is_featured,display_order").order("display_order"),
      supabase.from("vendor_business_categories").select("id,name,slug,status,display_order").order("display_order"),
      supabase.from("banners").select("id,title,image_url,redirect_url,is_active").order("created_at", { ascending: false })
    ]);
    const firstError = products.error || businesses.error || bannerRows.error;
    if (firstError) setError(firstError.message);
    setCategories((products.data || []) as ProductCategory[]);
    setBusinessCategories((businesses.data || []) as BusinessCategory[]);
    setBanners((bannerRows.data || []) as Banner[]);
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const updateRow = async (table: string, id: string, patch: Record<string, unknown>) => {
    setSaving(id); setError(""); setNotice("");
    const { error: updateError } = await supabase.from(table).update(patch).eq("id", id);
    if (updateError) setError(updateError.message);
    else { setNotice("Website setting updated."); await load(); }
    setSaving(null);
  };

  const addProductCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = categoryName.trim();
    if (!name) return;
    const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    setSaving("new-product");
    const { error: insertError } = await supabase.from("product_categories").insert({ name, slug, status: "active", is_visible_in_storefront: true, is_featured: false, display_order: categories.length + 1 });
    if (insertError) setError(insertError.message); else { setCategoryName(""); setNotice("Product category created."); await load(); }
    setSaving(null);
  };

  const addBusinessCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = businessName.trim();
    if (!name) return;
    const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    setSaving("new-business");
    const { error: insertError } = await supabase.from("vendor_business_categories").insert({ name, slug, status: "active", display_order: businessCategories.length + 1 });
    if (insertError) setError(insertError.message); else { setBusinessName(""); setNotice("Business category created."); await load(); }
    setSaving(null);
  };

  const addBanner = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!bannerTitle.trim() || !bannerImage.trim()) return;
    setSaving("new-banner");
    const { error: insertError } = await supabase.from("banners").insert({ title: bannerTitle.trim(), image_url: bannerImage.trim(), redirect_url: bannerUrl.trim() || null, is_active: true });
    if (insertError) setError(insertError.message); else { setBannerTitle(""); setBannerImage(""); setBannerUrl(""); setNotice("Homepage banner created."); await load(); }
    setSaving(null);
  };

  const Panel = ({ title, description, children }: { title: string; description: string; children: React.ReactNode }) => (
    <section className="bg-white border border-[#E2E8F0] rounded-2xl p-5 space-y-4">
      <div><h2 className="text-base font-bold text-[#0F172A]">{title}</h2><p className="text-xs text-[#64748B] mt-1">{description}</p></div>
      {children}
    </section>
  );

  const Status = ({ active }: { active: boolean }) => <span className={`px-2 py-1 rounded-full text-[10px] font-bold uppercase ${active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{active ? "Active" : "Inactive"}</span>;

  return <div className="max-w-6xl mx-auto space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-[10px] uppercase tracking-[0.18em] font-bold text-emerald-600">Super Admin</p><h1 className="text-2xl font-bold text-[#0F172A]">Website Control Center</h1><p className="text-sm text-[#64748B] mt-1">Manage what customers can discover on the RivoCity website.</p></div>
      <button onClick={() => void load()} disabled={loading} className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold flex items-center gap-2"><RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh</button>
    </div>
    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs p-3">{error}</div>}
    {notice && <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs p-3">{notice}</div>}
    {loading ? <div className="p-12 text-center text-sm text-slate-400">Loading website controls…</div> : <>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Panel title="Product categories" description="Create categories and control whether they are active, visible, or featured in the customer storefront.">
          <form onSubmit={addProductCategory} className="flex gap-2"><input value={categoryName} onChange={e=>setCategoryName(e.target.value)} placeholder="New product category" className="min-w-0 flex-1 h-10 px-3 rounded-lg border border-slate-200 text-sm" /><button disabled={!categoryName.trim() || saving==="new-product"} className="h-10 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50"><Plus className="w-4 h-4" /></button></form>
          <div className="divide-y divide-slate-100">{categories.map(row=><div key={row.id} className="py-3 flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm font-semibold text-slate-800">{row.name}</p><p className="text-[10px] text-slate-400">/{row.slug}</p></div><div className="flex items-center gap-2"><Status active={row.status==="active"} /><button title="Toggle active" disabled={saving===row.id} onClick={()=>void updateRow("product_categories",row.id,{status:row.status==="active"?"inactive":"active"})} className="p-2 rounded-lg border border-slate-200">{row.status==="active"?<ToggleRight className="w-4 h-4 text-emerald-600"/>:<ToggleLeft className="w-4 h-4 text-slate-400"/>}</button><button title="Toggle storefront visibility" disabled={saving===row.id} onClick={()=>void updateRow("product_categories",row.id,{is_visible_in_storefront:!row.is_visible_in_storefront})} className="p-2 rounded-lg border border-slate-200">{row.is_visible_in_storefront?<Eye className="w-4 h-4"/>:<EyeOff className="w-4 h-4 text-slate-400"/>}</button><button title="Toggle featured" disabled={saving===row.id} onClick={()=>void updateRow("product_categories",row.id,{is_featured:!row.is_featured})} className={`px-2 py-2 rounded-lg border text-[10px] font-bold ${row.is_featured?"border-emerald-300 text-emerald-700":"border-slate-200 text-slate-500"}`}>{row.is_featured?"Featured":"Feature"}</button></div></div>)}</div>
        </Panel>
        <Panel title="Store/business categories" description="Control the business types vendors can select and customers can browse.">
          <form onSubmit={addBusinessCategory} className="flex gap-2"><input value={businessName} onChange={e=>setBusinessName(e.target.value)} placeholder="New business category" className="min-w-0 flex-1 h-10 px-3 rounded-lg border border-slate-200 text-sm" /><button disabled={!businessName.trim() || saving==="new-business"} className="h-10 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50"><Plus className="w-4 h-4" /></button></form>
          <div className="divide-y divide-slate-100">{businessCategories.map(row=><div key={row.id} className="py-3 flex items-center justify-between gap-3"><div><p className="text-sm font-semibold text-slate-800">{row.name}</p><p className="text-[10px] text-slate-400">/{row.slug}</p></div><div className="flex items-center gap-2"><Status active={row.status==="active"} /><button disabled={saving===row.id} onClick={()=>void updateRow("vendor_business_categories",row.id,{status:row.status==="active"?"inactive":"active"})} className="p-2 rounded-lg border border-slate-200">{row.status==="active"?<ToggleRight className="w-4 h-4 text-emerald-600"/>:<ToggleLeft className="w-4 h-4 text-slate-400"/>}</button></div></div>)}</div>
        </Panel>
      </div>
      <Panel title="Homepage banners" description="Add promotional banners and activate or deactivate existing website campaigns.">
        <form onSubmit={addBanner} className="grid grid-cols-1 md:grid-cols-3 gap-2"><input value={bannerTitle} onChange={e=>setBannerTitle(e.target.value)} placeholder="Banner title" className="h-10 px-3 rounded-lg border border-slate-200 text-sm"/><input value={bannerImage} onChange={e=>setBannerImage(e.target.value)} placeholder="Image URL" className="h-10 px-3 rounded-lg border border-slate-200 text-sm"/><div className="flex gap-2"><input value={bannerUrl} onChange={e=>setBannerUrl(e.target.value)} placeholder="Redirect URL (optional)" className="min-w-0 flex-1 h-10 px-3 rounded-lg border border-slate-200 text-sm"/><button disabled={!bannerTitle.trim()||!bannerImage.trim()||saving==="new-banner"} className="h-10 px-3 rounded-lg bg-emerald-600 text-white text-xs font-bold"><Plus className="w-4 h-4"/></button></div></form>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">{banners.map(row=><div key={row.id} className="flex items-center gap-3 p-3 rounded-xl border border-slate-100"><img src={row.image_url} alt="" className="w-20 h-14 object-cover rounded-lg bg-slate-100"/><div className="min-w-0 flex-1"><p className="text-sm font-semibold truncate">{row.title}</p><Status active={row.is_active}/></div><button disabled={saving===row.id} onClick={()=>void updateRow("banners",row.id,{is_active:!row.is_active})} className="p-2 rounded-lg border border-slate-200">{row.is_active?<ToggleRight className="w-4 h-4 text-emerald-600"/>:<ToggleLeft className="w-4 h-4 text-slate-400"/>}</button></div>)}</div>
      </Panel>
    </>}
  </div>;
}
