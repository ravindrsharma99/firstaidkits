// Types mirroring the backend Pydantic schemas.

export interface ProductImage {
  url: string;
  alt_text?: string | null;
}

/** One line of a kit manifest ("what's inside the box"). */
export interface ProductContent {
  qty: number;
  name: string;
}

export interface Product {
  id: string;
  name: string;
  slug: string;
  sku: string;
  brand?: string | null;
  price: string;
  mrp: string;
  gst_rate: string;
  requires_prescription: boolean;
  is_custom_kit_component: boolean;
  rating_avg: string;
  rating_count: number;
  category_id?: string | null;
  images: ProductImage[];
  description?: string | null;
  weight_grams?: number;
  /** Kit manifest — present on the detail endpoint only; null/absent for plain supplies. */
  contents?: ProductContent[] | null;
}

export interface Category {
  id: string;
  name: string;
  slug: string;
  description?: string | null;
  image_url?: string | null;
  parent_id?: string | null;
}

export interface CartItem {
  id: string;
  product_id: string;
  quantity: number;
  unit_price: string;
  product?: Product | null;
}

export interface Cart {
  id: string;
  items: CartItem[];
  coupon_code?: string | null;
  subtotal: string;
  discount_amount: string;
  estimated_shipping?: string | null;
  amount_to_free_shipping?: string | null;
  free_shipping_eligible: boolean;
}

export interface OrderItem {
  id: string;
  product_name: string;
  sku: string;
  quantity: number;
  unit_price: string;
  line_total: string;
  requires_prescription: boolean;
}

export interface Order {
  id: string;
  order_number: string;
  status: string;
  delivery_method: string;
  subtotal: string;
  discount_amount: string;
  shipping_charge: string;
  cod_fee: string;
  tax_amount: string;
  total: string;
  courier_provider?: string | null;
  awb?: string | null;
  estimated_delivery?: string | null;
  delivered_at?: string | null;
  created_at: string;
  items: OrderItem[];
}

export interface ShippingQuote {
  delivery_method: string;
  serviceable: boolean;
  customer_shipping_charge: string;
  courier_cost?: string | null;
  merchant_subsidy?: string | null;
  free_shipping_applied: boolean;
  free_shipping_eligible: boolean;
  amount_to_free_shipping?: string | null;
  courier_name?: string | null;
  eta_days?: number | null;
  quote_id?: string | null;
  breakdown: Record<string, string>;
  message?: string | null;
}

export interface Address {
  id: string;
  full_name: string;
  phone: string;
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  city: string;
  state: string;
  pincode: string;
  is_default: boolean;
}

export interface User {
  id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  role: string;
  is_active: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
}

// ---------------------------------------------------------------------------
// Admin panel shapes (mirror the admin / prescriptions router responses)
// ---------------------------------------------------------------------------

/** One row of GET /admin/products/low-stock (and the dashboard low_stock list). */
export interface AdminLowStockItem {
  product_id: string;
  warehouse_id: string;
  available: number;
  on_hand?: number;
  reserved?: number;
  reorder_level: number;
}

export interface AdminExpiringBatch {
  product_id: string;
  batch: string;
  quantity: number;
  expiry: string | null;
}

export interface AdminDashboard {
  today_orders: number;
  total_revenue: string;
  pending_orders: number;
  delivered_orders: number;
  cancelled_orders: number;
  pending_prescriptions: number;
  low_stock: AdminLowStockItem[];
  expiring_batches: AdminExpiringBatch[];
  total_courier_cost: string;
  customer_shipping_collected: string;
  free_shipping_subsidy: string;
  total_refunds: string;
}

/** Compact row returned by GET /admin/orders (no customer / payment fields). */
export interface AdminOrderRow {
  id: string;
  order_number: string;
  status: string;
  total: string;
  delivery_method: string;
  courier: string | null;
  awb: string | null;
  created_at: string;
}

export interface AdminOrdersPage {
  items: AdminOrderRow[];
  total: number;
  page: number;
  page_size: number;
}

export interface ShippingZone {
  id: string;
  name: string;
  prefix: string;
  method: string;
  base_charge: string;
  cod: boolean;
  eta_min: number | null;
  eta_max: number | null;
}

/** Public payload of GET /shipping/policy (storefront marketing copy source of truth). */
export interface ShippingPolicy {
  free_shipping_enabled: boolean;
  free_shipping_threshold: string;
  comparison_operator: string;
  rule?: string;
}

// ---------------------------------------------------------------------------
// Public site configuration (GET /site/config) — drives storefront gating.
// ---------------------------------------------------------------------------

export interface SiteFeatures {
  cod_enabled: boolean;
  guest_checkout: boolean;
  reviews_enabled: boolean;
  corporate_quotes_enabled: boolean;
  prescription_flow_enabled: boolean;
  kit_builder_enabled: boolean;
  maintenance_mode: boolean;
}

export type FeatureFlagKey = keyof SiteFeatures;

export interface SiteConfig {
  features: SiteFeatures;
  maintenance_mode: boolean;
  shipping: {
    free_shipping_enabled: boolean;
    free_shipping_threshold: string;
    comparison_operator: string;
  };
  payments: {
    cod_enabled: boolean;
    mock_mode: boolean;
    active_gateway: string;
  };
}

export interface ShippingConfig {
  free_shipping_enabled: boolean;
  free_shipping_threshold: string;
  comparison_operator: string;
  eligible_delivery_modes: string[];
  zones: ShippingZone[];
}

// ---------------------------------------------------------------------------
// Admin platform settings (feature flags / payments / couriers / zones).
// ---------------------------------------------------------------------------

export type FeatureFlagGroup = "checkout" | "catalog" | "operations";

export interface AdminFeatureFlag {
  key: FeatureFlagKey;
  label: string;
  description: string;
  group: FeatureFlagGroup;
  enabled: boolean;
}

export interface AdminPaymentGateway {
  code: string;
  name: string;
  enabled: boolean;
  supports_mock: boolean;
  live_configured: boolean;
}

export interface AdminPaymentsConfig {
  active_gateway: string;
  mock_mode: boolean;
  gateways: AdminPaymentGateway[];
  cod_enabled: boolean;
}

export interface AdminPaymentsUpdate {
  mock_mode?: boolean;
  active_gateway?: string;
  gateways?: Record<string, boolean>;
}

export interface AdminCourier {
  code: string;
  name: string;
  enabled: boolean;
  has_live: boolean;
  live_configured: boolean;
  mock_mode?: boolean;
}

export type DeliveryMethod = "standard" | "express" | "same_day" | "store_pickup";

export interface AdminDeliveryZone {
  id: string;
  name: string;
  pincode_prefix: string;
  delivery_method: DeliveryMethod;
  base_charge: string;
  cod_allowed: boolean;
  eta_days_min: number;
  eta_days_max: number;
}

export interface DeliveryZoneInput {
  name: string;
  pincode_prefix: string;
  delivery_method: DeliveryMethod;
  base_charge: string;
  cod_allowed: boolean;
  eta_days_min: number;
  eta_days_max: number;
}

export type DeliveryZoneUpdate = Partial<DeliveryZoneInput>;

export interface AdminNotification {
  id: string;
  user_id: string | null;
  channel: string;
  template: string;
  recipient: string;
  subject: string | null;
  status: string;
  provider: string | null;
  provider_ref: string | null;
  error: string | null;
  created_at: string | null;
  sent_at: string | null;
}

export interface AdminNotificationsPage {
  items: AdminNotification[];
  total: number;
  page: number;
  page_size: number;
}

/** One row of GET /prescriptions/pending. */
export interface PendingPrescription {
  id: string;
  user_id: string;
  document_type: string;
  status: string;
  created_at: string;
  document_url: string;
}
