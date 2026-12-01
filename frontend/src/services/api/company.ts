import type {
  ChangePasswordInput,
  CompanyAccount,
  CompanyContactInput,
  CompanyDashboard,
  DashboardRange,
  CompanyInquiry,
  CompanyOffer,
  CompanyRequest,
  CompanyRequestDetails,
  CompetitorComparison,
  CompetitorRow,
  InquiryReplyInput,
  OfferInput,
  OfferPrivacyInput,
} from '@mirhalgo/shared';
import { apiRequest } from '../../lib/apiClient';

/*
 * Company portal service layer. Real API since MW_005 (types in @mirhalgo/shared/companyPortal).
 * Competitor offers and the settings saves stay mocked (src/mocks/company, out of scope).
 */

const get = <T>(path: `/${string}`) => apiRequest<T>('GET', `/company${path}`, { auth: true });
const send = <T>(method: 'POST' | 'PATCH', path: `/${string}`, body?: unknown) =>
  apiRequest<T>(method, `/company${path}`, { body, auth: true });

export const companyApi = {
  getAccount: () => get<CompanyAccount>('/me'),
  getDashboard: (range: DashboardRange = 'all') =>
    get<CompanyDashboard>(`/dashboard?range=${range}`),
  listRequests: () => get<CompanyRequest[]>('/requests'),
  getRequest: (orderId: string) => get<CompanyRequestDetails>(`/requests/${orderId}`),
  submitOffer: (orderId: string, offer: OfferInput) =>
    send<CompanyOffer>('POST', `/requests/${orderId}/offers`, offer),
  listOffers: () => get<CompanyOffer[]>('/offers'),
  markDelivered: (offerId: string) => send<CompanyOffer>('POST', `/offers/${offerId}/delivered`),
  updateOffer: (offerId: string, offer: OfferInput) =>
    send<CompanyOffer>('PATCH', `/offers/${offerId}`, offer),
  listCompetitors: () => get<CompetitorRow[]>('/competitors'),
  getComparison: (orderId: string) => get<CompetitorComparison>(`/competitors/${orderId}`),
  listInquiries: () => get<CompanyInquiry[]>('/inquiries'),
  replyToInquiry: (inquiryId: string, input: InquiryReplyInput) =>
    send<CompanyInquiry>('POST', `/inquiries/${inquiryId}/reply`, input),
  updateContact: (input: CompanyContactInput) =>
    send<CompanyAccount>('PATCH', '/settings/contact', input),
  updatePrivacy: (input: OfferPrivacyInput) =>
    send<CompanyAccount>('PATCH', '/settings/privacy', input),
  changePassword: (input: ChangePasswordInput) => send<null>('POST', '/settings/password', input),
};
