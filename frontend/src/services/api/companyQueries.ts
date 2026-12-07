import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  can,
  type DashboardRange,
  type Permission,
  type ReportQuery,
  type ReportType,
  type ShipmentListQuery,
} from '@mirhalgo/shared';
import { companyApi, type RequestsQuery } from './company';

/*
 * Company portal queries (MW_004 → MW_006). Every key starts with "company", so a change can
 * refresh the whole portal at once (lists, badges and KPIs all depend on the same data).
 * The cache is cleared when the signed-in user changes (app/providers.tsx).
 * MW_005 spec §4.6: the data refreshes on window focus, every 30 s, and after every action
 * (mutations invalidate ['company']).
 */

const LIVE = { refetchOnWindowFocus: true, refetchInterval: 30_000 } as const;

export const companyKeys = {
  all: ['company'] as const,
  account: ['company', 'account'] as const,
  dashboard: (range: DashboardRange = 'all') => ['company', 'dashboard', range] as const,
  requests: (query: RequestsQuery = {}) => ['company', 'requests', 'list', query] as const,
  request: (orderId: string) => ['company', 'requests', orderId] as const,
  offers: ['company', 'offers'] as const,
  shipments: (query: Partial<ShipmentListQuery> = {}) =>
    ['company', 'shipments', 'list', query] as const,
  shipment: (orderId: string) => ['company', 'shipments', orderId] as const,
  competitors: ['company', 'competitors'] as const,
  comparison: (orderId: string) => ['company', 'competitors', orderId] as const,
  inquiries: ['company', 'inquiries'] as const,
  reviews: (stars?: number) => ['company', 'reviews', stars ?? 'all'] as const,
  report: (type: ReportType, query: Partial<ReportQuery>) =>
    ['company', 'reports', type, query] as const,
  settings: (section: string) => ['company', 'settings', section] as const,
  notifications: (filter: string) => ['company', 'notifications', filter] as const,
  tickets: ['company', 'support'] as const,
  ticket: (id: string) => ['company', 'support', id] as const,
};

export const useCompanyAccount = () =>
  useQuery({ queryKey: companyKeys.account, queryFn: companyApi.getAccount });

/** MW_006 §3: what the logged-in member may do (hidden items, blocked routes). */
export function usePermission(permission: Permission): boolean | undefined {
  const account = useCompanyAccount().data;
  return account ? can(account.member.role, permission) : undefined;
}

/** KPIs for a period, the sidebar badge counts, the overview lists and extras. */
export const useCompanyDashboard = (range: DashboardRange = 'all') =>
  useQuery({
    queryKey: companyKeys.dashboard(range),
    queryFn: () => companyApi.getDashboard(range),
    ...LIVE,
  });

export const useCompanyRequests = (query: RequestsQuery = {}) =>
  useQuery({
    queryKey: companyKeys.requests(query),
    queryFn: () => companyApi.listRequests(query),
    placeholderData: keepPreviousData,
    ...LIVE,
  });

export const useCompanyRequest = (orderId: string | null) =>
  useQuery({
    queryKey: companyKeys.request(orderId ?? ''),
    queryFn: () => companyApi.getRequest(orderId!),
    enabled: Boolean(orderId),
  });

export const useCompanyOffers = () =>
  useQuery({ queryKey: companyKeys.offers, queryFn: companyApi.listOffers, ...LIVE });

export const useShipments = (query: Partial<ShipmentListQuery>) =>
  useQuery({
    queryKey: companyKeys.shipments(query),
    queryFn: () => companyApi.listShipments(query),
    placeholderData: keepPreviousData,
    ...LIVE,
  });

export const useShipment = (orderId: string) =>
  useQuery({
    queryKey: companyKeys.shipment(orderId),
    queryFn: () => companyApi.getShipment(orderId),
    ...LIVE,
  });

export const useCompetitors = (enabled = true) =>
  useQuery({ queryKey: companyKeys.competitors, queryFn: companyApi.listCompetitors, enabled });

export const useComparison = (orderId: string | null) =>
  useQuery({
    queryKey: companyKeys.comparison(orderId ?? ''),
    queryFn: () => companyApi.getComparison(orderId!),
    enabled: Boolean(orderId),
  });

export const useCompanyInquiries = () =>
  useQuery({ queryKey: companyKeys.inquiries, queryFn: companyApi.listInquiries, ...LIVE });

export const useCompanyReviews = (stars?: number) =>
  useQuery({ queryKey: companyKeys.reviews(stars), queryFn: () => companyApi.listReviews(stars) });

export const useReport = <T extends ReportType>(
  type: T,
  query: Partial<ReportQuery>,
  enabled = true,
) =>
  useQuery({
    queryKey: companyKeys.report(type, query),
    queryFn: () => companyApi.getReport(type, query),
    enabled,
    placeholderData: keepPreviousData,
  });

/** One settings tab's data. */
export const useSettings = <T>(section: string, load: () => Promise<T>, enabled = true) =>
  useQuery({ queryKey: companyKeys.settings(section), queryFn: load, enabled });

export const useCompanyPreferences = () => useSettings('preferences', companyApi.getPreferences);

export const useTickets = () =>
  useQuery({ queryKey: companyKeys.tickets, queryFn: companyApi.listTickets, ...LIVE });

export const useTicket = (id: string) =>
  useQuery({ queryKey: companyKeys.ticket(id), queryFn: () => companyApi.getTicket(id), ...LIVE });
