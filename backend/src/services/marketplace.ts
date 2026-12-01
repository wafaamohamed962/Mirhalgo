import type {
  ErrorCode,
  OfferTotal,
  OfferValues,
  OrderStatus,
  ServiceCategory,
  ServiceType,
} from '@mirhalgo/shared';
import { db } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { Database, OfferRow } from '../types/database.js';

/*
 * MW_005 helpers shared by the company and the client services: calling the marketplace
 * functions (their errors are ErrorCodes), offer totals, small query helpers.
 */

type Functions = Database['public']['Functions'];

/** The ErrorCodes the marketplace functions raise, with their HTTP status. */
const RPC_ERRORS: Partial<Record<ErrorCode, number>> = {
  NOT_FOUND: 404,
  OFFER_SUBMISSION_SUSPENDED: 403,
  ORDER_NOT_OPEN: 409,
  OFFER_NOT_EDITABLE: 409,
  OFFER_ALREADY_DECIDED: 409,
  ORDER_NOT_CANCELLABLE: 409,
  ORDER_NOT_IN_PROGRESS: 409,
  ORDER_NOT_DELIVERED: 409,
  INQUIRY_ALREADY_REPLIED: 409,
  INQUIRY_NOT_ALLOWED: 409,
};

export const notFound = () => new HttpError(404, 'NOT_FOUND', 'Not found');
export const invalid = () => new HttpError(400, 'VALIDATION_ERROR', 'Invalid input');

export function mapRpcError(error: { code?: string; message?: string }): Error {
  const code = error.message as ErrorCode;
  const status = RPC_ERRORS[code];
  if (status) return new HttpError(status, code, code);
  // a check constraint the shared schema did not catch (lengths, totals)
  if (error.code === '23514') return invalid();
  return Object.assign(new Error(error.message), error);
}

/** Calls one marketplace function; its ErrorCode becomes the API error. */
export async function rpc<F extends keyof Functions>(
  name: F,
  args: Functions[F]['Args'],
): Promise<Functions[F]['Returns']> {
  const { data, error } = await db.rpc(name, args as never);
  if (error) throw mapRpcError(error);
  return data as Functions[F]['Returns'];
}

/** Rows of a select, or the error. */
export async function rowsOf<T>(
  query: PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

// ── offers ──────────────────────────────────────────────────────────────────────────────

const amount = (value: number | string | null) => (value == null ? undefined : Number(value));

/** The stored totals → the shared `OfferTotal` (foreign and/or EGP). */
export function offerTotal(
  row: Pick<OfferRow, 'foreign_amount' | 'foreign_currency' | 'egp_amount'>,
): OfferTotal {
  const foreign = amount(row.foreign_amount);
  const egp = amount(row.egp_amount);
  return {
    ...(foreign !== undefined &&
      row.foreign_currency && { foreign: { amount: foreign, currency: row.foreign_currency } }),
    ...(egp !== undefined && { egp }),
  };
}

/** A validated offer → the function arguments (totals as columns, details as JSON). */
export function offerArgs(offer: OfferValues) {
  const total: OfferTotal = offer.total;
  return {
    p_details: offer.details as Record<string, unknown>,
    p_foreign_amount: total.foreign?.amount ?? null,
    p_foreign_currency: total.foreign?.currency ?? null,
    p_egp_amount: total.egp ?? null,
  };
}

/** Order id → reference / status / category, for lists that show offers or events. */
export async function orderInfo(ids: string[]) {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, OrderInfo>();
  const rows = await rowsOf(
    db.from('orders').select('id, reference, status, category, service').in('id', unique),
  );
  return new Map(rows.map((row) => [row.id, row as unknown as OrderInfo]));
}
export type OrderInfo = {
  id: string;
  reference: string;
  status: OrderStatus;
  category: ServiceCategory;
  service: ServiceType;
};
