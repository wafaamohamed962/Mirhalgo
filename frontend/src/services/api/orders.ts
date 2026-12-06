import type {
  ClientInquiry,
  ClientOrderActionResult,
  ClientOrderDetails,
  ClientOrderList,
  ClientOrderListQuery,
  OrderInput,
  SubmitOrderResult,
  OrderDraft,
  OrderDraftInput,
  OrderUploadPurpose,
  ServiceType,
  UploadedFile,
} from '@mirhalgo/shared';
import type { ClientReview, OrderReviewInput } from '@mirhalgo/shared';
import { apiRequest, apiUpload } from '../../lib/apiClient';

/*
 * Orders, real API: New Request drafts, uploads and submit (MW_003), then My Orders and the
 * offer actions (MW_005 spec §6, §7.2).
 */

const auth = { auth: true } as const;
const path = encodeURIComponent;
const action = (to: string, body?: object) =>
  apiRequest<ClientOrderActionResult>('POST', `/orders/${to}`, { body, auth: true });

export const ordersApi = {
  getDraft: (service: ServiceType) =>
    apiRequest<OrderDraft | null>('GET', `/orders/drafts/${service}`, auth),
  saveDraft: (service: ServiceType, body: OrderDraftInput) =>
    apiRequest<{ updatedAt: string }>('PUT', `/orders/drafts/${service}`, { body, auth: true }),
  discardDraft: (service: ServiceType) =>
    apiRequest<null>('DELETE', `/orders/drafts/${service}`, auth),

  /** One file per request, with its own progress (0–100). */
  uploadFile: (file: File, purpose: OrderUploadPurpose, onProgress?: (percent: number) => void) => {
    const body = new FormData();
    body.append('purpose', purpose);
    body.append('file', file, file.name);
    return apiUpload<UploadedFile>('/uploads', body, onProgress, auth);
  },
  deleteUpload: (id: string) => apiRequest<null>('DELETE', `/uploads/${id}`, auth),

  /**
   * Submit (B4). `idempotencyKey`: a UUID created once per submit attempt and reused for its
   * retries, so a double click or a retry never creates a second order.
   */
  submitOrder: (order: OrderInput, idempotencyKey: string) =>
    apiRequest<SubmitOrderResult>('POST', '/orders', {
      body: order,
      auth: true,
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  /** The order + offers + questions + timeline; opening it marks the offers as seen. */
  getOrder: (reference: string) =>
    apiRequest<ClientOrderDetails>('GET', `/orders/${path(reference)}`, auth),

  listOrders: ({ status, sort, q, cursor }: ClientOrderListQuery) => {
    const query = new URLSearchParams({ status, sort, cursor: String(cursor) });
    if (q) query.set('q', q);
    return apiRequest<ClientOrderList>('GET', `/orders?${query}`, auth);
  },
  acceptOffer: (reference: string, offerId: string) =>
    action(`${path(reference)}/offers/${path(offerId)}/accept`),
  rejectOffer: (reference: string, offerId: string, reason?: string) =>
    action(`${path(reference)}/offers/${path(offerId)}/reject`, { reason }),
  askQuestion: (reference: string, offerId: string, question: string) =>
    apiRequest<ClientInquiry>(
      'POST',
      `/orders/${path(reference)}/offers/${path(offerId)}/inquiries`,
      {
        body: { question },
        auth: true,
      },
    ),
  cancelOrder: (reference: string, reason: string) =>
    action(`${path(reference)}/cancel`, { reason }),
  confirmReceipt: (reference: string) => action(`${path(reference)}/confirm-receipt`),
  // MW_006 §6.1: the review of the winning company (once, editable for 14 days)
  submitReview: (reference: string, input: OrderReviewInput) =>
    apiRequest<ClientReview>('POST', `/orders/${path(reference)}/review`, {
      body: input,
      auth: true,
    }),
  updateReview: (reference: string, input: OrderReviewInput) =>
    apiRequest<ClientReview>('PATCH', `/orders/${path(reference)}/review`, {
      body: input,
      auth: true,
    }),
  /** A shared shipment file or a reply's file: a 5-minute signed URL. */
  fileUrl: (reference: string, fileId: string) =>
    apiRequest<{ url: string; expiresIn: number }>(
      'GET',
      `/orders/${path(reference)}/files/${path(fileId)}`,
      auth,
    ),
};

/** Opens a file of the client's own order in a new tab. */
export async function openFile(reference: string, fileId: string) {
  const { url } = await ordersApi.fileUrl(reference, fileId);
  window.open(url, '_blank', 'noopener,noreferrer');
}
