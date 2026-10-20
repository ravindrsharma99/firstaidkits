import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Defaults are enough here: no ISR/data cache, everything is server-rendered on
// demand or statically exported, and catalogue images are served as static
// assets (next/image optimisation is disabled in next.config.js).
export default defineCloudflareConfig();
