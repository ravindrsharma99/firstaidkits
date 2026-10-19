"use client";

// /admin/coupons — create, edit, filter and retire discount codes. A coupon
// with redemptions is deactivated (not deleted) by the server; that reason is
// surfaced back to the admin.

import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Info, Loader2, Pencil, Plus, RefreshCw, TicketPercent, Trash2, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminCoupon, AdminCouponInput, CouponDiscountType } from "@/lib/types";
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

const PAGE_SIZE = 50;

function isoToLocalInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function couponStatus(c: AdminCoupon) {
  if (!c.is_active) return <Badge variant="outline">Inactive</Badge>;
  if (c.expired) return <Badge variant="secondary">Expired</Badge>;
  if (c.exhausted) return <Badge variant="warning">Exhausted</Badge>;
  return <Badge variant="success">Usable</Badge>;
}

interface CouponFormState {
  code: string;
  description: string;
  discount_type: CouponDiscountType;
  discount_value: string;
  max_discount_amount: string;
  min_order_amount: string;
  usage_limit: string;
  per_user_limit: string;
  valid_from: string;
  valid_until: string;
  is_active: boolean;
}

const EMPTY_FORM: CouponFormState = {
  code: "",
  description: "",
  discount_type: "percentage",
  discount_value: "",
  max_discount_amount: "",
  min_order_amount: "0",
  usage_limit: "",
  per_user_limit: "",
  valid_from: "",
  valid_until: "",
  is_active: true,
};

function toLimit(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export default function AdminCouponsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [usableOnly, setUsableOnly] = useState(false);
  const [page, setPage] = useState(1);

  const couponsQ = useQuery({
    queryKey: ["admin", "coupons", { q, usableOnly, page }],
    queryFn: () => api.adminCoupons({ q: q || undefined, usable_only: usableOnly || undefined, page, page_size: PAGE_SIZE }),
  });

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CouponFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "error"; message: string } | null>(null);

  const setField = <K extends keyof CouponFormState>(key: K, value: CouponFormState[K]) =>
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

  const startEdit = (coupon: AdminCoupon) => {
    setEditingId(coupon.id);
    setForm({
      code: coupon.code,
      description: coupon.description ?? "",
      discount_type: coupon.discount_type,
      discount_value: coupon.discount_value,
      max_discount_amount: coupon.max_discount_amount ?? "",
      min_order_amount: coupon.min_order_amount,
      usage_limit: coupon.usage_limit != null ? String(coupon.usage_limit) : "",
      per_user_limit: coupon.per_user_limit != null ? String(coupon.per_user_limit) : "",
      valid_from: isoToLocalInput(coupon.valid_from),
      valid_until: isoToLocalInput(coupon.valid_until),
      is_active: coupon.is_active,
    });
    setFormError(null);
    setFormOpen(true);
    requestAnimationFrame(() =>
      document.getElementById("coupon-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    );
  };

  const submitForm = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const code = form.code.trim().toUpperCase();
    if (code.length < 3) {
      setFormError("The coupon code must be at least 3 characters.");
      return;
    }
    if (form.discount_value.trim() === "" || !Number.isFinite(Number(form.discount_value))) {
      setFormError("Discount value must be a number.");
      return;
    }
    if (form.discount_type === "percentage" && Number(form.discount_value) > 100) {
      setFormError("A percentage discount cannot exceed 100.");
      return;
    }
    const validFrom = localInputToIso(form.valid_from);
    const validUntil = localInputToIso(form.valid_until);
    if (validFrom && validUntil && validUntil <= validFrom) {
      setFormError("The end date must be after the start date.");
      return;
    }
    const payload: AdminCouponInput = {
      code,
      description: form.description.trim() || null,
      discount_type: form.discount_type,
      discount_value: form.discount_value.trim(),
      max_discount_amount: form.max_discount_amount.trim() || null,
      min_order_amount: form.min_order_amount.trim() || "0",
      usage_limit: toLimit(form.usage_limit),
      per_user_limit: toLimit(form.per_user_limit),
      // Never send null for valid_from: the column is NOT NULL, and omitting the
      // key keeps the existing value on update (and defaults to "now" on create).
      valid_from: validFrom ?? undefined,
      valid_until: validUntil,
      is_active: form.is_active,
    };
    setFormBusy(true);
    setFormError(null);
    try {
      if (editingId) {
        await api.adminUpdateCoupon(editingId, payload);
        toast(`Coupon ${code} updated.`, "success");
      } else {
        await api.adminCreateCoupon(payload);
        toast(`Coupon ${code} created.`, "success");
      }
      resetForm();
      await qc.invalidateQueries({ queryKey: ["admin", "coupons"] });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Could not save the coupon.";
      setFormError(message);
      toast(message, "error");
    } finally {
      setFormBusy(false);
    }
  };

  const removeCoupon = async (coupon: AdminCoupon) => {
    if (!window.confirm(`Delete the coupon ${coupon.code}? A redeemed coupon will be deactivated instead.`)) return;
    setRowBusy(coupon.id);
    setNotice(null);
    try {
      const res = await api.adminDeleteCoupon(coupon.id);
      if (res.deleted) {
        toast(`Coupon ${coupon.code} deleted.`, "success");
      } else {
        const reason = res.reason ?? "The coupon has redemptions and was deactivated instead of deleted.";
        setNotice({ kind: "info", message: reason });
        toast(reason, "info");
      }
      if (editingId === coupon.id) resetForm();
      await qc.invalidateQueries({ queryKey: ["admin", "coupons"] });
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not delete the coupon.";
      setNotice({ kind: "error", message });
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const applySearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPage(1);
    setQ(qInput.trim());
  };

  const data = couponsQ.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <div>
      <AdminPageHeader
        title="Coupons"
        subtitle="Discount codes available at checkout. Usable codes are live right now."
        action={
          <Button variant="outline" size="sm" onClick={() => couponsQ.refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <div className="mb-4 flex flex-col gap-3 rounded-xl border bg-white p-4 sm:flex-row sm:items-end sm:flex-wrap">
        <form onSubmit={applySearch} className="flex w-full items-end gap-2 sm:w-auto">
          <div className="w-full sm:w-64">
            <label htmlFor="coupon-search" className={labelClass}>
              Search
            </label>
            <Input
              id="coupon-search"
              placeholder="Code or description…"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
            />
          </div>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-brand-600"
            checked={usableOnly}
            onChange={(e) => {
              setUsableOnly(e.target.checked);
              setPage(1);
            }}
          />
          Usable only
        </label>
        <div className="sm:ml-auto">
          <Button onClick={startAdd} disabled={formOpen && !editingId}>
            <Plus className="h-4 w-4" /> New coupon
          </Button>
        </div>
      </div>

      {notice && (
        <p
          role="status"
          className={cn(
            "mb-4 flex items-start gap-2 rounded-lg border p-3 text-xs",
            notice.kind === "error"
              ? "border-alert-500/40 bg-alert-500/5 text-alert-600"
              : "border-amber-300 bg-amber-50 text-amber-800"
          )}
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{notice.message}</span>
        </p>
      )}

      {couponsQ.isError ? (
        <ErrorState message="We couldn't load the coupons." onRetry={() => couponsQ.refetch()} />
      ) : couponsQ.isLoading || !data ? (
        <TableSkeleton rows={6} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<TicketPercent className="h-6 w-6" />}
          title="No coupons found"
          description={usableOnly ? "No coupon is usable right now." : "Create a code to run a promotion."}
          action={
            <Button onClick={startAdd}>
              <Plus className="h-4 w-4" /> New coupon
            </Button>
          }
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[960px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Discount</th>
                    <th className="px-4 py-3">Min order</th>
                    <th className="px-4 py-3">Usage</th>
                    <th className="px-4 py-3">Validity</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((coupon) => {
                    const busy = rowBusy === coupon.id;
                    return (
                      <tr key={coupon.id} className="border-b last:border-b-0 align-top hover:bg-muted/20">
                        <td className="px-4 py-3">
                          <p className="font-mono font-semibold">{coupon.code}</p>
                          {coupon.description && (
                            <p className="max-w-xs truncate text-[11px] text-muted-foreground">{coupon.description}</p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className="font-medium">
                            {coupon.discount_type === "percentage"
                              ? `${Number(coupon.discount_value)}%`
                              : formatINR(coupon.discount_value)}
                          </span>
                          {coupon.max_discount_amount && (
                            <p className="text-[11px] text-muted-foreground">
                              max {formatINR(coupon.max_discount_amount)}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">{formatINR(coupon.min_order_amount)}</td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {coupon.used_count}
                          {coupon.usage_limit != null ? ` / ${coupon.usage_limit}` : " / ∞"}
                          {coupon.per_user_limit != null && (
                            <p className="text-[11px]">max {coupon.per_user_limit}/user</p>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground">
                          {coupon.valid_from ? new Date(coupon.valid_from).toLocaleDateString() : "—"} →{" "}
                          {coupon.valid_until ? new Date(coupon.valid_until).toLocaleDateString() : "no end"}
                        </td>
                        <td className="px-4 py-3">{couponStatus(coupon)}</td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => startEdit(coupon)}
                              disabled={busy}
                              aria-label={`Edit ${coupon.code}`}
                            >
                              <Pencil className="h-4 w-4" /> Edit
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => removeCoupon(coupon)}
                              disabled={busy}
                              aria-label={`Delete ${coupon.code}`}
                              className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                            >
                              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                              Delete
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
          <Pagination page={data.page} pages={pages} total={data.total} onPageChange={setPage} />
        </>
      )}

      {formOpen && (
        <form id="coupon-form" onSubmit={submitForm} className="mt-5 rounded-xl border bg-muted/20 p-4 sm:p-5" noValidate>
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="font-semibold">{editingId ? "Edit coupon" : "New coupon"}</p>
            <button
              type="button"
              onClick={resetForm}
              aria-label="Close coupon form"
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
              <label htmlFor="cp-code" className={labelClass}>
                Code <span className="text-alert-600">*</span>
              </label>
              <Input
                id="cp-code"
                className="font-mono uppercase"
                value={form.code}
                onChange={(e) => setField("code", e.target.value.toUpperCase())}
                placeholder="WELCOME10"
              />
            </div>
            <div>
              <label htmlFor="cp-type" className={labelClass}>
                Discount type
              </label>
              <select
                id="cp-type"
                className={selectClass}
                value={form.discount_type}
                onChange={(e) => setField("discount_type", e.target.value as CouponDiscountType)}
              >
                <option value="percentage">Percentage</option>
                <option value="flat">Flat amount</option>
              </select>
            </div>
            <div>
              <label htmlFor="cp-value" className={labelClass}>
                Discount value {form.discount_type === "percentage" ? "(%)" : "(₹)"}{" "}
                <span className="text-alert-600">*</span>
              </label>
              <Input
                id="cp-value"
                inputMode="decimal"
                value={form.discount_value}
                onChange={(e) => setField("discount_value", e.target.value)}
              />
            </div>
            <div className="sm:col-span-2 lg:col-span-3">
              <label htmlFor="cp-description" className={labelClass}>
                Description
              </label>
              <textarea
                id="cp-description"
                className={textareaClass}
                value={form.description}
                onChange={(e) => setField("description", e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="cp-max" className={labelClass}>
                Max discount (₹)
              </label>
              <Input
                id="cp-max"
                inputMode="decimal"
                value={form.max_discount_amount}
                onChange={(e) => setField("max_discount_amount", e.target.value)}
                placeholder="No cap"
              />
            </div>
            <div>
              <label htmlFor="cp-min" className={labelClass}>
                Min order (₹)
              </label>
              <Input
                id="cp-min"
                inputMode="decimal"
                value={form.min_order_amount}
                onChange={(e) => setField("min_order_amount", e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="cp-usage" className={labelClass}>
                Usage limit
              </label>
              <Input
                id="cp-usage"
                inputMode="numeric"
                value={form.usage_limit}
                onChange={(e) => setField("usage_limit", e.target.value)}
                placeholder="Unlimited"
              />
            </div>
            <div>
              <label htmlFor="cp-peruser" className={labelClass}>
                Per-user limit
              </label>
              <Input
                id="cp-peruser"
                inputMode="numeric"
                value={form.per_user_limit}
                onChange={(e) => setField("per_user_limit", e.target.value)}
                placeholder="Unlimited"
              />
            </div>
            <div>
              <label htmlFor="cp-from" className={labelClass}>
                Valid from
              </label>
              <Input
                id="cp-from"
                type="datetime-local"
                value={form.valid_from}
                onChange={(e) => setField("valid_from", e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="cp-until" className={labelClass}>
                Valid until
              </label>
              <Input
                id="cp-until"
                type="datetime-local"
                value={form.valid_until}
                onChange={(e) => setField("valid_until", e.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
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
              {formBusy ? "Saving…" : editingId ? "Save changes" : "Create coupon"}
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
