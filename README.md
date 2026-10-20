# FirstAid Pro 🚑

India-focused first-aid-kit e-commerce platform.

**Backend:** Python FastAPI (async SQLAlchemy 2, Alembic, PostgreSQL, Redis, Celery)
**Frontend:** Next.js 15.5 (App Router) · React 19 · TypeScript · Tailwind CSS · TanStack Query · React Hook Form

---

## 💡 Core business rule

> **Free delivery only when the eligible product subtotal is STRICTLY greater than ₹400.**
> An order of exactly ₹400 is **not** eligible (the customer needs ₹0.01 more).
> This decision is made **server-side only** by `ShippingPricingService` — the frontend never
> calculates or decides the payable shipping charge.
>
> Both the threshold and an on/off switch for the promotion are **admin-managed**
> (`AdminSetting`: `free_shipping_enabled`, `free_shipping_threshold`) and are read
> per request — no redeploy, and the storefront copy follows automatically via
> `GET /api/v1/shipping/policy`.

## 📦 Project structure

```
firstaid-pro/               ← repository root
├── backend/          FastAPI app (app/modules, app/models, app/integrations, alembic, tests)
├── frontend/         Next.js app (src/app, src/components, src/lib)
├── scripts/          Utilities (image generation, one-off data updates)
└── infrastructure/   Deployment configs
```

## 🚀 Quick start (development)

### Backend

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # adjust DATABASE_URL if needed
alembic upgrade head            # create schema
python -m app.db.seed           # seed catalog, warehouses, coupons, dev accounts
uvicorn app.main:app --reload --port 8002
```

API docs: <http://localhost:8002/docs>

### Frontend

```bash
cd frontend
npm install
npm run dev                     # http://localhost:3000, proxies /api/v1 -> :8002
```

### Tests

```bash
cd backend
python -m pytest tests/ -q
```

### Imagery

Catalogue photography lives in `frontend/public/images/`:

```bash
backend/.venv/bin/python scripts/generate_real_images.py   # photoreal product + category shots
backend/.venv/bin/python scripts/compose_banners.py        # hero / emergency composites
backend/.venv/bin/python scripts/update_real_images.py     # point an existing DB at the new files
```

The product photos are AI-generated (Flux, via Pollinations) with one consistent
studio-white style, so no third-party licence or attribution is involved. The
generator is resumable, respects the provider's free-tier pacing and crops the
provider watermark; the flat `.svg` illustrations remain in the repo as a
fallback. Re-run the same command to fill in any images that failed.

## 🔑 Dev accounts (seeded)

| Role       | Email                     | Password        |
|------------|---------------------------|-----------------|
| Admin      | admin@firstaidpro.in      | Admin@12345     |
| Reviewer   | reviewer@firstaidpro.in   | Review@12345    |
| Customer   | customer@firstaidpro.in   | Customer@12345  |

## 🧪 Mocked integrations

Courier adapters (Shiprocket, Delhivery, Borzo, **Ecom Express**, Shiprocket Quick,
in-house), the Razorpay payment gateway, and the transactional email/SMS senders run
in **clearly-labelled mock mode by default**. Every mock quotes `is_mock`, and mock
notifications are recorded with provider codes such as `mock_email` / `mock_sms`, so
sandbox traffic is always obvious.

Set `USE_MOCK_COURIERS=false` / `USE_MOCK_PAYMENTS=false` / `MOCK_NOTIFICATIONS=false`
and provide real credentials in `.env` to switch to live integrations. Never commit
real secrets — all keys are read from environment variables (see `.env.example`).

Ecom Express note: its rates are **contractual** (no public rate API), so the live
adapter deliberately returns no rate candidates instead of inventing prices;
serviceability and tracking use the documented API v2 paths, and manifesting stays
disabled until `ECOM_EXPRESS_MANIFEST_ENABLED=true` once the merchant contract is
provisioned.

## 🎛️ Admin control centre (everything is admin-managed)

| Page | What it controls |
|------|------------------|
| `/admin` | KPIs, recent orders |
| `/admin/orders` | Order status transitions, AWB, notes |
| `/admin/products` | Full catalogue CRUD: create/edit/archive products, kit-content manifests, images, pricing, opening stock, plus low-stock & inventory adjustments |
| `/admin/categories` | Category CRUD, images, ordering, activation; refuses to delete a category still in use |
| `/admin/coupons` | Coupon CRUD with percentage/flat rules, caps, minimum order, usage limits, validity windows |
| `/admin/banners` | Homepage/banner content by placement (hero, strip, category, checkout, PDP) |
| `/admin/reviews` | Moderation queue — approve/reject/delete; product ratings recompute automatically |
| `/admin/users` | Customer/staff directory, roles, activation, spend & recent orders (self-demotion and last-admin removal blocked) |
| `/admin/prescriptions` | Review queue (approve / reject) |
| `/admin/shipping` | Free-delivery promotion: **on/off switch** + threshold |
| `/admin/delivery` | Courier providers (enable/disable each), global mock/live courier mode, **delivery-zone CRUD** |
| `/admin/payments` | Payment gateway enable/disable, active gateway, **mock/live mode**, COD status |
| `/admin/settings` | **Feature flags** (on/off): COD, guest checkout, reviews, corporate quotes, prescriptions, kit builder, maintenance mode |
| `/admin/notifications` | Transactional notification audit trail (mock sends labelled) |
| `/admin/orders/{id}` | Full order detail: payments, refunds, shipments + tracking, timeline, allowed actions |
| `/admin/orders/{id}` (actions) | **Book shipments** (per courier, AWB + label), **assign a delivery partner + tracking id manually** (any courier, any status change), schedule pickup, refresh tracking, cancel shipment, cancel order with restock, **issue refunds**, open the **GST tax invoice** |
| `/admin/invoice-settings` | Seller legal name, address, GSTIN/PAN, place of supply, invoice number prefix and terms |
| `/admin/reports/*` | Sales (daily series, AOV, payment mix, top products/coupons, refunds) and GST summary (per rate, CGST/SGST vs IGST) |
| `/admin/returns` | Returns/RMA queue: raise per order line, approve (optionally book a return pickup), reject, receive with restock, refund |

Catalogue writes are validated server-side and audit-logged: duplicate slugs/SKUs are
rejected, a kit manifest must add up to the item count advertised in the product name
(e.g. "(40 items)"), money is parsed as `Decimal`, and products are archived rather
than hard-deleted so historical orders keep resolving. Corporate quote requests can be
moved through `pending → contacted → quoted → won/lost` from the admin API.

Feature flags are stored in `AdminSetting` and applied immediately:

- **maintenance mode** → checkout is refused server-side with a clear message
  (storefront shows a banner; admin still works)
- **COD** → hidden at checkout and rejected by the checkout service
- **reviews / corporate quotes / prescriptions** → their write endpoints return 403
- **kit builder / guest checkout** → hidden/gated in the storefront
- **courier providers** → disabled providers are never quoted or shipped with
- **payment mock mode** → overrides the env default at runtime

Public consumers read `GET /api/v1/site/config`; admins read/write
`/api/v1/admin/feature-flags`, `/api/v1/admin/payments/config`,
`/api/v1/admin/couriers`, `/api/v1/admin/delivery/zones`,
`/api/v1/admin/invoice-settings`. Every change is written to the admin audit log.

### Returns (RMA)

- Returns are raised per **order line** with a quantity, so partial returns are
  first-class. Each request gets a sequential `RET/2026-27/00001` number.
- `requested → approved → received → refunded` (or `rejected`). Approving can
  book a return shipment through an enabled courier (`pickup_scheduled`);
  rejecting restores the order's previous delivery status.
- Receiving puts the units back into stock with a `return` ledger movement
  (unless `restock: false`), and the order becomes `returned` once every unit is back.
- Refunds reuse the order refund service: gateway (mock by default) or manual
  for COD/bank transfer. Over-refunding is rejected.
- Stock is never silently double-counted: quantities already tied up in open
  returns are excluded from the returnable balance.

### Fulfilment, refunds and GST invoices

- **Shipments** are booked through the same courier adapters used for quoting.
  Disabled couriers cannot be used, prepaid orders cannot ship before capture,
  and one forward shipment is allowed per order. Mock bookings are flagged
  `is_mock` and always carry a `MOCK…` AWB.
- **Manual assignment**: `POST /api/v1/admin/orders/{id}/assignment` attaches a
  delivery partner and tracking id without calling a courier API — for
  un-integrated or in-house couriers, or AWBs booked on the courier's own
  portal. It can optionally move the order to a new status, and the order
  payload exposes `courier_name`, `tracking_url` (the courier's public page when
  known) and `track_url` (the storefront tracking page). Customers see the
  partner, AWB and ETA on their order, and can download the GST invoice and
  raise a return from their account.
- **Tracking** refreshes append courier events and advance the order status
  (`shipped → in_transit → out_for_delivery → delivered`), firing the matching
  customer notification.
- **Cancellation** releases unconsumed reservations or restocks consumed ones
  (with a `return` stock movement), cancels live shipments, writes the timeline
  and can optionally refund in the same call.
- **Refunds** are immutable rows. Gateway refunds go through Razorpay (mock by
  default); COD/bank-transfer refunds use `manual: true` and need no gateway
  payment. Payment status moves to `partially_refunded` / `refunded`;
  over-refunding is rejected, and the customer gets the refund notification.
- **Gateway webhooks** (`POST /api/v1/payments/webhook`) verify the HMAC-SHA256
  signature over the raw body, store every event (duplicate event ids are
  ignored) and reject forged payloads with `400`. `payment.captured` confirms an
  order even if the browser never called `/payments/verify`; `payment.failed`
  records the reason; `refund.processed` / `refund.failed` settle asynchronous
  gateway refunds, and a refund issued from the Razorpay dashboard is written
  into our ledger automatically. Configure the endpoint in Razorpay for
  `payment.captured`, `payment.failed`, `refund.processed` and `refund.failed`.
- **Order desk**: `GET /api/v1/admin/orders` supports free-text search (order
  number, AWB, email, phone, customer name, city, PO number, coupon), status and
  payment-status filters (comma-separated), a UTC date range and pagination with
  an accurate `total`. `GET /api/v1/admin/orders-export.csv` downloads the same
  filtered view as CSV for accounting.
- **Reports**: `GET /api/v1/admin/reports/sales?days=30` and
  `GET /api/v1/admin/reports/gst?month=YYYY-MM` reconcile against the same
  tax math used by invoices.
- **Invoices** are GST tax invoices with per-line taxable value, CGST/SGST or
  IGST (based on supplier vs buyer state), round-off, amount in words, and a
  sequential number per financial year (`FAP/2026-27/00001`) allocated once
  under a Postgres advisory lock. A print-ready HTML version is available at
  `/api/v1/admin/orders/{id}/invoice.html` (print → save as PDF).

## 📋 Features

- Catalog: 13 categories, 29 seeded products with kit-content manifests, tags, search, facets
- Cart with server-side price validation, inventory reservations, coupon engine
- 4-step checkout: address → slot → prescription → payment
- Prescription upload + dedicated reviewer/approval workflow (prescription-only SKUs)
- Free-shipping-above-₹400 rule with per-courier cost tracking & in-house rider slots
- Razorpay orders + webhooks with HMAC-SHA256 signature verification
- Order tracking, timelines, NDR actions, cancellations
- Transactional notifications (order confirmed, payment captured, status changes,
  prescription decisions, refunds) with mock/live email + SMS adapters
- Custom kit builder (auto-priced from component products)
- Corporate/B2B: bulk quote requests, GSTIN validation, credit terms
- Reviews with mandatory image for 1★/2★, moderation
- Inventory ledger (reservations, adjustments, low-stock)
- Admin dashboard: KPIs, order management with search/filters/CSV export,
  shipping config, stock adjustments
- Admin control centre: feature flags, payment gateway config, courier provider
  switches, delivery zones, notification audit — all without a redeploy
- Fulfilment: courier booking with AWB/label, pickup scheduling, live tracking,
  cancellation with inventory restock
- Refunds: partial/full gateway refunds plus manual COD settlements, reconciled
  against captured payments
- Returns/RMA: per-line requests, return pickups, restock on receipt, refunds
- GST tax invoices: per-line tax breakup, sequential per-FY numbering, printable

## 🚢 Production deployment

**Managed stack (Supabase + Render + Cloudflare):** see
[`DEPLOYMENT.md`](DEPLOYMENT.md) and [`render.yaml`](render.yaml). The API
deploys as-is; the storefront is wired for Cloudflare Workers via OpenNext
(`frontend/wrangler.jsonc`, `cf:*` scripts). Env template:
[`.env.production.example`](.env.production.example).

**Self-hosted:**

```bash
cp .env.compose.example .env.compose      # fill in secrets (never commit it)
docker compose --env-file .env.compose up -d --build
```

- **Fail-fast config guard** — with `APP_ENV=production` the API refuses to start
  with the default `SECRET_KEY`, `DEBUG=true`, localhost-only CORS origins, or
  live payments enabled without Razorpay keys + a webhook secret. Mock
  integrations that are left on are logged loudly at startup.
- **Probes** — `GET /health` (liveness, never touches the DB) and `GET /readyz`
  (returns `503` when PostgreSQL is unreachable). Both are wired into the
  container healthchecks, so a rolling deploy waits for a ready database.
- **Request tracing** — every response carries `X-Request-ID` (honouring an
  inbound one), logs one line per request with method, path, status, duration and
  request id, and 500s echo the id back so a support ticket maps to a log line.
- **Security headers / caching** — `nosniff`, `SAMEORIGIN`, referrer and
  permissions policies on every response; HSTS over HTTPS in production;
  `Cache-Control: no-store` for the API (prices, stock and auth must never be
  cached by a proxy).
- **Brute-force protection** — sliding-window limits on `/auth/login`
  (per IP *and* per account), `/auth/register` and `/auth/refresh`, answering
  `429` with `Retry-After`. Limits are environment-tunable
  (`LOGIN_RATE_LIMIT_PER_MINUTE`, `LOGIN_ACCOUNT_RATE_LIMIT`, …) and the state is
  per-process — put a shared limiter at the edge when running many replicas.
- **Containers** — `backend/Dockerfile` runs as a non-root user, applies
  Alembic migrations on start (`RUN_MIGRATIONS=false` to disable for multi-replica
  rollouts) and serves uvicorn behind proxy headers. `frontend/Dockerfile` is a
  multi-stage Next.js build; the API origin is baked into the `/api/v1` rewrite
  via `--build-arg BACKEND_URL=…`.
- **CI** (`.github/workflows/ci.yml`) — on every push/PR: apply the full Alembic
  migration chain to a fresh PostgreSQL 16, run the backend suite, then typecheck
  and production-build the frontend.

## ✅ Tests

```bash
cd backend && ./.venv/bin/python -m pytest tests/ -q   # 201 passing
```
