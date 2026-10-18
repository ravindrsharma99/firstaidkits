"use client";

import { Suspense, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { HeartPulse, ShieldCheck, UserPlus } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from "@/components/ui/card";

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

const schema = z.object({
  full_name: z.string().trim().min(2, "Enter your full name"),
  email: z.string().trim().min(1, "Email is required").email("Enter a valid email address"),
  phone: z
    .string()
    .optional()
    .refine((v) => !v || /^[6-9]\d{9}$/.test(v), "Enter a valid 10-digit mobile number"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});
type FormValues = z.infer<typeof schema>;

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="container-px py-20"><div className="mx-auto h-96 max-w-md skeleton" /></div>}>
      <RegisterInner />
    </Suspense>
  );
}

function RegisterInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const { register: registerUser, user, loading } = useAuth();
  const { toast } = useToast();
  const next = sp.get("next") || "/";

  useEffect(() => {
    if (!loading && user) router.replace(next);
  }, [loading, user, next, router]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    defaultValues: { full_name: "", email: "", phone: "", password: "" },
    resolver: zodResolver(schema),
  });

  const onSubmit = async (values: FormValues) => {
    try {
      await registerUser({
        full_name: values.full_name,
        email: values.email,
        password: values.password,
        phone: values.phone?.trim() || undefined,
      });
      toast("Account created — welcome to FirstAid Pro!", "success");
      router.push(next);
    } catch (e) {
      toast((e as Error)?.message || "Could not create the account", "error");
    }
  };

  return (
    <div className="container-px flex min-h-[75vh] items-center justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-heal-50 text-heal-700">
            <HeartPulse className="h-6 w-6" />
          </div>
          <CardTitle className="mt-2 text-2xl">Create your account</CardTitle>
          <p className="text-sm text-muted-foreground">Track orders, upload prescriptions &amp; checkout faster</p>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            <div>
              <label htmlFor="full_name" className="mb-1.5 block text-sm font-medium">Full name</label>
              <Input id="full_name" autoComplete="name" placeholder="Your full name" {...register("full_name")} />
              {errors.full_name && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.full_name.message}</p>}
            </div>
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-medium">Email</label>
              <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" {...register("email")} />
              {errors.email && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.email.message}</p>}
            </div>
            <div>
              <label htmlFor="phone" className="mb-1.5 block text-sm font-medium">Mobile number <span className="text-xs font-normal text-muted-foreground">(optional)</span></label>
              <Input id="phone" inputMode="numeric" autoComplete="tel" placeholder="10-digit mobile number" {...register("phone")} />
              {errors.phone && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.phone.message}</p>}
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium">Password</label>
              <Input id="password" type="password" autoComplete="new-password" placeholder="At least 8 characters" {...register("password")} />
              {errors.password && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.password.message}</p>}
            </div>
            <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
              <UserPlus className="h-4 w-4" /> {isSubmitting ? "Creating account…" : "Create Account"}
            </Button>
          </form>
          <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-heal-600" /> We never share your data with third parties
          </p>
        </CardContent>
        <CardFooter className="justify-center border-t pt-4 text-sm">
          <span className="text-muted-foreground">Already have an account?</span>
          <Button asChild variant="link">
            <Link href={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
