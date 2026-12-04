import {
  cairoToday,
  collectAttachments,
  deriveOrderValues,
  orderSchema,
  type Order,
} from '@mirhalgo/shared';
import { toRows } from '../src/services/orderRows.js';
import type { createFakeDb } from './fakeDb.js';

/* Orders and users for the MW_005 API tests, stored the way submit_order() stores them. */

export const CUSTOMER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'client@example.com',
  role: 'customer',
};
export const OTHER_CUSTOMER = {
  id: '22222222-2222-4222-8222-222222222222',
  email: 'other@example.com',
  role: 'customer',
};
export const WINNER = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  email: 'winner@example.com',
  role: 'company',
};
export const RIVAL = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  email: 'rival@example.com',
  role: 'company',
};
export const OUTSIDER = {
  id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  email: 'outsider@example.com',
  role: 'company',
};

const tomorrow = () => {
  const d = new Date(`${cairoToday()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

/** Air, door to door: a name, phone, business name and two street addresses to hide. */
export const airOrder = (): Order =>
  orderSchema.parse({
    service: 'international',
    formVersion: 'international@1',
    contact: {
      fullName: 'Wafaa Mohamed',
      phone: '+201012345678',
      whatsappSameAsPhone: true,
      clientType: 'company',
      businessName: 'Nile Imports',
    },
    operation: { operationType: 'export', serviceScope: 'shipping' },
    shipment: {
      mode: 'air',
      origin: { country: 'EG', airport: { any: true } },
      destination: { country: 'SA', airport: { id: 'JED' } },
      airService: 'door_door',
      pickupAddress: '12 Abbas El Akkad, Nasr City',
      deliveryAddress: 'Al Hamra District, Jeddah',
      cargo: {
        kind: 'loose',
        description: 'Spare parts',
        inputMethod: 'manual',
        items: [
          {
            description: 'Filters',
            weight: { value: 120, unit: 'kg' },
            cartons: 10,
            dimensions: { length: 50, width: 40, height: 30 },
            hazardous: false,
          },
        ],
      },
    },
    services: { availableDocuments: [], executionDocuments: 'client' },
    readyDate: tomorrow(),
    confirmAccuracy: true,
  });

export const CLIENT_SECRETS = [
  'Wafaa Mohamed',
  '+201012345678',
  'Nile Imports',
  'Abbas El Akkad',
  'Al Hamra District',
];

type Fake = ReturnType<typeof createFakeDb>;

/** Stores an order like submit_order() + match_order() would. */
export function seedOrder(
  fake: Fake,
  {
    id,
    reference,
    customerId = CUSTOMER.id,
    status = 'offers_received',
    order = airOrder(),
    acceptedOfferId = null,
    submittedAt = '2026-11-30T10:00:00.000Z',
  }: {
    id: string;
    reference: string;
    customerId?: string;
    status?: string;
    order?: Order;
    acceptedOfferId?: string | null;
    submittedAt?: string;
  },
) {
  const { p_order } = toRows(order, deriveOrderValues(order), collectAttachments(order));
  const rows = p_order as Record<string, unknown> & {
    order: Record<string, unknown>;
    shipment?: Record<string, unknown>;
    cargo_items?: Array<Record<string, unknown>>;
  };
  (fake.tables.orders ??= []).push({
    ...rows.order,
    id,
    reference,
    customer_id: customerId,
    status,
    category: 'air',
    submitted_at: submittedAt,
    updated_at: submittedAt,
    accepted_offer_id: acceptedOfferId,
    accepted_at: acceptedOfferId ? submittedAt : null,
    delivered_at: null,
    completed_at: null,
    completion_mode: null,
    cancelled_at: null,
    cancel_reason: null,
    agreed_foreign_minor: null,
    agreed_foreign_currency: null,
    agreed_egp_minor: null,
    payment_status: 'not_required',
    tracking_reference: null,
  });
  if (rows.shipment) (fake.tables.order_shipments ??= []).push({ ...rows.shipment, order_id: id });
  (rows.cargo_items ?? []).forEach((item, i) =>
    (fake.tables.order_cargo_items ??= []).push({ ...item, id: i + 1, order_id: id }),
  );
}

export function seedOffer(
  fake: Fake,
  offer: { id: string; orderId: string; companyId: string; status?: string; egp?: number } & Record<
    string,
    unknown
  >,
) {
  const { id, orderId, companyId, status = 'submitted', egp = 5000, ...rest } = offer;
  (fake.tables.offers ??= []).push({
    id,
    order_id: orderId,
    company_id: companyId,
    template: 'air',
    details: { transitDays: 4 },
    foreign_amount_minor: null,
    foreign_currency: null,
    egp_amount_minor: egp * 100,
    status,
    valid_until: '2030-01-01',
    terms: {},
    submitted_by: companyId,
    updated_by: null,
    withdrawn_at: null,
    withdrawal_reason: null,
    rejection_reason: null,
    submitted_at: '2026-11-30T11:00:00.000Z',
    updated_at: '2026-11-30T11:00:00.000Z',
    edited_at: null,
    decided_at: status === 'submitted' ? null : '2026-11-30T12:00:00.000Z',
    client_seen_at: null,
    ...rest,
  });
}

/** An approved company with its profile (GET /company/me, the approval check). */
export function seedCompany(fake: Fake, company: { id: string; email: string }, approved = true) {
  (fake.tables.companies ??= []).push({
    id: company.id,
    legal_name: `Legal ${company.email}`,
    activities: ['international'],
    offer_submission: 'allowed',
    suspension_reason: null,
    whatsapp: '+201100000000',
    display_name: null,
    hide_offers: false,
    contact_email: company.email,
    contact_phone: '+201100000001',
    deactivated_at: null,
  });
  (fake.tables.profiles ??= []).push({
    id: company.id,
    email: company.email,
    phone: '+201100000001',
    first_name: 'Omar',
    last_name: 'Adel',
  });
  (fake.tables.company_services ??= []).push({
    company_id: company.id,
    international_scope: 'both',
  });
  (fake.tables.company_applications ??= []).push({
    company_id: company.id,
    status: approved ? 'approved' : 'pending_review',
  });
}
