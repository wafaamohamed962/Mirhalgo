import { http, HttpResponse, type RequestHandler } from 'msw';
import {
  COMPANY_PREFERENCE_TYPES,
  TEAM_RULES,
  billingProfileSchema,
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
import { companyRoute, fail, ok } from './fakeKit';
import { SELF_ID } from './fixtures';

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
  ];

  const helpers = {
    WRONG_PASSWORD,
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
