"use client";

// /admin/orders/[id] — the fulfilment workspace for a single order: items,
// shipments and tracking, cancellation with restock, refunds and GST invoices.

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CalendarClock,
  Check,
  ClipboardList,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Loader2,
  MapPin,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Truck,
  User,
  Wallet,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminShipment, ReturnableItem } from "@/lib/types";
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

const PAGE_KEY = ["admin", "order"] as const;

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

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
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

/** Statuses where picking "shipped" should also attach a partner + AWB. */
const PRE_SHIPMENT_STATUSES = new Set([
  "placed",
  "payment_confirmed",
  "confirmed",
  "processing",
  "packed",
  "ready_for_pickup",
]);

function toDateInputValue(value: string | null | undefined): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 10);
}

/** Statuses the backend counts as a captured payment (refundable money). */
const CAPTURED_PAYMENT_STATUSES = new Set(["captured", "partially_refunded", "refunded"]);

/** Order statuses whose lines the backend will still accept a return for. */
const RETURNABLE_ORDER_STATUSES = new Set([
  "shipped",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "return_requested",
]);

function defaultRefundFor(item: ReturnableItem | null, qty: number): string {
  if (!item) return "";
  return (Number(item.unit_price) * qty).toFixed(2);
}

export default function AdminOrderWorkspacePage() {
  const params = useParams<{ id: string }>();
  const id = typeof params?.id === "string" ? params.id : "";

  const { toast } = useToast();
  const qc = useQueryClient();
  const router = useRouter();

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: [...PAGE_KEY, id],
    queryFn: () => api.adminOrderDetail(id),
    enabled: Boolean(id),
  });

  // dialog + mutation state
  const [bookOpen, setBookOpen] = useState(false);
  const [bookProvider, setBookProvider] = useState("");
  const [bookReturn, setBookReturn] = useState(false);
  const [bookError, setBookError] = useState<string | null>(null);
  const [bookBusy, setBookBusy] = useState(false);

  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [deliveryPartner, setDeliveryPartner] = useState("");
  const [deliveryCustom, setDeliveryCustom] = useState("");
  const [deliveryAwb, setDeliveryAwb] = useState("");
  const [deliveryEta, setDeliveryEta] = useState("");
  const [deliveryStatus, setDeliveryStatus] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliveryBusy, setDeliveryBusy] = useState(false);
  const [copiedAwb, setCopiedAwb] = useState(false);

  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelRestock, setCancelRestock] = useState(true);
  const [cancelRefund, setCancelRefund] = useState(false);
  const [cancelManual, setCancelManual] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundManual, setRefundManual] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);
  const [refundBusy, setRefundBusy] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);

  // raise-return dialog
  const [raiseOpen, setRaiseOpen] = useState(false);
  const [raiseItemId, setRaiseItemId] = useState("");
  const [raiseQty, setRaiseQty] = useState(1);
  const [raiseReason, setRaiseReason] = useState("");
  const [raiseResolution, setRaiseResolution] = useState<"refund" | "replace">("refund");
  const [raiseAmount, setRaiseAmount] = useState("");
  const [raiseError, setRaiseError] = useState<string | null>(null);
  const [raiseBusy, setRaiseBusy] = useState(false);

  const order = data?.order;
  const money = data?.money;
  const allowed = data?.allowed_actions;
  const canRaiseReturn = Boolean(order && RETURNABLE_ORDER_STATUSES.has(order.status));

  const couriersQ = useQuery({
    queryKey: ["admin", "couriers"],
    queryFn: api.adminCouriers,
    enabled: bookOpen || deliveryOpen,
  });
  const enabledCouriers = (couriersQ.data ?? []).filter((c) => c.enabled);
  const effectiveProvider = bookProvider || enabledCouriers[0]?.code || "";
  const courierOptions = couriersQ.data ?? [];

  // returnable lines for the "Raise return" dialog
  const returnableQ = useQuery({
    queryKey: ["admin", "returnable", id],
    queryFn: () => api.adminReturnableItems(id),
    enabled: raiseOpen && Boolean(id),
  });
  const returnableItems = (returnableQ.data?.items ?? []).filter(
    (item) => item.returnable_quantity > 0
  );
  const raiseSelected = returnableItems.find((item) => item.order_item_id === raiseItemId) ?? null;

  useEffect(() => {
    if (!raiseOpen) return;
    if (returnableItems.length === 0) {
      if (raiseItemId) setRaiseItemId("");
      return;
    }
    if (!returnableItems.some((item) => item.order_item_id === raiseItemId)) {
      const first = returnableItems[0];
      setRaiseItemId(first.order_item_id);
      setRaiseQty(1);
      setRaiseAmount(defaultRefundFor(first, 1));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raiseOpen, returnableQ.data]);

  const hasCapturedPayment = Boolean(
    data?.payments.some((p) => CAPTURED_PAYMENT_STATUSES.has(p.status))
  );

  const refreshAll = async () => {
    await Promise.all([
      refetch(),
      qc.invalidateQueries({ queryKey: ["admin", "orders"] }),
      qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
    ]);
  };

  const openRaise = () => {
    setRaiseItemId("");
    setRaiseQty(1);
    setRaiseReason("");
    setRaiseResolution("refund");
    setRaiseAmount("");
    setRaiseError(null);
    setRaiseOpen(true);
  };

  const chooseRaiseItem = (itemId: string) => {
    const item = returnableItems.find((row) => row.order_item_id === itemId) ?? null;
    setRaiseItemId(itemId);
    setRaiseQty(1);
    setRaiseAmount(defaultRefundFor(item, 1));
  };

  const changeRaiseQty = (value: number) => {
    const max = raiseSelected?.returnable_quantity ?? 1;
    const qty = Math.min(Math.max(1, Number.isFinite(value) ? Math.floor(value) : 1), max);
    setRaiseQty(qty);
    setRaiseAmount(defaultRefundFor(raiseSelected, qty));
  };

  const submitRaiseReturn = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!raiseSelected) {
      setRaiseError("Select an order line to return.");
      return;
    }
    const reason = raiseReason.trim();
    if (reason.length < 3) {
      setRaiseError("Give a reason for the return (at least 3 characters).");
      return;
    }
    const amount = raiseAmount.trim();
    if (amount !== "" && !/^\d+(\.\d{1,2})?$/.test(amount)) {
      setRaiseError("Enter a valid refund amount, e.g. 250 or 250.50.");
      return;
    }
    setRaiseBusy(true);
    setRaiseError(null);
    try {
      const result = await api.adminCreateReturn({
        order_id: id,
        order_item_id: raiseSelected.order_item_id,
        quantity: raiseQty,
        reason,
        resolution: raiseResolution,
        refund_amount: amount || undefined,
      });
      toast(`Return ${result.return_number} raised for ${result.item.product_name}.`, "success");
      setRaiseOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "returnable", id] }),
        qc.invalidateQueries({ queryKey: ["admin", "order", id] }),
        qc.invalidateQueries({ queryKey: ["admin", "returns"] }),
        qc.invalidateQueries({ queryKey: ["admin", "orders"] }),
        qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
      ]);
      router.push(`/admin/returns/${result.id}`);
    } catch (err) {
      setRaiseError(errorMessage(err, "Could not raise the return."));
    } finally {
      setRaiseBusy(false);
    }
  };

  const openBook = () => {
    setBookError(null);
    setBookProvider("");
    setBookReturn(false);
    setBookOpen(true);
  };

  const submitBook = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!effectiveProvider) {
      setBookError("No courier providers are enabled. Turn one on in Admin → Delivery first.");
      return;
    }
    setBookBusy(true);
    setBookError(null);
    try {
      const result = await api.adminCreateShipment(id, {
        provider_code: effectiveProvider,
        is_return: bookReturn,
      });
      toast(
        `${bookReturn ? "Return s" : "S"}hipment booked${result.is_mock ? " (mock courier)" : ""} — AWB ${
          result.order_awb || "pending"
        }.`,
        "success"
      );
      setBookOpen(false);
      await refreshAll();
    } catch (err) {
      setBookError(errorMessage(err, "Could not book the shipment."));
    } finally {
      setBookBusy(false);
    }
  };

  const openDelivery = (initialStatus?: string) => {
    const provider = order?.courier_provider || "inhouse";
    setDeliveryPartner(provider);
    setDeliveryCustom(order?.courier_provider || "");
    setDeliveryAwb(order?.awb || "");
    setDeliveryEta(toDateInputValue(order?.estimated_delivery));
    setDeliveryStatus(
      initialStatus ??
        (!order?.courier_provider && order && PRE_SHIPMENT_STATUSES.has(order.status) ? "shipped" : "")
    );
    setDeliveryNote("");
    setDeliveryError(null);
    setDeliveryOpen(true);
  };

  const copyAwb = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedAwb(true);
      window.setTimeout(() => setCopiedAwb(false), 2000);
      toast("Tracking id copied.", "success");
    } catch {
      toast("Could not copy — select and copy the tracking id manually.", "error");
    }
  };

  const submitDelivery = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const provider = (deliveryPartner === "__custom" ? deliveryCustom : deliveryPartner).trim();
    if (!provider) {
      setDeliveryError("Choose a delivery partner.");
      return;
    }
    if (provider.length > 60) {
      setDeliveryError("The partner name must be 60 characters or fewer.");
      return;
    }
    const awb = deliveryAwb.trim();
    if (awb.length > 40) {
      setDeliveryError("The tracking id must be 40 characters or fewer.");
      return;
    }
    setDeliveryBusy(true);
    setDeliveryError(null);
    try {
      const result = await api.adminAssignDeliveryPartner(id, {
        courier_provider: provider,
        awb,
        estimated_delivery: deliveryEta || null,
        status: deliveryStatus || undefined,
        note: deliveryNote.trim() || undefined,
      });
      toast(
        `Delivery partner for ${result.order_number} set to ${result.courier_name || result.courier_provider}${
          result.awb ? ` — AWB ${result.awb}` : ""
        }.`,
        "success"
      );
      setDeliveryOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "order", id] }),
        qc.invalidateQueries({ queryKey: ["admin", "orders"] }),
        qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
      ]);
    } catch (err) {
      setDeliveryError(errorMessage(err, "Could not assign the delivery partner."));
    } finally {
      setDeliveryBusy(false);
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
      (result) =>
        `Tracking refreshed — ${result.added} new event${result.added === 1 ? "" : "s"}.`
    );

  const regenerateLabel = (shipmentId: string) =>
    runShipmentAction(`${shipmentId}:label`, () => api.adminRegenerateLabel(shipmentId), "Label regenerated.");

  const cancelShipment = async (shipment: AdminShipment) => {
    if (
      !window.confirm(
        `Cancel the ${shipment.is_return ? "return " : ""}shipment with AWB ${
          shipment.awb || "(pending)"
        }? The courier will be asked to cancel it.`
      )
    )
      return;
    await runShipmentAction(
      `${shipment.id}:cancel`,
      () => api.adminCancelShipment(shipment.id),
      "Shipment cancelled."
    );
  };

  const printInvoice = async () => {
    setBusy("invoice");
    const win = window.open("", "_blank");
    if (!win) {
      setBusy(null);
      toast("Allow pop-ups for this site to print the invoice.", "error");
      return;
    }
    try {
      win.document.write(
        '<p style="font-family: sans-serif; padding: 24px">Preparing invoice…</p>'
      );
      const html = await api.adminInvoiceHtml(id);
      win.document.open();
      win.document.write(html);
      win.document.close();
      win.focus();
      toast("Invoice opened in a new tab. Use Print to save it as a PDF.", "success");
      await qc.invalidateQueries({ queryKey: [...PAGE_KEY, id] });
    } catch (err) {
      win.close();
      toast(errorMessage(err, "Could not load the invoice."), "error");
    } finally {
      setBusy(null);
    }
  };

  const submitCancelOrder = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const reason = cancelReason.trim();
    if (reason.length < 3) {
      setCancelError("Give a reason for the cancellation (at least 3 characters).");
      return;
    }
    setCancelBusy(true);
    setCancelError(null);
    try {
      const result = await api.adminCancelOrder(id, {
        reason,
        restock: cancelRestock,
        refund: cancelRefund,
        manual_refund: cancelRefund && cancelManual,
      });
      const bits: string[] = [];
      if (result.released) bits.push(`${result.released} unit(s) released`);
      if (result.restocked) bits.push(`${result.restocked} unit(s) restocked`);
      if (result.refund) {
        bits.push(`refund ${formatINR(result.refund.amount)} (${result.refund.status})`);
      }
      toast(
        `Order ${result.order_number} cancelled${bits.length ? ` — ${bits.join(", ")}` : ""}.`,
        "success"
      );
      setCancelOpen(false);
      setCancelReason("");
      setCancelRestock(true);
      setCancelRefund(false);
      setCancelManual(false);
      await refreshAll();
    } catch (err) {
      setCancelError(errorMessage(err, "Could not cancel the order."));
    } finally {
      setCancelBusy(false);
    }
  };

  const submitRefund = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!money) return;
    const amount = refundAmount.trim();
    if (amount !== "" && !/^\d+(\.\d{1,2})?$/.test(amount)) {
      setRefundError("Enter a valid amount, e.g. 250 or 250.50.");
      return;
    }
    if (amount !== "" && Number(amount) <= 0) {
      setRefundError("Refund amount must be greater than zero.");
      return;
    }
    if (amount !== "" && Number(amount) > Number(money.refundable)) {
      setRefundError(`Refund amount cannot exceed the refundable balance of ${formatINR(money.refundable)}.`);
      return;
    }
    setRefundBusy(true);
    setRefundError(null);
    try {
      const result = await api.adminCreateRefund(id, {
        amount: amount || undefined,
        reason: refundReason.trim() || undefined,
        manual: refundManual,
      });
      toast(
        `Refund of ${formatINR(result.amount)} ${result.status}${
          result.provider === "manual" ? " (manual)" : ""
        }.`,
        "success"
      );
      setRefundAmount("");
      setRefundReason("");
      setRefundManual(false);
      await refreshAll();
    } catch (err) {
      setRefundError(errorMessage(err, "Could not issue the refund."));
    } finally {
      setRefundBusy(false);
    }
  };

  if (!id) {
    return <ErrorState message="This order link is invalid." onRetry={() => window.location.reload()} />;
  }

  if (isError) {
    const notFound = error instanceof ApiError && error.status === 404;
    if (notFound) {
      return (
        <div className="rounded-xl border bg-white p-10 text-center">
          <Package className="mx-auto h-10 w-10 text-muted-foreground" />
          <p className="mt-3 text-lg font-semibold">Order not found</p>
          <p className="mt-1 text-sm text-muted-foreground">
            It may have been deleted, or the link is wrong.
          </p>
          <Button asChild className="mt-5" variant="outline">
            <Link href="/admin/orders">
              <ArrowLeft className="h-4 w-4" /> Back to orders
            </Link>
          </Button>
        </div>
      );
    }
    return <ErrorState message="We couldn't load this order." onRetry={() => refetch()} />;
  }

  if (isLoading || !data || !order || !money || !allowed) {
    return (
      <div aria-busy="true" aria-label="Loading order">
        <div className="mb-5 h-28 rounded-xl skeleton" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="h-72 rounded-xl skeleton" />
            <div className="h-56 rounded-xl skeleton" />
          </div>
          <div className="space-y-4">
            <div className="h-56 rounded-xl skeleton" />
            <div className="h-48 rounded-xl skeleton" />
          </div>
        </div>
      </div>
    );
  }

  const address = data.address ?? {};
  const addressLines = [
    address.line1,
    address.line2,
    [address.city, address.state, address.pincode].filter(Boolean).join(", "),
  ].filter((line): line is string => Boolean(line && line.trim()));

  const activeShipment =
    data.shipments.find((shipment) => shipment.awb && !shipment.is_return) ??
    data.shipments.find((shipment) => shipment.awb) ??
    null;
  const deliveryAwbValue = activeShipment?.awb || order.awb || "";
  const deliveryPartnerName = order.courier_name || order.courier_provider || "Not assigned";
  const deliveryProviderCode = order.courier_provider || activeShipment?.provider_code || null;
  const showProviderCode = Boolean(deliveryProviderCode && deliveryProviderCode !== deliveryPartnerName);
  const deliveryTrackUrl = order.track_url || `/track?order_id=${order.id}`;

  return (
    <div>
      {/* Sticky workspace header */}
      {/* Sits just below the sticky storefront header (announcement + 64px bar). */}
      <div className="sticky top-[92px] z-20 mb-5 rounded-xl border bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
        <Link
          href="/admin/orders"
          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> All orders
        </Link>
        <div className="mt-2 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold">{order.order_number}</h1>
              <StatusBadge status={order.status} />
              {order.is_cod && <Badge variant="secondary">COD</Badge>}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              Placed {formatDateTime(order.created_at)} · {formatINR(order.total)}
              {order.invoice_number && (
                <>
                  {" "}
                  ·{" "}
                  <span className="font-medium text-foreground">
                    Invoice {order.invoice_number}
                  </span>
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={printInvoice} disabled={busy === "invoice"}>
              {busy === "invoice" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Printer className="h-4 w-4" />
              )}
              Print invoice
            </Button>
            <Button size="sm" onClick={openBook} disabled={!allowed.can_ship || bookBusy}>
              <Truck className="h-4 w-4" /> Book shipment
            </Button>
            {canRaiseReturn && (
              <Button variant="outline" size="sm" onClick={openRaise} disabled={raiseBusy}>
                <RotateCcw className="h-4 w-4" /> Raise return
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCancelError(null);
                setCancelOpen(true);
              }}
              disabled={!allowed.can_cancel}
              className="border-alert-500/40 text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
            >
              <Ban className="h-4 w-4" /> Cancel order
            </Button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* ------------------------------------------------------------ main */}
        <div className="space-y-4 lg:col-span-2">
          <SectionCard
            title={`Items (${data.items.length})`}
            icon={<Package className="h-4 w-4" />}
            action={
              order.prescription_required ? (
                <Badge variant="warning">Prescription required</Badge>
              ) : undefined
            }
          >
            {data.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">This order has no line items.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <th className="py-2 pr-3">Item</th>
                      <th className="py-2 pr-3">Qty × price</th>
                      <th className="py-2 pr-3">GST</th>
                      <th className="py-2 pr-3">Prescription</th>
                      <th className="py-2 text-right">Line total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((item) => (
                      <tr key={item.id} className="border-b last:border-b-0">
                        <td className="py-3 pr-3">
                          <p className="font-medium">{item.product_name}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">{item.sku}</p>
                        </td>
                        <td className="whitespace-nowrap py-3 pr-3 text-muted-foreground">
                          {item.quantity} × {formatINR(item.unit_price)}
                        </td>
                        <td className="whitespace-nowrap py-3 pr-3 text-muted-foreground">
                          {item.gst_rate}%
                        </td>
                        <td className="py-3 pr-3">
                          {item.requires_prescription ? (
                            <Badge variant="warning">Rx</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap py-3 text-right font-semibold">
                          {formatINR(item.line_total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <dl className="mt-4 space-y-1 border-t pt-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Subtotal</dt>
                <dd>{formatINR(order.subtotal)}</dd>
              </div>
              {Number(order.discount_amount) > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">
                    Discount{order.coupon_code ? ` (${order.coupon_code})` : ""}
                  </dt>
                  <dd className="text-heal-600">− {formatINR(order.discount_amount)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Shipping</dt>
                <dd>{formatINR(order.shipping_charge)}</dd>
              </div>
              {Number(order.cod_fee) > 0 && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">COD fee</dt>
                  <dd>{formatINR(order.cod_fee)}</dd>
                </div>
              )}
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Tax</dt>
                <dd>{formatINR(order.tax_amount)}</dd>
              </div>
              <div className="flex justify-between gap-4 border-t pt-1 font-semibold">
                <dt>Total</dt>
                <dd>{formatINR(order.total)}</dd>
              </div>
            </dl>
          </SectionCard>

          <SectionCard
            title={`Shipments (${data.shipments.length})`}
            icon={<Truck className="h-4 w-4" />}
            action={
              allowed.courier_mock_mode ? <Badge variant="warning">Couriers in mock mode</Badge> : undefined
            }
          >
            {data.shipments.length === 0 ? (
              <EmptyState
                icon={<Truck className="h-6 w-6" />}
                title="No shipment yet"
                description={
                  allowed.can_ship
                    ? "Book a courier to generate an AWB and start tracking."
                    : "A shipment cannot be booked for this order in its current state."
                }
                action={
                  allowed.can_ship ? (
                    <Button size="sm" onClick={openBook}>
                      <Truck className="h-4 w-4" /> Book shipment
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="space-y-4">
                {data.shipments.map((shipment) => {
                  const events = shipment.tracking_events ?? [];
                  const pickupBusy = busy === `${shipment.id}:pickup`;
                  const trackingBusy = busy === `${shipment.id}:tracking`;
                  const labelBusy = busy === `${shipment.id}:label`;
                  const cancelBusy = busy === `${shipment.id}:cancel`;
                  const anyBusy = Boolean(busy);
                  return (
                    <article key={shipment.id} className="rounded-lg border bg-muted/20 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="flex flex-wrap items-center gap-2 font-medium">
                            {shipment.courier_name || shipment.provider_code}
                            {shipment.is_mock && <Badge variant="warning">Mock</Badge>}
                            {shipment.is_return && <Badge variant="secondary">Return</Badge>}
                          </p>
                          <p className="mt-1 font-mono text-sm">
                            AWB {shipment.awb || "pending"}
                          </p>
                        </div>
                        <StatusBadge status={shipment.status} />
                      </div>

                      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <CalendarClock className="h-3.5 w-3.5" />
                          Booked {formatDateTime(shipment.created_at)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" />
                          Pickup{" "}
                          {shipment.pickup_scheduled_at
                            ? formatDateTime(shipment.pickup_scheduled_at)
                            : "not scheduled"}
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2">
                        {shipment.label_url && (
                          <Button asChild variant="outline" size="sm">
                            <a href={shipment.label_url} target="_blank" rel="noopener noreferrer">
                              <FileText className="h-4 w-4" /> Label
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </Button>
                        )}
                        {!shipment.pickup_scheduled_at && shipment.status !== "cancelled" && (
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
                          disabled={anyBusy || !shipment.awb || shipment.status === "cancelled"}
                        >
                          {trackingBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <RefreshCw className="h-4 w-4" />
                          )}
                          Refresh tracking
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => regenerateLabel(shipment.id)}
                          disabled={anyBusy || shipment.status === "cancelled"}
                        >
                          {labelBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <RotateCcw className="h-4 w-4" />
                          )}
                          Regenerate label
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => cancelShipment(shipment)}
                          disabled={
                            anyBusy || shipment.status === "cancelled" || shipment.status === "delivered"
                          }
                          className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                        >
                          {cancelBusy ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <Ban className="h-4 w-4" />
                          )}
                          Cancel shipment
                        </Button>
                      </div>

                      <div className="mt-4 border-t pt-3">
                        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                          Tracking
                        </p>
                        {events.length === 0 ? (
                          <p className="mt-2 text-sm text-muted-foreground">
                            No tracking events yet. Refresh tracking after the courier scans the parcel.
                          </p>
                        ) : (
                          <ol className="mt-3 space-y-3">
                            {events.map((event, index) => (
                              <li key={`${event.status}-${event.occurred_at}-${index}`} className="flex gap-3">
                                <div className="flex flex-col items-center">
                                  <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" />
                                  {index < events.length - 1 && (
                                    <span className="mt-1 w-px flex-1 bg-border" />
                                  )}
                                </div>
                                <div className="pb-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <StatusBadge status={event.status} />
                                    {event.location && (
                                      <span className="text-xs text-muted-foreground">{event.location}</span>
                                    )}
                                  </div>
                                  {event.description && <p className="mt-1 text-sm">{event.description}</p>}
                                  <p className="text-xs text-muted-foreground">
                                    {formatDateTime(event.occurred_at)}
                                  </p>
                                </div>
                              </li>
                            ))}
                          </ol>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </SectionCard>

          <SectionCard title="Status history" icon={<ClipboardList className="h-4 w-4" />}>
            {data.status_history.length === 0 ? (
              <p className="text-sm text-muted-foreground">No status changes recorded yet.</p>
            ) : (
              <ol className="space-y-4">
                {data.status_history.map((entry, index) => (
                  <li key={`${entry.created_at}-${index}`} className="flex gap-3">
                    <div className="flex flex-col items-center">
                      <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600" />
                      {index < data.status_history.length - 1 && (
                        <span className="mt-1 w-px flex-1 bg-border" />
                      )}
                    </div>
                    <div className="pb-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={entry.to_status} />
                        {entry.from_status && (
                          <span className="text-xs text-muted-foreground">
                            from {statusLabel(entry.from_status)}
                          </span>
                        )}
                      </div>
                      {entry.note && <p className="mt-1 text-sm">{entry.note}</p>}
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {formatDateTime(entry.created_at)} · {entry.actor || "system"}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </SectionCard>
        </div>

        {/* ------------------------------------------------------------ side */}
        <div className="space-y-4">
          <SectionCard title="Customer" icon={<User className="h-4 w-4" />}>
            <p className="font-medium">{data.customer.full_name || address.full_name || "Guest customer"}</p>
            {data.customer.email && <p className="text-sm text-muted-foreground">{data.customer.email}</p>}
            {(data.customer.phone || address.phone) && (
              <p className="text-sm text-muted-foreground">{data.customer.phone || address.phone}</p>
            )}
            {data.customer.gstin && (
              <p className="mt-1 text-xs text-muted-foreground">
                GSTIN <span className="font-mono text-foreground">{data.customer.gstin}</span>
              </p>
            )}
            {order.po_reference && (
              <p className="mt-1 text-xs text-muted-foreground">
                PO <span className="font-mono text-foreground">{order.po_reference}</span>
              </p>
            )}

            <div className="mt-4 border-t pt-3">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <MapPin className="h-3.5 w-3.5" /> Delivery address
              </p>
              <p className="text-sm font-medium">{address.full_name || data.customer.full_name || "—"}</p>
              {addressLines.length > 0 ? (
                <address className="mt-0.5 text-sm not-italic text-muted-foreground">
                  {addressLines.map((line, index) => (
                    <span key={`${line}-${index}`} className="block">
                      {line}
                    </span>
                  ))}
                </address>
              ) : (
                <p className="text-sm text-muted-foreground">No address snapshot on this order.</p>
              )}
              {address.phone && <p className="mt-1 text-sm text-muted-foreground">{address.phone}</p>}
            </div>

            <div className="mt-4 flex flex-wrap gap-2 border-t pt-3">
              <Badge variant="secondary" className="capitalize">
                {order.delivery_method.replace(/_/g, " ")}
              </Badge>
              {order.estimated_delivery && (
                <Badge variant="outline">ETA {formatDate(order.estimated_delivery)}</Badge>
              )}
              {order.delivered_at && (
                <Badge variant="success">Delivered {formatDate(order.delivered_at)}</Badge>
              )}
            </div>
          </SectionCard>

          <SectionCard
            title="Delivery"
            icon={<Truck className="h-4 w-4" />}
            action={
              <Button variant="outline" size="sm" onClick={() => openDelivery()} disabled={deliveryBusy}>
                {order.courier_provider ? "Edit delivery partner" : "Assign delivery partner"}
              </Button>
            }
          >
            <div className="space-y-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Partner
                </p>
                <p className="font-medium">{deliveryPartnerName}</p>
                {showProviderCode && (
                  <p className="font-mono text-[11px] text-muted-foreground">{deliveryProviderCode}</p>
                )}
              </div>

              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Tracking id (AWB)
                </p>
                {deliveryAwbValue ? (
                  <div className="flex items-center gap-2">
                    <span className="break-all font-mono text-sm">{deliveryAwbValue}</span>
                    <button
                      type="button"
                      onClick={() => copyAwb(deliveryAwbValue)}
                      aria-label="Copy tracking id"
                      className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      {copiedAwb ? (
                        <Check className="h-3.5 w-3.5 text-heal-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">—</p>
                )}
              </div>

              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Estimated delivery
                </p>
                <p className="text-sm">
                  {order.estimated_delivery ? formatDate(order.estimated_delivery) : "—"}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button asChild variant="outline" size="sm">
                  <Link href={deliveryTrackUrl}>
                    <MapPin className="h-4 w-4" /> Track
                  </Link>
                </Button>
                {order.tracking_url && (
                  <Button asChild variant="outline" size="sm">
                    <a href={order.tracking_url} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-4 w-4" /> Courier tracking
                    </a>
                  </Button>
                )}
              </div>

              {activeShipment && (
                <p className="rounded-md border border-brand-200 bg-brand-50 px-3 py-2 text-[11px] text-brand-800">
                  Booked through the courier API — the shipment AWB{" "}
                  <span className="font-mono">{activeShipment.awb}</span> is the source of truth.
                </p>
              )}
            </div>
          </SectionCard>

          <SectionCard title="Money" icon={<Wallet className="h-4 w-4" />}>
            <dl className="grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-muted/40 p-3">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Paid</dt>
                <dd className="mt-0.5 font-semibold">{formatINR(money.paid)}</dd>
              </div>
              <div className="rounded-lg bg-muted/40 p-3">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Refunded</dt>
                <dd className="mt-0.5 font-semibold">{formatINR(money.refunded)}</dd>
              </div>
              <div className="rounded-lg bg-brand-50 p-3">
                <dt className="text-[11px] uppercase tracking-wide text-brand-700">Refundable</dt>
                <dd className="mt-0.5 font-semibold text-brand-800">{formatINR(money.refundable)}</dd>
              </div>
              <div className="rounded-lg bg-muted/40 p-3">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">Outstanding</dt>
                <dd className="mt-0.5 font-semibold">{formatINR(money.outstanding)}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">
              Order total {formatINR(order.total)}
              {order.courier_cost && <> · courier cost {formatINR(order.courier_cost)}</>}
            </p>
          </SectionCard>

          <SectionCard
            title={`Payments (${data.payments.length})`}
            icon={<CreditCard className="h-4 w-4" />}
          >
            {data.payments.length === 0 ? (
              <p className="text-sm text-muted-foreground">No payment records.</p>
            ) : (
              <ul className="divide-y">
                {data.payments.map((payment) => (
                  <li key={payment.id} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">{formatINR(payment.amount)}</p>
                      <StatusBadge status={payment.status} />
                    </div>
                    <p className="mt-1 text-xs capitalize text-muted-foreground">
                      {payment.provider}
                      {payment.method ? ` · ${payment.method.replace(/_/g, " ")}` : ""}
                      {payment.captured_at ? ` · ${formatDateTime(payment.captured_at)}` : ""}
                    </p>
                    {payment.provider_payment_id && (
                      <p className="mt-0.5 break-all font-mono text-[11px] text-muted-foreground">
                        {payment.provider_payment_id}
                      </p>
                    )}
                    {payment.is_mock && (
                      <Badge variant="warning" className="mt-2">
                        Mock payment
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          <SectionCard title={`Refunds (${data.refunds.length})`} icon={<Receipt className="h-4 w-4" />}>
            {data.refunds.length === 0 ? (
              <p className="text-sm text-muted-foreground">No refunds issued.</p>
            ) : (
              <ul className="divide-y">
                {data.refunds.map((refund) => (
                  <li key={refund.id} className="py-3 first:pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">{formatINR(refund.amount)}</p>
                      <StatusBadge status={refund.status} />
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {refund.provider || "payment gateway"}
                      {refund.processed_at ? ` · ${formatDateTime(refund.processed_at)}` : ""}
                    </p>
                    {refund.reason && <p className="mt-1 text-sm">{refund.reason}</p>}
                    {refund.is_mock && (
                      <Badge variant="warning" className="mt-2">
                        Mock refund
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={submitRefund} className="mt-4 space-y-3 border-t pt-4" noValidate>
              <p className="text-sm font-medium">Issue refund</p>
              {!allowed.can_refund && (
                <p className="text-xs text-muted-foreground">
                  There is no refundable balance on this order.
                </p>
              )}
              {refundError && (
                <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{refundError}</span>
                </p>
              )}
              <div>
                <label htmlFor="refund-amount" className={labelClass}>
                  Amount (₹)
                </label>
                <Input
                  id="refund-amount"
                  inputMode="decimal"
                  value={refundAmount}
                  onChange={(e) => setRefundAmount(e.target.value)}
                  placeholder={`Leave blank for ${formatINR(money.refundable)}`}
                  disabled={!allowed.can_refund || refundBusy}
                />
              </div>
              <div>
                <label htmlFor="refund-reason" className={labelClass}>
                  Reason
                </label>
                <textarea
                  id="refund-reason"
                  className={textareaClass}
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="Why is this refund being issued? (optional)"
                  disabled={!allowed.can_refund || refundBusy}
                />
              </div>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-brand-600"
                  checked={refundManual}
                  onChange={(e) => setRefundManual(e.target.checked)}
                  disabled={!allowed.can_refund || refundBusy}
                />
                <span>
                  Manual refund (COD / bank transfer)
                  <span className="block text-[11px] text-muted-foreground">
                    Mark the money as returned outside the payment gateway — no gateway refund is attempted.
                  </span>
                </span>
              </label>
              <Button type="submit" size="sm" disabled={!allowed.can_refund || refundBusy}>
                {refundBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RotateCcw className="h-4 w-4" />
                )}
                {refundBusy ? "Refunding…" : "Issue refund"}
              </Button>
            </form>
          </SectionCard>
        </div>
      </div>

      {/* ------------------------------------------------------- raise dialog */}
      {raiseOpen && (
        <Dialog
          title="Raise return"
          description={`Start an RMA against a line of ${order.order_number}.`}
          onClose={() => {
            if (!raiseBusy) setRaiseOpen(false);
          }}
        >
          {returnableQ.isLoading ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Checking which items can still be returned…
            </p>
          ) : returnableQ.isError ? (
            <p className={inlineErrorClass}>Could not load the returnable items for this order.</p>
          ) : returnableQ.data && !returnableQ.data.can_request ? (
            <p className={inlineErrorClass}>
              This order is in status “{statusLabel(returnableQ.data.order.status)}” and can no longer be
              returned.
            </p>
          ) : returnableItems.length === 0 ? (
            <p className={inlineErrorClass}>
              Every line on this order has already been returned, so there is nothing left to raise.
            </p>
          ) : (
            <form onSubmit={submitRaiseReturn} className="space-y-4" noValidate>
              {raiseError && (
                <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{raiseError}</span>
                </p>
              )}
              <div>
                <label htmlFor="raise-item" className={labelClass}>
                  Item
                </label>
                <select
                  id="raise-item"
                  className={selectClass}
                  value={raiseItemId}
                  onChange={(e) => chooseRaiseItem(e.target.value)}
                  disabled={raiseBusy}
                >
                  {returnableItems.map((item) => (
                    <option key={item.order_item_id} value={item.order_item_id}>
                      {item.product_name}
                      {item.sku ? ` (${item.sku})` : ""} · {item.returnable_quantity} returnable
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="raise-qty" className={labelClass}>
                    Quantity
                  </label>
                  <Input
                    id="raise-qty"
                    type="number"
                    min={1}
                    max={raiseSelected?.returnable_quantity ?? 1}
                    value={raiseQty}
                    onChange={(e) => changeRaiseQty(Number(e.target.value))}
                    disabled={raiseBusy}
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {raiseSelected?.returnable_quantity ?? 0} of{" "}
                    {raiseSelected?.ordered_quantity ?? 0} unit(s) can still be returned.
                  </p>
                </div>
                <div>
                  <label htmlFor="raise-resolution" className={labelClass}>
                    Resolution
                  </label>
                  <select
                    id="raise-resolution"
                    className={selectClass}
                    value={raiseResolution}
                    onChange={(e) => setRaiseResolution(e.target.value as "refund" | "replace")}
                    disabled={raiseBusy}
                  >
                    <option value="refund">Refund the customer</option>
                    <option value="replace">Send a replacement</option>
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="raise-amount" className={labelClass}>
                  Refund amount (₹)
                </label>
                <Input
                  id="raise-amount"
                  inputMode="decimal"
                  value={raiseAmount}
                  onChange={(e) => setRaiseAmount(e.target.value)}
                  disabled={raiseBusy}
                />
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Defaults to unit price × quantity — edit if you are refunding a different amount.
                </p>
              </div>

              <div>
                <label htmlFor="raise-reason" className={labelClass}>
                  Reason <span className="text-alert-600">*</span>
                </label>
                <textarea
                  id="raise-reason"
                  className={textareaClass}
                  value={raiseReason}
                  onChange={(e) => setRaiseReason(e.target.value)}
                  placeholder="Why is the customer returning this?"
                  required
                  minLength={3}
                  disabled={raiseBusy}
                />
              </div>

              <div className="flex flex-wrap gap-2 border-t pt-3">
                <Button type="submit" disabled={raiseBusy}>
                  {raiseBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
                  {raiseBusy ? "Raising…" : "Raise return"}
                </Button>
                <Button type="button" variant="ghost" onClick={() => setRaiseOpen(false)} disabled={raiseBusy}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </Dialog>
      )}

      {/* ------------------------------------------------------- book dialog */}
      {bookOpen && (
        <Dialog
          title="Book shipment"
          description={`Choose a courier for ${order.order_number}. The AWB is generated by the courier.`}
          onClose={() => {
            if (!bookBusy) setBookOpen(false);
          }}
        >
          <form onSubmit={submitBook} className="space-y-4" noValidate>
            {allowed.courier_mock_mode && (
              <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Couriers are in mock mode — the shipment and AWB are simulated and no real pickup will be
                requested.
              </p>
            )}
            {bookError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{bookError}</span>
              </p>
            )}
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
              <div>
                <label htmlFor="book-courier" className={labelClass}>
                  Courier
                </label>
                <select
                  id="book-courier"
                  className={selectClass}
                  value={effectiveProvider}
                  onChange={(e) => setBookProvider(e.target.value)}
                  disabled={bookBusy}
                >
                  {enabledCouriers.map((courier) => (
                    <option key={courier.code} value={courier.code}>
                      {courier.name}
                      {courier.mock_mode ? " (mock)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={bookReturn}
                onChange={(e) => setBookReturn(e.target.checked)}
                disabled={bookBusy}
              />
              <span>
                Return shipment
                <span className="block text-[11px] text-muted-foreground">
                  Books a pickup from the customer back to the warehouse.
                </span>
              </span>
            </label>
            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" disabled={bookBusy || enabledCouriers.length === 0}>
                {bookBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Truck className="h-4 w-4" />}
                {bookBusy ? "Booking…" : "Book shipment"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setBookOpen(false)} disabled={bookBusy}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {/* -------------------------------------------------- delivery dialog */}
      {deliveryOpen && (
        <Dialog
          title={order.courier_provider ? "Edit delivery partner" : "Assign delivery partner"}
          description={`Attach a delivery partner and tracking id to ${order.order_number}.`}
          onClose={() => {
            if (!deliveryBusy) setDeliveryOpen(false);
          }}
        >
          <form onSubmit={submitDelivery} className="space-y-4" noValidate>
            {deliveryError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{deliveryError}</span>
              </p>
            )}

            <div>
              <label htmlFor="delivery-partner" className={labelClass}>
                Delivery partner
              </label>
              <select
                id="delivery-partner"
                className={selectClass}
                value={deliveryPartner}
                onChange={(e) => setDeliveryPartner(e.target.value)}
                disabled={deliveryBusy}
              >
                {courierOptions.map((courier) => (
                  <option key={courier.code} value={courier.code}>
                    {courier.name} ({courier.code}){!courier.enabled ? " — disabled" : ""}
                  </option>
                ))}
                {deliveryPartner &&
                  deliveryPartner !== "__custom" &&
                  !courierOptions.some((courier) => courier.code === deliveryPartner) && (
                    <option value={deliveryPartner}>{deliveryPartner} (current)</option>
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

            {deliveryPartner === "__custom" && (
              <div>
                <label htmlFor="delivery-custom" className={labelClass}>
                  Partner name <span className="text-alert-600">*</span>
                </label>
                <Input
                  id="delivery-custom"
                  value={deliveryCustom}
                  onChange={(e) => setDeliveryCustom(e.target.value)}
                  placeholder="e.g. City courier"
                  maxLength={60}
                  disabled={deliveryBusy}
                />
              </div>
            )}

            <div>
              <label htmlFor="delivery-awb" className={labelClass}>
                Tracking id / AWB
              </label>
              <Input
                id="delivery-awb"
                className="font-mono"
                value={deliveryAwb}
                onChange={(e) => setDeliveryAwb(e.target.value)}
                placeholder="e.g. 1234567890"
                maxLength={40}
                disabled={deliveryBusy}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Leave blank for in-house delivery. Up to 40 characters.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="delivery-eta" className={labelClass}>
                  Estimated delivery
                </label>
                <Input
                  id="delivery-eta"
                  type="date"
                  value={deliveryEta}
                  onChange={(e) => setDeliveryEta(e.target.value)}
                  disabled={deliveryBusy}
                />
              </div>
              <div>
                <label htmlFor="delivery-status" className={labelClass}>
                  Order status
                </label>
                <select
                  id="delivery-status"
                  className={selectClass}
                  value={deliveryStatus}
                  onChange={(e) => setDeliveryStatus(e.target.value)}
                  disabled={deliveryBusy}
                >
                  <option value="">Keep current status ({statusLabel(order.status)})</option>
                  {ORDER_STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {statusLabel(status)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="delivery-note" className={labelClass}>
                Note
              </label>
              <textarea
                id="delivery-note"
                className={textareaClass}
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
                placeholder="Optional note for the status history"
                disabled={deliveryBusy}
              />
            </div>

            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" disabled={deliveryBusy}>
                {deliveryBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Truck className="h-4 w-4" />
                )}
                {deliveryBusy
                  ? "Saving…"
                  : order.courier_provider
                    ? "Save delivery details"
                    : "Assign delivery partner"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setDeliveryOpen(false)}
                disabled={deliveryBusy}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}

      {/* ------------------------------------------------------ cancel dialog */}
      {cancelOpen && (
        <Dialog
          title="Cancel order"
          description={`Cancel ${order.order_number}? This cannot be undone.`}
          onClose={() => {
            if (!cancelBusy) setCancelOpen(false);
          }}
        >
          <form onSubmit={submitCancelOrder} className="space-y-4" noValidate>
            {cancelError && (
              <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{cancelError}</span>
              </p>
            )}
            <div>
              <label htmlFor="cancel-reason" className={labelClass}>
                Reason <span className="text-alert-600">*</span>
              </label>
              <textarea
                id="cancel-reason"
                className={textareaClass}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="e.g. Customer requested cancellation"
                required
                minLength={3}
                disabled={cancelBusy}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                Written to the order status history (minimum 3 characters).
              </p>
            </div>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={cancelRestock}
                onChange={(e) => setCancelRestock(e.target.checked)}
                disabled={cancelBusy}
              />
              <span>
                Restock inventory
                <span className="block text-[11px] text-muted-foreground">
                  Release reservations and return sold units to stock. Default on.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={cancelRefund}
                onChange={(e) => {
                  setCancelRefund(e.target.checked);
                  if (!e.target.checked) setCancelManual(false);
                }}
                disabled={cancelBusy}
              />
              <span>
                Refund the paid amount
                <span className="block text-[11px] text-muted-foreground">
                  Refunds the full refundable balance. Leave off to handle money separately.
                </span>
              </span>
            </label>

            <label
              className={cn(
                "flex items-start gap-2 text-sm",
                (!cancelRefund || hasCapturedPayment || cancelBusy) && "opacity-60"
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-brand-600"
                checked={cancelManual}
                onChange={(e) => setCancelManual(e.target.checked)}
                disabled={!cancelRefund || hasCapturedPayment || cancelBusy}
              />
              <span>
                Manual refund (COD / bank transfer)
                <span className="block text-[11px] text-muted-foreground">
                  {hasCapturedPayment
                    ? "A captured gateway payment exists, so the refund goes back through the gateway."
                    : "Use when no gateway payment was captured — settles the refund outside the gateway."}
                </span>
              </span>
            </label>

            <div className="flex flex-wrap gap-2 border-t pt-3">
              <Button type="submit" variant="destructive" disabled={cancelBusy}>
                {cancelBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                {cancelBusy ? "Cancelling…" : "Cancel order"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setCancelOpen(false)}
                disabled={cancelBusy}
              >
                Keep order
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
