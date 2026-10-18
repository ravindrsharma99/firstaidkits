"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ShoppingCart, Star, BadgeCheck } from "lucide-react";
import type { Product } from "@/lib/types";
import { formatINR, cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { useToast } from "@/components/toast";

export function ProductCard({ product }: { product: Product }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [imgErr, setImgErr] = useState(false);
  const discount = Math.round(((Number(product.mrp) - Number(product.price)) / Number(product.mrp)) * 100);
  const add = useMutation({
    mutationFn: () => api.addToCart(product.id, 1),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cart"] });
      toast(`${product.name} added to cart`, "success");
    },
    onError: (e: Error) => toast(e.message, "error"),
  });

  const img = product.images[0]?.url;

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border bg-white shadow-sm transition-all hover:shadow-md">
      <Link href={`/products/${product.slug}`} className="relative block aspect-square bg-muted/40 overflow-hidden">
        {img && !imgErr ? (
          <Image src={img} alt={product.name} fill sizes="(max-width:768px) 50vw, 25vw" className="object-cover transition-transform group-hover:scale-105" onError={() => setImgErr(true)} />
        ) : (
          <div className="grid h-full w-full place-items-center text-muted-foreground"><ShoppingCart className="h-10 w-10 opacity-40" /></div>
        )}
        {discount > 0 && <Badge variant="destructive" className="absolute left-2 top-2">{discount}% OFF</Badge>}
        {product.requires_prescription && <Badge variant="warning" className="absolute right-2 top-2">Rx</Badge>}
      </Link>
      <div className="flex flex-1 flex-col p-3">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{product.brand}</p>
        <Link href={`/products/${product.slug}`} className="line-clamp-2 text-sm font-medium leading-snug hover:text-brand-700 mt-0.5">
          {product.name}
        </Link>
        <div className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
          <span>{Number(product.rating_avg).toFixed(1)}</span>
          <span>({product.rating_count})</span>
        </div>
        <div className="mt-auto pt-2 flex items-end justify-between">
          <div>
            <span className="text-base font-bold">{formatINR(product.price)}</span>
            <span className="ml-1.5 text-xs text-muted-foreground line-through">{formatINR(product.mrp)}</span>
          </div>
        </div>
        <Button size="sm" className="mt-2 w-full" disabled={add.isPending} onClick={() => add.mutate()}>
          <ShoppingCart className="h-4 w-4" /> {add.isPending ? "Adding…" : "Add to Cart"}
        </Button>
      </div>
    </div>
  );
}
