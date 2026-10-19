"use client";

// /admin/reports — sales performance and GST summary. Every money value is a
// server decimal string; the client only formats it for display.

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  BadgeIndianRupee,
  Boxes,
  ClipboardList,
  CreditCard,
  FileText,
  Package,
  Percent,
  Receipt,
  RefreshCw,
  RotateCcw,
  TicketPercent,
  TrendingUp,
  Truck,
  Wallet,
} from "lucide-react";
import { api } from "@/lib/api";
import type { GstReport, SalesReport, SalesReportDaily } from "@/lib/types";
import { cn, formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { AdminPageHeader, EmptyState, ErrorState, statusLabel, TableSkeleton } from "../components";

const RANGES = [7, 30, 90] as const;
const STALE_TIME = 60_000;

const METHOD_LABELS: Record<string, string> = {
  cod: "Cash on delivery",
  upi: "UPI",
  razorpay: "Razorpay",
  card: "Card",
  netbanking: "Net banking",
  wallet: "Wallet",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function shortDate(iso: string): string {
  const [, month, day] = iso.split("-");
  return `${day} ${MONTHS[Number(month) - 1] ?? month}`;
}

function compactINR(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "₹0";
  if (value >= 1e7) return `₹${(value / 1e7).toFixed(1)}Cr`;
  if (value >= 1e5) return `₹${(value / 1e5).toFixed(1)}L`;
  if (value >= 1e3) return `₹${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}k`;
  return `₹${Math.round(value)}`;
}

function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? statusLabel(method);
}

function Kpi({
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
    <Card className="rounded-xl">
      <CardContent className="flex items-start gap-3 p-4">
        <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${tones[tone]}`}>{icon}</div>
        <div className="min-w-0">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
          <p className="mt-0.5 truncate text-xl font-bold leading-tight">{value}</p>
          {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

/** Inline SVG bar chart — no chart dependency. Zero-revenue days still render
 *  as a thin baseline tick so the calendar is never silently shortened. */
function DailyRevenueChart({ daily }: { daily: SalesReportDaily[] }) {
  const width = 760;
  const height = 270;
  const pad = { top: 18, right: 14, bottom: 42, left: 68 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const values = daily.map((d) => {
    const n = parseFloat(d.revenue);
    return Number.isFinite(n) ? n : 0;
  });
  const max = Math.max(...values, 0);
  const scaleMax = max > 0 ? max : 1;
  const slot = daily.length > 0 ? innerW / daily.length : innerW;
  const barWidth = Math.max(2, Math.min(22, slot * 0.62));
  const ticks = Array.from({ length: 5 }, (_, i) => (max / 4) * i);

  const labelIndices = daily.length === 0
    ? []
    : Array.from(new Set([0, Math.floor((daily.length - 1) / 2), daily.length - 1]));

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Daily revenue for ${daily.length} day${daily.length === 1 ? "" : "s"}`}
        className="h-64 w-full min-w-[560px]"
      >
        {ticks.map((tick, i) => {
          const y = pad.top + innerH - (tick / scaleMax) * innerH;
          return (
            <g key={`tick-${i}`}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="#e2e8f0" strokeWidth="1" />
              <text x={pad.left - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748b">
                {compactINR(tick)}
              </text>
            </g>
          );
        })}

        <line
          x1={pad.left}
          x2={width - pad.right}
          y1={pad.top + innerH}
          y2={pad.top + innerH}
          stroke="#cbd5e1"
          strokeWidth="1"
        />

        {daily.map((point, i) => {
          const value = values[i];
          const h = value > 0 ? Math.max(1, (value / scaleMax) * innerH) : 2;
          const x = pad.left + i * slot + (slot - barWidth) / 2;
          const y = pad.top + innerH - h;
          return (
            <rect
              key={point.date}
              x={x}
              y={y}
              width={barWidth}
              height={h}
              rx={Math.min(2, barWidth / 2)}
              fill={value > 0 ? "#1d4ed8" : "#cbd5e1"}
            >
              <title>
                {point.date} — {formatINR(point.revenue)} · {point.orders} order
                {point.orders === 1 ? "" : "s"}
                {value > 0 ? "" : " (no revenue)"}
              </title>
            </rect>
          );
        })}

        {labelIndices.map((i) => {
          const point = daily[i];
          if (!point) return null;
          const x = pad.left + i * slot + slot / 2;
          return (
            <text
              key={`label-${point.date}`}
              x={x}
              y={height - 18}
              textAnchor={i === 0 ? "start" : i === daily.length - 1 ? "end" : "middle"}
              fontSize="10"
              fill="#64748b"
            >
              {shortDate(point.date)}
            </text>
          );
        })}
      </svg>
      <p className="mt-1 text-xs text-muted-foreground">
        Hover a bar for the exact day, revenue and order count. Light ticks mark zero-revenue days.
      </p>
    </div>
  );
}

function PaymentMix({ report }: { report: SalesReport }) {
  const totalRevenue = parseFloat(report.totals.revenue);
  const maxRevenue = Math.max(1, ...report.by_payment_method.map((m) => {
    const n = parseFloat(m.revenue);
    return Number.isFinite(n) ? n : 0;
  }));

  if (report.by_payment_method.length === 0) {
    return (
      <EmptyState
        icon={<CreditCard className="h-6 w-6" />}
        title="No payments in this range"
        description="Payment methods will appear once orders are paid."
      />
    );
  }

  return (
    <div className="space-y-4">
      {report.by_payment_method.map((method) => {
        const revenue = parseFloat(method.revenue) || 0;
        const share = Number.isFinite(totalRevenue) && totalRevenue > 0 ? (revenue / totalRevenue) * 100 : 0;
        return (
          <div key={method.method}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-medium">{methodLabel(method.method)}</span>
              <span className="text-xs text-muted-foreground">
                {method.orders} order{method.orders === 1 ? "" : "s"} · {share.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center gap-3">
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-brand-600"
                  style={{ width: `${Math.max(revenue > 0 ? 2 : 0, (revenue / maxRevenue) * 100)}%` }}
                />
              </div>
              <span className="w-28 shrink-0 text-right text-sm font-semibold">{formatINR(method.revenue)}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function GstSection({ gstMonth, onMonthChange }: { gstMonth: string; onMonthChange: (value: string) => void }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "reports", "gst", gstMonth],
    queryFn: () => api.adminGstReport(gstMonth || undefined),
    staleTime: STALE_TIME,
  });

  return (
    <section id="gst-report" className="mt-8 scroll-mt-6">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <FileText className="h-5 w-5 text-brand-600" /> GST summary
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Taxable value and tax split by rate for the selected month.
          </p>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium" htmlFor="gst-month">
            Month
          </label>
          <input
            id="gst-month"
            type="month"
            value={gstMonth}
            onChange={(e) => onMonthChange(e.target.value)}
            className="h-10 rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">Leave blank for the server&apos;s current month.</p>
        </div>
      </div>

      {isError ? (
        <ErrorState message="We couldn't load the GST report." onRetry={() => refetch()} />
      ) : isLoading || !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-24 rounded-xl skeleton" />
            ))}
          </div>
          <TableSkeleton rows={4} />
        </div>
      ) : (
        <GstBody report={data} />
      )}
    </section>
  );
}

function GstBody({ report }: { report: GstReport }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full border bg-white px-3 py-1.5">
          <span className="text-muted-foreground">Seller state:</span>{" "}
          <span className="font-medium">{report.seller_state || "—"}</span>
        </span>
        <span className="rounded-full border bg-white px-3 py-1.5">
          <span className="text-muted-foreground">Invoices issued:</span>{" "}
          <span className="font-medium">{report.invoices_issued.toLocaleString("en-IN")}</span>
        </span>
        <span className="rounded-full border bg-white px-3 py-1.5">
          <span className="text-muted-foreground">Inter-state:</span>{" "}
          <span className="font-medium">{report.inter_state_orders.toLocaleString("en-IN")}</span>
        </span>
        <span className="rounded-full border bg-white px-3 py-1.5">
          <span className="text-muted-foreground">Intra-state:</span>{" "}
          <span className="font-medium">{report.intra_state_orders.toLocaleString("en-IN")}</span>
        </span>
        <span className="rounded-full border bg-white px-3 py-1.5">
          <span className="text-muted-foreground">Orders:</span>{" "}
          <span className="font-medium">{report.orders.toLocaleString("en-IN")}</span>
        </span>
      </div>

      {!report.seller_gstin && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            No seller GSTIN is configured, so issued invoices will not show a GSTIN.{" "}
            <Link href="/admin/invoice-settings" className="font-medium underline underline-offset-2">
              Add it in invoice settings
            </Link>
            .
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "Taxable value", value: report.totals.taxable_value },
          { label: "CGST", value: report.totals.cgst },
          { label: "SGST", value: report.totals.sgst },
          { label: "IGST", value: report.totals.igst },
          { label: "Total tax", value: report.totals.tax },
        ].map((item) => (
          <Card key={item.label} className="rounded-xl">
            <CardContent className="p-4">
              <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{item.label}</p>
              <p className="mt-1 text-lg font-bold">{formatINR(item.value)}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="overflow-hidden rounded-xl border bg-white">
        <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-3">
          <h3 className="text-sm font-semibold">Tax by GST rate</h3>
          <span className="text-xs text-muted-foreground">{report.month}</span>
        </div>
        {report.by_rate.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Percent className="h-6 w-6" />}
              title="No taxable sales this month"
              description="Rate-wise tax will appear once invoices are issued."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-sm">
              <thead>
                <tr className="border-b bg-muted/20 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Rate</th>
                  <th className="px-4 py-3 text-right">Taxable value</th>
                  <th className="px-4 py-3 text-right">CGST</th>
                  <th className="px-4 py-3 text-right">SGST</th>
                  <th className="px-4 py-3 text-right">IGST</th>
                  <th className="px-4 py-3 text-right">Total tax</th>
                </tr>
              </thead>
              <tbody>
                {report.by_rate.map((row) => (
                  <tr key={row.rate} className="border-b last:border-b-0 hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium">{row.rate}%</td>
                    <td className="px-4 py-3 text-right">{formatINR(row.taxable_value)}</td>
                    <td className="px-4 py-3 text-right">{formatINR(row.cgst)}</td>
                    <td className="px-4 py-3 text-right">{formatINR(row.sgst)}</td>
                    <td className="px-4 py-3 text-right">{formatINR(row.igst)}</td>
                    <td className="px-4 py-3 text-right font-semibold">{formatINR(row.tax)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdminReportsPage() {
  const [days, setDays] = useState<number>(30);
  const [gstMonth, setGstMonth] = useState("");

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["admin", "reports", "sales", days],
    queryFn: () => api.adminSalesReport(days),
    staleTime: STALE_TIME,
  });

  const rangeSelector = (
    <div className="flex items-center gap-1 rounded-lg border bg-white p-1" role="group" aria-label="Report range">
      {RANGES.map((r) => (
        <button
          key={r}
          type="button"
          aria-pressed={days === r}
          onClick={() => setDays(r)}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            days === r ? "bg-brand-600 text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          {r} days
        </button>
      ))}
    </div>
  );

  if (isError) {
    return (
      <div>
        <AdminPageHeader
          title="Reports"
          subtitle="Sales performance and GST summary"
          action={
            <>
              {rangeSelector}
              <Button variant="outline" size="sm" asChild>
                <a href="#gst-report">GST</a>
              </Button>
            </>
          }
        />
        <ErrorState message="We couldn't load the sales report." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div>
        <AdminPageHeader
          title="Reports"
          subtitle="Sales performance and GST summary"
          action={
            <>
              {rangeSelector}
              <Button variant="outline" size="sm" asChild>
                <a href="#gst-report">GST</a>
              </Button>
            </>
          }
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl skeleton" />
          ))}
        </div>
        <div className="mt-5 h-72 rounded-xl skeleton" />
        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="h-64 rounded-xl skeleton" />
          <div className="h-64 rounded-xl skeleton" />
        </div>
      </div>
    );
  }

  const { totals, range } = data;
  const refunds = parseFloat(totals.refunds) || 0;
  const statusEntries = Object.entries(data.by_status);

  return (
    <div>
      <AdminPageHeader
        title="Reports"
        subtitle={`Sales performance and GST summary · ${shortDate(range.from)} ${range.from.slice(0, 4)} – ${shortDate(range.to)} ${range.to.slice(0, 4)}`}
        action={
          <>
            {rangeSelector}
            <Button variant="outline" size="sm" asChild>
              <a href="#gst-report">GST</a>
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} /> Refresh
            </Button>
          </>
        }
      />

      {refunds > 0 && (
        <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900">
          <AlertTriangle className="h-3.5 w-3.5" />
          Refunds recorded in this period: {formatINR(totals.refunds)} — net revenue already accounts for them.
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Kpi
          label="Revenue"
          value={formatINR(totals.revenue)}
          icon={<BadgeIndianRupee className="h-5 w-5" />}
          hint={`${totals.orders.toLocaleString("en-IN")} orders`}
        />
        <Kpi
          label="Net revenue"
          value={formatINR(totals.net_revenue)}
          icon={<TrendingUp className="h-5 w-5" />}
          hint="After refunds"
          tone="heal"
        />
        <Kpi label="Orders" value={totals.orders.toLocaleString("en-IN")} icon={<ClipboardList className="h-5 w-5" />} />
        <Kpi label="AOV" value={formatINR(totals.aov)} icon={<Receipt className="h-5 w-5" />} hint="Average order value" />
        <Kpi label="Units" value={totals.units.toLocaleString("en-IN")} icon={<Package className="h-5 w-5" />} />
        <Kpi
          label="Refunds"
          value={formatINR(totals.refunds)}
          icon={<RotateCcw className="h-5 w-5" />}
          tone={refunds > 0 ? "alert" : "brand"}
        />
        <Kpi label="Discounts" value={formatINR(totals.discount)} icon={<TicketPercent className="h-5 w-5" />} tone="amber" />
        <Kpi label="Tax collected" value={formatINR(totals.tax)} icon={<Percent className="h-5 w-5" />} />
        <Kpi
          label="Shipping collected"
          value={formatINR(totals.shipping_collected)}
          icon={<Wallet className="h-5 w-5" />}
          hint={`COD fees ${formatINR(totals.cod_fees)}`}
        />
        <Kpi label="Courier cost" value={formatINR(totals.courier_cost)} icon={<Truck className="h-5 w-5" />} tone="amber" />
      </div>

      <div className="mt-5 rounded-xl border bg-white p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Daily revenue</h2>
            <p className="text-xs text-muted-foreground">
              {data.daily.length} day{data.daily.length === 1 ? "" : "s"} · peak {formatINR(Math.max(0, ...data.daily.map((d) => parseFloat(d.revenue) || 0)).toFixed(2))}
            </p>
          </div>
          <span className="text-xs text-muted-foreground">Peak day value shown at top axis</span>
        </div>
        <DailyRevenueChart daily={data.daily} />
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border bg-white p-4 sm:p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <CreditCard className="h-4 w-4 text-brand-600" /> Payment method mix
            </h2>
            <span className="text-xs text-muted-foreground">Share of revenue</span>
          </div>
          <PaymentMix report={data} />
        </div>

        <div className="rounded-xl border bg-white p-4 sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Boxes className="h-4 w-4 text-brand-600" /> Order status breakdown
            </h2>
            <span className="text-xs text-muted-foreground">{data.cancelled_orders} cancelled</span>
          </div>
          {statusEntries.length === 0 ? (
            <p className="text-sm text-muted-foreground">No orders in this range.</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {statusEntries
                .sort((a, b) => b[1] - a[1])
                .map(([status, count]) => (
                  <span
                    key={status}
                    className="inline-flex items-center gap-2 rounded-full border bg-muted/20 px-3 py-1.5 text-xs"
                  >
                    <span className="font-medium">{statusLabel(status)}</span>
                    <span className="rounded-full bg-white px-1.5 py-0.5 font-semibold">{count.toLocaleString("en-IN")}</span>
                  </span>
                ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="border-b bg-muted/40 px-4 py-3">
            <h2 className="text-sm font-semibold">Top products</h2>
            <p className="text-xs text-muted-foreground">Up to 10 products by revenue</p>
          </div>
          {data.top_products.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<Boxes className="h-6 w-6" />}
                title="No product sales in this range"
                description="Product performance will appear once orders are placed."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/20 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3 text-right">Units</th>
                    <th className="px-4 py-3 text-right">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {data.top_products.map((product) => (
                    <tr key={product.product_id} className="border-b last:border-b-0 hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <p className="font-medium">{product.name}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">{product.sku}</p>
                      </td>
                      <td className="px-4 py-3 text-right">{product.units.toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3 text-right font-semibold">{formatINR(product.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="border-b bg-muted/40 px-4 py-3">
            <h2 className="text-sm font-semibold">Top coupons</h2>
            <p className="text-xs text-muted-foreground">Discount given per code</p>
          </div>
          {data.top_coupons.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={<TicketPercent className="h-6 w-6" />}
                title="No coupon redemptions"
                description="Coupon usage will appear when customers apply a code."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/20 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3 text-right">Orders</th>
                    <th className="px-4 py-3 text-right">Discount</th>
                  </tr>
                </thead>
                <tbody>
                  {data.top_coupons.map((coupon) => (
                    <tr key={coupon.code} className="border-b last:border-b-0 hover:bg-muted/20">
                      <td className="px-4 py-3 font-mono font-medium">{coupon.code}</td>
                      <td className="px-4 py-3 text-right">{coupon.orders.toLocaleString("en-IN")}</td>
                      <td className="px-4 py-3 text-right font-semibold">{formatINR(coupon.discount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <GstSection gstMonth={gstMonth} onMonthChange={setGstMonth} />
    </div>
  );
}
