"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BarChart3, Bell, Boxes, Building2, ClipboardList, CreditCard, FileCheck2, FileText, FolderTree, Images, LayoutDashboard, Loader2, Percent, RotateCcw, Settings2, ShieldCheck, Star, TicketPercent, Truck, Users } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/admin/reports", label: "Reports", icon: BarChart3, exact: false },
  { href: "/admin/orders", label: "Orders", icon: ClipboardList, exact: false },
  { href: "/admin/returns", label: "Returns", icon: RotateCcw, exact: false },
  { href: "/admin/products", label: "Products", icon: Boxes, exact: false },
  { href: "/admin/categories", label: "Categories", icon: FolderTree, exact: false },
  { href: "/admin/coupons", label: "Coupons", icon: TicketPercent, exact: false },
  { href: "/admin/banners", label: "Banners", icon: Images, exact: false },
  { href: "/admin/reviews", label: "Reviews", icon: Star, exact: false },
  { href: "/admin/corporate-quotes", label: "Quotes", icon: Building2, exact: false },
  { href: "/admin/prescriptions", label: "Prescriptions", icon: FileCheck2, exact: false },
  { href: "/admin/shipping", label: "Shipping", icon: Percent, exact: false },
  { href: "/admin/delivery", label: "Delivery", icon: Truck, exact: false },
  { href: "/admin/payments", label: "Payments", icon: CreditCard, exact: false },
  { href: "/admin/invoice-settings", label: "Invoice", icon: FileText, exact: false },
  { href: "/admin/users", label: "Users", icon: Users, exact: false },
  { href: "/admin/settings", label: "Feature flags", icon: Settings2, exact: false },
  { href: "/admin/notifications", label: "Notifications", icon: Bell, exact: false },
  { href: "/admin/audit", label: "Audit log", icon: ShieldCheck, exact: false },
];

const LOGIN_NEXT = `/login?next=${encodeURIComponent("/admin")}`;

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();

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
