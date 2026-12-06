import type {
  AccountNameInput,
  AccountSettings,
  BillingProfile,
  BillingProfileInput,
  ChangePasswordInput,
  CompanyAccount,
  CompanyContactSettings,
  CompanyContactSettingsInput,
  CompanyDashboard,
  CompanyDocuments,
  CompanyInquiry,
  CompanyOffer,
  CompanyProfileInput,
  CompanyProfileSettings,
  CompanyRequestDetails,
  CompanyRequestPage,
  CompanyReviewsPage,
  CompanyServicesSettings,
  CompetitorComparison,
  CompetitorRow,
  DashboardRange,
  DeactivateCompanyInput,
  EmailChangeInput,
  InviteMemberInput,
  Invoice,
  LoginRecord,
  MarkNotificationsReadInput,
  NotificationPage,
  NotificationPreferences,
  NotificationPreferencesInput,
  OfferInput,
  PhoneChangeInput,
  PreferencesSettings,
  PublicCompanyProfile,
  Report,
  ReportQuery,
  ReportType,
  SessionInfo,
  ShipmentDetails,
  ShipmentDocument,
  ShipmentList,
  ShipmentListQuery,
  SupportTicket,
  SupportTicketSummary,
  TeamOverview,
  TransferOwnershipInput,
  UpdateMemberInput,
} from '@mirhalgo/shared';
import { apiDownload, apiForm, apiRequest } from '../../lib/apiClient';

/*
 * Company portal service layer: the real API (MW_005 + MW_006). No mock data remains in the
 * company portal (MW_006 acceptance criteria). Files go as multipart through apiUpload.
 */

type Query = Record<string, string | number | boolean | undefined | null>;
const qs = (params: Query = {}) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '' && value !== false) {
      search.set(key, String(value));
    }
  }
  const text = search.toString();
  return text ? `?${text}` : '';
};

const get = <T>(path: `/${string}`) => apiRequest<T>('GET', `/company${path}`, { auth: true });
const send = <T>(method: 'POST' | 'PATCH' | 'DELETE', path: `/${string}`, body?: unknown) =>
  apiRequest<T>(method, `/company${path}`, { body, auth: true });
const upload = <T>(
  path: `/${string}`,
  fields: Record<string, string | boolean | undefined>,
  file?: File | null,
) => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== undefined && value !== '') form.append(key, String(value));
  }
  if (file) form.append('file', file);
  return apiForm<T>('POST', `/company${path}`, form);
};

export type SignedUrl = { url: string; expiresIn: number };
export type RequestsQuery = {
  q?: string;
  service?: string;
  mode?: string;
  from?: string;
  to?: string;
  unviewed?: boolean;
  hidden?: boolean;
  sort?: 'newest' | 'oldest';
  page?: number;
};

export const companyApi = {
  getAccount: () => get<CompanyAccount>('/me'),
  getDashboard: (range: DashboardRange = 'all') =>
    get<CompanyDashboard>(`/dashboard?range=${range}`),

  // requests (spec §2.1)
  listRequests: (query: RequestsQuery = {}) => get<CompanyRequestPage>(`/requests${qs(query)}`),
  getRequest: (orderId: string) => get<CompanyRequestDetails>(`/requests/${orderId}`),
  hideRequest: (orderId: string, hidden: boolean) =>
    send<{ id: string; hidden: boolean }>(hidden ? 'POST' : 'DELETE', `/requests/${orderId}/hide`),
  submitOffer: (orderId: string, offer: OfferInput) =>
    send<CompanyOffer>('POST', `/requests/${orderId}/offers`, offer),

  // offers (spec §2.3)
  listOffers: () => get<CompanyOffer[]>('/offers'),
  updateOffer: (offerId: string, offer: OfferInput) =>
    send<CompanyOffer>('PATCH', `/offers/${offerId}`, offer),
  withdrawOffer: (offerId: string, reason?: string) =>
    send<CompanyOffer>('POST', `/offers/${offerId}/withdraw`, { reason: reason ?? '' }),
  duplicateOffer: (offerId: string) => send<CompanyOffer>('POST', `/offers/${offerId}/duplicate`),
  markDelivered: (offerId: string) => send<CompanyOffer>('POST', `/offers/${offerId}/delivered`),

  // shipments (spec §4)
  listShipments: (query: Partial<ShipmentListQuery> = {}) =>
    get<ShipmentList>(`/shipments${qs(query)}`),
  getShipment: (orderId: string) => get<ShipmentDetails>(`/shipments/${orderId}`),
  addShipmentUpdate: (
    orderId: string,
    input: {
      milestone: string;
      note?: string;
      visibleToClient: boolean;
      trackingReference?: string;
    },
    file?: File | null,
  ) => upload<ShipmentDetails>(`/shipments/${orderId}/updates`, input, file),
  addShipmentDocument: (
    orderId: string,
    input: { type: string; sharedWithClient: boolean },
    file: File,
  ) => upload<ShipmentDocument>(`/shipments/${orderId}/documents`, input, file),
  shipmentFileUrl: (orderId: string, fileId: string) =>
    get<SignedUrl>(`/shipments/${orderId}/files/${fileId}`),

  // competitors (spec §5)
  listCompetitors: () => get<CompetitorRow[]>('/competitors'),
  getComparison: (orderId: string) => get<CompetitorComparison>(`/competitors/${orderId}`),

  // inquiries (spec §2.4)
  listInquiries: () => get<CompanyInquiry[]>('/inquiries'),
  replyToInquiry: (inquiryId: string, input: { reply: string }, file?: File | null) =>
    upload<CompanyInquiry>(`/inquiries/${inquiryId}/reply`, input, file),
  inquiryFileUrl: (inquiryId: string) => get<SignedUrl>(`/inquiries/${inquiryId}/file`),

  // reviews (spec §6.2)
  listReviews: (stars?: number) => get<CompanyReviewsPage>(`/reviews${qs({ stars })}`),
  replyToReview: (id: string, text: string) => send('POST', `/reviews/${id}/reply`, { text }),
  editReviewReply: (id: string, text: string) => send('PATCH', `/reviews/${id}/reply`, { text }),
  reportReview: (id: string, reason?: string) =>
    send('POST', `/reviews/${id}/report`, { reason: reason ?? '' }),

  // reports (spec §7)
  getReport: <T extends ReportType>(type: T, query: Partial<ReportQuery>) =>
    get<Report<T>>(`/reports/${type}${qs(query)}`),
  exportReport: (type: ReportType, query: Partial<ReportQuery>, lang: string) =>
    apiDownload(
      `/company/reports/${type}/export.csv${qs({ ...query, lang })}`,
      `mirhalgo-${type}.csv`,
    ),

  // settings (spec §8)
  getProfile: () => get<CompanyProfileSettings>('/profile'),
  updateProfile: (input: CompanyProfileInput) =>
    send<CompanyProfileSettings>('PATCH', '/profile', input),
  uploadLogo: (file: File) => upload<CompanyProfileSettings>('/profile/logo', {}, file),
  getPublicProfile: () => get<PublicCompanyProfile>('/profile/public'),
  getServices: () => get<CompanyServicesSettings>('/services'),
  updateServices: (input: unknown) => send<CompanyServicesSettings>('PATCH', '/services', input),
  getDocuments: () => get<CompanyDocuments>('/documents'),
  uploadDocument: (input: { type: string; expiresAt?: string }, file: File) =>
    upload<CompanyDocuments>('/documents', input, file),
  documentUrl: (id: string) => get<SignedUrl>(`/documents/${id}/url`),
  getContact: () => get<CompanyContactSettings>('/settings/contact'),
  updateContact: (input: CompanyContactSettingsInput) =>
    send<CompanyContactSettings>('PATCH', '/settings/contact', input),
  updatePrivacy: (input: { hideOffers: boolean }) =>
    send<{ hideOffers: boolean }>('PATCH', '/settings/privacy', input),
  getNotificationPrefs: () => get<NotificationPreferences>('/settings/notifications'),
  updateNotificationPrefs: (input: NotificationPreferencesInput) =>
    send<NotificationPreferences>('PATCH', '/settings/notifications', input),
  getPreferences: () => get<PreferencesSettings>('/settings/preferences'),
  updatePreferences: (input: unknown) =>
    send<PreferencesSettings>('PATCH', '/settings/preferences', input),
  getBillingProfile: () => get<BillingProfile | null>('/billing/profile'),
  updateBillingProfile: (input: BillingProfileInput) =>
    send<BillingProfile>('PATCH', '/billing/profile', input),
  listInvoices: () => get<Invoice[]>('/billing/invoices'),
  deactivate: (input: DeactivateCompanyInput) => send('POST', '/account/deactivate', input),

  // account & login (spec §8.4)
  getAccountSettings: () => get<AccountSettings>('/account'),
  updateName: (input: AccountNameInput) => send<AccountSettings>('PATCH', '/account', input),
  changePhone: (input: PhoneChangeInput) => send<AccountSettings>('PATCH', '/account/phone', input),
  startEmailChange: (input: EmailChangeInput) =>
    send<AccountSettings>('POST', '/account/email-change', input),
  verifyEmailChange: (code: string) =>
    send<AccountSettings>('POST', '/account/email-change/verify', { code }),
  changePassword: (input: ChangePasswordInput) => send('POST', '/account/password', input),
  listSessions: () => get<SessionInfo[]>('/account/sessions'),
  revokeSession: (id: string) => send('DELETE', `/account/sessions/${id}`),
  revokeOtherSessions: () => send('DELETE', '/account/sessions'),
  listLogins: () => get<LoginRecord[]>('/account/logins'),

  // team (spec §3)
  getTeam: () => get<TeamOverview>('/team'),
  invite: (input: InviteMemberInput) => send<TeamOverview>('POST', '/team/invitations', input),
  resendInvitation: (id: string) => send<TeamOverview>('POST', `/team/invitations/${id}/resend`),
  revokeInvitation: (id: string) => send<TeamOverview>('DELETE', `/team/invitations/${id}`),
  updateMember: (id: string, input: UpdateMemberInput) =>
    send<TeamOverview>('PATCH', `/team/${id}`, input),
  removeMember: (id: string) => send<TeamOverview>('DELETE', `/team/${id}`),
  transferOwnership: (input: TransferOwnershipInput) =>
    send('POST', '/team/transfer-ownership', input),

  // notifications (spec §9)
  listNotifications: (query: Query = {}) => get<NotificationPage>(`/notifications${qs(query)}`),
  markNotificationsRead: (input: MarkNotificationsReadInput) =>
    send('POST', '/notifications/read', input),

  // support (spec §10)
  listTickets: () => get<SupportTicketSummary[]>('/support/tickets'),
  getTicket: (id: string) => get<SupportTicket>(`/support/tickets/${id}`),
  createTicket: (
    input: { category: string; subject: string; orderReference?: string; message: string },
    file?: File | null,
  ) => upload<SupportTicket>('/support/tickets', input, file),
  addTicketMessage: (id: string, message: string, file?: File | null) =>
    upload<SupportTicket>(`/support/tickets/${id}/messages`, { message }, file),
  ticketFileUrl: (id: string, messageId: string) =>
    get<SignedUrl>(`/support/tickets/${id}/files/${messageId}`),
};

/** Opens a signed URL (5 minutes) in a new tab; the browser downloads it. */
export async function openSignedUrl(load: () => Promise<SignedUrl>) {
  const { url } = await load();
  window.open(url, '_blank', 'noopener,noreferrer');
}
