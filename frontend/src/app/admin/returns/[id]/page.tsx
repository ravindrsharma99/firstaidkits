"use client";

// /admin/returns/[id] — a single RMA workspace: the returned item, the return
// shipment and its tracking, the refund, and the approve / reject / receive /
// refund workflow. Returns are always raised against one order line.

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CalendarClock,
  ClipboardList,
  ExternalLink,
  Loader2,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  Truck,
  User,
  Wallet,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminRefundSummary, ReturnDetail, ReturnShipment } from "@/lib/types";
import { cn, formatINR } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  EmptyState,
  ErrorState,
  StatusBadge,
  inlineErrorClass,
  labelClass,
  selectClass,
  statusLabel,
  textareaClass,
} from "../../components";

const PAGE_KEY = ["admin", "return"] as const;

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

function money(value: string | null | undefined): string {
  return value == null || value === "" ? "—" : formatINR(value);
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

function SectionCard({
  title,
  icon,
  action,
  children,
  className,
}: {
  title: string;
  icon: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-xl border bg-white", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <span className="text-brand-600">{icon}</span>
          {title}
        </h2>
        {action}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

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
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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

const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

export default function AdminReturnWorkspacePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";

  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [...PAGE_KEY, id],
    queryFn: () => api.adminReturn(id),
    enabled: Boolean(id),
  });

  // shipment action busy key
  const [busy, setBusy] = useState<string | null>(null);

  // approve dialog
  const [approveOpen, setApproveOpen] = useState(false);
  const [approveResolution, setApproveResolution] = useState<"refund" | "replace">("refund");
  const [approveNote, setApproveNote] = useState("");
  const [approveBook, setApproveBook] = useState(false);
  const [approveProvider, setApproveProvider] = useState("");
  const [approveError, setApproveError] = useState<string | null>(null);
  const [approveBusy, setApproveBusy] = useState(false);

  // reject dialog
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);
  const [rejectBusy, setRejectBusy] = useState(false);

  // receive dialog
  const [receiveOpen, setReceiveOpen] = useState(false);
  const [receiveRestock, setReceiveRestock] = useState(true);
  const [receiveError, setReceiveError] = useState<string | null>(null);
  const [receiveBusy, setReceiveBusy] = useState(false);

  // refund dialog
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundManual, setRefundManual] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundSummary, setRefundSummary] = useState<AdminRefundSummary | null>(null);

  const couriersQ = useQuery({
    queryKey: ["admin", "couriers"],
    queryFn: api.adminCouriers,
    enabled: approveOpen,
  });
  const enabledCouriers = (couriersQ.data ?? []).filter((c) => c.enabled);
  const effectiveProvider = approveProvider || enabledCouriers[0]?.code || "";
  const couriersMock = enabledCouriers.some((c) => c.mock_mode);

  // The order workspace money is the source of truth for paid / refunded /
  // refundable — fetched only while the refund dialog is open.
  const orderMoneyQ = useQuery({
    queryKey: ["admin", "order", data?.order_id ?? ""],
    queryFn: () => api.adminOrderDetail(data?.order_id as string),
    enabled: refundOpen && Boolean(data?.order_id),
  });
  const refundMoney = refundSummary ?? orderMoneyQ.data?.money ?? null;

  const refreshAll = async (detail?: ReturnDetail) => {
    const orderId = detail?.order_id ?? data?.order_id;
    await Promise.all([
      refetch(),
      qc.invalidateQueries({ queryKey: ["admin", "returns"] }),
      qc.invalidateQueries({ queryKey: ["admin", "orders"] }),
      qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
      orderId ? qc.invalidateQueries({ queryKey: ["admin", "order", orderId] }) : Promise.resolve(),
    ]);
  };

  const openApprove = () => {
    setApproveResolution((data?.resolution as "refund" | "replace") ?? "refund");
    setApproveNote("");
    setApproveBook(false);
    setApproveProvider("");
    setApproveError(null);
    setApproveOpen(true);
  };

  const submitApprove = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (approveBook && !effectiveProvider) {
      setApproveError("No courier providers are enabled. Turn one on in Admin → Delivery first.");
      return;
    }
    setApproveBusy(true);
    setApproveError(null);
    try {
      const result = await api.adminApproveReturn(id, {
        resolution: approveResolution,
        note: approveNote.trim() || undefined,
        book_shipment: approveBook,
        provider_code: approveBook ? effectiveProvider : undefined,
      });
      toast(
        `Return ${result.return_number} approved${
          result.status === "pickup_scheduled" ? " — return pickup booked" : ""
        }.`,
        "success"
      );
      setApproveOpen(false);
      await refreshAll(result);
    } catch (err) {
      setApproveError(errorMessage(err, "Could not approve the return."));
    } finally {
      setApproveBusy(false);
    }
  };

  const openReject = () => {
    setRejectReason("");
    setRejectError(null);
    setRejectOpen(true);
  };

  const submitReject = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const reason = rejectReason.trim();
    if (reason.length < 3) {
      setRejectError("Give a reason for the rejection (at least 3 characters).");
      return;
    }
    setRejectBusy(true);
    setRejectError(null);
    try {
      const result = await api.adminRejectReturn(id, { reason });
      toast(`Return ${result.return_number} rejected.`, "success");
      setRejectOpen(false);
      await refreshAll(result);
    } catch (err) {
      setRejectError(errorMessage(err, "Could not reject the return."));
    } finally {
      setRejectBusy(false);
    }
  };

  const openReceive = () => {
    setReceiveRestock(true);
    setReceiveError(null);
    setReceiveOpen(true);
  };

  const submitReceive = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setReceiveBusy(true);
    setReceiveError(null);
    try {
      const result = await api.adminReceiveReturn(id, { restock: receiveRestock });
      toast(
        `Return ${result.return_number} marked received${receiveRestock ? " and restocked" : ""}.`,
        "success"
      );
      setReceiveOpen(false);
      await refreshAll(result);
    } catch (err) {
      setReceiveError(errorMessage(err, "Could not mark the return received."));
    } finally {
      setReceiveBusy(false);
    }
  };

  const openRefund = () => {
    setRefundAmount(data?.refund_amount ?? "");
    setRefundManual(false);
    setRefundError(null);
    setRefundOpen(true);
  };

  const submitRefund = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const amount = refundAmount.trim();
    if (amount !== "" && !AMOUNT_RE.test(amount)) {
      setRefundError("Enter a valid amount, e.g. 250 or 250.50.");
      return;
    }
    if (amount !== "" && Number(amount) <= 0) {
      setRefundError("Refund amount must be greater than zero.");
      return;
    }
    if (amount !== "" && refundMoney && Number(amount) > Number(refundMoney.refundable)) {
      setRefundError(
        `Refund amount cannot exceed the refundable balance of ${formatINR(refundMoney.refundable)}.`
      );
      return;
    }
    setRefundBusy(true);
    setRefundError(null);
    try {
      const result = await api.adminRefundReturn(id, {
        amount: amount || undefined,
        manual: refundManual,
      });
      toast(
        `Refund of ${money(result.refund?.amount ?? amount)} issued${
          result.refund?.is_mock ? " (mock)" : ""
        }.`,
        "success"
      );
      setRefundSummary(result.refund_summary ?? null);
      setRefundOpen(false);
      await refreshAll(result);
    } catch (err) {
      setRefundError(errorMessage(err, "Could not issue the refund."));
    } finally {
      setRefundBusy(false);
    }
  };

  const runShipmentAction = async <T,>(
    key: string,
    action: () => Promise<T>,
    success: string | ((result: T) => string)
  ) => {
    setBusy(key);
    try {
      const result = await action();
      toast(typeof success === "function" ? success(result) : success, "success");
      await refreshAll();
    } catch (err) {
      toast(errorMessage(err, "The shipment action failed."), "error");
    } finally {
      setBusy(null);
    }
  };

  const schedulePickup = (shipmentId: string) =>
    runShipmentAction(`${shipmentId}:pickup`, () => api.adminSchedulePickup(shipmentId), "Pickup scheduled.");

  const refreshTracking = (shipmentId: string) =>
    runShipmentAction(
      `${shipmentId}:tracking`,
      () => api.adminRefreshTracking(shipmentId),
      (result) => `Tracking refreshed — ${result.added} new event${result.added === 1 ? "" : "s"}.`
    );

  const cancelShipment = async (shipment: ReturnShipment) => {
    if (
      !window.confirm(
        `Cancel the return shipment with AWB ${shipment.awb || "(pending)"}? The courier will be asked to cancel it.`
      )
    )
      return;
    await runShipmentAction(
      `${shipment.id}:cancel`,
      () => api.adminCancelShipment(shipment.id),
      "Return shipment cancelled."
    );
  };

  if (!id) {
    return <ErrorState message="This return link is invalid." onRetry={() => window.location.reload()} />;
  }

  if (isError) {
    const notFound = error instanceof ApiError && error.status === 404;
    if (notFound) {
      return (
        <div className="rounded-xl border bg-white p-10 text-center">
          <RotateCcw className="mx-auto h-10 w-10 text-muted-foreground" />
          <p className="mt-3 text-lg font-semibold">Return not found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            It may have been deleted, or the link is wrong.
          </p>
          <Button asChild className="mt-5" variant="outline">
            <Link href="/admin/returns">
              <ArrowLeft className="h-4 w-4" /> Back to returns
            </Link>
          </Button>
        </div>
      );
    }
    return <ErrorState message="We couldn't load this return." onRetry={() => refetch()} />;
  }

  if (isLoading || !data) {
    return (
      <div aria-busy="true" aria-label="Loading return">
        <div className="mb-5 h-28 rounded-xl skeleton" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="h-64 rounded-xl skeleton" />
            <div className="h-48 rounded-xl skeleton" />
          </div>
          <div className="space-y-4">
            <div className="h-48 rounded-xl skeleton" />
            <div className="h-40 rounded-xl skeleton" />
          </div>
        </div>
      </div>
    );
  }

  const allowed = data.allowed_actions;
  const shipment = data.shipment;
  const hasActions = allowed.can_approve || allowed.can_reject || allowed.can_receive || allowed.can_refund;

  const timeline = [
    { label: "Requested", at: data.created_at },
    { label: "Approved", at: data.approved_at },
    { label: "Received", at: data.received_at },
    { label: "Processed", at: data.processed_at },
  ].filter((entry) => Boolean(entry.at));

  return (
    <div>
      {/* Sticky workspace header */}
      <div className="sticky top-[92px] z-20 mb-5 rounded-xl border bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
        <Link
          href="/admin/returns"
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All returns
        </Link>
        <div className="mt-2 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-mono text-2xl font-bold">{data.return_number}</h1>
              <StatusBadge status={data.status} />
              <Badge variant={data.resolution === "replace" ? "info" : "secondary"}>
                {data.resolution === "replace" ? "Replacement" : "Refund"}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Raised {formatDateTime(data.created_at)} · Order{" "}
              <Link
                href={`/admin/orders/${data.order_id}`}
                className="font-medium text-brand-700 underline-offset-4 hover:underline"
              >
                {data.order_number}
              </Link>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {allowed.can_approve && (
              <Button size="sm" onClick={openApprove} disabled={approveBusy}>
                <Package className="h-4 w-4" /> Approve
              </Button>
            )}
            {allowed.can_receive && (
              <Button size="sm" onClick={openReceive} disabled={receiveBusy}>
                <Truck className="h-4 w-4" /> Receive
              </Button>
            )}
            {allowed.can_refund && (
              <Button size="sm" onClick={openRefund} disabled={refundBusy}>
                <Wallet className="h-4 w-4" /> Refund
              </Button>
            )}
            {allowed.can_reject && (
              <Button
                variant="outline"
                size="sm"
                onClick={openReject}
                disabled={rejectBusy}
                className="border-alert-500/40 text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
              >
                <Ban className="h-4 w-4" /> Reject
              </Button>
            )}
            {!hasActions && <Badge variant="outline">No actions available</Badge>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* ------------------------------------------------------------ main */}
        <div className="space-y-4 lg:col-span-2">
          <SectionCard title="Returned item" icon={<Package className="h-4 w-4" />}>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-medium">{data.item.product_name}</p>
                <p className="font-mono text-[11px] text-muted-foreground">{data.item.sku || "—"}</p>
              </div>
              <p className="text-right">
                <span className="block text-xs uppercase tracking-wide text-muted-foreground">
                  Refund value
                </span>
                <span className="block font-semibold">{money(data.refund_amount)}</span>
              </p>
            </div>

            <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="rounded-lg bg-muted/40 p-3">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Ordered</dt>
                <dd className="mt-0.5 font-semibold">{data.item.ordered_quantity ?? "—"}</dd>
              </div>
              <div className="rounded-lg bg-muted/40 p-3">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Returning</dt>
                <dd className="mt-0.5 font-semibold">{data.quantity}</dd>
              </div>
              <div className="rounded-lg bg-muted/40 p-3">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Unit price</dt>
                <dd className="mt-0.5 font-semibold">{money(data.item.unit_price)}</dd>
              </div>
            </dl>

            <div className="mt-4 border-t pt-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Reason</p>
              <p className="mt-1 text-sm">{data.reason || "—"}</p>
            </div>

            {data.admin_note && (
              <div className="mt-4 border-t pt-3">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Admin note
                </p>
                <p className="mt-1 text-sm">{data.admin_note}</p>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Return shipment"
            icon={<Truck className="h-4 w-4" />}
            action={shipment?.is_mock ? <Badge variant="warning">Mock courier</Badge> : undefined}
          >
            {!shipment ? (
              <EmptyState
                icon={<Truck className="h-6 w-6" />}
                title="No return pickup booked"
                description={
                  allowed.can_approve
                    ? "Approve this return and tick “Book return pickup” to collect the item from the customer."
                    : "A return pickup was not booked for this RMA."
                }
                action={
                  allowed.can_approve ? (
                    <Button size="sm" onClick={openApprove}>
                      <Package className="h-4 w-4" /> Approve & book
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              (() => {
                const pickupBusy = busy === `${shipment.id}:pickup`;
                const trackingBusy = busy === `${shipment.id}:tracking`;
                const cancelBusy = busy === `${shipment.id}:cancel`;
                const anyBusy = Boolean(busy);
                const canPickup = shipment.status === "created" || shipment.status === "booked";
                const canTrack = Boolean(shipment.awb) && shipment.status !== "cancelled";
                const canCancel = shipment.status !== "cancelled" && shipment.status !== "delivered";
                return (
                  <article className="rounded-lg border bg-muted/20 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="flex flex-wrap items-center gap-2 font-medium">
                          {shipment.courier_name || "Courier"}
                          {shipment.is_mock && <Badge variant="warning">Mock</Badge>}
                          <Badge variant="secondary">Return</Badge>
                        </p>
                        <p className="mt-1 font-mono text-sm">AWB {shipment.awb || "pending"}</p>
                      </div>
                      <StatusBadge status={shipment.status} />
                    </div>

                    <p className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <MapPin className="h-3.5 w-3.5" /> Pickup from the customer back to the warehouse
                    </p>

                    <div className="mt-3 flex flex-wrap gap-2">
                      {canPickup && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => schedulePickup(shipment.id)}
                          disabled={anyBusy}
                        >
                          {pickupBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CalendarClock className="h-4 w-4" />
                          )}
                          Schedule pickup
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => refreshTracking(shipment.id)}
                        disabled={anyBusy || !canTrack}
                      >
                        {trackingBusy ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <RefreshCw className="h-4 w-4" />
                        )}
                        Refresh tracking
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => cancelShipment(shipment)}
                        disabled={anyBusy || !canCancel}
                        className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                      >
                        {cancelBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                        Cancel shipment
                      </Button>
                    </div>
                  </article>
                );
              })()
            )}
          </SectionCard>
        </div>

        {/* ------------------------------------------------------------ side */}
        <div className="space-y-4">
          <SectionCard title="Order" icon={<ClipboardList className="h-4 w-4" />}>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/admin/orders/${data.order_id}`}
                className="font-medium text-brand-700 underline-offset-4 hover:underline"
              >
                {data.order_number}
              </Link>
              <StatusBadge status={data.order_status} />
            </div>
            <dl className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Order total</dt>
                <dd className="font-semibold">{formatINR(data.order_total)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Order placed</dt>
                <dd>{formatDateTime(data.order_created_at)}</dd>
              </div>
            </dl>
            <Button asChild variant="outline" size="sm" className="mt-4">
              <Link href={`/admin/orders/${data.order_id}`}>
                Open order workspace <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </SectionCard>

          <SectionCard title="Customer" icon={<User className="h-4 w-4" />}>
            <p className="font-medium">{data.customer.name || "Guest customer"}</p>
            {data.customer.email && (
              <p className="text-sm text-muted-foreground">{data.customer.email}</p>
            )}
            {data.customer.phone && <p className="text-sm text-muted-foreground">{data.customer.phone}</p>}
            {!data.customer.email && !data.customer.phone && (
              <p className="text-sm text-muted-foreground">No contact details on file.</p>
            )}
          </SectionCard>

          <SectionCard title="Timeline" icon={<CalendarClock className="h-4 w-4" />}>
            <ol className="space-y-4">
              {timeline.map((entry, index) => (
                <li key={entry.label} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" />
                    {index < timeline.length - 1 && <span className="mt-1 w-px flex-1 bg-border" />}
                  </div>
                  <div className="pb-1">
                    <p className="text-sm font-medium">{entry.label}</p>
                    <p className="text-xs text-muted-foreground">{formatDateTime(entry.at)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </SectionCard>

          <SectionCard title="Refund" icon={<Wallet className="h-4 w-4" />}>
            {data.refund ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-lg font-semibold">{formatINR(data.refund.amount)}</p>
                  <StatusBadge status={data.refund.status} />
                </div>
                <p className="mt-1 text-xs capitalize text-muted-foreground">
                  {data.refund.provider || "payment gateway"}
                </p>
                {data.refund.is_mock && (
                  <Badge variant="warning" className="mt-2">
                    Mock refund
                  </Badge>
                )}
              </div>
            ) : (
              <div>
                <p className="text-sm text-muted-foreground">
                  {allowed.can_refund
                    ? "The item has been received — issue the refund below."
                    : "No refund issued yet."}
                </p>
                <p className="mt-2 text-sm">
                  Expected refund{" "}
                  <span className="font-semibold">{money(data.refund_amount)}</span>
                </p>
                {allowed.can_refund && (
                  <Button size="sm" className="mt-3" onClick={openRefund} disabled={refundBusy}>
                    <Wallet className="h-4 w-4" /> Issue refund
                  </Button>
                )}
              </div>
            )}

            {refundMoney && (
              <dl className="mt-4 grid grid-cols-3 gap-2 border-t pt-3">
                <div className="rounded-lg bg-muted/40 p-2 text-center">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Paid</dt>
                  <dd className="mt-0.5 text-sm font-semibold">{formatINR(refundMoney.paid)}</dd>
                </div>
                <div className="rounded-lg bg-muted/40 p-2 text-center">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Refunded</dt>
                  <dd className="mt-0.5 text-sm font-semibold">{formatINR(refundMoney.refunded)}</dd>
                </div>
                <div className="rounded-lg bg-brand-50 p-2 text-center">
                  <dt className="text-[11px] uppercase tracking-wide text-brand-700">Refundable</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-brand-800">
                    {formatINR(refundMoney.refundable)}
                  </dd>
                </div>
              </dl>
            )}
          </SectionCard>
        </div>
      </div>

      {/* ----------------------------------------------------- approve dialog */}
      {approveOpen && (
        <Dialog
          title="Approve return"
          description={`Approve ${data.return_number} (${statusLabel(data.status)}).`}
          onClose={() => {
            if (!approveBusy) setApproveOpen(false);
          }}
        >
          <form onSubmit={submitApprove} className="space-y-4" noValidate>
            {approveError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{approveError}</span>
              </p>
            )}
            <div>
              <label htmlFor="approve-resolution" className={labelClass}>
                Resolution
              </label>
              <select
                id="approve-resolution"
                className={selectClass}
                value={approveResolution}
                onChange={(e) => setApproveResolution(e.target.value as "refund" | "replace")}
                disabled={approveBusy}
              >
                <option value="refund">Refund the customer</option>
                <option value="replace">Send a replacement</option>
              </select>
            </div>
            <div>
              <label htmlFor="approve-note" className={labelClass}>
                Note
              </label>
              <textarea
                id="approve-note"
                className={textareaClass}
                value={approveNote}
                onChange={(e) => setApproveNote(e.target.value)}
                placeholder="Internal note (optional)"
                disabled={approveBusy}
              />
            </div>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={approveBook}
                onChange={(e) => setApproveBook(e.target.checked)}
                disabled={approveBusy || enabledCouriers.length === 0}
              />
              <span>
                Book return pickup
                <span className="block text-[11px] text-muted-foreground">
                  Books a courier to collect the item from the customer and sets the return to
                  “pickup scheduled”.
                </span>
              </span>
            </label>

            {approveBook && (
              <div className="space-y-2">
                {couriersQ.isLoading ? (
                  <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Loading couriers…
                  </p>
                ) : couriersQ.isError ? (
                  <p className={inlineErrorClass}>Could not load courier providers.</p>
                ) : enabledCouriers.length === 0 ? (
                  <p className={inlineErrorClass}>
                    No courier providers are enabled. Turn one on in Admin → Delivery first.
                  </p>
                ) : (
                  <>
                    <label htmlFor="approve-courier" className={labelClass}>
                      Courier
                    </label>
                    <select
                      id="approve-courier"
                      className={selectClass}
                      value={effectiveProvider}
                      onChange={(e) => setApproveProvider(e.target.value)}
                      disabled={approveBusy}
                    >
                      {enabledCouriers.map((courier) => (
                        <option key={courier.code} value={courier.code}>
                          {courier.name}
                          {courier.mock_mode ? " (mock)" : ""}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {couriersMock && enabledCouriers.length > 0 && (
                  <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    The courier is in mock mode — the return shipment and AWB are simulated and no real
                    pickup will be requested.
                  </p>
                )}
              </div>
            )}

            {!approveBook && enabledCouriers.length === 0 && !couriersQ.isLoading && (
              <p className="text-[11px] text-muted-foreground">
                No courier providers are enabled, so a pickup cannot be booked — you can still approve the
                return.
              </p>
            )}

            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" disabled={approveBusy || (approveBook && enabledCouriers.length === 0)}>
                {approveBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Package className="h-4 w-4" />}
                {approveBusy ? "Approving…" : approveBook ? "Approve & book pickup" : "Approve return"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setApproveOpen(false)} disabled={approveBusy}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {/* ------------------------------------------------------ reject dialog */}
      {rejectOpen && (
        <Dialog
          title="Reject return"
          description={`Reject ${data.return_number}? The customer is not refunded and no pickup is booked.`}
          onClose={() => {
            if (!rejectBusy) setRejectOpen(false);
          }}
        >
          <form onSubmit={submitReject} className="space-y-4" noValidate>
            {rejectError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{rejectError}</span>
              </p>
            )}
            <div>
              <label htmlFor="reject-reason" className={labelClass}>
                Reason <span className="text-alert-600">*</span>
              </label>
              <textarea
                id="reject-reason"
                className={textareaClass}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Item is outside the return window"
                required
                minLength={3}
                disabled={rejectBusy}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Stored as the admin note (minimum 3 characters).
              </p>
            </div>
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" variant="destructive" disabled={rejectBusy}>
                {rejectBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                {rejectBusy ? "Rejecting…" : "Reject return"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setRejectOpen(false)} disabled={rejectBusy}>
                Keep return
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {/* ----------------------------------------------------- receive dialog */}
      {receiveOpen && (
        <Dialog
          title="Mark return received"
          description={`Confirm the item for ${data.return_number} has physically arrived.`}
          onClose={() => {
            if (!receiveBusy) setReceiveOpen(false);
          }}
        >
          <form onSubmit={submitReceive} className="space-y-4" noValidate>
            {receiveError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{receiveError}</span>
              </p>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={receiveRestock}
                onChange={(e) => setReceiveRestock(e.target.checked)}
                disabled={receiveBusy}
              />
              <span>
                Restock inventory
                <span className="block text-[11px] text-muted-foreground">
                  Adds {data.quantity} unit(s) back to stock. Turn off for damaged or non-resellable items.
                </span>
              </span>
            </label>
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" disabled={receiveBusy}>
                {receiveBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Truck className="h-4 w-4" />}
                {receiveBusy ? "Saving…" : "Mark received"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setReceiveOpen(false)}
                disabled={receiveBusy}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {/* ------------------------------------------------------ refund dialog */}
      {refundOpen && (
        <Dialog
          title="Issue refund"
          description={`Refund ${data.return_number} — ${money(data.refund_amount)} by default.`}
          onClose={() => {
            if (!refundBusy) setRefundOpen(false);
          }}
        >
          <form onSubmit={submitRefund} className="space-y-4" noValidate>
            {refundMoney ? (
              <dl className="grid grid-cols-3 gap-2">
                <div className="rounded-lg bg-muted/40 p-2 text-center">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Paid</dt>
                  <dd className="mt-0.5 text-sm font-semibold">{formatINR(refundMoney.paid)}</dd>
                </div>
                <div className="rounded-lg bg-muted/40 p-2 text-center">
                  <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Refunded</dt>
                  <dd className="mt-0.5 text-sm font-semibold">{formatINR(refundMoney.refunded)}</dd>
                </div>
                <div className="rounded-lg bg-brand-50 p-2 text-center">
                  <dt className="text-[11px] uppercase tracking-wide text-brand-700">Refundable</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-brand-800">
                    {formatINR(refundMoney.refundable)}
                  </dd>
                </div>
              </dl>
            ) : orderMoneyQ.isLoading ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading order money…
              </p>
            ) : null}

            {refundError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{refundError}</span>
              </p>
            )}

            <div>
              <label htmlFor="return-refund-amount" className={labelClass}>
                Amount (₹)
              </label>
              <Input
                id="return-refund-amount"
                inputMode="decimal"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                placeholder={`Default ${money(data.refund_amount)}`}
                disabled={refundBusy}
              />
            </div>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={refundManual}
                onChange={(e) => setRefundManual(e.target.checked)}
                disabled={refundBusy}
              />
              <span>
                Manual refund (COD / bank transfer)
                <span className="block text-[11px] text-muted-foreground">
                  Use for COD / bank transfer — no gateway payment. Mark the money as returned outside the
                  payment gateway.
                </span>
              </span>
            </label>

            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" disabled={refundBusy}>
                {refundBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                {refundBusy ? "Refunding…" : "Issue refund"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setRefundOpen(false)} disabled={refundBusy}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
