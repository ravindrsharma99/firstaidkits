"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, Boxes, ClipboardList, CreditCard, FileCheck2, LayoutDashboard, Loader2, LogOut, Percent, Settings2, ShieldCheck, Store, Truck } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/admin/orders", label: "Orders", icon: ClipboardList, exact: false },
  { href: "/admin/products", label: "Inventory", icon: Boxes, exact: false },
  { href: "/admin/prescriptions", label: "Prescriptions", icon: FileCheck2, exact: false },
  { href: "/admin/shipping", label: "Free delivery", icon: Percent, exact: false },
  { href: "/admin/delivery", label: "Delivery", icon: Truck, exact: false },
  { href: "/admin/payments", label: "Payments", icon: CreditCard, exact: false },
  { href: "/admin/settings", label: "Feature flags", icon: Settings2, exact: false },
  { href: "/admin/notifications", label: "Notifications", icon: Bell, exact: false },
];

const LOGIN_NEXT = `/login?next=${encodeURIComponent("/admin")}`;

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const [loggingOut, setLoggingOut] = useState(false);

  const isAdmin = user?.role === "admin";
  const unauthorized = !loading && !isAdmin;

  // Guard: only redirect once auth has finished loading (no flash).
  // - Signed out          → /login?next=/admin (login page supports `next`)
  // - Signed in, non-admin → store home, otherwise the login page would bounce
  //   straight back to /admin and loop forever.
  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace(LOGIN_NEXT);
    } else if (user.role !== "admin") {
      toast("You need an administrator account to access the admin panel.", "error");
      router.replace("/");
    }
  }, [loading, user, router, toast]);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
    } catch {
      // token is cleared by api.logout regardless
    }
    router.replace("/login");
  };

  // Auth still resolving — render a neutral shell (never the admin content).
  if (loading) {
    return (
      <div className="container-px py-6" aria-busy="true" aria-label="Loading admin">
        <div className="mb-4 h-10 w-56 skeleton" />
        <div className="flex flex-col gap-6 lg:flex-row">
          <div className="h-64 w-full rounded-lg skeleton lg:w-60" />
          <div className="flex-1 space-y-4">
            <div className="h-9 w-64 skeleton" />
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-28 skeleton" />
              ))}
            </div>
            <div className="h-56 skeleton" />
          </div>
        </div>
      </div>
    );
  }

  // Not signed in (or not an admin) — redirect in flight.
  if (unauthorized) {
    return (
      <div className="container-px flex min-h-[60vh] flex-col items-center justify-center py-16 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-brand-600" />
        <p className="mt-4 font-medium">{user ? "Administrator access required" : "Redirecting you to sign in…"}</p>
        <p className="mt-1 text-sm text-muted-foreground">
          The admin panel is restricted to administrator accounts.
        </p>
        <Button asChild className="mt-6" variant="outline">
          <Link href={user ? "/" : LOGIN_NEXT}>{user ? "Back to store" : "Go to sign in"}</Link>
        </Button>
      </div>
    );
  }

  return (
    <div data-admin-shell className="container-px py-6">
      {/* Top bar */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-white p-3 sm:p-4">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-600 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="flex items-center gap-2 font-semibold leading-tight">
              FirstAid Pro Admin
              <Badge variant="info" className="capitalize">
                {user?.role}
              </Badge>
            </p>
            <p className="truncate text-xs text-muted-foreground">{user?.full_name || user?.email}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/">
              <Store className="h-4 w-4" /> Back to store
            </Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={handleLogout} disabled={loggingOut}>
            <LogOut className="h-4 w-4" /> {loggingOut ? "Signing out…" : "Log out"}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-6 lg:flex-row">
        {/* Sidebar (horizontal scroll on small screens) */}
        <nav
          aria-label="Admin navigation"
          className="flex gap-1 overflow-x-auto rounded-xl border bg-white p-1.5 lg:w-60 lg:shrink-0 lg:flex-col lg:self-start lg:p-2"
        >
          {NAV.map(({ href, label, icon: Icon, exact }) => {
            const active = exact ? pathname === href : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
                  active ? "bg-brand-600 text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"
                )}
              >
                <Icon className="h-4 w-4" /> {label}
              </Link>
            );
          })}
        </nav>

        {/* Page content */}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
}
