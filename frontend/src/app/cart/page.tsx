"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ArrowRight, Gift, ShieldCheck, ShoppingCart, Tag, Trash2, Truck } from "lucide-react";
import { api } from "@/lib/api";
import { formatINR, cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/components/toast";

export default function CartPage() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const router = useRouter();
  const [couponInput, setCouponInput] = useState("");

  const { data: cart, isLoading, isError, refetch } = useQuery({ queryKey: ["cart"], queryFn: api.cart });

  const updateQty = useMutation({
    mutationFn: ({ itemId, qty }: { itemId: string; qty: number }) => api.updateCartItem(itemId, qty),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["cart"] }),
    onError: (e: Error) => toast(e.message, "error"),
  });

  const removeItem = useMutation({
    mutationFn: (itemId: string) => api.removeCartItem(itemId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cart"] });
      toast("Item removed from cart", "info");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const applyCoupon = useMutation({
    mutationFn: (code: string) => api.applyCoupon(code),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cart"] });
      toast("Coupon applied successfully", "success");
      setCouponInput("");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  if (isLoading) {
    return (
      <div className="container-px py-10">
        <div className="h-9 w-40 skeleton mb-6" />
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="space-y-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-28 skeleton" />
            ))}
          </div>
          <div className="h-80 skeleton" />
        </div>
      </div>
    );
  }

  if (isError || !cart) {
    return (
      <div className="container-px py-16 text-center">
        <AlertCircle className="mx-auto h-10 w-10 text-alert-500" />
        <h1 className="mt-3 text-xl font-bold">Couldn&apos;t load your cart</h1>
        <Button className="mt-4" variant="outline" onClick={() => refetch()}>Retry</Button>
      </div>
    );
  }

  const items = cart.items ?? [];

  if (items.length === 0) {
    return (
      <div className="container-px py-16">
        <div className="mx-auto max-w-md rounded-xl border bg-white p-10 text-center">
          <ShoppingCart className="mx-auto h-14 w-14 text-muted-foreground opacity-50" />
          <h1 className="mt-4 text-2xl font-bold">Your cart is empty</h1>
          <p className="mt-2 text-sm text-muted-foreground">Looks like you haven&apos;t added anything yet. Explore our certified first-aid kits.</p>
          <div className="mt-6 flex flex-col gap-2">
            <Button asChild size="lg"><Link href="/products">Start Shopping</Link></Button>
            <Button asChild variant="outline"><Link href="/kit-builder">Build Your Own Kit</Link></Button>
          </div>
        </div>
      </div>
    );
  }

  const subtotal = Number(cart.subtotal);
  const threshold = cart.free_shipping_eligible ? subtotal : subtotal + Number(cart.amount_to_free_shipping ?? 0);
  const progress = cart.free_shipping_eligible ? 100 : threshold > 0 ? Math.min(100, Math.round((subtotal / threshold) * 100)) : 0;

  return (
    <div className="container-px py-10">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-2xl font-bold md:text-3xl">Your Cart</h1>
        <span className="text-sm text-muted-foreground">{items.length} item{items.length === 1 ? "" : "s"}</span>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        {/* Items */}
        <div className="space-y-3">
          {items.map((item) => {
            const product = item.product;
            const lineTotal = Number(item.unit_price) * item.quantity;
            const busy = updateQty.isPending && updateQty.variables?.itemId === item.id;
            return (
              <div key={item.id} className="flex gap-4 rounded-xl border bg-white p-4">
                <Link href={`/products/${product?.slug ?? ""}`} className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-muted/40">
                  {product?.images?.[0]?.url ? (
                    <Image src={product.images[0].url} alt={product.name} fill sizes="80px" className="object-cover" />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-muted-foreground"><ShoppingCart className="h-6 w-6 opacity-50" /></div>
                  )}
                </Link>

                <div className="flex min-w-0 flex-1 flex-col">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link href={`/products/${product?.slug ?? ""}`} className="line-clamp-2 text-sm font-medium hover:text-brand-700">
                        {product?.name ?? "Product"}
                      </Link>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {product?.brand ? `${product.brand} · ` : ""}Unit: {formatINR(item.unit_price)}
                      </p>
                      {product?.requires_prescription && <Badge variant="warning" className="mt-1">Rx required</Badge>}
                    </div>
                    <button
                      aria-label={`Remove ${product?.name ?? "item"}`}
                      className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-alert-500/10 hover:text-alert-600 disabled:opacity-50"
                      disabled={removeItem.isPending}
                      onClick={() => removeItem.mutate(item.id)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="mt-auto flex items-center justify-between pt-2">
                    <div className="flex items-center rounded-md border">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        className="h-9 w-9 text-lg hover:bg-muted disabled:opacity-50"
                        disabled={item.quantity <= 1 || updateQty.isPending}
                        onClick={() => updateQty.mutate({ itemId: item.id, qty: item.quantity - 1 })}
                      >
                        −
                      </button>
                      <span className={cn("w-9 text-center text-sm font-semibold", busy && "opacity-60")}>{item.quantity}</span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        className="h-9 w-9 text-lg hover:bg-muted disabled:opacity-50"
                        disabled={updateQty.isPending}
                        onClick={() => updateQty.mutate({ itemId: item.id, qty: item.quantity + 1 })}
                      >
                        +
                      </button>
                    </div>
                    <p className="text-base font-bold">{formatINR(lineTotal)}</p>
                  </div>
                </div>
              </div>
            );
          })}

          <Button asChild variant="ghost" className="text-brand-700">
            <Link href="/products">← Continue shopping</Link>
          </Button>
        </div>

        {/* Summary */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Order Summary</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Free shipping progress — hidden when the server sends no free-shipping nudge */}
              {(cart.free_shipping_eligible || cart.amount_to_free_shipping) && (
                <div className={cn("rounded-lg border p-3", cart.free_shipping_eligible ? "border-heal-300 bg-heal-50" : "border-brand-200 bg-brand-50")}>
                  <div className="flex items-center gap-2 text-sm font-medium">
                    <Truck className={cn("h-4 w-4", cart.free_shipping_eligible ? "text-heal-600" : "text-brand-600")} />
                    {cart.free_shipping_eligible ? (
                      <span className="text-heal-800">Your order qualifies for FREE delivery</span>
                    ) : (
                      <span className="text-brand-800">Add {formatINR(cart.amount_to_free_shipping ?? 0)} more to unlock FREE delivery</span>
                    )}
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-white">
                    <div
                      className={cn("h-full rounded-full transition-all", cart.free_shipping_eligible ? "bg-heal-500" : "bg-brand-600")}
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                </div>
              )}

              <dl className="space-y-2 text-sm">
                <div className="flex justify-between"><dt className="text-muted-foreground">Subtotal</dt><dd className="font-medium">{formatINR(cart.subtotal)}</dd></div>
                {Number(cart.discount_amount) > 0 && (
                  <div className="flex justify-between text-heal-700">
                    <dt className="flex items-center gap-1"><Tag className="h-3.5 w-3.5" /> Discount{cart.coupon_code ? ` (${cart.coupon_code})` : ""}</dt>
                    <dd className="font-medium">−{formatINR(cart.discount_amount)}</dd>
                  </div>
                )}
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Delivery</dt>
                  <dd className="font-medium">
                    {cart.estimated_shipping != null ? formatINR(cart.estimated_shipping) : <span className="text-xs text-muted-foreground">Calculated at checkout</span>}
                  </dd>
                </div>
                <div className="flex justify-between border-t pt-2 text-base">
                  <dt className="font-semibold">Estimated total</dt>
                  <dd className="font-bold">{formatINR(Number(cart.subtotal) - Number(cart.discount_amount))}</dd>
                </div>
              </dl>
              <p className="text-[11px] text-muted-foreground">Final payable amount (shipping, taxes &amp; fees) is confirmed by the server at checkout.</p>

              {/* Coupon */}
              <div>
                <label htmlFor="coupon" className="mb-1.5 block text-sm font-medium">Coupon</label>
                {cart.coupon_code ? (
                  <div className="flex items-center justify-between rounded-md border border-heal-300 bg-heal-50 px-3 py-2">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-heal-800"><Gift className="h-4 w-4" /> {cart.coupon_code}</span>
                    <Badge variant="success">Applied</Badge>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Input
                      id="coupon"
                      placeholder="Enter coupon code"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    />
                    <Button
                      variant="outline"
                      disabled={!couponInput.trim() || applyCoupon.isPending}
                      onClick={() => applyCoupon.mutate(couponInput.trim())}
                    >
                      {applyCoupon.isPending ? "Applying…" : "Apply"}
                    </Button>
                  </div>
                )}
              </div>

              <Button size="lg" className="w-full" onClick={() => router.push("/checkout")}>
                Proceed to Checkout <ArrowRight className="h-4 w-4" />
              </Button>

              <p className="flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5 text-heal-600" /> Secure checkout · GST invoice included
              </p>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
