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
