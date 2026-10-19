"use client";

// /admin/corporate-quotes — sales team triage for bulk/corporate enquiries.
// Rows expand in place to show the full brief and an inline status/quote editor.

import { Fragment, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mail,
  Phone,
  RefreshCw,
  Save,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { CorporateQuote, CorporateQuoteUpdate } from "@/lib/types";
import { cn, formatINR } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  Pagination,
  TableSkeleton,
  inlineErrorClass,
  labelClass,
  selectClass,
  statusLabel,
  textareaClass,
} from "../components";

const PAGE_SIZE = 20;
const NOTE_LIMIT = 2000;
const FALLBACK_STATUSES = ["contacted", "lost", "pending", "quoted", "won"];

type QuoteVariant = "info" | "secondary" | "warning" | "success" | "destructive" | "outline";

const QUOTE_VARIANT: Record<string, QuoteVariant> = {
  contacted: "info",
  lost: "destructive",
  pending: "warning",
  quoted: "info",
  won: "success",
};

function QuoteBadge({ status }: { status: string }) {
  return (
    <Badge variant={QUOTE_VARIANT[status] ?? "outline"} className="whitespace-nowrap">
      {statusLabel(status)}
    </Badge>
  );
}

interface Baseline {
  status: string;
  quoted: string;
  note: string;
}

function normaliseQuote(quote: CorporateQuote): Baseline {
  return {
    status: quote.status,
    quoted: (quote.quoted_amount ?? "").trim(),
    note: (quote.admin_note ?? "").trim(),
  };
}

function QuoteEditor({
  quote,
  statuses,
  onSaved,
}: {
  quote: CorporateQuote;
  statuses: string[];
  onSaved: () => Promise<unknown>;
}) {
  const { toast } = useToast();
  const [baseline, setBaseline] = useState<Baseline>(() => normaliseQuote(quote));
  const [status, setStatus] = useState(quote.status);
  const [quoted, setQuoted] = useState(quote.quoted_amount ?? "");
  const [note, setNote] = useState(quote.admin_note ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = { status, quoted: quoted.trim(), note: note.trim() };
  const changed =
    next.status !== baseline.status || next.quoted !== baseline.quoted || next.note !== baseline.note;

  // Keep a currently unknown status selectable rather than silently changing it.
  const options = Array.from(new Set([quote.status, ...statuses].filter(Boolean)));

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!changed) return;
    setError(null);

    if (next.quoted !== "") {
      if (!/^\d+(\.\d{1,2})?$/.test(next.quoted)) {
        setError("Quoted amount must be a non-negative number with up to two decimal places, or left blank.");
        return;
      }
    }
    if (next.note.length > NOTE_LIMIT) {
      setError(`Admin note is ${next.note.length} characters — the limit is ${NOTE_LIMIT}.`);
      return;
    }

    const payload: CorporateQuoteUpdate = {};
    if (next.status !== baseline.status) payload.status = next.status;
    if (next.quoted !== baseline.quoted) payload.quoted_amount = next.quoted === "" ? null : next.quoted;
    if (next.note !== baseline.note) payload.admin_note = next.note === "" ? null : next.note;

    setBusy(true);
    try {
      await api.adminUpdateCorporateQuote(quote.id, payload);
      setStatus(next.status);
      setQuoted(next.quoted);
      setNote(next.note);
      setBaseline(next);
      toast(`Quote for ${quote.company_name ?? quote.company ?? quote.contact_name} updated.`, "success");
      await onSaved();
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not update the quote.";
      setError(message);
      toast(message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Update quote</h3>
        <p className="text-xs text-muted-foreground">
          Status, quoted amount and internal note are saved together.
        </p>
      </div>

      {error && <p className={inlineErrorClass}>{error}</p>}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className={labelClass} htmlFor={`quote-status-${quote.id}`}>
            Status
          </label>
          <select
            id={`quote-status-${quote.id}`}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className={selectClass}
            disabled={busy}
          >
            {options.map((option) => (
              <option key={option} value={option}>
                {statusLabel(option)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className={labelClass} htmlFor={`quote-amount-${quote.id}`}>
            Quoted amount (₹)
          </label>
          <input
            id={`quote-amount-${quote.id}`}
            type="text"
            inputMode="decimal"
            value={quoted}
            onChange={(e) => setQuoted(e.target.value)}
            placeholder="e.g. 24500.00 — leave blank to clear"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
          />
        </div>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className={cn(labelClass, "mb-0")} htmlFor={`quote-note-${quote.id}`}>
            Admin note
          </label>
          <span className={cn("text-[11px]", next.note.length > NOTE_LIMIT ? "text-alert-600" : "text-muted-foreground")}>
            {next.note.length}/{NOTE_LIMIT}
          </span>
        </div>
        <textarea
          id={`quote-note-${quote.id}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={NOTE_LIMIT}
          rows={3}
          placeholder="Internal follow-up notes (not shown to the customer)."
          className={textareaClass}
          disabled={busy}
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {!changed && !busy && <span className="text-xs text-muted-foreground">No changes yet.</span>}
        <Button type="submit" size="sm" disabled={busy || !changed}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {busy ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}

export default function AdminCorporateQuotesPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const statusesQ = useQuery({
    queryKey: ["admin", "corporate-quotes", "statuses"],
    queryFn: api.adminQuoteStatuses,
    staleTime: 5 * 60_000,
  });

  const quotesQ = useQuery({
    queryKey: ["admin", "corporate-quotes", { status, page }],
    queryFn: () => api.adminCorporateQuotes({ status: status || undefined, page, page_size: PAGE_SIZE }),
    staleTime: 60_000,
  });

  const data = quotesQ.data;
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));
  // Keep the filter usable even if the (read-only) status endpoint hiccups.
  const statuses = statusesQ.data ?? FALLBACK_STATUSES;

  const pickStatus = (nextStatus: string) => {
    setStatus(nextStatus);
    setPage(1);
    setExpandedId(null);
  };

  const refresh = async () => {
    try {
      await Promise.all([quotesQ.refetch(), statusesQ.refetch()]);
      toast("Corporate quotes refreshed.", "success");
    } catch {
      // The query error state below carries the retry action.
    }
  };

  const refetchList = () => qc.invalidateQueries({ queryKey: ["admin", "corporate-quotes"] });

  const toggleRow = (id: string) => setExpandedId((current) => (current === id ? null : id));

  const filterChip = (label: string, value: string) => (
    <button
      key={value || "all"}
      type="button"
      onClick={() => pickStatus(value)}
      aria-pressed={status === value}
      className={cn(
        "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
        status === value
          ? "border-brand-600 bg-brand-600 text-white"
          : "border-border bg-white text-muted-foreground hover:border-brand-400 hover:text-brand-700"
      )}
    >
      {label}
    </button>
  );

  return (
    <div>
      <AdminPageHeader
        title="Corporate quotes"
        subtitle="Bulk and corporate enquiries. Expand a row to review the brief and send a quote."
        action={
          <Button variant="outline" size="sm" onClick={refresh} disabled={quotesQ.isFetching}>
            <RefreshCw className={cn("h-4 w-4", quotesQ.isFetching && "animate-spin")} /> Refresh
          </Button>
        }
      />

      <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter quotes by status">
        {filterChip("All", "")}
        {statuses.map((s) => filterChip(statusLabel(s), s))}
      </div>

      {quotesQ.isError ? (
        <ErrorState message="We couldn't load corporate quotes." onRetry={() => quotesQ.refetch()} />
      ) : quotesQ.isLoading || !data ? (
        <TableSkeleton rows={8} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<Building2 className="h-6 w-6" />}
          title={status ? `No quotes with status “${statusLabel(status)}”` : "No corporate quotes yet"}
          description={
            status
              ? "Try another status or clear the filter."
              : "Enquiries submitted from the corporate/bulk-order form will appear here."
          }
          action={
            status ? (
              <Button variant="outline" onClick={() => pickStatus("")}>
                Clear filter
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1020px] text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="w-10 px-3 py-3">
                    <span className="sr-only">Expand</span>
                  </th>
                  <th className="px-4 py-3">Company / contact</th>
                  <th className="px-4 py-3">Reach them</th>
                  <th className="px-4 py-3 text-right">Qty</th>
                  <th className="px-4 py-3 text-right">Estimated budget</th>
                  <th className="px-4 py-3 text-right">Quoted amount</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((quote) => {
                  const open = expandedId === quote.id;
                  const company = quote.company_name ?? quote.company ?? "—";
                  return (
                    <Fragment key={quote.id}>
                      <tr className={cn("border-b last:border-b-0 hover:bg-muted/20", open && "bg-muted/20")}>
                        <td className="px-3 py-3">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => toggleRow(quote.id)}
                            aria-expanded={open}
                            aria-controls={`quote-details-${quote.id}`}
                            aria-label={`${open ? "Collapse" : "Expand"} quote for ${company}`}
                          >
                            {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                          </Button>
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-medium">{company}</p>
                          <p className="text-xs text-muted-foreground">{quote.contact_name || "—"}</p>
                        </td>
                        <td className="px-4 py-3">
                          <p className="flex items-center gap-1.5 text-xs">
                            <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                            <a href={`mailto:${quote.email}`} className="break-all hover:underline">
                              {quote.email || "—"}
                            </a>
                          </p>
                          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Phone className="h-3.5 w-3.5" />
                            <a href={`tel:${quote.phone}`} className="hover:underline">
                              {quote.phone || "—"}
                            </a>
                          </p>
                        </td>
                        <td className="px-4 py-3 text-right font-medium">{quote.quantity.toLocaleString("en-IN")}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          {quote.estimated_budget ? formatINR(quote.estimated_budget) : <span className="text-muted-foreground">—</span>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold">
                          {quote.quoted_amount ? formatINR(quote.quoted_amount) : <span className="font-normal text-muted-foreground">Not quoted</span>}
                        </td>
                        <td className="px-4 py-3">
                          <QuoteBadge status={quote.status} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">
                          {quote.created_at
                            ? new Date(quote.created_at).toLocaleDateString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })
                            : "—"}
                        </td>
                      </tr>

                      {open && (
                        <tr id={`quote-details-${quote.id}`} className="border-b bg-muted/10 last:border-b-0">
                          <td colSpan={8} className="px-4 py-4 sm:px-6">
                            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <h3 className="text-sm font-semibold">Requirements</h3>
                                  <QuoteBadge status={quote.status} />
                                </div>
                                <p className="mt-2 whitespace-pre-wrap break-words text-sm">
                                  {quote.requirements || "No requirements supplied."}
                                </p>
                                <dl className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                                  <div className="rounded-lg border bg-white px-3 py-2">
                                    <dt className="text-muted-foreground">GSTIN</dt>
                                    <dd className="mt-0.5 font-mono font-medium">{quote.gstin || "Not provided"}</dd>
                                  </div>
                                  <div className="rounded-lg border bg-white px-3 py-2">
                                    <dt className="text-muted-foreground">Quantity requested</dt>
                                    <dd className="mt-0.5 font-medium">{quote.quantity.toLocaleString("en-IN")} units</dd>
                                  </div>
                                  <div className="rounded-lg border bg-white px-3 py-2">
                                    <dt className="text-muted-foreground">Estimated budget</dt>
                                    <dd className="mt-0.5 font-medium">
                                      {quote.estimated_budget ? formatINR(quote.estimated_budget) : "Not provided"}
                                    </dd>
                                  </div>
                                  <div className="rounded-lg border bg-white px-3 py-2">
                                    <dt className="text-muted-foreground">Enquiry ID</dt>
                                    <dd className="mt-0.5 truncate font-mono font-medium">{quote.id}</dd>
                                  </div>
                                </dl>
                              </div>

                              <div className="rounded-xl border bg-white p-4">
                                <QuoteEditor quote={quote} statuses={statuses} onSaved={refetchList} />
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && data.items.length > 0 && pages <= 1 && (
        <p className="mt-4 text-sm text-muted-foreground">
          {data.total} quote{data.total === 1 ? "" : "s"}
        </p>
      )}
      {data && (
        <Pagination
          page={page}
          pages={pages}
          total={data.total}
          onPageChange={(nextPage) => {
            setPage(nextPage);
            setExpandedId(null);
          }}
        />
      )}
    </div>
  );
}
