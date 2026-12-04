// Public links stay on their current alias during navigation. New shares use
// the canonical path, while old QR links can continue through /s.
export const publicStoreRoot = (slug, pathname = globalThis.location?.pathname) =>
  `${pathname?.startsWith('/store/') ? '/store' : '/s'}/${encodeURIComponent(slug)}`;
export const publicProductPath = (slug, id, pathname) => {
  const root = publicStoreRoot(slug, pathname);
  return `${root}/${root.startsWith('/store/') ? 'product' : 'p'}/${encodeURIComponent(id)}`;
};
export const canonicalStoreRoot = (slug) => `/store/${encodeURIComponent(slug)}`;
export const shareStoreRoot = (slug) => RESERVED_PUBLIC_STORE_SLUGS.has(slug)
  ? `/s/${encodeURIComponent(slug)}` : canonicalStoreRoot(slug);
export const ownerStorePath = (slug, child = 'dashboard') =>
  `/owner/stores/${encodeURIComponent(slug)}${child ? `/${child.replace(/^\//, '')}` : ''}`;

export const ROUTES = {
  LOGIN: '/login',
  REGISTER: '/register',
  UNAUTHORIZED: '/unauthorized',

  SUPER_ADMIN: {
    DASHBOARD: '/super-admin/dashboard',
    STORES: '/super-admin/stores',
    ORGANIZATIONS: '/super-admin/organizations',
    PLANS: '/super-admin/plans',
    AUDIT_LOGS: '/super-admin/audit-logs',
  },

  STORE: {
    DASHBOARD: '/store/dashboard',
    MY_STORES: '/store/my-stores',
    POS: '/store/pos',
    PRODUCTS: '/store/products',
    CATEGORIES: '/store/categories',
    ORDERS: '/store/orders',
    PAYMENT_QUEUE: '/store/orders/payment-queue',
    PACKING_QUEUE: '/store/packing',
    PACKING_WORK: '/store/packing/work',
    DELIVERIES: '/store/deliveries',
    STAFF_ACTIVITY: '/store/staff-activity',
    DAILY_CLOSING: '/store/daily-closing',
    RETURNS: '/store/returns',
    INVENTORY: '/store/inventory',
    INVENTORY_LOW_STOCK: '/store/inventory/low-stock',
    INVENTORY_LEDGER: (productId) => `/store/inventory/ledger/${productId}`,
    SUPPLIERS: '/store/suppliers',
    PURCHASES: '/store/purchases',
    PURCHASE_NEW: '/store/purchases/new',
    PURCHASE_DETAIL: (id) => `/store/purchases/${id}`,
    STAFF: '/store/staff',
    UDHAR: '/store/udhar',
    EXPENSES: '/store/expenses',
    SALARY: '/store/salary',
    SUPPLIER_PAYMENTS: '/store/supplier-payments',
    PROFIT_LOSS: '/store/profit-loss',
    COUPONS: '/store/coupons',
    OFFERS: '/store/offers',
    NOTIFICATIONS: '/store/notifications',
    BACKUP: '/store/backup',
    AUDIT_LOGS: '/store/audit-logs',
    REPORTS: '/store/reports',
    SALES: '/store/sales',
    SETTINGS: '/store/settings',
  },

  OWNER: {
    ROOT: '/owner', STORES: '/owner/stores', STORE_REQUESTS: '/owner/store-requests',
    SUBSCRIPTIONS: '/owner/subscriptions', STORE: ownerStorePath,
  },

  PUBLIC: {
    STORE: canonicalStoreRoot,
    CATEGORIES: (slug) => `${canonicalStoreRoot(slug)}/categories`,
    PRODUCTS: (slug) => `${canonicalStoreRoot(slug)}/products`,
    PRODUCT: (slug, id) => `${canonicalStoreRoot(slug)}/product/${encodeURIComponent(id)}`,
    SEARCH: (slug) => `${canonicalStoreRoot(slug)}/search`,
    CART: (slug) => `${canonicalStoreRoot(slug)}/cart`,
    CHECKOUT: (slug) => `${canonicalStoreRoot(slug)}/checkout`,
    ACCOUNT: (slug) => `${canonicalStoreRoot(slug)}/account`,
    ORDERS: (slug) => `${canonicalStoreRoot(slug)}/orders`,
    ORDER: (slug, id) => `${canonicalStoreRoot(slug)}/orders/${encodeURIComponent(id)}`,
    AUTH: (slug) => `${canonicalStoreRoot(slug)}/auth`,
    FAVOURITES: (slug) => `${canonicalStoreRoot(slug)}/favourites`,
  },

  STAFF: {
    DASHBOARD: '/staff/dashboard',
    ORDERS: '/staff/orders',
    PACKING: '/staff/packing',
    POS: '/staff/pos',
    DELIVERIES: '/staff/deliveries',
  },

  STOREFRONT: (slug) => `/s/${slug}`,
  STOREFRONT_PRODUCT: (slug, id) => `/s/${slug}/p/${id}`,
  STOREFRONT_SEARCH: (slug) => `/s/${slug}/search`,
  STOREFRONT_CATEGORIES: (slug) => `/s/${slug}/categories`,
  STOREFRONT_CART: (slug) => `/s/${slug}/cart`,
  STOREFRONT_CHECKOUT: (slug) => `/s/${slug}/checkout`,
  STOREFRONT_ORDERS: (slug) => `/s/${slug}/orders`,
  STOREFRONT_ORDER: (slug, id) => `/s/${slug}/orders/${id}`,
  STOREFRONT_ACCOUNT: (slug) => `/s/${slug}/account`,
  STOREFRONT_AUTH: (slug) => `/s/${slug}/auth`,
};

export const RESERVED_PUBLIC_STORE_SLUGS = new Set([
  ...Object.values(ROUTES.STORE).filter((route) => typeof route === 'string')
    .map((route) => route.split('/')[2]),
  'new', 'low-stock', 'ledger', 'work', 'owner', 'store', 'super-admin',
  'auth', 'account', 'cart', 'checkout', 'search', 'favourites',
  'subscriptions', 'store-requests',
]);
export const isCanonicalPublicStorePath = (pathname) => {
  const slug = /^\/store\/([^/]+)(?:\/|$)/.exec(pathname)?.[1];
  return Boolean(slug && !RESERVED_PUBLIC_STORE_SLUGS.has(slug));
};

export const dashboardRouteForRole = (role) => ({
  super_admin: ROUTES.SUPER_ADMIN.DASHBOARD,
  store_owner: ROUTES.OWNER.STORES,
  staff: ROUTES.STAFF.DASHBOARD,
  packer: ROUTES.STAFF.DASHBOARD,
  delivery: ROUTES.STAFF.DASHBOARD,
}[role] || ROUTES.LOGIN);
