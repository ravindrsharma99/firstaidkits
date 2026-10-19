"use client";

// Shared, cached view of the public runtime switches (GET /site/config).
//
// The config is fetched once per browser session and shared by every consumer
// through a module-level cache + in-flight promise. If the request fails we
// fall back to permissive defaults so a backend hiccup never hides core
// storefront functionality. Admin pages can call refreshSiteConfig() after a
// mutation to update every mounted consumer immediately.

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { api } from "./api";
import type { FeatureFlagKey, SiteConfig } from "./types";

export const DEFAULT_SITE_CONFIG: SiteConfig = {
  features: {
    cod_enabled: true,
    guest_checkout: true,
    reviews_enabled: true,
    corporate_quotes_enabled: true,
    prescription_flow_enabled: true,
    kit_builder_enabled: true,
    maintenance_mode: false,
  },
  maintenance_mode: false,
  shipping: {
    free_shipping_enabled: true,
    free_shipping_threshold: "400.00",
    comparison_operator: "gt",
  },
  payments: {
    cod_enabled: true,
    mock_mode: true,
    active_gateway: "razorpay",
  },
};

interface SiteConfigState {
  config: SiteConfig;
  loaded: boolean;
  error: Error | null;
}

const SERVER_STATE: SiteConfigState = { config: DEFAULT_SITE_CONFIG, loaded: false, error: null };

let state: SiteConfigState = SERVER_STATE;
let inflight: Promise<SiteConfig> | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function load(force = false): Promise<SiteConfig> {
  if (!force && state.loaded) return Promise.resolve(state.config);
  if (inflight) return inflight;

  inflight = api
    .siteConfig()
    .then((config) => {
      state = { config, loaded: true, error: null };
      emit();
      return config;
    })
    .catch((error: unknown) => {
      const err = error instanceof Error ? error : new Error("Could not load site settings.");
      state = { config: DEFAULT_SITE_CONFIG, loaded: true, error: err };
      emit();
      return state.config;
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}

/** Force a fresh fetch (e.g. right after an admin changes a flag). */
export function refreshSiteConfig(): Promise<SiteConfig> {
  return load(true);
}

/** Read a flag directly from a config object. */
export function flagEnabled(config: SiteConfig, key: FeatureFlagKey): boolean {
  return Boolean(config.features[key]);
}

export function useSiteConfig() {
  const snapshot = useSyncExternalStore(
    subscribe,
    () => state,
    () => SERVER_STATE
  );

  useEffect(() => {
    if (!snapshot.loaded) void load(false);
  }, [snapshot.loaded]);

  const refresh = useCallback(() => load(true), []);

  return {
    config: snapshot.config,
    loading: !snapshot.loaded,
    error: snapshot.error,
    refresh,
  };
}

/** Convenience hook for a single feature flag. */
export function useFeatureFlag(key: FeatureFlagKey): boolean {
  const { config } = useSiteConfig();
  return flagEnabled(config, key);
}
