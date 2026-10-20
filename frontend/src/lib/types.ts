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

/** Compact row returned by GET /admin/orders. */
export interface AdminOrderRow {
  id: string;
  order_number: string;
  status: string;
  payment_status: string | null;
  total: string;
  delivery_method: string;
  courier: string | null;
  awb: string | null;
  customer_email: string | null;
  customer_name: string | null;
  city: string | null;
  state: string | null;
  item_count: number;
  created_at: string;
}

export interface AdminOrdersPage {
  items: AdminOrderRow[];
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
}

// ---------------------------------------------------------------------------
// Admin order workspace: detail, fulfilment, refunds, GST invoice
// ---------------------------------------------------------------------------

export interface AdminOrderDetailOrder {
  id: string;
  order_number: string;
  status: string;
  delivery_method: string;
  is_cod: boolean;
  subtotal: string;
  discount_amount: string;
  shipping_charge: string;
  cod_fee: string;
  tax_amount: string;
  total: string;
  courier_cost: string | null;
  merchant_subsidy: string | null;
  coupon_code: string | null;
  prescription_required: boolean;
  is_corporate: boolean;
  po_reference: string | null;
  courier_provider: string | null;
  /** Friendly courier name resolved from the provider code (falls back to the code). */
  courier_name: string | null;
  awb: string | null;
  /** Courier's public tracking page for this AWB — null when we can't build one. */
  tracking_url: string | null;
  /** Internal storefront tracking page, e.g. "/track?order_id=…". */
  track_url: string | null;
  estimated_delivery: string | null;
  delivered_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  invoice_number: string | null;
  invoiced_at: string | null;
}

export interface AdminOrderCustomer {
  id: string | null;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  gstin: string | null;
}

export interface AdminOrderAddress {
  full_name?: string | null;
  phone?: string | null;
  line1?: string | null;
  line2?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
}

export interface AdminOrderItem {
  id: string;
  product_id: string | null;
  product_name: string;
  sku: string;
  quantity: number;
  unit_price: string;
  gst_rate: string;
  line_total: string;
  requires_prescription: boolean;
}

export interface AdminOrderPayment {
  id: string;
  provider: string;
  provider_payment_id: string | null;
  amount: string;
  status: string;
  method: string | null;
  captured_at: string | null;
  is_mock: boolean;
}

export interface AdminOrderRefund {
  id: string;
  amount: string;
  reason: string | null;
  status: string;
  provider: string | null;
  provider_refund_id: string | null;
  is_mock: boolean;
  processed_at: string | null;
  created_at: string | null;
}

export interface AdminOrderMoney {
  paid: string;
  refunded: string;
  refundable: string;
  outstanding: string;
}

export interface AdminShipmentTrackingEvent {
  status: string;
  description: string | null;
  location: string | null;
  occurred_at: string | null;
  raw_status: string | null;
}

export interface AdminShipment {
  id: string;
  order_id?: string;
  provider_code: string;
  courier_name: string | null;
  awb: string | null;
  status: string;
  label_url: string | null;
  pickup_scheduled_at: string | null;
  is_return: boolean;
  is_mock: boolean;
  created_at: string | null;
  tracking_events?: AdminShipmentTrackingEvent[];
}

export interface AdminStatusHistoryEntry {
  from_status: string | null;
  to_status: string;
  note: string | null;
  actor: string | null;
  created_at: string | null;
}

export interface AdminOrderAllowedActions {
  can_ship: boolean;
  can_cancel: boolean;
  can_refund: boolean;
  can_schedule_pickup: boolean;
  courier_mock_mode: boolean;
}

export interface AdminOrderDetail {
  order: AdminOrderDetailOrder;
  customer: AdminOrderCustomer;
  address: AdminOrderAddress;
  items: AdminOrderItem[];
  payments: AdminOrderPayment[];
  refunds: AdminOrderRefund[];
  money: AdminOrderMoney;
  shipments: AdminShipment[];
  status_history: AdminStatusHistoryEntry[];
  allowed_actions: AdminOrderAllowedActions;
}

export interface AdminShipmentCreateResult {
  shipment: AdminShipment;
  order_status: string;
  order_awb: string | null;
  is_mock: boolean;
}

export interface AdminTrackingRefreshResult {
  added: number;
  events: number;
  shipment_status?: string;
  order_status?: string;
}

/** Body for POST /admin/orders/{id}/assignment — attach a partner + tracking id
 *  without booking through a courier API. */
export interface AdminAssignDeliveryPartnerInput {
  courier_provider: string;
  /** Tracking / AWB id. Null or "" clears it (e.g. in-house delivery). */
  awb?: string | null;
  /** "YYYY-MM-DD" or an ISO datetime. */
  estimated_delivery?: string | null;
  /** Any order status; omit to keep the current one. */
  status?: string | null;
  note?: string | null;
}

export interface DeliveryAssignmentResult {
  order_id: string;
  order_number: string;
  status: string;
  courier_provider: string | null;
  courier_name: string | null;
  awb: string | null;
  estimated_delivery: string | null;
  tracking_url: string | null;
  track_url: string;
}

export interface AdminRefundSummary {
  paid: string;
  refunded: string;
  refundable: string;
}

export interface AdminRefundsResponse {
  items: AdminOrderRefund[];
  summary: AdminRefundSummary;
}

export interface AdminCreateRefundInput {
  amount?: string;
  reason?: string;
  manual?: boolean;
}

export interface AdminCreateRefundResult {
  id: string;
  amount: string;
  status: string;
  provider: string | null;
  provider_refund_id: string | null;
  is_mock: boolean;
  processed_at: string | null;
  summary: AdminRefundSummary;
}

export interface AdminCancelOrderInput {
  reason: string;
  restock?: boolean;
  refund?: boolean;
  manual_refund?: boolean;
}

export interface AdminCancelOrderRefund {
  id: string;
  amount: string;
  status: string;
  provider: string | null;
  is_mock: boolean;
}

export interface AdminCancelOrderResult {
  status: string;
  order_number: string;
  released: number;
  restocked: number;
  refund: AdminCancelOrderRefund | null;
}

// ---------------------------------------------------------------------------
// GST invoice + invoice settings
// ---------------------------------------------------------------------------

export interface AdminInvoiceSeller {
  name: string | null;
  address: string | null;
  gstin: string | null;
  pan: string | null;
  state: string | null;
  email: string | null;
  phone: string | null;
}

export interface AdminInvoiceBuyer {
  name: string | null;
  line1: string | null;
  line2: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  gstin: string | null;
}

export interface AdminInvoiceItem {
  description: string;
  sku: string;
  hsn_code: string;
  quantity: number;
  unit_price: string;
  gross_amount: string;
  taxable_value: string;
  gst_rate: string;
  cgst: string;
  sgst: string;
  igst: string;
  line_total: string;
}

export interface AdminInvoiceTotals {
  gross: string;
  discount: string;
  coupon_code: string | null;
  taxable_value: string;
  cgst: string;
  sgst: string;
  igst: string;
  total_tax: string;
  shipping: string;
  cod_fee: string;
  round_off: string;
  grand_total: string;
}

export interface AdminInvoice {
  invoice_number: string;
  invoice_date: string;
  order_id: string;
  order_number: string;
  order_date: string | null;
  place_of_supply: string | null;
  is_inter_state: boolean;
  seller: AdminInvoiceSeller;
  buyer: AdminInvoiceBuyer;
  items: AdminInvoiceItem[];
  totals: AdminInvoiceTotals;
  amount_in_words: string;
  terms: string | null;
  payment: { is_cod: boolean; status: string };
}

export interface AdminInvoiceSettingField {
  key: string;
  label: string;
  default: string;
  multiline: boolean;
  /** Environment variable used as the fallback when no DB value is set. */
  env: string;
  value: string;
}

export interface AdminInvoiceSettings {
  fields: AdminInvoiceSettingField[];
  values: Record<string, string>;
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

/** One row of GET /admin/audit-log. */
export interface AdminAuditEntry {
  id: string;
  created_at: string;
  actor_id: string | null;
  actor_email: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  detail: string | null;
}

export interface AdminAuditPage {
  items: AdminAuditEntry[];
  total: number;
  page: number;
  page_size: number;
  /** Distinct action names for the filter dropdown. */
  actions: string[];
  /** Distinct entity types for the filter dropdown. */
  entity_types: string[];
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

// ---------------------------------------------------------------------------
// Admin catalogue management (GET/POST/PUT/DELETE /admin/products & categories)
// ---------------------------------------------------------------------------

/** Status filter accepted by GET /admin/products. */
export type AdminProductStatus = "active" | "inactive" | "prescription" | "kit_component" | "out_of_stock";

/** Compact product row returned by GET /admin/products. */
export interface AdminProductRow {
  id: string;
  name: string;
  slug: string;
  sku: string;
  /** HSN classification (4–8 digits) printed on GST invoices. */
  hsn_code: string | null;
  brand: string | null;
  category_id: string | null;
  category_name: string | null;
  price: string;
  mrp: string;
  gst_rate: string;
  weight_grams: number | null;
  is_active: boolean;
  requires_prescription: boolean;
  is_custom_kit_component: boolean;
  rating_avg: string;
  rating_count: number;
  stock: number;
  content_items: number;
  updated_at: string | null;
}

export interface AdminProductImage {
  id: string;
  url: string;
  alt_text: string | null;
  sort_order: number;
}

export interface AdminProductInventory {
  warehouse_id: string;
  warehouse_name: string;
  quantity_on_hand: number;
  quantity_reserved: number;
  reorder_level: number;
  available: number;
}

/** Full product returned by GET /admin/products/{id} and every write. */
export interface AdminProductDetail extends AdminProductRow {
  description: string | null;
  contents: ProductContent[] | null;
  length_cm: number | null;
  width_cm: number | null;
  height_cm: number | null;
  images: AdminProductImage[];
  inventory: AdminProductInventory[];
}

/** An image may be sent as a bare URL string or an object with alt text. */
export type AdminProductImageInput = string | { url: string; alt_text?: string | null };

/** Body accepted by POST /admin/products (create) and PUT /admin/products/{id}. */
export interface AdminProductInput {
  name?: string;
  category_id?: string | null;
  slug?: string;
  sku?: string;
  hsn_code?: string | null;
  description?: string | null;
  brand?: string | null;
  price?: string;
  mrp?: string;
  gst_rate?: string;
  weight_grams?: number;
  length_cm?: number;
  width_cm?: number;
  height_cm?: number;
  requires_prescription?: boolean;
  is_custom_kit_component?: boolean;
  is_active?: boolean;
  /** Create only — sets opening stock in the chosen warehouse. */
  initial_stock?: number;
  warehouse_id?: string;
  reorder_level?: number;
  images?: AdminProductImageInput[];
  contents?: ProductContent[] | null;
}

export interface AdminProductArchiveResult {
  id: string;
  is_active: boolean;
  order_lines: number;
  archived: boolean;
}

export interface AdminCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parent_id: string | null;
  image_url: string | null;
  is_active: boolean;
  sort_order: number;
  product_count: number;
}

export interface AdminCategoryInput {
  name?: string;
  slug?: string;
  description?: string | null;
  parent_id?: string | null;
  image_url?: string | null;
  is_active?: boolean;
  sort_order?: number;
}

export interface AdminWarehouse {
  id: string;
  name: string;
  code: string;
  address_line: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
}

// ---------------------------------------------------------------------------
// Admin coupons / banners (GET /admin/coupons, /admin/banners)
// ---------------------------------------------------------------------------

export type CouponDiscountType = "percentage" | "flat";

export interface AdminCoupon {
  id: string;
  code: string;
  description: string | null;
  discount_type: CouponDiscountType;
  discount_value: string;
  max_discount_amount: string | null;
  min_order_amount: string;
  usage_limit: number | null;
  used_count: number;
  per_user_limit: number | null;
  valid_from: string | null;
  valid_until: string | null;
  is_active: boolean;
  expired: boolean;
  exhausted: boolean;
  usable: boolean;
  created_at: string | null;
}

export interface AdminCouponsPage {
  items: AdminCoupon[];
  total: number;
  page: number;
  page_size: number;
}

export interface AdminCouponInput {
  code?: string;
  description?: string | null;
  discount_type?: CouponDiscountType;
  discount_value?: string;
  max_discount_amount?: string | null;
  min_order_amount?: string;
  usage_limit?: number | null;
  per_user_limit?: number | null;
  valid_from?: string | null;
  valid_until?: string | null;
  is_active?: boolean;
}

/** DELETE /admin/coupons/{id} — `deleted:false` means it was deactivated instead. */
export interface AdminCouponDeleteResult {
  id: string;
  deleted: boolean;
  is_active?: boolean;
  reason?: string;
}

export type BannerPlacement = "home_hero" | "home_strip" | "category" | "checkout" | "pdp";

export interface AdminBanner {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string;
  link_url: string | null;
  placement: BannerPlacement;
  sort_order: number;
  is_active: boolean;
  updated_at: string | null;
}

export interface AdminBannerInput {
  title?: string;
  subtitle?: string | null;
  image_url?: string;
  link_url?: string | null;
  placement?: BannerPlacement;
  sort_order?: number;
  is_active?: boolean;
}

// ---------------------------------------------------------------------------
// Admin users (GET/PUT /admin/users)
// ---------------------------------------------------------------------------

export interface AdminUserRow {
  id: string;
  email: string;
  phone: string | null;
  full_name: string;
  role: string;
  is_active: boolean;
  is_verified: boolean;
  marketing_consent: boolean;
  created_at: string | null;
  last_login_at: string | null;
  orders_count: number;
  total_spent: string;
}

export interface AdminUsersPage {
  items: AdminUserRow[];
  total: number;
  page: number;
  page_size: number;
  pages: number;
  roles: string[];
}

export interface AdminUserOrder {
  id: string;
  order_number: string;
  status: string;
  total: string;
  created_at: string | null;
}

export interface AdminUserDetail extends AdminUserRow {
  addresses: Address[];
  recent_orders: AdminUserOrder[];
}

export interface AdminUserUpdate {
  role?: string;
  is_active?: boolean;
  is_verified?: boolean;
}

// ---------------------------------------------------------------------------
// Admin review moderation (GET/PUT/DELETE /admin/reviews)
// ---------------------------------------------------------------------------

export interface AdminReview {
  id: string;
  product_id: string;
  product_name: string | null;
  user_id: string;
  user_email: string | null;
  rating: number;
  title: string | null;
  body: string | null;
  is_approved: boolean;
  is_verified_purchase: boolean;
  created_at: string | null;
}

export interface AdminReviewsPage {
  items: AdminReview[];
  total: number;
  pending_count: number;
  page: number;
  page_size: number;
  pages: number;
}

/** Response of PUT /admin/reviews/{id} — includes the recomputed product rating. */
export interface AdminReviewModeration extends AdminReview {
  product_rating_avg: string | null;
  product_rating_count: number | null;
}

// ---------------------------------------------------------------------------
// Admin reports — sales + GST (GET /admin/reports/*)
// ---------------------------------------------------------------------------

export interface SalesReportRange {
  from: string;
  to: string;
  days: number;
}

export interface SalesReportTotals {
  orders: number;
  units: number;
  /** Server-computed money values — always decimal strings. */
  revenue: string;
  aov: string;
  discount: string;
  shipping_collected: string;
  cod_fees: string;
  tax: string;
  courier_cost: string;
  refunds: string;
  net_revenue: string;
}

export interface SalesReportDaily {
  date: string;
  orders: number;
  revenue: string;
}

export interface SalesReportPaymentMethod {
  method: string;
  orders: number;
  revenue: string;
}

export interface SalesReportProduct {
  product_id: string;
  name: string;
  sku: string;
  units: number;
  revenue: string;
}

export interface SalesReportCoupon {
  code: string;
  orders: number;
  discount: string;
}

export interface SalesReport {
  range: SalesReportRange;
  totals: SalesReportTotals;
  /** order status → count */
  by_status: Record<string, number>;
  by_payment_method: SalesReportPaymentMethod[];
  /** One entry per day in the range, including zero-revenue days. */
  daily: SalesReportDaily[];
  top_products: SalesReportProduct[];
  top_coupons: SalesReportCoupon[];
  cancelled_orders: number;
}

export interface GstTotals {
  taxable_value: string;
  cgst: string;
  sgst: string;
  igst: string;
  tax: string;
}

export interface GstRateRow extends GstTotals {
  rate: string;
}

export interface GstReport {
  month: string;
  seller_state: string;
  seller_gstin: string | null;
  orders: number;
  invoices_issued: number;
  inter_state_orders: number;
  intra_state_orders: number;
  totals: GstTotals;
  by_rate: GstRateRow[];
}

// ---------------------------------------------------------------------------
// Admin corporate quotes (GET /admin/corporate/quotes)
// ---------------------------------------------------------------------------

export interface CorporateQuote {
  id: string;
  user_id?: string | null;
  /** List endpoint returns `company_name`; the PUT response returns `company`. */
  company_name?: string;
  company?: string;
  contact_name: string;
  email: string;
  phone: string;
  quantity: number;
  requirements: string;
  gstin: string | null;
  estimated_budget: string | null;
  quoted_amount?: string | null;
  admin_note?: string | null;
  status: string;
  created_at: string;
}

/** All fields optional — the backend treats the PUT body as a partial update. */
export interface CorporateQuoteUpdate {
  status?: string;
  quoted_amount?: string | null;
  admin_note?: string | null;
}

export interface CorporateQuoteList {
  items: CorporateQuote[];
  total: number;
  page: number;
  page_size: number;
}

/** Backwards-compatible aliases for the original admin quote type names. */
export type AdminCorporateQuote = CorporateQuote;
export type AdminCorporateQuotesPage = CorporateQuoteList;

// ---------------------------------------------------------------------------
// Admin returns (RMA) — GET /admin/returns, /admin/returns/{id},
// /admin/orders/{order_id}/returnable and the approve/reject/receive/refund
// actions. Returns are always raised against a single order line.
// ---------------------------------------------------------------------------

export type ReturnStatus =
  | "requested"
  | "approved"
  | "pickup_scheduled"
  | "in_transit"
  | "received"
  | "refunded"
  | "rejected";

export type ReturnResolution = "refund" | "replace";

/** Compact row returned by GET /admin/returns. */
export interface ReturnSummary {
  id: string;
  return_number: string;
  order_id: string;
  order_number: string;
  customer_name: string | null;
  customer_email: string | null;
  product_name: string;
  sku: string | null;
  quantity: number;
  reason: string;
  status: ReturnStatus;
  resolution: ReturnResolution;
  refund_amount: string | null;
  created_at: string | null;
}

export interface ReturnList {
  items: ReturnSummary[];
  total: number;
  page: number;
  page_size: number;
}

export interface ReturnCustomer {
  id: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
}

export interface ReturnOrderItem {
  id: string;
  product_id: string | null;
  product_name: string;
  sku: string | null;
  ordered_quantity: number | null;
  unit_price: string | null;
}

export interface ReturnShipment {
  id: string;
  awb: string | null;
  courier_name: string | null;
  status: string;
  is_mock: boolean;
}

export interface ReturnRefund {
  id: string;
  amount: string;
  status: string;
  provider: string | null;
  is_mock: boolean;
}

export interface ReturnAllowedActions {
  can_approve: boolean;
  can_reject: boolean;
  can_receive: boolean;
  can_refund: boolean;
}

/** Full return payload returned by every read/action endpoint. */
export interface ReturnDetail {
  id: string;
  return_number: string;
  order_id: string;
  order_number: string;
  order_status: string;
  order_total: string;
  order_created_at: string | null;
  customer: ReturnCustomer;
  item: ReturnOrderItem;
  quantity: number;
  reason: string;
  status: ReturnStatus;
  resolution: ReturnResolution;
  refund_amount: string | null;
  admin_note: string | null;
  created_at: string | null;
  approved_at: string | null;
  received_at: string | null;
  processed_at: string | null;
  shipment: ReturnShipment | null;
  refund: ReturnRefund | null;
  allowed_actions: ReturnAllowedActions;
  /** Only present on the refund action response. */
  refund_summary?: AdminRefundSummary;
}

export interface ReturnableOrderInfo {
  id: string;
  order_number: string;
  status: string;
  total: string;
  delivered_at: string | null;
}

export interface ReturnableItem {
  order_item_id: string;
  product_id: string | null;
  product_name: string;
  sku: string | null;
  ordered_quantity: number;
  returned_quantity: number;
  returnable_quantity: number;
  unit_price: string;
}

export interface ReturnableOrder {
  order: ReturnableOrderInfo;
  items: ReturnableItem[];
  can_request: boolean;
}

export interface AdminCreateReturnInput {
  order_id: string;
  order_item_id: string;
  quantity: number;
  reason: string;
  resolution?: ReturnResolution;
  refund_amount?: string;
}

export interface AdminApproveReturnInput {
  resolution?: ReturnResolution;
  note?: string;
  book_shipment?: boolean;
  provider_code?: string;
}

export interface AdminRejectReturnInput {
  reason: string;
}

export interface AdminReceiveReturnInput {
  restock?: boolean;
}

export interface AdminRefundReturnInput {
  amount?: string;
  manual?: boolean;
}
