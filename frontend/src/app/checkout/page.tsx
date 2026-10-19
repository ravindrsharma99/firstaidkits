"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  Banknote,
  Bike,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  CreditCard,
  Landmark,
  MapPin,
  Pencil,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Store,
  Truck,
  Zap,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { Order, User } from "@/lib/types";
import { formatINR, cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { useSiteConfig } from "@/lib/site-config";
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

const STEPS = ["Address", "Delivery", "Payment", "Review"];
const PENDING_ORDER_KEY = "fap_pending_order";

const DELIVERY_METHODS = [
  { id: "standard", name: "Standard Delivery", eta: "3–5 business days", desc: "Tracked doorstep delivery", icon: Truck },
  { id: "express", name: "Express Delivery", eta: "1–2 business days", desc: "Priority handling & dispatch", icon: Zap },
  { id: "same_day", name: "Same-Day Delivery", eta: "Within 6 hours", desc: "Available in select metros", icon: Bike },
  { id: "scheduled", name: "Scheduled Slot", eta: "Pick a convenient day", desc: "Choose your delivery day at confirmation", icon: CalendarClock },
  { id: "store_pickup", name: "Store Pickup", eta: "Ready in 4 hours", desc: "Collect from our store · no delivery charge", icon: Store },
];

const PAYMENT_METHODS = [
  { id: "upi", name: "UPI", desc: "Pay via any UPI app — GPay, PhonePe, Paytm", icon: Smartphone },
  { id: "card", name: "Credit / Debit Card", desc: "Visa, Mastercard, RuPay", icon: CreditCard },
  { id: "netbanking", name: "Net Banking", desc: "All major Indian banks", icon: Landmark },
  { id: "cod", name: "Cash on Delivery", desc: "Pay at your door · ₹30 COD fee applies", icon: Banknote },
];

const selectCls =
  "h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

interface AddressValues {
  full_name: string;
  phone: string;
  line1: string;
  city: string;
  state: string;
  pincode: string;
  email?: string;
}

function Field({ label, htmlFor, error, children }: { label: string; htmlFor: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-medium">
        {label}
      </label>
      {children}
      {error && (
        <p role="alert" className="mt-1 text-xs text-alert-600">
          {error}
        </p>
      )}
    </div>
  );
}

function AddressStep({ user, onDone }: { user: User | null; onDone: (values: AddressValues) => void }) {
  const requireEmail = !user;
  const schema = useMemo(
    () =>
      z.object({
        full_name: z.string().trim().min(2, "Enter the recipient's full name"),
        phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"),
        line1: z.string().trim().min(4, "Enter your complete address"),
        city: z.string().trim().min(2, "Enter your city"),
        state: z.string().trim().min(2, "Enter your state"),
        pincode: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit PIN code"),
        email: requireEmail
          ? z.string().trim().min(1, "Email is required").email("Enter a valid email")
          : z.string().optional(),
      }),
    [requireEmail]
  );

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AddressValues>({
    defaultValues: {
      full_name: user?.full_name ?? "",
      phone: user?.phone ?? "",
      line1: "",
      city: "",
      state: "",
      pincode: "",
      email: user?.email ?? "",
    },
    resolver: zodResolver(schema),
  });

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="flex items-center gap-2">
          <MapPin className="h-5 w-5 text-brand-600" /> Delivery Address
        </CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit(onDone)} noValidate className="grid gap-4 sm:grid-cols-2">
          {requireEmail && (
            <div className="sm:col-span-2">
              <Field label="Email (for order updates)" htmlFor="email" error={errors.email?.message}>
                <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" {...register("email")} />
              </Field>
            </div>
          )}
          <Field label="Full name" htmlFor="full_name" error={errors.full_name?.message}>
            <Input id="full_name" autoComplete="name" placeholder="Recipient's name" {...register("full_name")} />
          </Field>
          <Field label="Mobile number" htmlFor="phone" error={errors.phone?.message}>
            <Input id="phone" inputMode="numeric" autoComplete="tel" placeholder="10-digit mobile number" {...register("phone")} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Address (house no, street, area)" htmlFor="line1" error={errors.line1?.message}>
              <Input id="line1" autoComplete="street-address" placeholder="Flat / House no, street, area" {...register("line1")} />
            </Field>
          </div>
          <Field label="City" htmlFor="city" error={errors.city?.message}>
            <Input id="city" autoComplete="address-level2" placeholder="City" {...register("city")} />
          </Field>
          <Field label="State" htmlFor="state" error={errors.state?.message}>
            <Input id="state" autoComplete="address-level1" placeholder="State" {...register("state")} />
          </Field>
          <Field label="PIN code" htmlFor="pincode" error={errors.pincode?.message}>
            <Input id="pincode" inputMode="numeric" maxLength={6} autoComplete="postal-code" placeholder="6-digit PIN code" {...register("pincode")} />
          </Field>
          <div className="flex items-end">
            <Button type="submit" className="w-full sm:w-auto">
              Deliver to this address
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

export default function CheckoutPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  const { config } = useSiteConfig();
  const codEnabled = config.payments.cod_enabled;
  const guestCheckoutEnabled = config.features.guest_checkout;

  const [step, setStep] = useState(0);
  const [address, setAddress] = useState<AddressValues | null>(null);
  const [deliveryMethod, setDeliveryMethod] = useState("standard");
  const [quotePin, setQuotePin] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("upi");
  const [placedOrder, setPlacedOrder] = useState<Order | null>(null);
  const [payError, setPayError] = useState<{ message: string; needsAuth: boolean } | null>(null);
  const [restoring, setRestoring] = useState(true);
  const restoreRan = useRef(false);

  // If COD is switched off mid-session, fall back to an online payment method.
  useEffect(() => {
    if (!codEnabled && paymentMethod === "cod") setPaymentMethod("upi");
  }, [codEnabled, paymentMethod]);

  const paymentMethods = useMemo(
    () => PAYMENT_METHODS.filter((m) => m.id !== "cod" || codEnabled),
    [codEnabled]
  );

  const { data: cart, isLoading: cartLoading, isError: cartError, refetch: refetchCart } = useQuery({
    queryKey: ["cart"],
    queryFn: api.cart,
  });

  // Restore a pending (placed but unpaid) order after a refresh / sign-in round trip.
  useEffect(() => {
    if (authLoading || restoreRan.current) return;
    restoreRan.current = true;
    try {
      const raw = sessionStorage.getItem(PENDING_ORDER_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Order;
        if (parsed && parsed.id && parsed.order_number) setPlacedOrder(parsed);
        else sessionStorage.removeItem(PENDING_ORDER_KEY);
      }
    } catch {
      sessionStorage.removeItem(PENDING_ORDER_KEY);
    }
    setRestoring(false);
  }, [authLoading]);

  const lines = useMemo(
    () =>
      (cart?.items ?? []).map((i) => ({
        product_id: i.product_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
        weight_grams: i.product?.weight_grams,
        requires_prescription: i.product?.requires_prescription ?? false,
      })),
    [cart]
  );
  const linesSignature = lines.map((l) => `${l.product_id}x${l.quantity}`).join(",");
  const pinValid = /^\d{6}$/.test(quotePin);
  const needQuote = deliveryMethod !== "store_pickup";

  const quoteQ = useQuery({
    queryKey: ["shipping-quote", quotePin, deliveryMethod, linesSignature, cart?.subtotal],
    queryFn: () => api.shippingQuote(quotePin, deliveryMethod, lines),
    enabled: !!cart && lines.length > 0 && pinValid && needQuote,
    retry: false,
    staleTime: 60_000,
  });
  const quote = quoteQ.data;

  const placeOrder = useMutation({
    mutationFn: async () => {
      const order = await api.createOrder({
        address: address
          ? {
              full_name: address.full_name,
              phone: address.phone,
              line1: address.line1,
              city: address.city,
              state: address.state,
              pincode: address.pincode,
            }
          : undefined,
        delivery_method: deliveryMethod,
        payment_method: paymentMethod,
        coupon_code: cart?.coupon_code || undefined,
        guest_email: user ? undefined : address?.email || undefined,
        quote_id: quote && quote.serviceable ? quote.quote_id : undefined,
      });
      // Best-effort: create the gateway payment order (requires a signed-in account).
      try {
        await api.createPaymentOrder(order.id);
      } catch {
        /* mock completion below works regardless */
      }
      return order;
    },
    onSuccess: (order) => {
      setPlacedOrder(order);
      setPayError(null);
      try {
        sessionStorage.setItem(PENDING_ORDER_KEY, JSON.stringify(order));
      } catch {}
      qc.invalidateQueries({ queryKey: ["cart"] });
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const completePayment = useMutation({
    mutationFn: () => api.mockCompletePayment(placedOrder!.id),
    onSuccess: () => {
      try {
        sessionStorage.removeItem(PENDING_ORDER_KEY);
      } catch {}
      qc.invalidateQueries({ queryKey: ["cart"] });
      router.push(`/order-confirmed?order_id=${placedOrder!.id}`);
    },
    onError: (e: Error) => {
      const needsAuth = (e as ApiError).status === 401 || (e as ApiError).status === 403;
      setPayError({ message: e.message, needsAuth });
      toast(e.message, "error");
    },
  });

  const loading = authLoading || cartLoading || restoring;

  if (loading) {
    return (
      <div className="container-px py-10">
        <div className="h-9 w-40 skeleton mb-8" />
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="h-96 skeleton" />
          <div className="h-72 skeleton" />
        </div>
      </div>
    );
  }

  // ---- Guest checkout disabled ----
  if (!user && !guestCheckoutEnabled) {
    return (
      <div className="container-px py-16">
        <div className="mx-auto max-w-md rounded-xl border bg-white p-10 text-center">
          <ShieldCheck className="mx-auto h-12 w-12 text-brand-600" />
          <h1 className="mt-4 text-2xl font-bold">Sign in to continue</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Guest checkout is currently unavailable. Please sign in to place your order — your cart is saved.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Button asChild>
              <Link href="/login?next=/checkout">Sign in</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/register?next=/checkout">Create an account</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // ---- Payment completion screen (order already placed) ----
  if (placedOrder) {
    const o = placedOrder;
    return (
      <div className="container-px py-12">
        <div className="mx-auto max-w-2xl">
          <Card>
            <CardContent className="p-8 text-center">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-700">
                <ShieldCheck className="h-7 w-7" />
              </div>
              <h1 className="mt-4 text-2xl font-bold">Order {o.order_number} placed</h1>
              <p className="mt-1 text-sm text-muted-foreground">Complete the payment to confirm your order.</p>

              <dl className="mx-auto mt-6 max-w-sm space-y-2 text-left text-sm">
                <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="font-medium">{formatINR(o.subtotal)}</dd></div>
                {Number(o.discount_amount) > 0 && (
                  <div className="flex justify-between text-heal-700"><dt>Discount</dt><dd className="font-medium">−{formatINR(o.discount_amount)}</dd></div>
                )}
                <div className="flex justify-between"><dt className="text-muted-foreground">Delivery</dt><dd className="font-medium">{Number(o.shipping_charge) > 0 ? formatINR(o.shipping_charge) : "FREE"}</dd></div>
                {Number(o.cod_fee) > 0 && (
                  <div className="flex justify-between"><dt className="text-muted-foreground">COD fee</dt><dd className="font-medium">{formatINR(o.cod_fee)}</dd></div>
                )}
                <div className="flex justify-between border-t pt-2 text-base"><dt className="font-semibold">Total payable</dt><dd className="font-extrabold">{formatINR(o.total)}</dd></div>
              </dl>

              <Button size="lg" className="mt-6 w-full sm:w-auto" disabled={completePayment.isPending} onClick={() => completePayment.mutate()}>
                {completePayment.isPending ? "Completing payment…" : "Complete Payment (Mock)"}
              </Button>
              <p className="mt-2 text-xs text-muted-foreground">Development mode — simulates a successful payment instantly.</p>

              {payError && (
                <div className="mt-4 rounded-lg border border-alert-500/40 bg-alert-500/5 p-4 text-sm text-alert-600">
                  <p className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {payError.message}</p>
                  {payError.needsAuth && (
                    <Button asChild size="sm" className="mt-3">
                      <Link href="/login?next=/checkout">Sign in to complete payment</Link>
                    </Button>
                  )}
                </div>
              )}

              <div className="mt-6 flex flex-wrap justify-center gap-3 text-sm">
                <Button asChild variant="outline" size="sm">
                  <Link href={`/track?order_id=${o.id}`}>Track this order</Link>
                </Button>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/products">Continue shopping</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  // ---- Empty cart ----
  if (cartError || !cart) {
    return (
      <div className="container-px py-16 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-alert-500" />
        <h1 className="mt-3 text-xl font-bold">Couldn&apos;t load your cart</h1>
        <Button className="mt-4" variant="outline" onClick={() => refetchCart()}>Retry</Button>
      </div>
    );
  }
  if (cart.items.length === 0) {
    return (
      <div className="container-px py-16">
        <div className="mx-auto max-w-md rounded-xl border bg-white p-10 text-center">
          <ShoppingCart className="mx-auto h-12 w-12 text-muted-foreground opacity-50" />
          <h1 className="mt-4 text-2xl font-bold">Your cart is empty</h1>
          <p className="mt-2 text-sm text-muted-foreground">Add some products before checking out.</p>
          <Button asChild className="mt-6"><Link href="/products">Browse Products</Link></Button>
        </div>
      </div>
    );
  }

  const canContinueDelivery = !needQuote || (!!quote && quote.serviceable);

  return (
    <div className="container-px py-10">
      <h1 className="mb-6 text-2xl font-bold md:text-3xl">Checkout</h1>

      {/* Step indicator */}
      <ol aria-label="Checkout progress" className="mb-8 flex items-center">
        {STEPS.map((label, i) => (
          <li key={label} className={cn("flex items-center", i < STEPS.length - 1 && "flex-1")}>
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 text-xs font-bold",
                  i < step ? "border-brand-600 bg-brand-600 text-white" : i === step ? "border-brand-600 bg-brand-50 text-brand-700" : "border-border bg-white text-muted-foreground"
                )}
              >
                {i < step ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
              </span>
              <span className={cn("hidden text-xs font-medium sm:inline", i === step ? "text-foreground" : "text-muted-foreground")}>{label}</span>
            </div>
            {i < STEPS.length - 1 && <div className={cn("mx-3 h-0.5 flex-1 rounded", i < step ? "bg-brand-600" : "bg-border")} />}
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div>
          {/* Step 1 — address */}
          {step === 0 && (
            <AddressStep
              user={user}
              onDone={(values) => {
                setAddress(values);
                setQuotePin((p) => p || values.pincode);
                setStep(1);
              }}
            />
          )}

          {/* Step 2 — delivery */}
          {step === 1 && (
            <Card>
              <CardHeader className="pb-4">
                <CardTitle className="flex items-center gap-2"><Truck className="h-5 w-5 text-brand-600" /> Delivery Method</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div>
                  <label htmlFor="quote-pin" className="mb-1.5 block text-sm font-medium">
                    Delivery PIN code
                  </label>
                  <div className="flex max-w-xs items-center gap-2">
                    <Input
                      id="quote-pin"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="6-digit PIN code"
                      value={quotePin}
                      onChange={(e) => setQuotePin(e.target.value.replace(/\D/g, ""))}
                    />
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">Charges are recalculated by the server for your final address PIN code.</p>
                </div>

                <fieldset>
                  <legend className="mb-2 text-sm font-medium">Choose how you want it delivered</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {DELIVERY_METHODS.map((m) => {
                      const selected = deliveryMethod === m.id;
                      return (
                        <label
                          key={m.id}
                          className={cn(
                            "flex cursor-pointer items-start gap-3 rounded-lg border p-4 transition-colors",
                            selected ? "border-brand-600 bg-brand-50 ring-1 ring-brand-600" : "hover:border-brand-300"
                          )}
                        >
                          <input
                            type="radio"
                            name="delivery_method"
                            value={m.id}
                            checked={selected}
                            onChange={() => setDeliveryMethod(m.id)}
                            className="mt-1 h-4 w-4 accent-brand-600"
                          />
                          <span className="min-w-0">
                            <span className="flex items-center gap-1.5 text-sm font-semibold">
                              <m.icon className="h-4 w-4 text-brand-600" /> {m.name}
                            </span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">{m.desc}</span>
                            <span className="mt-1 block text-xs font-medium text-heal-700">{m.eta}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>

                {/* Quote */}
                {needQuote && (
                  <div className="rounded-lg border bg-muted/30 p-4">
                    {quoteQ.isFetching ? (
                      <p className="text-sm text-muted-foreground">Getting the best delivery rate…</p>
                    ) : quoteQ.isError ? (
                      <div className="flex items-start gap-2 text-sm text-alert-600">
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <div>
                          <p>{(quoteQ.error as Error).message}</p>
                          <Button size="sm" variant="outline" className="mt-2" onClick={() => quoteQ.refetch()}>Retry</Button>
                        </div>
                      </div>
                    ) : quote ? (
                      quote.serviceable ? (
                        <div className="space-y-2 text-sm">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-medium">Delivery charge</span>
                            <span className="flex items-center gap-2">
                              {quote.free_shipping_applied && <Badge variant="success">FREE shipping applied</Badge>}
                              <span className="text-lg font-bold">{Number(quote.customer_shipping_charge) > 0 ? formatINR(quote.customer_shipping_charge) : <span className="text-heal-700">FREE</span>}</span>
                            </span>
                          </div>
                          {quote.courier_name && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                              <span>Courier</span>
                              <span className="font-medium text-foreground">{quote.courier_name}</span>
                            </div>
                          )}
                          {quote.eta_days != null && (
                            <div className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
                              <span>Estimated delivery</span>
                              <span className="font-medium text-foreground">{quote.eta_days} day{quote.eta_days === 1 ? "" : "s"}</span>
                            </div>
                          )}
                          {!quote.free_shipping_applied && quote.free_shipping_eligible === false && quote.amount_to_free_shipping && (
                            <p className="text-xs text-brand-700">Add {formatINR(quote.amount_to_free_shipping)} more to unlock FREE delivery.</p>
                          )}
                          <p className="text-xs text-muted-foreground">Server-computed quote — the final charge is confirmed when the order is placed.</p>
                        </div>
                      ) : (
                        <p className="flex items-start gap-2 text-sm text-alert-600">
                          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {quote.message || "This PIN code is not serviceable. Try another delivery option."}
                        </p>
                      )
                    ) : (
                      <p className="text-sm text-muted-foreground">Enter a PIN code to see delivery options and charges.</p>
                    )}
                  </div>
                )}
                {!needQuote && (
                  <p className="rounded-lg border border-heal-300 bg-heal-50 p-3 text-sm text-heal-800">
                    Store pickup is free — we&apos;ll notify you when your order is ready to collect.
                  </p>
                )}

                <div className="flex gap-3">
                  <Button variant="outline" onClick={() => setStep(0)}><ChevronLeft className="h-4 w-4" /> Back</Button>
                  <Button disabled={!canContinueDelivery || quoteQ.isFetching} onClick={() => setStep(2)}>
                    Continue to Payment
                  </Button>
                </div>
                {!canContinueDelivery && needQuote && (
                  <p className="text-xs text-muted-foreground">Select a serviceable PIN code and delivery option to continue.</p>
                )}
              </CardContent>
            </Card>
          )}

          {/* Step 3 — payment */}
          {step === 2 && (
            <Card>
              <CardHeader className="pb-4">
                <CardTitle className="flex items-center gap-2"><CreditCard className="h-5 w-5 text-brand-600" /> Payment Method</CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-2">
                  {paymentMethods.map((m) => {
                    const selected = paymentMethod === m.id;
                    return (
                      <label
                        key={m.id}
                        className={cn(
                          "flex cursor-pointer items-start gap-3 rounded-lg border p-4 transition-colors",
                          selected ? "border-brand-600 bg-brand-50 ring-1 ring-brand-600" : "hover:border-brand-300"
                        )}
                      >
                        <input
                          type="radio"
                          name="payment_method"
                          value={m.id}
                          checked={selected}
                          onChange={() => setPaymentMethod(m.id)}
                          className="mt-1 h-4 w-4 accent-brand-600"
                        />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5 text-sm font-semibold">
                            <m.icon className="h-4 w-4 text-brand-600" /> {m.name}
                          </span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{m.desc}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>

                {!user && (
                  <div className="rounded-lg border border-brand-200 bg-brand-50 p-4 text-sm">
                    <p className="font-medium text-brand-900">You&apos;re checking out as a guest.</p>
                    <p className="mt-1 text-brand-800">
                      Payment completion requires a signed-in account.{" "}
                      <Link href="/login?next=/checkout" className="font-semibold underline">Sign in</Link> now to pay in one step — your cart stays intact.
                    </p>
                  </div>
                )}

                <div className="flex gap-3">
                  <Button variant="outline" onClick={() => setStep(1)}><ChevronLeft className="h-4 w-4" /> Back</Button>
                  <Button onClick={() => setStep(3)}>Review Order</Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Step 4 — review */}
          {step === 3 && address && (
            <div className="space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-base"><MapPin className="h-4 w-4 text-brand-600" /> Deliver to</CardTitle>
                    <Button variant="ghost" size="sm" onClick={() => setStep(0)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  </div>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">{address.full_name}</p>
                  <p>{address.line1}</p>
                  <p>{address.city}, {address.state} — {address.pincode}</p>
                  <p>{address.phone}{!user && address.email ? ` · ${address.email}` : ""}</p>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-base"><Truck className="h-4 w-4 text-brand-600" /> Delivery</CardTitle>
                    <Button variant="ghost" size="sm" onClick={() => setStep(1)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  </div>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">{DELIVERY_METHODS.find((m) => m.id === deliveryMethod)?.name}</p>
                  <p>{DELIVERY_METHODS.find((m) => m.id === deliveryMethod)?.eta}</p>
                  {needQuote && quote && quote.serviceable && (
                    <p className="mt-1">
                      Delivery charge:{" "}
                      <span className="font-medium text-foreground">
                        {Number(quote.customer_shipping_charge) > 0 ? formatINR(quote.customer_shipping_charge) : "FREE"}
                      </span>{" "}
                      via {quote.courier_name || "our courier partner"}
                    </p>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center gap-2 text-base"><CreditCard className="h-4 w-4 text-brand-600" /> Payment</CardTitle>
                    <Button variant="ghost" size="sm" onClick={() => setStep(2)}><Pencil className="h-3.5 w-3.5" /> Edit</Button>
                  </div>
                </CardHeader>
                <CardContent className="text-sm text-muted-foreground">
                  <p className="font-medium text-foreground">{PAYMENT_METHODS.find((m) => m.id === paymentMethod)?.name}</p>
                  {paymentMethod === "cod" && <p>A ₹30 COD fee is added by the server at order placement.</p>}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Items ({cart.items.length})</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  {cart.items.map((i) => (
                    <div key={i.id} className="flex justify-between gap-3">
                      <span className="line-clamp-1 text-muted-foreground">
                        {i.product?.name ?? "Item"} <span className="text-foreground">× {i.quantity}</span>
                      </span>
                      <span className="shrink-0 font-medium">{formatINR(Number(i.unit_price) * i.quantity)}</span>
                    </div>
                  ))}
                </CardContent>
              </Card>

              {config.maintenance_mode && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                  We&apos;re doing quick maintenance right now, so orders can&apos;t be placed. Your cart is saved —
                  please try again in a few minutes.
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row">
                <Button variant="outline" onClick={() => setStep(2)}><ChevronLeft className="h-4 w-4" /> Back</Button>
                <Button
                  size="lg"
                  className="flex-1"
                  disabled={placeOrder.isPending || config.maintenance_mode}
                  onClick={() => placeOrder.mutate()}
                >
                  {config.maintenance_mode ? "Checkout paused" : placeOrder.isPending ? "Placing order…" : "Place Order"}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Summary sidebar */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Order Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <dl className="space-y-2">
                <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="font-medium">{formatINR(cart.subtotal)}</dd></div>
                {Number(cart.discount_amount) > 0 && (
                  <div className="flex justify-between text-heal-700"><dt>Discount{cart.coupon_code ? ` (${cart.coupon_code})` : ""}</dt><dd className="font-medium">−{formatINR(cart.discount_amount)}</dd></div>
                )}
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Delivery</dt>
                  <dd className="font-medium">
                    {needQuote
                      ? quote && quote.serviceable
                        ? Number(quote.customer_shipping_charge) > 0
                          ? formatINR(quote.customer_shipping_charge)
                          : "FREE"
                        : <span className="text-xs text-muted-foreground">Set in step 2</span>
                      : <span className="text-xs text-muted-foreground">Store pickup</span>}
                  </dd>
                </div>
                {paymentMethod === "cod" && (
                  <div className="flex justify-between"><dt className="text-muted-foreground">COD fee</dt><dd className="text-xs text-muted-foreground">Added by server</dd></div>
                )}
                <div className="flex justify-between border-t pt-2">
                  <dt className="font-semibold">Estimated payable</dt>
                  <dd className="font-bold">
                    {formatINR(Number(cart.subtotal) - Number(cart.discount_amount) + (quote && quote.serviceable ? Number(quote.customer_shipping_charge) : 0))}
                  </dd>
                </div>
              </dl>
              <p className="text-[11px] text-muted-foreground">
                Estimates only — the final amount is computed and confirmed by the server when you place the order.
              </p>
              <div className="flex items-center gap-1.5 border-t pt-3 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-heal-600" /> Secure checkout · GST invoice included
              </div>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
