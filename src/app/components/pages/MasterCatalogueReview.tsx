import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Check, X, RefreshCw, Search, AlertTriangle, Loader2 } from "lucide-react";
import { supabase } from "../../../lib/supabase";

type ReviewProduct = {
  id:string; name:string|null; brand:string|null; manufacturer:string|null; category_id:string|null;
  source_company:string|null; source_sku:string|null; source_subcategory:string|null;
  barcode:string|null; pack_size:string|null; weight:string|null; unit:string|null;
  product_variant:string|null; packaging_type:string|null; data_review_note:string|null;
  data_review_status:string|null; mrp:number|null; image_url:string|null; candidate_image_url:string|null;
};
type Category = {id:string;name:string;parent_id:string|null};
const PAGE_SIZE=500;

export default function MasterCatalogueReview(){
 const [rows,setRows]=useState<ReviewProduct[]>([]);
 const [categories,setCategories]=useState<Category[]>([]);
 const [parents,setParents]=useState<Record<string,string>>({});
 const [loading,setLoading]=useState(true);
 const [busyId,setBusyId]=useState<string|null>(null);
 const [query,setQuery]=useState("");
 const [notice,setNotice]=useState("");
 const [error,setError]=useState("");
 const [categoryEdits,setCategoryEdits]=useState<Record<string,string>>({});
 const load=useCallback(async()=>{
  setLoading(true);setError("");
  try{
   const [products,leaves,top]=await Promise.all([
    supabase.from("universal_products").select("id,name,brand,manufacturer,category_id,source_company,source_sku,source_subcategory,barcode,pack_size,weight,unit,product_variant,packaging_type,data_review_note,data_review_status,mrp,image_url,candidate_image_url").eq("data_review_status","needs_review").order("created_at",{ascending:false}).range(0,PAGE_SIZE-1),
    supabase.from("product_categories").select("id,name,parent_id").eq("status","active").not("parent_id","is",null).order("name"),
    supabase.from("product_categories").select("id,name").eq("status","active").is("parent_id",null)
   ]);
   if(products.error)throw products.error;if(leaves.error)throw leaves.error;if(top.error)throw top.error;
   setRows((products.data||[]) as ReviewProduct[]);setCategories((leaves.data||[]) as Category[]);
   setParents(Object.fromEntries((top.data||[]).map((x:any)=>[x.id,x.name])));
  }catch(e:any){setError(e?.message||"Could not load master catalogue review queue.");}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{void load();},[load]);
 const visible=useMemo(()=>rows.filter(p=>[p.name,p.brand,p.source_company,p.source_sku,p.barcode,p.data_review_note].some(v=>String(v||"").toLowerCase().includes(query.trim().toLowerCase()))),[rows,query]);
 async function decide(row:ReviewProduct,status:"approved"|"rejected"){
  if(status==="rejected"&&!window.confirm(`Reject "${row.name||"this product"}" from the shared master catalogue? The record will remain in the database but will not be customer-visible.`))return;
  if(status==="approved"&&!window.confirm(`Approve "${row.name||"this product"}" for the shared master catalogue?`))return;
  setBusyId(row.id);setError("");setNotice("");
  try{
   const categoryId=categoryEdits[row.id]??row.category_id;
   if(status==="approved"&&!categoryId)throw new Error("Assign an active leaf category before approving this product.");
   const {data,error}=await supabase.from("universal_products").update({data_review_status:status,data_review_note:status==="rejected"?(row.data_review_note||"Rejected during admin catalogue review"):null,...(status==="approved"?{category_id:categoryId}:{} )}).eq("id",row.id).eq("data_review_status","needs_review").select("id").maybeSingle();
   if(error)throw error;if(!data)throw new Error("No update confirmed. The product may already have been reviewed.");
   setRows(current=>current.filter(item=>item.id!==row.id));
   setNotice(`"${row.name||"Product"}" marked ${status}.`);
  }catch(e:any){setError(e?.message||"Could not update review status.");}
  finally{setBusyId(null);}
 }
 return <section className="space-y-5">
  <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p><h2 className="mt-1 text-2xl font-bold text-slate-900">Master Catalogue Review</h2><p className="mt-1 text-sm text-slate-500">Persistent queue for master products flagged by the catalogue import process. Review category and identity before approval.</p></div><button onClick={()=>void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-semibold"><RefreshCw size={15} className={loading?"animate-spin":""}/> Refresh</button></header>
  {error&&<div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
  {notice&&<div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
  <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Products awaiting review (loaded)</p><p className="mt-1 text-2xl font-bold">{rows.length.toLocaleString()}</p></div><div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Uncategorised / category missing</p><p className="mt-1 text-2xl font-bold text-amber-700">{rows.filter(p=>!p.category_id).length.toLocaleString()}</p></div></div>
  <div className="rounded-xl border bg-white"><div className="border-b p-3"><div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product, brand, company, SKU or review reason" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></div></div>
  {loading?<div className="p-10 text-center text-sm text-slate-500"><Loader2 className="mx-auto mb-2 animate-spin"/>Loading review queue…</div>:visible.length===0?<div className="p-10 text-center text-sm text-slate-500">No master products are currently waiting for review.</div>:<div className="divide-y">{visible.map(row=><article key={row.id} className="space-y-3 p-4">
   <div className="flex flex-wrap items-start gap-3"><div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-slate-50">{(row.image_url||row.candidate_image_url)?<img src={row.image_url||row.candidate_image_url||""} alt="" className="h-full w-full object-contain"/>:<div className="flex h-full items-center justify-center text-slate-300"><AlertTriangle size={20}/></div>}</div><div className="min-w-0 flex-1"><h3 className="font-semibold text-slate-900">{row.name||"Unnamed product"}</h3><p className="text-xs text-slate-500">{row.brand||"Brand missing"} · {row.pack_size||row.weight||"Pack size missing"} {row.unit||""} · {row.product_variant||"No variant"} · {row.packaging_type||"Packaging not set"}</p><p className="mt-1 text-xs text-slate-500">Company: {row.source_company||"—"} · SKU: {row.source_sku||"—"} · Barcode: {row.barcode||"—"}</p><p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">Reason: {row.data_review_note||"Flagged by import validation"}</p></div></div>
   <div className="flex flex-wrap items-end gap-3"><label className="min-w-[260px] flex-1 text-xs font-semibold text-slate-600">Assign leaf category<select value={categoryEdits[row.id]??row.category_id??""} onChange={e=>setCategoryEdits(v=>({...v,[row.id]:e.target.value}))} className="mt-1 h-10 w-full rounded-lg border bg-white px-3 text-sm"><option value="">Select category</option>{categories.map(c=><option key={c.id} value={c.id}>{parents[c.parent_id||""]||"Other"} › {c.name}</option>)}</select></label><div className="flex gap-2"><button disabled={busyId===row.id} onClick={()=>void decide(row,"rejected")} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-700 disabled:opacity-50"><X size={14}/> Reject</button><button disabled={busyId===row.id} onClick={()=>void decide(row,"approved")} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50">{busyId===row.id?<Loader2 size={14} className="animate-spin"/>:<Check size={14}/>} Approve</button></div></div>
  </article>)}</div>}
  {rows.length===PAGE_SIZE&&<p className="border-t p-3 text-xs text-amber-700">Showing the first {PAGE_SIZE} pending records. Refine the queue or extend pagination if this limit is reached.</p>}
  </div>
 </section>;
}
