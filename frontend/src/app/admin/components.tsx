"use client";

// Small shared building blocks for the admin section. Not a route.

import { AlertCircle, PackageOpen } from "lucide-react";
import { Badge, badgeVariants } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type BadgeVariant = NonNullable<React.ComponentProps<typeof Badge>["variant"]>;

/** Maps known backend statuses to badge variants (unknown → outline). */
const STATUS_VARIANT: Record<string, BadgeVariant> = {
  placed: "info",
  payment_confirmed: "info",
  confirmed: "info",
  prescription_pending: "warning",
  processing: "secondary",
  packed: "secondary",
  ready_for_pickup: "secondary",
  shipped: "warning",
  in_transit: "warning",
  out_for_delivery: "warning",
  delivered: "success",
  delivery_failed: "destructive",
  return_requested: "warning",
  returned: "secondary",
  cancelled: "destructive",
  // prescriptions
  pending: "warning",
  approved: "success",
  rejected: "destructive",
  clarification_required: "info",
};

export function statusLabel(status: string): string {
  if (!status) return "—";
  const s = status.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  return (
    <Badge variant={STATUS_VARIANT[status] ?? "outline"} className={cn("whitespace-nowrap", className)}>
      {statusLabel(status)}
    </Badge>
  );
}

export function statusVariant(status: string): BadgeVariant {
  return STATUS_VARIANT[status] ?? "outline";
}

export function AdminPageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold md:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {action && <div className="flex flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

/** Error card with retry — mirrors src/app/categories/page.tsx. */
export function ErrorState({ message, onRetry }: { message?: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-10 text-center">
      <AlertCircle className="mx-auto h-10 w-10 text-alert-500" />
      <p className="mt-3 font-medium">{message || "Something went wrong while loading this data."}</p>
      <Button className="mt-4" variant="outline" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border bg-white p-10 text-center">
      <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-muted text-muted-foreground">
        {icon ?? <PackageOpen className="h-6 w-6" />}
      </div>
      <p className="mt-3 font-semibold">{title}</p>
      {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Skeleton block for table-shaped content. */
export function TableSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-white">
      <div className="h-11 border-b bg-muted/40" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4 border-b px-4 py-4 last:border-b-0">
          <div className="h-4 flex-1 skeleton" />
          <div className="h-4 w-20 skeleton" />
          <div className="h-6 w-24 skeleton" />
        </div>
      ))}
    </div>
  );
}

export { badgeVariants };
