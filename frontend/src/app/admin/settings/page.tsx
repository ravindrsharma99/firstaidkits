"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Info, Loader2, RefreshCw, Settings2 } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminFeatureFlag, FeatureFlagGroup } from "@/lib/types";
import { refreshSiteConfig } from "@/lib/site-config";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminPageHeader, ErrorState } from "../components";

const FLAGS_KEY = ["admin", "feature-flags"] as const;

const GROUP_ORDER: FeatureFlagGroup[] = ["checkout", "catalog", "operations"];

const GROUP_META: Record<FeatureFlagGroup, { title: string; description: string }> = {
  checkout: {
    title: "Checkout",
    description: "Payment options and account requirements at the point of purchase.",
  },
  catalog: {
    title: "Catalogue & storefront",
    description: "Shopping experiences and content customers can access on the storefront.",
  },
  operations: {
    title: "Operations",
    description: "Store-wide switches for planned maintenance and service windows.",
  },
};

export default function AdminFeatureFlagsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [pending, setPending] = useState<Record<string, boolean>>({});

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: FLAGS_KEY,
    queryFn: api.adminFeatureFlags,
  });

  const toggle = async (flag: AdminFeatureFlag) => {
    if (pending[flag.key]) return;
    const previous = qc.getQueryData<AdminFeatureFlag[]>(FLAGS_KEY);
    const next = !flag.enabled;

    // Optimistic update — reverted below if the API call fails.
    qc.setQueryData<AdminFeatureFlag[]>(FLAGS_KEY, (old) =>
      old?.map((f) => (f.key === flag.key ? { ...f, enabled: next } : f))
    );
    setPending((p) => ({ ...p, [flag.key]: true }));

    try {
      const saved = await api.adminUpdateFeatureFlag(flag.key, { enabled: next });
      qc.setQueryData<AdminFeatureFlag[]>(FLAGS_KEY, (old) =>
        old?.map((f) => (f.key === flag.key ? { ...f, enabled: saved.enabled } : f))
      );
      toast(`${flag.label} ${saved.enabled ? "enabled" : "disabled"}.`, "success");
      // Keep the storefront (and the maintenance banner) in sync immediately.
      await refreshSiteConfig().catch(() => undefined);
    } catch (e) {
      if (previous) qc.setQueryData(FLAGS_KEY, previous);
      toast(
        e instanceof ApiError ? e.message : `Could not ${next ? "enable" : "disable"} ${flag.label.toLowerCase()}.`,
        "error"
      );
    } finally {
      setPending((p) => {
        const copy = { ...p };
        delete copy[flag.key];
        return copy;
      });
    }
  };

  if (isError) {
    return (
      <div>
        <AdminPageHeader title="Feature flags" subtitle="Control storefront capabilities without a deploy." />
        <ErrorState message="We couldn't load the feature flags." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div>
        <AdminPageHeader title="Feature flags" subtitle="Control storefront capabilities without a deploy." />
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-48 skeleton" />
          ))}
        </div>
      </div>
    );
  }

  const maintenanceOn = data.find((f) => f.key === "maintenance_mode")?.enabled ?? false;

  return (
    <div>
      <AdminPageHeader
        title="Feature flags"
        subtitle="Turn storefront capabilities on or off. Changes apply immediately — no deploy needed."
        action={
          <>
            <Button asChild variant="outline" size="sm">
              <Link href="/admin">
                <ArrowLeft className="h-4 w-4" /> Dashboard
              </Link>
            </Button>
            <Button variant="outline" size="sm" onClick={() => refetch()}>
              <RefreshCw className="h-4 w-4" /> Refresh
            </Button>
          </>
        }
      />

      {maintenanceOn && (
        <div
          role="alert"
          className="mb-6 flex items-start gap-3 rounded-xl border border-amber-400 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Maintenance mode is ON</p>
            <p className="mt-0.5">
              Storefront checkout is disabled for customers. Browsing and the admin panel remain available.
            </p>
          </div>
        </div>
      )}

      <div className="space-y-5">
        {GROUP_ORDER.map((group) => {
          const flags = data.filter((f) => f.group === group);
          if (flags.length === 0) return null;
          const meta = GROUP_META[group];
          return (
            <Card key={group}>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Settings2 className="h-4 w-4 text-brand-600" /> {meta.title}
                </CardTitle>
                <p className="text-sm text-muted-foreground">{meta.description}</p>
              </CardHeader>
              <CardContent className="p-0">
                <ul className="divide-y">
                  {flags.map((flag) => {
                    const busy = Boolean(pending[flag.key]);
                    const isMaintenance = flag.key === "maintenance_mode";
                    return (
                      <li key={flag.key} className="flex items-start justify-between gap-4 px-6 py-4">
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                            {flag.label}
                            {flag.enabled ? (
                              <Badge variant="success">Enabled</Badge>
                            ) : (
                              <Badge variant="secondary">Disabled</Badge>
                            )}
                            {isMaintenance && flag.enabled && <Badge variant="warning">Storefront notice live</Badge>}
                          </p>
                          <p className="mt-1 text-sm text-muted-foreground">{flag.description}</p>
                          {isMaintenance && flag.enabled && (
                            <p className="mt-1 text-xs font-medium text-amber-700">
                              Storefront checkout is disabled for customers.
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 pt-0.5">
                          {busy && <Loader2 className="h-4 w-4 animate-spin text-brand-600" />}
                          <button
                            type="button"
                            role="switch"
                            aria-checked={flag.enabled}
                            aria-label={`${flag.enabled ? "Disable" : "Enable"} ${flag.label}`}
                            aria-busy={busy}
                            disabled={busy}
                            onClick={() => toggle(flag)}
                            className={cn(
                              "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
                              flag.enabled ? "bg-brand-600" : "bg-border"
                            )}
                          >
                            <span
                              className={cn(
                                "inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
                                flag.enabled ? "translate-x-5" : "translate-x-0.5"
                              )}
                            />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <p className="mt-5 flex items-start gap-2 rounded-xl border bg-muted/30 p-4 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
        Feature flags are enforced by the backend on the next request. Storefront pages refresh their cached
        settings automatically after a change.
      </p>
    </div>
  );
}
