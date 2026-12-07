import {
  SHIPMENT_RULES,
  SHIPMENT_TAB_STATUSES,
  SHIPMENT_TABS,
  splitClientData,
  type ClientShipment,
  type LocalizedName,
  type MilestoneDefinition,
  type Order,
  type ServiceCategory,
  type ShipmentDetails,
  type ShipmentDocument,
  type ShipmentDocumentInput,
  type ShipmentList,
  type ShipmentListQuery,
  type ShipmentSummary,
  type ShipmentTab,
  type ShipmentUpdate,
  type ShipmentUpdateInput,
} from '@mirhalgo/shared';
import { db } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { CompanyActor } from '../middleware/requireMember.js';
import type {
  CompanyShipmentRow,
  MilestoneRow,
  ShipmentDocumentRow,
  ShipmentUpdateRow,
} from '../types/database.js';
import type { IncomingFile } from './companyFiles.js';
import { getCompanyOffer } from './companyPortal.js';
import { memberNames, notFound, rowsOf, rpc, totalOf } from './marketplace.js';
import { loadOrder } from './orders.js';
import { ORDER_BUCKET } from './orderUploads.js';
import { removePortalFile, signedUrl, storePortalFile } from './portalFiles.js';
import { listReference } from './reference.js';

/*
 * MW_006 §4: shipments of the winning company. Only accepted orders of the calling company
 * are reachable (company_shipments / lock_company_shipment); client contact data appears only
 * here (spec §14). The client sees the milestones it was meant to see and the shared files.
 */

const DAY = 86_400_000;
const CACHE_MS = 10 * 60 * 1000;

// ── milestones (reference table, cached) ───────────────────────────────────────────────

let milestoneCache: { at: number; rows: MilestoneRow[] } | null = null;

async function milestoneRows(): Promise<MilestoneRow[]> {
  if (milestoneCache && Date.now() - milestoneCache.at < CACHE_MS) return milestoneCache.rows;
  const rows = (await rowsOf(
    db.from('shipment_milestones').select('*').eq('active', true).order('position'),
  )) as MilestoneRow[];
  milestoneCache = { at: Date.now(), rows };
  return rows;
}

export async function milestonesFor(category: ServiceCategory): Promise<MilestoneDefinition[]> {
  return (await milestoneRows())
    .filter((m) => m.category === category)
    .map((m) => ({ code: m.code, position: m.position, labelAr: m.label_ar, labelEn: m.label_en }));
}

// ── list ────────────────────────────────────────────────────────────────────────────────

type RouteRow = {
  order_id: string;
  origin_country: string | null;
  destination_country: string | null;
  origin_region_id: string | null;
  destination_region_id: string | null;
};

/** "From → To" per order: countries (international), regions (domestic), China → city. */
async function routes(rows: CompanyShipmentRow[]) {
  const ids = rows.map((r) => r.order_id);
  const result = new Map<string, ShipmentSummary['route']>();
  if (!ids.length) return result;
  const [shipments, china, countries, regions, cities] = await Promise.all([
    rowsOf(
      db
        .from('order_shipments')
        .select(
          'order_id, origin_country, destination_country, origin_region_id, destination_region_id',
        )
        .in('order_id', ids),
    ) as Promise<RouteRow[]>,
    rowsOf(db.from('order_china_details').select('order_id, delivery_city_id').in('order_id', ids)),
    listReference('countries'),
    listReference('regions'),
    listReference('cities'),
  ]);
  const name = (list: Array<{ id?: string; code?: string; name: LocalizedName }>, key: unknown) =>
    typeof key === 'string' ? (list.find((i) => (i.id ?? i.code) === key)?.name ?? null) : null;
  for (const row of rows) {
    if (row.service === 'china') {
      const c = china.find((x) => x.order_id === row.order_id) as
        { delivery_city_id: string | null } | undefined;
      result.set(row.order_id, {
        from: name(countries, 'CN'),
        to: name(cities, c?.delivery_city_id),
      });
      continue;
    }
    const s = shipments.find((x) => x.order_id === row.order_id);
    result.set(
      row.order_id,
      row.service === 'domestic'
        ? { from: name(regions, s?.origin_region_id), to: name(regions, s?.destination_region_id) }
        : { from: name(countries, s?.origin_country), to: name(countries, s?.destination_country) },
    );
  }
  return result;
}

const needsUpdate = (row: CompanyShipmentRow, now = Date.now()) =>
  row.status === 'in_progress' &&
  now - Date.parse(row.last_update_at ?? row.accepted_at) >= SHIPMENT_RULES.staleDays * DAY;

function toSummary(row: CompanyShipmentRow, route: ShipmentSummary['route']): ShipmentSummary {
  return {
    orderId: row.reference,
    category: row.category,
    service: row.service,
    status: row.status,
    clientName: row.contact_name,
    route,
    agreedTotal: totalOf(
      row.agreed_foreign_minor,
      row.agreed_foreign_currency,
      row.agreed_egp_minor,
    ),
    acceptedAt: row.accepted_at,
    currentMilestone: row.current_milestone,
    lastUpdateAt: row.last_update_at,
    needsUpdate: needsUpdate(row),
  };
}

const tabOf = (row: CompanyShipmentRow): ShipmentTab | null =>
  SHIPMENT_TABS.find((tab) => SHIPMENT_TAB_STATUSES[tab].includes(row.status)) ??
  (row.status === 'awaiting_payment' ? 'active' : null);

const cairoDate = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(iso));

/** GET /api/company/shipments?tab=&q=&from=&to= */
export async function listShipments(
  actor: CompanyActor,
  { tab, q, from, to }: ShipmentListQuery,
): Promise<ShipmentList> {
  const all = await rpc('company_shipments', { p_company: actor.companyId });
  const counts = Object.fromEntries(SHIPMENT_TABS.map((t) => [t, 0])) as ShipmentList['counts'];
  for (const row of all) {
    const t = tabOf(row);
    if (t) counts[t]++;
  }
  const needle = q?.toLowerCase();
  const rows = all.filter(
    (row) =>
      tabOf(row) === tab &&
      (!needle ||
        row.reference.toLowerCase().includes(needle) ||
        row.contact_name.toLowerCase().includes(needle)) &&
      (!from || cairoDate(row.accepted_at) >= from) &&
      (!to || cairoDate(row.accepted_at) <= to),
  );
  const byOrder = await routes(rows);
  return {
    items: rows.map((row) => toSummary(row, byOrder.get(row.order_id) ?? { from: null, to: null })),
    counts,
  };
}

// ── details ─────────────────────────────────────────────────────────────────────────────

async function ownShipment(actor: CompanyActor, reference: string): Promise<CompanyShipmentRow> {
  const [row] = await rpc('company_shipments', {
    p_company: actor.companyId,
    p_reference: reference,
  });
  if (!row) throw notFound();
  return row;
}

const updateFileId = (id: number) => `u-${id}`;
const documentFileId = (id: string) => `d-${id}`;

async function updatesOf(orderId: string) {
  return (await rowsOf(
    db.from('shipment_updates').select('*').eq('order_id', orderId).order('created_at'),
  )) as ShipmentUpdateRow[];
}
async function documentsOf(orderId: string) {
  return (await rowsOf(
    db.from('shipment_documents').select('*').eq('order_id', orderId).order('uploaded_at'),
  )) as ShipmentDocumentRow[];
}

function toUpdate(row: ShipmentUpdateRow, names: Map<string, string>): ShipmentUpdate {
  return {
    id: String(row.id),
    milestone: row.milestone,
    note: row.note,
    file: row.file_path && row.file_name ? { id: updateFileId(row.id), name: row.file_name } : null,
    visibleToClient: row.visible_to_client,
    by: row.member_id ? (names.get(row.member_id) ?? null) : null,
    at: row.created_at,
  };
}

function toDocument(row: ShipmentDocumentRow, names: Map<string, string>): ShipmentDocument {
  return {
    id: documentFileId(row.id),
    type: row.type,
    name: row.original_name,
    sizeBytes: row.size_bytes,
    sharedWithClient: row.shared_with_client,
    uploadedBy: row.member_id ? (names.get(row.member_id) ?? null) : null,
    uploadedAt: row.uploaded_at,
  };
}

/** GET /api/company/shipments/:id: everything the winner needs, client contact included. */
export async function getShipment(
  actor: CompanyActor,
  reference: string,
): Promise<ShipmentDetails> {
  const row = await ownShipment(actor, reference);
  const [{ record }, updates, documents, milestones, offer, byOrder] = await Promise.all([
    loadOrder({ reference }),
    updatesOf(row.order_id),
    documentsOf(row.order_id),
    milestonesFor(row.category),
    getCompanyOffer(actor, row.accepted_offer_id),
    routes([row]),
  ]);
  const names = await memberNames([
    ...updates.map((u) => u.member_id),
    ...documents.map((d) => d.member_id),
  ]);
  const { order, client } = splitClientData(record.order as Order);
  return {
    ...toSummary(row, byOrder.get(row.order_id) ?? { from: null, to: null }),
    client,
    order,
    attachments: record.attachments.map((a) => ({ id: `a-${a.id}`, name: a.name, slot: a.slot })),
    offer,
    trackingReference: row.tracking_reference,
    milestones,
    updates: updates.map((u) => toUpdate(u, names)),
    documents: documents.map((d) => toDocument(d, names)),
  };
}

/** POST /api/company/shipments/:id/updates (forward only, checked in SQL). */
export async function addShipmentUpdate(
  actor: CompanyActor,
  reference: string,
  input: ShipmentUpdateInput & { visibleToClient: boolean },
  file?: IncomingFile,
): Promise<ShipmentDetails> {
  await ownShipment(actor, reference);
  const stored = file
    ? await storePortalFile(actor.companyId, 'shipments', file, SHIPMENT_RULES.updateFileMaxBytes)
    : null;
  try {
    await rpc('add_shipment_update', {
      p_company: actor.companyId,
      p_member: actor.memberId,
      p_reference: reference,
      p_milestone: input.milestone,
      p_note: input.note ?? null,
      p_visible: input.visibleToClient,
      p_tracking: input.trackingReference ?? null,
      p_file: stored,
    });
  } catch (error) {
    await removePortalFile(stored?.path);
    throw error;
  }
  return getShipment(actor, reference);
}

/** POST /api/company/shipments/:id/documents: B/L, invoices… shared or internal. */
export async function addShipmentDocument(
  actor: CompanyActor,
  reference: string,
  input: ShipmentDocumentInput & { sharedWithClient: boolean },
  file: IncomingFile | undefined,
): Promise<ShipmentDocument> {
  if (!file) throw new HttpError(400, 'FILE_REQUIRED', 'A file is required');
  const row = await ownShipment(actor, reference);
  const stored = await storePortalFile(
    actor.companyId,
    'shipments',
    file,
    SHIPMENT_RULES.documentMaxBytes,
  );
  const { data, error } = await db
    .from('shipment_documents')
    .insert({
      order_id: row.order_id,
      company_id: actor.companyId,
      type: input.type,
      storage_path: stored.path,
      original_name: stored.name,
      mime_type: stored.mime,
      size_bytes: stored.size,
      shared_with_client: input.sharedWithClient,
      member_id: actor.memberId,
    })
    .select('*')
    .single();
  if (error || !data) {
    await removePortalFile(stored.path);
    throw error ?? new Error('document insert failed');
  }
  const names = await memberNames([actor.memberId]);
  return toDocument(data as ShipmentDocumentRow, names);
}

/** A file of the shipment: an update's file (`u-`), a document (`d-`) or an order attachment. */
export async function companyShipmentFileUrl(
  actor: CompanyActor,
  reference: string,
  fileId: string,
) {
  const row = await ownShipment(actor, reference);
  return fileUrl(row.order_id, fileId, { includeInternal: true, includeOrderAttachments: true });
}

async function fileUrl(
  orderId: string,
  fileId: string,
  {
    includeInternal,
    includeOrderAttachments,
  }: { includeInternal: boolean; includeOrderAttachments: boolean },
) {
  const [kind, id] = [fileId.slice(0, 2), fileId.slice(2)];
  if (kind === 'u-' && /^\d{1,18}$/.test(id)) {
    const update = (await updatesOf(orderId)).find((u) => String(u.id) === id);
    if (update?.file_path && update.file_name && (includeInternal || update.visible_to_client)) {
      return signedUrl(update.file_path, update.file_name);
    }
  } else if (kind === 'd-') {
    const doc = (await documentsOf(orderId)).find((d) => d.id === id);
    if (doc && (includeInternal || doc.shared_with_client)) {
      return signedUrl(doc.storage_path, doc.original_name);
    }
  } else if (kind === 'a-' && includeOrderAttachments) {
    const { data } = await db
      .from('order_uploads')
      .select('storage_path, original_name')
      .eq('order_id', orderId)
      .eq('id', id)
      .maybeSingle();
    if (data) return signedUrl(data.storage_path, data.original_name, ORDER_BUCKET);
  }
  throw notFound();
}

// ── the client side (spec §4.3) ────────────────────────────────────────────────────────

/** Shared milestones and files only; no member names. */
export async function clientShipment(
  orderId: string,
  category: ServiceCategory,
  trackingReference: string | null,
): Promise<ClientShipment> {
  const [updates, documents, milestones] = await Promise.all([
    updatesOf(orderId),
    documentsOf(orderId),
    milestonesFor(category),
  ]);
  return {
    trackingReference,
    milestones,
    updates: updates
      .filter((u) => u.visible_to_client)
      .map((u) => {
        const { by: _by, visibleToClient: _visible, ...shared } = toUpdate(u, new Map());
        return shared;
      }),
    documents: documents
      .filter((d) => d.shared_with_client)
      .map((d) => {
        const { uploadedBy: _by, sharedWithClient: _shared, ...shared } = toDocument(d, new Map());
        return shared;
      }),
  };
}

/** A shared shipment file of the client's own order. */
export const clientShipmentFileUrl = (orderId: string, fileId: string) =>
  fileUrl(orderId, fileId, { includeInternal: false, includeOrderAttachments: false });
