"use client";

// Shared, cached view of the public free-delivery policy (GET /shipping/policy).
// Storefront copy is driven by this — never by a hardcoded threshold.

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { ShippingPolicy } from "./types";
import { formatINR } from "./utils";

export const SHIPPING_POLICY_KEY = ["shipping-policy"] as const;

/** Cached for 5 minutes — the policy changes rarely and is safe to show stale briefly. */
export function useShippingPolicy() {
  return useQuery({
    queryKey: SHIPPING_POLICY_KEY,
    queryFn: api.shippingPolicy,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Marketing copy for the current policy:
 *  - policy not loaded yet → "" (render nothing; never block on the query)
 *  - enabled  → "Free delivery on orders above ₹400"
 *  - disabled → "Delivery charges calculated at checkout"
 */
export function freeDeliveryCopy(policy: ShippingPolicy | undefined): string {
  if (!policy) return "";
  return policy.free_shipping_enabled
    ? `Free delivery on orders above ${formatINR(policy.free_shipping_threshold)}`
    : "Delivery charges calculated at checkout";
}
