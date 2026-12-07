import {
  BarChart3,
  Building2,
  FileCheck2,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  MessagesSquare,
  PackageSearch,
  Settings,
  Star,
  type LucideIcon,
} from 'lucide-react';
import type { CompanyCounts, Permission } from '@mirhalgo/shared';

export type CompanySectionId =
  | 'overview'
  | 'requests'
  | 'offers'
  | 'shipments'
  | 'competitors'
  | 'inquiries'
  | 'reviews'
  | 'reports'
  | 'settings'
  | 'support';

export type CompanyNavItem = {
  id: CompanySectionId;
  to: string;
  icon: LucideIcon;
  /** The count shown as a badge, from the dashboard. */
  badge?: keyof CompanyCounts;
  /** Hidden (and its route blocked) for roles without it (MW_006 §3.1). */
  permission: Permission;
};

/** The 10 sections (MW_006 §1). Labels: `companyPortal.nav.<id>`, badges: `…badges.<id>`. */
export const COMPANY_NAV: readonly CompanyNavItem[] = [
  { id: 'overview', to: '/company/overview', icon: LayoutDashboard, permission: 'work' },
  {
    id: 'requests',
    to: '/company/requests',
    icon: Inbox,
    badge: 'requestsWithoutOffer',
    permission: 'work',
  },
  {
    id: 'offers',
    to: '/company/offers',
    icon: FileCheck2,
    badge: 'offersUnderReview',
    permission: 'work',
  },
  {
    id: 'shipments',
    to: '/company/shipments',
    icon: PackageSearch,
    badge: 'shipmentsNeedingUpdate',
    permission: 'work',
  },
  { id: 'competitors', to: '/company/competitors', icon: Building2, permission: 'competitors' },
  {
    id: 'inquiries',
    to: '/company/inquiries',
    icon: MessagesSquare,
    badge: 'inquiriesAwaiting',
    permission: 'work',
  },
  { id: 'reviews', to: '/company/reviews', icon: Star, badge: 'newReviews', permission: 'work' },
  { id: 'reports', to: '/company/reports', icon: BarChart3, permission: 'reports' },
  {
    id: 'settings',
    to: '/company/settings',
    icon: Settings,
    badge: 'settingsAlerts',
    permission: 'work',
  },
  {
    id: 'support',
    to: '/company/support',
    icon: LifeBuoy,
    badge: 'repliedTickets',
    permission: 'work',
  },
];
