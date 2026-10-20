"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import Image from "next/image";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ChevronRight,
  Clock,
  Gauge,
  HeartPulse,
  ListChecks,
  MapPin,
  Package,
  PackageCheck,
  RotateCcw,
  ShoppingCart,
  ShieldCheck,
  Star,
  Truck,
} from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { formatINR, cn } from "@/lib/utils";
import { useShippingPolicy, freeDeliveryCopy } from "@/lib/shipping-policy";
import { useSiteConfig } from "@/lib/site-config";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { useToast } from "@/components/toast";

interface ServiceabilityResult {
  serviceable: boolean;
  delivery_options: any[];
  message?: string | null;
  free_shipping_eligible?: boolean;
  amount_to_free_shipping?: string | null;
}

interface ReviewItem {
  id: string;
  rating: number;
  title?: string | null;
  body?: string | null;
  verified?: boolean;
  created_at?: string;
}

const FAQS = [
  {
    q: "How fast will my order arrive?",
    a: "Orders are dispatched within 24 hours. Standard delivery takes 3–5 working days, with express and same-day options available at checkout for eligible PIN codes.",
  },
  {
    q: "Are the kits certified and quality checked?",
    a: "Yes. Every kit is assembled from CE/ISO-certified supplies and passes a multi-point quality check before dispatch.",
  },
  {
    q: "What is your return policy?",
    a: "Unopened items in original packaging can be returned within 7 days of delivery. Sealed medical items are non-returnable for hygiene reasons once opened.",
  },
  {
    q: "Do you provide GST invoices?",
    a: "Yes, a GST invoice is generated for every order and sent to your registered email. Corporate GST invoices are also available for bulk orders.",
  },
  {
    q: "Why does this product need a prescription?",
    a: "Certain medicines and clinical supplies require a valid prescription. Our team verifies your prescription before the order is shipped.",
  },
];

function Stars({ value, size = "h-4 w-4" }: { value: number; size?: string }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={cn(size, i <= Math.round(value) ? "fill-amber-400 text-amber-400" : "text-muted")} />
      ))}
    </span>
  );
}

export default function ProductDetailPage() {
  // Next.js 15 hands dynamic params to client pages as a promise, so read them
  // with useParams() like the admin detail pages do.
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const { toast } = useToast();

  const [active, setActive] = useState(0);
  const [broken, setBroken] = useState<Record<string, boolean>>({});
  const [qty, setQty] = useState(1);
  const [pin, setPin] = useState("");
  const [svc, setSvc] = useState<ServiceabilityResult | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  useEffect(() => {
    setActive(0);
    setQty(1);
    setSvc(null);
    setPin("");
  }, [slug]);

  const { data: product, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["product", slug],
    queryFn: () => api.product(slug),
  });
  const { data: categories } = useQuery({ queryKey: ["categories"], queryFn: api.categories });
  const { data: policy } = useShippingPolicy();
  const { config } = useSiteConfig();
  const reviewsEnabled = config.features.reviews_enabled;
  const prescriptionEnabled = config.features.prescription_flow_enabled;

  // Availability check: does the product come back when "in stock only" is applied?
  const stockQ = useQuery({
    queryKey: ["products", "stock-check", product?.sku],
    queryFn: () => api.products({ search: product!.sku, in_stock_only: true, page_size: 10 }),
    enabled: !!product,
  });
  const inStock = product ? (stockQ.isLoading ? true : (stockQ.data?.items ?? []).some((p) => p.id === product.id)) : true;

  const { data: reviews, isLoading: reviewsLoading } = useQuery({
    queryKey: ["reviews", product?.id],
    queryFn: () => api.reviews(product!.id),
    enabled: !!product,
  });

  const { data: related } = useQuery({
    queryKey: ["products", "related", product?.category_id],
    queryFn: () => api.products({ category_id: product!.category_id!, page_size: 8 }),
    enabled: !!product?.category_id,
  });

  const checkPin = useMutation({
    mutationFn: (p: string) => api.serviceability(p, product?.weight_grams ?? 500),
    onSuccess: (r) => setSvc(r),
    onError: (e: Error) => toast(e.message, "error"),
  });

  const addToCart = useMutation({
    mutationFn: () => api.addToCart(product!.id, qty),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cart"] });
      toast(`${product!.name} added to cart`, "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const buyNow = useMutation({
    mutationFn: async () => {
      await api.addToCart(product!.id, qty);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cart"] });
      router.push("/cart");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const categoryName = useMemo(
    () => categories?.find((c) => c.id === product?.category_id)?.name,
    [categories, product?.category_id]
  );

  if (isError) {
    const status = (error as ApiError)?.status;
    return (
      <div className="container-px py-16 text-center">
        <Package className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
        <h1 className="mt-4 text-2xl font-bold">{status === 404 ? "Product not found" : "Something went wrong"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {status === 404
            ? "This product may have been removed or the link is incorrect."
            : (error as Error)?.message || "We couldn't load this product."}
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Button asChild variant="outline">
            <Link href="/products">Browse Products</Link>
          </Button>
          {status !== 404 && (
            <Button onClick={() => refetch()}>Retry</Button>
          )}
        </div>
      </div>
    );
  }

  if (isLoading || !product) {
    return (
      <div className="container-px py-8">
        <div className="h-5 w-64 skeleton mb-8" />
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="h-[420px] skeleton" />
          <div className="space-y-4">
            <div className="h-8 w-3/4 skeleton" />
            <div className="h-6 w-1/3 skeleton" />
            <div className="h-10 w-48 skeleton" />
            <div className="h-24 skeleton" />
          </div>
        </div>
      </div>
    );
  }

  const images = product.images ?? [];
  const currentUrl = images[active]?.url;
  const mrp = Number(product.mrp);
  const price = Number(product.price);
  const discount = mrp > price ? Math.round(((mrp - price) / mrp) * 100) : 0;
  const weightLabel =
    product.weight_grams && product.weight_grams >= 1000
      ? `${(product.weight_grams / 1000).toFixed(1)} kg`
      : `${product.weight_grams ?? 0} g`;
  const relatedItems = (related?.items ?? []).filter((p) => p.id !== product.id).slice(0, 4);
  const reviewItems = (reviews?.items ?? []) as ReviewItem[];

  // Kit manifest ("what's inside")
  const contents = product.contents ?? [];
  const totalPieces = contents.reduce((n, c) => n + c.qty, 0);
  const freeDelivery = freeDeliveryCopy(policy);

  return (
    <div className="container-px py-8">
      {/* Breadcrumb */}
      <nav aria-label="Breadcrumb" className="mb-6 flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <Link href="/" className="hover:text-brand-700">Home</Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <Link href="/products" className="hover:text-brand-700">Products</Link>
        {categoryName && (
          <>
            <ChevronRight className="h-3.5 w-3.5" />
            <Link href={`/products?category=${product.category_id}`} className="hover:text-brand-700">{categoryName}</Link>
          </>
        )}
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-foreground">{product.name}</span>
      </nav>

      <div className="grid gap-8 lg:grid-cols-2">
        {/* Gallery */}
        <div>
          <div className="relative aspect-square overflow-hidden rounded-xl border bg-muted/40">
            {currentUrl && !broken[currentUrl] ? (
              <Image
                key={currentUrl}
                src={currentUrl}
                alt={product.images[active]?.alt_text || product.name}
                fill
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-cover"
                onError={() => setBroken((b) => ({ ...b, [currentUrl]: true }))}
              />
            ) : (
              <div className="grid h-full w-full place-items-center text-muted-foreground">
                <HeartPulse className="h-16 w-16 opacity-40" />
              </div>
            )}
            {discount > 0 && (
              <Badge variant="destructive" className="absolute left-3 top-3">{discount}% OFF</Badge>
            )}
          </div>
          {images.length > 1 && (
            <div className="mt-3 flex gap-2 overflow-x-auto">
              {images.map((img, i) => (
                <button
                  key={img.url}
                  onClick={() => setActive(i)}
                  aria-label={`View image ${i + 1}`}
                  aria-current={i === active}
                  className={cn(
                    "relative h-16 w-16 shrink-0 overflow-hidden rounded-lg border-2 bg-muted/40 transition-colors",
                    i === active ? "border-brand-600" : "border-transparent hover:border-brand-300"
                  )}
                >
                  {!broken[img.url] ? (
                    <Image src={img.url} alt={img.alt_text || `${product.name} ${i + 1}`} fill sizes="64px" className="object-cover" onError={() => setBroken((b) => ({ ...b, [img.url]: true }))} />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-muted-foreground"><Package className="h-5 w-5" /></div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Info */}
        <div>
          {product.brand && <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{product.brand}</p>}
          <h1 className="mt-1 text-2xl font-bold leading-tight md:text-3xl">{product.name}</h1>

          <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span className="flex items-center gap-1"><Stars value={Number(product.rating_avg)} /> <span className="font-medium text-foreground">{Number(product.rating_avg).toFixed(1)}</span> ({product.rating_count} reviews)</span>
            <span className="text-muted-foreground">SKU: {product.sku}</span>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-3xl font-extrabold">{formatINR(product.price)}</span>
            {discount > 0 && (
              <>
                <span className="text-lg text-muted-foreground line-through">{formatINR(product.mrp)}</span>
                <Badge variant="success">{discount}% off</Badge>
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Inclusive of {product.gst_rate}% GST</p>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            {product.requires_prescription ? (
              <Badge variant="warning"><AlertTriangle className="mr-1 h-3 w-3" /> Prescription required</Badge>
            ) : (
              <Badge variant="success"><ShieldCheck className="mr-1 h-3 w-3" /> No prescription needed</Badge>
            )}
            <Badge variant={inStock ? "success" : "destructive"}>
              {stockQ.isLoading ? "Checking stock…" : inStock ? "In stock" : "Out of stock"}
            </Badge>
            {contents.length > 0 && (
              <Badge variant="info"><ListChecks className="mr-1 h-3 w-3" /> {totalPieces} items inside</Badge>
            )}
          </div>

          {product.requires_prescription && prescriptionEnabled && (
            <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              This item contains prescription-only medicines. A valid doctor&apos;s prescription must be uploaded and verified before dispatch.
            </div>
          )}

          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{product.description}</p>

          {/* Kit manifest — hidden entirely when the product has no contents */}
          {contents.length > 0 && (
            <Card className="mt-4">
              <CardContent className="p-4">
                <p className="flex items-center gap-2 text-sm font-semibold">
                  <PackageCheck className="h-4 w-4 text-heal-600" /> What&apos;s inside this kit
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {totalPieces} piece{totalPieces === 1 ? "" : "s"} in this kit
                </p>
                <ul className="mt-3 divide-y rounded-lg border bg-muted/30 text-sm">
                  {contents.map((c, i) => (
                    <li key={`${c.name}-${i}`} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="text-foreground">{c.name}</span>
                      <span className="shrink-0 font-mono text-xs font-semibold text-brand-700">{c.qty} ×</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {/* Specs */}
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg border bg-muted/30 p-4 text-sm">
            <div className="flex items-center gap-2 text-muted-foreground"><Gauge className="h-4 w-4" /> Weight</div>
            <dd className="font-medium">{weightLabel}</dd>
            <div className="flex items-center gap-2 text-muted-foreground"><ShieldCheck className="h-4 w-4" /> GST rate</div>
            <dd className="font-medium">{product.gst_rate}%</dd>
            <div className="flex items-center gap-2 text-muted-foreground"><Truck className="h-4 w-4" /> Free shipping</div>
            <dd className="font-medium">
              {policy?.free_shipping_enabled
                ? `On orders above ${formatINR(policy.free_shipping_threshold)}`
                : policy
                ? "Charges calculated at checkout"
                : "—"}
            </dd>
          </dl>

          {/* Quantity + actions */}
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <div className="flex items-center rounded-md border">
              <button
                type="button"
                aria-label="Decrease quantity"
                className="h-10 w-10 text-lg font-medium hover:bg-muted"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
              >
                −
              </button>
              <span className="w-10 text-center text-sm font-semibold" aria-live="polite">{qty}</span>
              <button
                type="button"
                aria-label="Increase quantity"
                className="h-10 w-10 text-lg font-medium hover:bg-muted"
                onClick={() => setQty((q) => Math.min(99, q + 1))}
              >
                +
              </button>
            </div>
            <Button size="lg" className="flex-1 min-w-[160px]" disabled={!inStock || addToCart.isPending} onClick={() => addToCart.mutate()}>
              <ShoppingCart className="h-4 w-4" /> {addToCart.isPending ? "Adding…" : "Add to Cart"}
            </Button>
            <Button size="lg" variant="heal" className="flex-1 min-w-[140px]" disabled={!inStock || buyNow.isPending} onClick={() => buyNow.mutate()}>
              {buyNow.isPending ? "Processing…" : "Buy Now"}
            </Button>
          </div>

          {/* PIN code checker */}
          <Card className="mt-6">
            <CardContent className="p-4">
              <p className="mb-2 flex items-center gap-2 text-sm font-semibold"><MapPin className="h-4 w-4 text-brand-600" /> Check delivery to your PIN code</p>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (/^\d{6}$/.test(pin)) checkPin.mutate(pin);
                }}
              >
                <Input
                  aria-label="Delivery PIN code"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6-digit PIN code"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                />
                <Button type="submit" variant="outline" disabled={pin.length !== 6 || checkPin.isPending}>
                  {checkPin.isPending ? "Checking…" : "Check"}
                </Button>
              </form>
              {svc && (
                <div className={cn("mt-3 rounded-lg border p-3 text-sm", svc.serviceable ? "border-heal-300 bg-heal-50 text-heal-800" : "border-alert-500/40 bg-alert-500/5 text-alert-600")}>
                  {svc.serviceable ? (
                    <>
                      <p className="flex items-center gap-1.5 font-medium"><Truck className="h-4 w-4" /> Deliverable to {pin}</p>
                      <p className="mt-1">
                        {svc.free_shipping_eligible
                          ? "Your order qualifies for FREE delivery."
                          : svc.amount_to_free_shipping
                          ? `Add ${formatINR(svc.amount_to_free_shipping)} more to unlock FREE delivery.`
                          : policy?.free_shipping_enabled
                          ? freeDelivery + "."
                          : "Delivery charges calculated at checkout."}
                      </p>
                      {svc.delivery_options?.length > 0 && (
                        <p className="mt-1 text-xs opacity-80">{svc.delivery_options.length} delivery option(s) available for this PIN code.</p>
                      )}
                    </>
                  ) : (
                    <p className="flex items-center gap-1.5 font-medium">
                      <AlertTriangle className="h-4 w-4" /> {svc.message || `We currently don't deliver to ${pin}.`}
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Trust strip */}
          <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs text-muted-foreground">
            {([
              policy
                ? {
                    i: Truck,
                    t: policy.free_shipping_enabled
                      ? `Free shipping above ${formatINR(policy.free_shipping_threshold)}`
                      : "Delivery across India",
                  }
                : null,
              { i: RotateCcw, t: "7-day easy returns" },
              { i: Clock, t: "Dispatch within 24h" },
            ] as ({ i: typeof Truck; t: string } | null)[])
              .filter((x): x is { i: typeof Truck; t: string } => x !== null)
              .map((x) => (
                <div key={x.t} className="rounded-lg border p-3">
                  <x.i className="mx-auto mb-1 h-4 w-4 text-heal-600" />
                  {x.t}
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Reviews */}
      <section className="mt-14" id="reviews">
        <h2 className="text-xl font-bold">Customer Reviews</h2>
        <div className="mt-4 grid gap-6 md:grid-cols-[220px_1fr]">
          <Card>
            <CardContent className="p-6 text-center">
              <p className="text-4xl font-extrabold">{Number(product.rating_avg).toFixed(1)}</p>
              <div className="mt-2 flex justify-center"><Stars value={Number(product.rating_avg)} size="h-5 w-5" /></div>
              <p className="mt-1 text-sm text-muted-foreground">Based on {product.rating_count} rating{product.rating_count === 1 ? "" : "s"}</p>
            </CardContent>
          </Card>
          <div className="space-y-4">
            {reviewsLoading ? (
              Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-24 skeleton" />)
            ) : reviewItems.length === 0 ? (
              <div className="rounded-xl border bg-white p-8 text-center">
                <Star className="mx-auto h-8 w-8 text-muted-foreground opacity-60" />
                <p className="mt-2 font-medium">No reviews yet</p>
                <p className="text-sm text-muted-foreground">
                  {reviewsEnabled ? "Be the first to review this product." : "Reviews are currently unavailable."}
                </p>
              </div>
            ) : (
              reviewItems.map((r) => (
                <Card key={r.id}>
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Stars value={r.rating} />
                        {r.title && <p className="font-semibold">{r.title}</p>}
                      </div>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        {r.verified && <Badge variant="success">Verified purchase</Badge>}
                        {r.created_at && <span>{new Date(r.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</span>}
                      </div>
                    </div>
                    {r.body && <p className="mt-2 text-sm text-muted-foreground">{r.body}</p>}
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      </section>

      {/* FAQs */}
      <section className="mt-14">
        <h2 className="text-xl font-bold">Frequently Asked Questions</h2>
        <div className="mt-4 divide-y rounded-xl border bg-white">
          {FAQS.map((f, i) => (
            <div key={f.q}>
              <button
                className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium hover:bg-muted/50"
                aria-expanded={openFaq === i}
                onClick={() => setOpenFaq(openFaq === i ? null : i)}
              >
                {f.q}
                <ChevronRight className={cn("h-4 w-4 shrink-0 transition-transform", openFaq === i && "rotate-90")} />
              </button>
              {openFaq === i && <p className="px-5 pb-4 text-sm text-muted-foreground">{f.a}</p>}
            </div>
          ))}
        </div>
      </section>

      {/* Related */}
      {relatedItems.length > 0 && (
        <section className="mt-14">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold">Related Products</h2>
            <Link href={`/products?category=${product.category_id ?? ""}`} className="text-sm font-medium text-brand-700 hover:underline">
              View all
            </Link>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-4">
            {relatedItems.map((p) => (
              <Link key={p.id} href={`/products/${p.slug}`} className="group rounded-xl border bg-white p-3 transition-all hover:shadow-md">
                <div className="relative aspect-square overflow-hidden rounded-lg bg-muted/40">
                  {p.images[0]?.url && !broken[p.images[0].url] ? (
                    <Image src={p.images[0].url} alt={p.name} fill sizes="(max-width:768px) 50vw, 25vw" className="object-cover transition-transform group-hover:scale-105" onError={() => setBroken((b) => ({ ...b, [p.images[0].url]: true }))} />
                  ) : (
                    <div className="grid h-full w-full place-items-center text-muted-foreground"><Package className="h-8 w-8 opacity-40" /></div>
                  )}
                </div>
                <p className="mt-2 line-clamp-2 text-sm font-medium group-hover:text-brand-700">{p.name}</p>
                <p className="mt-1 text-sm font-bold">{formatINR(p.price)}</p>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
