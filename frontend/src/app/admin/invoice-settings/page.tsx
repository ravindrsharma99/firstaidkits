"use client";

// /admin/invoice-settings — seller details printed on GST tax invoices.
// The backend exposes a field registry so this page stays in sync when new
// invoice fields are added (no hard-coded form).

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Info, Loader2, Save } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminInvoiceSettings } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  ErrorState,
  inlineErrorClass,
  labelClass,
  textareaClass,
} from "../components";

const QUERY_KEY = ["admin", "invoice-settings"] as const;

/** Names the environment fallback without ever exposing its value. */
function envHint(value: string, env: string): string {
  if (value.trim() === "") {
    return `Blank — the ${env} environment variable (or the built-in default) is used.`;
  }
  return `Env fallback: ${env} (used when this field is left blank).`;
}

export default function AdminInvoiceSettingsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: api.adminInvoiceSettings,
  });

  const values = draft ?? data?.values ?? {};

  const setValue = (key: string, value: string) =>
    setDraft((current) => ({ ...(current ?? data?.values ?? {}), [key]: value }));

  const save = async () => {
    if (!data) return;
    setFormError(null);

    // Mirror the backend rule so the error is shown before the round-trip.
    const prefix = (values.number_prefix ?? "").trim();
    if (prefix !== "" && !/^[A-Za-z0-9/_-]{1,12}$/.test(prefix)) {
      setFormError("The invoice number prefix may only contain letters, digits, /, _ and - (max 12).");
      return;
    }

    const payload: Record<string, string> = {};
    for (const field of data.fields) payload[field.key] = (values[field.key] ?? "").trim();

    setBusy(true);
    try {
      const saved = await api.adminUpdateInvoiceSettings(payload);
      qc.setQueryData<AdminInvoiceSettings>(QUERY_KEY, saved);
      setDraft(saved.values);
      toast("Invoice settings saved. New invoices will use these details.", "success");
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not save the invoice settings.";
      setFormError(message);
      toast(message, "error");
    } finally {
      setBusy(false);
    }
  };

  if (isError) {
    return (
      <div>
        <AdminPageHeader
          title="Invoice settings"
          subtitle="Seller details, numbering and terms printed on GST tax invoices."
        />
        <ErrorState message="We couldn't load the invoice settings." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div>
        <AdminPageHeader
          title="Invoice settings"
          subtitle="Seller details, numbering and terms printed on GST tax invoices."
        />
        <div className="max-w-3xl space-y-4">
          <div className="h-24 skeleton" />
          <div className="h-96 skeleton" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl">
      <AdminPageHeader
        title="Invoice settings"
        subtitle="Seller details, numbering and terms printed on GST tax invoices."
        action={
          <Button onClick={save} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {busy ? "Saving…" : "Save settings"}
          </Button>
        }
      />

      <div className="mb-5 flex items-start gap-2 rounded-xl border border-brand-200 bg-brand-50/60 p-4 text-sm text-brand-900">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
        <p>
          Invoice numbers are sequential per financial year (April–March) and are allocated the first
          time an invoice is viewed or printed for an order. Changing the prefix does not renumber
          invoices that have already been issued.
        </p>
      </div>

      {formError && (
        <p role="alert" className={cn(inlineErrorClass, "mb-4 flex items-start gap-2")}>
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{formError}</span>
        </p>
      )}

      <form
        className="rounded-xl border bg-white p-4 sm:p-6"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        noValidate
      >
        <div className="grid gap-4 sm:grid-cols-2">
          {data.fields.map((field) => {
            const value = values[field.key] ?? "";
            const id = `invoice-setting-${field.key}`;
            const fullWidth = field.multiline || field.key === "seller_address" || field.key === "terms";
            return (
              <div key={field.key} className={fullWidth ? "sm:col-span-2" : undefined}>
                <label htmlFor={id} className={labelClass}>
                  {field.label}
                </label>
                {field.multiline ? (
                  <textarea
                    id={id}
                    className={textareaClass}
                    value={value}
                    onChange={(e) => setValue(field.key, e.target.value)}
                    rows={3}
                    maxLength={500}
                  />
                ) : (
                  <Input
                    id={id}
                    value={value}
                    onChange={(e) => setValue(field.key, e.target.value)}
                    maxLength={500}
                    autoComplete="off"
                  />
                )}
                <p className="mt-1 text-[11px] text-muted-foreground">{envHint(value, field.env)}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {busy ? "Saving…" : "Save settings"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy || draft === null}
            onClick={() => {
              setDraft(null);
              setFormError(null);
            }}
          >
            Discard changes
          </Button>
        </div>
      </form>
    </div>
  );
}
