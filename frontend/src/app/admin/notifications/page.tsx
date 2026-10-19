"use client";

import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronLeft, ChevronRight, Loader2, RefreshCw, Search, X } from "lucide-react";
import { api } from "@/lib/api";
import type { AdminNotification } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { AdminPageHeader, EmptyState, ErrorState, TableSkeleton } from "../components";

const PAGE_SIZE = 50;

// The backend stores "pending" / "sent" / "failed" (plus legacy "queued").
const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "pending", label: "Queued / pending" },
  { value: "sent", label: "Sent" },
  { value: "failed", label: "Failed" },
  { value: "queued", label: "Queued (legacy)" },
];

const CHANNEL_OPTIONS = [
  { value: "", label: "All channels" },
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "inapp", label: "In-app" },
];

const selectCls =
  "h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

function maskRecipient(value: string): string {
  const v = (value || "").trim();
  if (!v) return "—";
  if (v.includes("@")) {
    const [local, domain] = v.split("@");
    const visible = local.slice(0, 2);
    return `${visible}${"•".repeat(Math.max(2, local.length - visible.length))}@${domain}`;
  }
  if (v.length <= 4) return v;
  return `${"•".repeat(Math.min(6, v.length - 4))}${v.slice(-4)}`;
}

function StatusBadge({ status }: { status: string }) {
  const variant =
    status === "sent" ? "success" : status === "failed" ? "destructive" : status === "pending" || status === "queued" ? "secondary" : "outline";
  return <Badge variant={variant}>{status.replace(/_/g, " ")}</Badge>;
}

function ProviderCell({ notification }: { notification: AdminNotification }) {
  const provider = notification.provider;
  if (!provider) return <span className="text-xs text-muted-foreground">—</span>;
  const isMock = provider.startsWith("mock");
  return (
    <div className="flex flex-col gap-1">
      {isMock && <Badge variant="warning">MOCK</Badge>}
      <span className={cn("font-mono text-[11px]", isMock ? "text-amber-700" : "text-muted-foreground")}>
        {provider}
      </span>
    </div>
  );
}

export default function AdminNotificationsPage() {
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState("");
  const [templateInput, setTemplateInput] = useState("");
  const [template, setTemplate] = useState("");
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ["admin", "notifications", status, channel, template, page],
    queryFn: () =>
      api.adminNotifications({
        status: status || undefined,
        channel: channel || undefined,
        template: template || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
  });

  const applyTemplate = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPage(1);
    setTemplate(templateInput.trim());
  };

  const clearFilters = () => {
    setStatus("");
    setChannel("");
    setTemplateInput("");
    setTemplate("");
    setPage(1);
  };

  const hasFilters = Boolean(status || channel || template);
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / (data?.page_size ?? PAGE_SIZE)));

  return (
    <div>
      <AdminPageHeader
        title="Notifications"
        subtitle="Audit trail of transactional email, SMS and WhatsApp sends. Mock sends are labelled."
        action={
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Refresh
          </Button>
        }
      />

      {/* Filters */}
      <Card className="mb-5">
        <CardContent className="p-4">
          <form onSubmit={applyTemplate} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[180px_180px_1fr_auto]">
            <div>
              <label htmlFor="notif-status" className="mb-1 block text-xs font-medium">
                Status
              </label>
              <select
                id="notif-status"
                className={selectCls}
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                {STATUS_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="notif-channel" className="mb-1 block text-xs font-medium">
                Channel
              </label>
              <select
                id="notif-channel"
                className={selectCls}
                value={channel}
                onChange={(e) => {
                  setChannel(e.target.value);
                  setPage(1);
                }}
              >
                {CHANNEL_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="notif-template" className="mb-1 block text-xs font-medium">
                Template
              </label>
              <Input
                id="notif-template"
                placeholder="Exact template name, e.g. order_confirmed"
                value={templateInput}
                onChange={(e) => setTemplateInput(e.target.value)}
              />
            </div>
            <div className="flex items-end gap-2">
              <Button type="submit" className="flex-1 sm:flex-none">
                <Search className="h-4 w-4" /> Apply
              </Button>
              {hasFilters && (
                <Button type="button" variant="ghost" onClick={clearFilters}>
                  <X className="h-4 w-4" /> Clear
                </Button>
              )}
            </div>
          </form>
          <p className="mt-2 text-xs text-muted-foreground">
            Template matching is exact. Status and channel filters apply immediately.
          </p>
        </CardContent>
      </Card>

      {isError ? (
        <ErrorState message="We couldn't load the notification audit trail." onRetry={() => refetch()} />
      ) : isLoading || !data ? (
        <TableSkeleton rows={8} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<Bell className="h-6 w-6" />}
          title={hasFilters ? "No notifications match these filters" : "No notifications yet"}
          description={
            hasFilters
              ? "Try a different status, channel or template, or clear the filters."
              : "Transactional emails and SMS sent by the store will appear here."
          }
          action={
            hasFilters ? (
              <Button variant="outline" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3">Channel</th>
                    <th className="px-4 py-3">Template</th>
                    <th className="px-4 py-3">Recipient</th>
                    <th className="px-4 py-3">Provider</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Error</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((n) => (
                    <tr key={n.id} className="border-b last:border-b-0 hover:bg-muted/20">
                      <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                        {n.created_at
                          ? new Date(n.created_at).toLocaleString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="secondary" className="uppercase">
                          {n.channel}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs">{n.template}</p>
                        {n.subject && (
                          <p className="mt-0.5 line-clamp-1 max-w-[220px] text-xs text-muted-foreground" title={n.subject}>
                            {n.subject}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs" title={n.recipient}>
                          {maskRecipient(n.recipient)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <ProviderCell notification={n} />
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={n.status} />
                      </td>
                      <td className="px-4 py-3">
                        {n.error ? (
                          <span
                            className="block max-w-[180px] truncate text-xs text-alert-600"
                            title={n.error}
                          >
                            {n.error}
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
            <p className="text-sm text-muted-foreground">
              Showing {(data.page - 1) * data.page_size + 1}–{Math.min(data.page * data.page_size, data.total)} of{" "}
              {data.total} notification{data.total === 1 ? "" : "s"}
              {hasFilters ? " matching your filters" : ""}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1 || isFetching}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              <span className="text-sm text-muted-foreground">
                Page {data.page} of {pages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= pages || isFetching}
                onClick={() => setPage((p) => Math.min(pages, p + 1))}
              >
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
