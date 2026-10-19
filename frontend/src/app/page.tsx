"use client";

import Link from "next/link";
import Image from "next/image";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Truck, ShieldCheck, Stethoscope, Building2, Package, MapPin, Star, PhoneCall, Newspaper } from "lucide-react";
import { api } from "@/lib/api";
import { formatINR } from "@/lib/utils";
import { useShippingPolicy, freeDeliveryCopy } from "@/lib/shipping-policy";
import { ProductCard } from "@/components/product-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

const CATEGORY_ICONS: Record<string, any> = {};

function CategoryThumb({ src, alt }: { src?: string | null; alt: string }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken) {
    return (
      <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-700 group-hover:bg-brand-600 group-hover:text-white transition-colors">
        <Stethoscope className="h-6 w-6" />
      </div>
    );
  }
  return (
    <div className="relative mx-auto mb-3 h-14 w-14 overflow-hidden rounded-full border border-brand-100 bg-brand-50">
      <Image
        src={src}
        alt={alt}
        fill
        sizes="56px"
        className="object-cover transition-transform group-hover:scale-110"
        onError={() => setBroken(true)}
      />
    </div>
  );
}

export default function HomePage() {
  const { data: categories } = useQuery({ queryKey: ["categories"], queryFn: api.categories });
  const { data: featured } = useQuery({ queryKey: ["featured"], queryFn: api.featured });
  const { data: all } = useQuery({ queryKey: ["products", "home"], queryFn: () => api.products({ page_size: 8, sort: "newest" }) });
  const { data: policy } = useShippingPolicy();
  const freeDelivery = freeDeliveryCopy(policy);
  const trustBar = [
    policy?.free_shipping_enabled
      ? { i: Truck, t: "Free Shipping", s: `Above ${formatINR(policy.free_shipping_threshold)}` }
      : policy
      ? { i: Truck, t: "Fast Delivery", s: "Charges at checkout" }
      : null,
    { i: ShieldCheck, t: "Certified Kits", s: "Quality assured" },
    { i: Stethoscope, t: "Expert Curated", s: "Pro-approved" },
    { i: PhoneCall, t: "Support", s: "7 days a week" },
  ].filter(Boolean) as { i: any; t: string; s: string }[];

  return (
    <div>
      {/* Hero */}
      <section className="bg-gradient-to-br from-brand-700 via-brand-600 to-heal-600 text-white">
        <div className="container-px py-16 md:py-24 grid md:grid-cols-2 gap-10 items-center">
          <div>
            <Badge className="bg-white/20 text-white border-transparent mb-4"> India's Trusted First-Aid Store</Badge>
            <h1 className="text-4xl md:text-5xl font-extrabold leading-tight">Be Ready for <span className="text-heal-300">Anything</span>.</h1>
            <p className="mt-4 text-lg text-white/90 max-w-lg">Certified first-aid kits for home, office, travel, and industry. Curated by professionals, delivered across India.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-white text-brand-700 hover:bg-white/90"><Link href="/products">Shop All Kits <ArrowRight className="h-4 w-4" /></Link></Button>
              <Button asChild size="lg" variant="outline" className="bg-transparent text-white border-white/50 hover:bg-white/10"><Link href="/kit-builder">Build Your Own Kit</Link></Button>
            </div>
            {freeDelivery && (
              <div className="mt-8 flex items-center gap-2 text-sm text-white/90"><Truck className="h-5 w-5" /> {freeDelivery}</div>
            )}
          </div>
          <div className="relative hidden md:block aspect-[16/9] overflow-hidden rounded-2xl shadow-2xl border border-white/15">
            <Image
              src="/images/hero.svg"
              alt="Illustration of a stocked first-aid kit with bandages, mask and medicine"
              fill
              sizes="(max-width:768px) 100vw, 50vw"
              className="object-cover"
              unoptimized
            />
          </div>
        </div>
      </section>

      {/* Trust bar */}
      <section className="border-b bg-white">
        <div className="container-px grid grid-cols-2 md:grid-cols-4 divide-x divide-border">
          {trustBar.map((x) => (
            <div key={x.t} className="flex items-center gap-3 py-5 px-4 justify-center">
              <x.i className="h-6 w-6 text-heal-600" />
              <div><p className="text-sm font-semibold">{x.t}</p><p className="text-xs text-muted-foreground">{x.s}</p></div>
            </div>
          ))}
        </div>
      </section>

      {/* Categories */}
      <section className="container-px py-14">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold">Shop by Category</h2>
          <Link href="/categories" className="text-sm font-medium text-brand-700 hover:underline">View all</Link>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {(categories || []).slice(0, 10).map((c) => (
            <Link key={c.id} href={`/products?category=${c.id}`} className="group rounded-xl border bg-white p-4 text-center hover:border-brand-400 hover:shadow-sm transition-all">
              <CategoryThumb src={c.image_url} alt={c.name} />
              <p className="text-sm font-medium leading-tight">{c.name}</p>
            </Link>
          ))}
        </div>
      </section>

      {/* Best sellers */}
      <section className="bg-muted/40 py-14">
        <div className="container-px">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-bold">Best Sellers</h2>
            <Link href="/products?sort=popularity" className="text-sm font-medium text-brand-700 hover:underline">View all</Link>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {(featured || []).map((p) => <ProductCard key={p.id} product={p} />)}
          </div>
        </div>
      </section>

      {/* New arrivals */}
      <section className="container-px py-14">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold">New Arrivals</h2>
          <Link href="/products?sort=newest" className="text-sm font-medium text-brand-700 hover:underline">View all</Link>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {(all?.items || []).map((p) => <ProductCard key={p.id} product={p} />)}
        </div>
      </section>

      {/* Emergency preparedness */}
      <section className="bg-brand-900 text-white py-14">
        <div className="container-px grid md:grid-cols-2 gap-8 items-center">
          <div>
            <Badge className="bg-heal-500 text-white mb-4">Emergency Preparedness</Badge>
            <h2 className="text-3xl font-bold">Disasters don't wait. Neither should you.</h2>
            <p className="mt-3 text-white/80">Our 72-hour emergency kits keep your family safe when it matters most. Be prepared for earthquakes, floods, and power outages.</p>
            <Button asChild size="lg" className="mt-6 bg-heal-500 hover:bg-heal-400"><Link href="/products?search=disaster">Shop Emergency Kits <ArrowRight className="h-4 w-4" /></Link></Button>
          </div>
          <div className="relative aspect-[12/7] overflow-hidden rounded-2xl border border-white/10 shadow-xl">
            <Image
              src="/images/emergency.svg"
              alt="Emergency disaster preparedness kit illustration"
              fill
              sizes="(max-width:768px) 100vw, 50vw"
              className="object-cover"
              unoptimized
            />
          </div>
        </div>
      </section>

      {/* Corporate + Kit builder */}
      <section className="container-px py-14 grid md:grid-cols-2 gap-6">
        <Card className="overflow-hidden">
          <CardContent className="p-8">
            <Building2 className="h-10 w-10 text-brand-600 mb-4" />
            <h3 className="text-xl font-bold">Corporate & Bulk Orders</h3>
            <p className="mt-2 text-muted-foreground">Outfit your entire office, school, or site with compliant first-aid kits. Volume discounts, GST invoices, and dedicated support.</p>
            <Button asChild className="mt-5"><Link href="/corporate">Request a Quote <ArrowRight className="h-4 w-4" /></Link></Button>
          </CardContent>
        </Card>
        <Card className="overflow-hidden">
          <CardContent className="p-8">
            <Package className="h-10 w-10 text-heal-600 mb-4" />
            <h3 className="text-xl font-bold">Build Your Own Kit</h3>
            <p className="mt-2 text-muted-foreground">Customize a first-aid kit tailored to your needs. Pick a container, add the supplies you want, and see live pricing.</p>
            <Button asChild variant="heal" className="mt-5"><Link href="/kit-builder">Start Building <ArrowRight className="h-4 w-4" /></Link></Button>
          </CardContent>
        </Card>
      </section>

      {/* Reviews */}
      <section className="bg-muted/40 py-14">
        <div className="container-px">
          <h2 className="text-2xl font-bold text-center mb-8">Trusted by 10,000+ customers</h2>
          <div className="grid md:grid-cols-3 gap-4">
            {[
              { n: "Ananya Sharma", r: 5, t: "Perfect for my home. Well-organized and comprehensive. Delivery was quick!", c: "Home Kit" },
              { n: "Rahul Verma", r: 5, t: "Outfitted our whole office with these. Great quality and GST invoice was smooth.", c: "Office Kit" },
              { n: "Priya Nair", r: 4, t: "The travel kit is compact and has everything I need. Highly recommend.", c: "Travel Kit" },
            ].map((rev) => (
              <Card key={rev.n}>
                <CardContent className="p-6">
                  <div className="flex gap-1 mb-2">{Array.from({ length: 5 }).map((_, i) => <Star key={i} className={`h-4 w-4 ${i < rev.r ? "fill-amber-400 text-amber-400" : "text-muted"}`} />)}</div>
                  <p className="text-sm text-muted-foreground mb-3">"{rev.t}"</p>
                  <div className="flex items-center justify-between"><p className="text-sm font-semibold">{rev.n}</p><Badge variant="info">{rev.c}</Badge></div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Newsletter */}
      <section id="contact" className="container-px py-14">
        <Card className="bg-gradient-to-r from-brand-600 to-heal-600 text-white border-0">
          <CardContent className="p-10 text-center">
            <Newspaper className="h-10 w-10 mx-auto mb-4" />
            <h2 className="text-2xl font-bold">Get safety tips & exclusive offers</h2>
            <p className="mt-2 text-white/90">Subscribe to our newsletter for first-aid education and discounts.</p>
            <form className="mt-6 flex max-w-md mx-auto gap-2" onSubmit={(e) => e.preventDefault()}>
              <input type="email" placeholder="you@example.com" className="flex-1 rounded-md border-0 px-4 py-2 text-sm text-foreground" />
              <Button type="submit" className="bg-white text-brand-700 hover:bg-white/90">Subscribe</Button>
            </form>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
