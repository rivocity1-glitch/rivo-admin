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
type ImportReviewRow = {id:string;product_name:string;brand:string|null;source_company:string|null;source_sku:string|null;source_file:string|null;source_row_number:number|null;reason:string;payload:any;review_status:string;created_at:string};
const PAGE_SIZE=500;
function norm(value:any){return String(value||"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();}
function getReviewSuggestion(item:ImportReviewRow,draft:any,categories:Category[]){
 const reason=String(item.reason||"").toLowerCase();
 const sourceCategory=String(draft.source_subcategory||draft.category||"").trim();
 const categoryTokens=norm(sourceCategory);
 const suggestedCategory=categoryTokens?categories.find(cat=>norm(cat.name)===categoryTokens)||categories.find(cat=>norm(cat.name).includes(categoryTokens)||categoryTokens.includes(norm(cat.name))):undefined;
 if(reason.includes("category"))return {title:"Assign a valid leaf category",detail:suggestedCategory?"The source category \""+sourceCategory+"\" closely matches \""+suggestedCategory.name+"\". Apply it, then save the product.":"No confident category match was found for \""+(sourceCategory||"blank source category")+"\". Choose the closest active leaf category from the category field.",categoryId:suggestedCategory?.id,canApply:!!suggestedCategory};
 if(reason.includes("sku"))return {title:"Resolve the company SKU conflict",detail:"This company SKU is already attached to a different product identity. Compare the existing product with this CSV row. If the CSV SKU is wrong, correct the SKU. If the SKU is right, edit the name, pack size, variant or packaging so the row accurately describes the product already assigned to that SKU.",canApply:false};
 if(reason.includes("barcode"))return {title:"Resolve the barcode conflict",detail:"This barcode is already assigned to a different product identity. Verify the barcode against the product packaging. Correct it only if the CSV value is wrong; otherwise correct the product name, brand, pack size, unit, variant or packaging to match the scanned item.",canApply:false};
 return {title:"Check product identity fields",detail:"Compare the product name, brand, pack size, unit, variant and packaging with the physical product or official brand catalogue. Correct only fields that are inaccurate, then save again.",canApply:false};
}

export default function MasterCatalogueReview(){
 const [rows,setRows]=useState<ReviewProduct[]>([]);
 const [importRows,setImportRows]=useState<ImportReviewRow[]>([]);
 const [categories,setCategories]=useState<Category[]>([]);
 const [parents,setParents]=useState<Record<string,string>>({});
 const [loading,setLoading]=useState(true);
 const [busyId,setBusyId]=useState<string|null>(null);
 const [query,setQuery]=useState("");
 const [notice,setNotice]=useState("");
 const [error,setError]=useState("");
 const [categoryEdits,setCategoryEdits]=useState<Record<string,string>>({});
 const [importEdits,setImportEdits]=useState<Record<string,any>>({});
 const [conflictMatches,setConflictMatches]=useState<Record<string,any[]>>({});
 const [selectedMatches,setSelectedMatches]=useState<Record<string,string>>({});
 const [conflictLoading,setConflictLoading]=useState<string|null>(null);
 async function findConflict(item:ImportReviewRow,draft:any){
  setConflictLoading(item.id);setError("");
  try{
   const isSku=String(item.reason).toLowerCase().includes("sku");
   let request=supabase.from("universal_products").select("id,name,brand,source_company,source_sku,barcode,pack_size,weight,unit,product_variant,packaging_type");
   if(isSku&&item.source_sku)request=request.eq("source_company",item.source_company||"").eq("source_sku",item.source_sku);
   else if(draft.barcode)request=request.eq("barcode",draft.barcode);
   else throw new Error("Source SKU or barcode is missing.");
   const {data,error}=await request.limit(10);if(error)throw error;
   setConflictMatches(v=>({...v,[item.id]:data||[]}));
   if(data&&data.length===1)setSelectedMatches(v=>({...v,[item.id]:data[0].id}));
   if(!data||!data.length)setError("No existing master product found. Verify the source value.");
  }catch(e:any){setError(e?.message||"Could not find the conflicting product.");}finally{setConflictLoading(null);}
 }
 async function keepAsAlias(item:ImportReviewRow,draft:any){
  const targetId=selectedMatches[item.id];if(!targetId)throw new Error("Select the existing master product first.");
  const alias=String(draft.name||"").trim();if(!alias)throw new Error("Alternate product name is required.");
  const normalizeAlias=(v:string)=>v.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const normalized=normalizeAlias(alias);
  const {data:found,error:readError}=await supabase.from("universal_product_aliases").select("universal_product_id,alias").eq("alias",alias).limit(5);
  if(readError)throw readError;
  if(found&&found.length){if(found.some(x=>x.universal_product_id===targetId))return;throw new Error("This alias already belongs to another master product.");}
  const {error}=await supabase.from("universal_product_aliases").insert({universal_product_id:targetId,alias,alias_name:alias,normalized_alias:normalized,brand_normalized:normalizeAlias(String(draft.brand||item.brand||"")),pack_normalized:normalizeAlias(String(draft.pack_size||draft.weight||"")),unit_normalized:normalizeAlias(String(draft.unit||"")),variant_normalized:normalizeAlias(String(draft.product_variant||"")),packaging_normalized:normalizeAlias(String(draft.packaging_type||"")),source:"csv_import_review"});
  if(error)throw error;
 }
 const load=useCallback(async()=>{
  setLoading(true);setError("");
  try{
   const [products,leaves,top,imports]=await Promise.all([
    supabase.from("universal_products").select("id,name,brand,manufacturer,category_id,source_company,source_sku,source_subcategory,barcode,pack_size,weight,unit,product_variant,packaging_type,data_review_note,data_review_status,mrp,image_url,candidate_image_url").eq("data_review_status","needs_review").order("created_at",{ascending:false}).range(0,PAGE_SIZE-1),
    supabase.from("product_categories").select("id,name,parent_id").eq("status","active").not("parent_id","is",null).order("name"),
    supabase.from("product_categories").select("id,name").eq("status","active").is("parent_id",null),
    supabase.from("catalogue_import_review_queue").select("id,product_name,brand,source_company,source_sku,source_file,source_row_number,reason,payload,review_status,created_at").eq("review_status","pending").order("created_at",{ascending:false}).range(0,PAGE_SIZE-1)
   ]);
   if(products.error)throw products.error;if(leaves.error)throw leaves.error;if(top.error)throw top.error;if(imports.error)throw imports.error;
   const pendingImports=(imports.data||[]) as ImportReviewRow[];
   setRows((products.data||[]) as ReviewProduct[]);setImportRows(pendingImports);setCategories((leaves.data||[]) as Category[]);
   setParents(Object.fromEntries((top.data||[]).map((x:any)=>[x.id,x.name])));
   const conflictResults=await Promise.all(pendingImports.filter(item=>/sku|barcode/i.test(item.reason||"")).map(async item=>{
    const payload=item.payload||{};
    let request=supabase.from("universal_products").select("id,name,brand,source_company,source_sku,barcode,pack_size,weight,unit,product_variant,packaging_type");
    if(/sku/i.test(item.reason)&&item.source_sku)request=request.eq("source_company",item.source_company||"").eq("source_sku",item.source_sku);
    else if(payload.barcode)request=request.eq("barcode",payload.barcode);
    else return [item.id,[]] as const;
    const {data,error}=await request.limit(10);
    if(error){console.error("Catalogue conflict lookup failed",item.id,error);return [item.id,[]] as const;}
    return [item.id,data||[]] as const;
   }));
   setConflictMatches(Object.fromEntries(conflictResults));
   setSelectedMatches(Object.fromEntries(conflictResults.filter(([,matches])=>matches.length===1).map(([id,matches])=>[id,matches[0].id])));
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
  <div className="grid gap-3 sm:grid-cols-2"><div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Products awaiting review (loaded)</p><p className="mt-1 text-2xl font-bold">{(rows.length+importRows.length).toLocaleString()}</p></div><div className="rounded-xl border bg-white p-4"><p className="text-xs text-slate-500">Uncategorised / category missing</p><p className="mt-1 text-2xl font-bold text-amber-700">{rows.filter(p=>!p.category_id).length.toLocaleString()}</p></div></div>
  <div className="rounded-xl border bg-white p-4 space-y-3">
   <div><h3 className="font-semibold text-slate-900">CSV import rows awaiting review <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{importRows.length}</span></h3><p className="mt-1 text-xs text-slate-500">These rows were flagged before import, so they are stored separately and are not yet master products.</p></div>
   {importRows.length===0?<p className="text-sm text-slate-500">No CSV rows awaiting review.</p>:<div className="divide-y">{importRows.map(item=>{
    const draft={...(item.payload||{}),...(importEdits[item.id]||{})};
    const setField=(key:string,value:any)=>setImportEdits(v=>({...v,[item.id]:{...(v[item.id]||{}),[key]:value}}));
    return <div key={item.id} className="space-y-3 py-4">
     <div><p className="font-semibold text-sm">{item.product_name}</p><p className="text-xs text-slate-500">{item.brand||"Brand missing"} · {item.source_company||"Company missing"} · SKU {item.source_sku||"—"}</p><p className="mt-1 text-xs text-amber-800">{item.reason}</p><p className="text-[11px] text-slate-400">{item.source_file||"CSV"} · Row {item.source_row_number||"—"}</p></div>
     {(()=>{const suggestion=getReviewSuggestion(item,draft,categories);return <div className="rounded-lg border border-blue-200 bg-blue-50 p-3"><p className="text-sm font-semibold text-blue-950">Suggested fix: {suggestion.title}</p><p className="mt-1 text-xs leading-5 text-blue-900">{suggestion.detail}</p>{suggestion.canApply&&suggestion.categoryId&&<button type="button" onClick={()=>setField("category_id",suggestion.categoryId)} className="mt-2 rounded-md border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-800">Apply suggested category: {categories.find(x=>x.id===suggestion.categoryId)?.name}</button>}</div>;})()}
     {(String(item.reason).toLowerCase().includes("sku")||String(item.reason).toLowerCase().includes("barcode"))&&<div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-semibold text-amber-950">Existing product / alias match</p><button type="button" disabled={conflictLoading===item.id} onClick={()=>void findConflict(item,draft)} className="rounded-md border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900">{conflictLoading===item.id?"Searching…":"Find existing product"}</button></div>
      {(conflictMatches[item.id]||[]).map(match=><label key={match.id} className="flex cursor-pointer items-start gap-2 rounded-md border bg-white p-2 text-xs"><input type="radio" name={"match-"+item.id} checked={selectedMatches[item.id]===match.id} onChange={()=>setSelectedMatches(v=>({...v,[item.id]:match.id}))}/><span><strong>{match.name}</strong><br/>{match.brand||"No brand"} · {match.pack_size||match.weight||"No pack"} {match.unit||""}<br/>SKU: {match.source_sku||"—"} · Barcode: {match.barcode||"—"}</span></label>)}
      {(conflictMatches[item.id]||[]).length>0&&<button type="button" disabled={busyId===item.id||!selectedMatches[item.id]} onClick={async()=>{setBusyId(item.id);setError("");try{await keepAsAlias(item,draft);const {error:queueError}=await supabase.from("catalogue_import_review_queue").update({payload:draft,review_status:"resolved",reviewed_at:new Date().toISOString()}).eq("id",item.id);if(queueError)throw queueError;setImportRows(v=>v.filter(x=>x.id!==item.id));setNotice("Alternate name saved as an alias of the selected master product. No duplicate master product was created.");}catch(e:any){setError(e?.message||"Could not save alias.");}finally{setBusyId(null);}}} className="rounded-md bg-amber-700 px-3 py-2 text-xs font-semibold text-white">Keep as alias of selected product</button>}
     </div>}
     <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      <label className="text-xs font-medium">Product name<input value={draft.name||""} onChange={e=>setField("name",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Brand<input value={draft.brand||""} onChange={e=>setField("brand",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Manufacturer<input value={draft.manufacturer||""} onChange={e=>setField("manufacturer",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Company SKU<input value={draft.source_sku||""} onChange={e=>setField("source_sku",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Pack size<input value={draft.pack_size||draft.weight||""} onChange={e=>{setField("pack_size",e.target.value);setField("weight",e.target.value);}} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Unit<input value={draft.unit||""} onChange={e=>setField("unit",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Variant<input value={draft.product_variant||""} onChange={e=>setField("product_variant",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Packaging<input value={draft.packaging_type||""} onChange={e=>setField("packaging_type",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">Barcode<input value={draft.barcode||""} onChange={e=>setField("barcode",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium">MRP<input type="number" min="0" value={draft.mrp??""} onChange={e=>setField("mrp",e.target.value)} className="mt-1 h-9 w-full rounded border px-2 text-sm"/></label>
      <label className="text-xs font-medium sm:col-span-2">Leaf category<select value={draft.category_id||""} onChange={e=>setField("category_id",e.target.value)} className="mt-1 h-9 w-full rounded border bg-white px-2 text-sm"><option value="">Select category</option>{categories.map(cat=><option key={cat.id} value={cat.id}>{parents[cat.parent_id||""]||"Other"} › {cat.name}</option>)}</select></label>
     </div>
     <div className="flex flex-wrap gap-2">
      <button disabled={busyId===item.id} onClick={async()=>{
       if(!String(draft.name||"").trim()){setError("Product name is required.");return;}
       if(!draft.category_id){setError("Choose an active leaf category before resolving this row.");return;}
       setBusyId(item.id);setError("");setNotice("");
       try{
        const rpcPayload={...draft,name:String(draft.name).trim(),brand:String(draft.brand||"").trim()||null,source_company:item.source_company,source_sku:String(draft.source_sku||"").trim()||null,category_id:draft.category_id,pack_size:String(draft.pack_size||draft.weight||"").trim()||null,weight:String(draft.pack_size||draft.weight||"").trim()||null,mrp:draft.mrp===""||draft.mrp==null?null:Number(draft.mrp)};
        const {data,error:rpcError}=await supabase.rpc("admin_import_universal_catalogue_batch",{p_rows:[rpcPayload]});
        if(rpcError)throw rpcError;
        const outcome=data?.results?.[0];
        if(!outcome||!["created","existing"].includes(outcome.action))throw new Error(outcome?.reason||"The catalogue importer still flags this row for review. Correct the identity fields and try again.");
        if(outcome.product_id&&rpcPayload.mrp&&Number.isFinite(rpcPayload.mrp)){
         const {error:mrpError}=await supabase.from("universal_products").update({mrp:rpcPayload.mrp}).eq("id",outcome.product_id);
         if(mrpError)throw mrpError;
        }
        const {error:queueError}=await supabase.from("catalogue_import_review_queue").update({payload:rpcPayload,product_name:rpcPayload.name,brand:rpcPayload.brand,source_sku:rpcPayload.source_sku,review_status:"resolved",reviewed_at:new Date().toISOString()}).eq("id",item.id);
        if(queueError)throw queueError;
        setImportRows(v=>v.filter(x=>x.id!==item.id));setImportEdits(v=>{const n={...v};delete n[item.id];return n;});setNotice("Product created/matched in the master catalogue and review row resolved.");
       }catch(e:any){setError(e?.message||"Could not resolve this catalogue row.");}
       finally{setBusyId(null);}
      }} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{busyId===item.id?"Saving…":"Save corrections & create/match product"}</button>
      <button disabled={busyId===item.id} onClick={async()=>{setBusyId(item.id);const {error}=await supabase.from("catalogue_import_review_queue").update({review_status:"dismissed",reviewed_at:new Date().toISOString()}).eq("id",item.id);if(error)setError(error.message);else{setImportRows(v=>v.filter(x=>x.id!==item.id));setNotice("Review row dismissed without importing.");}setBusyId(null);}} className="rounded-lg border px-3 py-2 text-xs font-semibold text-slate-600">Dismiss</button>
     </div>
    </div>;
   })}</div>}
  </div>
  <div className="rounded-xl border bg-white"><div className="border-b p-3"><div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search product, brand, company, SKU or review reason" className="h-10 w-full rounded-lg border pl-9 pr-3 text-sm"/></div></div>
  {loading?<div className="p-10 text-center text-sm text-slate-500"><Loader2 className="mx-auto mb-2 animate-spin"/>Loading review queue…</div>:visible.length===0?<div className="p-10 text-center text-sm text-slate-500">No master products are currently waiting for review.</div>:<div className="divide-y">{visible.map(row=><article key={row.id} className="space-y-3 p-4">
   <div className="flex flex-wrap items-start gap-3"><div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-slate-50">{(row.image_url||row.candidate_image_url)?<img src={row.image_url||row.candidate_image_url||""} alt="" className="h-full w-full object-contain"/>:<div className="flex h-full items-center justify-center text-slate-300"><AlertTriangle size={20}/></div>}</div><div className="min-w-0 flex-1"><h3 className="font-semibold text-slate-900">{row.name||"Unnamed product"}</h3><p className="text-xs text-slate-500">{row.brand||"Brand missing"} · {row.pack_size||row.weight||"Pack size missing"} {row.unit||""} · {row.product_variant||"No variant"} · {row.packaging_type||"Packaging not set"}</p><p className="mt-1 text-xs text-slate-500">Company: {row.source_company||"—"} · SKU: {row.source_sku||"—"} · Barcode: {row.barcode||"—"}</p><p className="mt-2 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-800">Reason: {row.data_review_note||"Flagged by import validation"}</p></div></div>
   <div className="flex flex-wrap items-end gap-3"><label className="min-w-[260px] flex-1 text-xs font-semibold text-slate-600">Assign leaf category<select value={categoryEdits[row.id]??row.category_id??""} onChange={e=>setCategoryEdits(v=>({...v,[row.id]:e.target.value}))} className="mt-1 h-10 w-full rounded-lg border bg-white px-3 text-sm"><option value="">Select category</option>{categories.map(c=><option key={c.id} value={c.id}>{parents[c.parent_id||""]||"Other"} › {c.name}</option>)}</select></label><div className="flex gap-2"><button disabled={busyId===row.id} onClick={()=>void decide(row,"rejected")} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2.5 text-xs font-semibold text-red-700 disabled:opacity-50"><X size={14}/> Reject</button><button disabled={busyId===row.id} onClick={()=>void decide(row,"approved")} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white disabled:opacity-50">{busyId===row.id?<Loader2 size={14} className="animate-spin"/>:<Check size={14}/>} Approve</button></div></div>
  </article>)}</div>}
  {rows.length===PAGE_SIZE&&<p className="border-t p-3 text-xs text-amber-700">Showing the first {PAGE_SIZE} pending records. Refine the queue or extend pagination if this limit is reached.</p>}
  </div>
 </section>;
}
