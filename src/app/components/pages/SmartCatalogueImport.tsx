import React, { useRef, useState } from "react";
import { Upload, Loader2, Search, Save, ArrowLeft, Image as ImageIcon, ExternalLink } from "lucide-react";
import { supabase } from "../../../lib/supabase";
import ProductCatalogue from "./ProductCatalogue";
import ProductMatchingReview from "./ProductMatchingReview";
import VendorCatalogueRequests from "./VendorCatalogueRequests";
import MasterCatalogueReview from "./MasterCatalogueReview";

type ProductRow = {
  key: string; id?: string; sourceRowNumber?: number; name: string; brand: string; category: string; category_id: string; source_company: string; source_sku: string; source_subcategory: string;
  barcode: string; manufacturer: string; weight: string; unit: string; description: string; product_variant: string; packaging_type: string; pack_size: string; mrp: string;
  selected: boolean; status: "New" | "Duplicate" | "Needs Review"; reviewReason?: string; exactIdentityMatch?: boolean;
  imageUrl: string; imageQuery: string; imageResults: ImageResult[]; imageMessage: string;
  searching: boolean; savingImage: boolean;
};
type ImageResult = { name: string; image: string; source: string; sourceUrl: string; license: string };

const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function parseCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "").replace(/\u0000/g, "");
  const first = source.split(/\r?\n/).find(line => line.trim()) || "";
  const delimiters = [",", ";", "\t"];
  const delimiter = delimiters.sort((a,b) => first.split(a).length - first.split(b).length).pop() || ",";
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false;
  for (let i=0;i<source.length;i++) {
    const ch=source[i], next=source[i+1];
    if (ch === '"' && quoted && next === '"') { cell += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (ch === delimiter && !quoted) { row.push(cell.trim()); cell=""; }
    else if ((ch === "\n" || ch === "\r") && !quoted) { if(ch==="\r"&&next==="\n")i++; row.push(cell.trim()); if(row.some(v=>v))rows.push(row); row=[]; cell=""; }
    else cell += ch;
  }
  row.push(cell.trim()); if(row.some(v=>v))rows.push(row);
  if(quoted)throw new Error("CSV has an unclosed quotation mark.");
  if(rows.length<2)throw new Error("CSV must include a header and at least one product.");
  return rows;
}
const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name","description","product","product_name","productname","product_title","item","item_name","item_description","description_of_goods","product_description","product_desc","goods_description","material_description","name_of_product","product_name_english","item_details","product_details","full_product_name"],
  source_company: ["company","source_company","parent_company","parent_company_name","brand_owner","company_group","manufacturer_company"], source_sku: ["sku_id","source_sku","company_sku","supplier_sku","manufacturer_sku","mfg_sku","product_code","item_code","article_code","sku"], source_subcategory: ["subcategory","sub_category","product_subcategory","source_subcategory","leaf_category","sub_category_name"],
  mrp: ["mrp","max_retail_price","maximum_retail_price","retail_price"],
  brand: ["brand","brand_name","make"], category: ["category","category_name","product_category","vendor_category"],
  barcode: ["barcode","ean","upc","ean_code","barcode_ean","gtin"],
  manufacturer: ["manufacturer","manufacturer_name","mfg","made_by"],
  weight: ["weight","net_weight"],
  unit: ["unit","unit_of_measure","uom"], product_variant: ["product_variant","variant_name","flavour","flavor","type"],
  packaging_type: ["packaging_type","package_type","container_type","pack_type","packaging"],
  variant: ["variant"],
  pack_size: ["pack_size","net_quantity","packaging_size","quantity_per_pack","size"], description: ["long_description","details"]
};
const headerKey = (value: unknown) => String(value ?? "").toLowerCase().trim().replace(/\\uFEFF/g,"").replace(/[∩╝è*]/g,"").replace(/\\([^)]*\\)/g,"").replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
const PACKAGING_TYPES = new Set(["pouch","bottle","jar","can","tin","sachet","packet","carton","box","tub","bag","tray","blister","strip","tube","drum","bucket","refill","spray","pump","wrapper","sleeve","sachet pack"]);
const isPackagingType = (value: string) => {
  const normalized=normalize(value);
  return PACKAGING_TYPES.has(normalized)||[...PACKAGING_TYPES].some(type=>normalized.split(" ").includes(type));
};
function recordsFromGrid(grid: unknown[][]) {
  const rows = grid.map(row => (row || []).map(v => String(v ?? "").trim()));
  let headerIndex = -1; let indexes: Record<string,number> = {};
  for (let r=0; r<Math.min(rows.length,30); r++) {
    const headers=rows[r].map(headerKey); const candidate:Record<string,number>={};
    for (const [field,names] of Object.entries(HEADER_ALIASES)) { const idx=headers.findIndex(h=>names.includes(h)); if(idx>=0)candidate[field]=idx; }
    if(candidate.name!==undefined){headerIndex=r;indexes=candidate;break;}
  }
  if(headerIndex<0){const detected=rows.slice(0,5).map(row=>row.filter(Boolean).join(" | ")).filter(Boolean).join(" / ");throw new Error("Could not identify a product-name column in the first 30 rows. Supported headers include Product Name, Item Name, Product, Item Description and Name. Detected: "+(detected||"no readable headers"));}
  const get=(values:string[],field:string)=>indexes[field]===undefined?"":(values[indexes[field]]||"").trim();
  return rows.slice(headerIndex+1).map((values,i)=>{
    const rawVariant=get(values,"variant");
    const explicitPackaging=get(values,"packaging_type");
    const explicitProductVariant=get(values,"product_variant");
    const packSize=get(values,"pack_size")||get(values,"weight");
    return {line:headerIndex+i+2,name:get(values,"name"),brand:get(values,"brand"),category:get(values,"source_subcategory")||get(values,"category"),source_company:get(values,"source_company"),source_sku:get(values,"source_sku"),source_subcategory:get(values,"source_subcategory"),mrp:get(values,"mrp"),barcode:get(values,"barcode"),manufacturer:get(values,"manufacturer")||get(values,"source_company"),weight:get(values,"weight")||packSize,pack_size:packSize,unit:get(values,"unit"),product_variant:explicitProductVariant||(rawVariant&&!isPackagingType(rawVariant)?rawVariant:""),packaging_type:explicitPackaging||(rawVariant&&isPackagingType(rawVariant)?rawVariant:""),description:get(values,"description")};
  }).filter(row=>row.name);
}
function recordsFromCsv(text: string) { return recordsFromGrid(parseCsv(text)); }

export default function SmartCatalogueImport() {
  const inputRef=useRef<HTMLInputElement>(null);
  const [drag,setDrag]=useState(false);
  const [stage,setStage]=useState<"upload"|"review"|"images">("upload");
  const [rows,setRows]=useState<ProductRow[]>([]);
  const [fileName,setFileName]=useState("");
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const [categories,setCategories]=useState<Array<{id:string;name:string;label:string}>>([]);
  const [catalogueView,setCatalogueView]=useState<"import"|"matching"|"requests"|"master"|"review">("import");

  const loadCategories=async()=>{
    const [leafResult,parentResult]=await Promise.all([
      supabase.from("product_categories").select("id,name,parent_id").eq("status","active").not("parent_id","is",null).order("name"),
      supabase.from("product_categories").select("id,name").eq("status","active").is("parent_id",null)
    ]);
    if(leafResult.error)throw leafResult.error;
    if(parentResult.error)throw parentResult.error;
    const parentNames=new Map((parentResult.data||[]).map(parent=>[parent.id,parent.name]));
    const rows=(leafResult.data||[]).map(category=>({
      id:category.id,
      name:category.name,
      label:`${parentNames.get(category.parent_id||"")||"Other"} › ${category.name}`
    }));
    setCategories(rows);
    return rows;
  };
  const handleFile=async(file?:File)=>{
    if(!file)return;
    setError("");setNotice("");setFileName(file.name);
    if(!/\.(csv|xlsx|xls)$/i.test(file.name)){setError("Please select a CSV or Excel file.");return;}
    setBusy(true);
    try{
      let records: ReturnType<typeof recordsFromCsv>;
      if (/\.(xlsx|xls)$/i.test(file.name)) {
        const XLSX = await import("xlsx");
        const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
        let parsed: ReturnType<typeof recordsFromCsv> | null = null;
        let lastError: unknown = null;
        for (const sheetName of workbook.SheetNames) {
          const sheet = workbook.Sheets[sheetName];
          if (!sheet) continue;
          const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false }) as unknown[][];
          try { const candidate = recordsFromGrid(grid); if (candidate.length) { parsed = candidate; break; } }
          catch (err) { lastError = err; }
        }
        if (!parsed) throw (lastError instanceof Error ? lastError : new Error("No worksheet contains a recognizable product-name column."));
        records = parsed;
      } else { records = recordsFromCsv(await file.text()); }
      // Only load existing products that could match this file. Fetching the
      // entire master catalogue before every import becomes increasingly slow.
      const uniqueValues=(values:string[])=>[...new Set(values.map(value=>value.trim()).filter(Boolean))];
      const importBrands=uniqueValues(records.map(row=>row.brand));
      const importCompanies=uniqueValues(records.map(row=>row.source_company));
      const importBarcodes=uniqueValues(records.map(row=>row.barcode));
      const fetchMatches=async(column:"brand"|"source_company"|"barcode",values:string[])=>{
        const matches:any[]=[];
        for(let valueOffset=0;valueOffset<values.length;valueOffset+=100){
          const valueChunk=values.slice(valueOffset,valueOffset+100);
          for(let from=0;;from+=1000){
            const page=await supabase.from("universal_products")
              .select("id,name,brand,barcode,weight,pack_size,unit,product_variant,packaging_type,source_company,source_sku")
              .in(column,valueChunk).range(from,from+999);
            if(page.error)throw page.error;
            matches.push(...(page.data||[]));
            if((page.data||[]).length<1000)break;
          }
        }
        return matches;
      };
      const [categoryRows,brandMatches,companyMatches,barcodeMatches]=await Promise.all([
        loadCategories(),
        fetchMatches("brand",importBrands),
        fetchMatches("source_company",importCompanies),
        fetchMatches("barcode",importBarcodes)
      ]);
      const existing=[...new Map([...brandMatches,...companyMatches,...barcodeMatches].map(product=>[product.id,product])).values()];
      const normalizeCategory=(v:string)=>normalize(v);
      const categoryAliases: Record<string, string[]> = {
        "Grocery": ["groceries","food","food products","fmcg","staples","grocery and staples"],
        "Fruits & Vegetables": ["fruits","vegetables","fresh produce"],
        "Dairy": ["dairy products","milk products"],
        "Bakery": ["bread","cakes","rusk","bakery products"],
        "Personal Care": ["personalcare","beauty","hygiene"],
        "Home & Kitchen": ["home","kitchen","utensils"],
        "Medical": ["healthcare","health","pharmacy","medicines"],
        "Pet Food": ["pet","pet supplies","petcare"],
        "Stationery": ["stationary","office supplies","school supplies"],
        "Electronics": ["electronic","electronics"],
        "Biscuits & Cookies": ["biscuits","cookies","confectionery"],
        "Chips & Crisps": ["chips","crisps","wafers"],
        "Namkeen & Savoury Snacks": ["namkeen","bhujia","farsan"],
        "Chocolates & Candies": ["chocolate","candies","toffee"],
        "Indian Sweets": ["indian sweets","mithai","pedha","barfi"],
        "Milk & Milk Drinks": ["milk","flavoured milk"],
        "Curd & Yogurt": ["curd","dahi","yogurt"],
        "Paneer & Tofu": ["paneer","tofu"],
        "Butter & Ghee": ["butter","ghee"],
        "Cheese": ["cheese"],
        "Eggs": ["eggs","egg"],
        "Tea & Coffee": ["tea and coffee","tea","coffee"],
        "Soft Drinks & Soda": ["soft drinks","cold drinks","soda","cola"],
        "Fruit Juices & Drinks": ["juice","juices"],
        "Packaged Water": ["water","mineral water"],
        "Skin Care": ["skin care","skincare"],
        "Hair Care": ["hair care","haircare"],
        "Oral Care": ["oral care","dental care"],
        "Bath & Body Care": ["bath and body","soap","body wash"],
        "Smartphones": ["mobile phones","smartphones"],
        "Chargers, Cables & Power Banks": ["mobile accessories","chargers","cables"],
        "Tools & Hardware": ["hardware","tools"],
        "Flowers & Plants": ["flowers","florist"],
        "Deodorants & Fragrances": ["perfume","attar","ittar","itr","fragrance","deo","body spray"],
        "Footwear": ["shoes","sandals","slippers","flip flops"],
        "Clothing": ["apparel","garments","fashion clothing","ethnic wear"],
        "Cookware & Bakeware": ["cookware","bakeware","pots and pans"]
      };
      const inferCategory = (r: typeof records[number]) => {
        const supplied = normalizeCategory(r.category);
        if (supplied && !["uncategorised","uncategorized","unclassified","other","na","n a"].includes(supplied)) {
          const direct = categoryRows.find(c => normalizeCategory(c.name) === supplied);
          if (direct) return direct;
          const alias = Object.entries(categoryAliases).find(([, values]) => values.some(v => normalizeCategory(v) === supplied));
          if (alias) return categoryRows.find(c => normalizeCategory(c.name) === normalizeCategory(alias[0]));
        }
        const haystack = normalize([r.name,r.brand,r.category,r.product_variant,r.description,r.manufacturer].filter(Boolean).join(" "));
        const has = (...terms:string[]) => terms.some(term => haystack.includes(normalize(term)));
        const inferredName =
          has("attar","ittar","itr","perfume","fragrance","eau de parfum","eau de toilette","body spray","deodorant","deo") ? "Deodorants & Fragrances" :
          has("sandal","slipper","shoe","footwear","flip flop","flip-flop") ? "Footwear" :
          has("saree","sari","kurti","shirt","t shirt","trouser","jeans","dress","legging","shorts","ethnic wear") ? "Clothing" :
          has("pressure cooker","frying pan","tawa","kadhai","kadai","cookware","bakeware","saucepan") ? "Cookware & Bakeware" :
          has("plate","dish","thali","bowl","saucer","serving tray","spoon","fork","ladle","peeler","chopper","kitchen utensil") ? "Kitchen Tools & Utensils" :
          has("dry fruit box","storage box","food container","lunch box","container set") ? "Food Storage & Containers" :
          has("rack","hanger","laundry basket","wall clock","photo frame","key holder","organizer") ? "Home Organization" :
          has("biscuit","cookie","parle-g","britannia") ? "Biscuits & Cookies" :
          has("chips","crisps","wafers") ? "Chips & Crisps" :
          has("namkeen","bhujia","sev","farsan") ? "Namkeen & Savoury Snacks" :
          has("chocolate","candy","toffee") ? "Chocolates & Candies" :
          has("ladoo","barfi","pedha","gulab jamun","rasgulla","mithai") ? "Indian Sweets" :
          has("sunflower oil","refined oil","groundnut oil","soyabean oil","soya oil","mustard oil","rice bran oil","edible oil","cooking oil","olive oil","saffola") ? "Edible Oils & Ghee" :
          has("atta","wheat flour","maida","besan","sooji","suji") ? "Atta, Flour & Sooji" :
          has("rice") ? "Rice & Rice Products" :
          has("dal","pulses","lentils","rajma","chana") ? "Dals, Pulses & Beans" :
          has("spices","masala","turmeric","mustard seeds","cumin","hing") ? "Spices & Masalas" :
          has("sugar","salt","jaggery","sweetener") ? "Salt, Sugar & Sweeteners" :
          has("almond","cashew","pistachio","raisin","walnut","peanut","dry fruit") ? "Dry Fruits, Nuts & Seeds" :
          has("pickle","chutney","ketchup","sauce","vinegar") ? "Pickles, Chutneys & Condiments" :
          has("noodles","pasta","vermicelli","soup") ? "Instant Noodles & Pasta" :
          has("oats","cornflakes","muesli","cereal","granola") ? "Breakfast & Cereals" :
          has("milk","taaza","toned milk","full cream milk") ? "Milk & Milk Drinks" :
          has("curd","dahi","yogurt","lassi") ? "Curd & Yogurt" :
          has("paneer","tofu") ? "Paneer & Tofu" :
          has("butter","ghee") ? "Butter & Ghee" :
          has("cheese") ? "Cheese" :
          has("egg") ? "Eggs" :
          has("bread","bun","pav","cake","rusk","toast","muffin","croissant") ? "Bakery" :
          has("tea","coffee") ? "Tea & Coffee" :
          has("juice") ? "Fruit Juices & Drinks" :
          has("water bottle","mineral water") ? "Packaged Water" :
          has("soft drink","cold drink","soda","cola","energy drink") ? "Soft Drinks & Soda" :
          has("shampoo","hair oil","conditioner") ? "Hair Care" :
          has("toothpaste","toothbrush","mouthwash") ? "Oral Care" :
          has("soap","body wash","body lotion") ? "Bath & Body Care" :
          has("face wash","skin cream","moisturizer","sunscreen","serum","cleanser","facial","acne","aloe vera gel","uv fluid","clay mask","under eye","gel creme","skin quench","revitalift") ? "Skin Care" :
          has("detergent","washing powder","fabric softener","matic liquid","surf excel","rin ") ? "Laundry & Detergents" :
          has("dishwash","dish wash") ? "Dishwash & Kitchen Cleaners" :
          has("floor cleaner","toilet cleaner","surface cleaner","domex","harpic") ? "Toilet & Bathroom Cleaners" :
          has("mobile","smartphone","iphone","android phone") ? "Smartphones" :
          has("charger","cable","power bank","earphone","headphone") ? "Chargers, Cables & Power Banks" :
          has("laptop","computer","keyboard","mouse","monitor") ? "Computers & Laptops" :
          has("notebook","pen","pencil","marker","stationery","paper") ? "Stationery" :
          has("dog food","cat food","pet food","kibble") ? "Pet Food & Treats" :
          has("medicine","tablet","capsule","syrup","medical") ? "Medical" :
          has("flower","bouquet","rose","garland") ? "Flowers & Plants" :
          has("utensil","cookware","kitchen","container","cooker") ? "Kitchen Tools & Utensils" :
          has("car","bike","motorcycle","helmet") ? "Car & Bike Accessories" :
          has("chicken","poultry") ? "Chicken & Poultry" :
          has("mutton","lamb","goat meat") ? "Mutton & Lamb" :
          has("fish","rohu","pomfret","surmai") ? "Fresh Fish" :
          has("prawn","shrimp","crab","seafood") ? "Prawns & Seafood" :
          has("baby food","infant formula","baby cereal") ? "Baby Food & Formula" :
          has("diaper","diapers","baby wipes") ? "Diapers & Wipes" :
          has("sofa","chair","table","wardrobe","furniture") ? "Living Room Furniture" :
          has("book","textbook","novel","workbook") ? "Books & Educational Material" :
          has("toy","doll","action figure") ? "Toys & Action Figures" :
          has("board game","playing cards","chess","carrom") ? "Board & Card Games" :
          has("dumbbell","treadmill","yoga mat","fitness") ? "Fitness & Exercise Equipment" :
          has("cricket bat","football","badminton","sports equipment") ? "Sports Equipment" :
          has("hammer","drill","wrench","screw","bolt","hardware") ? "Tools & Hardware" :
          has("flower","bouquet","rose","garland") ? "Flowers & Plants" :
          has("gift","greeting card","occasion") ? "Gifts & Occasion Items" :
          has("local specialty","regional product","handmade") ? "Regional & Local Products" :
          has("shirt","jeans","saree","kurti","footwear","shoes") ? "Fashion" :
          has("sunflower oil","rice","atta","dal","sugar","salt","spice","masala","grocery") ? "Grocery" : "";
        return inferredName ? categoryRows.find(c => normalizeCategory(c.name) === normalizeCategory(inferredName)) : undefined;
      };
      // Keep category resolution requests small: the database resolver performs
      // per-row category inference and large CSV payloads can exceed Postgres statement timeout.
      const resolvedCategoryByIndex=new Map<number,string>();
      const categoryChunkSize=20;
      for(let offset=0;offset<records.length;offset+=categoryChunkSize){
        const categoryChunk=records.slice(offset,offset+categoryChunkSize);
        const {data:categoryPreview,error:categoryPreviewError}=await supabase.rpc("resolve_catalogue_import_categories",{
          p_rows:categoryChunk.map(r=>({name:r.name,product_variant:r.product_variant,category:r.category,source_subcategory:r.source_subcategory}))
        });
        if(categoryPreviewError)throw new Error(`Category preview failed at row ${offset+1}: ${categoryPreviewError.message}`);
        for(const item of categoryPreview||[]){
          resolvedCategoryByIndex.set(offset+Number((item as any).source_index),String((item as any).category_id||""));
        }
      }
      const mapped=records.map((r,i)=>{
        const cat=inferCategory(r);
        return {...r,key:`csv-${Date.now()}-${i}`,sourceRowNumber:r.line,category_id:cat?.id||resolvedCategoryByIndex.get(i)||"",selected:true,status:"New" as const,imageUrl:"",imageQuery:[r.name,r.brand,r.pack_size||r.weight,r.product_variant,r.packaging_type,"product packaging"].filter(Boolean).join(" "),imageResults:[],imageMessage:"",searching:false,savingImage:false,};
      });
      const identity=(p:any)=>({name:normalize(p.name||""),brand:normalize(p.brand||""),pack:normalize(p.pack_size||p.weight||""),unit:normalize(p.unit||""),variant:normalize(p.product_variant||""),packaging:normalize(p.packaging_type||"")});
      const sameIdentity=(a:any,b:any)=>{const x=identity(a),y=identity(b);return x.name===y.name&&x.brand===y.brand&&x.pack===y.pack&&x.unit===y.unit&&x.variant===y.variant&&x.packaging===y.packaging;};
      const seen: any[]=[];
      const marked=mapped.map(row=>{
        const barcode=String(row.barcode||"").trim();
        const sourceKey=(p:any)=>normalize(String(p.source_company||""))+"|"+normalize(String(p.source_sku||""));
        const hasSourceKey=!!row.source_company.trim()&&!!row.source_sku.trim();
        const sourceMatch=hasSourceKey?(existing.find(p=>sourceKey(p)===sourceKey(row))||seen.find(p=>sourceKey(p)===sourceKey(row))):undefined;
        const sourceConflict=!!sourceMatch&&!sameIdentity(row,sourceMatch);
        const databaseBarcodeMatch=barcode?existing.find(p=>String(p.barcode||"").trim()===barcode):undefined;
        const csvBarcodeMatch=barcode?seen.find(p=>String(p.barcode||"").trim()===barcode):undefined;
        const databaseIdentityMatch=!barcode?existing.find(p=>sameIdentity(row,p)):undefined;
        const csvIdentityMatch=!barcode?seen.find(p=>sameIdentity(row,p)):undefined;
        const barcodeMatch=databaseBarcodeMatch||csvBarcodeMatch;
        const exactIdentityMatch=sourceMatch&&!sourceConflict?sourceMatch:(databaseIdentityMatch||csvIdentityMatch||(barcodeMatch&&sameIdentity(row,barcodeMatch)));
        const reviewReason=!row.category_id?"category":sourceConflict?"source_sku":(barcodeMatch&&!sameIdentity(row,barcodeMatch)?"barcode":undefined);
        const status=reviewReason?"Needs Review":(exactIdentityMatch?"Duplicate":"New");
        seen.push(row);
        return {...row,status:status as ProductRow["status"],reviewReason,exactIdentityMatch:!!exactIdentityMatch,selected:status==="New"};
      });
      setRows(marked);setFileName(file.name);setStage("review");
      const duplicateCount=marked.filter(x=>x.status==="Duplicate").length;
      const reviewCount=marked.filter(x=>x.status==="Needs Review").length;
      setNotice(`Read ${marked.length} product rows: ${duplicateCount} exact duplicates and ${reviewCount} rows need review. Only new products are selected for import.`);
    }catch(e:any){setError(e?.message||"Could not read this CSV.");}
    finally{setBusy(false);if(inputRef.current)inputRef.current.value="";}
  };
  const updateRow=(key:string,patch:Partial<ProductRow>)=>setRows(current=>current.map(row=>row.key===key?{...row,...patch}:row));
  const importSelected=async()=>{
    const selected=rows.filter(r=>r.selected&&r.status==="New");
    const reviewRows=rows.filter(r=>r.status==="Needs Review");
    if(!selected.length&&!reviewRows.length){setError("There are no selected products or review rows to save.");return;}
    setBusy(true);setError("");setNotice("");
    try{
      if(reviewRows.length){
        const reviewPayload=reviewRows.map(r=>{
          const sourceFingerprint=[fileName,String(r.sourceRowNumber||""),r.source_company,r.source_sku,r.barcode,r.name,r.brand,r.pack_size||r.weight].map(v=>normalize(String(v||""))).join("|");
          const reason=r.reviewReason==="category"?"Category could not be resolved to an active leaf category":r.reviewReason==="source_sku"?"Company SKU conflicts with an existing product identity":r.reviewReason==="barcode"?"Barcode conflicts with an existing product identity":"Identity or category requires admin review";
          return {source_fingerprint:sourceFingerprint,source_file:fileName||null,source_row_number:r.sourceRowNumber||null,product_name:r.name,brand:r.brand||null,source_company:r.source_company||null,source_sku:r.source_sku||null,reason,payload:{name:r.name,brand:r.brand,category:r.category,category_id:r.category_id,source_company:r.source_company,source_sku:r.source_sku,source_subcategory:r.source_subcategory,barcode:r.barcode,manufacturer:r.manufacturer,weight:r.weight,pack_size:r.pack_size,unit:r.unit,product_variant:r.product_variant,packaging_type:r.packaging_type,mrp:r.mrp,description:r.description}};
        });
        const {error:queueError}=await supabase.from("catalogue_import_review_queue").upsert(reviewPayload,{onConflict:"source_fingerprint"});
        if(queueError)throw new Error("Could not save Needs Review rows to the persistent catalogue review queue: "+queueError.message);
      }
      if(!selected.length){
        setRows([]);setStage("upload");
        setNotice("Saved "+reviewRows.length+" rows to Catalogue Review. Open the Catalogue Review tab to inspect them.");
        return;
      }
      const payload=selected.map(r=>({name:r.name.trim(),brand:r.brand.trim()||null,category_id:r.category_id||null,barcode:r.barcode.trim()||null,manufacturer:r.manufacturer.trim()||null,weight:r.weight.trim()||r.pack_size.trim()||null,pack_size:r.pack_size.trim()||r.weight.trim()||null,product_variant:r.product_variant.trim()||null,packaging_type:r.packaging_type.trim()||null,unit:r.unit.trim()||null,description:r.description.trim()||null,source_company:r.source_company.trim()||null,source_sku:r.source_sku.trim()||null,source_subcategory:r.source_subcategory.trim()||null,category:r.category.trim()||null,mrp:r.mrp.trim()&&Number.isFinite(Number(r.mrp.replace(/[₹,\s]/g,"")))?Number(r.mrp.replace(/[₹,\s]/g,"")):null}));
      // Import in small committed transactions. The database performs identity
      // matching and family synchronization per row; sending an entire CSV in one
      // RPC can exceed the project's Postgres statement timeout.
      const importChunkSize=10;
      const totalChunks=Math.ceil(payload.length/importChunkSize);
      const combinedResults:{source_index:number;action:string;product_id?:string;name?:string;brand?:string|null;category_id?:string|null}[]=[];
      let createdCount=0,existingCount=0,reviewCount=0;
      for(let offset=0;offset<payload.length;offset+=importChunkSize){
        const chunk=payload.slice(offset,offset+importChunkSize);
        setNotice(`Importing batch ${Math.floor(offset/importChunkSize)+1} of ${totalChunks} (${Math.min(offset+chunk.length,payload.length)} of ${payload.length} products)…`);
        const {data,error}=await supabase.rpc("admin_import_universal_catalogue_batch",{p_rows:chunk});
        if(error)throw new Error(`Import stopped at product ${offset+1}: ${error.message}. Previously completed batches are saved; retrying is safe because the import is idempotent.`);
        const result=data as {created?:number;existing?:number;needs_review?:number;results?:Array<{source_index:number;action:string;product_id?:string;name?:string;brand?:string|null;category_id?:string|null}>};
        createdCount+=Number(result?.created||0);
        existingCount+=Number(result?.existing||0);
        reviewCount+=Number(result?.needs_review||0);
        combinedResults.push(...(result?.results||[]).map(item=>({...item,source_index:offset+Number(item.source_index)})));
      }
      const result={created:createdCount,existing:existingCount,needs_review:reviewCount,results:combinedResults};
      const created=(result.results||[]).filter(item=>item.action==="created"&&item.product_id);
      // Apply MRP updates with bounded concurrency. Sequential per-row updates
      // made large imports appear frozen after the product RPC batches completed.
      const mrpUpdates=created.flatMap(item=>{
        const source=selected[item.source_index];
        const rawMrp=String(source?.mrp||"").replace(/[₹,\\s]/g,"");
        const mrp=Number(rawMrp);
        return rawMrp && Number.isFinite(mrp) && mrp>0 && item.product_id ? [{id:item.product_id,mrp}] : [];
      });
      const mrpChunkSize=30;
      for(let offset=0;offset<mrpUpdates.length;offset+=mrpChunkSize){
        const chunk=mrpUpdates.slice(offset,offset+mrpChunkSize);
        setNotice(`Saving MRP values: ${Math.min(offset+chunk.length,mrpUpdates.length)} of ${mrpUpdates.length}…`);
        const outcomes=await Promise.all(chunk.map(async update=>{
          const {error}=await supabase.from("universal_products").update({mrp:update.mrp}).eq("id",update.id);
          return error;
        }));
        const failed=outcomes.find(Boolean);
        if(failed)throw new Error(`MRP update failed after ${offset} of ${mrpUpdates.length} updates: ${failed.message}`);
      }
      const insertedRows=created.flatMap(item=>{
        const source=selected[item.source_index];
        if(!source) return [];
        return [{...source,id:item.product_id,name:item.name||source.name,brand:item.brand||"",category_id:item.category_id||"",imageUrl:source.imageUrl||"",imageQuery:[source.name,source.brand,source.pack_size||source.weight,source.product_variant,source.packaging_type,"product packaging"].filter(Boolean).join(" "),imageResults:[],imageMessage:"",searching:false,savingImage:false}];
      });
      if(!insertedRows.length){
        setRows([]);setStage("upload");
        setNotice(`Import checked: ${result?.existing||0} already existed, ${result?.needs_review||0} need category or identity review, and no new products were created.`);
        return;
      }

      // Resolve aliases in bulk instead of issuing one read and one insert per
      // product. Keep the original safety rule for repeated names across variants.
      const aliasCandidates=insertedRows.filter(product=>{
        const alias=String(product.name||"").trim();
        return !!alias && insertedRows.filter(other=>normalize(other.name)===normalize(product.name)).length===1;
      });
      const existingAliasNames=new Set<string>();
      const existingAliasKeys=new Set<string>();
      // Read current aliases and mirror the database lower(trim(alias)) unique index.
      for(let from=0;;from+=1000){
        const {data,error:aliasReadError}=await supabase.from("universal_product_aliases").select("alias,normalized_alias").range(from,from+999);
        if(aliasReadError)throw aliasReadError;
        const page=data||[];
        for(const row of page){
          if(row.normalized_alias)existingAliasNames.add(String(row.normalized_alias));
          if(row.alias)existingAliasKeys.add(String(row.alias).trim().toLowerCase());
        }
        if(page.length<1000)break;
      }
      const aliasesToInsert=aliasCandidates.flatMap(product=>{
        const alias=String(product.name||"").trim();
        const clean=normalize(alias);
        const uniqueKey=alias.trim().toLowerCase();
        if(existingAliasNames.has(clean)||existingAliasKeys.has(uniqueKey))return [];
        existingAliasNames.add(clean);
        existingAliasKeys.add(uniqueKey);
        return [{
          universal_product_id:product.id,alias,alias_name:alias,normalized_alias:clean,
          brand_normalized:normalize(product.brand||""),pack_normalized:normalize(product.pack_size||product.weight||""),
          unit_normalized:normalize(product.unit||""),variant_normalized:normalize(product.product_variant||""),
          packaging_normalized:normalize(product.packaging_type||""),source:"csv_import"
        }];
      });
      let aliasConflictBatches=0;
      for(let offset=0;offset<aliasesToInsert.length;offset+=100){
        const chunk=aliasesToInsert.slice(offset,offset+100);
        setNotice(`Saving product aliases: ${Math.min(offset+chunk.length,aliasesToInsert.length)} of ${aliasesToInsert.length}…`);
        const {error:aliasInsertError}=await supabase.from("universal_product_aliases").insert(chunk);
        if(aliasInsertError?.code==="23505" || (aliasInsertError as any)?.status===409){
          // Avoid per-row retries that flood the console with 409s after products commit.
          aliasConflictBatches++;
          console.warn("Some catalogue aliases were skipped because an alias already exists:", chunk.length);
        }else if(aliasInsertError)throw aliasInsertError;
      }
      setRows(insertedRows);setStage("images");setNotice(`Created ${result?.created||insertedRows.length} master products; ${result?.existing||0} matched existing products; ${result?.needs_review||0} need review. ${aliasConflictBatches?aliasConflictBatches+" alias batch(es) skipped due to existing alias names.":""} Add images to newly created products.`);
    }catch(e:any){setError(e?.message||"Product import failed.");}
    finally{setBusy(false);}
  };
  const saveImage=async(key:string,url?:string)=>{
    const row=rows.find(x=>x.key===key);if(!row?.id)return;
    const image=(url??row.imageUrl).trim();if(image&&!/^https?:\/\//i.test(image)){updateRow(key,{imageMessage:"Enter a valid image URL."});return;}
    updateRow(key,{savingImage:true,imageMessage:"Saving image…"});
    const {data,error}=await supabase.from("universal_products").update({
      image_url:image||null,
      candidate_image_url:null,
      image_source:image?"admin_manual":null,
      verification_status:image?"approved":"pending",
      data_review_status:image?"approved":"pending"
    }).eq("id",row.id).select("id,image_url").maybeSingle();
    if(error){updateRow(key,{savingImage:false,imageMessage:"Database save failed: "+error.message});return;}
    if(!data?.id || (data.image_url||null)!==(image||null)){
      updateRow(key,{savingImage:false,imageMessage:"Supabase did not confirm that the image URL was stored. Refresh the product and check database permissions."});
      return;
    }
    // Propagate the shared master image only to linked vendor listings that do not already have an image.
    // Never replace vendor-specific image URLs.
    if (image) {
      const { error: listingUpdateError } = await supabase
        .from("products")
        .update({ image_url: image })
        .eq("universal_product_id", row.id)
        .is("image_url", null);
      if (listingUpdateError) {
        updateRow(key,{imageUrl:data.image_url||"",imageResults:[],savingImage:false,imageMessage:"Master image saved, but linked vendor listings could not be updated: "+listingUpdateError.message});
        return;
      }
    }
    updateRow(key,{imageUrl:data.image_url||"",imageResults:[],savingImage:false,imageMessage:image?"Verified: shared master image saved and added to linked listings without vendor-specific images.":"Image URL removed."});
  };
  const selectedCount=rows.filter(r=>r.selected&&r.status==="New").length;
  const input=<input ref={inputRef} type="file" accept=".csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={e=>void handleFile(e.target.files?.[0])}/>;

  return <div className="w-full space-y-6">
    <div className="flex items-center justify-between gap-3 flex-wrap">
      <div><p className="text-xs font-bold uppercase tracking-widest text-emerald-700">RivoCity Admin</p><h1 className="mt-1 text-2xl font-bold text-slate-900">{catalogueView==="import"?"Smart Product Import":catalogueView==="matching"?"Product Matching Review":catalogueView==="requests"?"Vendor Catalogue Requests":catalogueView==="review"?"Master Catalogue Review":"Master Product Catalogue"}</h1><p className="mt-1 text-sm text-slate-500">{catalogueView==="import"?"Import products from CSV or Excel, then add shared images. Aliases are generated automatically.":catalogueView==="matching"?"Review unlinked vendor listings and connect them to the correct shared master products.":catalogueView==="requests"?"Review unmatched products submitted by vendors before they enter the shared catalogue.":catalogueView==="review"?"Review and approve products persistently flagged by catalogue validation.":"Search, edit and maintain existing shared products and their images."}</p></div>
      {stage!=="upload"&&<button onClick={()=>{setRows([]);setStage("upload");setError("");setNotice("");}} className="rounded-lg border px-3 py-2 text-sm flex items-center gap-2"><ArrowLeft size={15}/> New CSV</button>}
    </div>
    <div className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1 text-sm"><button onClick={()=>setCatalogueView("import")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="import"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Import products</button><button onClick={()=>setCatalogueView("matching")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="matching"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Matching review</button><button onClick={()=>setCatalogueView("requests")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="requests"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Vendor requests</button><button onClick={()=>setCatalogueView("master")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="master"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Master products</button><button onClick={()=>setCatalogueView("review")} className={`rounded-md px-4 py-2 font-semibold ${catalogueView==="review"?"bg-emerald-600 text-white":"text-slate-600 hover:bg-slate-50"}`}>Catalogue review</button></div>
    {catalogueView==="review"?<MasterCatalogueReview/>:catalogueView==="master"?<ProductCatalogue/>:catalogueView==="matching"?<ProductMatchingReview/>:catalogueView==="requests"?<VendorCatalogueRequests/>:<>
    {error&&<div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</div>}
    {notice&&<div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
    {busy&&<div className="rounded-xl border border-emerald-200 bg-white p-4 space-y-2"><div className="flex items-center gap-3 text-sm text-slate-700"><Loader2 className="animate-spin text-emerald-600 shrink-0"/><span className="font-semibold">Processing catalogue</span></div><div className="flex flex-wrap items-center gap-2 text-xs text-slate-600"><span className="font-semibold text-slate-500">FILE:</span><span className="rounded-md bg-slate-100 px-2 py-1 font-mono break-all">{fileName||"Reading selected file…"}</span></div></div>}
    {!busy&&fileName&&stage!=="upload"&&<div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600"><span className="mr-2 font-semibold text-slate-500">CURRENT FILE</span><span className="font-mono break-all">{fileName}</span></div>}
    {stage==="upload"&&!busy&&<div className="max-w-3xl mx-auto pt-8">
      <div onDragEnter={e=>{e.preventDefault();setDrag(true);}} onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={e=>{e.preventDefault();setDrag(false);}} onDrop={e=>{e.preventDefault();setDrag(false);void handleFile(e.dataTransfer.files?.[0]);}} onClick={()=>inputRef.current?.click()} className={`min-h-[280px] rounded-2xl border-2 border-dashed p-10 flex flex-col items-center justify-center gap-4 cursor-pointer transition-colors ${drag?"border-emerald-500 bg-emerald-50":"border-slate-300 bg-white hover:border-emerald-400"}`}>
        {input}<Upload size={38} className="text-slate-400"/><div className="text-center"><p className="text-base font-semibold text-slate-800">Drag and drop your wholesaler CSV or Excel file here, or click to browse</p><p className="mt-2 text-sm text-slate-500">CSV / XLSX / XLS · Product name, brand, category, barcode, pack size and manufacturer</p></div><button type="button" className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white">Choose CSV / Excel file</button>
      </div>
    </div>}
    {stage==="review"&&<>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[["Products found",rows.length,"text-slate-900"],["New products",rows.filter(x=>x.status==="New").length,"text-blue-700"],["Existing / duplicates",rows.filter(x=>x.status==="Duplicate").length,"text-emerald-700"],["Needs review",rows.filter(x=>x.status==="Needs Review").length,"text-red-700"]].map(([label,value,color])=><div key={String(label)} className="rounded-xl border bg-white p-4"><div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{label}</div><div className={`mt-1 text-2xl font-bold ${color}`}>{value}</div></div>)}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-slate-500">Review the product identity fields before adding them to the shared catalogue. Vendor prices and inventory are ignored.</p><div className="flex gap-2"><button onClick={()=>{setRows([]);setStage("upload");}} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button disabled={(!selectedCount&&!rows.some(r=>r.status==="Needs Review"))||busy} onClick={()=>void importSelected()} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"><Save size={15} className="inline mr-1"/> Import selected ({selectedCount})</button></div></div>
      <div className="overflow-x-auto rounded-xl border bg-white shadow-sm"><table className="w-full min-w-[1480px] border-collapse"><thead className="bg-slate-50 text-left text-xs uppercase tracking-wider text-slate-500"><tr><th className="p-3 w-10"><input type="checkbox" checked={rows.filter(r=>r.status==="New").every(r=>r.selected)} onChange={e=>setRows(a=>a.map(r=>({...r,selected:r.status==="New"?e.target.checked:false})))}/></th>{["Company","Source SKU","Product name","Brand","Source subcategory","Category","Pack size","MRP","Packaging","Product variant","Barcode","Manufacturer","Google Images","Status"].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody>{rows.map(row=><tr key={row.key} className="border-t text-sm"><td className="p-3"><input type="checkbox" checked={row.selected} disabled={row.status!=="New"} onChange={e=>updateRow(row.key,{selected:e.target.checked})}/></td><td className="p-2"><input value={row.source_company} readOnly className="w-36 rounded-lg border bg-slate-100 px-2 py-2"/></td><td className="p-2"><input value={row.source_sku} readOnly className="w-32 rounded-lg border bg-slate-100 px-2 py-2"/></td><td className="p-2 align-top"><textarea rows={Math.max(2,Math.min(5,Math.ceil(row.name.length/48)))} value={row.name} title={row.name} onChange={e=>updateRow(row.key,{name:e.target.value})} className="w-[440px] min-w-[440px] resize-y whitespace-pre-wrap break-words rounded-lg border bg-slate-50 px-3 py-2 leading-5"/></td><td className="p-2"><input value={row.brand} onChange={e=>updateRow(row.key,{brand:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.source_subcategory} readOnly className="w-36 rounded-lg border bg-slate-100 px-2 py-2"/></td><td className="p-2"><select value={row.category_id} onChange={e=>{const categoryId=e.target.value;updateRow(row.key,{category_id:categoryId,...(row.reviewReason==="category"&&categoryId?{status:row.exactIdentityMatch?"Duplicate":"New",selected:!row.exactIdentityMatch,reviewReason:undefined}:{})});}} className="w-40 rounded-lg border bg-slate-50 px-2 py-2"><option value="">Uncategorised</option>{categories.map(cat=><option key={cat.id} value={cat.id}>{cat.label}</option>)}</select></td><td className="p-2"><input value={row.pack_size} onChange={e=>updateRow(row.key,{pack_size:e.target.value,weight:e.target.value})} className="w-28 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.mrp} onChange={e=>updateRow(row.key,{mrp:e.target.value})} placeholder="₹" className="w-24 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.packaging_type} onChange={e=>updateRow(row.key,{packaging_type:e.target.value})} className="w-28 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.product_variant} onChange={e=>updateRow(row.key,{product_variant:e.target.value})} className="w-32 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.barcode} onChange={e=>updateRow(row.key,{barcode:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-2"><input value={row.manufacturer} onChange={e=>updateRow(row.key,{manufacturer:e.target.value})} className="w-36 rounded-lg border bg-slate-50 px-2 py-2"/></td><td className="p-3"><a href={"https://www.google.com/search?tbm=isch&q="+encodeURIComponent(row.name.trim()+" "+row.brand.trim()+" product packaging")} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-xs font-semibold text-emerald-700"><Search size={13}/> Search</a></td><td className="p-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${row.status==="New"?"bg-blue-50 text-blue-700":"bg-slate-100 text-slate-600"}`}>{row.status}</span></td></tr>)}</tbody></table></div>
    </>}
    {stage==="images"&&<>
            <div className="sticky top-0 z-20 -mx-1 flex justify-end border-b border-slate-200 bg-white/95 px-1 py-3 backdrop-blur"><button onClick={()=>{setRows([]);setStage("upload");setNotice("Catalogue import and image review complete. Upload another CSV when ready.");}} className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm">Finish</button></div>
<div className="grid grid-cols-2 lg:grid-cols-3 gap-3"><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Imported products</div><div className="mt-1 text-2xl font-bold">{rows.length}</div></div><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Images saved</div><div className="mt-1 text-2xl font-bold text-emerald-700">{rows.filter(r=>!!r.imageUrl).length}</div></div><div className="rounded-xl border bg-white p-4"><div className="text-xs uppercase text-slate-500">Images remaining</div><div className="mt-1 text-2xl font-bold">{rows.filter(r=>!r.imageUrl).length}</div></div></div>
      <p className="text-sm text-slate-600">Add product images manually: search Google Images, copy the direct image address from the exact product image, paste it below, and save. No automatic image discovery runs during import.</p>
      <div className="space-y-4">{rows.map(row=><div key={row.key} className="rounded-xl border bg-white p-4 space-y-3"><div className="flex flex-wrap items-center gap-3"><div className="h-20 w-20 shrink-0 rounded-lg border bg-slate-50 flex items-center justify-center overflow-hidden">{row.imageUrl?<img src={row.imageUrl} alt={row.name} className="h-full w-full object-contain"/>:<ImageIcon className="text-slate-300"/>}</div><div className="min-w-0 flex-1"><div className="font-semibold text-slate-900">{row.name}</div><div className="text-xs text-slate-500">{row.brand||"No brand"} · {row.pack_size||row.weight||"Pack size not set"} · {row.packaging_type||"Packaging not set"} · {row.product_variant||"No product variant"} · {row.barcode||"No barcode"}</div><div className="text-xs text-slate-400">{row.id}</div></div><span className="text-xs text-slate-500">{row.imageUrl?"Image selected":"Image not selected"}</span></div>
        <div className="space-y-2 rounded-lg bg-slate-50 p-3">
          <label className="block text-xs font-semibold text-slate-700">1. Search for this product on Google Images</label>
          <div className="grid gap-2 md:grid-cols-[1fr_auto]"><input value={row.imageQuery} onChange={e=>updateRow(row.key,{imageQuery:e.target.value})} placeholder="Product name (already filled in)" className="rounded-lg border bg-white px-3 py-2 text-sm"/><a href={"https://www.google.com/search?tbm=isch&q="+encodeURIComponent((row.imageQuery||row.name).trim()+" "+(row.brand||"")+" product packaging")} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white"><Search size={15}/> Search Google Images <ExternalLink size={13}/></a></div>
          {row.searching&&<p className="text-xs text-emerald-700">Searching image sources…</p>}
          {row.imageResults.length>0&&<div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{row.imageResults.slice(0,8).map((result,index)=><button type="button" key={result.image+index} onClick={()=>updateRow(row.key,{imageUrl:result.image,imageMessage:"Candidate selected. Save it only after confirming the exact product and pack size."})} className={`overflow-hidden rounded-lg border bg-white text-left hover:border-emerald-500 ${row.imageUrl===result.image?"border-emerald-500 ring-2 ring-emerald-100":""}`}><div className="h-24 bg-slate-100"><img src={result.image} alt={result.name} className="h-full w-full object-contain" loading="lazy"/></div><div className="p-2"><div className="line-clamp-2 text-[10px] font-semibold text-slate-700">{result.name}</div><div className="mt-1 text-[10px] text-slate-500">{result.source} · {(result as any).score ?? 0}/100</div></div></button>)}</div>}
          <label className="block pt-2 text-xs font-semibold text-slate-700">2. Paste or confirm the image address here</label>
          <input value={row.imageUrl} onChange={e=>updateRow(row.key,{imageUrl:e.target.value,imageMessage:""})} placeholder="Paste image address here — for example, https://…jpg" className="w-full rounded-lg border-2 border-emerald-300 bg-white px-3 py-3 text-sm focus:border-emerald-500 focus:outline-none"/>
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-500">Copy image address from the image itself, not the Google results page.</p><button disabled={row.savingImage||!row.imageUrl} onClick={()=>void saveImage(row.key)} className="rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">Save shared image URL</button></div>
        </div>
        {row.imageMessage&&<p className="text-xs text-slate-600">{row.imageMessage}</p>}
      </div>)}</div>
    </>}
    </>}
  </div>;
}
