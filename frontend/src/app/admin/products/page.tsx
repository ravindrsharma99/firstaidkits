"use client";

// /admin/products — "Catalogue" manager (default tab) + the low-stock /
// stock-adjustment tab. Everything here is driven by the live admin API, so new
// products, edits and archives need no redeploy.

import { useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Boxes,
  Info,
  Loader2,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type {
  AdminProductDetail,
  AdminProductInput,
  AdminProductRow,
  AdminProductStatus,
} from "@/lib/types";
import { cn, formatINR } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  Pagination,
  TableSkeleton,
  inlineErrorClass,
  labelClass,
  selectClass,
  textareaClass,
} from "../components";
import { StockTab } from "./stock-tab";

const PAGE_SIZE = 25;

const STATUS_OPTIONS: { value: AdminProductStatus; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "prescription", label: "Prescription required" },
  { value: "kit_component", label: "Kit component" },
  { value: "out_of_stock", label: "Out of stock" },
];

/** Mirrors the backend manifest rule: counts like "(40 items)" or "20 Pcs". */
const COUNT_IN_NAME = /(\d{1,5})\s*(?:items?|pcs|pieces|count|ct)\b/i;

function declaredItemCount(name: string): number | null {
  const match = COUNT_IN_NAME.exec(name || "");
  return match ? parseInt(match[1], 10) : null;
}

interface ManifestRow {
  qty: string;
  name: string;
}

interface ProductFormState {
  name: string;
  category_id: string;
  brand: string;
  hsn_code: string;
  description: string;
  price: string;
  mrp: string;
  gst_rate: string;
  weight_grams: string;
  length_cm: string;
  width_cm: string;
  height_cm: string;
  requires_prescription: boolean;
  is_custom_kit_component: boolean;
  is_active: boolean;
  images: { url: string; alt_text: string }[];
  contents: ManifestRow[];
  initial_stock: string;
  warehouse_id: string;
  reorder_level: string;
}

const EMPTY_FORM: ProductFormState = {
  name: "",
  category_id: "",
  brand: "",
  hsn_code: "",
  description: "",
  price: "",
  mrp: "",
  gst_rate: "12",
  weight_grams: "",
  length_cm: "",
  width_cm: "",
  height_cm: "",
  requires_prescription: false,
  is_custom_kit_component: false,
  is_active: true,
  images: [],
  contents: [],
  initial_stock: "",
  warehouse_id: "",
  reorder_level: "5",
};

function detailToForm(p: AdminProductDetail): ProductFormState {
  return {
    name: p.name,
    category_id: p.category_id ?? "",
    brand: p.brand ?? "",
    hsn_code: p.hsn_code ?? "",
    description: p.description ?? "",
    price: p.price,
    mrp: p.mrp,
    gst_rate: p.gst_rate,
    weight_grams: p.weight_grams != null ? String(p.weight_grams) : "",
    length_cm: p.length_cm != null ? String(p.length_cm) : "",
    width_cm: p.width_cm != null ? String(p.width_cm) : "",
    height_cm: p.height_cm != null ? String(p.height_cm) : "",
    requires_prescription: p.requires_prescription,
    is_custom_kit_component: p.is_custom_kit_component,
    is_active: p.is_active,
    images: (p.images ?? []).map((i) => ({ url: i.url, alt_text: i.alt_text ?? "" })),
    contents: (p.contents ?? []).map((c) => ({ qty: String(c.qty), name: c.name })),
    initial_stock: "",
    warehouse_id: "",
    reorder_level: "5",
  };
}

function toInt(value: string): number | undefined {
  if (value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

function stockBadge(stock: number) {
  if (stock <= 0) return <Badge variant="destructive">Out of stock</Badge>;
  if (stock <= 5) return <Badge variant="warning">{stock} left</Badge>;
  return <span className="text-sm">{stock}</span>;
}

export default function AdminProductsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState<"catalogue" | "stock">("catalogue");

  // filters
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<AdminProductStatus | "">("");
  const [categoryId, setCategoryId] = useState("");
  const [page, setPage] = useState(1);

  const productsQ = useQuery({
    queryKey: ["admin", "products", { q, status, categoryId, page }],
    queryFn: () =>
      api.adminProducts({
        q: q || undefined,
        status: status || undefined,
        category_id: categoryId || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
  });
  const categoriesQ = useQuery({ queryKey: ["admin", "categories"], queryFn: api.adminCategories });
  const warehousesQ = useQuery({ queryKey: ["admin", "warehouses"], queryFn: api.adminWarehouses });

  // form
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [archiveBusy, setArchiveBusy] = useState<string | null>(null);

  const manifestTotal = useMemo(
    () => form.contents.reduce((sum, r) => sum + (Number.isFinite(Number(r.qty)) ? Math.trunc(Number(r.qty)) : 0), 0),
    [form.contents]
  );
  const declared = useMemo(() => declaredItemCount(form.name), [form.name]);

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(false);
  };

  const startCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
    requestAnimationFrame(() => document.getElementById("product-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  const startEdit = async (row: AdminProductRow) => {
    setLoadingId(row.id);
    setFormError(null);
    try {
      const detail = await api.adminProduct(row.id);
      setEditingId(row.id);
      setForm(detailToForm(detail));
      setFormOpen(true);
      requestAnimationFrame(() =>
        document.getElementById("product-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      );
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not load the product.", "error");
    } finally {
      setLoadingId(null);
    }
  };

  const setField = <K extends keyof ProductFormState>(key: K, value: ProductFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const updateManifestRow = (index: number, patch: Partial<ManifestRow>) =>
    setForm((f) => ({ ...f, contents: f.contents.map((r, i) => (i === index ? { ...r, ...patch } : r)) }));
  const addManifestRow = () => setForm((f) => ({ ...f, contents: [...f.contents, { qty: "1", name: "" }] }));
  const removeManifestRow = (index: number) =>
    setForm((f) => ({ ...f, contents: f.contents.filter((_, i) => i !== index) }));

  const updateImageRow = (index: number, patch: Partial<{ url: string; alt_text: string }>) =>
    setForm((f) => ({ ...f, images: f.images.map((r, i) => (i === index ? { ...r, ...patch } : r)) }));
  const addImageRow = () => setForm((f) => ({ ...f, images: [...f.images, { url: "", alt_text: "" }] }));
  const removeImageRow = (index: number) =>
    setForm((f) => ({ ...f, images: f.images.filter((_, i) => i !== index) }));

  /** Validate the form and build the API payload. Returns null (and sets the
   *  inline error) when something is off. */
  const buildPayload = (isCreate: boolean): AdminProductInput | null => {
    const name = form.name.trim();
    if (name.length < 2) {
      setFormError("Enter a product name (at least 2 characters).");
      return null;
    }
    if (isCreate && form.price.trim() === "") {
      setFormError("Price is required when creating a product.");
      return null;
    }
    if (form.price.trim() !== "" && !Number.isFinite(Number(form.price))) {
      setFormError("Price must be a number.");
      return null;
    }
    if (form.mrp.trim() !== "" && !Number.isFinite(Number(form.mrp))) {
      setFormError("MRP must be a number.");
      return null;
    }
    const hsnCode = form.hsn_code.trim();
    if (hsnCode !== "" && !/^\d{4,8}$/.test(hsnCode)) {
      setFormError("HSN code must be 4–8 digits.");
      return null;
    }

    // Manifest rows: any row with content must have a name and qty >= 1.
    const contents: { qty: number; name: string }[] = [];
    for (let i = 0; i < form.contents.length; i += 1) {
      const row = form.contents[i];
      const rowName = row.name.trim();
      const empty = rowName === "" && row.qty.trim() === "";
      if (empty) continue;
      if (!rowName) {
        setFormError(`Contents row ${i + 1}: give the item a name.`);
        return null;
      }
      const qty = Number(row.qty);
      if (!Number.isInteger(qty) || qty < 1) {
        setFormError(`Contents row ${i + 1}: quantity must be a whole number of 1 or more.`);
        return null;
      }
      contents.push({ qty, name: rowName });
    }
    if (contents.length > 0) {
      const declaredCount = declaredItemCount(name);
      const total = contents.reduce((sum, c) => sum + c.qty, 0);
      if (declaredCount != null && total !== declaredCount) {
        setFormError(
          `The product name advertises ${declaredCount} items but the kit manifest adds up to ${total}. Make them match.`
        );
        return null;
      }
    }

    const images = form.images
      .filter((i) => i.url.trim() !== "")
      .map((i) => (i.alt_text.trim() ? { url: i.url.trim(), alt_text: i.alt_text.trim() } : { url: i.url.trim() }));

    const payload: AdminProductInput = {
      name,
      category_id: form.category_id || null,
      brand: form.brand.trim() || null,
      hsn_code: hsnCode || null,
      description: form.description.trim() || null,
      price: form.price.trim() || "0.00",
      mrp: form.mrp.trim() || undefined,
      gst_rate: form.gst_rate.trim() || undefined,
      weight_grams: toInt(form.weight_grams),
      length_cm: toInt(form.length_cm),
      width_cm: toInt(form.width_cm),
      height_cm: toInt(form.height_cm),
      requires_prescription: form.requires_prescription,
      is_custom_kit_component: form.is_custom_kit_component,
      is_active: form.is_active,
      images,
      contents,
    };

    if (isCreate) {
      const initial = toInt(form.initial_stock);
      if (initial !== undefined) {
        payload.initial_stock = initial;
        if (form.warehouse_id) payload.warehouse_id = form.warehouse_id;
        const reorder = toInt(form.reorder_level);
        if (reorder !== undefined) payload.reorder_level = reorder;
      }
    }
    return payload;
  };

  const submitForm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const isCreate = editingId === null;
    const payload = buildPayload(isCreate);
    if (!payload) return;
    setFormBusy(true);
    setFormError(null);
    try {
      if (isCreate) {
        await api.adminCreateProduct(payload);
        toast(`Product “${payload.name}” created.`, "success");
      } else if (editingId) {
        await api.adminUpdateProduct(editingId, payload);
        toast(`Product “${payload.name}” updated.`, "success");
      }
      resetForm();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "products"] }),
        qc.invalidateQueries({ queryKey: ["admin", "low-stock"] }),
      ]);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not save the product.";
      setFormError(message);
      toast(message, "error");
    } finally {
      setFormBusy(false);
    }
  };

  const archiveProduct = async (row: AdminProductRow) => {
    if (
      !window.confirm(
        `Archive “${row.name}”? It will be hidden from the storefront but existing order lines keep their history.`
      )
    )
      return;
    setArchiveBusy(row.id);
    try {
      const res = await api.adminArchiveProduct(row.id);
      toast(
        `“${row.name}” archived${res.order_lines ? ` — ${res.order_lines} order line(s) keep their history` : ""}.`,
        "success"
      );
      if (editingId === row.id) resetForm();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "products"] }),
        qc.invalidateQueries({ queryKey: ["admin", "low-stock"] }),
      ]);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not archive the product.", "error");
    } finally {
      setArchiveBusy(null);
    }
  };

  const applySearch = (e?: FormEvent<HTMLFormElement>) => {
    e?.preventDefault();
    setPage(1);
    setQ(qInput.trim());
  };

  const categories = categoriesQ.data ?? [];
  const data = productsQ.data;

  return (
    <div>
      <AdminPageHeader
        title="Products"
        subtitle="Manage the entire catalogue — create, edit and archive without a redeploy."
        action={
          <Button variant="outline" size="sm" onClick={() => (tab === "catalogue" ? productsQ.refetch() : qc.invalidateQueries({ queryKey: ["admin", "low-stock"] }))}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      {/* Tabs */}
      <div role="tablist" aria-label="Products views" className="mb-5 inline-flex rounded-lg border bg-white p-1">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "catalogue"}
          onClick={() => setTab("catalogue")}
          className={cn(
            "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
            tab === "catalogue" ? "bg-brand-600 text-white" : "text-muted-foreground hover:bg-muted"
          )}
        >
          <Boxes className="h-4 w-4" /> Catalogue
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "stock"}
          onClick={() => setTab("stock")}
          className={cn(
            "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
            tab === "stock" ? "bg-brand-600 text-white" : "text-muted-foreground hover:bg-muted"
          )}
        >
          <PackagePlus className="h-4 w-4" /> Low stock / adjustments
        </button>
      </div>

      {tab === "stock" ? (
        <div role="tabpanel" aria-label="Low stock and adjustments">
          <StockTab />
        </div>
      ) : (
        <div role="tabpanel" aria-label="Catalogue">
          {/* Filters */}
          <div className="mb-4 flex flex-col gap-3 rounded-xl border bg-white p-4 sm:flex-row sm:items-end sm:flex-wrap">
            <form onSubmit={applySearch} className="flex w-full items-end gap-2 sm:w-auto">
              <div className="w-full sm:w-64">
                <label htmlFor="product-search" className={labelClass}>
                  Search
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="product-search"
                    className="pl-9"
                    placeholder="Name, SKU or brand…"
                    value={qInput}
                    onChange={(e) => setQInput(e.target.value)}
                  />
                </div>
              </div>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>
            <div className="w-full sm:w-52">
              <label htmlFor="product-status" className={labelClass}>
                Status
              </label>
              <select
                id="product-status"
                className={selectClass}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value as AdminProductStatus | "");
                  setPage(1);
                }}
              >
                <option value="">All statuses</option>
                {STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="w-full sm:w-60">
              <label htmlFor="product-category" className={labelClass}>
                Category
              </label>
              <select
                id="product-category"
                className={selectClass}
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:ml-auto">
              <Button onClick={startCreate} disabled={formOpen && editingId === null}>
                <Plus className="h-4 w-4" /> New product
              </Button>
            </div>
          </div>

          {productsQ.isError ? (
            <ErrorState message="We couldn't load the catalogue." onRetry={() => productsQ.refetch()} />
          ) : productsQ.isLoading || !data ? (
            <TableSkeleton rows={6} />
          ) : data.items.length === 0 ? (
            <EmptyState
              icon={<Boxes className="h-6 w-6" />}
              title="No products match"
              description="Adjust the filters, or create a new product."
              action={
                <Button onClick={startCreate}>
                  <Plus className="h-4 w-4" /> New product
                </Button>
              }
            />
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border bg-white">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[900px] text-sm">
                    <thead>
                      <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                        <th className="px-4 py-3">Product</th>
                        <th className="px-4 py-3">Category</th>
                        <th className="px-4 py-3">Price / MRP</th>
                        <th className="px-4 py-3">Stock</th>
                        <th className="px-4 py-3">Contents</th>
                        <th className="px-4 py-3">Active</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((row) => {
                        const archiving = archiveBusy === row.id;
                        const loading = loadingId === row.id;
                        return (
                          <tr key={row.id} className="border-b last:border-b-0 align-top hover:bg-muted/20">
                            <td className="px-4 py-3">
                              <p className="font-medium">{row.name}</p>
                              <p className="font-mono text-[11px] text-muted-foreground">
                                {row.sku}
                                {row.hsn_code && <span className="ml-2">HSN {row.hsn_code}</span>}
                              </p>
                              {row.brand && <p className="text-[11px] text-muted-foreground">{row.brand}</p>}
                            </td>
                            <td className="px-4 py-3 text-muted-foreground">{row.category_name ?? "—"}</td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <span className="font-medium">{formatINR(row.price)}</span>
                              {row.mrp && Number(row.mrp) > Number(row.price) && (
                                <span className="ml-1 text-xs text-muted-foreground line-through">{formatINR(row.mrp)}</span>
                              )}
                            </td>
                            <td className="px-4 py-3">{stockBadge(row.stock)}</td>
                            <td className="px-4 py-3">
                              {row.content_items > 0 ? (
                                <Badge variant="outline">{row.content_items} items</Badge>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant={row.is_active ? "success" : "secondary"}>
                                {row.is_active ? "Active" : "Inactive"}
                              </Badge>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex justify-end gap-1">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => startEdit(row)}
                                  disabled={loading || Boolean(archiveBusy)}
                                  aria-label={`Edit ${row.name}`}
                                >
                                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
                                  Edit
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => archiveProduct(row)}
                                  disabled={archiving || !row.is_active}
                                  aria-label={`Archive ${row.name}`}
                                  className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                                >
                                  {archiving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                                  Archive
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <Pagination page={data.page} pages={data.pages} total={data.total} onPageChange={setPage} />
            </>
          )}

          {formOpen && (
            <form id="product-form" onSubmit={submitForm} className="mt-5 rounded-xl border bg-muted/20 p-4 sm:p-5" noValidate>
              <div className="mb-4 flex items-center justify-between gap-3">
                <p className="font-semibold">{editingId ? "Edit product" : "New product"}</p>
                <button
                  type="button"
                  onClick={resetForm}
                  aria-label="Close product form"
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {formError && (
                <p role="alert" className={cn(inlineErrorClass, "mb-4 flex items-start gap-2")}>
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{formError}</span>
                </p>
              )}

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="sm:col-span-2">
                  <label htmlFor="pf-name" className={labelClass}>
                    Name <span className="text-alert-600">*</span>
                  </label>
                  <Input
                    id="pf-name"
                    value={form.name}
                    onChange={(e) => setField("name", e.target.value)}
                    placeholder="e.g. Basic Home First Aid Kit (40 items)"
                  />
                  {declared != null && (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Name mentions {declared} items — the manifest below should total {declared}.
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="pf-category" className={labelClass}>
                    Category
                  </label>
                  <select
                    id="pf-category"
                    className={selectClass}
                    value={form.category_id}
                    onChange={(e) => setField("category_id", e.target.value)}
                  >
                    <option value="">Uncategorised</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pf-brand" className={labelClass}>
                    Brand
                  </label>
                  <Input id="pf-brand" value={form.brand} onChange={(e) => setField("brand", e.target.value)} />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label htmlFor="pf-description" className={labelClass}>
                    Description
                  </label>
                  <textarea
                    id="pf-description"
                    className={textareaClass}
                    value={form.description}
                    onChange={(e) => setField("description", e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="pf-price" className={labelClass}>
                    Price (₹) <span className="text-alert-600">*</span>
                  </label>
                  <Input
                    id="pf-price"
                    inputMode="decimal"
                    value={form.price}
                    onChange={(e) => setField("price", e.target.value)}
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label htmlFor="pf-mrp" className={labelClass}>
                    MRP (₹)
                  </label>
                  <Input
                    id="pf-mrp"
                    inputMode="decimal"
                    value={form.mrp}
                    onChange={(e) => setField("mrp", e.target.value)}
                    placeholder="Defaults to price"
                  />
                </div>
                <div>
                  <label htmlFor="pf-gst" className={labelClass}>
                    GST rate (%)
                  </label>
                  <Input
                    id="pf-gst"
                    inputMode="decimal"
                    value={form.gst_rate}
                    onChange={(e) => setField("gst_rate", e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="pf-hsn" className={labelClass}>
                    HSN code
                  </label>
                  <Input
                    id="pf-hsn"
                    inputMode="numeric"
                    maxLength={8}
                    value={form.hsn_code}
                    onChange={(e) => setField("hsn_code", e.target.value)}
                    placeholder="4–8 digits (for GST invoices)"
                    aria-describedby="pf-hsn-hint"
                  />
                  <p id="pf-hsn-hint" className="mt-1 text-[11px] text-muted-foreground">
                    Optional. Printed on GST invoices.
                  </p>
                </div>
                <div>
                  <label htmlFor="pf-weight" className={labelClass}>
                    Weight (g)
                  </label>
                  <Input
                    id="pf-weight"
                    inputMode="numeric"
                    value={form.weight_grams}
                    onChange={(e) => setField("weight_grams", e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="pf-length" className={labelClass}>
                    Length (cm)
                  </label>
                  <Input
                    id="pf-length"
                    inputMode="numeric"
                    value={form.length_cm}
                    onChange={(e) => setField("length_cm", e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="pf-width" className={labelClass}>
                    Width (cm)
                  </label>
                  <Input
                    id="pf-width"
                    inputMode="numeric"
                    value={form.width_cm}
                    onChange={(e) => setField("width_cm", e.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="pf-height" className={labelClass}>
                    Height (cm)
                  </label>
                  <Input
                    id="pf-height"
                    inputMode="numeric"
                    value={form.height_cm}
                    onChange={(e) => setField("height_cm", e.target.value)}
                  />
                </div>
              </div>

              {/* Switches */}
              <div className="mt-4 flex flex-wrap gap-x-8 gap-y-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={form.is_active}
                    onChange={(e) => setField("is_active", e.target.checked)}
                  />
                  Active (visible on the storefront)
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={form.requires_prescription}
                    onChange={(e) => setField("requires_prescription", e.target.checked)}
                  />
                  Requires prescription
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={form.is_custom_kit_component}
                    onChange={(e) => setField("is_custom_kit_component", e.target.checked)}
                  />
                  Available as a kit component
                </label>
              </div>

              {/* Opening stock (create only) */}
              {editingId === null && (
                <div className="mt-5 rounded-xl border bg-white p-4">
                  <p className="mb-3 text-sm font-semibold">Opening stock</p>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label htmlFor="pf-stock" className={labelClass}>
                        Quantity
                      </label>
                      <Input
                        id="pf-stock"
                        inputMode="numeric"
                        value={form.initial_stock}
                        onChange={(e) => setField("initial_stock", e.target.value)}
                        placeholder="Leave blank for none"
                      />
                    </div>
                    <div>
                      <label htmlFor="pf-warehouse" className={labelClass}>
                        Warehouse
                      </label>
                      <select
                        id="pf-warehouse"
                        className={selectClass}
                        value={form.warehouse_id}
                        onChange={(e) => setField("warehouse_id", e.target.value)}
                        disabled={warehousesQ.isLoading || warehousesQ.isError}
                      >
                        <option value="">Default warehouse</option>
                        {(warehousesQ.data ?? []).map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="pf-reorder" className={labelClass}>
                        Re-order level
                      </label>
                      <Input
                        id="pf-reorder"
                        inputMode="numeric"
                        value={form.reorder_level}
                        onChange={(e) => setField("reorder_level", e.target.value)}
                      />
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-muted-foreground">
                    Stock can only be set while creating. Adjustments afterwards are made from the
                    “Low stock / adjustments” tab.
                  </p>
                </div>
              )}

              {/* Images */}
              <div className="mt-5 rounded-xl border bg-white p-4">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold">Images</p>
                  <Button type="button" variant="outline" size="sm" onClick={addImageRow}>
                    <Plus className="h-4 w-4" /> Add image
                  </Button>
                </div>
                {form.images.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No images yet.</p>
                ) : (
                  <div className="space-y-2">
                    {form.images.map((img, index) => (
                      <div key={index} className="flex flex-wrap items-center gap-2">
                        {img.url.trim() ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={img.url}
                            alt={img.alt_text || "Product image preview"}
                            className="h-12 w-12 shrink-0 rounded-md border object-cover"
                          />
                        ) : (
                          <div className="grid h-12 w-12 shrink-0 place-items-center rounded-md border bg-muted text-[10px] text-muted-foreground">
                            No preview
                          </div>
                        )}
                        <Input
                          aria-label={`Image ${index + 1} URL`}
                          className="min-w-[200px] flex-1"
                          placeholder="/images/kit.svg or https://…"
                          value={img.url}
                          onChange={(e) => updateImageRow(index, { url: e.target.value })}
                        />
                        <Input
                          aria-label={`Image ${index + 1} alt text`}
                          className="w-full sm:w-48"
                          placeholder="Alt text (optional)"
                          value={img.alt_text}
                          onChange={(e) => updateImageRow(index, { alt_text: e.target.value })}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removeImageRow(index)}
                          aria-label={`Remove image ${index + 1}`}
                          className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Content manifest */}
              <div className="mt-5 rounded-xl border bg-white p-4">
                <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm font-semibold">Kit contents</p>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">
                      Total qty: <span className="font-semibold text-foreground">{manifestTotal}</span>
                      {declared != null && (
                        <span className={manifestTotal === declared ? " text-heal-600" : " text-alert-600"}>
                          {" "}
                          / {declared} declared
                        </span>
                      )}
                    </span>
                    <Button type="button" variant="outline" size="sm" onClick={addManifestRow}>
                      <Plus className="h-4 w-4" /> Add row
                    </Button>
                  </div>
                </div>
                <p className="mb-3 flex items-start gap-1.5 text-[11px] text-muted-foreground">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-600" />
                  Must equal the count in the product name when the name mentions one (e.g. “(40 items)”).
                </p>
                {form.contents.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No contents — leave empty for a single-item supply.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {form.contents.map((row, index) => (
                      <div key={index} className="flex items-center gap-2">
                        <Input
                          aria-label={`Contents row ${index + 1} quantity`}
                          className="w-20"
                          inputMode="numeric"
                          placeholder="Qty"
                          value={row.qty}
                          onChange={(e) => updateManifestRow(index, { qty: e.target.value })}
                        />
                        <Input
                          aria-label={`Contents row ${index + 1} name`}
                          className="flex-1"
                          placeholder="Item name, e.g. Adhesive bandages"
                          value={row.name}
                          onChange={(e) => updateManifestRow(index, { name: e.target.value })}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => removeManifestRow(index)}
                          aria-label={`Remove contents row ${index + 1}`}
                          className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="submit" disabled={formBusy}>
                  {formBusy && <Loader2 className="h-4 w-4 animate-spin" />}
                  {formBusy ? "Saving…" : editingId ? "Save changes" : "Create product"}
                </Button>
                <Button type="button" variant="ghost" onClick={resetForm} disabled={formBusy}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
