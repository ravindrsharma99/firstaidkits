"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, MapPin, PackageSearch, ShieldCheck, Truck, LogIn } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface HistoryEntry {
  from?: string | null;
  to: string;
  note?: string | null;
  at: string;
}
interface TrackingEvent {
  status: string;
  description?: string | null;
  location?: string | null;
  occurred_at?: string | null;
  is_mock?: boolean;
}
interface TrackInfo {
  order_number: string;
  status: string;
  history: HistoryEntry[];
  courier_name?: string | null;
  awb?: string | null;
  tracking: TrackingEvent[];
  estimated_delivery?: string | null;
}

const fmtDate = (v?: string | null) =>
  v
    ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : "";

const titleCase = (v: string) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default function TrackPage() {
  return (
    <Suspense fallback={<TrackSkeleton />}>
      <TrackInner />
    </Suspense>
  );
}

function TrackSkeleton() {
  return (
    <div className="container-px py-10">
      <div className="h-9 w-56 skeleton mb-6" />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="h-96 skeleton" />
        <div className="h-64 skeleton" />
      </div>
    </div>
  );
}

function SignInCard({ next, message }: { next: string; message: string }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border bg-white p-8 text-center">
      <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-700">
        <ShieldCheck className="h-6 w-6" />
      </div>
      <p className="mt-4 font-semibold">Sign in to continue</p>
      <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      <Button asChild className="mt-5">
        <Link href={`/login?next=${encodeURIComponent(next)}`}><LogIn className="h-4 w-4" /> Sign in</Link>
      </Button>
    </div>
  );
}

function TrackInner() {
  const sp = useSearchParams();
  const paramId = sp.get("order_id") ?? "";
  const { user, loading: authLoading } = useAuth();
  const [input, setInput] = useState(paramId);
  const [orderId, setOrderId] = useState(paramId);

  useEffect(() => {
    setInput(paramId);
    setOrderId(paramId);
  }, [paramId]);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["track", orderId],
    queryFn: () => api.trackOrder(orderId),
    enabled: !!orderId && !!user && !authLoading,
    retry: false,
  });

  const info = data as TrackInfo | undefined;

  return (
    <div className="container-px py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-bold md:text-3xl">Track Your Order</h1>
        <p className="mt-1 text-sm text-muted-foreground">Enter your order ID to see live status and delivery updates.</p>
      </div>

      <form
        className="mb-8 flex max-w-lg gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setOrderId(input.trim());
        }}
      >
        <Input
          aria-label="Order ID"
          placeholder="e.g. FA250101AB12CD"
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
        <Button type="submit" disabled={!input.trim()}>Track</Button>
      </form>

      {!orderId ? (
        <div className="mx-auto max-w-md rounded-xl border bg-white p-10 text-center">
          <PackageSearch className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
          <p className="mt-3 font-medium">Enter an order ID to start tracking</p>
          <p className="mt-1 text-sm text-muted-foreground">
            You can find it in your confirmation email or in <Link href="/account" className="font-medium text-brand-700 hover:underline">My Account</Link>.
          </p>
        </div>
      ) : authLoading ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="h-96 skeleton" />
          <div className="h-64 skeleton" />
        </div>
      ) : !user ? (
        <SignInCard next={`/track?order_id=${orderId}`} message="Order tracking requires an account so we can keep your delivery information secure." />
      ) : isError ? (
        (() => {
          const status = (error as ApiError)?.status;
          if (status === 401 || status === 403) {
            return <SignInCard next={`/track?order_id=${orderId}`} message="This order belongs to a different account, or your session has expired." />;
          }
          if (status === 404) {
            return (
              <div className="mx-auto max-w-md rounded-xl border bg-white p-10 text-center">
                <PackageSearch className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
                <p className="mt-3 font-semibold">Order not found</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  We couldn&apos;t find an order with ID <span className="font-mono">{orderId}</span>. Please double-check the ID.
                </p>
              </div>
            );
          }
          return (
            <div className="mx-auto max-w-md rounded-xl border border-alert-500/40 bg-alert-500/5 p-10 text-center">
              <AlertCircle className="mx-auto h-10 w-10 text-alert-500" />
              <p className="mt-3 font-medium">We couldn&apos;t load tracking information.</p>
              <Button className="mt-4" variant="outline" onClick={() => refetch()}>Retry</Button>
            </div>
          );
        })()
      ) : isLoading || !info ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="h-96 skeleton" />
          <div className="h-64 skeleton" />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          {/* Status timeline */}
          <Card>
            <CardHeader className="pb-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Order {info.order_number}</CardTitle>
                <Badge variant="info">{titleCase(info.status)}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">Order ID: <span className="font-mono">{orderId}</span></p>
            </CardHeader>
            <CardContent>
              {info.history.length === 0 ? (
                <p className="text-sm text-muted-foreground">No status updates yet. Check back soon.</p>
              ) : (
                <ol className="relative ml-2 space-y-6 border-l-2 border-brand-100 pl-6">
                  {info.history.map((h, i) => {
                    const isLast = i === info.history.length - 1;
                    return (
                      <li key={i} className="relative">
                        <span
                          aria-hidden
                          className={cn(
                            "absolute -left-[31px] top-0 grid h-4 w-4 place-items-center rounded-full border-2",
                            isLast ? "border-brand-600 bg-brand-600 ring-4 ring-brand-100" : "border-heal-500 bg-white"
                          )}
                        />
                        <p className={cn("text-sm font-semibold", isLast ? "text-brand-800" : "text-foreground")}>
                          {titleCase(h.to)}
                          {isLast && <span className="ml-2 text-xs font-normal text-heal-700">Current status</span>}
                        </p>
                        {h.note && <p className="mt-0.5 text-sm text-muted-foreground">{h.note}</p>}
                        <p className="mt-0.5 text-xs text-muted-foreground">{fmtDate(h.at)}</p>
                      </li>
                    );
                  })}
                </ol>
              )}
            </CardContent>
          </Card>

          {/* Courier + live tracking */}
          <aside className="space-y-6">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base"><Truck className="h-4 w-4 text-brand-600" /> Shipment</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Courier</span>
                  <span className="font-medium">{info.courier_name || "Not assigned yet"}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">AWB / Tracking no.</span>
                  <span className="font-mono text-xs font-medium">{info.awb || "—"}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-muted-foreground">Estimated delivery</span>
                  <span className="font-medium">{info.estimated_delivery ? fmtDate(info.estimated_delivery) : "Will be updated soon"}</span>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base"><MapPin className="h-4 w-4 text-brand-600" /> Live Tracking Events</CardTitle>
              </CardHeader>
              <CardContent>
                {info.tracking.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No courier events yet. Events appear as soon as the package moves.</p>
                ) : (
                  <ul className="space-y-4">
                    {info.tracking.map((e, i) => (
                      <li key={i} className="border-l-2 border-heal-200 pl-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold capitalize">{titleCase(e.status)}</p>
                          {e.is_mock && <Badge variant="warning">Mock data</Badge>}
                        </div>
                        {e.description && <p className="mt-0.5 text-sm text-muted-foreground">{e.description}</p>}
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {e.location ? `${e.location} · ` : ""}{fmtDate(e.occurred_at)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </aside>
        </div>
      )}
    </div>
  );
}
