"use client";

import { useState } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ArrowRight, Building2, CheckCircle2, Clock, FileText, Headphones, PackageCheck, Percent, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useSiteConfig } from "@/lib/site-config";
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

const quoteSchema = z.object({
  company: z.string().trim().min(2, "Enter your company / organisation name"),
  contact_name: z.string().trim().min(2, "Enter the contact person's name"),
  email: z.string().trim().min(1, "Email is required").email("Enter a valid email address"),
  phone: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"),
  quantity: z.coerce.number().int("Enter a whole number").min(1, "Minimum 1 kit"),
  requirements: z.string().trim().min(10, "Tell us a little more about your requirements"),
});
type QuoteFormValues = z.infer<typeof quoteSchema>;

const textareaCls =
  "flex min-h-[110px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

const BENEFITS = [
  { icon: Percent, title: "Volume discounts", desc: "Tiered pricing from 10 kits upwards — the more you order, the more you save." },
  { icon: FileText, title: "GST invoices", desc: "Proper GST-compliant tax invoices for every order, ideal for compliance audits." },
  { icon: Headphones, title: "Dedicated support", desc: "A named account manager for reorders, customisations and urgent requirements." },
  { icon: PackageCheck, title: "Custom kits & branding", desc: "Add your company logo, choose contents per BIS/OSHA norms, and co-brand the kit." },
];

const PACKAGES = [
  {
    title: "Office & Corporate",
    href: "/products?search=office",
    desc: "Compliant kits for desks, floors and cafeterias. Restock annually with a single PO.",
    points: ["20–50 person coverage", "Fire blanket & eye wash options", "Wall-mountable cabinets"],
  },
  {
    title: "School & Campus",
    href: "/products?search=school",
    desc: "Child-safe, easy-to-use kits designed for playgrounds, labs and hostels.",
    points: ["Child-resistant packaging", "Simple pictorial first-aid guide", "Bulk trainer workshops available"],
  },
  {
    title: "Industrial & Site",
    href: "/products?search=industrial",
    desc: "Rugged kits for factories, warehouses and construction sites that meet statutory checks.",
    points: ["OSHA / BIS aligned contents", "Burn & trauma modules", "High-visibility outdoor cases"],
  },
];

export default function CorporatePage() {
  const { toast } = useToast();
  const { config } = useSiteConfig();
  const corporateEnabled = config.features.corporate_quotes_enabled;
  const [submitted, setSubmitted] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<QuoteFormValues>({
    defaultValues: { company: "", contact_name: "", email: "", phone: "", quantity: 10, requirements: "" },
    resolver: zodResolver(quoteSchema),
  });

  const onSubmit = async (values: QuoteFormValues) => {
    try {
      const res = await fetch("/api/v1/corporate/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      if (!res.ok) {
        let detail = `We couldn't submit your request (HTTP ${res.status}).`;
        try {
          const body = await res.json();
          if (typeof body?.detail === "string") detail = body.detail;
        } catch {}
        throw new Error(detail);
      }
      setSubmitted(true);
      reset();
    } catch (e) {
      toast((e as Error)?.message || "Something went wrong", "error");
    }
  };

  return (
    <div>
      {/* Hero */}
      <section className="bg-gradient-to-br from-brand-800 via-brand-700 to-heal-700 text-white">
        <div className="container-px py-16 md:py-20">
          <div className="max-w-2xl">
            <Badge className="mb-4 bg-white/20 border-transparent">Corporate &amp; B2B</Badge>
            <h1 className="text-3xl font-extrabold leading-tight md:text-5xl">
              Keep your team safe. <span className="text-heal-300">Stay compliant.</span>
            </h1>
            <p className="mt-4 text-lg text-white/90">
              Outfit your office, school or site with certified first-aid kits — at volume, with GST invoices and a dedicated account manager.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg" className="bg-white text-brand-700 hover:bg-white/90">
                <Link href="#quote">Request a Quote <ArrowRight className="h-4 w-4" /></Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="bg-transparent text-white border-white/50 hover:bg-white/10">
                <Link href="#packages">View Packages</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Benefits */}
      <section className="container-px py-14">
        <h2 className="text-2xl font-bold">Why teams choose FirstAid Pro</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {BENEFITS.map((b) => (
            <Card key={b.title}>
              <CardContent className="p-6">
                <div className="grid h-11 w-11 place-items-center rounded-lg bg-brand-50 text-brand-700">
                  <b.icon className="h-6 w-6" />
                </div>
                <h3 className="mt-4 font-semibold">{b.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{b.desc}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>

      {/* Packages */}
      <section id="packages" className="bg-muted/40 py-14">
        <div className="container-px">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold">Popular packages</h2>
            <Link href="/products" className="text-sm font-medium text-brand-700 hover:underline">Browse the full catalogue</Link>
          </div>
          <div className="mt-6 grid gap-4 md:grid-cols-3">
            {PACKAGES.map((p) => (
              <Card key={p.title} className="flex flex-col">
                <CardContent className="flex flex-1 flex-col p-6">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-5 w-5 text-heal-600" />
                    <h3 className="font-semibold">{p.title} Kits</h3>
                  </div>
                  <p className="mt-2 text-sm text-muted-foreground">{p.desc}</p>
                  <ul className="mt-4 space-y-1.5 text-sm">
                    {p.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-heal-600" /> {pt}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-auto pt-5">
                    <Button asChild variant="outline" className="w-full">
                      <Link href={p.href}>Explore kits <ArrowRight className="h-4 w-4" /></Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Quote form */}
      <section id="quote" className="container-px py-14">
        <div className="grid gap-8 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <h2 className="text-2xl font-bold">Request a Quote</h2>
            <p className="mt-2 text-muted-foreground">
              Tell us what you need and our team will get back within one business day with custom pricing and lead times.
            </p>
            <ul className="mt-6 space-y-3 text-sm">
              {[
                "Volume-based pricing on every quote",
                "GST invoice & official PO support",
                "Annual restock reminders",
                "Custom contents & branding available",
              ].map((t) => (
                <li key={t} className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-heal-600" /> {t}
                </li>
              ))}
            </ul>
          </div>

          {corporateEnabled ? (
          <Card>
            <CardContent className="p-6">
              {submitted ? (
                <div className="py-8 text-center">
                  <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-heal-100">
                    <CheckCircle2 className="h-8 w-8 text-heal-600" />
                  </div>
                  <h3 className="mt-4 text-xl font-bold">Thank you — your request is in!</h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Our B2B team will reach out to you within one business day with a tailored quote.
                  </p>
                  <Button variant="outline" className="mt-5" onClick={() => setSubmitted(false)}>
                    Submit another request
                  </Button>
                </div>
              ) : (
                <form onSubmit={handleSubmit(onSubmit)} noValidate className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="company" className="mb-1.5 block text-sm font-medium">Company / Organisation</label>
                    <Input id="company" placeholder="Acme Pvt Ltd" {...register("company")} />
                    {errors.company && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.company.message}</p>}
                  </div>
                  <div>
                    <label htmlFor="contact_name" className="mb-1.5 block text-sm font-medium">Contact person</label>
                    <Input id="contact_name" placeholder="Full name" {...register("contact_name")} />
                    {errors.contact_name && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.contact_name.message}</p>}
                  </div>
                  <div>
                    <label htmlFor="quote-email" className="mb-1.5 block text-sm font-medium">Work email</label>
                    <Input id="quote-email" type="email" placeholder="you@company.com" {...register("email")} />
                    {errors.email && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.email.message}</p>}
                  </div>
                  <div>
                    <label htmlFor="quote-phone" className="mb-1.5 block text-sm font-medium">Phone</label>
                    <Input id="quote-phone" inputMode="numeric" placeholder="10-digit mobile number" {...register("phone")} />
                    {errors.phone && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.phone.message}</p>}
                  </div>
                  <div>
                    <label htmlFor="quantity" className="mb-1.5 block text-sm font-medium">Approx. quantity (kits)</label>
                    <Input id="quantity" type="number" min={1} {...register("quantity")} />
                    {errors.quantity && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.quantity.message}</p>}
                  </div>
                  <div className="sm:col-span-2">
                    <label htmlFor="requirements" className="mb-1.5 block text-sm font-medium">Requirements</label>
                    <textarea
                      id="requirements"
                      className={textareaCls}
                      placeholder="Kit types, number of locations, compliance needs, branding, delivery timeline…"
                      {...register("requirements")}
                    />
                    {errors.requirements && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.requirements.message}</p>}
                  </div>
                  <div className="sm:col-span-2">
                    <Button type="submit" size="lg" className="w-full" disabled={isSubmitting}>
                      <Send className="h-4 w-4" /> {isSubmitting ? "Submitting…" : "Request Quote"}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
          ) : (
            <Card>
              <CardContent className="p-8 text-center">
                <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-amber-50 text-amber-600">
                  <Clock className="h-7 w-7" />
                </div>
                <h3 className="mt-4 text-xl font-bold">Corporate requests are temporarily paused</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  We&apos;re not accepting bulk quote requests right now. Please check back soon, or browse our
                  ready-made kits in the meantime.
                </p>
                <Button asChild variant="outline" className="mt-5">
                  <Link href="/products">Browse kits</Link>
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </section>
    </div>
  );
}
