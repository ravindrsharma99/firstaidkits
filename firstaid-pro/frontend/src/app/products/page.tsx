"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ChevronLeft, ChevronRight, PackageOpen, Search, SlidersHorizontal, Sparkles, X } from "lucide-react";
import { api } from "@/lib/api";
import { ProductCard } from "@/components/product-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const SORTS = [
  { value: "popularity", label: "Popularity" },
  { value: "price_asc", label: "Price: Low to High" },
  { value: "price_desc", label: "Price: High to Low" },
  { value: "newest", label: "Newest First" },
  { value: "rating", label: "Customer Rating" },
];

const selectCls =
  "h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export default function ProductsPage() {
  return (
    <Suspense fallback={<ProductsSkeleton />}>
      <ProductsInner />
    </Suspense>
  );
}

function ProductsSkeleton() {
  return (
    <div className="container-px py-8">
      <div className="mb-6 h-9 w-56 skeleton" />
      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <div className="hidden lg:block space-y-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-8 skeleton" />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-72 skeleton" />
          ))}
        </div>
      </div>
    </div>
  );
}

function KitPromo() {
  return (
    <div className="col-span-full flex flex-col items-center justify-between gap-4 rounded-xl border border-heal-200 bg-gradient-to-r from-heal-50 to-brand-50 p-5 sm:flex-row">
      <div className="flex items-center gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-heal-600 text-white">
          <Sparkles className="h-5 w-5" />
        </div>
        <div>
          <p className="font-semibold">Can&apos;t find the right kit?</p>
          <p className="text-sm text-muted-foreground">Build your own kit — pick a container and add exactly the supplies you need.</p>
        </div>
      </div>
      <Button asChild variant="heal">
        <Link href="/kit-builder">Build Your Own Kit</Link>
      </Button>
    </div>
  );
}

function pageNumbers(current: number, total: number): (number | "gap")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>();
  [1, total, current - 1, current, current + 1].forEach((n) => {
    if (n >= 1 && n <= total) set.add(n);
  });
  const sorted = [...set].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  let prev = 0;
  for (const n of sorted) {
    if (prev && n - prev > 1) out.push("gap");
    out.push(n);
    prev = n;
  }
  return out;
}

function ProductsInner() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();

  const search = sp.get("search") ?? "";
  const category = sp.get("category") ?? "";
  const brand = sp.get("brand") ?? "";
  const minPrice = sp.get("min_price") ?? "";
  const maxPrice = sp.get("max_price") ?? "";
  const inStockOnly = sp.get("in_stock") === "1";
  const sort = sp.get("sort") ?? "popularity";
  const page = Math.max(1, Number(sp.get("page") ?? "1") || 1);

  const [searchInput, setSearchInput] = useState(search);
  const [brandInput, setBrandInput] = useState(brand);
  const [minInput, setMinInput] = useState(minPrice);
  const [maxInput, setMaxInput] = useState(maxPrice);
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => setSearchInput(search), [search]);
  useEffect(() => setBrandInput(brand), [brand]);
  useEffect(() => setMinInput(minPrice), [minPrice]);
  useEffect(() => setMaxInput(maxPrice), [maxPrice]);

  const update = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(sp.toString());
    Object.entries(patch).forEach(([k, v]) => {
      if (v === undefined || v === "") next.delete(k);
      else next.set(k, v);
    });
    if (!("page" in patch)) next.delete("page");
    router.replace(`${pathname}${next.toString() ? `?${next.toString()}` : ""}`, { scroll: false });
  };

  const params = useMemo(
    () => ({
      search: search || undefined,
      category_id: category || undefined,
      brand: brand || undefined,
      min_price: minPrice || undefined,
      max_price: maxPrice || undefined,
      in_stock_only: inStockOnly || undefined,
      sort,
      page,
      page_size: 12,
    }),
    [search, category, brand, minPrice, maxPrice, inStockOnly, sort, page]
  );

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["products", "listing", params],
    queryFn: () => api.products(params),
  });
  const { data: categories } = useQuery({ queryKey: ["categories"], queryFn: api.categories });

  const items = data?.items ?? [];
  const hasFilters = !!(search || category || brand || minPrice || maxPrice || inStockOnly);

  const clearFilters = () => router.replace(pathname, { scroll: false });

  const filterSidebar = (
    <div className="space-y-6">
      {/* Categories */}
      <div>
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Categories</p>
        <div className="space-y-1">
          <button
            onClick={() => update({ category: undefined })}
            className={cn(
              "block w-full rounded-md px-3 py-2 text-left text-sm transition-colors",
              !category ? "bg-brand-600 text-white" : "hover:bg-muted"
            )}
          >
            All Categories
          </button>
          {(categories || []).map((c) => (
            <button
              key={c.id}
              onClick={() => update({ category: category === c.id ? undefined : c.id })}
              className={cn(
                "block w-full rounded-md px-3 py-2 text-left text-sm transition-colors",
                category === c.id ? "bg-brand-600 text-white" : "hover:bg-muted"
              )}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>

      {/* Price */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          update({ min_price: minInput.trim() || undefined, max_price: maxInput.trim() || undefined });
        }}
      >
        <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Price (₹)</p>
        <div className="flex items-center gap-2">
          <Input aria-label="Minimum price" inputMode="numeric" placeholder="Min" value={minInput} onChange={(e) => setMinInput(e.target.value.replace(/[^0-9]/g, ""))} />
          <span className="text-muted-foreground">–</span>
          <Input aria-label="Maximum price" inputMode="numeric" placeholder="Max" value={maxInput} onChange={(e) => setMaxInput(e.target.value.replace(/[^0-9]/g, ""))} />
        </div>
        <Button type="submit" variant="outline" size="sm" className="mt-2 w-full">
          Apply Price
        </Button>
      </form>

      {/* Brand */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          update({ brand: brandInput.trim() || undefined });
        }}
      >
        <label htmlFor="brand-filter" className="mb-2 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Brand
        </label>
        <Input id="brand-filter" placeholder="e.g. FirstAid Pro" value={brandInput} onChange={(e) => setBrandInput(e.target.value)} />
        <Button type="submit" variant="outline" size="sm" className="mt-2 w-full">
          Apply Brand
        </Button>
      </form>

      {/* In stock */}
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={inStockOnly}
          onChange={(e) => update({ in_stock: e.target.checked ? "1" : undefined })}
          className="h-4 w-4 rounded border-input text-brand-600 focus:ring-brand-500"
        />
        In stock only
      </label>

      {hasFilters && (
        <Button variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={clearFilters}>
          <X className="h-4 w-4" /> Clear all filters
        </Button>
      )}
    </div>
  );

  return (
    <div className="container-px py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold md:text-3xl">Shop First-Aid Kits & Supplies</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Certified supplies for home, travel, office and industry.
          {data ? ` ${data.total} product${data.total === 1 ? "" : "s"} found.` : ""}
        </p>
      </div>

      {/* Search + sort bar */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <form
          className="relative flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            update({ search: searchInput.trim() || undefined });
          }}
        >
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search products"
            placeholder="Search kits, bandages, supplies…"
            className="pl-9"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </form>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className="lg:hidden" onClick={() => setShowFilters((s) => !s)}>
            <SlidersHorizontal className="h-4 w-4" /> Filters
          </Button>
          <select
            aria-label="Sort products"
            className={cn(selectCls, "sm:w-56")}
            value={sort}
            onChange={(e) => update({ sort: e.target.value === "popularity" ? undefined : e.target.value })}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                Sort: {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <aside className={cn("lg:block", showFilters ? "block" : "hidden")}>
          <div className="rounded-xl border bg-white p-4">{filterSidebar}</div>
        </aside>

        <section>
          {isError ? (
            <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-10 text-center">
              <AlertCircle className="mx-auto h-10 w-10 text-alert-500" />
              <p className="mt-3 font-medium">We couldn&apos;t load products.</p>
              <p className="mt-1 text-sm text-muted-foreground">Please check your connection and try again.</p>
              <Button className="mt-4" variant="outline" onClick={() => refetch()}>
                Retry
              </Button>
            </div>
          ) : isLoading ? (
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-72 skeleton" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border bg-white p-12 text-center">
              <PackageOpen className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
              <p className="mt-4 text-lg font-semibold">No products found</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {hasFilters ? "Try adjusting your filters or search terms." : "Products are coming back soon."}
              </p>
              {hasFilters && (
                <Button className="mt-4" variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
                {items.slice(0, 6).map((p) => (
                  <ProductCard key={p.id} product={p} />
                ))}
                {items.length >= 6 && <KitPromo />}
                {items.slice(6).map((p) => (
                  <ProductCard key={p.id} product={p} />
                ))}
                {items.length < 6 && items.length > 0 && <KitPromo />}
              </div>

              {/* Pagination */}
              {(data?.pages ?? 0) > 1 && (
                <nav aria-label="Pagination" className="mt-8 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => update({ page: String(page - 1) })}
                    aria-label="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  {pageNumbers(page, data?.pages ?? 1).map((n, i) =>
                    n === "gap" ? (
                      <span key={`gap-${i}`} className="px-1 text-muted-foreground">
                        …
                      </span>
                    ) : (
                      <Button
                        key={n}
                        variant={n === page ? "default" : "outline"}
                        size="sm"
                        className={cn("min-w-[2.25rem]", n === page && "pointer-events-none")}
                        aria-current={n === page ? "page" : undefined}
                        onClick={() => update({ page: String(n) })}
                      >
                        {n}
                      </Button>
                    )
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= (data?.pages ?? 1)}
                    onClick={() => update({ page: String(page + 1) })}
                    aria-label="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </nav>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
