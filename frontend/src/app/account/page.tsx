"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  ClipboardList,
  Copy,
  Download,
  FileText,
  Loader2,
  LogOut,
  MapPin,
  Package,
  Plus,
  RotateCcw,
  ShieldCheck,
  Truck,
  UserRound,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { Order } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { formatINR, cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/components/toast";

/* Minimal zod ↔ react-hook-form resolver (no @hookform/resolvers dependency). */
function zodResolver(schema: z.ZodTypeAny) {
  return (async (values: Record<string, any>) => {
    const result = schema.safeParse(values);
    if (result.success) return { values: result.data, errors: {} };
    const errors: Record<string, { type: string; message: string }> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "root";
      if (!errors[key]) errors[key] = { type: issue.code, message: issue.message };
    }
    return { values: {}, errors };
  }) as any;
}

type TabId = "orders" | "addresses" | "prescriptions" | "profile";

const TABS: { id: TabId; label: string; icon: any }[] = [
  { id: "orders", label: "Orders", icon: ClipboardList },
  { id: "addresses", label: "Addresses", icon: MapPin },
  { id: "prescriptions", label: "Prescriptions", icon: FileText },
  { id: "profile", label: "Profile", icon: UserRound },
];

const STATUS_BADGE: Record<string, "success" | "warning" | "destructive" | "info"> = {
  delivered: "success",
  confirmed: "success",
  payment_confirmed: "success",
  cancelled: "destructive",
  rejected: "destructive",
  placed: "info",
  packed: "info",
  shipped: "info",
  in_transit: "info",
  out_for_delivery: "info",
  prescription_pending: "warning",
  pending: "warning",
  clarification_required: "info",
  approved: "success",
  // returns (RMA)
  return_requested: "warning",
  requested: "warning",
  pickup_scheduled: "info",
  received: "success",
  refunded: "success",
};

const titleCase = (v: string) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

/** Courier codes are snake_case in the API — show a friendly partner name. */
const COURIER_LABELS: Record<string, string> = {
  delhivery: "Delhivery",
  inhouse: "In-house rider",
  ecom_express: "Ecom Express",
  bluedart: "Blue Dart",
  dtdc: "DTDC",
  xpressbees: "XpressBees",
  shadowfax: "Shadowfax",
  ekart: "Ekart",
  fedex: "FedEx",
  indiapost: "India Post",
  shiprocket: "Shiprocket",
};
const courierLabel = (code: string) => COURIER_LABELS[code] ?? titleCase(code);

/** Orders in these states can still be sent back. */
const RETURNABLE_STATUSES = new Set(["shipped", "in_transit", "out_for_delivery", "delivered", "return_requested"]);

const selectClass =
  "h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60";
const textareaClass =
  "min-h-[90px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60";
const labelClass = "mb-1.5 block text-sm font-medium";
const inlineErrorClass =
  "rounded-md border border-alert-500/40 bg-alert-500/5 px-3 py-2 text-xs text-alert-600";

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

const addressSchema = z.object({
  full_name: z.string().trim().min(2, "Enter the full name"),
  phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"),
  line1: z.string().trim().min(4, "Enter your complete address"),
  city: z.string().trim().min(2, "Enter your city"),
  state: z.string().trim().min(2, "Enter your state"),
  pincode: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit PIN code"),
});
type AddressFormValues = z.infer<typeof addressSchema>;

export default function AccountPage() {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState<TabId>("orders");

  useEffect(() => {
    if (!loading && !user) router.replace("/login?next=/account");
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="container-px py-10">
        <div className="h-9 w-40 skeleton mb-6" />
        <div className="h-96 skeleton" />
      </div>
    );
  }

  return (
    <div className="container-px py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-bold md:text-3xl">My Account</h1>
        <p className="mt-1 text-sm text-muted-foreground">Hello, {user.full_name || user.email}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        {/* Tabs */}
        <nav aria-label="Account sections" className="flex gap-1 overflow-x-auto lg:flex-col">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors",
                tab === t.id ? "bg-brand-600 text-white" : "hover:bg-muted"
              )}
            >
              <t.icon className="h-4 w-4" /> {t.label}
            </button>
          ))}
        </nav>

        <div>{tab === "orders" && <OrdersTab />}{tab === "addresses" && <AddressesTab />}{tab === "prescriptions" && <PrescriptionsTab />}{tab === "profile" && <ProfileTab onLogout={async () => { try { await logout(); router.push("/"); } catch { toast("Could not sign out", "error"); } }} />}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ orders */
function OrdersTab() {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["orders"], queryFn: () => api.orders(1) });
  const { toast } = useToast();
  const [invoiceFor, setInvoiceFor] = useState<string | null>(null);
  const [returnFor, setReturnFor] = useState<Order | null>(null);
  const [copiedAwb, setCopiedAwb] = useState<string | null>(null);

  const copyAwb = async (awb: string) => {
    try {
      await navigator.clipboard.writeText(awb);
      setCopiedAwb(awb);
      setTimeout(() => setCopiedAwb((current) => (current === awb ? null : current)), 2000);
      toast(`Tracking id ${awb} copied.`, "success");
    } catch {
      toast("Could not copy the tracking id.", "error");
    }
  };

  const downloadInvoice = async (order: Order) => {
    setInvoiceFor(order.id);
    try {
      const html = await api.myInvoiceHtml(order.id);
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      const win = window.open(url, "_blank");
      if (!win) {
        URL.revokeObjectURL(url);
        toast("Allow pop-ups for this site to open your invoice.", "error");
        return;
      }
      // The new tab needs a moment to load the document before the blob is freed.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      toast(
        err instanceof ApiError && err.status === 409
          ? "Your invoice is available once the order is confirmed."
          : errorMessage(err, "Could not load your invoice."),
        "error"
      );
    } finally {
      setInvoiceFor(null);
    }
  };

  if (isLoading) return <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-32 skeleton" />)}</div>;
  if (isError) {
    return (
      <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-8 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-alert-500" />
        <p className="mt-2 font-medium">Couldn&apos;t load your orders</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
      </div>
    );
  }

  const orders = data?.items ?? [];
  if (orders.length === 0) {
    return (
      <div className="rounded-xl border bg-white p-10 text-center">
        <Package className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
        <p className="mt-3 font-semibold">No orders yet</p>
        <p className="mt-1 text-sm text-muted-foreground">When you place an order it will show up here.</p>
        <Button asChild className="mt-4"><Link href="/products">Start Shopping</Link></Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {orders.map((o) => {
        const canReturn = RETURNABLE_STATUSES.has(o.status);
        return (
          <Card key={o.id}>
            <CardContent className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{o.order_number}</p>
                    <Badge variant={STATUS_BADGE[o.status] ?? "info"}>{titleCase(o.status)}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Placed on {fmtDate(o.created_at)} · {o.items.length} item{o.items.length === 1 ? "" : "s"}</p>
                  <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{o.items.map((i) => `${i.product_name} × ${i.quantity}`).join(", ")}</p>

                  {(o.courier_provider || o.awb) && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                      {o.courier_provider && (
                        <span className="inline-flex items-center gap-1.5">
                          <Truck className="h-3.5 w-3.5" /> {courierLabel(o.courier_provider)}
                        </span>
                      )}
                      {o.awb && (
                        <span className="inline-flex items-center gap-1">
                          <span>AWB</span>
                          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">{o.awb}</code>
                          <button
                            type="button"
                            onClick={() => copyAwb(o.awb!)}
                            aria-label={`Copy AWB ${o.awb}`}
                            title="Copy tracking id"
                            className="rounded p-1 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                          >
                            {copiedAwb === o.awb ? <Check className="h-3.5 w-3.5 text-heal-600" /> : <Copy className="h-3.5 w-3.5" />}
                          </button>
                        </span>
                      )}
                      {o.estimated_delivery && <span>ETA {fmtDate(o.estimated_delivery)}</span>}
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <p className="text-lg font-bold">{formatINR(o.total)}</p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
                <Button asChild size="sm" variant="outline">
                  <Link href={`/track?order_id=${o.id}`}>Track order</Link>
                </Button>
                <Button size="sm" variant="outline" onClick={() => downloadInvoice(o)} disabled={invoiceFor === o.id}>
                  {invoiceFor === o.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Invoice
                </Button>
                {canReturn && (
                  <Button size="sm" variant="outline" onClick={() => setReturnFor(o)}>
                    <RotateCcw className="h-3.5 w-3.5" /> Return
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}

      {returnFor && <ReturnDialog order={returnFor} onClose={() => setReturnFor(null)} />}
    </div>
  );
}

/* ----------------------------------------------------------- return dialog */
function ReturnDialog({ order, onClose }: { order: Order; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState(1);
  const [resolution, setResolution] = useState<"refund" | "replace">("refund");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const returnableQ = useQuery({
    queryKey: ["orders", order.id, "returnable"],
    queryFn: () => api.myReturnableItems(order.id),
  });
  const returnsQ = useQuery({
    queryKey: ["orders", order.id, "returns"],
    queryFn: () => api.myReturns(order.id),
  });

  const returnableItems = (returnableQ.data?.items ?? []).filter((item) => item.returnable_quantity > 0);
  const selected = returnableItems.find((item) => item.order_item_id === itemId) ?? null;

  useEffect(() => {
    if (returnableItems.length === 0) {
      if (itemId) setItemId("");
      return;
    }
    if (!returnableItems.some((item) => item.order_item_id === itemId)) {
      setItemId(returnableItems[0].order_item_id);
      setQty(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnableQ.data]);

  const chooseItem = (nextId: string) => {
    setItemId(nextId);
    setQty(1);
  };

  const changeQty = (value: number) => {
    const max = selected?.returnable_quantity ?? 1;
    setQty(Math.min(Math.max(1, Number.isFinite(value) ? Math.floor(value) : 1), max));
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) {
      setFormError("Select an item to return.");
      return;
    }
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setFormError("Please tell us why you are returning this item (at least 3 characters).");
      return;
    }
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await api.requestReturn(order.id, {
        order_item_id: selected.order_item_id,
        quantity: qty,
        reason: trimmed,
        resolution,
      });
      toast(`Return ${result.return_number} requested. We'll email you the next steps.`, "success");
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["orders", order.id, "returnable"] });
      qc.invalidateQueries({ queryKey: ["orders", order.id, "returns"] });
      onClose();
    } catch (err) {
      setFormError(errorMessage(err, "Could not submit your return request."));
      setSubmitting(false);
    }
  };

  const existingReturns = returnsQ.data?.items ?? [];

  return (
    <Dialog
      title="Request a return"
      description={`Return an item from ${order.order_number}.`}
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      {returnableQ.isLoading ? (
        <div className="space-y-2" aria-busy="true" aria-label="Checking returnable items">
          <div className="h-9 skeleton" />
          <div className="h-9 skeleton" />
        </div>
      ) : returnableQ.isError ? (
        <div className="space-y-2">
          <p className={inlineErrorClass}>{errorMessage(returnableQ.error, "Could not load the returnable items for this order.")}</p>
          <Button size="sm" variant="outline" onClick={() => returnableQ.refetch()}>Retry</Button>
        </div>
      ) : returnableQ.data && !returnableQ.data.can_request ? (
        <p className={inlineErrorClass}>
          This order is {titleCase(returnableQ.data.order.status)} and can no longer be returned.
        </p>
      ) : returnableItems.length === 0 ? (
        <p className={inlineErrorClass}>
          Every item on this order has already been returned, so there is nothing left to return.
        </p>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {formError && (
            <p role="alert" className={cn(inlineErrorClass, "flex items-start gap-2")}>
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{formError}</span>
            </p>
          )}

          <div>
            <label htmlFor="return-item" className={labelClass}>Item</label>
            <select
              id="return-item"
              className={selectClass}
              value={itemId}
              onChange={(e) => chooseItem(e.target.value)}
              disabled={submitting}
            >
              {returnableItems.map((item) => (
                <option key={item.order_item_id} value={item.order_item_id}>
                  {item.product_name}
                  {item.sku ? ` (${item.sku})` : ""} · {item.returnable_quantity} returnable
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="return-qty" className={labelClass}>Quantity</label>
              <Input
                id="return-qty"
                type="number"
                min={1}
                max={selected?.returnable_quantity ?? 1}
                value={qty}
                onChange={(e) => changeQty(Number(e.target.value))}
                disabled={submitting}
              />
              <p className="mt-1 text-[11px] text-muted-foreground">
                {selected?.returnable_quantity ?? 0} of {selected?.ordered_quantity ?? 0} unit(s) can be returned.
              </p>
            </div>
            <div>
              <label htmlFor="return-resolution" className={labelClass}>Resolution</label>
              <select
                id="return-resolution"
                className={selectClass}
                value={resolution}
                onChange={(e) => setResolution(e.target.value as "refund" | "replace")}
                disabled={submitting}
              >
                <option value="refund">Refund</option>
                <option value="replace">Replacement</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="return-reason" className={labelClass}>
                Reason <span className="text-alert-600">*</span>
              </label>
              <span className="mb-1.5 text-[11px] text-muted-foreground">{reason.trim().length}/3</span>
            </div>
            <textarea
              id="return-reason"
              className={textareaClass}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Tell us what went wrong with this item."
              required
              minLength={3}
              disabled={submitting}
            />
          </div>

          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button type="submit" disabled={submitting || reason.trim().length < 3}>
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              {submitting ? "Submitting…" : "Submit return"}
            </Button>
            <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      <div className="mt-4 border-t pt-3">
        <p className="text-sm font-medium">Your return requests</p>
        {returnsQ.isLoading ? (
          <div className="mt-2 space-y-2" aria-busy="true" aria-label="Loading return requests">
            <div className="h-6 skeleton" />
            <div className="h-6 skeleton" />
          </div>
        ) : returnsQ.isError ? (
          <p className="mt-1 text-xs text-muted-foreground">Could not load previous returns for this order.</p>
        ) : existingReturns.length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">No returns have been raised for this order yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {existingReturns.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2.5 text-xs">
                <div className="min-w-0">
                  <p className="font-medium">{r.return_number}</p>
                  <p className="mt-0.5 text-muted-foreground">{r.item.product_name} × {r.quantity}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={STATUS_BADGE[r.status] ?? "info"}>{titleCase(r.status)}</Badge>
                  {r.refund_amount && <span className="font-medium">{formatINR(r.refund_amount)}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}

/* ----------------------------------------------------------------- dialog */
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
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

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
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="return-dialog-title"
        className="w-full max-w-lg rounded-xl border bg-white shadow-xl focus:outline-none"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b p-4">
          <div>
            <h2 id="return-dialog-title" className="font-semibold">{title}</h2>
            {description && <p className="mt-1 text-xs text-muted-foreground">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------- addresses */
function AddressesTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [showForm, setShowForm] = useState(false);
  const { data: addresses, isLoading } = useQuery({ queryKey: ["addresses"], queryFn: api.addresses });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AddressFormValues>({ defaultValues: { full_name: "", phone: "", line1: "", city: "", state: "", pincode: "" }, resolver: zodResolver(addressSchema) });

  const createAddress = useMutation({
    mutationFn: (values: AddressFormValues) => api.createAddress(values),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["addresses"] });
      toast("Address saved", "success");
      reset();
      setShowForm(false);
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  return (
    <div className="space-y-4">
      {!showForm ? (
        <Button onClick={() => setShowForm(true)}><Plus className="h-4 w-4" /> Add New Address</Button>
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Add a new address</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit((v) => createAddress.mutate(v))} noValidate className="grid gap-4 sm:grid-cols-2">
              {[
                { id: "full_name", label: "Full name", placeholder: "Recipient's name" },
                { id: "phone", label: "Mobile number", placeholder: "10-digit mobile number" },
                { id: "line1", label: "Address", placeholder: "House no, street, area", wide: true },
                { id: "city", label: "City", placeholder: "City" },
                { id: "state", label: "State", placeholder: "State" },
                { id: "pincode", label: "PIN code", placeholder: "6-digit PIN code" },
              ].map((f) => (
                <div key={f.id} className={f.wide ? "sm:col-span-2" : undefined}>
                  <label htmlFor={`addr-${f.id}`} className="mb-1.5 block text-sm font-medium">{f.label}</label>
                  <Input id={`addr-${f.id}`} placeholder={f.placeholder} {...register(f.id as keyof AddressFormValues)} />
                  {errors[f.id as keyof AddressFormValues]?.message && (
                    <p role="alert" className="mt-1 text-xs text-alert-600">{errors[f.id as keyof AddressFormValues]?.message}</p>
                  )}
                </div>
              ))}
              <div className="flex gap-3 sm:col-span-2">
                <Button type="submit" disabled={createAddress.isPending}>{createAddress.isPending ? "Saving…" : "Save Address"}</Button>
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="space-y-3">{Array.from({ length: 2 }).map((_, i) => <div key={i} className="h-28 skeleton" />)}</div>
      ) : (addresses ?? []).length === 0 ? (
        <div className="rounded-xl border bg-white p-8 text-center">
          <MapPin className="mx-auto h-10 w-10 text-muted-foreground opacity-60" />
          <p className="mt-2 font-medium">No saved addresses</p>
          <p className="text-sm text-muted-foreground">Add an address to speed up your checkout.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {(addresses ?? []).map((a) => (
            <Card key={a.id}>
              <CardContent className="p-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{a.full_name}</p>
                  {a.is_default && <Badge variant="success">Default</Badge>}
                </div>
                <p className="mt-1 text-muted-foreground">{a.line1}</p>
                <p className="text-muted-foreground">{a.city}, {a.state} — {a.pincode}</p>
                <p className="mt-1 text-muted-foreground">{a.phone}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------- prescriptions */
function PrescriptionsTab() {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["prescriptions"], queryFn: api.myPrescriptions });

  if (isLoading) return <div className="space-y-3">{Array.from({ length: 2 }).map((_, i) => <div key={i} className="h-24 skeleton" />)}</div>;
  if (isError) {
    return (
      <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-8 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-alert-500" />
        <p className="mt-2 font-medium">Couldn&apos;t load your prescriptions</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
      </div>
    );
  }

  const items = data ?? [];
  if (items.length === 0) {
    return (
      <div className="rounded-xl border bg-white p-10 text-center">
        <FileText className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
        <p className="mt-3 font-semibold">No prescriptions uploaded</p>
        <p className="mt-1 text-sm text-muted-foreground">Prescriptions you upload for Rx items will appear here for verification.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((rx) => (
        <Card key={rx.id}>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium capitalize">{String(rx.document_type || "document").replace("/", " ")}</p>
                <Badge variant={STATUS_BADGE[rx.status] ?? "info"}>{titleCase(String(rx.status))}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Uploaded on {fmtDate(rx.created_at)}</p>
              {rx.rejection_reason && <p className="mt-1 text-xs text-alert-600">Reason: {rx.rejection_reason}</p>}
            </div>
            {rx.order_id && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/track?order_id=${rx.order_id}`}>View order</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- profile */
function ProfileTab({ onLogout }: { onLogout: () => void }) {
  const { user } = useAuth();
  const roleLabel = useMemo(() => (user?.role ? titleCase(user.role) : "Customer"), [user]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><UserRound className="h-4 w-4 text-brand-600" /> Profile</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Name</dt><dd className="font-medium">{user?.full_name || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Email</dt><dd className="font-medium">{user?.email}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Phone</dt><dd className="font-medium">{user?.phone || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Account type</dt><dd><Badge variant="info">{roleLabel}</Badge></dd></div>
        </dl>
        <p className="flex items-center gap-1.5 border-t pt-3 text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-heal-600" /> Your account is protected with secure token-based authentication.
        </p>
        <Button variant="outline" className="text-alert-600 hover:bg-alert-500/5" onClick={onLogout}>
          <LogOut className="h-4 w-4" /> Sign Out
        </Button>
      </CardContent>
    </Card>
  );
}
