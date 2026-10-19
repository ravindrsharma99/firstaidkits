"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  BadgeIndianRupee,
  Boxes,
  ClipboardList,
  FileCheck2,
  PackageCheck,
  Timer,
  Truck,
  Wallet,
} from "lucide-react";
import { api } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AdminPageHeader, EmptyState, ErrorState, statusLabel } from "./components";

function KpiCard({
  label,
  value,
  icon,
  hint,
  tone = "brand",
}: {
  label: string;
  value: string | number;
  icon: React.ReactNode;
  hint?: string;
  tone?: "brand" | "heal" | "alert" | "amber";
}) {
  const tones = {
    brand: "bg-brand-50 text-brand-700",
    heal: "bg-heal-50 text-heal-600",
    alert: "bg-alert-500/10 text-alert-600",
    amber: "bg-amber-50 text-amber-600",
  } as const;
  return (
    <Card>
      <CardContent className="flex items-start gap-3 p-4 sm:p-5">
        <div className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${tones[tone]}`}>{icon}</div>
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="mt-1 truncate text-2xl font-bold leading-tight">{value}</p>
          {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

const QUICK_LINKS = [
  { href: "/admin/orders", label: "Manage orders", description: "Update fulfilment status", icon: ClipboardList },
  { href: "/admin/products", label: "Adjust inventory", description: "Low stock & re-order levels", icon: Boxes },
  { href: "/admin/prescriptions", label: "Review prescriptions", description: "Approve or reject uploads", icon: FileCheck2 },
  { href: "/admin/shipping", label: "Shipping settings", description: "Free-delivery threshold & zones", icon: Truck },
];

export default function AdminDashboardPage() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "dashboard"],
    queryFn: api.adminDashboard,
  });

  if (isError) {
    return (
      <div>
        <AdminPageHeader title="Dashboard" subtitle="Store performance at a glance" />
        <ErrorState message="We couldn't load the dashboard KPIs." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div>
        <AdminPageHeader title="Dashboard" subtitle="Store performance at a glance" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 skeleton" />
          ))}
        </div>
        <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="h-64 skeleton" />
          <div className="h-64 skeleton" />
        </div>
      </div>
    );
  }

  return (
    <div>
      <AdminPageHeader
        title="Dashboard"
        subtitle="Live KPIs from the server — revenue excludes cancelled orders."
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/orders">
              View all orders <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        }
      />

      {/* KPI grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <KpiCard
          label="Total revenue"
          value={formatINR(data.total_revenue)}
          icon={<BadgeIndianRupee className="h-5 w-5" />}
          hint="Confirmed + fulfilled orders"
        />
        <KpiCard
          label="Orders today"
          value={data.today_orders}
          icon={<ClipboardList className="h-5 w-5" />}
          hint={`${data.pending_orders} awaiting fulfilment`}
          tone="heal"
        />
        <KpiCard
          label="Pending orders"
          value={data.pending_orders}
          icon={<Timer className="h-5 w-5" />}
          hint="Placed / payment confirmed / processing"
          tone="amber"
        />
        <KpiCard label="Delivered" value={data.delivered_orders} icon={<PackageCheck className="h-5 w-5" />} tone="heal" />
        <KpiCard label="Cancelled" value={data.cancelled_orders} icon={<AlertTriangle className="h-5 w-5" />} tone="alert" />
        <KpiCard
          label="Pending prescriptions"
          value={data.pending_prescriptions}
          icon={<FileCheck2 className="h-5 w-5" />}
          hint="Waiting for review"
          tone="amber"
        />
      </div>

      {/* Shipping money */}
      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Courier cost paid", value: data.total_courier_cost },
          { label: "Shipping collected", value: data.customer_shipping_collected },
          { label: "Free-shipping subsidy", value: data.free_shipping_subsidy },
          { label: "Refunds", value: data.total_refunds },
        ].map((s) => (
          <Card key={s.label}>
            <CardContent className="p-4">
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Wallet className="h-3.5 w-3.5" /> {s.label}
              </p>
              <p className="mt-1 text-lg font-semibold">{formatINR(s.value)}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* Quick links */}
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {QUICK_LINKS.map(({ href, label, description, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className="group rounded-xl border bg-white p-4 transition-all hover:border-brand-400 hover:shadow-md"
          >
            <div className="flex items-center justify-between">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-700">
                <Icon className="h-5 w-5" />
              </div>
              <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand-700" />
            </div>
            <p className="mt-3 font-semibold">{label}</p>
            <p className="text-xs text-muted-foreground">{description}</p>
          </Link>
        ))}
      </div>

      {/* Lists */}
      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Low stock</CardTitle>
            <Button asChild variant="link" size="sm">
              <Link href="/admin/products">Manage</Link>
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.low_stock.length === 0 ? (
              <EmptyState
                icon={<Boxes className="h-6 w-6" />}
                title="Every product is above its re-order level"
                description="Nothing needs restocking right now."
              />
            ) : (
              <>
                {data.low_stock.slice(0, 8).map((row, i) => (
                  <div
                    key={`${row.product_id}-${row.warehouse_id}-${i}`}
                    className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">Product {row.product_id.slice(0, 8)}…</p>
                      <p className="truncate text-xs text-muted-foreground">Warehouse {row.warehouse_id}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant={row.available <= 0 ? "destructive" : "warning"}>{row.available} left</Badge>
                      <span className="text-xs text-muted-foreground">re-order at {row.reorder_level}</span>
                    </div>
                  </div>
                ))}
                {data.low_stock.length > 8 && (
                  <p className="text-xs text-muted-foreground">+{data.low_stock.length - 8} more on the inventory page.</p>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Expiring batches (next 60 days)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {data.expiring_batches.length === 0 ? (
              <EmptyState
                icon={<Timer className="h-6 w-6" />}
                title="No batches expiring soon"
                description="Nothing expiring within the next 60 days."
              />
            ) : (
              <>
                {data.expiring_batches.slice(0, 8).map((b, i) => (
                  <div
                    key={`${b.batch}-${i}`}
                    className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">Batch {b.batch}</p>
                      <p className="truncate text-xs text-muted-foreground">Product {b.product_id.slice(0, 8)}…</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Badge variant="warning">{b.quantity} units</Badge>
                      <span className="text-xs text-muted-foreground">
                        {b.expiry ? new Date(b.expiry).toLocaleDateString("en-IN") : "—"}
                      </span>
                    </div>
                  </div>
                ))}
                {data.expiring_batches.length > 8 && (
                  <p className="text-xs text-muted-foreground">+{data.expiring_batches.length - 8} more.</p>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <p className="mt-6 text-xs text-muted-foreground">
        Statuses shown: {["placed", "shipped", "delivered"].map(statusLabel).join(", ")} etc. are managed from the{" "}
        <Link href="/admin/orders" className="text-brand-700 underline-offset-2 hover:underline">
          orders page
        </Link>
        .
      </p>
    </div>
  );
}
