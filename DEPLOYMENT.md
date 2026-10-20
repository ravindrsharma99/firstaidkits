# Deploying FirstAid Pro

Target architecture:

```
Browser ──► Cloudflare (CDN / TLS / WAF) ──► Next.js storefront
                                                │  /api/v1/* (same-origin rewrite)
                                                ▼
                                        Render (FastAPI, Docker)
                                                │  asyncpg + TLS
                                                ▼
                                        Supabase (Postgres 16)
```

Two things are worth knowing before you start:

1. **The API is deployment-ready.** It ships a Dockerfile, a `/health` liveness
   probe, a `/readyz` database probe and fail-fast production validation.
2. **The storefront runs Next.js 15.5.28 on React 19** and is already wired
   for Cloudflare Workers: `frontend/wrangler.jsonc`,
   `frontend/open-next.config.ts` and the `cf:*` scripts are in the repo. The
   `/api/v1` rewrite defaults to the production API at build time.

Live:

- Storefront: <https://firstaidpro-web.ravindrsharma99.workers.dev>
- API: <https://firstaidpro-api.onrender.com> (`/health`, `/readyz`)

---

## 1. Supabase — Postgres

1. Create a project at <https://supabase.com/dashboard>. Choose the region
   closest to your users (**Mumbai / `ap-south-1`** for India) and a strong
   database password.
2. Open **Project Settings → Database → Connection string** and copy the
   **Session pooler** URI (host `aws-0-ap-south-1.pooler.supabase.com`,
   port `5432`).

   Use the pooler, not the direct `db.<ref>.supabase.co` host: new Supabase
   projects expose direct connections over IPv6 only, and Render does not
   guarantee IPv6 egress. Session mode supports the prepared statements that
   asyncpg relies on.

   The transaction pooler (port `6543`) also works — the app detects port 6543
   and disables asyncpg's statement cache automatically
   (`backend/app/core/database.py`) — but session mode is the better fit for a
   long-running API.

3. Turn the URI into the form SQLAlchemy needs:

   ```
   postgresql+asyncpg://postgres.<ref>:<password>@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require
   ```

   - Change the scheme `postgresql://` → `postgresql+asyncpg://`.
   - URL-encode special characters in the password: `@` → `%40`, `#` → `%23`,
     `:` → `%3A`, `/` → `%2F`.
   - Keep `?sslmode=require` (Supabase rejects unencrypted connections).

4. Apply the schema and seed the catalogue **once**, from your machine:

   ```bash
   cd backend
   DATABASE_URL='postgresql+asyncpg://…?sslmode=require' .venv/bin/python -m alembic upgrade head
   DATABASE_URL='postgresql+asyncpg://…?sslmode=require' .venv/bin/python -m app.seed
   ```

   `app.seed` is idempotent — it prints "Database already seeded" and exits if
   products exist. It creates the demo accounts:

   | Role | Email | Password |
   |---|---|---|
   | Admin | `admin@firstaidpro.in` | `Admin@12345` |
   | Reviewer | `reviewer@firstaidpro.in` | `Review@12345` |
   | Customer | `customer@firstaidpro.in` | `Customer@12345` |

   **Change the admin password immediately after the first login** (or create a
   new admin and deactivate the demo accounts) before the site is public.

5. Notes:
   - Keep the pool small: the app defaults to 5 + 5 overflow connections
     (`DB_POOL_SIZE`, `DB_MAX_OVERFLOW`), comfortably inside the free/small
     compute limits.
   - The Supabase free tier pauses projects after a week of inactivity and has
     no PITR. For a real store, use the Pro plan and enable daily backups.
   - Do not enable RLS for these tables: the API connects as the database owner;
     there is no direct anon-key access from the browser.

---

## 2. Render — FastAPI

The repo includes a Blueprint (`render.yaml`).

1. Push the repo to GitHub.
2. Render Dashboard → **New → Blueprint** → select the repo → **Apply**.
3. Fill the prompted secrets:
   - `DATABASE_URL` — the Supabase URI from section 1.
   - `CORS_ORIGINS` — a JSON array, e.g.
     `["https://www.yourdomain.in","https://yourdomain.in"]`.
     (Strictly optional while the storefront proxies `/api/v1` server-side, but
     set it anyway for direct/admin tooling.)
4. The first deploy:
   - builds `backend/Dockerfile`;
   - `docker-entrypoint.sh` runs `alembic upgrade head`, then starts uvicorn on
     `$PORT` with proxy headers;
   - Render polls `/health` (liveness, no DB) for the deploy check.

5. Verify:

   ```bash
   curl -i https://firstaidpro-api.onrender.com/health
   curl -i https://firstaidpro-api.onrender.com/readyz
   # → {"status":"ok"} and a database round-trip respectively
   ```

6. If you did not seed locally, use **Render → Shell**:

   ```bash
   python -m app.seed
   ```

7. Render-specific things that matter:
   - Use the **Starter** plan. Free instances sleep after 15 minutes; the first
     request then takes ~50 s, which will make Razorpay webhooks time out and
     retry.
   - Migrations run on every boot. That is fine for one instance. If you scale
     to several, keep `RUN_MIGRATIONS=true` on exactly one and set it to
     `false` on the rest (or run migrations as a separate job).
   - `SECRET_KEY` is generated by the Blueprint. Rotating it logs everyone out.
   - The rate limiter is in-process; with multiple instances each gets its own
     counter. Move it to Redis before scaling out.
   - Logs are JSON-ish access lines with a request id — Render captures stdout
     as-is.

8. Going live with payments:
   - Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`,
     then `USE_MOCK_PAYMENTS=false`. Production startup **refuses** to boot with
     live payments enabled but missing keys.
   - Razorpay Dashboard → Webhooks:
     `https://firstaidpro-api.onrender.com/api/v1/payments/webhook`
     events `payment.captured`, `payment.failed`, `refund.processed`,
     `refund.failed`.

---

## 3. Cloudflare — storefront (Next.js 15.5 on Workers)

The repo is already wired for the Cloudflare OpenNext adapter:

| File | Purpose |
|---|---|
| `frontend/wrangler.jsonc` | Worker name, `nodejs_compat`, static assets, observability |
| `frontend/open-next.config.ts` | `defineCloudflareConfig()` |
| `frontend/package.json` | `cf:build`, `cf:preview`, `cf:deploy`, `cf:typegen` |
| `frontend/next.config.js` | `images.unoptimized` — photos are pre-sized, so no Cloudflare Images binding/bill |

Next.js was upgraded from 14.2.35 to **15.5.28 + React 19** for the adapter's
peer range (`next >=15.5.28 <16`). Dynamic params are read with `useParams()`
in client pages, which is the Next 15-safe pattern.

Node **20+** is required to build (OpenNext's dependencies use modern regex
flags). `frontend/.nvmrc` pins 22; Workers Builds uses Node 22 by default.

Verify locally:

```bash
cd frontend
BACKEND_URL=http://127.0.0.1:8002 npm run cf:build   # -> .open-next/worker.js
npm run cf:preview                                  # workerd on http://localhost:8787
```

> `cf:preview` and the `opennextjs-cloudflare deploy` wrapper start workerd,
> which requires **macOS 13.5+** (or Linux glibc 2.35+). On older machines use
> a Linux devcontainer, or deploy with the raw upload (no workerd needed):
>
> ```bash
> npm run cf:deploy:raw   # OPEN_NEXT_DEPLOY=true wrangler deploy
> ```
>
> That skips OpenNext's cache/skew-protection bookkeeping, which is a no-op
> with the default `defineCloudflareConfig()` in this repo.

Deploy with Workers Builds:

1. Cloudflare Dashboard → **Workers & Pages → Create → Workers → Connect to
   Git**.
2. Root directory `frontend`; build command **`npm run cf:build`**; deploy
   command `npx wrangler deploy` (or `npx opennextjs-cloudflare deploy`).
   The build command must be `cf:build`, not `next build` — only `cf:build`
   produces `.open-next/worker.js`.
3. No environment variables are needed: `next.config.js` bakes
   `https://firstaidpro-api.onrender.com` into the `/api/v1` rewrite for
   production builds. Override with a build-time `BACKEND_URL` only for
   staging.
4. Deploy, then add the custom domain under **Settings → Domains & Routes**.

CLI alternative:

```bash
cd frontend
npm run cf:build        # production API origin is the built-in default
npm run cf:deploy:raw   # on macOS < 13.5, or run `npm run cf:deploy`
```

Notes:

- Keep `/api/v1` same-origin through the Worker so the `SameSite=Lax` auth
  cookies keep working.
- External rewrites do not forward upstream 30x `Location` headers (OpenNext
  issue #594). This app only proxies JSON API calls and `/health`, which never
  redirect; Razorpay webhooks go straight to Render.
- Workers free plan: 100k requests/day; static assets (`/images/*`, `/_next/*`)
  are free.
- Fallback: if you ever need the Next server on Render instead, deploy
  `frontend` as a Node service (`npm ci && npm run build`, `npm start`) with
  `BACKEND_URL` set, then put Cloudflare in front as a proxied CNAME. No
  Next-specific config changes are required.

## 4. Domains, cookies, CORS

- Point the API at `api.yourdomain.in` (Render custom domain, then CNAME from
  Cloudflare — DNS only until verified, proxied afterwards is fine).
- Point the storefront at `www.yourdomain.in` / apex.
- Keep the `/api/v1` rewrite. The browser then only talks to the storefront
  origin, so the `access_token` / `refresh_token` cookies (`SameSite=Lax`,
  `Secure` when `APP_ENV=production`) work unchanged. Calling the API directly
  cross-origin would require `SameSite=None` and a CORS entry per origin.
- `CORS_ORIGINS` must be valid JSON (`["https://…"]`), not comma-separated.

---

## 5. Post-deploy checklist

```bash
curl -s https://api.yourdomain.in/health    # {"status":"ok"}
curl -s https://api.yourdomain.in/readyz    # DB round-trip
curl -sI https://www.yourdomain.in | head   # 200 + security headers
```

- [ ] Home, catalogue, product detail, cart and checkout load.
- [ ] Product photos return `image/jpeg` (not 404).
- [ ] Admin login works; change the seeded admin password.
- [ ] `/admin/settings` free-delivery threshold and feature flags load.
- [ ] Place a COD test order end-to-end; cancel it (stock returns).
- [ ] Assign a delivery partner; tracking link renders on `/account`.
- [ ] Download a GST invoice; check the invoice number series.
- [ ] Razorpay test-mode payment → webhook shows `payment.captured`.
- [ ] Trigger a refund → `refund.processed` settles it.
- [ ] Render logs show request ids; no unhandled errors.
- [ ] Supabase → Database → Backups enabled (Pro plan).

---

## 6. Operations

**Deploying a change**

- API: push to `main` → Render rebuilds → migrations run → `/health` gates the
  rollout.
- Storefront (Workers): push → Workers Builds → `opennextjs-cloudflare deploy`.
- Storefront (Render fallback): push → Render rebuilds.

**Migrations**

```bash
cd backend
DATABASE_URL='…' .venv/bin/python -m alembic upgrade head
DATABASE_URL='…' .venv/bin/python -m alembic current
```

**Backups**

`scripts/backup_db.sh` wraps `pg_dump` (custom format + sha256 + retention) for
self-managed Postgres. On Supabase, use the dashboard's scheduled backups
instead; the script still works if you point it at the pooler with `PGSSLMODE=require`.

**Scaling notes**

- One Render instance: in-memory rate limiting is fine.
- More than one: move rate limiting to Redis, set `RUN_MIGRATIONS=false` on all
  but one instance, and raise the Supabase pool limits or add PgBouncer.

---

## 7. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `prepared statement "__asyncpg_stmt_…" does not exist` | Transaction pooler (`:6543`). The code disables the cache for 6543; if it persists, switch to the session pooler (`:5432`). |
| `InvalidPasswordError` / auth failed | Password not URL-encoded in the connection string. |
| `SSL connection is required` | Append `?sslmode=require` to `DATABASE_URL`. |
| API exits: "Unsafe production configuration" | `SECRET_KEY` < 32 chars, `CORS_ORIGINS` still has localhost, or live payments without Razorpay keys. |
| `Target database is not up to date` | Migrations did not run — check the container logs for `alembic upgrade head`. |
| `SyntaxError: Invalid regular expression flags` during `cf:build` | Node < 20. Run `nvm use` (frontend pins 22) or `nvm use 22`. |
| Login works, then 401 after 30 min | Refresh cookie blocked — confirm the storefront calls the API through the same-origin rewrite. |
| Images 404 on Workers | `frontend/public/images` not committed, or `images.unoptimized` missing while no Cloudflare Images binding exists. |
| Webhooks timing out | Render free instance asleep; use Starter. |
