"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Boxes, PackageMinus, PackagePlus, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AdminPageHeader, EmptyState, ErrorState, TableSkeleton } from "../components";

type Directory = Record<string, { name: string; sku: string; slug: string }>;

/** Product id → { name, sku, slug } lookup (low-stock rows only carry ids). */
async function fetchProductDirectory(): Promise<Directory> {
  const map: Directory = {};
  const MAX_PAGES = 5;
  let page = 1;
  while (page <= MAX_PAGES) {
    const res = await api.products({ page, page_size: 100 });
    res.items.forEach((p) => {
      map[p.id] = { name: p.name, sku: p.sku, slug: p.slug };
    });
    if (page >= res.pages) break;
    page += 1;
  }
  return map;
}

export default function AdminInventoryPage() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [delta, setDelta] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();
  const qc = useQueryClient();

  const lowStock = useQuery({
    queryKey: ["admin", "low-stock"],
    queryFn: api.adminLowStock,
  });
  const directory = useQuery({
    queryKey: ["admin", "product-directory"],
    queryFn: fetchProductDirectory,
    staleTime: 5 * 60_000,
  });

  const openAdjust = (productId: string) => {
    if (openId === productId) {
      setOpenId(null);
      setDelta("");
      setNote("");
    } else {
      setOpenId(productId);
      setDelta("");
      setNote("");
    }
  };

  const submitAdjust = async (productId: string, warehouseId: string) => {
    const value = parseInt(delta, 10);
    if (isNaN(value) || value === 0) {
      toast("Enter a non-zero whole number (use a negative value to remove stock).", "error");
      return;
    }
    setSaving(true);
    try {
      const r = await api.adminAdjustInventory(productId, {
        warehouse_id: warehouseId,
        delta: value,
        note: note.trim() || undefined,
      });
      toast(
        `Stock updated — ${directory.data?.[productId]?.name ?? "product"} now has ${r.available} available (${r.on_hand} on hand).`,
        "success"
      );
      setOpenId(null);
      setDelta("");
      setNote("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "low-stock"] }),
        qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
      ]);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Inventory adjustment failed.", "error");
    } finally {
      setSaving(false);
    }
  };

  if (lowStock.isError) {
    return (
      <div>
        <AdminPageHeader title="Inventory" subtitle="Products at or below their re-order level." />
        <ErrorState message="We couldn't load the low-stock list." onRetry={() => lowStock.refetch()} />
      </div>
    );
  }

  if (lowStock.isLoading || !lowStock.data) {
    return (
      <div>
        <AdminPageHeader title="Inventory" subtitle="Products at or below their re-order level." />
        <TableSkeleton rows={6} />
      </div>
    );
  }

  const rows = lowStock.data;

  return (
    <div>
      <AdminPageHeader
        title="Inventory"
        subtitle="Every row is at or below its re-order level. Adjustments are recorded as stock movements."
        action={
          <Button variant="outline" size="sm" onClick={() => lowStock.refetch()}>
            Refresh
          </Button>
        }
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={<Boxes className="h-6 w-6" />}
          title="All stock levels are healthy"
          description="No product is at or below its re-order level."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border bg-white">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Warehouse</th>
                  <th className="px-4 py-3">Available</th>
                  <th className="px-4 py-3">On hand / reserved</th>
                  <th className="px-4 py-3">Re-order level</th>
                  <th className="px-4 py-3">Adjust</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => {
                  const key = `${row.product_id}-${row.warehouse_id}-${idx}`;
                  const product = directory.data?.[row.product_id];
                  const out = row.available <= 0;
                  const expanded = openId === key;
                  return [
                    <tr key={key} className="border-b align-top hover:bg-muted/20">
                      <td className="px-4 py-3">
                        <p className="font-medium">{product?.name ?? `Product ${row.product_id.slice(0, 8)}…`}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {product?.sku ?? row.product_id.slice(0, 12) + "…"}
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{row.warehouse_id}</td>
                      <td className="px-4 py-3">
                        <Badge variant={out ? "destructive" : "warning"}>
                          {out ? "Out of stock" : `${row.available} left`}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {row.on_hand !== undefined && row.reserved !== undefined
                          ? `${row.on_hand} / ${row.reserved}`
                          : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-medium">{row.reorder_level}</span>
                      </td>
                      <td className="px-4 py-3">
                        <Button
                          size="sm"
                          variant={expanded ? "ghost" : "outline"}
                          onClick={() => openAdjust(key)}
                          aria-expanded={expanded}
                        >
                          {expanded ? (
                            <>
                              <X className="h-4 w-4" /> Close
                            </>
                          ) : (
                            <>
                              <PackagePlus className="h-4 w-4" /> Adjust
                            </>
                          )}
                        </Button>
                      </td>
                    </tr>,
                    expanded ? (
                      <tr key={`${key}-form`} className="border-b bg-brand-50/40">
                        <td colSpan={6} className="px-4 py-4">
                          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                            <div className="w-full sm:w-40">
                              <label htmlFor={`delta-${key}`} className="mb-1.5 block text-sm font-medium">
                                Change by
                              </label>
                              <Input
                                id={`delta-${key}`}
                                type="number"
                                step={1}
                                placeholder="e.g. 25 or -5"
                                value={delta}
                                onChange={(e) => setDelta(e.target.value)}
                              />
                              <p className="mt-1 text-xs text-muted-foreground">Positive adds, negative removes.</p>
                            </div>
                            <div className="w-full flex-1">
                              <label htmlFor={`note-${key}`} className="mb-1.5 block text-sm font-medium">
                                Reason
                              </label>
                              <Input
                                id={`note-${key}`}
                                placeholder="Restock delivery, damage write-off, stock count correction…"
                                value={note}
                                onChange={(e) => setNote(e.target.value)}
                              />
                            </div>
                            <div className="flex gap-2">
                              <Button onClick={() => submitAdjust(row.product_id, row.warehouse_id)} disabled={saving}>
                                {saving ? (
                                  "Saving…"
                                ) : (
                                  <>
                                    <PackageMinus className="h-4 w-4" /> Apply
                                  </>
                                )}
                              </Button>
                              <Button variant="ghost" onClick={() => openAdjust(key)} disabled={saving}>
                                Cancel
                              </Button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null,
                  ];
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <p className="mt-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          The list only shows products at or below their re-order level — products that were fixed earlier disappear from
          this page after they are restocked.
        </p>
      )}
    </div>
  );
}
