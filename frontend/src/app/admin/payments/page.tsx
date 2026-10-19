"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, CreditCard, Info, Loader2, Settings2, ShieldCheck, Wallet } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminPaymentGateway, AdminPaymentsConfig, AdminPaymentsUpdate } from "@/lib/types";
import { refreshSiteConfig } from "@/lib/site-config";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminPageHeader, ErrorState } from "../components";

const CONFIG_KEY = ["admin", "payments-config"] as const;

function GatewayBadge({ gateway, mockMode }: { gateway: AdminPaymentGateway; mockMode: boolean }) {
  if (mockMode) {
    return (
      <Badge variant="warning" className="whitespace-nowrap">
        SANDBOX / MOCK
      </Badge>
    );
  }
  if (gateway.live_configured) {
    return (
      <Badge variant="success" className="whitespace-nowrap">
        LIVE CONFIGURED
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" className="whitespace-nowrap">
      NOT CONFIGURED
    </Badge>
  );
}

export default function AdminPaymentsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: CONFIG_KEY,
    queryFn: api.adminPaymentsConfig,
  });

  const update = async (body: AdminPaymentsUpdate, busyKey: string, successMessage: string) => {
    if (busy) return;
    setBusy(busyKey);
    try {
      const saved = await api.adminUpdatePaymentsConfig(body);
      qc.setQueryData<AdminPaymentsConfig>(CONFIG_KEY, saved);
      toast(successMessage, "success");
      await refreshSiteConfig().catch(() => undefined);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not update the payment configuration.", "error");
    } finally {
      setBusy(null);
    }
  };

  if (isError) {
    return (
      <div>
        <AdminPageHeader title="Payments" subtitle="Gateways, sandbox mode and cash-on-delivery availability." />
        <ErrorState message="We couldn't load the payment configuration." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div>
        <AdminPageHeader title="Payments" subtitle="Gateways, sandbox mode and cash-on-delivery availability." />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="h-72 skeleton lg:col-span-2" />
          <div className="space-y-4">
            <div className="h-36 skeleton" />
            <div className="h-36 skeleton" />
          </div>
        </div>
      </div>
    );
  }

  const activeGateway = data.gateways.find((g) => g.code === data.active_gateway);
  const mockBusy = busy === "mock-mode";
  const gatewayBusy = busy === "active-gateway";

  return (
    <div>
      <AdminPageHeader
        title="Payments"
        subtitle="Choose the active gateway, run in sandbox mode, and control cash on delivery."
        action={
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/settings">
              <Settings2 className="h-4 w-4" /> Feature flags
            </Link>
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Gateway card */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="h-4 w-4 text-brand-600" /> Payment gateway
            </CardTitle>
            <p className="text-sm text-muted-foreground">
              The active gateway handles online payments. Disabled gateways cannot be selected at checkout.
            </p>
          </CardHeader>
          <CardContent className="space-y-5">
            <div>
              <label htmlFor="active-gateway" className="mb-1.5 block text-sm font-medium">
                Active gateway
              </label>
              <div className="flex max-w-sm items-center gap-2">
                <select
                  id="active-gateway"
                  value={data.active_gateway}
                  disabled={gatewayBusy || data.gateways.length === 0}
                  onChange={(e) =>
                    update(
                      { active_gateway: e.target.value },
                      "active-gateway",
                      `${data.gateways.find((g) => g.code === e.target.value)?.name ?? e.target.value} is now the active gateway.`
                    )
                  }
                  className="h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                >
                  {data.gateways.map((g) => (
                    <option key={g.code} value={g.code}>
                      {g.name} ({g.code})
                    </option>
                  ))}
                </select>
                {gatewayBusy && <Loader2 className="h-4 w-4 animate-spin text-brand-600" />}
              </div>
              {activeGateway && (
                <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  Currently active: <strong className="text-foreground">{activeGateway.name}</strong>
                  <GatewayBadge gateway={activeGateway} mockMode={data.mock_mode} />
                </p>
              )}
            </div>

            <div>
              <p className="mb-2 text-sm font-medium">Available gateways</p>
              <ul className="divide-y rounded-xl border">
                {data.gateways.map((gateway) => {
                  const rowBusy = busy === `gateway-${gateway.code}`;
                  return (
                    <li key={gateway.code} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          <Wallet className="h-4 w-4 text-muted-foreground" />
                          {gateway.name}
                          <GatewayBadge gateway={gateway} mockMode={data.mock_mode} />
                          {!gateway.enabled && <Badge variant="secondary">Disabled</Badge>}
                          {gateway.code === data.active_gateway && <Badge variant="info">Active</Badge>}
                        </p>
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{gateway.code}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {rowBusy && <Loader2 className="h-4 w-4 animate-spin text-brand-600" />}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={gateway.enabled}
                          aria-label={`${gateway.enabled ? "Disable" : "Enable"} ${gateway.name}`}
                          aria-busy={rowBusy}
                          disabled={rowBusy}
                          onClick={() =>
                            update(
                              { gateways: { [gateway.code]: !gateway.enabled } },
                              `gateway-${gateway.code}`,
                              `${gateway.name} ${gateway.enabled ? "disabled" : "enabled"}.`
                            )
                          }
                          className={cn(
                            "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
                            gateway.enabled ? "bg-brand-600" : "bg-border"
                          )}
                        >
                          <span
                            className={cn(
                              "inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
                              gateway.enabled ? "translate-x-5" : "translate-x-0.5"
                            )}
                          />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <p className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <span>
                {data.mock_mode
                  ? "Mock mode is ON: payments are simulated and no real money moves. Use this for testing and demos."
                  : data.gateways.some((g) => g.live_configured)
                  ? "Mock mode is OFF: customers are charged through the live gateway credentials configured on the server."
                  : "Mock mode is OFF but no live credentials are configured. Turn mock mode back on or configure the gateway before accepting payments."}
              </span>
            </p>
          </CardContent>
        </Card>

        <div className="space-y-4">
          {/* Mock mode */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ShieldCheck className="h-4 w-4 text-brand-600" /> Mock mode
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                Mock mode simulates successful payments — no real money moves.
              </p>
            </CardHeader>
            <CardContent>
              <button
                type="button"
                role="switch"
                aria-checked={data.mock_mode}
                aria-label={data.mock_mode ? "Disable mock payments" : "Enable mock payments"}
                aria-busy={mockBusy}
                disabled={mockBusy}
                onClick={() =>
                  update(
                    { mock_mode: !data.mock_mode },
                    "mock-mode",
                    data.mock_mode ? "Mock mode disabled — live gateway mode is now active." : "Mock mode enabled — payments are simulated."
                  )
                }
                className={cn(
                  "flex w-full items-center justify-between gap-3 rounded-xl border-2 px-4 py-3 text-left text-sm font-semibold transition-colors disabled:opacity-60",
                  data.mock_mode
                    ? "border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
                )}
              >
                <span className="flex items-center gap-2">
                  {mockBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                  {mockBusy ? "Saving…" : data.mock_mode ? "Mock mode is ON" : "Mock mode is OFF"}
                </span>
                <span
                  className={cn(
                    "relative h-7 w-12 shrink-0 rounded-full transition-colors",
                    data.mock_mode ? "bg-amber-500" : "bg-border"
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all",
                      data.mock_mode ? "left-6" : "left-1"
                    )}
                  />
                </span>
              </button>
              <p className="mt-3 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
                While ON, the checkout completes payments through the mock adapter and nothing is charged.
                {activeGateway?.live_configured
                  ? ` ${activeGateway.name} live credentials are present, so you can switch this off when ready.`
                  : " No live credentials are currently configured on the server."}
              </p>
            </CardContent>
          </Card>

          {/* COD */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Banknote className="h-4 w-4 text-brand-600" /> Cash on Delivery
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {data.cod_enabled ? (
                  <Badge variant="success">COD enabled</Badge>
                ) : (
                  <Badge variant="secondary">COD disabled</Badge>
                )}
                <span className="text-xs text-muted-foreground">Checkout reads this flag live.</span>
              </div>
              <p className="text-sm text-muted-foreground">
                {data.cod_enabled
                  ? "Customers can choose to pay cash at delivery. The COD fee is calculated by the server at order placement."
                  : "Cash on Delivery is hidden at checkout. Customers must pay online."}
              </p>
              <Button asChild variant="outline" size="sm">
                <Link href="/admin/settings">Manage under feature flags</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
