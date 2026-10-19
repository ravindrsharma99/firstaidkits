"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Backpack, Briefcase, CheckCircle2, Package, PackageOpen, Plus, Search, ShoppingCart, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import type { Product } from "@/lib/types";
import { formatINR, cn } from "@/lib/utils";
import { useSiteConfig } from "@/lib/site-config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/components/toast";

const STEPS = ["Choose Container", "Add Supplies", "Review & Add"];

const CONTAINERS = [
  { id: "bag", name: "Drawstring Carry Bag", price: "99.00", desc: "Lightweight, water-resistant pouch — great for travel", icon: Backpack },
  { id: "box", name: "Hard-Shell Box", price: "149.00", desc: "Rigid, stackable storage for home & office", icon: Package },
  { id: "kit", name: "Premium Case Kit", price: "199.00", desc: "Multi-compartment case with wall mount hooks", icon: Briefcase },
];

export default function KitBuilderPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();
  const { config } = useSiteConfig();
  const kitBuilderEnabled = config.features.kit_builder_enabled;

  const [step, setStep] = useState(0);
  const [containerId, setContainerId] = useState<string | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["products", "kit-builder"],
    queryFn: () => api.products({ in_stock_only: true, page_size: 50 }),
    enabled: kitBuilderEnabled,
  });

  const available = useMemo(() => (data?.items ?? []).filter((p) => p.is_custom_kit_component), [data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return available;
    return available.filter((p) => p.name.toLowerCase().includes(q) || (p.brand ?? "").toLowerCase().includes(q));
  }, [available, search]);

  const byId = useMemo(() => new Map(available.map((p) => [p.id, p] as const)), [available]);
  const chosen: { product: Product; quantity: number }[] = Object.entries(qty)
    .filter(([, q]) => q > 0)
    .map(([id, q]) => ({ product: byId.get(id)!, quantity: q }))
    .filter((c) => !!c.product);

  const container = CONTAINERS.find((c) => c.id === containerId);
  const suppliesTotal = chosen.reduce((sum, c) => sum + Number(c.product.price) * c.quantity, 0);
  const estimatedTotal = Number(container?.price ?? 0) + suppliesTotal;
  const hasRxItems = chosen.some((c) => c.product.requires_prescription);

  const setQtyFor = (id: string, value: number) => {
    setQty((prev) => {
      const next = { ...prev };
      if (value <= 0) delete next[id];
      else next[id] = Math.min(99, value);
      return next;
    });
  };

  const addKit = useMutation({
    mutationFn: async () => {
      for (const c of chosen) {
        await api.addToCart(c.product.id, c.quantity);
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cart"] });
      toast("Your custom kit has been added to the cart", "success");
      router.push("/cart");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  // Flag switched off — show a friendly pause card instead of the builder.
  if (!kitBuilderEnabled) {
    return (
      <div className="container-px py-16">
        <div className="mx-auto max-w-lg rounded-xl border bg-white p-10 text-center">
          <PackageOpen className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
          <h1 className="mt-4 text-2xl font-bold">Custom kits are temporarily unavailable</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            The kit builder is paused right now. You can still shop our ready-made emergency kits.
          </p>
          <Button asChild className="mt-6">
            <Link href="/products">Browse kits</Link>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="container-px py-10">
      {/* Header + step indicator */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold md:text-3xl">Build Your Own Kit</h1>
        <p className="mt-1 text-sm text-muted-foreground">Pick a container, add the supplies you need, and see a live estimated price.</p>
      </div>

      <ol aria-label="Kit builder progress" className="mb-8 flex items-center">
        {STEPS.map((label, i) => (
          <li key={label} className={cn("flex items-center", i < STEPS.length - 1 && "flex-1")}>
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  "grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 text-xs font-bold",
                  i < step ? "border-heal-600 bg-heal-600 text-white" : i === step ? "border-heal-600 bg-heal-50 text-heal-800" : "border-border bg-white text-muted-foreground"
                )}
              >
                {i < step ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
              </span>
              <span className={cn("hidden text-xs font-medium sm:inline", i === step ? "text-foreground" : "text-muted-foreground")}>{label}</span>
            </div>
            {i < STEPS.length - 1 && <div className={cn("mx-3 h-0.5 flex-1 rounded", i < step ? "bg-heal-600" : "bg-border")} />}
          </li>
        ))}
      </ol>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div>
          {/* Step 1 — container */}
          {step === 0 && (
            <fieldset>
              <legend className="mb-4 text-sm font-medium">Choose your container</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                {CONTAINERS.map((c) => {
                  const selected = containerId === c.id;
                  return (
                    <label
                      key={c.id}
                      className={cn(
                        "flex cursor-pointer flex-col items-center rounded-xl border p-6 text-center transition-colors",
                        selected ? "border-heal-600 bg-heal-50 ring-1 ring-heal-600" : "hover:border-heal-300"
                      )}
                    >
                      <input
                        type="radio"
                        name="container"
                        value={c.id}
                        checked={selected}
                        onChange={() => setContainerId(c.id)}
                        className="sr-only"
                      />
                      <span className={cn("grid h-14 w-14 place-items-center rounded-full", selected ? "bg-heal-600 text-white" : "bg-heal-50 text-heal-700")}>
                        <c.icon className="h-7 w-7" />
                      </span>
                      <span className="mt-3 font-semibold">{c.name}</span>
                      <span className="mt-1 text-xs text-muted-foreground">{c.desc}</span>
                      <span className="mt-2 text-sm font-bold">{formatINR(c.price)} <span className="text-[10px] font-normal text-muted-foreground">(estimated)</span></span>
                      {selected && <CheckCircle2 className="mt-2 h-5 w-5 text-heal-600" />}
                    </label>
                  );
                })}
              </div>
              <div className="mt-6">
                <Button size="lg" disabled={!containerId} onClick={() => setStep(1)}>
                  Next: Add Supplies <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </fieldset>
          )}

          {/* Step 2 — supplies */}
          {step === 1 && (
            <div>
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <label htmlFor="supply-search" className="sr-only">Search supplies</label>
                <div className="relative flex-1 sm:max-w-sm">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input id="supply-search" placeholder="Search supplies…" className="pl-9" value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <p className="text-sm text-muted-foreground">{filtered.length} supply item{filtered.length === 1 ? "" : "s"} available</p>
              </div>

              {isError ? (
                <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-8 text-center">
                  <p className="font-medium">Couldn&apos;t load supplies.</p>
                  <Button size="sm" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
                </div>
              ) : isLoading ? (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="h-40 skeleton" />
                  ))}
                </div>
              ) : filtered.length === 0 ? (
                <div className="rounded-xl border bg-white p-10 text-center">
                  <PackageOpen className="mx-auto h-10 w-10 text-muted-foreground opacity-60" />
                  <p className="mt-3 font-medium">No supplies match your search</p>
                  <Button size="sm" variant="outline" className="mt-3" onClick={() => setSearch("")}>Clear search</Button>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {filtered.map((p) => {
                    const q = qty[p.id] ?? 0;
                    return (
                      <div key={p.id} className={cn("flex flex-col rounded-xl border bg-white p-4 transition-colors", q > 0 && "border-heal-500 ring-1 ring-heal-500")}>
                        <div className="flex items-start justify-between gap-2">
                          <p className="line-clamp-2 text-sm font-medium">{p.name}</p>
                          {p.requires_prescription && <Badge variant="warning">Rx</Badge>}
                        </div>
                        {p.brand && <p className="mt-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">{p.brand}</p>}
                        <p className="mt-2 text-sm font-bold">{formatINR(p.price)}</p>
                        <div className="mt-auto pt-3">
                          {q === 0 ? (
                            <Button size="sm" variant="outline" className="w-full" onClick={() => setQtyFor(p.id, 1)}>
                              <Plus /> Add
                            </Button>
                          ) : (
                            <div className="flex items-center justify-between rounded-md border">
                              <button type="button" aria-label={`Decrease ${p.name}`} className="h-9 w-9 text-lg hover:bg-muted" onClick={() => setQtyFor(p.id, q - 1)}>−</button>
                              <span className="text-sm font-semibold">{q}</span>
                              <button type="button" aria-label={`Increase ${p.name}`} className="h-9 w-9 text-lg hover:bg-muted" onClick={() => setQtyFor(p.id, q + 1)}>+</button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-6 flex gap-3">
                <Button variant="outline" onClick={() => setStep(0)}>Back</Button>
                <Button disabled={chosen.length === 0} onClick={() => setStep(2)}>
                  Review Kit <ArrowRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}

          {/* Step 3 — review */}
          {step === 2 && (
            <div className="space-y-4">
              <Card>
                <CardContent className="p-5">
                  <div className="flex items-center justify-between border-b pb-3">
                    <span className="flex items-center gap-2 font-semibold"><Briefcase className="h-4 w-4 text-heal-600" /> {container?.name}</span>
                    <span className="text-sm font-bold">{formatINR(container?.price ?? 0)}</span>
                  </div>
                  <ul className="divide-y">
                    {chosen.map(({ product, quantity }) => (
                      <li key={product.id} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <p className="line-clamp-1 text-sm font-medium">{product.name}</p>
                          <p className="text-xs text-muted-foreground">{formatINR(product.price)} × {quantity}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <span className="text-sm font-bold">{formatINR(Number(product.price) * quantity)}</span>
                          <button
                            type="button"
                            aria-label={`Remove ${product.name}`}
                            className="rounded-md p-1.5 text-muted-foreground hover:bg-alert-500/10 hover:text-alert-600"
                            onClick={() => setQtyFor(product.id, 0)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>

              {hasRxItems && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <p>Your kit contains prescription items. A valid doctor&apos;s prescription must be uploaded and verified before these items are dispatched.</p>
                </div>
              )}

              <div className="flex flex-col gap-3 sm:flex-row">
                <Button variant="outline" onClick={() => setStep(1)}>Back to Supplies</Button>
                <Button size="lg" variant="heal" className="flex-1" disabled={addKit.isPending || chosen.length === 0} onClick={() => addKit.mutate()}>
                  <ShoppingCart className="h-4 w-4" /> {addKit.isPending ? "Adding to cart…" : `Add Kit to Cart (estimated ${formatINR(estimatedTotal)})`}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Live estimate */}
        <aside className="lg:sticky lg:top-24 lg:self-start">
          <Card>
            <CardContent className="p-5">
              <p className="text-sm font-semibold">Your Kit</p>
              <dl className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Container</dt>
                  <dd className="font-medium">{container ? formatINR(container.price) : "—"}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Supplies ({chosen.reduce((n, c) => n + c.quantity, 0)})</dt>
                  <dd className="font-medium">{formatINR(suppliesTotal)}</dd>
                </div>
                <div className="flex justify-between border-t pt-2">
                  <dt className="font-semibold">Estimated total</dt>
                  <dd className="text-lg font-extrabold">{formatINR(estimatedTotal)}</dd>
                </div>
              </dl>
              <p className="mt-2 text-[11px] text-muted-foreground">
                Estimated price shown for reference. Final amounts are computed by the server at checkout.
              </p>

              {chosen.length > 0 && (
                <ul className="mt-4 space-y-1.5 border-t pt-3">
                  {chosen.map(({ product, quantity }) => (
                    <li key={product.id} className="flex items-center justify-between gap-2 text-xs">
                      <span className="line-clamp-1 text-muted-foreground">{product.name} × {quantity}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${product.name}`}
                        className="shrink-0 text-muted-foreground hover:text-alert-600"
                        onClick={() => setQtyFor(product.id, 0)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              {!container && step === 0 && (
                <p className="mt-4 text-xs text-muted-foreground">Start by choosing a container above.</p>
              )}
              {container && chosen.length === 0 && (
                <p className="mt-4 text-xs text-muted-foreground">Add supplies to build your kit.</p>
              )}
              <Button asChild variant="ghost" size="sm" className="mt-3 w-full text-muted-foreground">
                <Link href="/products">Browse pre-built kits instead</Link>
              </Button>
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}
