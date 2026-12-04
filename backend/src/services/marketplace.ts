import type {
  ErrorCode,
  ForeignCurrency,
  OfferTerms,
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
  // MW_006
  VALIDATION_ERROR: 400,
  FORBIDDEN: 403,
  OFFER_EXPIRED: 409,
  OFFER_NOT_WITHDRAWABLE: 409,
  MEMBER_LIMIT_REACHED: 409,
  INVITATION_INVALID: 410,
  OWNER_REQUIRED: 409,
  MEMBER_NOT_ACTIVE: 409,
  MILESTONE_NOT_FORWARD: 409,
  SHIPMENT_NOT_ACTIVE: 409,
  REVIEW_NOT_ALLOWED: 409,
  REVIEW_ALREADY_EXISTS: 409,
  REVIEW_EDIT_CLOSED: 409,
  REPLY_ALREADY_EXISTS: 409,
  REPLY_EDIT_CLOSED: 409,
  ACTIVITY_REQUIRED: 400,
  ACTIVE_SHIPMENTS_EXIST: 409,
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

/** Stored minor units (bigint columns) → a JS integer. */
const minor = (value: number | string | null | undefined) =>
  value == null ? undefined : Number(value);

/** Totals in minor units (offer columns, agreed order totals, SQL reads) → `OfferTotal`. */
export function totalOf(
  foreignMinor: number | string | null | undefined,
  foreignCurrency: ForeignCurrency | null | undefined,
  egpMinor: number | string | null | undefined,
): OfferTotal {
  const foreign = minor(foreignMinor);
  const egp = minor(egpMinor);
  return {
    ...(foreign !== undefined &&
      foreignCurrency && {
        foreign: { amountMinor: foreign, currency: foreignCurrency },
      }),
    ...(egp !== undefined && { egpMinor: egp }),
  };
}

/** The stored totals of an offer → the shared `OfferTotal` (foreign and/or EGP). */
export const offerTotal = (
  row: Pick<OfferRow, 'foreign_amount_minor' | 'foreign_currency' | 'egp_amount_minor'>,
): OfferTotal => totalOf(row.foreign_amount_minor, row.foreign_currency, row.egp_amount_minor);

/** A validated offer → the function arguments (totals as columns, details / terms as JSON). */
export function offerArgs(offer: OfferValues) {
  const total: OfferTotal = offer.total;
  return {
    p_details: offer.details as Record<string, unknown>,
    p_foreign_minor: total.foreign?.amountMinor ?? null,
    p_foreign_currency: total.foreign?.currency ?? null,
    p_egp_minor: total.egpMinor ?? null,
    p_valid_until: offer.validUntil,
    p_terms: offer.terms as Record<string, unknown>,
  };
}

/** Stored terms (JSON) → the shared shape (empty lists when missing). */
export function termsOf(raw: Record<string, unknown> | null | undefined): OfferTerms {
  const value = (raw ?? {}) as Partial<OfferTerms>;
  return {
    included: value.included ?? [],
    excluded: value.excluded ?? [],
    ...(value.inclusionsNote && { inclusionsNote: value.inclusionsNote }),
    ...(value.notes && { notes: value.notes }),
  };
}

/** Member id → "First Last", for "by" labels (activity, offers, replies, updates). */
export async function memberNames(ids: Array<string | null | undefined>) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!unique.length) return new Map<string, string>();
  const rows = await rowsOf(
    db.from('profiles').select('id, first_name, last_name').in('id', unique),
  );
  return new Map(
    rows.map((row) => [row.id, [row.first_name, row.last_name].filter(Boolean).join(' ')]),
  );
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
