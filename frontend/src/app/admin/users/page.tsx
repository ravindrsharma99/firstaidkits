"use client";

// /admin/users — search + role/status filters, inline role & activation edits
// (409 messages surfaced inline) and an expandable detail with addresses and
// recent orders.

import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, ChevronDown, Loader2, RefreshCw, Users } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminUserDetail, AdminUserRow } from "@/lib/types";
import { useAuth } from "@/lib/auth";
import { cn, formatINR } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  Pagination,
  StatusBadge,
  TableSkeleton,
  Toggle,
  inlineErrorClass,
  labelClass,
  selectClass,
} from "../components";

const PAGE_SIZE = 25;

const ROLE_LABEL: Record<string, string> = {
  customer: "Customer",
  staff: "Staff",
  admin: "Admin",
  prescription_reviewer: "Prescription reviewer",
};

function roleVariant(role: string): "info" | "warning" | "secondary" | "outline" {
  if (role === "admin") return "info";
  if (role === "staff") return "warning";
  if (role === "prescription_reviewer") return "secondary";
  return "outline";
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function AdminUsersPage() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { user: me } = useAuth();

  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState<"" | "true" | "false">("");
  const [page, setPage] = useState(1);

  const usersQ = useQuery({
    queryKey: ["admin", "users", { q, role, status, page }],
    queryFn: () =>
      api.adminUsers({
        q: q || undefined,
        role: role || undefined,
        is_active: status === "" ? undefined : status === "true",
        page,
        page_size: PAGE_SIZE,
      }),
  });

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailQ = useQuery({
    queryKey: ["admin", "user", expandedId],
    queryFn: () => api.adminUser(expandedId as string),
    enabled: Boolean(expandedId),
  });

  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});

  const setError = (id: string, message?: string) =>
    setRowError((prev) => {
      const next = { ...prev };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  const changeRole = async (row: AdminUserRow, nextRole: string) => {
    if (nextRole === row.role) return;
    setRowBusy(row.id);
    setError(row.id);
    try {
      await api.adminUpdateUser(row.id, { role: nextRole });
      toast(`${row.full_name || row.email} is now ${ROLE_LABEL[nextRole] ?? nextRole}.`, "success");
      await qc.invalidateQueries({ queryKey: ["admin", "users"] });
      if (expandedId === row.id) await detailQ.refetch();
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not change the role.";
      setError(row.id, message);
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const toggleActive = async (row: AdminUserRow) => {
    if (rowBusy) return;
    setRowBusy(row.id);
    setError(row.id);
    try {
      const saved = await api.adminUpdateUser(row.id, { is_active: !row.is_active });
      toast(`${row.full_name || row.email} ${saved.is_active ? "activated" : "deactivated"}.`, "success");
      await qc.invalidateQueries({ queryKey: ["admin", "users"] });
      if (expandedId === row.id) await detailQ.refetch();
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not update the account.";
      setError(row.id, message);
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const toggleVerified = async (row: AdminUserRow) => {
    if (rowBusy) return;
    setRowBusy(row.id);
    setError(row.id);
    try {
      await api.adminUpdateUser(row.id, { is_verified: !row.is_verified });
      toast(`${row.full_name || row.email} ${row.is_verified ? "marked unverified" : "marked verified"}.`, "success");
      await qc.invalidateQueries({ queryKey: ["admin", "users"] });
      if (expandedId === row.id) await detailQ.refetch();
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not update the verification flag.";
      setError(row.id, message);
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const applySearch = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPage(1);
    setQ(qInput.trim());
  };

  const data = usersQ.data;
  const roleOptions = data?.roles ?? ["customer", "staff", "admin", "prescription_reviewer"];

  return (
    <div>
      <AdminPageHeader
        title="Users"
        subtitle="Customers and staff accounts — roles, activation and account details."
        action={
          <Button variant="outline" size="sm" onClick={() => usersQ.refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <div className="mb-4 flex flex-col gap-3 rounded-xl border bg-white p-4 sm:flex-row sm:items-end sm:flex-wrap">
        <form onSubmit={applySearch} className="flex w-full items-end gap-2 sm:w-auto">
          <div className="w-full sm:w-64">
            <label htmlFor="user-search" className={labelClass}>
              Search
            </label>
            <Input
              id="user-search"
              placeholder="Name, email or phone…"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
            />
          </div>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        <div className="w-full sm:w-48">
          <label htmlFor="user-role-filter" className={labelClass}>
            Role
          </label>
          <select
            id="user-role-filter"
            className={selectClass}
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All roles</option>
            {roleOptions.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r] ?? r}
              </option>
            ))}
          </select>
        </div>
        <div className="w-full sm:w-40">
          <label htmlFor="user-status-filter" className={labelClass}>
            Status
          </label>
          <select
            id="user-status-filter"
            className={selectClass}
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as "" | "true" | "false");
              setPage(1);
            }}
          >
            <option value="">All</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </select>
        </div>
      </div>

      {usersQ.isError ? (
        <ErrorState message="We couldn't load the users." onRetry={() => usersQ.refetch()} />
      ) : usersQ.isLoading || !data ? (
        <TableSkeleton rows={6} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No users match"
          description="Try a different search or clear the filters."
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-xl border bg-white">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Orders</th>
                    <th className="px-4 py-3">Spend</th>
                    <th className="px-4 py-3">Joined</th>
                    <th className="px-4 py-3">Last login</th>
                    <th className="px-4 py-3">Active</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => {
                    const busy = rowBusy === row.id;
                    const expanded = expandedId === row.id;
                    const isSelf = me?.id === row.id;
                    return [
                      <tr key={row.id} className="border-b align-top hover:bg-muted/20">
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => setExpandedId(expanded ? null : row.id)}
                            aria-expanded={expanded}
                            className="flex items-start gap-1.5 text-left"
                          >
                            <ChevronDown
                              className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-180")}
                            />
                            <span>
                              <span className="flex items-center gap-2 font-medium">
                                {row.full_name || "—"}
                                {row.is_verified && <Badge variant="success">Verified</Badge>}
                                {isSelf && <Badge variant="outline">You</Badge>}
                              </span>
                              <span className="block text-xs text-muted-foreground">{row.email}</span>
                              {row.phone && <span className="block text-[11px] text-muted-foreground">{row.phone}</span>}
                            </span>
                          </button>
                          {rowError[row.id] && (
                            <p role="alert" className={cn(inlineErrorClass, "mt-2 flex max-w-sm items-start gap-1.5")}>
                              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                              <span>{rowError[row.id]}</span>
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <select
                              aria-label={`Role for ${row.full_name || row.email}`}
                              className={cn(selectClass, "h-9 w-44")}
                              value={row.role}
                              disabled={busy}
                              onChange={(e) => changeRole(row, e.target.value)}
                            >
                              {roleOptions.map((r) => (
                                <option key={r} value={r}>
                                  {ROLE_LABEL[r] ?? r}
                                </option>
                              ))}
                            </select>
                            <Badge variant={roleVariant(row.role)}>{ROLE_LABEL[row.role] ?? row.role}</Badge>
                          </div>
                        </td>
                        <td className="px-4 py-3">{row.orders_count}</td>
                        <td className="px-4 py-3">{formatINR(row.total_spent)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDate(row.created_at)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{formatDate(row.last_login_at)}</td>
                        <td className="px-4 py-3">
                          <Toggle
                            checked={row.is_active}
                            busy={busy}
                            onCheckedChange={() => toggleActive(row)}
                            label={`${row.is_active ? "Deactivate" : "Activate"} ${row.full_name || row.email}`}
                          />
                        </td>
                      </tr>,
                      expanded ? (
                        <tr key={`${row.id}-detail`} className="border-b bg-muted/10">
                          <td colSpan={7} className="px-4 py-4">
                            {detailQ.isError ? (
                              <ErrorState
                                message="We couldn't load this user's details."
                                onRetry={() => detailQ.refetch()}
                              />
                            ) : detailQ.isLoading || !detailQ.data ? (
                              <div className="space-y-2">
                                <div className="h-6 w-40 skeleton" />
                                <div className="h-20 skeleton" />
                              </div>
                            ) : (
                              <UserDetailPanel
                                detail={detailQ.data}
                                busy={busy}
                                onToggleVerified={() => toggleVerified(row)}
                              />
                            )}
                          </td>
                        </tr>
                      ) : null,
                    ];
                  })}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={data.page} pages={data.pages} total={data.total} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}

function UserDetailPanel({
  detail,
  busy,
  onToggleVerified,
}: {
  detail: AdminUserDetail;
  busy: boolean;
  onToggleVerified: () => void;
}) {
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <div>
        <p className="mb-2 flex items-center justify-between gap-3 text-sm font-semibold">
          Addresses
          <label className="flex items-center gap-2 text-xs font-normal">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin text-brand-600" />}
            <input
              type="checkbox"
              className="h-4 w-4 accent-brand-600"
              checked={detail.is_verified}
              disabled={busy}
              onChange={onToggleVerified}
            />
            Verified account
          </label>
        </p>
        {detail.addresses.length === 0 ? (
          <p className="text-xs text-muted-foreground">No saved addresses.</p>
        ) : (
          <ul className="space-y-2">
            {detail.addresses.map((a) => (
              <li key={a.id} className="rounded-lg border bg-white p-3 text-xs">
                <p className="font-medium">
                  {a.full_name} {a.is_default && <Badge variant="outline">Default</Badge>}
                </p>
                <p className="mt-0.5 text-muted-foreground">
                  {[a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(", ")}
                </p>
                <p className="text-muted-foreground">{a.phone}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="mb-2 text-sm font-semibold">Recent orders</p>
        {detail.recent_orders.length === 0 ? (
          <p className="text-xs text-muted-foreground">No orders yet.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border bg-white">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-2">Order</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Total</th>
                  <th className="px-3 py-2">Date</th>
                </tr>
              </thead>
              <tbody>
                {detail.recent_orders.map((o) => (
                  <tr key={o.id} className="border-b last:border-b-0">
                    <td className="px-3 py-2 font-mono">{o.order_number}</td>
                    <td className="px-3 py-2">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="px-3 py-2">{formatINR(o.total)}</td>
                    <td className="px-3 py-2 text-muted-foreground">{formatDate(o.created_at)}</td>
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
