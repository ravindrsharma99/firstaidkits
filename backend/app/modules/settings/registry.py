"""Admin-managed platform configuration: feature flags, payment gateways, couriers.

Everything here is stored in ``AdminSetting`` (key/value) so an admin change
takes effect on the next request — no redeploy. This module is the single
registry the admin UI and the API both read.
"""

from __future__ import annotations

FEATURE_PREFIX = "feature."

# Storefront / operations switches exposed to the admin panel.
# ``group`` is only used by the UI for sectioning.
FEATURE_FLAGS: list[dict] = [
    {
        "key": "cod_enabled",
        "label": "Cash on Delivery",
        "description": "Allow customers to pay cash when the order is delivered.",
        "group": "checkout",
        "default": True,
    },
    {
        "key": "guest_checkout",
        "label": "Guest checkout",
        "description": "Let shoppers order without creating an account.",
        "group": "checkout",
        "default": True,
    },
    {
        "key": "reviews_enabled",
        "label": "Product reviews",
        "description": "Customers can submit product reviews (with image rules for 1–2 stars).",
        "group": "catalog",
        "default": True,
    },
    {
        "key": "corporate_quotes_enabled",
        "label": "Corporate / B2B quotes",
        "description": "Accept bulk-quote requests from companies and institutions.",
        "group": "catalog",
        "default": True,
    },
    {
        "key": "prescription_flow_enabled",
        "label": "Prescription uploads",
        "description": "Allow prescription-only products and the review workflow.",
        "group": "catalog",
        "default": True,
    },
    {
        "key": "kit_builder_enabled",
        "label": "Custom kit builder",
        "description": "Show the build-your-own-kit experience on the storefront.",
        "group": "catalog",
        "default": True,
    },
    {
        "key": "maintenance_mode",
        "label": "Maintenance mode",
        "description": "Storefront shows a maintenance notice; checkout is unavailable.",
        "group": "operations",
        "default": False,
    },
]

FEATURE_KEYS = [f["key"] for f in FEATURE_FLAGS]
FEATURE_DEFAULTS = {f["key"]: bool(f["default"]) for f in FEATURE_FLAGS}
FEATURE_LABELS = {f["key"]: f["label"] for f in FEATURE_FLAGS}


def flag_setting_key(key: str) -> str:
    return f"{FEATURE_PREFIX}{key}"


# --------------------------------------------------------------- payments
PAYMENT_GATEWAYS: list[dict] = [
    {
        "code": "razorpay",
        "name": "Razorpay",
        "supports_mock": True,
        "live_env": ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"],
    },
]

PAYMENT_ACTIVE_GATEWAY_KEY = "payments.active_gateway"
PAYMENT_MOCK_MODE_KEY = "payments.mock_mode"
PAYMENT_ENABLED_PREFIX = "payments.gateway."

# --------------------------------------------------------------- couriers
COURIERS: list[dict] = [
    {"code": "shiprocket", "name": "Shiprocket", "has_live": True, "live_env": ["SHIPROCKET_EMAIL", "SHIPROCKET_PASSWORD"]},
    {"code": "delhivery", "name": "Delhivery", "has_live": True, "live_env": ["DELHIVERY_TOKEN"]},
    {"code": "borzo", "name": "Borzo (same-day)", "has_live": True, "live_env": ["BORZO_API_KEY"]},
    {"code": "ecom_express", "name": "Ecom Express", "has_live": True, "live_env": ["ECOM_EXPRESS_API_KEY"]},
    {"code": "shiprocket_quick", "name": "Shiprocket Quick", "has_live": False, "live_env": []},
    {"code": "inhouse", "name": "In-house rider", "has_live": False, "live_env": []},
]

COURIER_ENABLED_PREFIX = "couriers."
COURIER_MOCK_MODE_KEY = "couriers.mock_mode"

# --------------------------------------------------------------- invoicing
# Printed on the GST tax invoice. Values are admin-managed; the env var is only
# a fallback so a fresh deployment can be configured without touching the DB.
INVOICE_SETTINGS_PREFIX = "invoice."

INVOICE_SETTINGS: list[dict] = [
    {"key": "number_prefix", "label": "Invoice number prefix", "default": "FAP", "env": "INVOICE_NUMBER_PREFIX", "multiline": False},
    {"key": "seller_name", "label": "Legal business name", "default": "FirstAid Pro Retail Private Limited", "env": "INVOICE_SELLER_NAME", "multiline": False},
    {"key": "seller_address", "label": "Registered address", "default": "Bengaluru, Karnataka, India", "env": "INVOICE_SELLER_ADDRESS", "multiline": True},
    {"key": "seller_gstin", "label": "GSTIN", "default": "", "env": "INVOICE_SELLER_GSTIN", "multiline": False},
    {"key": "seller_pan", "label": "PAN", "default": "", "env": "INVOICE_SELLER_PAN", "multiline": False},
    {"key": "seller_state", "label": "Supplier state (place of supply)", "default": "Karnataka", "env": "INVOICE_SELLER_STATE", "multiline": False},
    {"key": "seller_email", "label": "Billing email", "default": "billing@firstaidpro.in", "env": "INVOICE_SELLER_EMAIL", "multiline": False},
    {"key": "seller_phone", "label": "Billing phone", "default": "", "env": "INVOICE_SELLER_PHONE", "multiline": False},
    {"key": "terms", "label": "Invoice terms", "default": "Goods once sold will not be taken back except under the returns policy.", "env": "INVOICE_TERMS", "multiline": True},
]

INVOICE_SETTINGS_KEYS = [item["key"] for item in INVOICE_SETTINGS]
INVOICE_SETTINGS_DEFAULTS = {item["key"]: item["default"] for item in INVOICE_SETTINGS}

