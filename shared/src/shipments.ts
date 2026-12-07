import { z } from 'zod';
import type {
  ClientContact,
  CompanyOffer,
  CompanyOrder,
  ServiceCategory,
} from './companyPortal.js';
import type { OfferTotal } from './schemas/companyPortal.js';
import type { OrderStatus, ServiceType } from './portal.js';
import type { LocalizedName } from './reference.js';
import { optional, textSchema } from './schemas/fields.js';

/*
 * MW_006 §4: shipments = accepted orders whose winning offer belongs to the company. The
 * milestone lists live in the `shipment_milestones` reference table (one list per category);
 * these are the shapes and inputs around them.
 */

export const SHIPMENT_TABS = ['active', 'delivered', 'completed'] as const;
export type ShipmentTab = (typeof SHIPMENT_TABS)[number];

/** Order statuses per tab. */
export const SHIPMENT_TAB_STATUSES: Record<ShipmentTab, readonly OrderStatus[]> = {
  active: ['in_progress'],
  delivered: ['delivered'],
  completed: ['completed'],
};

export const SHIPMENT_DOCUMENT_TYPES = [
  'bill_of_lading',
  'airway_bill',
  'commercial_invoice',
  'customs_papers',
  'packing_list',
  'delivery_note',
  'other',
] as const;
export type ShipmentDocumentType = (typeof SHIPMENT_DOCUMENT_TYPES)[number];

export const SHIPMENT_RULES = {
  /** Spec §4.2: each shipment file. */
  documentMaxBytes: 10 * 1024 * 1024,
  /** A milestone update's optional file. */
  updateFileMaxBytes: 10 * 1024 * 1024,
  note: { min: 1, max: 500 },
  tracking: { min: 1, max: 60 },
  /** The sidebar badge: active shipments without an update for this many days. */
  staleDays: 3,
  /** The milestone that ends the company's part ("Mark as delivered"). */
  finalMilestone: 'delivered',
} as const;

export const MILESTONE_CODE_PATTERN = /^[a-z_]{2,40}$/;

/** One step of a category's list (reference table, both languages). */
export type MilestoneDefinition = {
  code: string;
  position: number;
  labelAr: string;
  labelEn: string;
};

export type ShipmentFile = { id: string; name: string };

export type ShipmentUpdate = {
  id: string;
  milestone: string;
  note: string | null;
  file: ShipmentFile | null;
  visibleToClient: boolean;
  /** The member who added it (company view only). */
  by: string | null;
  at: string;
};

export type ShipmentDocument = {
  id: string;
  type: ShipmentDocumentType;
  name: string;
  sizeBytes: number;
  sharedWithClient: boolean;
  uploadedBy: string | null;
  uploadedAt: string;
};

export type ShipmentSummary = {
  orderId: string;
  category: ServiceCategory;
  service: ServiceType;
  status: OrderStatus;
  clientName: string;
  route: { from: LocalizedName | null; to: LocalizedName | null };
  agreedTotal: OfferTotal;
  acceptedAt: string;
  currentMilestone: string | null;
  lastUpdateAt: string | null;
  /** Active and no update for SHIPMENT_RULES.staleDays (sidebar badge). */
  needsUpdate: boolean;
};

/** GET /api/company/shipments */
export type ShipmentList = {
  items: ShipmentSummary[];
  counts: Record<ShipmentTab, number>;
};

/** GET /api/company/shipments/:id (winning company only). */
export type ShipmentDetails = ShipmentSummary & {
  client: ClientContact;
  order: CompanyOrder;
  attachments: Array<{ id: string; name: string; slot: string }>;
  offer: CompanyOffer;
  trackingReference: string | null;
  milestones: MilestoneDefinition[];
  updates: ShipmentUpdate[];
  documents: ShipmentDocument[];
};

/** What the client sees on the order timeline (shared items only, no member names). */
export type ClientShipment = {
  trackingReference: string | null;
  milestones: MilestoneDefinition[];
  updates: Array<Omit<ShipmentUpdate, 'by' | 'visibleToClient'>>;
  documents: Array<Omit<ShipmentDocument, 'uploadedBy' | 'sharedWithClient'>>;
};

// ── inputs ──────────────────────────────────────────────────────────────────────────────

const flag = z.preprocess(
  (value) => (value === 'true' ? true : value === 'false' ? false : value),
  z.boolean(),
);

/** POST /api/company/shipments/:id/updates (multipart: these fields + an optional `file`). */
export const shipmentUpdateSchema = z.object({
  milestone: z.string().regex(MILESTONE_CODE_PATTERN, 'validation.required'),
  note: optional(
    textSchema(SHIPMENT_RULES.note, 'validation.shipmentNoteLength', { multiline: true }),
  ),
  visibleToClient: flag.default(true),
  trackingReference: optional(textSchema(SHIPMENT_RULES.tracking, 'validation.trackingLength')),
});
export type ShipmentUpdateInput = z.input<typeof shipmentUpdateSchema>;

/** POST /api/company/shipments/:id/documents (multipart: these fields + `file`). */
export const shipmentDocumentSchema = z.object({
  type: z.enum(SHIPMENT_DOCUMENT_TYPES, { errorMap: () => ({ message: 'validation.required' }) }),
  sharedWithClient: flag.default(false),
});
export type ShipmentDocumentInput = z.input<typeof shipmentDocumentSchema>;

export const shipmentListQuerySchema = z.object({
  tab: z.enum(SHIPMENT_TABS).default('active'),
  q: z
    .string()
    .trim()
    .max(40)
    .optional()
    .transform((v) => v || undefined),
  from: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  to: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});
export type ShipmentListQuery = z.infer<typeof shipmentListQuerySchema>;
