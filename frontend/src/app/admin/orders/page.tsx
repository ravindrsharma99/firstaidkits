"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Download,
  Loader2,
  Search,
  Truck,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminOrderRow } from "@/lib/types";
import { cn, formatINR } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  StatusBadge,
  TableSkeleton,
  inlineErrorClass,
  labelClass,
  selectClass,
  statusLabel,
  textareaClass,
} from "../components";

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

/** Payment statuses surfaced by the order desk (subset of the backend enum). */
const PAYMENT_STATUSES = [
  { value: "created", label: "Created" },
  { value: "captured", label: "Captured" },
  { value: "partially_refunded", label: "Partially refunded" },
  { value: "refunded", label: "Refunded" },
  { value: "failed", label: "Failed" },
] as const;

function csvDateStamp(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}${month}${day}`;
}

const DELIVERY_VARIANT: Record<string, "info" | "secondary" | "warning"> = {
  standard: "secondary",
  express: "info",
  same_day: "warning",
};

const DELIVERY_STATUSES = new Set(["shipped", "out_for_delivery"]);

function Dialog({
  title,
  description,
  onClose,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4 py-10"
      role="presentation"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-lg rounded-xl border bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b p-4">
          <div>
            <h2 className="font-semibold">{title}</h2>
            {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export default function AdminOrdersPage() {
  const [status, setStatus] = useState<string>("");
  const [paymentStatus, setPaymentStatus] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [qInput, setQInput] = useState<string>("");
  const [q, setQ] = useState<string>("");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const { toast } = useToast();
  const qc = useQueryClient();

  // assign-delivery-partner dialog (opened when picking shipped / out for delivery)
  const [assign, setAssign] = useState<{ order: AdminOrderRow; status: string } | null>(null);
  const [partner, setPartner] = useState("");
  const [customPartner, setCustomPartner] = useState("");
  const [awb, setAwb] = useState("");
  const [eta, setEta] = useState("");
  const [note, setNote] = useState("");
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);

  // Debounce the free-text search so we don't hit the API on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [qInput]);

  const filtersActive = Boolean(q || status || paymentStatus || fromDate || toDate);

  const clearFilters = () => {
    setStatus("");
    setPaymentStatus("");
    setFromDate("");
    setToDate("");
    setQInput("");
    setQ("");
    setPage(1);
  };

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: [
      "admin",
      "orders",
      { status, q, payment_status: paymentStatus, from_date: fromDate, to_date: toDate, page },
    ],
    queryFn: () =>
      api.adminOrders({
        status: status || undefined,
        q: q || undefined,
        payment_status: paymentStatus || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
  });

  const couriersQ = useQuery({
    queryKey: ["admin", "couriers"],
    queryFn: api.adminCouriers,
    enabled: Boolean(assign),
  });
  const courierOptions = couriersQ.data ?? [];

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

  const exportCsv = async () => {
    setExporting(true);
    try {
      const csv = await api.adminExportOrders({
        status: status || undefined,
        q: qInput.trim() || undefined,
        payment_status: paymentStatus || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      });
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `firstaidpro-orders-${csvDateStamp()}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast("Orders exported as CSV.", "success");
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        toast("Only an admin can export orders.", "error");
      } else {
        toast(e instanceof ApiError ? e.message : "Could not export orders.", "error");
      }
    } finally {
      setExporting(false);
    }
  };

  const applyStatus = async (orderId: string, orderNumber: string, nextStatus: string) => {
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

  const changeStatus = (order: AdminOrderRow, nextStatus: string) => {
    if (nextStatus === order.status) return;
    if (DELIVERY_STATUSES.has(nextStatus)) {
      // Shipment-ish statuses ask for a partner + tracking id first. The select is
      // controlled by the row's status, so it reverts unless the dialog submits.
      setPartner(order.courier || "inhouse");
      setCustomPartner(order.courier || "");
      setAwb(order.awb || "");
      setEta("");
      setNote("");
      setAssignError(null);
      setAssign({ order, status: nextStatus });
      return;
    }
    if (
      !window.confirm(
        `Change order ${order.order_number} from "${order.status.replace(/_/g, " ")}" to "${nextStatus.replace(
          /_/g,
          " "
        )}"?`
      )
    )
      return; // controlled select reverts automatically
    void applyStatus(order.id, order.order_number, nextStatus);
  };

  const submitAssign = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!assign) return;
    const provider = (partner === "__custom" ? customPartner : partner).trim();
    if (!provider) {
      setAssignError("Choose a delivery partner.");
      return;
    }
    if (provider.length > 60) {
      setAssignError("The partner name must be 60 characters or fewer.");
      return;
    }
    const tracking = awb.trim();
    if (tracking.length > 40) {
      setAssignError("The tracking id must be 40 characters or fewer.");
      return;
    }
    setAssignBusy(true);
    setAssignError(null);
    try {
      const result = await api.adminAssignDeliveryPartner(assign.order.id, {
        courier_provider: provider,
        awb: tracking,
        estimated_delivery: eta || null,
        status: assign.status,
        note: note.trim() || undefined,
      });
      toast(
        `Order ${result.order_number} set to ${result.status.replace(/_/g, " ")} via ${
          result.courier_name || result.courier_provider
        }${result.awb ? ` — AWB ${result.awb}` : ""}.`,
        "success"
      );
      setAssign(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "orders"] }),
        qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
      ]);
    } catch (err) {
      setAssignError(err instanceof ApiError ? err.message : "Could not assign the delivery partner.");
    } finally {
      setAssignBusy(false);
    }
  };

  const updateStatusWithoutTracking = async () => {
    if (!assign) return;
    setAssignBusy(true);
    setAssignError(null);
    try {
      await api.adminUpdateOrderStatus(assign.order.id, { status: assign.status });
      toast(
        `Order ${assign.order.order_number} is now ${assign.status.replace(/_/g, " ")}.`,
        "success"
      );
      setAssign(null);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "orders"] }),
        qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
      ]);
    } catch (err) {
      setAssignError(err instanceof ApiError ? err.message : "Could not update the order status.");
    } finally {
      setAssignBusy(false);
    }
  };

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

      {/* Filter bar */}
      <div className="mb-4 rounded-xl border bg-white p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full min-w-[220px] flex-1 sm:max-w-sm">
            <label htmlFor="order-search" className={labelClass}>
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="order-search"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder="Order no., AWB, email or phone…"
                className="pl-9 pr-9"
              />
              {qInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQInput("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div className="w-full sm:w-44">
            <label htmlFor="order-status" className={labelClass}>
              Status
            </label>
            <select
              id="order-status"
              className={selectClass}
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All statuses</option>
              {ORDER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </div>

          <div className="w-full sm:w-44">
            <label htmlFor="order-payment-status" className={labelClass}>
              Payment
            </label>
            <select
              id="order-payment-status"
              className={selectClass}
              value={paymentStatus}
              onChange={(e) => {
                setPaymentStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All</option>
              {PAYMENT_STATUSES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="w-full sm:w-36">
            <label htmlFor="order-from-date" className={labelClass}>
              From
            </label>
            <Input
              id="order-from-date"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="w-full sm:w-36">
            <label htmlFor="order-to-date" className={labelClass}>
              To
            </label>
            <Input
              id="order-to-date"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            {filtersActive && (
              <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exportCsv}
              disabled={exporting}
              className="ml-auto sm:ml-0"
            >
              {exporting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Export CSV
            </Button>
          </div>
        </div>
      </div>

      {isError ? (
        <ErrorState message="We couldn't load orders." onRetry={() => refetch()} />
      ) : isLoading || !data ? (
        <TableSkeleton rows={8} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<ClipboardList className="h-6 w-6" />}
          title={filtersActive ? "No orders match your filters" : "No orders yet"}
          description={
            filtersActive
              ? "Try a different search, status, payment status or date range."
              : "Orders placed on the store will appear here."
          }
          action={
            filtersActive ? (
              <Button variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1080px] text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Placed</th>
                  <th className="px-4 py-3">Total</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Delivery</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Payment</th>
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
                    <td className="px-4 py-3">
                      <div className="max-w-[200px]">
                        <p className="truncate font-medium" title={o.customer_name ?? undefined}>
                          {o.customer_name || "—"}
                        </p>
                        <p
                          className="truncate text-xs text-muted-foreground"
                          title={o.customer_email ?? undefined}
                        >
                          {o.customer_email || "—"}
                        </p>
                      </div>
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
                    <td className="whitespace-nowrap px-4 py-3">
                      <p className="font-semibold">{formatINR(o.total)}</p>
                      <p className="text-[11px] text-muted-foreground">
                        {o.item_count} item{o.item_count === 1 ? "" : "s"}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={DELIVERY_VARIANT[o.delivery_method] ?? "outline"} className="capitalize">
                        {o.delivery_method.replace(/_/g, " ")}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      {o.courier || o.awb ? (
                        <div className="max-w-[140px]">
                          <p
                            className="truncate font-mono text-xs font-medium"
                            title={o.courier || undefined}
                          >
                            {o.courier || "—"}
                          </p>
                          <p
                            className="truncate font-mono text-[11px] text-muted-foreground"
                            title={o.awb || undefined}
                          >
                            {o.awb || "—"}
                          </p>
                        </div>
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="px-4 py-3">
                      {o.payment_status ? (
                        <StatusBadge status={o.payment_status} />
                      ) : (
                        <span className="text-sm text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <select
                          value={o.status}
                          disabled={updatingId === o.id}
                          onChange={(e) => changeStatus(o, e.target.value)}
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
            {filtersActive ? (
              <>
                Showing {(data.page - 1) * data.page_size + 1}–
                {Math.min(data.page * data.page_size, data.total)} of {data.total} matching order
                {data.total === 1 ? "" : "s"}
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

      {/* ------------------------------------------- assign delivery dialog */}
      {assign && (
        <Dialog
          title={`Mark ${assign.order.order_number} as ${statusLabel(assign.status)}`}
          description="Attach a delivery partner and tracking id before the order moves to this status."
          onClose={() => {
            if (!assignBusy) setAssign(null);
          }}
        >
          <form onSubmit={submitAssign} className="space-y-4" noValidate>
            {assignError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{assignError}</span>
              </p>
            )}

            <div className="flex items-center gap-2 text-sm">
              <span className="text-muted-foreground">New status</span>
              <StatusBadge status={assign.status} />
            </div>

            <div>
              <label htmlFor="list-delivery-partner" className={labelClass}>
                Delivery partner
              </label>
              <select
                id="list-delivery-partner"
                className={selectClass}
                value={partner}
                onChange={(e) => setPartner(e.target.value)}
                disabled={assignBusy}
              >
                {courierOptions.map((courier) => (
                  <option key={courier.code} value={courier.code}>
                    {courier.name} ({courier.code}){!courier.enabled ? " — disabled" : ""}
                  </option>
                ))}
                {partner &&
                  partner !== "__custom" &&
                  !courierOptions.some((courier) => courier.code === partner) && (
                    <option value={partner}>{partner} (current)</option>
                  )}
                <option value="__custom">Other / custom partner…</option>
              </select>
              {couriersQ.isLoading && (
                <p className="mt-1 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" /> Loading courier providers…
                </p>
              )}
              {couriersQ.isError && (
                <p className="mt-1 text-[11px] text-alert-600">
                  Could not load the courier list — you can still type a custom partner below.
                </p>
              )}
            </div>

            {partner === "__custom" && (
              <div>
                <label htmlFor="list-delivery-custom" className={labelClass}>
                  Partner name <span className="text-alert-600">*</span>
                </label>
                <Input
                  id="list-delivery-custom"
                  value={customPartner}
                  onChange={(e) => setCustomPartner(e.target.value)}
                  placeholder="e.g. City courier"
                  maxLength={60}
                  disabled={assignBusy}
                />
              </div>
            )}

            <div>
              <label htmlFor="list-delivery-awb" className={labelClass}>
                Tracking id / AWB
              </label>
              <Input
                id="list-delivery-awb"
                className="font-mono"
                value={awb}
                onChange={(e) => setAwb(e.target.value)}
                placeholder="e.g. 1234567890"
                maxLength={40}
                disabled={assignBusy}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Leave blank for in-house delivery. Up to 40 characters.
              </p>
            </div>

            <div>
              <label htmlFor="list-delivery-eta" className={labelClass}>
                Estimated delivery
              </label>
              <Input
                id="list-delivery-eta"
                type="date"
                value={eta}
                onChange={(e) => setEta(e.target.value)}
                disabled={assignBusy}
              />
            </div>

            <div>
              <label htmlFor="list-delivery-note" className={labelClass}>
                Note
              </label>
              <textarea
                id="list-delivery-note"
                className={textareaClass}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional note for the status history"
                disabled={assignBusy}
              />
            </div>

            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" disabled={assignBusy}>
                {assignBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Truck className="h-4 w-4" />
                )}
                {assignBusy ? "Saving…" : `Assign & mark ${statusLabel(assign.status)}`}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={updateStatusWithoutTracking}
                disabled={assignBusy}
              >
                Update status without tracking
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAssign(null)} disabled={assignBusy}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
