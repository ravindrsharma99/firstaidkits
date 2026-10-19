"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Cross, Search, ShoppingBag, User, Menu, X, AlertTriangle } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useShippingPolicy } from "@/lib/shipping-policy";
import { useSiteConfig } from "@/lib/site-config";
import { formatINR } from "@/lib/utils";
import { Button } from "@/components/ui/button";

const NAV = [
  { href: "/products", label: "All Kits" },
  { href: "/categories", label: "Categories" },
  { href: "/kit-builder", label: "Build a Kit" },
  { href: "/corporate", label: "Corporate" },
  { href: "/track", label: "Track Order" },
];

export function Header() {
  const { user, logout } = useAuth();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const { data: cart } = useQuery({ queryKey: ["cart"], queryFn: api.cart, enabled: mounted });
  const itemCount = cart?.items.reduce((n, i) => n + i.quantity, 0) || 0;

  const { data: policy } = useShippingPolicy();
  const { config } = useSiteConfig();

  // Feature-flagged links: hide experiences the admin has switched off.
  const navItems = NAV.filter((n) => {
    if (n.href === "/kit-builder") return config.features.kit_builder_enabled;
    if (n.href === "/corporate") return config.features.corporate_quotes_enabled;
    return true;
  });

  const onSearch = (e: React.FormEvent) => {
    e.preventDefault();
    router.push(`/products?search=${encodeURIComponent(q)}`);
  };

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/80">
      <div className="bg-brand-700 text-white text-center text-xs py-1.5 px-4 font-medium">
        {policy?.free_shipping_enabled
          ? `FREE Delivery on Orders Above ${formatINR(policy.free_shipping_threshold)} · Use code `
          : "Pan-India Delivery · Use code "}
        <span className="font-bold">WELCOME10</span>
      </div>
      {config.maintenance_mode && (
        <div
          role="status"
          className="flex items-center justify-center gap-1.5 border-b border-amber-300 bg-amber-50 px-4 py-1.5 text-center text-xs font-medium text-amber-900"
        >
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          We&apos;re doing quick maintenance — checkout will be back shortly.
        </div>
      )}
      <div className="container-px flex h-16 items-center gap-4">
        <button className="lg:hidden p-2" onClick={() => setOpen(!open)} aria-label="Menu">
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        <Link href="/" className="flex items-center gap-2 font-bold text-xl text-brand-700">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-white"><Cross className="h-5 w-5" /></span>
          <span className="hidden sm:block">FirstAid<span className="text-heal-600">Pro</span></span>
        </Link>
        <form onSubmit={onSearch} className="hidden md:flex flex-1 max-w-xl relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search kits, supplies, brands…"
            className="w-full rounded-full border border-input bg-muted/50 pl-9 pr-4 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </form>
        <nav className="hidden lg:flex items-center gap-5 text-sm font-medium ml-auto">
          {navItems.map((n) => (
            <Link key={n.href} href={n.href} className="text-foreground/80 hover:text-brand-700 transition-colors">
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2 ml-auto lg:ml-0">
          {mounted && user ? (
            <>
              {user.role === "admin" && <Link href="/admin" className="hidden sm:block text-sm font-medium text-heal-600 hover:underline">Admin</Link>}
              <Link href="/account" className="p-2 hover:bg-muted rounded-md" aria-label="Account"><User className="h-5 w-5" /></Link>
              <Button variant="ghost" size="sm" onClick={() => logout().then(() => router.push("/"))}>Logout</Button>
            </>
          ) : (
            <Link href="/login" className="text-sm font-medium hover:text-brand-700">Sign in</Link>
          )}
          <Link href="/cart" className="relative p-2 hover:bg-muted rounded-md" aria-label="Cart">
            <ShoppingBag className="h-5 w-5" />
            {mounted && itemCount > 0 && (
              <span className="absolute -top-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-alert-500 text-white text-[10px] font-bold">{itemCount}</span>
            )}
          </Link>
        </div>
      </div>
      {open && (
        <nav className="lg:hidden border-t px-4 py-3 flex flex-col gap-3">
          {navItems.map((n) => (
            <Link key={n.href} href={n.href} className="py-1 text-sm font-medium" onClick={() => setOpen(false)}>{n.label}</Link>
          ))}
        </nav>
      )}
    </header>
  );
}
