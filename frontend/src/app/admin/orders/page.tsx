"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Loader2,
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
  const [page, setPage] = useState(1);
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

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "orders", status, page],
    queryFn: () => api.adminOrders({ status: status || undefined, page, page_size: PAGE_SIZE }),
  });

  const couriersQ = useQuery({
    queryKey: ["admin", "couriers"],
    queryFn: api.adminCouriers,
    enabled: Boolean(assign),
  });
  const courierOptions = couriersQ.data ?? [];

  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE));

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
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Delivery</th>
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
