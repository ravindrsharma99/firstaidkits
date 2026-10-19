"use client";

// /admin/categories — inline add/edit table with product counts, active toggle
// and delete (409 detail surfaced inline when products/sub-categories remain).

import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, FolderTree, Info, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminCategory, AdminCategoryInput } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  TableSkeleton,
  Toggle,
  inlineErrorClass,
  labelClass,
  selectClass,
  textareaClass,
} from "../components";

const CATEGORIES_KEY = ["admin", "categories"] as const;

interface CategoryFormState {
  name: string;
  slug: string;
  description: string;
  parent_id: string;
  image_url: string;
  sort_order: string;
  is_active: boolean;
}

const EMPTY_FORM: CategoryFormState = {
  name: "",
  slug: "",
  description: "",
  parent_id: "",
  image_url: "",
  sort_order: "0",
  is_active: true,
};

export default function AdminCategoriesPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const categoriesQ = useQuery({ queryKey: CATEGORIES_KEY, queryFn: api.adminCategories });

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CategoryFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);

  const setField = <K extends keyof CategoryFormState>(key: K, value: CategoryFormState[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const resetForm = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(false);
  };

  const startAdd = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setFormError(null);
    setFormOpen(true);
  };

  const startEdit = (category: AdminCategory) => {
    setEditingId(category.id);
    setForm({
      name: category.name,
      slug: category.slug,
      description: category.description ?? "",
      parent_id: category.parent_id ?? "",
      image_url: category.image_url ?? "",
      sort_order: String(category.sort_order),
      is_active: category.is_active,
    });
    setFormError(null);
    setFormOpen(true);
    requestAnimationFrame(() =>
      document.getElementById("category-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    );
  };

  const submitForm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = form.name.trim();
    if (name.length < 2) {
      setFormError("Enter a category name (at least 2 characters).");
      return;
    }
    const sort = Number(form.sort_order);
    if (form.sort_order.trim() !== "" && (!Number.isInteger(sort) || sort < 0)) {
      setFormError("Sort order must be a whole number of 0 or more.");
      return;
    }
    const payload: AdminCategoryInput = {
      name,
      slug: form.slug.trim() || undefined,
      description: form.description.trim() || null,
      parent_id: form.parent_id || null,
      image_url: form.image_url.trim() || null,
      is_active: form.is_active,
      sort_order: Number.isFinite(sort) ? sort : 0,
    };
    setFormBusy(true);
    setFormError(null);
    try {
      if (editingId) {
        await api.adminUpdateCategory(editingId, payload);
        toast(`Category “${name}” updated.`, "success");
      } else {
        await api.adminCreateCategory(payload);
        toast(`Category “${name}” added.`, "success");
      }
      resetForm();
      await qc.invalidateQueries({ queryKey: CATEGORIES_KEY });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not save the category.";
      setFormError(message);
      toast(message, "error");
    } finally {
      setFormBusy(false);
    }
  };

  const toggleActive = async (category: AdminCategory) => {
    if (rowBusy) return;
    setRowBusy(category.id);
    setRowError(null);
    try {
      const saved = await api.adminUpdateCategory(category.id, { is_active: !category.is_active });
      toast(`Category “${category.name}” ${saved.is_active ? "activated" : "deactivated"}.`, "success");
      await qc.invalidateQueries({ queryKey: CATEGORIES_KEY });
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not update the category.";
      setRowError({ id: category.id, message });
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const removeCategory = async (category: AdminCategory) => {
    if (!window.confirm(`Delete the category “${category.name}”? This cannot be undone.`)) return;
    setRowBusy(category.id);
    setRowError(null);
    try {
      await api.adminDeleteCategory(category.id);
      toast(`Category “${category.name}” deleted.`, "success");
      if (editingId === category.id) resetForm();
      await qc.invalidateQueries({ queryKey: CATEGORIES_KEY });
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not delete the category.";
      setRowError({ id: category.id, message });
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const data = categoriesQ.data ?? [];
  const nameById = new Map(data.map((c) => [c.id, c.name]));

  return (
    <div>
      <AdminPageHeader
        title="Categories"
        subtitle="Group the catalogue. Products and sub-categories must be moved before a category can be deleted."
        action={
          <Button variant="outline" size="sm" onClick={() => categoriesQ.refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <div className="mb-4 flex justify-end">
        <Button onClick={startAdd} disabled={formOpen && !editingId}>
          <Plus className="h-4 w-4" /> Add category
        </Button>
      </div>

      {categoriesQ.isError ? (
        <ErrorState message="We couldn't load the categories." onRetry={() => categoriesQ.refetch()} />
      ) : categoriesQ.isLoading || !categoriesQ.data ? (
        <TableSkeleton rows={5} />
      ) : data.length === 0 ? (
        <EmptyState
          icon={<FolderTree className="h-6 w-6" />}
          title="No categories yet"
          description="Add your first category so products can be grouped on the storefront."
          action={
            <Button onClick={startAdd}>
              <Plus className="h-4 w-4" /> Add the first category
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Slug</th>
                  <th className="px-4 py-3">Parent</th>
                  <th className="px-4 py-3">Products</th>
                  <th className="px-4 py-3">Sort</th>
                  <th className="px-4 py-3">Active</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.map((category) => {
                  const busy = rowBusy === category.id;
                  return [
                    <tr key={category.id} className="border-b last:border-b-0 align-top hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <p className="font-medium">{category.name}</p>
                        {category.description && (
                          <p className="max-w-xs truncate text-[11px] text-muted-foreground">{category.description}</p>
                        )}
                        {rowError?.id === category.id && (
                          <p role="alert" className={cn(inlineErrorClass, "mt-2 max-w-sm")}>
                            {rowError.message}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{category.slug}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {category.parent_id ? nameById.get(category.parent_id) ?? "—" : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={category.product_count > 0 ? "info" : "outline"}>
                          {category.product_count}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">{category.sort_order}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Toggle
                            checked={category.is_active}
                            busy={busy}
                            onCheckedChange={() => toggleActive(category)}
                            label={`${category.is_active ? "Deactivate" : "Activate"} ${category.name}`}
                          />
                          <Badge variant={category.is_active ? "success" : "secondary"}>
                            {category.is_active ? "Active" : "Inactive"}
                          </Badge>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => startEdit(category)}
                            disabled={busy}
                            aria-label={`Edit ${category.name}`}
                          >
                            <Pencil className="h-4 w-4" /> Edit
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => removeCategory(category)}
                            disabled={busy}
                            aria-label={`Delete ${category.name}`}
                            className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                          >
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {formOpen && (
        <form id="category-form" onSubmit={submitForm} className="mt-5 rounded-xl border bg-muted/20 p-4 sm:p-5" noValidate>
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="font-semibold">{editingId ? "Edit category" : "Add category"}</p>
            <button
              type="button"
              onClick={resetForm}
              aria-label="Close category form"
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
              <label htmlFor="cf-name" className={labelClass}>
                Name <span className="text-alert-600">*</span>
              </label>
              <Input id="cf-name" value={form.name} onChange={(e) => setField("name", e.target.value)} />
            </div>
            <div>
              <label htmlFor="cf-slug" className={labelClass}>
                Slug
              </label>
              <Input
                id="cf-slug"
                value={form.slug}
                onChange={(e) => setField("slug", e.target.value)}
                placeholder="Auto-generated from the name"
              />
            </div>
            <div>
              <label htmlFor="cf-parent" className={labelClass}>
                Parent category
              </label>
              <select
                id="cf-parent"
                className={selectClass}
                value={form.parent_id}
                onChange={(e) => setField("parent_id", e.target.value)}
              >
                <option value="">None (top level)</option>
                {data
                  .filter((c) => c.id !== editingId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="cf-description" className={labelClass}>
                Description
              </label>
              <textarea
                id="cf-description"
                className={textareaClass}
                value={form.description}
                onChange={(e) => setField("description", e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="cf-image" className={labelClass}>
                Image URL
              </label>
              <Input
                id="cf-image"
                value={form.image_url}
                onChange={(e) => setField("image_url", e.target.value)}
                placeholder="/images/bandages.svg or https://…"
              />
            </div>
            <div>
              <label htmlFor="cf-sort" className={labelClass}>
                Sort order
              </label>
              <Input
                id="cf-sort"
                inputMode="numeric"
                value={form.sort_order}
                onChange={(e) => setField("sort_order", e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand-600"
                checked={form.is_active}
                onChange={(e) => setField("is_active", e.target.checked)}
              />
              Active on the storefront
            </label>
          </div>

          <div className="mt-4 flex flex-wrap gap-2">
            <Button type="submit" disabled={formBusy}>
              {formBusy && <Loader2 className="h-4 w-4 animate-spin" />}
              {formBusy ? "Saving…" : editingId ? "Save changes" : "Add category"}
            </Button>
            <Button type="button" variant="ghost" onClick={resetForm} disabled={formBusy}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <p className="mt-5 flex items-start gap-2 rounded-xl border bg-muted/30 p-4 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
        A category cannot be its own parent, and cannot be deleted while products or sub-categories still reference it —
        the server message is shown inline.
      </p>
    </div>
  );
}
