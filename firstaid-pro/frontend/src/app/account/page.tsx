"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ClipboardList,
  FileText,
  LogOut,
  MapPin,
  Package,
  Plus,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatINR, cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/components/toast";

/* Minimal zod ↔ react-hook-form resolver (no @hookform/resolvers dependency). */
function zodResolver(schema: z.ZodTypeAny) {
  return (async (values: Record<string, any>) => {
    const result = schema.safeParse(values);
    if (result.success) return { values: result.data, errors: {} };
    const errors: Record<string, { type: string; message: string }> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "root";
      if (!errors[key]) errors[key] = { type: issue.code, message: issue.message };
    }
    return { values: {}, errors };
  }) as any;
}

type TabId = "orders" | "addresses" | "prescriptions" | "profile";

const TABS: { id: TabId; label: string; icon: any }[] = [
  { id: "orders", label: "Orders", icon: ClipboardList },
  { id: "addresses", label: "Addresses", icon: MapPin },
  { id: "prescriptions", label: "Prescriptions", icon: FileText },
  { id: "profile", label: "Profile", icon: UserRound },
];

const STATUS_BADGE: Record<string, "success" | "warning" | "destructive" | "info"> = {
  delivered: "success",
  confirmed: "success",
  payment_confirmed: "success",
  cancelled: "destructive",
  rejected: "destructive",
  placed: "info",
  packed: "info",
  shipped: "info",
  in_transit: "info",
  out_for_delivery: "info",
  prescription_pending: "warning",
  pending: "warning",
  clarification_required: "info",
  approved: "success",
};

const titleCase = (v: string) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "");

const addressSchema = z.object({
  full_name: z.string().trim().min(2, "Enter the full name"),
  phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"),
  line1: z.string().trim().min(4, "Enter your complete address"),
  city: z.string().trim().min(2, "Enter your city"),
  state: z.string().trim().min(2, "Enter your state"),
  pincode: z.string().regex(/^\d{6}$/, "Enter a valid 6-digit PIN code"),
});
type AddressFormValues = z.infer<typeof addressSchema>;

export default function AccountPage() {
  const { user, loading, logout } = useAuth();
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState<TabId>("orders");

  useEffect(() => {
    if (!loading && !user) router.replace("/login?next=/account");
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <div className="container-px py-10">
        <div className="h-9 w-40 skeleton mb-6" />
        <div className="h-96 skeleton" />
      </div>
    );
  }

  return (
    <div className="container-px py-10">
      <div className="mb-6">
        <h1 className="text-2xl font-bold md:text-3xl">My Account</h1>
        <p className="mt-1 text-sm text-muted-foreground">Hello, {user.full_name || user.email}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        {/* Tabs */}
        <nav aria-label="Account sections" className="flex gap-1 overflow-x-auto lg:flex-col">
          {TABS.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "flex shrink-0 items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-colors",
                tab === t.id ? "bg-brand-600 text-white" : "hover:bg-muted"
              )}
            >
              <t.icon className="h-4 w-4" /> {t.label}
            </button>
          ))}
        </nav>

        <div>{tab === "orders" && <OrdersTab />}{tab === "addresses" && <AddressesTab />}{tab === "prescriptions" && <PrescriptionsTab />}{tab === "profile" && <ProfileTab onLogout={async () => { try { await logout(); router.push("/"); } catch { toast("Could not sign out", "error"); } }} />}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ orders */
function OrdersTab() {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["orders"], queryFn: () => api.orders(1) });

  if (isLoading) return <div className="space-y-3">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="h-32 skeleton" />)}</div>;
  if (isError) {
    return (
      <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-8 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-alert-500" />
        <p className="mt-2 font-medium">Couldn&apos;t load your orders</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
      </div>
    );
  }

  const orders = data?.items ?? [];
  if (orders.length === 0) {
    return (
      <div className="rounded-xl border bg-white p-10 text-center">
        <Package className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
        <p className="mt-3 font-semibold">No orders yet</p>
        <p className="mt-1 text-sm text-muted-foreground">When you place an order it will show up here.</p>
        <Button asChild className="mt-4"><Link href="/products">Start Shopping</Link></Button>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {orders.map((o) => (
        <Card key={o.id}>
          <CardContent className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{o.order_number}</p>
                  <Badge variant={STATUS_BADGE[o.status] ?? "info"}>{titleCase(o.status)}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">Placed on {fmtDate(o.created_at)} · {o.items.length} item{o.items.length === 1 ? "" : "s"}</p>
                <p className="mt-1 line-clamp-1 text-sm text-muted-foreground">{o.items.map((i) => `${i.product_name} × ${i.quantity}`).join(", ")}</p>
              </div>
              <div className="text-right">
                <p className="text-lg font-bold">{formatINR(o.total)}</p>
                <Button asChild size="sm" variant="outline" className="mt-2">
                  <Link href={`/track?order_id=${o.id}`}>Track order</Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- addresses */
function AddressesTab() {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [showForm, setShowForm] = useState(false);
  const { data: addresses, isLoading } = useQuery({ queryKey: ["addresses"], queryFn: api.addresses });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AddressFormValues>({ defaultValues: { full_name: "", phone: "", line1: "", city: "", state: "", pincode: "" }, resolver: zodResolver(addressSchema) });

  const createAddress = useMutation({
    mutationFn: (values: AddressFormValues) => api.createAddress(values),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["addresses"] });
      toast("Address saved", "success");
      reset();
      setShowForm(false);
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  return (
    <div className="space-y-4">
      {!showForm ? (
        <Button onClick={() => setShowForm(true)}><Plus className="h-4 w-4" /> Add New Address</Button>
      ) : (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Add a new address</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit((v) => createAddress.mutate(v))} noValidate className="grid gap-4 sm:grid-cols-2">
              {[
                { id: "full_name", label: "Full name", placeholder: "Recipient's name" },
                { id: "phone", label: "Mobile number", placeholder: "10-digit mobile number" },
                { id: "line1", label: "Address", placeholder: "House no, street, area", wide: true },
                { id: "city", label: "City", placeholder: "City" },
                { id: "state", label: "State", placeholder: "State" },
                { id: "pincode", label: "PIN code", placeholder: "6-digit PIN code" },
              ].map((f) => (
                <div key={f.id} className={f.wide ? "sm:col-span-2" : undefined}>
                  <label htmlFor={`addr-${f.id}`} className="mb-1.5 block text-sm font-medium">{f.label}</label>
                  <Input id={`addr-${f.id}`} placeholder={f.placeholder} {...register(f.id as keyof AddressFormValues)} />
                  {errors[f.id as keyof AddressFormValues]?.message && (
                    <p role="alert" className="mt-1 text-xs text-alert-600">{errors[f.id as keyof AddressFormValues]?.message}</p>
                  )}
                </div>
              ))}
              <div className="flex gap-3 sm:col-span-2">
                <Button type="submit" disabled={createAddress.isPending}>{createAddress.isPending ? "Saving…" : "Save Address"}</Button>
                <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <div className="space-y-3">{Array.from({ length: 2 }).map((_, i) => <div key={i} className="h-28 skeleton" />)}</div>
      ) : (addresses ?? []).length === 0 ? (
        <div className="rounded-xl border bg-white p-8 text-center">
          <MapPin className="mx-auto h-10 w-10 text-muted-foreground opacity-60" />
          <p className="mt-2 font-medium">No saved addresses</p>
          <p className="text-sm text-muted-foreground">Add an address to speed up your checkout.</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {(addresses ?? []).map((a) => (
            <Card key={a.id}>
              <CardContent className="p-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold">{a.full_name}</p>
                  {a.is_default && <Badge variant="success">Default</Badge>}
                </div>
                <p className="mt-1 text-muted-foreground">{a.line1}</p>
                <p className="text-muted-foreground">{a.city}, {a.state} — {a.pincode}</p>
                <p className="mt-1 text-muted-foreground">{a.phone}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------- prescriptions */
function PrescriptionsTab() {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["prescriptions"], queryFn: api.myPrescriptions });

  if (isLoading) return <div className="space-y-3">{Array.from({ length: 2 }).map((_, i) => <div key={i} className="h-24 skeleton" />)}</div>;
  if (isError) {
    return (
      <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-8 text-center">
        <AlertCircle className="mx-auto h-8 w-8 text-alert-500" />
        <p className="mt-2 font-medium">Couldn&apos;t load your prescriptions</p>
        <Button size="sm" variant="outline" className="mt-3" onClick={() => refetch()}>Retry</Button>
      </div>
    );
  }

  const items = data ?? [];
  if (items.length === 0) {
    return (
      <div className="rounded-xl border bg-white p-10 text-center">
        <FileText className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
        <p className="mt-3 font-semibold">No prescriptions uploaded</p>
        <p className="mt-1 text-sm text-muted-foreground">Prescriptions you upload for Rx items will appear here for verification.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {items.map((rx) => (
        <Card key={rx.id}>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-medium capitalize">{String(rx.document_type || "document").replace("/", " ")}</p>
                <Badge variant={STATUS_BADGE[rx.status] ?? "info"}>{titleCase(String(rx.status))}</Badge>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Uploaded on {fmtDate(rx.created_at)}</p>
              {rx.rejection_reason && <p className="mt-1 text-xs text-alert-600">Reason: {rx.rejection_reason}</p>}
            </div>
            {rx.order_id && (
              <Button asChild size="sm" variant="outline">
                <Link href={`/track?order_id=${rx.order_id}`}>View order</Link>
              </Button>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- profile */
function ProfileTab({ onLogout }: { onLogout: () => void }) {
  const { user } = useAuth();
  const roleLabel = useMemo(() => (user?.role ? titleCase(user.role) : "Customer"), [user]);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><UserRound className="h-4 w-4 text-brand-600" /> Profile</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Name</dt><dd className="font-medium">{user?.full_name || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Email</dt><dd className="font-medium">{user?.email}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Phone</dt><dd className="font-medium">{user?.phone || "—"}</dd></div>
          <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Account type</dt><dd><Badge variant="info">{roleLabel}</Badge></dd></div>
        </dl>
        <p className="flex items-center gap-1.5 border-t pt-3 text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-heal-600" /> Your account is protected with secure token-based authentication.
        </p>
        <Button variant="outline" className="text-alert-600 hover:bg-alert-500/5" onClick={onLogout}>
          <LogOut className="h-4 w-4" /> Sign Out
        </Button>
      </CardContent>
    </Card>
  );
}
