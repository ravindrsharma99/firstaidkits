"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, MapPin, PackageCheck, ReceiptText, UserRound } from "lucide-react";
import { api } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export default function OrderConfirmedPage() {
  return (
    <Suspense fallback={<div className="container-px py-16"><div className="mx-auto h-96 max-w-lg skeleton" /></div>}>
      <OrderConfirmedInner />
    </Suspense>
  );
}

function OrderConfirmedInner() {
  const sp = useSearchParams();
  const orderId = sp.get("order_id");

  const { data: order } = useQuery({
    queryKey: ["order", orderId],
    queryFn: () => api.order(orderId!),
    enabled: !!orderId,
    retry: false,
  });

  if (!orderId) {
    return (
      <div className="container-px py-16 text-center">
        <h1 className="text-2xl font-bold">Order confirmation</h1>
        <p className="mt-2 text-sm text-muted-foreground">We couldn&apos;t find an order reference.</p>
        <Button asChild className="mt-6"><Link href="/products">Continue Shopping</Link></Button>
      </div>
    );
  }

  return (
    <div className="container-px py-14">
      <Card className="mx-auto max-w-xl">
        <CardContent className="p-8 text-center md:p-10">
          <div className="mx-auto grid h-20 w-20 place-items-center rounded-full bg-heal-100">
            <CheckCircle2 className="h-11 w-11 text-heal-600" strokeWidth={2.2} />
          </div>
          <h1 className="mt-5 text-2xl font-extrabold md:text-3xl">Thank you! Your order is confirmed.</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            A confirmation has been sent to your registered email. We&apos;ll start preparing it right away.
          </p>

          <div className="mx-auto mt-6 max-w-sm space-y-2 rounded-lg border bg-muted/30 p-4 text-left text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Order number</span>
              <span className="font-semibold">{order?.order_number ?? `#${orderId.slice(0, 8).toUpperCase()}`}</span>
            </div>
            {order && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Total paid</span>
                <span className="font-semibold">{formatINR(order.total)}</span>
              </div>
            )}
            {order?.status && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Status</span>
                <span className="font-semibold capitalize">{order.status.replace(/_/g, " ")}</span>
              </div>
            )}
          </div>

          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            <Button asChild size="lg">
              <Link href={`/track?order_id=${orderId}`}><MapPin className="h-4 w-4" /> Track your order</Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href="/account"><UserRound className="h-4 w-4" /> Go to My Account</Link>
            </Button>
          </div>

          <div className="mt-6 flex flex-wrap justify-center gap-4 text-sm text-muted-foreground">
            <Link href="/products" className="flex items-center gap-1 hover:text-brand-700"><PackageCheck className="h-4 w-4" /> Continue shopping</Link>
            <Link href="/corporate" className="flex items-center gap-1 hover:text-brand-700"><ReceiptText className="h-4 w-4" /> Corporate &amp; bulk orders</Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
