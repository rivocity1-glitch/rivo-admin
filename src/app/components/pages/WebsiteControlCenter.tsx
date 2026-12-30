import React, { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../../lib/supabase";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Store,
  Tag,
  ToggleLeft,
  ToggleRight,
  X,
} from "lucide-react";

type ProductCategory = {
  id: string;
  name: string;
  slug: string;
  status: string;
  is_visible_in_storefront: boolean;
  is_featured: boolean;
  display_order: number;
};

type BusinessCategory = {
  id: string;
  name: string;
  slug: string;
  status: string;
  display_order: number;
};

type Banner = {
  id: string;
  title: string;
  image_url: string;
  redirect_url: string | null;
  is_active: boolean;
};

type SectionTab = "overview" | "product-categories" | "business-categories" | "banners";
type StatusFilter = "all" | "active" | "inactive" | "featured";

function toSlug(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function isValidUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("/")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function WebsiteControlCenter() {
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [businessCategories, setBusinessCategories] = useState<BusinessCategory[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [activeTab, setActiveTab] = useState<SectionTab>("overview");
  const [categorySearch, setCategorySearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<StatusFilter>("all");
  const [businessSearch, setBusinessSearch] = useState("");

  const [categoryName, setCategoryName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [bannerTitle, setBannerTitle] = useState("");
  const [bannerImage, setBannerImage] = useState("");
  const [bannerUrl, setBannerUrl] = useState("");

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");

    const [products, businesses, bannerRows] = await Promise.all([
      supabase
        .from("product_categories")
        .select("id,name,slug,status,is_visible_in_storefront,is_featured,display_order")
        .order("display_order"),
      supabase
        .from("vendor_business_categories")
        .select("id,name,slug,status,display_order")
        .order("display_order"),
      supabase
        .from("banners")
        .select("id,title,image_url,redirect_url,is_active")
        .order("created_at", { ascending: false }),
    ]);

    const firstError = products.error || businesses.error || bannerRows.error;
    if (firstError) setError(firstError.message);

    setCategories((products.data || []) as ProductCategory[]);
    setBusinessCategories((businesses.data || []) as BusinessCategory[]);
    setBanners((bannerRows.data || []) as Banner[]);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const updateRow = async (
    table: string,
    id: string,
    patch: Record<string, unknown>,
    successLabel = "Website setting updated."
  ) => {
    setSaving(id);
    setError("");
    setNotice("");
    const { error: updateError } = await supabase.from(table).update(patch).eq("id", id);
    if (updateError) setError(updateError.message);
    else {
      setNotice(successLabel);
      await load(true);
    }
    setSaving(null);
  };

  const addProductCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = categoryName.trim();
    if (!name) return;
    const slug = toSlug(name);
    if (!slug) {
      setError("Enter a valid category name with letters or numbers.");
      return;
    }

    setSaving("new-product");
    setError("");
    setNotice("");
    const { error: insertError } = await supabase.from("product_categories").insert({
      name,
      slug,
      status: "active",
      is_visible_in_storefront: true,
      is_featured: false,
      display_order: categories.length + 1,
    });
    if (insertError) setError(insertError.message);
    else {
      setCategoryName("");
      setNotice(`Added product category "${name}".`);
      await load(true);
    }
    setSaving(null);
  };

  const addBusinessCategory = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = businessName.trim();
    if (!name) return;
    const slug = toSlug(name);
    if (!slug) {
      setError("Enter a valid business category name with letters or numbers.");
      return;
    }

    setSaving("new-business");
    setError("");
    setNotice("");
    const { error: insertError } = await supabase.from("vendor_business_categories").insert({
      name,
      slug,
      status: "active",
      display_order: businessCategories.length + 1,
    });
    if (insertError) setError(insertError.message);
    else {
      setBusinessName("");
      setNotice(`Added business category "${name}".`);
      await load(true);
    }
    setSaving(null);
  };

  const addBanner = async (event: React.FormEvent) => {
    event.preventDefault();
    const title = bannerTitle.trim();
    const image = bannerImage.trim();
    const redirect = bannerUrl.trim();

    if (!title || !image) {
      setError("Banner title and image URL are required.");
      return;
    }
    if (!isValidUrl(image)) {
      setError("Banner image URL must start with http://, https://, or /.");
      return;
    }
    if (redirect && !isValidUrl(redirect)) {
      setError("Redirect URL must start with http://, https://, or /.");
      return;
    }

    setSaving("new-banner");
    setError("");
    setNotice("");
    const { error: insertError } = await supabase.from("banners").insert({
      title,
      image_url: image,
      redirect_url: redirect || null,
      is_active: true,
    });
    if (insertError) setError(insertError.message);
    else {
      setBannerTitle("");
      setBannerImage("");
      setBannerUrl("");
      setNotice(`Published homepage banner "${title}".`);
      await load(true);
    }
    setSaving(null);
  };

  const metrics = useMemo(() => {
    const activeCategories = categories.filter((c) => c.status === "active").length;
    const visibleCategories = categories.filter((c) => c.is_visible_in_storefront).length;
    const featuredCategories = categories.filter((c) => c.is_featured).length;
    const activeBusiness = businessCategories.filter((b) => b.status === "active").length;
    const activeBanners = banners.filter((b) => b.is_active).length;
    return {
      totalCategories: categories.length,
      activeCategories,
      visibleCategories,
      featuredCategories,
      totalBusiness: businessCategories.length,
      activeBusiness,
      totalBanners: banners.length,
      activeBanners,
    };
  }, [categories, businessCategories, banners]);

  const filteredCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase();
    return categories.filter((row) => {
      const matchesQuery =
        !q || row.name.toLowerCase().includes(q) || row.slug.toLowerCase().includes(q);
      if (!matchesQuery) return false;
      if (categoryFilter === "active") return row.status === "active";
      if (categoryFilter === "inactive") return row.status !== "active";
      if (categoryFilter === "featured") return row.is_featured;
      return true;
    });
  }, [categories, categorySearch, categoryFilter]);

  const filteredBusinessCategories = useMemo(() => {
    const q = businessSearch.trim().toLowerCase();
    return businessCategories.filter(
      (row) => !q || row.name.toLowerCase().includes(q) || row.slug.toLowerCase().includes(q)
    );
  }, [businessCategories, businessSearch]);

  const tabs: { id: SectionTab; label: string; icon: React.ReactNode; count?: number }[] = [
    { id: "overview", label: "Overview", icon: <LayoutGrid className="w-4 h-4" /> },
    {
      id: "product-categories",
      label: "Product Categories",
      icon: <Tag className="w-4 h-4" />,
      count: metrics.totalCategories,
    },
    {
      id: "business-categories",
      label: "Store Types",
      icon: <Store className="w-4 h-4" />,
      count: metrics.totalBusiness,
    },
    {
      id: "banners",
      label: "Homepage Banners",
      icon: <ImageIcon className="w-4 h-4" />,
      count: metrics.totalBanners,
    },
  ];

  const StatusBadge = ({ active, label }: { active: boolean; label?: string }) => (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
        active
          ? "bg-[#2ECC71]/12 text-[#0D0D0D] ring-1 ring-inset ring-[#2ECC71]/35"
          : "bg-[#0D0D0D]/5 text-[#0D0D0D]/55 ring-1 ring-inset ring-[#0D0D0D]/10"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${active ? "bg-[#2ECC71]" : "bg-[#0D0D0D]/30"}`}
      />
      {label ?? (active ? "Active" : "Inactive")}
    </span>
  );

  const showProducts = activeTab === "overview" || activeTab === "product-categories";
  const showBusiness = activeTab === "overview" || activeTab === "business-categories";
  const showBanners = activeTab === "overview" || activeTab === "banners";

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-8">
      {/* Header */}
      <header className="rounded-2xl border border-[#0D0D0D]/10 bg-[#0D0D0D] p-6 text-white shadow-sm">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#A8E63A]/15 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#A8E63A]">
              <Layers className="h-3.5 w-3.5" />
              Website Management
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white md:text-3xl">
              Website Control Center
            </h1>
            <p className="max-w-2xl text-sm text-white/70">
              Manage storefront categories, vendor store types, and homepage promotional banners
              with instant publishing to the customer website.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading || refreshing}
            className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#2ECC71] px-4 text-xs font-bold text-[#0D0D0D] transition hover:bg-[#A8E63A] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading || refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Refreshing…" : "Refresh Data"}
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-white/10 bg-white/5 p-3.5">
            <p className="text-[11px] font-medium text-white/60">Active Categories</p>
            <p className="mt-1 text-2xl font-bold text-white">
              {metrics.activeCategories}
              <span className="ml-1.5 text-xs font-normal text-white/45">
                / {metrics.totalCategories}
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/5 p-3.5">
            <p className="text-[11px] font-medium text-white/60">Featured on Home</p>
            <p className="mt-1 text-2xl font-bold text-[#A8E63A]">{metrics.featuredCategories}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/5 p-3.5">
            <p className="text-[11px] font-medium text-white/60">Active Store Types</p>
            <p className="mt-1 text-2xl font-bold text-white">
              {metrics.activeBusiness}
              <span className="ml-1.5 text-xs font-normal text-white/45">
                / {metrics.totalBusiness}
              </span>
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/5 p-3.5">
            <p className="text-[11px] font-medium text-white/60">Live Banners</p>
            <p className="mt-1 text-2xl font-bold text-[#2ECC71]">
              {metrics.activeBanners}
              <span className="ml-1.5 text-xs font-normal text-white/45">
                / {metrics.totalBanners}
              </span>
            </p>
          </div>
        </div>
      </header>

      {/* Section Navigation */}
      <nav
        aria-label="Website management sections"
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#0D0D0D]/10 bg-white p-2 shadow-sm"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                active
                  ? "bg-[#0D0D0D] text-white shadow-sm"
                  : "text-[#0D0D0D]/70 hover:bg-[#0D0D0D]/5 hover:text-[#0D0D0D]"
              }`}
            >
              <span className={active ? "text-[#A8E63A]" : "text-[#2ECC71]"}>{tab.icon}</span>
              <span>{tab.label}</span>
              {typeof tab.count === "number" && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    active ? "bg-white/15 text-white" : "bg-[#0D0D0D]/5 text-[#0D0D0D]/60"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Feedback Alerts */}
      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-bold">Could not complete request</p>
              <p className="mt-0.5">{error}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load(true)}
              className="rounded-lg border border-red-200 bg-white px-2.5 py-1 font-bold text-red-700 hover:bg-red-100"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => setError("")}
              aria-label="Dismiss error"
              className="rounded p-1 text-red-500 hover:bg-red-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#2ECC71]/40 bg-[#2ECC71]/10 px-4 py-3 text-xs font-semibold text-[#0D0D0D]"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2ECC71]" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice("")}
            aria-label="Dismiss notice"
            className="rounded p-1 text-[#0D0D0D]/55 hover:bg-[#2ECC71]/15"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Loading Skeleton */}
      {loading ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="space-y-4 rounded-2xl border border-[#0D0D0D]/10 bg-white p-6"
            >
              <div className="h-5 w-44 animate-pulse rounded bg-[#0D0D0D]/10" />
              <div className="h-3 w-72 animate-pulse rounded bg-[#0D0D0D]/5" />
              <div className="h-10 w-full animate-pulse rounded-xl bg-[#0D0D0D]/5" />
              <div className="space-y-2.5 pt-2">
                {[0, 1, 2, 3].map((row) => (
                  <div key={row} className="h-12 w-full animate-pulse rounded-xl bg-[#0D0D0D]/5" />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {(showProducts || showBusiness) && (
            <div
              className={`grid grid-cols-1 gap-6 ${
                showProducts && showBusiness ? "xl:grid-cols-2" : ""
              }`}
            >
              {/* Product Categories */}
              {showProducts && (
                <section className="flex flex-col rounded-2xl border border-[#0D0D0D]/10 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="flex items-center gap-2 text-base font-bold text-[#0D0D0D]">
                        <Tag className="h-4 w-4 text-[#2ECC71]" />
                        Product Categories
                      </h2>
                      <p className="mt-1 text-xs text-[#0D0D0D]/60">
                        Control category status, storefront visibility, and featured placement.
                      </p>
                    </div>
                    <span className="rounded-full bg-[#0D0D0D]/5 px-2.5 py-1 text-[11px] font-bold text-[#0D0D0D]/70">
                      {metrics.visibleCategories} visible
                    </span>
                  </div>

                  {/* Create Form */}
                  <form onSubmit={addProductCategory} className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                      <input
                        value={categoryName}
                        onChange={(e) => setCategoryName(e.target.value)}
                        placeholder="Add new category (e.g., Fresh Fruits)"
                        aria-label="New product category name"
                        className="h-10 w-full rounded-xl border border-[#0D0D0D]/15 bg-white px-3.5 text-sm text-[#0D0D0D] outline-none transition placeholder:text-[#0D0D0D]/40 focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/20"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={!categoryName.trim() || saving === "new-product"}
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#2ECC71] px-4 text-xs font-bold text-[#0D0D0D] transition hover:bg-[#A8E63A] disabled:opacity-50"
                    >
                      {saving === "new-product" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      Add Category
                    </button>
                  </form>

                  {/* Search & Filter */}
                  <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#0D0D0D]/40" />
                      <input
                        value={categorySearch}
                        onChange={(e) => setCategorySearch(e.target.value)}
                        placeholder="Search categories…"
                        aria-label="Search product categories"
                        className="h-9 w-full rounded-xl border border-[#0D0D0D]/10 bg-[#0D0D0D]/[0.02] pl-9 pr-3 text-xs text-[#0D0D0D] outline-none focus:border-[#2ECC71] focus:bg-white"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {(["all", "active", "inactive", "featured"] as StatusFilter[]).map((f) => (
                        <button
                          key={f}
                          type="button"
                          onClick={() => setCategoryFilter(f)}
                          className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold capitalize transition ${
                            categoryFilter === f
                              ? "bg-[#0D0D0D] text-white"
                              : "bg-[#0D0D0D]/5 text-[#0D0D0D]/65 hover:bg-[#0D0D0D]/10"
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* List */}
                  <div className="mt-4 max-h-[26rem] divide-y divide-[#0D0D0D]/8 overflow-y-auto pr-1">
                    {filteredCategories.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#0D0D0D]/15 py-10 text-center">
                        <Tag className="mx-auto h-6 w-6 text-[#0D0D0D]/30" />
                        <p className="mt-2 text-xs font-semibold text-[#0D0D0D]/70">
                          No matching product categories
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#0D0D0D]/50">
                          Try clearing your search filter or add a new category above.
                        </p>
                      </div>
                    ) : (
                      filteredCategories.map((row) => {
                        const isBusy = saving === row.id;
                        const isActive = row.status === "active";
                        return (
                          <div
                            key={row.id}
                            className="flex flex-wrap items-center justify-between gap-3 py-3 transition hover:bg-[#0D0D0D]/[0.015]"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-[#0D0D0D]">
                                {row.name}
                              </p>
                              <p className="truncate font-mono text-[11px] text-[#0D0D0D]/45">
                                /{row.slug}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusBadge active={isActive} />
                              <button
                                type="button"
                                title={isActive ? "Deactivate category" : "Activate category"}
                                aria-label={`${isActive ? "Deactivate" : "Activate"} ${row.name}`}
                                disabled={isBusy}
                                onClick={() =>
                                  void updateRow(
                                    "product_categories",
                                    row.id,
                                    { status: isActive ? "inactive" : "active" },
                                    `"${row.name}" marked ${isActive ? "inactive" : "active"}.`
                                  )
                                }
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#0D0D0D]/10 bg-white transition hover:border-[#2ECC71] disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D0D0D]/50" />
                                ) : isActive ? (
                                  <ToggleRight className="h-4 w-4 text-[#2ECC71]" />
                                ) : (
                                  <ToggleLeft className="h-4 w-4 text-[#0D0D0D]/35" />
                                )}
                              </button>
                              <button
                                type="button"
                                title={
                                  row.is_visible_in_storefront
                                    ? "Hide from storefront"
                                    : "Show in storefront"
                                }
                                aria-label={`${
                                  row.is_visible_in_storefront ? "Hide" : "Show"
                                } ${row.name} in storefront`}
                                disabled={isBusy}
                                onClick={() =>
                                  void updateRow(
                                    "product_categories",
                                    row.id,
                                    { is_visible_in_storefront: !row.is_visible_in_storefront },
                                    `"${row.name}" ${
                                      row.is_visible_in_storefront ? "hidden from" : "shown in"
                                    } storefront.`
                                  )
                                }
                                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition disabled:opacity-50 ${
                                  row.is_visible_in_storefront
                                    ? "border-[#2ECC71]/40 bg-[#2ECC71]/10 text-[#0D0D0D]"
                                    : "border-[#0D0D0D]/10 bg-white text-[#0D0D0D]/40"
                                }`}
                              >
                                {row.is_visible_in_storefront ? (
                                  <Eye className="h-3.5 w-3.5" />
                                ) : (
                                  <EyeOff className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void updateRow(
                                    "product_categories",
                                    row.id,
                                    { is_featured: !row.is_featured },
                                    `"${row.name}" ${
                                      row.is_featured ? "removed from" : "added to"
                                    } featured.`
                                  )
                                }
                                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-bold transition disabled:opacity-50 ${
                                  row.is_featured
                                    ? "border-[#A8E63A] bg-[#A8E63A]/25 text-[#0D0D0D]"
                                    : "border-[#0D0D0D]/10 bg-white text-[#0D0D0D]/55 hover:border-[#0D0D0D]/30"
                                }`}
                              >
                                <Sparkles className="h-3 w-3" />
                                {row.is_featured ? "Featured" : "Feature"}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>
              )}

              {/* Store / Business Categories */}
              {showBusiness && (
                <section className="flex flex-col rounded-2xl border border-[#0D0D0D]/10 bg-white p-5 shadow-sm sm:p-6">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h2 className="flex items-center gap-2 text-base font-bold text-[#0D0D0D]">
                        <Store className="h-4 w-4 text-[#2ECC71]" />
                        Store & Business Types
                      </h2>
                      <p className="mt-1 text-xs text-[#0D0D0D]/60">
                        Manage the business types vendors select and customers browse by.
                      </p>
                    </div>
                    <span className="rounded-full bg-[#0D0D0D]/5 px-2.5 py-1 text-[11px] font-bold text-[#0D0D0D]/70">
                      {metrics.activeBusiness} active
                    </span>
                  </div>

                  {/* Create Form */}
                  <form onSubmit={addBusinessCategory} className="mt-4 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="Add store type (e.g., Organic Grocery)"
                      aria-label="New business category name"
                      className="h-10 flex-1 rounded-xl border border-[#0D0D0D]/15 bg-white px-3.5 text-sm text-[#0D0D0D] outline-none transition placeholder:text-[#0D0D0D]/40 focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/20"
                    />
                    <button
                      type="submit"
                      disabled={!businessName.trim() || saving === "new-business"}
                      className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#2ECC71] px-4 text-xs font-bold text-[#0D0D0D] transition hover:bg-[#A8E63A] disabled:opacity-50"
                    >
                      {saving === "new-business" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                      Add Store Type
                    </button>
                  </form>

                  {/* Search */}
                  <div className="relative mt-4">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#0D0D0D]/40" />
                    <input
                      value={businessSearch}
                      onChange={(e) => setBusinessSearch(e.target.value)}
                      placeholder="Search store types…"
                      aria-label="Search store types"
                      className="h-9 w-full rounded-xl border border-[#0D0D0D]/10 bg-[#0D0D0D]/[0.02] pl-9 pr-3 text-xs text-[#0D0D0D] outline-none focus:border-[#2ECC71] focus:bg-white"
                    />
                  </div>

                  {/* List */}
                  <div className="mt-4 max-h-[26rem] divide-y divide-[#0D0D0D]/8 overflow-y-auto pr-1">
                    {filteredBusinessCategories.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-[#0D0D0D]/15 py-10 text-center">
                        <Store className="mx-auto h-6 w-6 text-[#0D0D0D]/30" />
                        <p className="mt-2 text-xs font-semibold text-[#0D0D0D]/70">
                          No matching store types
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#0D0D0D]/50">
                          Add a new business category using the form above.
                        </p>
                      </div>
                    ) : (
                      filteredBusinessCategories.map((row) => {
                        const isBusy = saving === row.id;
                        const isActive = row.status === "active";
                        return (
                          <div
                            key={row.id}
                            className="flex items-center justify-between gap-3 py-3 transition hover:bg-[#0D0D0D]/[0.015]"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold text-[#0D0D0D]">
                                {row.name}
                              </p>
                              <p className="truncate font-mono text-[11px] text-[#0D0D0D]/45">
                                /{row.slug}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <StatusBadge active={isActive} />
                              <button
                                type="button"
                                title={isActive ? "Deactivate store type" : "Activate store type"}
                                aria-label={`${isActive ? "Deactivate" : "Activate"} ${row.name}`}
                                disabled={isBusy}
                                onClick={() =>
                                  void updateRow(
                                    "vendor_business_categories",
                                    row.id,
                                    { status: isActive ? "inactive" : "active" },
                                    `"${row.name}" marked ${isActive ? "inactive" : "active"}.`
                                  )
                                }
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#0D0D0D]/10 bg-white transition hover:border-[#2ECC71] disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0D0D0D]/50" />
                                ) : isActive ? (
                                  <ToggleRight className="h-4 w-4 text-[#2ECC71]" />
                                ) : (
                                  <ToggleLeft className="h-4 w-4 text-[#0D0D0D]/35" />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </section>
              )}
            </div>
          )}

          {/* Homepage Banners */}
          {showBanners && (
            <section className="rounded-2xl border border-[#0D0D0D]/10 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="flex items-center gap-2 text-base font-bold text-[#0D0D0D]">
                    <ImageIcon className="h-4 w-4 text-[#2ECC71]" />
                    Homepage Banners
                  </h2>
                  <p className="mt-1 text-xs text-[#0D0D0D]/60">
                    Publish promotional banners and toggle campaign visibility without code changes.
                  </p>
                </div>
                <span className="rounded-full bg-[#0D0D0D]/5 px-2.5 py-1 text-[11px] font-bold text-[#0D0D0D]/70">
                  {metrics.activeBanners} live
                </span>
              </div>

              {/* Create Banner Form */}
              <form
                onSubmit={addBanner}
                className="mt-4 rounded-xl border border-[#0D0D0D]/10 bg-[#0D0D0D]/[0.02] p-4"
              >
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <label className="space-y-1 text-xs font-semibold text-[#0D0D0D]/80">
                    <span>Banner Title *</span>
                    <input
                      value={bannerTitle}
                      onChange={(e) => setBannerTitle(e.target.value)}
                      placeholder="e.g., Weekend Grocery Sale"
                      className="h-10 w-full rounded-xl border border-[#0D0D0D]/15 bg-white px-3 text-sm font-normal text-[#0D0D0D] outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/20"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-semibold text-[#0D0D0D]/80">
                    <span>Image URL *</span>
                    <input
                      value={bannerImage}
                      onChange={(e) => setBannerImage(e.target.value)}
                      placeholder="https://example.com/banner.jpg"
                      className="h-10 w-full rounded-xl border border-[#0D0D0D]/15 bg-white px-3 text-sm font-normal text-[#0D0D0D] outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/20"
                    />
                  </label>
                  <label className="space-y-1 text-xs font-semibold text-[#0D0D0D]/80">
                    <span>Redirect Link (Optional)</span>
                    <input
                      value={bannerUrl}
                      onChange={(e) => setBannerUrl(e.target.value)}
                      placeholder="/store/featured"
                      className="h-10 w-full rounded-xl border border-[#0D0D0D]/15 bg-white px-3 text-sm font-normal text-[#0D0D0D] outline-none focus:border-[#2ECC71] focus:ring-2 focus:ring-[#2ECC71]/20"
                    />
                  </label>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                  {bannerImage.trim() && isValidUrl(bannerImage) ? (
                    <div className="flex items-center gap-2.5 text-[11px] text-[#0D0D0D]/60">
                      <img
                        src={bannerImage.trim()}
                        alt="Banner preview"
                        className="h-10 w-20 rounded-lg border border-[#0D0D0D]/10 object-cover"
                      />
                      <span>Live image preview</span>
                    </div>
                  ) : (
                    <span className="text-[11px] text-[#0D0D0D]/50">
                      Recommended size: 1200 × 400 px (landscape)
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={!bannerTitle.trim() || !bannerImage.trim() || saving === "new-banner"}
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#0D0D0D] px-4 text-xs font-bold text-white transition hover:bg-[#2ECC71] hover:text-[#0D0D0D] disabled:opacity-50"
                  >
                    {saving === "new-banner" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4" />
                    )}
                    Publish Banner
                  </button>
                </div>
              </form>

              {/* Banner Grid */}
              <div className="mt-5">
                {banners.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#0D0D0D]/15 py-12 text-center">
                    <ImageIcon className="mx-auto h-7 w-7 text-[#0D0D0D]/30" />
                    <p className="mt-2 text-sm font-semibold text-[#0D0D0D]/75">
                      No homepage banners yet
                    </p>
                    <p className="mt-1 text-xs text-[#0D0D0D]/50">
                      Create your first promotional banner using the form above.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {banners.map((row) => {
                      const isBusy = saving === row.id;
                      return (
                        <article
                          key={row.id}
                          className="flex flex-col gap-3 rounded-xl border border-[#0D0D0D]/10 bg-white p-3.5 transition hover:border-[#2ECC71]/50 sm:flex-row sm:items-center"
                        >
                          <img
                            src={row.image_url}
                            alt={row.title}
                            className="h-24 w-full shrink-0 rounded-lg bg-[#0D0D0D]/5 object-cover sm:h-20 sm:w-32"
                          />
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <p className="truncate text-sm font-bold text-[#0D0D0D]">{row.title}</p>
                            {row.redirect_url && (
                              <a
                                href={row.redirect_url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex max-w-full items-center gap-1 truncate text-[11px] font-medium text-[#2ECC71] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span className="truncate">{row.redirect_url}</span>
                              </a>
                            )}
                            <div>
                              <StatusBadge
                                active={row.is_active}
                                label={row.is_active ? "Live" : "Paused"}
                              />
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void updateRow(
                                "banners",
                                row.id,
                                { is_active: !row.is_active },
                                `Banner "${row.title}" ${row.is_active ? "paused" : "activated"}.`
                              )
                            }
                            className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition disabled:opacity-50 ${
                              row.is_active
                                ? "border-[#0D0D0D]/15 bg-white text-[#0D0D0D] hover:bg-[#0D0D0D]/5"
                                : "border-[#2ECC71] bg-[#2ECC71] text-[#0D0D0D] hover:bg-[#A8E63A]"
                            }`}
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : row.is_active ? (
                              <ToggleRight className="h-4 w-4 text-[#2ECC71]" />
                            ) : (
                              <ToggleLeft className="h-4 w-4" />
                            )}
                            {row.is_active ? "Pause" : "Activate"}
                          </button>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
