import { http, HttpResponse, type RequestHandler } from 'msw';
import {
  SHIPMENT_RULES,
  SHIPMENT_TAB_STATUSES,
  SHIPMENT_TABS,
  categoryOf,
  isOrderOpen,
  shipmentDocumentSchema,
  shipmentListQuerySchema,
  shipmentUpdateSchema,
  splitClientData,
  type CompanyOffer,
  type LocalizedName,
  type MilestoneDefinition,
  type ServiceCategory,
  type ShipmentDetails,
  type ShipmentDocument,
  type ShipmentList,
  type ShipmentSummary,
  type ShipmentTab,
  type ShipmentUpdate,
} from '@mirhalgo/shared';
import type { FakeCompanyApi, FakeOffer, FakeOrder } from './fakeCompanyApi';
import { companyRoute, fail, formOf, ok } from './fakeKit';
import { SELF_ID } from './fixtures';

/*
 * Test-only stand-in for the REAL company API: shipments (MW_006 §4): list, details, milestone
 * updates, documents. Follows backend/src/services/shipments.ts + add_shipment_update (SQL):
 * - a shipment = an order in_progress | delivered | completed whose accepted offer is ours;
 * - tabs Active · Delivered · Completed, counts over all tabs, search by order or client name,
 *   accepted-date filter (Cairo dates);
 * - milestones forward only (409 MILESTONE_NOT_FORWARD), only while in progress
 *   (409 SHIPMENT_NOT_ACTIVE); "delivered" moves the order to delivered and is always shared;
 * - the client contact (the winner only) is in the details; internal files are flagged.
 * Every endpoint needs the `work` permission (an Agent can view and update).
 * The milestone lists = the `shipment_milestones` seed (also served over supabase-js REST).
 */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MEMBER = 'Omar Adel';
const iso = (ms: number) => new Date(ms).toISOString();

type Step = [code: string, labelEn: string, labelAr: string];
const SEA_AIR: Step[] = [
  ['booking_confirmed', 'Booking confirmed', 'تأكيد الحجز'],
  ['cargo_received', 'Cargo received', 'استلام البضاعة'],
  ['departed_origin', 'Departed origin', 'المغادرة من بلد المنشأ'],
  ['arrived_destination', 'Arrived at destination', 'الوصول إلى بلد الوجهة'],
  ['customs_cleared', 'Customs cleared', 'إتمام التخليص الجمركي'],
  ['out_for_delivery', 'Out for delivery', 'خرجت للتسليم'],
  ['delivered', 'Delivered', 'تم التسليم'],
];
const CHINA: Step[] = [
  ['order_placed', 'Order placed', 'تنفيذ طلب الشراء'],
  ['received_warehouse', 'Received at the China warehouse', 'الاستلام في مستودع الصين'],
  ['departed_china', 'Departed China', 'المغادرة من الصين'],
  ['arrived_egypt', 'Arrived in Egypt', 'الوصول إلى مصر'],
  ['customs_cleared', 'Customs cleared', 'إتمام التخليص الجمركي'],
  ['out_for_delivery', 'Out for delivery', 'خرجت للتسليم'],
  ['delivered', 'Delivered', 'تم التسليم'],
];
const STEPS: Record<ServiceCategory, Step[]> = {
  sea: SEA_AIR,
  air: SEA_AIR,
  international_land: [
    ['booking_confirmed', 'Booking confirmed', 'تأكيد الحجز'],
    ['loaded', 'Cargo loaded', 'تحميل البضاعة'],
    ['departed_origin', 'Departed origin', 'المغادرة من بلد المنشأ'],
    ['border_crossed', 'Border crossed', 'عبور المنفذ الحدودي'],
    ['arrived_destination', 'Arrived at destination', 'الوصول إلى بلد الوجهة'],
    ['customs_cleared', 'Customs cleared', 'إتمام التخليص الجمركي'],
    ['delivered', 'Delivered', 'تم التسليم'],
  ],
  domestic_land: [
    ['booking_confirmed', 'Booking confirmed', 'تأكيد الحجز'],
    ['vehicle_assigned', 'Vehicle assigned', 'تحديد المركبة'],
    ['loaded', 'Cargo loaded', 'تحميل البضاعة'],
    ['in_transit', 'In transit', 'في الطريق'],
    ['arrived', 'Arrived at unloading point', 'الوصول إلى موقع التفريغ'],
    ['delivered', 'Delivered', 'تم التسليم'],
  ],
  shein: CHINA,
  chinese_sites: CHINA,
};

/** The category's list, as GET /shipments/:id returns it. */
export const milestonesFor = (category: ServiceCategory): MilestoneDefinition[] =>
  STEPS[category].map(([code, labelEn, labelAr], i) => ({
    code,
    position: i + 1,
    labelAr,
    labelEn,
  }));

/** The rows supabase-js reads from `shipment_milestones` (frontend milestones.ts). */
const milestoneRows = () =>
  (Object.keys(STEPS) as ServiceCategory[]).flatMap((category) =>
    milestonesFor(category).map((m) => ({
      category,
      code: m.code,
      position: m.position,
      label_ar: m.labelAr,
      label_en: m.labelEn,
    })),
  );

/** Route names (the reference lists, enough for the fixture orders). */
const PLACES: Record<string, LocalizedName> = {
  CN: { ar: 'الصين', en: 'China' },
  EG: { ar: 'مصر', en: 'Egypt' },
  TR: { ar: 'تركيا', en: 'Turkey' },
  SA: { ar: 'السعودية', en: 'Saudi Arabia' },
  AE: { ar: 'الإمارات', en: 'United Arab Emirates' },
  LY: { ar: 'ليبيا', en: 'Libya' },
  JO: { ar: 'الأردن', en: 'Jordan' },
};

type StoredUpdate = ShipmentUpdate;
type StoredDocument = ShipmentDocument;

const cairoDate = (value: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(value));

export function createShipmentsFake(base: FakeCompanyApi) {
  const now = Date.now();
  const state = {
    updates: new Map<string, StoredUpdate[]>(),
    documents: new Map<string, StoredDocument[]>(),
    tracking: new Map<string, string>(),
    /** Uploaded files by id (update files `u-`, documents `d-`). */
    files: new Map<string, string>(),
    seq: { update: 0, document: 0 },
  };
  const api = (path: string) => `*/api/company${path}`;
  const role = () => base.state.role;

  // ── views ──────────────────────────────────────────────────────────────────────────────

  const acceptedOffer = (order: FakeOrder): FakeOffer | undefined =>
    base.state.offers.find(
      (o) => o.orderId === order.id && o.companyId === SELF_ID && o.status === 'accepted',
    );
  const tabOf = (order: FakeOrder): ShipmentTab | null =>
    SHIPMENT_TABS.find((tab) => SHIPMENT_TAB_STATUSES[tab].includes(order.status)) ?? null;
  /** Our shipments: accepted from us, in progress or later (company_shipments). */
  const shipments = () =>
    base.state.orders
      .filter((o) => o.matched && tabOf(o) && acceptedOffer(o))
      .sort((a, b) => acceptedAt(b).localeCompare(acceptedAt(a)));
  const shipmentOf = (id: string) => shipments().find((o) => o.id === id);
  const acceptedAt = (order: FakeOrder) => {
    const offer = acceptedOffer(order)!;
    return offer.decidedAt ?? offer.createdAt;
  };

  /** The updates of an order; a delivery recorded elsewhere (POST /offers/:id/delivered)
   * writes the "delivered" milestone, like mark_delivered does in SQL. */
  function updatesOf(order: FakeOrder): StoredUpdate[] {
    const list = state.updates.get(order.id) ?? [];
    state.updates.set(order.id, list);
    if (
      (order.status === 'delivered' || order.status === 'completed') &&
      !list.some((u) => u.milestone === SHIPMENT_RULES.finalMilestone)
    )
      list.push(newUpdate(SHIPMENT_RULES.finalMilestone, null, true, null));
    return list;
  }
  const documentsOf = (order: FakeOrder) => state.documents.get(order.id) ?? [];

  function newUpdate(
    milestone: string,
    note: string | null,
    visibleToClient: boolean,
    file: File | null,
    at = new Date().toISOString(),
  ): StoredUpdate {
    const id = String(++state.seq.update);
    if (file) state.files.set(`u-${id}`, file.name);
    return {
      id,
      milestone,
      note,
      file: file ? { id: `u-${id}`, name: file.name } : null,
      visibleToClient,
      by: MEMBER,
      at,
    };
  }

  function route(order: FakeOrder): ShipmentSummary['route'] {
    const o = order.order as {
      service: string;
      shipment?: { origin?: { country?: string }; destination?: { country?: string } };
    };
    const place = (code?: string) => (code ? (PLACES[code] ?? null) : null);
    if (o.service === 'china') return { from: PLACES.CN!, to: null };
    if (o.service === 'domestic') return { from: null, to: null };
    return {
      from: place(o.shipment?.origin?.country),
      to: place(o.shipment?.destination?.country),
    };
  }

  const positionOf = (category: ServiceCategory, code: string) =>
    milestonesFor(category).find((m) => m.code === code)?.position ?? 0;

  function summary(order: FakeOrder): ShipmentSummary {
    const category = categoryOf(order.order);
    const updates = updatesOf(order);
    const last = [...updates].sort(
      (a, b) => positionOf(category, b.milestone) - positionOf(category, a.milestone),
    )[0];
    const lastUpdateAt = updates.length
      ? updates.map((u) => u.at).sort((a, b) => b.localeCompare(a))[0]!
      : null;
    return {
      orderId: order.id,
      category,
      service: order.order.service,
      status: order.status,
      clientName: splitClientData(order.order).client.name,
      route: route(order),
      agreedTotal: acceptedOffer(order)!.total,
      acceptedAt: acceptedAt(order),
      currentMilestone: last?.milestone ?? null,
      lastUpdateAt,
      needsUpdate:
        order.status === 'in_progress' &&
        Date.now() - Date.parse(lastUpdateAt ?? acceptedAt(order)) >=
          SHIPMENT_RULES.staleDays * DAY,
    };
  }

  /** The same view as the base fake's offers (GET /offers). */
  function offerView(offer: FakeOffer, order: FakeOrder): CompanyOffer {
    return {
      id: offer.id,
      orderId: offer.orderId,
      category: categoryOf(order.order),
      template: offer.template,
      status: offer.status,
      orderStatus: order.status,
      details: offer.details,
      total: offer.total,
      createdAt: offer.createdAt,
      updatedAt: offer.editedAt ?? offer.createdAt,
      decidedAt: offer.decidedAt,
      rejectionReason: offer.rejectionReason,
      validUntil: offer.validUntil,
      terms: offer.terms,
      submittedBy: MEMBER,
      withdrawalReason: offer.withdrawalReason,
      orderOpen: isOrderOpen(order.status),
    };
  }

  function details(order: FakeOrder): ShipmentDetails {
    const { order: companyOrder, client } = splitClientData(order.order);
    return {
      ...summary(order),
      client,
      order: companyOrder,
      attachments: order.attachments.map((a, i) => ({ id: `a-${i + 1}`, ...a })),
      offer: offerView(acceptedOffer(order)!, order),
      trackingReference: state.tracking.get(order.id) ?? null,
      milestones: milestonesFor(categoryOf(order.order)),
      updates: [...updatesOf(order)].sort((a, b) => a.at.localeCompare(b.at)),
      documents: documentsOf(order),
    };
  }

  // ── seed: the in-progress fixture shipment has one old shared update ───────────────────

  for (const order of shipments()) {
    if (order.status !== 'in_progress') continue;
    const first = milestonesFor(categoryOf(order.order))[0]!;
    state.updates.set(order.id, [
      newUpdate(
        first.code,
        'Purchase confirmed with the supplier.',
        true,
        null,
        iso(now - 5 * DAY),
      ),
    ]);
  }

  // ── routes ─────────────────────────────────────────────────────────────────────────────

  const handlers: RequestHandler[] = [
    http.get('*/rest/v1/shipment_milestones', () => HttpResponse.json(milestoneRows())),

    http.get(
      api('/shipments'),
      companyRoute(role, 'work', (_ctx, request) => {
        const params = Object.fromEntries(new URL(request.url).searchParams);
        const query = shipmentListQuerySchema.safeParse(params);
        if (!query.success) return fail(400, 'VALIDATION_ERROR');
        const { tab, q, from, to } = query.data;
        const all = shipments();
        const counts = Object.fromEntries(
          SHIPMENT_TABS.map((t) => [t, 0]),
        ) as ShipmentList['counts'];
        for (const order of all) counts[tabOf(order)!]++;
        const needle = q?.toLowerCase();
        const items = all
          .filter((order) => {
            const at = cairoDate(acceptedAt(order));
            return (
              tabOf(order) === tab &&
              (!needle ||
                order.id.toLowerCase().includes(needle) ||
                splitClientData(order.order).client.name.toLowerCase().includes(needle)) &&
              (!from || at >= from) &&
              (!to || at <= to)
            );
          })
          .map(summary);
        return ok({ items, counts } satisfies ShipmentList);
      }),
    ),

    http.get(
      api('/shipments/:id'),
      companyRoute(role, 'work', (_ctx, _request, { id }) => {
        const order = shipmentOf(id!);
        return order ? ok(details(order)) : fail(404, 'NOT_FOUND');
      }),
    ),

    http.post(
      api('/shipments/:id/updates'),
      companyRoute(role, 'work', async (_ctx, request, { id }) => {
        const { field, file } = await formOf(request);
        const input = shipmentUpdateSchema.safeParse({
          milestone: field('milestone'),
          note: field('note'),
          visibleToClient: field('visibleToClient'),
          trackingReference: field('trackingReference'),
        });
        if (!input.success) return fail(400, 'VALIDATION_ERROR');
        const order = shipmentOf(id!);
        if (!order) return fail(404, 'NOT_FOUND');
        if (order.status !== 'in_progress') return fail(409, 'SHIPMENT_NOT_ACTIVE');
        const category = categoryOf(order.order);
        const position = positionOf(category, input.data.milestone);
        if (!position) return fail(400, 'VALIDATION_ERROR');
        const updates = updatesOf(order);
        const last = Math.max(0, ...updates.map((u) => positionOf(category, u.milestone)));
        if (position <= last) return fail(409, 'MILESTONE_NOT_FORWARD');
        const delivered = input.data.milestone === SHIPMENT_RULES.finalMilestone;
        updates.push(
          newUpdate(
            input.data.milestone,
            input.data.note ?? null,
            input.data.visibleToClient || delivered,
            file,
          ),
        );
        if (input.data.trackingReference)
          state.tracking.set(order.id, input.data.trackingReference);
        if (delivered) order.status = 'delivered';
        return ok(details(order), 201);
      }),
    ),

    http.post(
      api('/shipments/:id/documents'),
      companyRoute(role, 'work', async (_ctx, request, { id }) => {
        const { field, file } = await formOf(request);
        const input = shipmentDocumentSchema.safeParse({
          type: field('type'),
          sharedWithClient: field('sharedWithClient'),
        });
        if (!input.success) return fail(400, 'VALIDATION_ERROR');
        if (!file) return fail(400, 'FILE_REQUIRED');
        const order = shipmentOf(id!);
        if (!order) return fail(404, 'NOT_FOUND');
        const doc: StoredDocument = {
          id: `d-${++state.seq.document}`,
          type: input.data.type,
          name: file.name,
          sizeBytes: file.size,
          sharedWithClient: input.data.sharedWithClient,
          uploadedBy: MEMBER,
          uploadedAt: new Date().toISOString(),
        };
        state.files.set(doc.id, doc.name);
        state.documents.set(order.id, [...documentsOf(order), doc]);
        return ok(doc, 201);
      }),
    ),

    http.get(
      api('/shipments/:id/files/:fileId'),
      companyRoute(role, 'work', (_ctx, _request, { id, fileId }) => {
        const order = shipmentOf(id!);
        const known =
          order &&
          (state.files.has(fileId!) || order.attachments.some((_a, i) => fileId === `a-${i + 1}`));
        return known
          ? ok({ url: `https://files.test/${id}/${fileId}`, expiresIn: 60 })
          : fail(404, 'NOT_FOUND');
      }),
    ),
  ];

  const helpers = {
    /** Order ids of our shipments per tab (newest accepted first). */
    ids(tab: ShipmentTab) {
      return shipments()
        .filter((o) => tabOf(o) === tab)
        .map((o) => o.id);
    },
    /** The full details view (what GET /shipments/:id returns). */
    details(orderId: string) {
      const order = shipmentOf(orderId);
      if (!order) throw new Error(`${orderId} is not one of our shipments`);
      return details(order);
    },
    /** A milestone update written directly (as another member, earlier). */
    addUpdate(
      orderId: string,
      milestone: string,
      { visibleToClient = true, at = Date.now() } = {},
    ) {
      const order = shipmentOf(orderId)!;
      updatesOf(order).push(newUpdate(milestone, null, visibleToClient, null, iso(at)));
    },
  };

  return { state, handlers, helpers };
}
