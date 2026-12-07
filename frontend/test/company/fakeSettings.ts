import { http, HttpResponse, type RequestHandler } from 'msw';
import {
  COMPANY_PREFERENCE_TYPES,
  SERVICE_ACTIVITIES,
  SETTINGS_LIMITS,
  TEAM_RULES,
  accountNameSchema,
  billingProfileSchema,
  cairoDatePlus,
  cairoToday,
  changePasswordSchema,
  companyServicesStepSchema,
  documentUploadSchema,
  emailChangeSchema,
  emailChangeVerifySchema,
  phoneChangeSchema,
  preferencesUpdateSchema,
  type AccountSettings,
  type CompanyDocumentItem,
  type CompanyServicesData,
  type CompanyServicesSettings,
  type LoginRecord,
  type ServiceActivity,
  type SessionInfo,
  companyContactSettingsSchema,
  companyProfileSchema,
  deactivateCompanySchema,
  inviteMemberSchema,
  notificationPreferencesSchema,
  offerPrivacySchema,
  transferOwnershipSchema,
  updateMemberSchema,
  type BillingProfile,
  type CompanyContactSettings,
  type CompanyInvitation,
  type CompanyMember,
  type CompanyProfileSettings,
  type Invoice,
  type NotificationPreferences,
  type TeamOverview,
} from '@mirhalgo/shared';
import type { z } from 'zod';
import { referenceResponse } from '../referenceFixtures';
import type { FakeCompanyApi } from './fakeCompanyApi';
import { companyRoute, fail, formOf, ok } from './fakeKit';
import { SELF_ID } from './fixtures';

/** A stored document row (the API computes "expired" / "expiring soon" from the date). */
type DocumentRow = Omit<CompanyDocumentItem, 'status'> & {
  status: 'approved' | 'pending_review' | 'superseded' | 'rejected';
};

/** The demo verification code of an email change (the real one is emailed). */
export const EMAIL_CODE = '123456';
/** A phone number that belongs to another account. */
export const TAKEN_PHONE = '+201011112222';
const THIS_SESSION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_SESSION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/*
 * Test-only stand-in for the REAL company API: settings (MW_006 §8) and team (§3).
 * Uses fakeKit.ts (companyRoute = membership + permission check, ok / fail).
 *
 * Mirrors backend/src/routes/company.ts + services/companySettings.ts, team.ts,
 * notifications.ts and the SQL functions:
 * - reads with `work` (any member); profile / contact saves need `profile`, privacy `privacy`,
 *   team `team`, billing `billing`, deactivation `deactivate`; notification preferences are
 *   the member's own (no permission);
 * - team: invite (an email with an account → 409 EMAIL_ALREADY_REGISTERED, a pending one →
 *   409 INVITATION_PENDING, members + invitations ≥ max → 409 MEMBER_LIMIT_REACHED), resend,
 *   revoke; change role / status or remove another member (yourself → 403, the owner → 409
 *   OWNER_REQUIRED); transfer to an active Manager with the password (else 409
 *   MEMBER_NOT_ACTIVE), the old owner becomes a Manager;
 * - the password "wrong" → 400 INVALID_CREDENTIALS (Supabase sign-in in the real API);
 * - deactivation: the company name must match (400 CONFIRMATION_MISMATCH), refused while a
 *   shipment is active (409 ACTIVE_SHIPMENTS_EXIST).
 * Reference lists (regions of the profile form) come from test/referenceFixtures.ts.
 */

/** Other members (user ids are UUIDs, like the real ones). */
export const MEMBER_IDS = {
  laila: '11111111-1111-4111-8111-111111111111',
  youssef: '22222222-2222-4222-8222-222222222222',
  nour: '33333333-3333-4333-8333-333333333333',
} as const;

const WRONG_PASSWORD = 'wrong';
const DAY = 86_400_000;
/** Accounts that already exist on the platform (cannot be invited). */
const REGISTERED = ['client@example.com'];

export function createSettingsFake(base: FakeCompanyApi, now = Date.now()) {
  const iso = (ago: number) => new Date(now - ago).toISOString();
  const member = (
    id: string,
    firstName: string,
    lastName: string,
    role: CompanyMember['role'],
    extra: Partial<CompanyMember> = {},
  ): CompanyMember => ({
    id,
    firstName,
    lastName,
    email: `${firstName.toLowerCase()}@golden-carrier.test`,
    phone: '+201000000002',
    role,
    status: 'active',
    joinedAt: iso(90 * DAY),
    invitedBy: role === 'owner' ? null : 'Omar Adel',
    lastLoginAt: iso(DAY),
    ...extra,
  });

  const state = {
    profile: {
      displayName: 'Golden Carrier',
      aboutAr: null,
      aboutEn: 'International freight and customs clearance.',
      yearsInBusiness: 12,
      fleetSize: 40,
      website: 'https://golden-carrier.test',
      socialLinks: {},
      representativeName: 'Omar Adel',
      representativeTitle: 'General manager',
      region: 'EG-C',
      city: 'Nasr City',
      street: '12 Makram Ebeid St.',
      legal: {
        legalName: 'Golden Carrier for Shipping',
        country: 'EG',
        commercialRegisterNumber: '9990000001',
        taxNumber: '999000001',
      },
      logoUrl: null,
    } as CompanyProfileSettings,
    contact: {
      contactEmail: 'demo.company@mirhalgo.com',
      contactPhone: '+201000000001',
      whatsapp: null,
      operationsEmail: null,
    } as CompanyContactSettings,
    preferences: {
      events: Object.fromEntries(
        COMPANY_PREFERENCE_TYPES.map((type) => [type, { inApp: true, email: true }]),
      ),
      dailySummary: false,
    } as NotificationPreferences,
    members: [
      // the logged-in member (the base fake's account id) is the owner
      member('company-a', 'Omar', 'Adel', 'owner', { invitedBy: null }),
      member(MEMBER_IDS.laila, 'Laila', 'Hassan', 'manager'),
      member(MEMBER_IDS.youssef, 'Youssef', 'Ali', 'agent'),
      member(MEMBER_IDS.nour, 'Nour', 'Said', 'agent', { status: 'deactivated' }),
    ],
    invitations: [
      {
        id: 'inv-1',
        email: 'hana@golden-carrier.test',
        firstName: 'Hana',
        lastName: 'Saleh',
        role: 'agent',
        status: 'pending',
        createdAt: iso(2 * DAY),
        expiresAt: new Date(now + 5 * DAY).toISOString(),
        invitedBy: 'Omar Adel',
      },
    ] as CompanyInvitation[],
    maxMembers: TEAM_RULES.maxMembers as number,
    /** Invitation emails sent (invite + resend), in order. */
    sentInvitations: [] as string[],
    billing: null as BillingProfile | null,
    invoices: [] as Invoice[],
    deactivated: false,
    services: {
      country: 'EG',
      services: {
        activities: ['international', 'domestic'],
        international: { modes: ['sea', 'air'], scope: 'both', countries: [], regions: [] },
        domestic: { allRegions: true, regions: [], vehicleTypes: ['box_truck'] },
      },
      pending: null,
    } as CompanyServicesSettings,
    documents: [
      {
        id: 'doc-cr-1',
        type: 'commercial_register',
        name: 'commercial-register.pdf',
        uploadedAt: iso(300 * DAY),
        expiresAt: cairoDatePlus(200),
        status: 'approved',
        version: 1,
      },
      {
        id: 'doc-tax-1',
        type: 'tax_card',
        name: 'tax-card.pdf',
        uploadedAt: iso(300 * DAY),
        // within the 30-day reminder window: "Expiring soon"
        expiresAt: cairoDatePlus(20),
        status: 'approved',
        version: 1,
      },
    ] as DocumentRow[],
    account: {
      firstName: 'Omar',
      lastName: 'Adel',
      email: 'demo.company@mirhalgo.com',
      phone: '+201000000001',
      pendingEmail: null,
    } as AccountSettings,
    password: 'Secret123!',
    emailCodeAttempts: 0,
    sessions: [
      {
        id: THIS_SESSION,
        device: 'Windows',
        browser: 'Chrome',
        ip: '197.45.10.1',
        createdAt: iso(2 * DAY),
        lastActiveAt: iso(0),
        current: true,
      },
      {
        id: OTHER_SESSION,
        device: 'iPhone',
        browser: 'Safari',
        ip: '41.33.20.7',
        createdAt: iso(5 * DAY),
        lastActiveAt: iso(DAY),
        current: false,
      },
    ] as SessionInfo[],
    logins: [
      {
        id: 'login-2',
        at: iso(DAY),
        ip: '41.33.20.7',
        device: 'iPhone',
        browser: 'Safari',
        success: false,
      },
      {
        id: 'login-1',
        at: iso(2 * DAY),
        ip: '197.45.10.1',
        device: 'Windows',
        browser: 'Chrome',
        success: true,
      },
    ] as LoginRecord[],
    seq: 1,
  };

  const SELF = 'company-a';
  const role = () => base.state.role;
  const route = (permission: Parameters<typeof companyRoute>[1]) =>
    ((handler: Parameters<typeof companyRoute>[2]) =>
      companyRoute(role, permission, handler)) satisfies (
      h: Parameters<typeof companyRoute>[2],
    ) => ReturnType<typeof companyRoute>;
  const work = route('work');

  async function parse<S extends z.ZodTypeAny>(request: Request, schema: S) {
    const result = schema.safeParse(await request.json().catch(() => undefined));
    return result.success ? (result.data as z.output<S>) : null;
  }

  const team = (): TeamOverview => ({
    members: state.members,
    invitations: state.invitations.filter((i) => i.status === 'pending'),
    maxMembers: state.maxMembers,
  });

  /** Another member of the company (never yourself, never the owner), like `otherMember`. */
  const other = (id: string) => {
    if (id === SELF) return { error: fail(403, 'FORBIDDEN') };
    const found = state.members.find((m) => m.id === id);
    if (!found) return { error: fail(404, 'NOT_FOUND') };
    if (found.role === 'owner') return { error: fail(409, 'OWNER_REQUIRED') };
    return { member: found };
  };

  /** Like `documentStatus` + `listDocuments`: current, waiting for review, history. */
  const documents = () => {
    const today = cairoToday();
    const soon = cairoDatePlus(SETTINGS_LIMITS.expiringSoonDays);
    const view = (d: DocumentRow): CompanyDocumentItem => ({
      ...d,
      status:
        d.status !== 'approved'
          ? d.status
          : d.expiresAt && d.expiresAt < today
            ? 'expired'
            : d.expiresAt && d.expiresAt <= soon
              ? 'expiring_soon'
              : 'approved',
    });
    const newest = [...state.documents].sort((a, b) => b.version - a.version);
    return {
      current: newest.filter((d) => d.status === 'approved').map(view),
      pending: newest.filter((d) => d.status === 'pending_review').map(view),
      history: newest.filter((d) => d.status === 'superseded' || d.status === 'rejected').map(view),
    };
  };

  const activeShipments = () =>
    base.state.offers.some(
      (o) =>
        o.companyId === SELF_ID &&
        o.status === 'accepted' &&
        ['in_progress', 'delivered'].includes(
          base.state.orders.find((order) => order.id === o.orderId)?.status ?? '',
        ),
    );

  const handlers: RequestHandler[] = [
    http.get('*/api/reference/:list', ({ params, request }) =>
      HttpResponse.json({
        ok: true,
        data: referenceResponse(String(params.list), new URL(request.url).searchParams) ?? [],
      }),
    ),

    // ── profile + contact + privacy (§8.1, §8.5, §8.7) ──────────────────────────────────
    http.get(
      '*/api/company/profile',
      work(() => ok(state.profile)),
    ),
    http.patch(
      '*/api/company/profile',
      route('profile')(async (_ctx, request) => {
        const input = await parse(request, companyProfileSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        state.profile = { ...state.profile, ...input };
        return ok(state.profile);
      }),
    ),
    http.get(
      '*/api/company/settings/contact',
      work(() => ok(state.contact)),
    ),
    http.patch(
      '*/api/company/settings/contact',
      route('profile')(async (_ctx, request) => {
        const input = await parse(request, companyContactSettingsSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        state.contact = {
          contactEmail: input.contactEmail,
          contactPhone: input.contactPhone,
          whatsapp: input.whatsapp ?? null,
          operationsEmail: input.operationsEmail ?? null,
        };
        return ok(state.contact);
      }),
    ),
    http.patch(
      '*/api/company/settings/privacy',
      route('privacy')(async (_ctx, request) => {
        const input = await parse(request, offerPrivacySchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        base.state.hideOffers = input.hideOffers;
        return ok({ hideOffers: input.hideOffers });
      }),
    ),

    // ── notification preferences (§8.8, the member's own) ───────────────────────────────
    http.get(
      '*/api/company/settings/notifications',
      work(() => ok(state.preferences)),
    ),
    http.patch(
      '*/api/company/settings/notifications',
      work(async (_ctx, request) => {
        const input = await parse(request, notificationPreferencesSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        state.preferences = {
          events: { ...state.preferences.events, ...input.events },
          dailySummary: input.dailySummary ?? state.preferences.dailySummary,
        };
        return ok(state.preferences);
      }),
    ),

    // ── team (§3, Owner only) ────────────────────────────────────────────────────────────
    http.get(
      '*/api/company/team',
      route('team')(() => ok(team())),
    ),
    http.post(
      '*/api/company/team/invitations',
      route('team')(async (_ctx, request) => {
        const input = await parse(request, inviteMemberSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        const email = input.email.toLowerCase();
        if (REGISTERED.includes(email) || state.members.some((m) => m.email === email))
          return fail(409, 'EMAIL_ALREADY_REGISTERED');
        if (state.invitations.some((i) => i.status === 'pending' && i.email === email))
          return fail(409, 'INVITATION_PENDING');
        if (team().members.length + team().invitations.length >= state.maxMembers)
          return fail(409, 'MEMBER_LIMIT_REACHED');
        state.invitations.unshift({
          id: `inv-${++state.seq}`,
          email,
          firstName: input.firstName,
          lastName: input.lastName,
          role: input.role,
          status: 'pending',
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + TEAM_RULES.invitationDays * DAY).toISOString(),
          invitedBy: 'Omar Adel',
        });
        state.sentInvitations.push(email);
        return ok(team(), 201);
      }),
    ),
    http.post(
      '*/api/company/team/invitations/:id/resend',
      route('team')((_ctx, _request, { id }) => {
        const invitation = state.invitations.find((i) => i.id === id && i.status === 'pending');
        if (!invitation) return fail(404, 'NOT_FOUND');
        invitation.expiresAt = new Date(Date.now() + TEAM_RULES.invitationDays * DAY).toISOString();
        state.sentInvitations.push(invitation.email);
        return ok(team());
      }),
    ),
    http.delete(
      '*/api/company/team/invitations/:id',
      route('team')((_ctx, _request, { id }) => {
        const invitation = state.invitations.find((i) => i.id === id);
        if (invitation) invitation.status = 'revoked';
        return ok(team());
      }),
    ),
    http.post(
      '*/api/company/team/transfer-ownership',
      route('team')(async (_ctx, request) => {
        const input = await parse(request, transferOwnershipSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        if (input.password === WRONG_PASSWORD) return fail(400, 'INVALID_CREDENTIALS');
        const target = state.members.find((m) => m.id === input.memberId);
        if (!target) return fail(404, 'NOT_FOUND');
        if (target.role !== 'manager' || target.status !== 'active')
          return fail(409, 'MEMBER_NOT_ACTIVE');
        target.role = 'owner';
        state.members.find((m) => m.id === SELF)!.role = 'manager';
        base.state.role = 'manager';
        return ok({ ok: true });
      }),
    ),
    http.patch(
      '*/api/company/team/:memberId',
      route('team')(async (_ctx, request, { memberId }) => {
        const input = await parse(request, updateMemberSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        const target = other(memberId!);
        if ('error' in target) return target.error;
        if (input.role) target.member.role = input.role;
        if (input.status) target.member.status = input.status;
        return ok(team());
      }),
    ),
    http.delete(
      '*/api/company/team/:memberId',
      route('team')((_ctx, _request, { memberId }) => {
        const target = other(memberId!);
        if ('error' in target) return target.error;
        state.members = state.members.filter((m) => m !== target.member);
        return ok(team());
      }),
    ),

    // ── billing + danger zone (§8.11, §8.12, Owner only) ────────────────────────────────
    http.get(
      '*/api/company/billing/profile',
      route('billing')(() => ok(state.billing)),
    ),
    http.patch(
      '*/api/company/billing/profile',
      route('billing')(async (_ctx, request) => {
        const input = await parse(request, billingProfileSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        state.billing = { ...input, updatedAt: new Date().toISOString() };
        return ok(state.billing);
      }),
    ),
    http.get(
      '*/api/company/billing/invoices',
      route('billing')(() => ok(state.invoices)),
    ),
    http.post(
      '*/api/company/account/deactivate',
      route('deactivate')(async (_ctx, request) => {
        const input = await parse(request, deactivateCompanySchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        if (input.password === WRONG_PASSWORD) return fail(400, 'INVALID_CREDENTIALS');
        const names = [state.profile.legal.legalName, state.profile.displayName].map((n) =>
          n.trim().toLowerCase(),
        );
        if (!names.includes(input.companyName.trim().toLowerCase()))
          return fail(400, 'CONFIRMATION_MISMATCH');
        if (activeShipments()) return fail(409, 'ACTIVE_SHIPMENTS_EXIST');
        state.deactivated = true;
        return ok({ ok: true });
      }),
    ),

    // ── services & coverage (§8.2, like updateServices) ─────────────────────────────────
    http.get(
      '*/api/company/services',
      work(() => ok(state.services)),
    ),
    http.patch(
      '*/api/company/services',
      route('profile')(async (_ctx, request) => {
        const raw = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const parsed = companyServicesStepSchema.safeParse({
          ...raw,
          country: state.services.country,
        });
        if (!parsed.success) return fail(400, 'VALIDATION_ERROR');
        const { activities, international, domestic, china } = parsed.data;
        const wanted = { activities, international, domestic, china };
        for (const key of SERVICE_ACTIVITIES) if (!wanted[key]) delete wanted[key];
        const isService = (a: string): a is ServiceActivity =>
          (SERVICE_ACTIVITIES as readonly string[]).includes(a);
        if (!wanted.activities.some(isService)) return fail(400, 'ACTIVITY_REQUIRED');
        const added = wanted.activities.filter(
          (a): a is ServiceActivity =>
            isService(a) && !state.services.services.activities.includes(a),
        );
        // what applies now: the wanted services without the new activities
        const now = {
          ...wanted,
          activities: wanted.activities.filter((a) => !added.includes(a as ServiceActivity)),
        } as CompanyServicesData;
        for (const a of added) delete now[a];
        if (!now.activities.some(isService)) return fail(400, 'ACTIVITY_REQUIRED');
        if (added.length && state.services.pending) return fail(409, 'SERVICE_CHANGE_PENDING');
        state.services.services = now;
        if (added.length)
          state.services.pending = {
            id: `change-${++state.seq}`,
            status: 'pending',
            addedActivities: added,
            createdAt: new Date().toISOString(),
            decidedAt: null,
            services: wanted as CompanyServicesData,
          };
        return ok(state.services);
      }),
    ),

    // ── documents (§8.3, like listDocuments / uploadDocument) ───────────────────────────
    http.get(
      '*/api/company/documents',
      work(() => ok(documents())),
    ),
    http.post(
      '*/api/company/documents',
      route('profile')(async (_ctx, request) => {
        const { field, file } = await formOf(request);
        if (!file) return fail(400, 'FILE_REQUIRED');
        const parsed = documentUploadSchema.safeParse({
          type: field('type'),
          expiresAt: field('expiresAt'),
        });
        if (!parsed.success) return fail(400, 'VALIDATION_ERROR');
        const { type, expiresAt } = parsed.data;
        if (expiresAt && expiresAt < cairoToday()) return fail(400, 'VALIDATION_ERROR');
        if (!['application/pdf', 'image/jpeg', 'image/png'].includes(file.type))
          return fail(400, 'FILE_TYPE_NOT_ALLOWED');
        if (file.size > SETTINGS_LIMITS.documentMaxBytes) return fail(413, 'FILE_TOO_LARGE');
        const sameType = state.documents.filter((d) => d.type === type);
        // a newer replacement takes the place of an older one still waiting
        for (const d of sameType) if (d.status === 'pending_review') d.status = 'superseded';
        state.documents.push({
          id: `doc-${++state.seq}`,
          type,
          name: file.name,
          uploadedAt: new Date().toISOString(),
          expiresAt: expiresAt ?? null,
          status: 'pending_review',
          version: Math.max(0, ...sameType.map((d) => d.version)) + 1,
        });
        return ok(documents(), 201);
      }),
    ),
    http.get(
      '*/api/company/documents/:id/url',
      work((_ctx, _request, { id }) => {
        const doc = state.documents.find((d) => d.id === id);
        if (!doc) return fail(404, 'NOT_FOUND');
        return ok({ url: `https://files.test/${doc.name}`, expiresIn: 300 });
      }),
    ),

    // ── account & login of the current member (§8.4, everyone; like account.ts) ─────────
    http.get(
      '*/api/company/account',
      work(() => ok(state.account)),
    ),
    http.patch(
      '*/api/company/account',
      work(async (_ctx, request) => {
        const input = await parse(request, accountNameSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        Object.assign(state.account, input);
        return ok(state.account);
      }),
    ),
    http.patch(
      '*/api/company/account/phone',
      work(async (_ctx, request) => {
        const input = await parse(request, phoneChangeSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        if (input.currentPassword !== state.password) return fail(400, 'INVALID_CREDENTIALS');
        if (input.phone === TAKEN_PHONE) return fail(409, 'PHONE_ALREADY_REGISTERED');
        state.account.phone = input.phone;
        return ok(state.account);
      }),
    ),
    http.post(
      '*/api/company/account/email-change',
      work(async (_ctx, request) => {
        const input = await parse(request, emailChangeSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        if (input.currentPassword !== state.password) return fail(400, 'INVALID_CREDENTIALS');
        if (input.email === state.account.email) return fail(400, 'VALIDATION_ERROR');
        if (REGISTERED.includes(input.email)) return fail(409, 'EMAIL_ALREADY_REGISTERED');
        state.account.pendingEmail = input.email;
        state.emailCodeAttempts = 0;
        return ok(state.account);
      }),
    ),
    http.post(
      '*/api/company/account/email-change/verify',
      work(async (_ctx, request) => {
        const input = await parse(request, emailChangeVerifySchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        if (!state.account.pendingEmail) return fail(400, 'OTP_EXPIRED');
        if (state.emailCodeAttempts >= 5) return fail(400, 'OTP_TOO_MANY_ATTEMPTS');
        if (input.code !== EMAIL_CODE) {
          state.emailCodeAttempts++;
          return fail(400, 'OTP_INVALID');
        }
        state.account = { ...state.account, email: state.account.pendingEmail, pendingEmail: null };
        return ok(state.account);
      }),
    ),
    http.post(
      '*/api/company/account/password',
      work(async (_ctx, request) => {
        const input = await parse(request, changePasswordSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        if (input.currentPassword !== state.password) return fail(400, 'INVALID_CREDENTIALS');
        state.password = input.password;
        // every OTHER session is signed out
        state.sessions = state.sessions.filter((s) => s.current);
        return ok({ ok: true });
      }),
    ),
    http.get(
      '*/api/company/account/sessions',
      work(() => ok(state.sessions)),
    ),
    http.delete(
      '*/api/company/account/sessions/:id',
      work((_ctx, _request, { id }) => {
        const session = state.sessions.find((s) => s.id === id);
        if (!session) return fail(404, 'NOT_FOUND');
        state.sessions = state.sessions.filter((s) => s !== session);
        return ok({ ok: true });
      }),
    ),
    http.delete(
      '*/api/company/account/sessions',
      work(() => {
        const revoked = state.sessions.filter((s) => !s.current).length;
        state.sessions = state.sessions.filter((s) => s.current);
        return ok({ revoked });
      }),
    ),
    http.get(
      '*/api/company/account/logins',
      work(() => ok(state.logins)),
    ),

    // ── preferences + quick replies (§8.10; GET: the base fake) ─────────────────────────
    http.patch(
      '*/api/company/settings/preferences',
      work(async (_ctx, request) => {
        const input = await parse(request, preferencesUpdateSchema);
        if (!input) return fail(400, 'VALIDATION_ERROR');
        base.state.preferences = input.preferences;
        // quick replies are shared by the company team, in the given order
        base.state.quickReplies = input.quickReplies.map((r, i) => ({ id: `qr-${i + 1}`, ...r }));
        return ok({ preferences: base.state.preferences, quickReplies: base.state.quickReplies });
      }),
    ),
  ];

  const helpers = {
    WRONG_PASSWORD,
    /** The admin's `approve-change`: the pending new activities start to apply. */
    approveServiceChange() {
      const pending = state.services.pending;
      if (!pending) return;
      state.services.services = pending.services;
      state.services.pending = null;
    },
    member: (id: string) => state.members.find((m) => m.id === id),
    /** Finish every active shipment of ours (so deactivation is allowed). */
    finishShipments() {
      for (const o of base.state.offers)
        if (o.companyId === SELF_ID && o.status === 'accepted') {
          const order = base.state.orders.find((x) => x.id === o.orderId);
          if (order && ['in_progress', 'delivered'].includes(order.status))
            order.status = 'completed';
        }
    },
  };

  return { state, handlers, helpers };
}
