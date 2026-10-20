"use client";

// Lightweight fetch wrapper. Auth token is kept in memory + localStorage and sent
// as a Bearer header. All money values come from the server — the client never
// computes totals.

import type {
  Address,
  AdminApproveReturnInput,
  AdminAssignDeliveryPartnerInput,
  AdminAuditPage,
  AdminBanner,
  AdminBannerInput,
  AdminCancelOrderInput,
  AdminCancelOrderResult,
  AdminCategory,
  AdminCategoryInput,
  AdminCreateRefundInput,
  AdminCreateRefundResult,
  AdminCreateReturnInput,
  AdminCorporateQuote,
  AdminCorporateQuotesPage,
  AdminCoupon,
  AdminCouponDeleteResult,
  AdminCouponInput,
  AdminCouponsPage,
  AdminCourier,
  AdminDashboard,
  AdminDeliveryZone,
  AdminFeatureFlag,
  AdminInvoice,
  AdminInvoiceSettings,
  AdminLowStockItem,
  AdminNotification,
  AdminNotificationsPage,
  AdminOrderDetail,
  AdminOrdersPage,
  AdminPaymentsConfig,
  AdminPaymentsUpdate,
  AdminProductArchiveResult,
  AdminProductDetail,
  AdminProductInput,
  AdminProductRow,
  AdminProductStatus,
  AdminReceiveReturnInput,
  AdminRefundReturnInput,
  AdminRejectReturnInput,
  AdminRefundsResponse,
  AdminReviewModeration,
  AdminReviewsPage,
  AdminShipment,
  AdminShipmentCreateResult,
  AdminTrackingRefreshResult,
  AdminUserDetail,
  AdminUserRow,
  AdminUsersPage,
  AdminUserUpdate,
  AdminWarehouse,
  Cart,
  Category,
  CorporateQuoteUpdate,
  DeliveryAssignmentResult,
  DeliveryZoneInput,
  DeliveryZoneUpdate,
  GstReport,
  Order,
  Page,
  PendingPrescription,
  Product,
  ReturnDetail,
  ReturnList,
  ReturnableOrder,
  SalesReport,
  ShippingConfig,
  ShippingPolicy,
  ShippingQuote,
  SiteConfig,
  User,
} from "./types";

const BASE = "/api/v1";

let authToken: string | null = null;
export function setToken(token: string | null) {
  authToken = token;
  if (typeof window !== "undefined") {
    if (token) localStorage.setItem("fap_token", token);
    else localStorage.removeItem("fap_token");
  }
}
export function getToken(): string | null {
  if (authToken) return authToken;
  if (typeof window !== "undefined") authToken = localStorage.getItem("fap_token");
  return authToken;
}

function guestToken(): string {
  if (typeof window === "undefined") return "guest-ssr";
  let t = localStorage.getItem("fap_guest");
  if (!t) {
    t = "guest-" + Math.random().toString(36).slice(2);
    localStorage.setItem("fap_guest", t);
  }
  return t;
}

async function request<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Guest-Token": guestToken(),
    ...((opts.headers as Record<string, string>) || {}),
  };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { ...opts, headers, credentials: "include" });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {}
    throw new ApiError(res.status, detail);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** Raw-text counterpart of {@link request} — used for server-rendered HTML
 *  documents that still require the admin Bearer token. */
async function requestText(path: string): Promise<string> {
  const headers: Record<string, string> = { "X-Guest-Token": guestToken() };
  const token = getToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, { headers, credentials: "include" });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {}
    throw new ApiError(res.status, detail);
  }
  return res.text();
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Tiny query-string builder (drops undefined / empty values). */
function qs(params: Record<string, string | number | boolean | undefined>): string {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "" && v !== false) q.set(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Like {@link qs} but keeps `false` — needed for boolean filters such as
 *  `is_approved=false` (review queue) and `is_active=false` (user list). */
function qsKeep(params: Record<string, string | number | boolean | undefined>): string {
  const q = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "") q.set(k, String(v));
  });
  const s = q.toString();
  return s ? `?${s}` : "";
}

export const api = {
  // auth
  register: (data: { email: string; password: string; full_name: string; phone?: string }) =>
    request<User>("/auth/register", { method: "POST", body: JSON.stringify(data) }),
  login: async (data: { email: string; password: string }) => {
    const r = await request<{ access_token: string; role: string; user_id: string }>("/auth/login", { method: "POST", body: JSON.stringify(data) });
    setToken(r.access_token);
    return r;
  },
  logout: () => request<{ detail: string }>("/auth/logout", { method: "POST" }).finally(() => setToken(null)),
  me: () => request<User>("/auth/me"),

  // catalogue
  products: (params: Record<string, string | number | boolean | undefined> = {}) => {
    const q = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== "" && v !== false) q.set(k, String(v));
    });
    return request<Page<Product>>(`/products?${q.toString()}`);
  },
  featured: () => request<Product[]>("/products/featured"),
  product: (slug: string) => request<Product>(`/products/${slug}`),
  categories: () => request<Category[]>("/categories"),

  // cart
  cart: () => request<Cart>("/cart"),
  addToCart: (product_id: string, quantity: number) => request<Cart>("/cart/items", { method: "POST", body: JSON.stringify({ product_id, quantity }) }),
  updateCartItem: (item_id: string, quantity: number) => request<Cart>(`/cart/items/${item_id}`, { method: "PUT", body: JSON.stringify({ product_id: item_id, quantity }) }),
  removeCartItem: (item_id: string) => request<Cart>(`/cart/items/${item_id}`, { method: "DELETE" }),
  applyCoupon: (code: string) => request<Cart>("/cart/coupon", { method: "POST", body: JSON.stringify({ code }) }),

  // shipping
  /** Public runtime switches used to gate storefront features. */
  siteConfig: () => request<SiteConfig>("/site/config"),
  /** Public storefront policy — drives free-delivery marketing copy. */
  shippingPolicy: () => request<ShippingPolicy>("/shipping/policy"),
  serviceability: (pincode: string, weight_grams = 500) => request<{ serviceable: boolean; delivery_options: any[]; message?: string }>("/shipping/serviceability", { method: "POST", body: JSON.stringify({ pincode, weight_grams }) }),
  shippingQuote: (pincode: string, delivery_method: string, lines: { product_id: string; quantity: number; unit_price: string; weight_grams?: number }[]) =>
    request<ShippingQuote>("/shipping/quotes", { method: "POST", body: JSON.stringify({ pincode, delivery_method, lines }) }),

  // checkout + orders
  createOrder: (payload: any) => request<Order>("/checkout/order", { method: "POST", body: JSON.stringify(payload) }),
  createPaymentOrder: (order_id: string) => request<any>(`/payments/create-order?order_id=${order_id}`, { method: "POST" }),
  verifyPayment: (payload: any) => request<any>("/payments/verify", { method: "POST", body: JSON.stringify(payload) }),
  mockCompletePayment: (order_id: string) => request<any>(`/payments/mock/complete?order_id=${order_id}`, { method: "POST" }),
  orders: (page = 1) => request<Page<Order>>(`/orders?page=${page}`),
  order: (id: string) => request<Order>(`/orders/${id}`),
  trackOrder: (id: string) => request<any>(`/orders/${id}/tracking`),
  cancelOrder: (id: string) => request<any>(`/orders/${id}/cancel`, { method: "POST" }),

  // customer returns (RMA) + GST invoice
  myReturnableItems: (order_id: string) => request<ReturnableOrder>(`/orders/${order_id}/returnable`),
  myReturns: (order_id: string) => request<{ items: ReturnDetail[] }>(`/orders/${order_id}/returns`),
  requestReturn: (
    order_id: string,
    input: {
      order_item_id: string;
      quantity: number;
      reason: string;
      resolution?: "refund" | "replace";
    }
  ) =>
    request<ReturnDetail>(`/orders/${order_id}/returns`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  myInvoice: (order_id: string) => request<AdminInvoice>(`/orders/${order_id}/invoice`),
  /** Same reason as adminInvoiceHtml: the document needs the Bearer header. */
  myInvoiceHtml: (order_id: string) => requestText(`/orders/${order_id}/invoice.html`),

  // addresses
  addresses: () => request<Address[]>("/addresses"),
  createAddress: (data: Partial<Address>) => request<Address>("/addresses", { method: "POST", body: JSON.stringify(data) }),

  // reviews
  reviews: (product_id: string) => request<Page<any>>(`/reviews/product/${product_id}`),

  // prescriptions
  myPrescriptions: () => request<any[]>("/prescriptions/mine"),

  // ---------------------------------------------------------------------
  // Admin panel (role admin / staff / prescription_reviewer as per backend)
  // ---------------------------------------------------------------------

  // admin — dashboard
  adminDashboard: () => request<AdminDashboard>("/admin/dashboard"),

  // admin — reports
  adminSalesReport: (days = 30) => request<SalesReport>(`/admin/reports/sales${qs({ days })}`),
  /** Omit `month` for the server's current month. */
  adminGstReport: (month?: string) => request<GstReport>(`/admin/reports/gst${qs({ month })}`),

  // admin — orders
  adminOrders: (
    params: {
      status?: string;
      q?: string;
      payment_status?: string;
      from_date?: string;
      to_date?: string;
      delivery_method?: string;
      page?: number;
      page_size?: number;
    } = {}
  ) => request<AdminOrdersPage>(`/admin/orders${qs(params)}`),
  /** CSV export — admin only (staff receives 403). Same filters as {@link adminOrders}. */
  adminExportOrders: (
    params: {
      status?: string;
      q?: string;
      payment_status?: string;
      from_date?: string;
      to_date?: string;
      delivery_method?: string;
      limit?: number;
    } = {}
  ) => requestText(`/admin/orders-export.csv${qs(params)}`),
  adminUpdateOrderStatus: (
    order_id: string,
    data: {
      status: string;
      note?: string;
      awb?: string;
      courier_provider?: string;
      estimated_delivery?: string | null;
    }
  ) =>
    request<{ id: string; status: string }>(`/admin/orders/${order_id}/status`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  /** Attach a delivery partner + tracking id without booking through the courier API. */
  adminAssignDeliveryPartner: (order_id: string, input: AdminAssignDeliveryPartnerInput) =>
    request<DeliveryAssignmentResult>(`/admin/orders/${order_id}/assignment`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  adminOrderDetail: (order_id: string) => request<AdminOrderDetail>(`/admin/orders/${order_id}`),

  // admin — fulfilment (shipments, pickups, tracking, cancellation)
  adminCreateShipment: (order_id: string, data: { provider_code?: string; is_return?: boolean } = {}) =>
    request<AdminShipmentCreateResult>(`/admin/orders/${order_id}/shipments`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  adminShipments: (order_id: string) => request<AdminShipment[]>(`/admin/orders/${order_id}/shipments`),
  adminSchedulePickup: (shipment_id: string) =>
    request<AdminShipment>(`/admin/shipments/${shipment_id}/pickup`, { method: "POST" }),
  adminRefreshTracking: (shipment_id: string) =>
    request<AdminTrackingRefreshResult>(`/admin/shipments/${shipment_id}/refresh-tracking`, { method: "POST" }),
  adminRegenerateLabel: (shipment_id: string) =>
    request<AdminShipment>(`/admin/shipments/${shipment_id}/label`, { method: "POST" }),
  adminCancelShipment: (shipment_id: string) =>
    request<AdminShipment>(`/admin/shipments/${shipment_id}/cancel`, { method: "POST" }),

  // admin — cancellations + refunds
  adminCancelOrder: (order_id: string, data: AdminCancelOrderInput) =>
    request<AdminCancelOrderResult>(`/admin/orders/${order_id}/cancel`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  adminRefunds: (order_id: string) => request<AdminRefundsResponse>(`/admin/orders/${order_id}/refunds`),
  adminCreateRefund: (order_id: string, data: AdminCreateRefundInput) =>
    request<AdminCreateRefundResult>(`/admin/orders/${order_id}/refunds`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // admin — returns (RMA)
  adminReturns: (params: { status?: string; q?: string; page?: number; page_size?: number } = {}) =>
    request<ReturnList>(`/admin/returns${qs(params)}`),
  adminReturn: (id: string) => request<ReturnDetail>(`/admin/returns/${id}`),
  adminCreateReturn: (input: AdminCreateReturnInput) =>
    request<ReturnDetail>("/admin/returns", { method: "POST", body: JSON.stringify(input) }),
  adminApproveReturn: (id: string, input: AdminApproveReturnInput) =>
    request<ReturnDetail>(`/admin/returns/${id}/approve`, { method: "POST", body: JSON.stringify(input) }),
  adminRejectReturn: (id: string, input: AdminRejectReturnInput) =>
    request<ReturnDetail>(`/admin/returns/${id}/reject`, { method: "POST", body: JSON.stringify(input) }),
  adminReceiveReturn: (id: string, input: AdminReceiveReturnInput) =>
    request<ReturnDetail>(`/admin/returns/${id}/receive`, { method: "POST", body: JSON.stringify(input) }),
  adminRefundReturn: (id: string, input: AdminRefundReturnInput) =>
    request<ReturnDetail>(`/admin/returns/${id}/refund`, { method: "POST", body: JSON.stringify(input) }),
  adminReturnableItems: (order_id: string) =>
    request<ReturnableOrder>(`/admin/orders/${order_id}/returnable`),

  // admin — GST invoices + invoice settings
  adminInvoice: (order_id: string) => request<AdminInvoice>(`/admin/orders/${order_id}/invoice`),
  /** The .html document needs the Bearer header, so fetch it as text instead of
   *  navigating to the URL (a plain link would 401). */
  adminInvoiceHtml: (order_id: string) => requestText(`/admin/orders/${order_id}/invoice.html`),
  adminInvoiceSettings: () => request<AdminInvoiceSettings>("/admin/invoice-settings"),
  adminUpdateInvoiceSettings: (values: Record<string, string>) =>
    request<AdminInvoiceSettings>("/admin/invoice-settings", {
      method: "PUT",
      body: JSON.stringify({ values }),
    }),

  // admin — inventory
  adminLowStock: () => request<AdminLowStockItem[]>("/admin/products/low-stock"),
  adminAdjustInventory: (product_id: string, data: { warehouse_id: string; delta: number; note?: string }) =>
    request<{ product_id: string; on_hand: number; available: number }>(`/admin/inventory/${product_id}/adjust`, {
      method: "POST",
      body: JSON.stringify(data),
    }),

  // admin — shipping config
  adminShippingConfig: () => request<ShippingConfig>("/admin/shipping/config"),
  /** PUT accepts a partial payload; the server returns the effective config. */
  adminUpdateShippingConfig: (data: { free_shipping_enabled?: boolean; free_shipping_threshold?: string }) =>
    request<Pick<ShippingConfig, "free_shipping_enabled" | "free_shipping_threshold" | "comparison_operator">>("/admin/shipping/config", {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // admin — feature flags
  adminFeatureFlags: () => request<AdminFeatureFlag[]>("/admin/feature-flags"),
  adminUpdateFeatureFlag: (key: string, data: { enabled: boolean }) =>
    request<{ key: string; enabled: boolean }>(`/admin/feature-flags/${key}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),

  // admin — payment gateways
  adminPaymentsConfig: () => request<AdminPaymentsConfig>("/admin/payments/config"),
  adminUpdatePaymentsConfig: (data: AdminPaymentsUpdate) =>
    request<AdminPaymentsConfig>("/admin/payments/config", { method: "PUT", body: JSON.stringify(data) }),

  // admin — courier providers
  adminCouriers: () => request<AdminCourier[]>("/admin/couriers"),
  adminUpdateCourier: (code: string, data: { enabled: boolean }) =>
    request<{ code: string; enabled: boolean }>(`/admin/couriers/${code}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  adminUpdateCourierMode: (data: { mock_mode: boolean }) =>
    request<{ mock_mode: boolean }>("/admin/couriers", { method: "PUT", body: JSON.stringify(data) }),

  // admin — delivery zones
  adminDeliveryZones: () => request<AdminDeliveryZone[]>("/admin/delivery/zones"),
  adminCreateZone: (data: DeliveryZoneInput) =>
    request<AdminDeliveryZone>("/admin/delivery/zones", { method: "POST", body: JSON.stringify(data) }),
  adminUpdateZone: (id: string, data: DeliveryZoneUpdate) =>
    request<AdminDeliveryZone>(`/admin/delivery/zones/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  adminDeleteZone: (id: string) => request<void>(`/admin/delivery/zones/${id}`, { method: "DELETE" }),

  // admin — notifications audit
  adminNotifications: (params: {
    status?: string;
    channel?: string;
    template?: string;
    page?: number;
    page_size?: number;
  } = {}) => request<AdminNotificationsPage>(`/admin/notifications${qs(params)}`),

  // admin — privileged-action audit log
  adminAuditLog: (params: {
    q?: string;
    action?: string;
    entity_type?: string;
    actor?: string;
    from_date?: string;
    to_date?: string;
    page?: number;
    page_size?: number;
  } = {}) => request<AdminAuditPage>(`/admin/audit-log${qs(params)}`),

  // admin — warehouses (opening stock / adjustments)
  adminWarehouses: () => request<AdminWarehouse[]>("/admin/warehouses"),

  // admin — catalogue: products
  adminProducts: (params: {
    q?: string;
    category_id?: string;
    status?: AdminProductStatus;
    page?: number;
    page_size?: number;
  } = {}) => request<Page<AdminProductRow>>(`/admin/products${qs(params)}`),
  adminProduct: (id: string) => request<AdminProductDetail>(`/admin/products/${id}`),
  adminCreateProduct: (data: AdminProductInput) =>
    request<AdminProductDetail>("/admin/products", { method: "POST", body: JSON.stringify(data) }),
  adminUpdateProduct: (id: string, data: AdminProductInput) =>
    request<AdminProductDetail>(`/admin/products/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  /** Soft-delete: the backend archives the product and never removes order lines. */
  adminArchiveProduct: (id: string) =>
    request<AdminProductArchiveResult>(`/admin/products/${id}`, { method: "DELETE" }),

  // admin — catalogue: categories
  adminCategories: () => request<AdminCategory[]>("/admin/categories"),
  adminCreateCategory: (data: AdminCategoryInput) =>
    request<AdminCategory>("/admin/categories", { method: "POST", body: JSON.stringify(data) }),
  adminUpdateCategory: (id: string, data: AdminCategoryInput) =>
    request<AdminCategory>(`/admin/categories/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  adminDeleteCategory: (id: string) =>
    request<{ id: string; deleted: boolean }>(`/admin/categories/${id}`, { method: "DELETE" }),

  // admin — coupons
  adminCoupons: (params: { q?: string; usable_only?: boolean; page?: number; page_size?: number } = {}) =>
    request<AdminCouponsPage>(`/admin/coupons${qsKeep(params)}`),
  adminCreateCoupon: (data: AdminCouponInput) =>
    request<AdminCoupon>("/admin/coupons", { method: "POST", body: JSON.stringify(data) }),
  adminUpdateCoupon: (id: string, data: AdminCouponInput) =>
    request<AdminCoupon>(`/admin/coupons/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  adminDeleteCoupon: (id: string) =>
    request<AdminCouponDeleteResult>(`/admin/coupons/${id}`, { method: "DELETE" }),

  // admin — banners
  adminBanners: (params: { placement?: string } = {}) =>
    request<AdminBanner[]>(`/admin/banners${qs(params)}`),
  adminCreateBanner: (data: AdminBannerInput) =>
    request<AdminBanner>("/admin/banners", { method: "POST", body: JSON.stringify(data) }),
  adminUpdateBanner: (id: string, data: AdminBannerInput) =>
    request<AdminBanner>(`/admin/banners/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  adminDeleteBanner: (id: string) => request<void>(`/admin/banners/${id}`, { method: "DELETE" }),

  // admin — users
  adminUsers: (params: { q?: string; role?: string; is_active?: boolean; page?: number; page_size?: number } = {}) =>
    request<AdminUsersPage>(`/admin/users${qsKeep(params)}`),
  adminUser: (id: string) => request<AdminUserDetail>(`/admin/users/${id}`),
  adminUpdateUser: (id: string, data: AdminUserUpdate) =>
    request<AdminUserRow>(`/admin/users/${id}`, { method: "PUT", body: JSON.stringify(data) }),

  // admin — review moderation
  adminReviews: (params: {
    is_approved?: boolean;
    product_id?: string;
    rating?: number;
    page?: number;
    page_size?: number;
  } = {}) => request<AdminReviewsPage>(`/admin/reviews${qsKeep(params)}`),
  adminModerateReview: (id: string, data: { is_approved: boolean }) =>
    request<AdminReviewModeration>(`/admin/reviews/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  adminDeleteReview: (id: string) => request<void>(`/admin/reviews/${id}`, { method: "DELETE" }),

  // admin — corporate quotes
  adminCorporateQuotes: (params: { status?: string; page?: number; page_size?: number } = {}) =>
    request<AdminCorporateQuotesPage>(`/admin/corporate/quotes${qs(params)}`),
  adminUpdateCorporateQuote: (id: string, data: CorporateQuoteUpdate) =>
    request<AdminCorporateQuote>(`/admin/corporate/quotes/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  adminQuoteStatuses: () => request<string[]>("/admin/corporate/quote-statuses"),

  // prescriptions — reviewer queue (admin / staff / prescription_reviewer)
  pendingPrescriptions: () => request<PendingPrescription[]>("/prescriptions/pending"),
  reviewPrescription: (rx_id: string, data: { action: "approve" | "reject" | "clarify"; reason?: string }) =>
    request<{ id: string; status: string }>(`/prescriptions/${rx_id}/review`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
};
