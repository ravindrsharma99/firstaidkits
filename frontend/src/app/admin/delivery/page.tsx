"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Info,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type {
  AdminCourier,
  AdminDeliveryZone,
  DeliveryMethod,
  DeliveryZoneInput,
} from "@/lib/types";
import { formatINR, cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminPageHeader, EmptyState, ErrorState, TableSkeleton } from "../components";

const COURIERS_KEY = ["admin", "couriers"] as const;
const ZONES_KEY = ["admin", "delivery-zones"] as const;

const DELIVERY_METHODS: { id: DeliveryMethod; label: string }[] = [
  { id: "standard", label: "Standard" },
  { id: "express", label: "Express" },
  { id: "same_day", label: "Same-day" },
  { id: "store_pickup", label: "Store pickup" },
];

const selectCls =
  "h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-60";

interface ZoneFormState {
  name: string;
  pincode_prefix: string;
  delivery_method: DeliveryMethod;
  base_charge: string;
  cod_allowed: boolean;
  eta_days_min: string;
  eta_days_max: string;
}

const EMPTY_ZONE: ZoneFormState = {
  name: "",
  pincode_prefix: "",
  delivery_method: "standard",
  base_charge: "0.00",
  cod_allowed: true,
  eta_days_min: "2",
  eta_days_max: "5",
};

function CourierBadge({ courier }: { courier: AdminCourier }) {
  if (!courier.has_live) return <Badge variant="secondary">MOCK ONLY</Badge>;
  if (courier.live_configured) return <Badge variant="success">LIVE READY</Badge>;
  return <Badge variant="warning">LIVE NOT CONFIGURED</Badge>;
}

export default function AdminDeliveryPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const couriersQ = useQuery({ queryKey: COURIERS_KEY, queryFn: api.adminCouriers });
  const zonesQ = useQuery({ queryKey: ZONES_KEY, queryFn: api.adminDeliveryZones });

  const [courierBusy, setCourierBusy] = useState<string | null>(null);
  // The backend exposes the global mock toggle on every courier row.
  const [mockCouriers, setMockCouriers] = useState(true);
  const [mockBusy, setMockBusy] = useState(false);

  useEffect(() => {
    const first = couriersQ.data?.[0];
    if (first && typeof first.mock_mode === "boolean") setMockCouriers(first.mock_mode);
  }, [couriersQ.data]);

  const [zoneBusy, setZoneBusy] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ZoneFormState>(EMPTY_ZONE);
  const [formError, setFormError] = useState<string | null>(null);

  const toggleCourier = async (courier: AdminCourier) => {
    if (courierBusy) return;
    setCourierBusy(courier.code);
    try {
      const saved = await api.adminUpdateCourier(courier.code, { enabled: !courier.enabled });
      toast(`${courier.name} ${saved.enabled ? "enabled" : "disabled"}.`, "success");
      await qc.invalidateQueries({ queryKey: COURIERS_KEY });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : `Could not update ${courier.name}.`, "error");
    } finally {
      setCourierBusy(null);
    }
  };

  const toggleMockCouriers = async () => {
    if (mockBusy) return;
    const next = !mockCouriers;
    setMockBusy(true);
    try {
      const saved = await api.adminUpdateCourierMode({ mock_mode: next });
      setMockCouriers(saved.mock_mode);
      await qc.invalidateQueries({ queryKey: COURIERS_KEY });
      toast(
        saved.mock_mode
          ? "Mock couriers enabled — shipments use sandbox adapters."
          : "Mock couriers disabled — live adapters will be used where configured.",
        "success"
      );
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not update the courier mode.", "error");
    } finally {
      setMockBusy(false);
    }
  };

  const startAdd = () => {
    setEditingId(null);
    setForm(EMPTY_ZONE);
    setFormError(null);
    setFormOpen(true);
  };

  const startEdit = (zone: AdminDeliveryZone) => {
    setEditingId(zone.id);
    setForm({
      name: zone.name,
      pincode_prefix: zone.pincode_prefix,
      delivery_method: zone.delivery_method,
      base_charge: zone.base_charge,
      cod_allowed: zone.cod_allowed,
      eta_days_min: String(zone.eta_days_min),
      eta_days_max: String(zone.eta_days_max),
    });
    setFormError(null);
    setFormOpen(true);
    requestAnimationFrame(() => document.getElementById("zone-form")?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(EMPTY_ZONE);
    setFormError(null);
    setFormOpen(false);
  };

  const validateZone = (): DeliveryZoneInput | null => {
    const name = form.name.trim();
    if (name.length < 2) {
      setFormError("Enter a zone name (at least 2 characters).");
      return null;
    }
    if (!/^[1-9][0-9]{0,2}$/.test(form.pincode_prefix)) {
      setFormError("PIN prefix must be 1–3 digits and start with 1–9, e.g. 110.");
      return null;
    }
    const charge = Number(form.base_charge);
    if (!Number.isFinite(charge) || charge < 0) {
      setFormError("Base charge must be a number of 0 or more.");
      return null;
    }
    const min = Number(form.eta_days_min);
    const max = Number(form.eta_days_max);
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 0 || min > 60 || max > 60) {
      setFormError("ETA days must be whole numbers between 0 and 60.");
      return null;
    }
    if (min > max) {
      setFormError("Minimum ETA cannot be greater than the maximum ETA.");
      return null;
    }
    return {
      name,
      pincode_prefix: form.pincode_prefix,
      delivery_method: form.delivery_method,
      base_charge: charge.toFixed(2),
      cod_allowed: form.cod_allowed,
      eta_days_min: min,
      eta_days_max: max,
    };
  };

  const submitZone = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const payload = validateZone();
    if (!payload) return;
    setZoneBusy(editingId ?? "new");
    setFormError(null);
    try {
      if (editingId) {
        await api.adminUpdateZone(editingId, payload);
        toast(`Delivery zone “${payload.name}” updated.`, "success");
      } else {
        await api.adminCreateZone(payload);
        toast(`Delivery zone “${payload.name}” added.`, "success");
      }
      cancelEdit();
      await qc.invalidateQueries({ queryKey: ZONES_KEY });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not save the delivery zone.", "error");
    } finally {
      setZoneBusy(null);
    }
  };

  const removeZone = async (zone: AdminDeliveryZone) => {
    if (!window.confirm(`Delete the delivery zone “${zone.name}” (PIN prefix ${zone.pincode_prefix}*)?`)) return;
    setZoneBusy(`delete-${zone.id}`);
    try {
      await api.adminDeleteZone(zone.id);
      toast(`Delivery zone “${zone.name}” deleted.`, "success");
      if (editingId === zone.id) cancelEdit();
      await qc.invalidateQueries({ queryKey: ZONES_KEY });
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not delete the delivery zone.", "error");
    } finally {
      setZoneBusy(null);
    }
  };

  const refreshAll = () => {
    void couriersQ.refetch();
    void zonesQ.refetch();
  };

  return (
    <div>
      <AdminPageHeader
        title="Delivery"
        subtitle="Courier partners, delivery zones and the free-delivery rule."
        action={
          <Button variant="outline" size="sm" onClick={refreshAll}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      {/* Free delivery pointer — the editor lives on the existing shipping page. */}
      <Card className="mb-5">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700">
              <Truck className="h-5 w-5" />
            </div>
            <div>
              <p className="font-semibold">Free delivery rule</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                Configure whether delivery is free and the order-value threshold — managed on the shipping page.
              </p>
            </div>
          </div>
          <Button asChild variant="outline">
            <Link href="/admin/shipping">
              Open free-delivery settings <ArrowRight className="h-4 w-4" />
            </Link>
          </Button>
        </CardContent>
      </Card>

      {/* Couriers */}
      <Card className="mb-5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Truck className="h-4 w-4 text-brand-600" /> Courier providers
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Enabled providers can be quoted at checkout. Disabled providers are never quoted.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">Mock couriers</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Route shipments through sandbox adapters. Turn this off once live credentials are configured.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {mockBusy && <Loader2 className="h-4 w-4 animate-spin text-brand-600" />}
              <button
                type="button"
                role="switch"
                aria-checked={mockCouriers}
                aria-label={mockCouriers ? "Disable mock couriers" : "Enable mock couriers"}
                aria-busy={mockBusy}
                disabled={mockBusy}
                onClick={toggleMockCouriers}
                className={cn(
                  "relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
                  mockCouriers ? "bg-brand-600" : "bg-border"
                )}
              >
                <span
                  className={cn(
                    "inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
                    mockCouriers ? "translate-x-5" : "translate-x-0.5"
                  )}
                />
              </button>
            </div>
          </div>

          {couriersQ.isError ? (
            <ErrorState message="We couldn't load the courier providers." onRetry={() => couriersQ.refetch()} />
          ) : couriersQ.isLoading || !couriersQ.data ? (
            <div className="space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-16 skeleton" />
              ))}
            </div>
          ) : (
            <ul className="divide-y rounded-xl border">
              {couriersQ.data.map((courier) => {
                const busy = courierBusy === courier.code;
                return (
                  <li key={courier.code} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {courier.name}
                        <CourierBadge courier={courier} />
                        {!courier.enabled && <Badge variant="secondary">Disabled</Badge>}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">{courier.code}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {busy && <Loader2 className="h-4 w-4 animate-spin text-brand-600" />}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={courier.enabled}
                        aria-label={`${courier.enabled ? "Disable" : "Enable"} ${courier.name}`}
                        aria-busy={busy}
                        disabled={busy}
                        onClick={() => toggleCourier(courier)}
                        className={cn(
                          "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
                          courier.enabled ? "bg-brand-600" : "bg-border"
                        )}
                      >
                        <span
                          className={cn(
                            "inline-block h-5 w-5 rounded-full bg-white shadow-sm transition-transform",
                            courier.enabled ? "translate-x-5" : "translate-x-0.5"
                          )}
                        />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {/* Zones */}
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">Delivery zones</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">
              PIN-code prefixes map to a delivery method, base charge, COD availability and ETA.
            </p>
          </div>
          <Button size="sm" onClick={startAdd} disabled={formOpen && !editingId}>
            <Plus className="h-4 w-4" /> Add zone
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          {zonesQ.isError ? (
            <ErrorState message="We couldn't load the delivery zones." onRetry={() => zonesQ.refetch()} />
          ) : zonesQ.isLoading || !zonesQ.data ? (
            <TableSkeleton rows={4} />
          ) : zonesQ.data.length === 0 ? (
            <EmptyState
              icon={<Truck className="h-6 w-6" />}
              title="No delivery zones configured"
              description="Add a zone so the checkout can quote delivery charges for matching PIN codes."
              action={
                <Button onClick={startAdd}>
                  <Plus className="h-4 w-4" /> Add the first zone
                </Button>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <th className="px-3 py-2.5">Zone</th>
                    <th className="px-3 py-2.5">PIN prefix</th>
                    <th className="px-3 py-2.5">Method</th>
                    <th className="px-3 py-2.5">Base charge</th>
                    <th className="px-3 py-2.5">COD</th>
                    <th className="px-3 py-2.5">ETA</th>
                    <th className="px-3 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {zonesQ.data.map((zone) => {
                    const deleting = zoneBusy === `delete-${zone.id}`;
                    return (
                      <tr key={zone.id} className="border-b last:border-b-0 hover:bg-muted/20">
                        <td className="px-3 py-2.5 font-medium">{zone.name}</td>
                        <td className="px-3 py-2.5 font-mono text-xs">{zone.pincode_prefix}*</td>
                        <td className="px-3 py-2.5 capitalize">{zone.delivery_method.replace(/_/g, " ")}</td>
                        <td className="px-3 py-2.5">{formatINR(zone.base_charge)}</td>
                        <td className="px-3 py-2.5">
                          <Badge variant={zone.cod_allowed ? "success" : "secondary"}>
                            {zone.cod_allowed ? "Allowed" : "No"}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          {zone.eta_days_min}–{zone.eta_days_max} days
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => startEdit(zone)}
                              disabled={Boolean(zoneBusy)}
                              aria-label={`Edit ${zone.name}`}
                            >
                              <Pencil className="h-4 w-4" /> Edit
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => removeZone(zone)}
                              disabled={Boolean(zoneBusy)}
                              aria-label={`Delete ${zone.name}`}
                              className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                            >
                              {deleting ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <Trash2 className="h-4 w-4" />
                              )}
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {formOpen && (
            <form
              id="zone-form"
              onSubmit={submitZone}
              className="rounded-xl border bg-muted/20 p-4"
              noValidate
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm font-semibold">{editingId ? "Edit delivery zone" : "Add delivery zone"}</p>
                <button
                  type="button"
                  onClick={cancelEdit}
                  aria-label="Close zone form"
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="sm:col-span-2">
                  <label htmlFor="zone-name" className="mb-1 block text-xs font-medium">
                    Zone name
                  </label>
                  <Input
                    id="zone-name"
                    placeholder="e.g. Delhi NCR"
                    value={form.name}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="zone-prefix" className="mb-1 block text-xs font-medium">
                    PIN prefix
                  </label>
                  <Input
                    id="zone-prefix"
                    inputMode="numeric"
                    maxLength={3}
                    placeholder="e.g. 110"
                    value={form.pincode_prefix}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, pincode_prefix: e.target.value.replace(/\D/g, "").slice(0, 3) }))
                    }
                  />
                  <p className="mt-1 text-[11px] text-muted-foreground">1–3 digits, starts 1–9</p>
                </div>
                <div>
                  <label htmlFor="zone-method" className="mb-1 block text-xs font-medium">
                    Delivery method
                  </label>
                  <select
                    id="zone-method"
                    className={selectCls}
                    value={form.delivery_method}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, delivery_method: e.target.value as DeliveryMethod }))
                    }
                  >
                    {DELIVERY_METHODS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="zone-charge" className="mb-1 block text-xs font-medium">
                    Base charge (₹)
                  </label>
                  <Input
                    id="zone-charge"
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.base_charge}
                    onChange={(e) => setForm((f) => ({ ...f, base_charge: e.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="zone-eta-min" className="mb-1 block text-xs font-medium">
                    ETA min (days)
                  </label>
                  <Input
                    id="zone-eta-min"
                    type="number"
                    min={0}
                    max={60}
                    step={1}
                    value={form.eta_days_min}
                    onChange={(e) => setForm((f) => ({ ...f, eta_days_min: e.target.value }))}
                  />
                </div>
                <div>
                  <label htmlFor="zone-eta-max" className="mb-1 block text-xs font-medium">
                    ETA max (days)
                  </label>
                  <Input
                    id="zone-eta-max"
                    type="number"
                    min={0}
                    max={60}
                    step={1}
                    value={form.eta_days_max}
                    onChange={(e) => setForm((f) => ({ ...f, eta_days_max: e.target.value }))}
                  />
                </div>
                <label className="flex items-center gap-2 self-end pb-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.cod_allowed}
                    onChange={(e) => setForm((f) => ({ ...f, cod_allowed: e.target.checked }))}
                    className="h-4 w-4 accent-brand-600"
                  />
                  COD allowed
                </label>
              </div>

              {formError && (
                <p role="alert" className="mt-3 rounded-md border border-alert-500/40 bg-alert-500/5 px-3 py-2 text-xs text-alert-600">
                  {formError}
                </p>
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                <Button type="submit" disabled={Boolean(zoneBusy)}>
                  {zoneBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {zoneBusy
                    ? "Saving…"
                    : editingId
                    ? "Save changes"
                    : "Add zone"}
                </Button>
                <Button type="button" variant="ghost" onClick={cancelEdit} disabled={Boolean(zoneBusy)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          <p className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
            The server re-quotes delivery on every checkout using these zones. The PIN prefix is matched
            against the customer&apos;s PIN code, and disabled couriers are excluded from quotes.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
