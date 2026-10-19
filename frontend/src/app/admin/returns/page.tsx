"use client";

// /admin/returns — the RMA (returns) queue. Returns are raised against a single
// order line, so a row identifies both the return and the order it belongs to.

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, RotateCcw } from "lucide-react";
import { api } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  Pagination,
  StatusBadge,
  TableSkeleton,
  labelClass,
} from "../components";

/** Mirrors backend app/models/enums.py :: ReturnStatus, in workflow order. */
const RETURN_STATUSES = [
  "requested",
  "approved",
  "pickup_scheduled",
  "in_transit",
  "received",
  "refunded",
  "rejected",
] as const;

const PAGE_SIZE = 20;

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminReturnsPage() {
  const router = useRouter();

  const [status, setStatus] = useState("");
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "returns", { status, q, page }],
    queryFn: () =>
      api.adminReturns({
        status: status || undefined,
        q: q || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
  });

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  const applySearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPage(1);
    setQ(qInput.trim());
  };

  const clearSearch = () => {
    setQInput("");
    setQ("");
    setPage(1);
  };

  const filterChip = (label: string, value: string) => (
    <button
      key={value || "all"}
      type="button"
      onClick={() => {
        setStatus(value);
        setPage(1);
      }}
      aria-pressed={status === value}
      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
        status === value
          ? "border-brand-600 bg-brand-600 text-white"
          : "border-border bg-white text-muted-foreground hover:border-brand-400 hover:text-brand-700"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div>
      <AdminPageHeader
        title="Returns"
        subtitle="Returns are per order line — approve, receive and refund each RMA individually."
        action={
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      {/* Status filter chips */}
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter by return status">
        {filterChip("All", "")}
        {RETURN_STATUSES.map((s) => filterChip(s.replace(/_/g, " "), s))}
      </div>

      {/* Search */}
      <form
        onSubmit={applySearch}
        className="mb-4 flex flex-col gap-3 rounded-xl border bg-white p-4 sm:flex-row sm:items-end"
      >
        <div className="w-full sm:max-w-sm">
          <label htmlFor="return-search" className={labelClass}>
            Search
          </label>
          <Input
            id="return-search"
            placeholder="Return #, order # or customer email…"
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
          />
        </div>
        <div className="flex items-end gap-2">
          <Button type="submit" variant="outline">
            Search
          </Button>
          {(q || qInput) && (
            <Button type="button" variant="ghost" onClick={clearSearch}>
              Clear
            </Button>
          )}
        </div>
      </form>

      {isError ? (
        <ErrorState message="We couldn't load returns." onRetry={() => refetch()} />
      ) : isLoading || !data ? (
        <TableSkeleton rows={8} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<RotateCcw className="h-6 w-6" />}
          title={
            status
              ? `No returns with status “${status.replace(/_/g, " ")}”`
              : q
                ? `No returns matching “${q}”`
                : "No returns yet"
          }
          description={
            status || q
              ? "Try another filter or clear the search."
              : "Raise a return from an order's workspace to start an RMA."
          }
          action={
            status || q ? (
              <Button
                variant="outline"
                onClick={() => {
                  setStatus("");
                  clearSearch();
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button asChild variant="outline">
                <Link href="/admin/orders">Go to orders</Link>
              </Button>
            )
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Return</th>
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Product × qty</th>
                  <th className="px-4 py-3 text-right">Refund</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Raised</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => router.push(`/admin/returns/${r.id}`)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") router.push(`/admin/returns/${r.id}`);
                    }}
                    tabIndex={0}
                    aria-label={`Open return ${r.return_number}`}
                    className="cursor-pointer border-b last:border-b-0 hover:bg-muted/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/returns/${r.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-mono font-medium text-brand-700 underline-offset-4 hover:underline"
                      >
                        {r.return_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/orders/${r.order_id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-brand-700 underline-offset-4 hover:underline"
                      >
                        {r.order_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block font-medium">{r.customer_name || "Guest"}</span>
                      {r.customer_email && (
                        <span className="block text-xs text-muted-foreground">{r.customer_email}</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="block">{r.product_name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {r.sku ? <span className="font-mono">{r.sku}</span> : "—"} · × {r.quantity}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold">
                      {r.refund_amount != null ? formatINR(r.refund_amount) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={r.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                      {formatDateTime(r.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {data && data.items.length > 0 && (
        <Pagination page={page} pages={pages} total={data.total} onPageChange={setPage} />
      )}
    </div>
  );
}
