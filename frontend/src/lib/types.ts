// Types mirroring the backend Pydantic schemas.

export interface ProductImage {
  url: string;
  alt_text?: string | null;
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

export interface ShippingConfig {
  free_shipping_enabled: boolean;
  free_shipping_threshold: string;
  comparison_operator: string;
  eligible_delivery_modes: string[];
  zones: ShippingZone[];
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
