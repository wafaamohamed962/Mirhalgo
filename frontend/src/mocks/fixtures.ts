import type {
  Address,
  AppNotification,
  BalanceEntry,
  DeviceSession,
  LoginActivity,
  Me,
  NotificationPrefs,
  Ticket,
} from '@mirhalgo/shared';

/*
 * Realistic fixtures for the customer portal mocks (MW_002 B2). Every company, person and
 * number here is fictional. Dates are relative to "now" so the demo always looks recent.
 */

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
export const ago = (ms: number, now = Date.now()) => new Date(now - ms).toISOString();

export const me: Me = {
  id: 'cus_1',
  firstName: 'منى',
  lastName: 'عادل',
  gender: 'female',
  email: 'mona.adel@example.com',
  phone: '+201012345678',
  avatarUrl: null,
};

export const ATTEMPTS_TOTAL = 5;
export const attemptsRemaining = 3;

// ── notifications ──────────────────────────────────────────────────────────

export const notifications: AppNotification[] = [
  notification('n1', 'new_offer', 'MG-R-2026-000118', 'ord_118', 2 * HOUR, false),
  notification('n2', 'new_offer', 'MG-R-2026-000117', 'ord_117', 7 * HOUR, false),
  notification('n3', 'question_reply', 'MG-R-2026-000115', 'ord_115', DAY, false),
  notification('n4', 'order_status', 'MG-R-2026-000114', 'ord_114', 2 * DAY, true),
  notification('n5', 'security', '', '', 3 * DAY, true),
  notification('n6', 'order_status', 'MG-R-2026-000113', 'ord_113', 9 * DAY, true),
  notification('n7', 'news', '', '', 14 * DAY, true),
];

function notification(
  id: string,
  event: AppNotification['event'],
  reference: string,
  orderId: string,
  age: number,
  read: boolean,
): AppNotification {
  const link =
    event === 'security' ? '/app/account/security' : orderId ? `/app/orders/${orderId}` : '/app';
  return { id, event, params: { reference }, createdAt: ago(age), read, link };
}

export const notificationPrefs: NotificationPrefs = {
  new_offer: { inApp: true, email: true },
  order_status: { inApp: true, email: true },
  question_reply: { inApp: true, email: false },
  security: { inApp: true, email: true },
  news: { inApp: false, email: false },
};

// ── account ────────────────────────────────────────────────────────────────

export const sessions: DeviceSession[] = [
  {
    id: 's1',
    device: 'Windows PC',
    browser: 'Chrome 131',
    location: 'Cairo, EG',
    lastActive: ago(0),
    current: true,
  },
  {
    id: 's2',
    device: 'iPhone 15',
    browser: 'Safari',
    location: 'Giza, EG',
    lastActive: ago(5 * HOUR),
    current: false,
  },
  {
    id: 's3',
    device: 'Samsung Galaxy A54',
    browser: 'Chrome Mobile',
    location: 'Alexandria, EG',
    lastActive: ago(4 * DAY),
    current: false,
  },
];

export const loginActivity: LoginActivity[] = [
  {
    id: 'l1',
    at: ago(10 * 60 * 1000),
    device: 'Windows PC · Chrome',
    location: 'Cairo, EG',
    success: true,
  },
  { id: 'l2', at: ago(5 * HOUR), device: 'iPhone · Safari', location: 'Giza, EG', success: true },
  {
    id: 'l3',
    at: ago(DAY),
    device: 'Unknown device · Firefox',
    location: 'Tanta, EG',
    success: false,
  },
  {
    id: 'l4',
    at: ago(4 * DAY),
    device: 'Android · Chrome',
    location: 'Alexandria, EG',
    success: true,
  },
];

export const addresses: Address[] = [
  {
    id: 'ad_1',
    label: 'المنزل',
    governorate: 'cairo',
    city: 'مدينة نصر',
    street: '١٢ شارع عباس العقاد',
    landmark: 'بجوار سيتي ستارز',
    phone: '+201012345678',
    isDefault: true,
  },
  {
    id: 'ad_2',
    label: 'المستودع',
    governorate: 'giza',
    city: '6th of October',
    street: 'Industrial Zone 3, Block 14',
    landmark: '',
    phone: '+201112345678',
    isDefault: false,
  },
];

export const balanceHistory: BalanceEntry[] = [
  {
    id: 'b1',
    at: ago(2 * DAY),
    orderReference: 'MG-R-2026-000118',
    type: 'request',
    before: 4,
    after: 3,
    reason: 'new_request',
  },
  {
    id: 'b2',
    at: ago(6 * DAY),
    orderReference: 'MG-R-2026-000111',
    type: 'refund',
    before: 3,
    after: 4,
    reason: 'cancelled_before_offers',
  },
  {
    id: 'b3',
    at: ago(7 * DAY),
    orderReference: 'MG-R-2026-000111',
    type: 'request',
    before: 4,
    after: 3,
    reason: 'new_request',
  },
  {
    id: 'b4',
    at: ago(60 * DAY),
    orderReference: null,
    type: 'bonus',
    before: 0,
    after: 5,
    reason: 'welcome',
  },
];

// ── support ────────────────────────────────────────────────────────────────

export const tickets: Ticket[] = [
  {
    id: 'tk_21',
    reference: 'TK-000021',
    subject: 'استفسار عن موعد وصول الشحنة',
    category: 'order',
    status: 'in_progress',
    orderReference: 'MG-R-2026-000114',
    updatedAt: ago(5 * HOUR),
    messages: [
      {
        id: 'm1',
        from: 'customer',
        body: 'تأخرت الشحنة يومين عن الموعد، هل يمكنني معرفة السبب؟',
        at: ago(DAY),
        attachment: null,
      },
      {
        id: 'm2',
        from: 'support',
        body: 'مرحبًا منى، تواصلنا مع الشركة، والشحنة في الجمارك وسيتم الإفراج عنها خلال ٢٤ ساعة.',
        at: ago(5 * HOUR),
        attachment: null,
      },
    ],
  },
  {
    id: 'tk_17',
    reference: 'TK-000017',
    subject: 'Invoice copy for my last order',
    category: 'payment',
    status: 'resolved',
    orderReference: 'MG-R-2026-000112',
    updatedAt: ago(20 * DAY),
    messages: [
      {
        id: 'm3',
        from: 'customer',
        body: 'Could you send me the invoice for this order?',
        at: ago(22 * DAY),
        attachment: null,
      },
      {
        id: 'm4',
        from: 'support',
        body: 'Sure, we emailed it to you. Anything else?',
        at: ago(20 * DAY),
        attachment: { name: 'invoice-112.pdf', size: 184_000 },
      },
    ],
  },
];
