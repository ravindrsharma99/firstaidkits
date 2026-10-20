"use client";

// /admin/audit — privileged-action audit trail (admin only).
// The backend records catalogue, order, refund, return, settings and user changes.

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import type { AdminAuditEntry } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  TableSkeleton,
  labelClass,
  selectClass,
} from "../components";

const PAGE_SIZE = 50;

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function AdminAuditLogPage() {
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Debounce the free-text search so we don't hit the API on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [qInput]);

  const filtersActive = Boolean(q || action || entityType || fromDate || toDate);

  const clearFilters = () => {
    setQInput("");
    setQ("");
    setAction("");
    setEntityType("");
    setFromDate("");
    setToDate("");
    setPage(1);
  };

  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: [
      "admin",
      "audit-log",
      { q, action, entity_type: entityType, from_date: fromDate, to_date: toDate, page },
    ],
    queryFn: () =>
      api.adminAuditLog({
        q: q || undefined,
        action: action || undefined,
        entity_type: entityType || undefined,
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
        page,
        page_size: PAGE_SIZE,
      }),
  });

  const actionFacets = data?.actions ?? [];
  const entityFacets = data?.entity_types ?? [];
  const pageSize = data?.page_size ?? PAGE_SIZE;
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const nextDisabled = page * pageSize >= total;

  return (
    <div>
      <AdminPageHeader
        title="Audit log"
        subtitle="Every privileged action — catalogue, orders, refunds, returns, settings and users — is recorded here."
        action={
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            {isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Refresh
          </Button>
        }
      />

      {/* Filter bar */}
      <div className="mb-4 rounded-xl border bg-white p-3 sm:p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-full min-w-[220px] flex-1 sm:max-w-sm">
            <label htmlFor="audit-search" className={labelClass}>
              Search
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="audit-search"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                placeholder="Action, entity, detail or admin…"
                className="pl-9 pr-9"
              />
              {qInput && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => setQInput("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div className="w-full sm:w-52">
            <label htmlFor="audit-action" className={labelClass}>
              Action
            </label>
            <select
              id="audit-action"
              className={selectClass}
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All actions</option>
              {actionFacets.map((a) => (
                <option key={a} value={a}>
                  {a.replace(/_/g, " ")}
                </option>
              ))}
              {action && !actionFacets.includes(action) && <option value={action}>{action}</option>}
            </select>
          </div>

          <div className="w-full sm:w-44">
            <label htmlFor="audit-entity-type" className={labelClass}>
              Entity type
            </label>
            <select
              id="audit-entity-type"
              className={selectClass}
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All entity types</option>
              {entityFacets.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, " ")}
                </option>
              ))}
              {entityType && !entityFacets.includes(entityType) && (
                <option value={entityType}>{entityType}</option>
              )}
            </select>
          </div>

          <div className="w-full sm:w-36">
            <label htmlFor="audit-from-date" className={labelClass}>
              From
            </label>
            <Input
              id="audit-from-date"
              type="date"
              value={fromDate}
              onChange={(e) => {
                setFromDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          <div className="w-full sm:w-36">
            <label htmlFor="audit-to-date" className={labelClass}>
              To
            </label>
            <Input
              id="audit-to-date"
              type="date"
              value={toDate}
              onChange={(e) => {
                setToDate(e.target.value);
                setPage(1);
              }}
            />
          </div>

          {filtersActive && (
            <Button type="button" variant="ghost" size="sm" onClick={clearFilters}>
              Clear filters
            </Button>
          )}
        </div>
      </div>

      {isError ? (
        <ErrorState message="We couldn't load the audit log." onRetry={() => refetch()} />
      ) : isLoading || !data ? (
        <TableSkeleton rows={10} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-6 w-6" />}
          title={filtersActive ? "No audit entries match these filters" : "No audit entries yet"}
          description={
            filtersActive
              ? "Try a different action, entity type, date range or search, or clear the filters."
              : "Privileged actions performed in the admin panel will appear here."
          }
          action={
            filtersActive ? (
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
              <table className="w-full min-w-[1040px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">When</th>
                    <th className="px-4 py-3">Admin</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Entity</th>
                    <th className="px-4 py-3">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((entry: AdminAuditEntry) => {
                    const hasActor = Boolean(entry.actor_id || entry.actor_email || entry.actor_name);
                    return (
                      <tr key={entry.id} className="border-b align-top last:border-b-0 hover:bg-muted/20">
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">
                          {formatDateTime(entry.created_at)}
                        </td>
                        <td className="px-4 py-3">
                          {hasActor ? (
                            <div className="max-w-[200px]">
                              <p
                                className="truncate font-medium"
                                title={entry.actor_name ?? entry.actor_email ?? entry.actor_id ?? undefined}
                              >
                                {entry.actor_name || entry.actor_email || entry.actor_id}
                              </p>
                              {entry.actor_email && (
                                <p
                                  className="truncate text-xs text-muted-foreground"
                                  title={entry.actor_email}
                                >
                                  {entry.actor_email}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">System</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className="inline-block rounded bg-muted px-2 py-0.5 font-mono text-[11px]"
                            title={entry.action}
                          >
                            {entry.action}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {entry.entity_type ? (
                            <div
                              className="max-w-[180px]"
                              title={entry.entity_id ? `${entry.entity_type} · ${entry.entity_id}` : entry.entity_type}
                            >
                              <p className="truncate font-mono text-xs">{entry.entity_type}</p>
                              {entry.entity_id && (
                                <p className="truncate font-mono text-[11px] text-muted-foreground">
                                  {entry.entity_id.slice(0, 8)}…
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-sm text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          {entry.detail ? (
                            <p
                              title={entry.detail}
                              onClick={() =>
                                setExpandedId((current) => (current === entry.id ? null : entry.id))
                              }
                              className={cn(
                                "max-w-[360px] cursor-pointer whitespace-pre-wrap break-words text-xs text-muted-foreground",
                                expandedId !== entry.id && "line-clamp-2"
                              )}
                            >
                              {entry.detail}
                            </p>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
            <p className="text-sm text-muted-foreground">
              Showing {(data.page - 1) * pageSize + 1}–{Math.min(data.page * pageSize, total)} of {total} audit
              {total === 1 ? " entry" : " entries"}
              {filtersActive ? " matching your filters" : ""}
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
                disabled={nextDisabled || isFetching}
                onClick={() => setPage((p) => p + 1)}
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
