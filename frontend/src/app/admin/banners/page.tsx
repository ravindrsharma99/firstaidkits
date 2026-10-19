"use client";

// /admin/banners — homepage/storefront creative, grouped by placement with
// image previews, active toggles and inline add/edit.

import { useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ExternalLink, Images, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminBanner, AdminBannerInput, BannerPlacement } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  Toggle,
  inlineErrorClass,
  labelClass,
  selectClass,
} from "../components";

const BANNERS_KEY = ["admin", "banners"] as const;

const PLACEMENTS: { value: BannerPlacement; label: string }[] = [
  { value: "home_hero", label: "Home — hero" },
  { value: "home_strip", label: "Home — strip" },
  { value: "category", label: "Category page" },
  { value: "checkout", label: "Checkout" },
  { value: "pdp", label: "Product page" },
];

interface BannerFormState {
  title: string;
  subtitle: string;
  image_url: string;
  link_url: string;
  placement: BannerPlacement;
  sort_order: string;
  is_active: boolean;
}

const EMPTY_FORM: BannerFormState = {
  title: "",
  subtitle: "",
  image_url: "",
  link_url: "",
  placement: "home_hero",
  sort_order: "0",
  is_active: true,
};

export default function AdminBannersPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const bannersQ = useQuery({ queryKey: BANNERS_KEY, queryFn: () => api.adminBanners() });

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<BannerFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  const grouped = useMemo(() => {
    const data = bannersQ.data ?? [];
    return PLACEMENTS.map((p) => ({
      ...p,
      banners: data
        .filter((b) => b.placement === p.value)
        .sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title)),
    })).filter((group) => group.banners.length > 0);
  }, [bannersQ.data]);

  const setField = <K extends keyof BannerFormState>(key: K, value: BannerFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(false);
  };

  const startAdd = (placement: BannerPlacement = "home_hero") => {
    setEditingId(null);
    setForm({ ...EMPTY_FORM, placement });
    setFormError(null);
    setFormOpen(true);
  };

  const startEdit = (banner: AdminBanner) => {
    setEditingId(banner.id);
    setForm({
      title: banner.title,
      subtitle: banner.subtitle ?? "",
      image_url: banner.image_url,
      link_url: banner.link_url ?? "",
      placement: banner.placement,
      sort_order: String(banner.sort_order),
      is_active: banner.is_active,
    });
    setFormError(null);
    setFormOpen(true);
    requestAnimationFrame(() =>
      document.getElementById("banner-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    );
  };

  const submitForm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const title = form.title.trim();
    const imageUrl = form.image_url.trim();
    if (title.length < 2) {
      setFormError("Enter a banner title (at least 2 characters).");
      return;
    }
    if (!imageUrl) {
      setFormError("An image URL is required.");
      return;
    }
    const sort = Number(form.sort_order);
    if (form.sort_order.trim() !== "" && (!Number.isInteger(sort) || sort < 0)) {
      setFormError("Sort order must be a whole number of 0 or more.");
      return;
    }
    const payload: AdminBannerInput = {
      title,
      image_url: imageUrl,
      subtitle: form.subtitle.trim() || null,
      link_url: form.link_url.trim() || null,
      placement: form.placement,
      sort_order: Number.isFinite(sort) ? sort : 0,
      is_active: form.is_active,
    };
    setFormBusy(true);
    setFormError(null);
    try {
      if (editingId) {
        await api.adminUpdateBanner(editingId, payload);
        toast(`Banner “${title}” updated.`, "success");
      } else {
        await api.adminCreateBanner(payload);
        toast(`Banner “${title}” created.`, "success");
      }
      resetForm();
      await qc.invalidateQueries({ queryKey: BANNERS_KEY });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not save the banner.";
      setFormError(message);
      toast(message, "error");
    } finally {
      setFormBusy(false);
    }
  };

  const toggleActive = async (banner: AdminBanner) => {
    if (rowBusy) return;
    setRowBusy(banner.id);
    setRowError(null);
    try {
      const saved = await api.adminUpdateBanner(banner.id, { is_active: !banner.is_active });
      toast(`Banner “${banner.title}” ${saved.is_active ? "activated" : "deactivated"}.`, "success");
      await qc.invalidateQueries({ queryKey: BANNERS_KEY });
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not update the banner.";
      setRowError({ id: banner.id, message });
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const removeBanner = async (banner: AdminBanner) => {
    if (!window.confirm(`Delete the banner “${banner.title}”? This cannot be undone.`)) return;
    setRowBusy(banner.id);
    setRowError(null);
    try {
      await api.adminDeleteBanner(banner.id);
      toast(`Banner “${banner.title}” deleted.`, "success");
      if (editingId === banner.id) resetForm();
      await qc.invalidateQueries({ queryKey: BANNERS_KEY });
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not delete the banner.";
      setRowError({ id: banner.id, message });
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  return (
    <div>
      <AdminPageHeader
        title="Banners"
        subtitle="Storefront creatives grouped by placement. Changes go live immediately."
        action={
          <Button variant="outline" size="sm" onClick={() => bannersQ.refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <div className="mb-4 flex justify-end">
        <Button onClick={() => startAdd()} disabled={formOpen && !editingId}>
          <Plus className="h-4 w-4" /> New banner
        </Button>
      </div>

      {bannersQ.isError ? (
        <ErrorState message="We couldn't load the banners." onRetry={() => bannersQ.refetch()} />
      ) : bannersQ.isLoading || !bannersQ.data ? (
        <div className="space-y-4">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="h-48 skeleton" />
          ))}
        </div>
      ) : grouped.length === 0 ? (
        <EmptyState
          icon={<Images className="h-6 w-6" />}
          title="No banners yet"
          description="Add a hero or strip banner to feature a promotion on the storefront."
          action={
            <Button onClick={() => startAdd()}>
              <Plus className="h-4 w-4" /> Add the first banner
            </Button>
          }
        />
      ) : (
        <div className="space-y-5">
          {grouped.map((group) => (
            <Card key={group.value}>
              <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Images className="h-4 w-4 text-brand-600" /> {group.label}
                  <Badge variant="outline">{group.banners.length}</Badge>
                </CardTitle>
                <Button variant="outline" size="sm" onClick={() => startAdd(group.value)}>
                  <Plus className="h-4 w-4" /> Add here
                </Button>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y">
                  {group.banners.map((banner) => {
                    const busy = rowBusy === banner.id;
                    return (
                      <li key={banner.id} className="flex flex-wrap items-start gap-4 px-6 py-4">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={banner.image_url}
                          alt={banner.title}
                          className="h-16 w-28 shrink-0 rounded-md border bg-muted object-cover"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                            {banner.title}
                            <Badge variant={banner.is_active ? "success" : "secondary"}>
                              {banner.is_active ? "Active" : "Inactive"}
                            </Badge>
                            <span className="text-xs text-muted-foreground">sort {banner.sort_order}</span>
                          </p>
                          {banner.subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{banner.subtitle}</p>}
                          {banner.link_url && (
                            <a
                              href={banner.link_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-xs text-brand-700 hover:underline"
                            >
                              <ExternalLink className="h-3.5 w-3.5" /> {banner.link_url}
                            </a>
                          )}
                          {rowError?.id === banner.id && (
                            <p role="alert" className={cn(inlineErrorClass, "mt-2")}>
                              {rowError.message}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Toggle
                            checked={banner.is_active}
                            busy={busy}
                            onCheckedChange={() => toggleActive(banner)}
                            label={`${banner.is_active ? "Deactivate" : "Activate"} ${banner.title}`}
                            className="mr-2"
                          />
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => startEdit(banner)}
                            disabled={busy}
                            aria-label={`Edit ${banner.title}`}
                          >
                            <Pencil className="h-4 w-4" /> Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => removeBanner(banner)}
                            disabled={busy}
                            aria-label={`Delete ${banner.title}`}
                            className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                          >
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            Delete
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {formOpen && (
        <form id="banner-form" onSubmit={submitForm} className="mt-5 rounded-xl border bg-muted/20 p-4 sm:p-5" noValidate>
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="font-semibold">{editingId ? "Edit banner" : "New banner"}</p>
            <button
              type="button"
              onClick={resetForm}
              aria-label="Close banner form"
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
            <div>
              <label htmlFor="bf-title" className={labelClass}>
                Title <span className="text-alert-600">*</span>
              </label>
              <Input id="bf-title" value={form.title} onChange={(e) => setField("title", e.target.value)} />
            </div>
            <div>
              <label htmlFor="bf-placement" className={labelClass}>
                Placement
              </label>
              <select
                id="bf-placement"
                className={selectClass}
                value={form.placement}
                onChange={(e) => setField("placement", e.target.value as BannerPlacement)}
              >
                {PLACEMENTS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="bf-sort" className={labelClass}>
                Sort order
              </label>
              <Input
                id="bf-sort"
                inputMode="numeric"
                value={form.sort_order}
                onChange={(e) => setField("sort_order", e.target.value)}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="bf-subtitle" className={labelClass}>
                Subtitle
              </label>
              <Input id="bf-subtitle" value={form.subtitle} onChange={(e) => setField("subtitle", e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="bf-image" className={labelClass}>
                Image URL <span className="text-alert-600">*</span>
              </label>
              <Input
                id="bf-image"
                value={form.image_url}
                onChange={(e) => setField("image_url", e.target.value)}
                placeholder="/images/hero.svg or https://…"
              />
            </div>
            <div>
              <label htmlFor="bf-link" className={labelClass}>
                Link URL
              </label>
              <Input
                id="bf-link"
                value={form.link_url}
                onChange={(e) => setField("link_url", e.target.value)}
                placeholder="/products or https://…"
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              {form.image_url.trim() ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={form.image_url}
                  alt="Banner preview"
                  className="h-24 w-48 rounded-md border bg-muted object-cover"
                />
              ) : (
                <div className="grid h-24 w-48 place-items-center rounded-md border bg-muted text-xs text-muted-foreground">
                  Image preview
                </div>
              )}
            </div>
            <label className="flex items-center gap-2 pb-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand-600"
                checked={form.is_active}
                onChange={(e) => setField("is_active", e.target.checked)}
              />
              Active
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="submit" disabled={formBusy}>
              {formBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              {formBusy ? "Saving…" : editingId ? "Save changes" : "Create banner"}
            </Button>
            <Button type="button" variant="ghost" onClick={resetForm} disabled={formBusy}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
