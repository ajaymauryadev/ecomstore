import { CreditCard, LayoutDashboard, ScrollText, Shield, Store } from 'lucide-react';
import { ROUTES } from './routes';

export const SUPER_ADMIN_NAV = [
  { label: 'Dashboard', icon: LayoutDashboard, to: ROUTES.SUPER_ADMIN.DASHBOARD },
  { label: 'All Stores', icon: Store, to: ROUTES.SUPER_ADMIN.STORES },
  { label: 'Organizations', icon: Shield, to: ROUTES.SUPER_ADMIN.ORGANIZATIONS },
  { label: 'Plans', icon: CreditCard, to: ROUTES.SUPER_ADMIN.PLANS },
  { label: 'Audit Logs', icon: ScrollText, to: ROUTES.SUPER_ADMIN.AUDIT_LOGS },
];
