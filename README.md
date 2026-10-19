# FirstAid Pro 🚑

India-focused first-aid-kit e-commerce platform.

**Backend:** Python FastAPI (async SQLAlchemy 2, Alembic, PostgreSQL, Redis, Celery)
**Frontend:** Next.js 14 (App Router) · TypeScript · Tailwind CSS · TanStack Query · React Hook Form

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
`/api/v1/admin/couriers`, `/api/v1/admin/delivery/zones`. Every change is written to
the admin audit log.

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
- Admin dashboard: KPIs, order management, shipping config, stock adjustments
- Admin control centre: feature flags, payment gateway config, courier provider
  switches, delivery zones, notification audit — all without a redeploy

## ✅ Tests

```bash
cd backend && ./.venv/bin/python -m pytest tests/ -q   # 126 passing
```
