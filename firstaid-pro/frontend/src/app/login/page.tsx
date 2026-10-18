"use client";

import { Suspense, useEffect } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { HeartPulse, LogIn, ShieldCheck } from "lucide-react";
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
  email: z.string().trim().min(1, "Email is required").email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});
type FormValues = z.infer<typeof schema>;

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="container-px py-20"><div className="mx-auto h-96 max-w-md skeleton" /></div>}>
      <LoginInner />
    </Suspense>
  );
}

function LoginInner() {
  const router = useRouter();
  const sp = useSearchParams();
  const { login, user, loading } = useAuth();
  const { toast } = useToast();
  const next = sp.get("next") || "/";

  useEffect(() => {
    if (!loading && user) router.replace(next);
  }, [loading, user, next, router]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({ defaultValues: { email: "", password: "" }, resolver: zodResolver(schema) });

  const onSubmit = async (values: FormValues) => {
    try {
      await login(values.email, values.password);
      toast(`Welcome back!`, "success");
      router.push(next);
    } catch (e) {
      toast((e as Error)?.message || "Invalid email or password", "error");
    }
  };

  return (
    <div className="container-px flex min-h-[75vh] items-center justify-center py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-700">
            <HeartPulse className="h-6 w-6" />
          </div>
          <CardTitle className="mt-2 text-2xl">Welcome back</CardTitle>
          <p className="text-sm text-muted-foreground">Sign in to your FirstAid Pro account</p>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-medium">Email</label>
              <Input id="email" type="email" autoComplete="email" placeholder="you@example.com" {...register("email")} />
              {errors.email && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.email.message}</p>}
            </div>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium">Password</label>
              <Input id="password" type="password" autoComplete="current-password" placeholder="••••••••" {...register("password")} />
              {errors.password && <p role="alert" className="mt-1 text-xs text-alert-600">{errors.password.message}</p>}
            </div>
            <Button type="submit" className="w-full" size="lg" disabled={isSubmitting}>
              <LogIn className="h-4 w-4" /> {isSubmitting ? "Signing in…" : "Sign In"}
            </Button>
          </form>
          <p className="mt-4 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-heal-600" /> Your data is encrypted and secure
          </p>
        </CardContent>
        <CardFooter className="justify-center border-t pt-4 text-sm">
          <span className="text-muted-foreground">New to FirstAid Pro?</span>
          <Button asChild variant="link">
            <Link href={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link>
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
