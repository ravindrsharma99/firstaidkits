"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ChevronRight, Stethoscope } from "lucide-react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui/button";
import type { Category } from "@/lib/types";

function CategoryTile({ category }: { category: Category }) {
  const [broken, setBroken] = useState(false);
  return (
    <Link
      href={`/products?category=${category.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border bg-white transition-all hover:border-brand-400 hover:shadow-md"
    >
      <div className="relative aspect-[16/10] bg-muted/40">
        {category.image_url && !broken ? (
          <Image
            src={category.image_url}
            alt={category.name}
            fill
            sizes="(max-width:640px) 100vw, (max-width:1024px) 50vw, 33vw"
            className="object-cover transition-transform group-hover:scale-105"
            onError={() => setBroken(true)}
          />
        ) : (
          <div className="grid h-full w-full place-items-center bg-gradient-to-br from-brand-50 to-heal-50 text-brand-700">
            <Stethoscope className="h-10 w-10 opacity-70" />
          </div>
        )}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <p className="font-semibold leading-tight group-hover:text-brand-700">{category.name}</p>
        {category.description && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{category.description}</p>}
        <span className="mt-auto flex items-center gap-1 pt-3 text-sm font-medium text-brand-700">
          Browse products <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
    </Link>
  );
}

export default function CategoriesPage() {
  const { data: categories, isLoading, isError, refetch } = useQuery({ queryKey: ["categories"], queryFn: api.categories });

  return (
    <div className="container-px py-10">
      <div className="mb-8">
        <h1 className="text-2xl font-bold md:text-3xl">Shop by Category</h1>
        <p className="mt-1 text-sm text-muted-foreground">Find the right first-aid supplies for every situation.</p>
      </div>

      {isError ? (
        <div className="rounded-xl border border-alert-500/40 bg-alert-500/5 p-10 text-center">
          <AlertCircle className="mx-auto h-10 w-10 text-alert-500" />
          <p className="mt-3 font-medium">We couldn&apos;t load categories.</p>
          <Button className="mt-4" variant="outline" onClick={() => refetch()}>Retry</Button>
        </div>
      ) : isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-60 skeleton" />
          ))}
        </div>
      ) : (categories ?? []).length === 0 ? (
        <div className="rounded-xl border bg-white p-10 text-center">
          <Stethoscope className="mx-auto h-12 w-12 text-muted-foreground opacity-60" />
          <p className="mt-3 font-semibold">No categories yet</p>
          <p className="mt-1 text-sm text-muted-foreground">Meanwhile, browse everything in our shop.</p>
          <Button asChild className="mt-4"><Link href="/products">Browse All Products</Link></Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(categories ?? []).map((c) => (
            <CategoryTile key={c.id} category={c} />
          ))}
        </div>
      )}
    </div>
  );
}
