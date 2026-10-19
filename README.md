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

Courier adapters (Shiprocket, Delhivery, Borzo, Shiprocket Quick, in-house) and the
Razorpay payment gateway run in **clearly-labelled mock mode by default**. Set
`MOCK_COURIERS=false` / `MOCK_PAYMENTS=false` and provide real API keys in `.env`
to switch to live integrations. Never commit real secrets — all keys are read from
environment variables.

## 📋 Features

- Catalog: 13 categories, 29 seeded products, kits, tags, search, facets
- Cart with server-side price validation, inventory reservations, coupon engine
- 4-step checkout: address → slot → prescription → payment
- Prescription upload + dedicated reviewer/approval workflow (prescription-only SKUs)
- Free-shipping-above-₹400 rule with per-courier cost tracking & in-house rider slots
- Razorpay orders + webhooks with HMAC-SHA256 signature verification
- Order tracking, timelines, NDR actions, cancellations
- Custom kit builder (auto-priced from component products)
- Corporate/B2B: bulk quote requests, GSTIN validation, credit terms
- Reviews with mandatory image for 1★/2★, moderation
- Inventory ledger (reservations, adjustments, low-stock)
- Admin dashboard: KPIs, order management, shipping config, stock adjustments
