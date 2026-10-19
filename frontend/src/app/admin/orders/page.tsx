"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, ChevronLeft, ChevronRight, ClipboardList, Loader2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminPageHeader, EmptyState, ErrorState, StatusBadge, TableSkeleton } from "../components";

/** Mirrors backend app/models/enums.py :: OrderStatus */
const ORDER_STATUSES = [
  "placed",
  "payment_confirmed",
  "prescription_pending",
  "confirmed",
  "processing",
  "packed",
  "ready_for_pickup",
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "delivery_failed",
  "return_requested",
  "returned",
  "cancelled",
] as const;

const PAGE_SIZE = 10;

const DELIVERY_VARIANT: Record<string, "info" | "secondary" | "warning"> = {
  standard: "secondary",
  express: "info",
  same_day: "warning",
};

export default function AdminOrdersPage() {
  const [status, setStatus] = useState<string>("");
  const [page, setPage] = useState(1);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "orders", status, page],
    queryFn: () => api.adminOrders({ status: status || undefined, page, page_size: PAGE_SIZE }),
  });

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  const changeStatus = async (orderId: string, orderNumber: string, nextStatus: string, current: string) => {
    if (nextStatus === current) return;
    const ok = window.confirm(
      `Change order ${orderNumber} from "${current.replace(/_/g, " ")}" to "${nextStatus.replace(/_/g, " ")}"?`
    );
    if (!ok) return; // controlled select reverts automatically
    setUpdatingId(orderId);
    try {
      await api.adminUpdateOrderStatus(orderId, { status: nextStatus });
      toast(`Order ${orderNumber} is now ${nextStatus.replace(/_/g, " ")}.`, "success");
      await qc.invalidateQueries({ queryKey: ["admin", "orders"] });
      qc.invalidateQueries({ queryKey: ["admin", "dashboard"] });
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : "Could not update the order status.";
      toast(msg, "error");
      refetch();
    } finally {
      setUpdatingId(null);
    }
  };

  const filterChip = (label: string, value: string, count?: number) => (
    <button
      key={value || "all"}
      onClick={() => {
        setStatus(value);
        setPage(1);
      }}
      aria-pressed={(status || "") === value}
      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
        (status || "") === value
          ? "border-brand-600 bg-brand-600 text-white"
          : "border-border bg-white text-muted-foreground hover:border-brand-400 hover:text-brand-700"
      }`}
    >
      {label}
      {count !== undefined && <span className="ml-1 opacity-70">({count})</span>}
    </button>
  );

  return (
    <div>
      <AdminPageHeader
        title="Orders"
        subtitle="All store orders, newest first. Status changes are written to the order history."
        action={
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Refresh
          </Button>
        }
      />

      {/* Status filter chips */}
      <div className="mb-4 flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter by status">
        {filterChip("All", "")}
        {ORDER_STATUSES.map((s) => filterChip(s.replace(/_/g, " "), s))}
      </div>

      {isError ? (
        <ErrorState message="We couldn't load orders." onRetry={() => refetch()} />
      ) : isLoading || !data ? (
        <TableSkeleton rows={8} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" />}
          title={status ? `No orders with status “${status.replace(/_/g, " ")}”` : "No orders yet"}
          description={status ? "Try another status or clear the filter." : "Orders placed on the store will appear here."}
          action={
            status ? (
              <Button variant="outline" onClick={() => setStatus("")}>
                Clear filter
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Placed</th>
                  <th className="px-4 py-3">Total</th>
                  <th className="px-4 py-3">Delivery</th>
                  <th className="px-4 py-3">Tracking</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Update</th>
                  <th className="px-4 py-3 text-right">Manage</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((o) => (
                  <tr key={o.id} className="border-b last:border-b-0 hover:bg-muted/20">
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/orders/${o.id}`}
                        className="font-medium text-brand-700 underline-offset-4 hover:underline"
                      >
                        {o.order_number}
                      </Link>
                      <p className="font-mono text-[11px] text-muted-foreground">{o.id.slice(0, 8)}…</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                      {new Date(o.created_at).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold">{formatINR(o.total)}</td>
                    <td className="px-4 py-3">
                      <Badge variant={DELIVERY_VARIANT[o.delivery_method] ?? "outline"} className="capitalize">
                        {o.delivery_method.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {o.courier ? (
                        <>
                          <span className="block font-medium text-foreground">{o.courier}</span>
                          <span className="font-mono">{o.awb || "AWB pending"}</span>
                        </>
                      ) : (
                        "Not shipped"
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <select
                          value={o.status}
                          disabled={updatingId === o.id}
                          onChange={(e) => changeStatus(o.id, o.order_number, e.target.value, o.status)}
                          aria-label={`Update status for order ${o.order_number}`}
                          className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                        >
                          {ORDER_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s.replace(/_/g, " ")}
                            </option>
                          ))}
                        </select>
                        {updatingId === o.id && <Loader2 className="h-4 w-4 animate-spin text-brand-600" />}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button asChild variant="ghost" size="sm">
                        <Link href={`/admin/orders/${o.id}`} aria-label={`Manage order ${o.order_number}`}>
                          Manage <ArrowRight className="h-4 w-4" />
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {data && data.items.length > 0 && (
        <div className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
          <p className="text-sm text-muted-foreground">
            {status ? (
              <>
                {data.items.length} matching order{data.items.length === 1 ? "" : "s"} on this page · {data.total} orders
                in total
              </>
            ) : (
              <>
                Showing {(data.page - 1) * data.page_size + 1}–{Math.min(data.page * data.page_size, data.total)} of{" "}
                {data.total} order{data.total === 1 ? "" : "s"}
              </>
            )}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft className="h-4 w-4" /> Prev
            </Button>
            <span className="text-sm text-muted-foreground">
              Page {page} of {pages}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pages}
              onClick={() => setPage((p) => Math.min(pages, p + 1))}
            >
              Next <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
