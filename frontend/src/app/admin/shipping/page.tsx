"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Info, Loader2, Save, Truck } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { formatINR, cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminPageHeader, EmptyState, ErrorState } from "../components";

export default function AdminShippingPage() {
  const [threshold, setThreshold] = useState("");
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "shipping-config"],
    queryFn: api.adminShippingConfig,
  });

  // Keep the form in sync with the server response (source of truth).
  useEffect(() => {
    if (data) setThreshold(data.free_shipping_threshold);
  }, [data]);

  const invalidate = async () => {
    await qc.invalidateQueries({ queryKey: ["admin", "shipping-config"] });
    await qc.invalidateQueries({ queryKey: ["shipping-policy"] });
    qc.invalidateQueries({ queryKey: ["admin", "dashboard"] });
    qc.invalidateQueries({ queryKey: ["cart"] });
  };

  const save = async () => {
    const value = parseFloat(threshold);
    if (isNaN(value) || value < 0) {
      toast("Enter a valid amount, e.g. 400.00", "error");
      return;
    }
    setSaving(true);
    try {
      const saved = await api.adminUpdateShippingConfig({ free_shipping_threshold: value.toFixed(2) });
      toast(
        `Saved. Free delivery now applies above ${formatINR(saved.free_shipping_threshold)} (server-reported).`,
        "success"
      );
      await invalidate();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not save the shipping configuration.", "error");
    } finally {
      setSaving(false);
    }
  };

  // Enable / disable free delivery — PUTs immediately (partial payload).
  const toggleEnabled = async () => {
    if (!data || toggling) return;
    const next = !data.free_shipping_enabled;
    setToggling(true);
    try {
      const saved = await api.adminUpdateShippingConfig({ free_shipping_enabled: next });
      toast(
        saved.free_shipping_enabled
          ? `Free delivery ENABLED — storefront now shows "free delivery above ${formatINR(saved.free_shipping_threshold)}".`
          : "Free delivery DISABLED — every order now pays the courier fee; storefront copy has updated site-wide.",
        "success"
      );
      await invalidate();
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not update free delivery.", "error");
    } finally {
      setToggling(false);
    }
  };

  if (isError) {
    return (
      <div>
        <AdminPageHeader title="Shipping settings" subtitle="Free-delivery threshold and delivery zones." />
        <ErrorState message="We couldn't load the shipping configuration." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div>
        <AdminPageHeader title="Shipping settings" subtitle="Free-delivery threshold and delivery zones." />
        <div className="space-y-4">
          <div className="h-20 skeleton" />
          <div className="h-44 skeleton" />
          <div className="h-64 skeleton" />
        </div>
      </div>
    );
  }

  return (
    <div>
      <AdminPageHeader
        title="Shipping settings"
        subtitle="Free-delivery rules and PIN-code delivery zones."
        action={
          <Badge variant={data.free_shipping_enabled ? "success" : "secondary"}>
            Free delivery {data.free_shipping_enabled ? "enabled" : "disabled"}
          </Badge>
        }
      />

      {/* Server-authoritative banner — flips to a warning when free delivery is off */}
      {data.free_shipping_enabled ? (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-brand-300 bg-brand-50 p-4 text-sm text-brand-900">
          <Info className="mt-0.5 h-5 w-5 shrink-0 text-brand-600" />
          <p>
            <strong>
              Free delivery only when eligible product subtotal is STRICTLY greater than ₹{data.free_shipping_threshold}
              {" — server-authoritative."}
            </strong>{" "}
            The backend re-computes eligibility on every quote and checkout ({data.comparison_operator === "gt" ? ">" : data.comparison_operator}{" "}
            ₹{data.free_shipping_threshold}); the storefront never decides this itself.
          </p>
        </div>
      ) : (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <p>
            <strong>Free delivery is DISABLED — every order pays the courier fee.</strong>{" "}
            The storefront copy has updated site-wide to &ldquo;Delivery charges calculated at checkout&rdquo;; no
            free-delivery marketing is shown anywhere. Re-enable it with the switch below.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Enable / disable switch — applies immediately */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Free delivery</CardTitle>
            <p className="text-sm text-muted-foreground">
              Master switch for the free-delivery offer. Applies immediately, site-wide.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <button
              type="button"
              role="switch"
              aria-checked={data.free_shipping_enabled}
              aria-label={data.free_shipping_enabled ? "Disable free delivery" : "Enable free delivery"}
              disabled={toggling}
              onClick={toggleEnabled}
              className={cn(
                "flex h-14 w-full items-center justify-between rounded-xl border-2 px-4 text-sm font-semibold transition-colors disabled:opacity-60",
                data.free_shipping_enabled
                  ? "border-heal-500 bg-heal-50 text-heal-800 hover:bg-heal-100"
                  : "border-border bg-muted/40 text-muted-foreground hover:bg-muted"
              )}
            >
              <span className="flex items-center gap-2">
                {toggling ? <Loader2 className="h-4 w-4 animate-spin" /> : <Truck className="h-4 w-4" />}
                {toggling ? "Saving…" : data.free_shipping_enabled ? "Free delivery is ON" : "Free delivery is OFF"}
              </span>
              <span
                className={cn(
                  "relative h-7 w-12 rounded-full transition-colors",
                  data.free_shipping_enabled ? "bg-heal-500" : "bg-border"
                )}
              >
                <span
                  className={cn(
                    "absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all",
                    data.free_shipping_enabled ? "left-6" : "left-1"
                  )}
                />
              </span>
            </button>
            <p className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              While ON, customers see &ldquo;Free delivery on orders above <strong>₹{data.free_shipping_threshold}</strong>
              &rdquo; across the storefront. While OFF, that copy is replaced with &ldquo;Delivery charges calculated at
              checkout&rdquo;.
            </p>
          </CardContent>
        </Card>

        {/* Editable setting */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Free-delivery threshold</CardTitle>
            <p className="text-sm text-muted-foreground">
              Applies to {data.eligible_delivery_modes.map((m) => m.replace(/_/g, " ")).join(", ")} delivery modes.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <label htmlFor="threshold" className="mb-1.5 block text-sm font-medium">
                Amount (₹)
              </label>
              <Input
                id="threshold"
                type="number"
                min={0}
                step="0.01"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
              <p className="mt-1.5 text-xs text-muted-foreground">
                Orders with an eligible subtotal above this amount ship free.
              </p>
            </div>
            <div className="flex items-center gap-3">
              <Button onClick={save} disabled={saving}>
                {saving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Saving…
                  </>
                ) : (
                  <>
                    <Save className="h-4 w-4" /> Save changes
                  </>
                )}
              </Button>
              {data && threshold !== data.free_shipping_threshold && (
                <Button variant="ghost" size="sm" onClick={() => setThreshold(data.free_shipping_threshold)}>
                  Reset
                </Button>
              )}
            </div>
            <p className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              Server-reported value right now: <strong>₹{data.free_shipping_threshold}</strong> · comparison{" "}
              <code>{data.comparison_operator}</code>
            </p>
          </CardContent>
        </Card>

        {/* Zones */}
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Truck className="h-4 w-4" /> Delivery zones
            </CardTitle>
            <p className="text-sm text-muted-foreground">PIN-code prefixes, base charges and ETA set by the server.</p>
          </CardHeader>
          <CardContent>
            {data.zones.length === 0 ? (
              <EmptyState title="No delivery zones configured" description="Ask the ops team to add zones in the backend." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <th className="py-2 pr-3">Zone</th>
                      <th className="py-2 pr-3">PIN prefix</th>
                      <th className="py-2 pr-3">Method</th>
                      <th className="py-2 pr-3">Base charge</th>
                      <th className="py-2 pr-3">COD</th>
                      <th className="py-2">ETA (days)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.zones.map((z) => (
                      <tr key={z.id} className="border-b last:border-b-0">
                        <td className="py-2.5 pr-3 font-medium">{z.name}</td>
                        <td className="py-2.5 pr-3 font-mono text-xs">{z.prefix}*</td>
                        <td className="py-2.5 pr-3 capitalize">{z.method.replace(/_/g, " ")}</td>
                        <td className="py-2.5 pr-3">{formatINR(z.base_charge)}</td>
                        <td className="py-2.5 pr-3">
                          <Badge variant={z.cod ? "success" : "secondary"}>{z.cod ? "Allowed" : "No"}</Badge>
                        </td>
                        <td className="py-2.5">
                          {z.eta_min && z.eta_max ? `${z.eta_min}–${z.eta_max}` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
