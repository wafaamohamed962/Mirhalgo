import { z } from 'zod';
import {
  COMPANY_LIMITS,
  REGION_ID_PATTERN,
  type ChinaService,
  type ChinaSite,
  type CompanyActivity,
  type CompanyCountry,
  type InternationalMode,
  type InternationalScope,
  type ServiceActivity,
  type ServiceRegion,
  type VehicleType,
} from './company.js';
import { CURRENCY_CODES, type CurrencyCode } from './money.js';
import { OFFER_VALIDITY } from './marketplace.js';
import { ASSIGNABLE_ROLES } from './team.js';
import { GENDERS } from './schemas/auth.js';
import {
  emailSchema,
  nameSchema,
  optional,
  optionalIntSchema,
  otpCodeSchema,
  passwordSchema,
  phoneSchema,
  textSchema,
  urlSchema,
} from './schemas/fields.js';

/*
 * MW_006 §8: company settings, tab by tab. Each tab saves on its own; the same schemas
 * validate the web forms and the API.
 */

const required = () => ({ errorMap: () => ({ message: 'validation.required' }) });
const L = COMPANY_LIMITS;

export const SETTINGS_SECTIONS = [
  'profile',
  'services',
  'documents',
  'account',
  'contact',
  'team',
  'notifications',
  'privacy',
  'submission',
  'preferences',
  'billing',
  'danger',
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export const SETTINGS_LIMITS = {
  displayName: { min: 2, max: 60 },
  about: { min: 1, max: 1000 },
  quickReplyTitle: { min: 1, max: 60 },
  quickReplyText: { min: 10, max: 2000 },
  quickReplies: 20,
  logoMaxBytes: 2 * 1024 * 1024,
  documentMaxBytes: 5 * 1024 * 1024,
  /** Days before expiry when a document is "Expiring soon" (first reminder). */
  expiringSoonDays: 30,
} as const;

// ── 8.1 company profile ──────────────────────────────────────────────────────────────

export const SOCIAL_NETWORKS = ['facebook', 'instagram', 'linkedin', 'x'] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

const link = optional(urlSchema(L.websiteMax));

export const companyProfileSchema = z.object({
  displayName: textSchema(SETTINGS_LIMITS.displayName, 'validation.displayNameLength'),
  aboutAr: optional(
    textSchema(SETTINGS_LIMITS.about, 'validation.aboutLength', { multiline: true }),
  ),
  aboutEn: optional(
    textSchema(SETTINGS_LIMITS.about, 'validation.aboutLength', { multiline: true }),
  ),
  yearsInBusiness: optionalIntSchema(L.yearsInBusiness, 'validation.yearsInBusiness'),
  fleetSize: optionalIntSchema(L.fleetSize, 'validation.fleetSize'),
  website: link,
  socialLinks: z
    .object(
      Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n, link])) as Record<
        SocialNetwork,
        typeof link
      >,
    )
    .partial()
    .default({}),
  representativeName: textSchema(L.representativeName, 'validation.representativeNameLength'),
  representativeTitle: textSchema(L.representativeTitle, 'validation.jobTitleLength'),
  region: z.string(required()).trim().regex(REGION_ID_PATTERN, 'validation.required'),
  city: textSchema(L.city, 'validation.cityLength'),
  street: textSchema(L.street, 'validation.streetLength'),
});
export type CompanyProfileInput = z.input<typeof companyProfileSchema>;
export type CompanyProfileValues = z.output<typeof companyProfileSchema>;

/** GET /api/company/profile */
export type CompanyProfileSettings = Omit<CompanyProfileValues, 'socialLinks'> & {
  socialLinks: Partial<Record<SocialNetwork, string>>;
  /** Locked: "Request a change" opens a support ticket. */
  legal: {
    legalName: string;
    country: CompanyCountry;
    commercialRegisterNumber: string;
    taxNumber: string;
  };
  logoUrl: string | null;
};

/** What clients see (directory + after acceptance): "Preview public profile". */
export type PublicCompanyProfile = {
  id: string;
  displayName: string;
  logoUrl: string | null;
  aboutAr: string | null;
  aboutEn: string | null;
  yearsInBusiness: number | null;
  fleetSize: number | null;
  website: string | null;
  socialLinks: Partial<Record<SocialNetwork, string>>;
  country: CompanyCountry;
  region: string;
  activities: CompanyActivity[];
  rating: number | null;
  reviewsCount: number;
  completedOrders: number;
};

// ── 8.2 services & coverage ──────────────────────────────────────────────────────────

/** The structured services, the same shape as registration Step 2. */
export type CompanyServicesData = {
  activities: CompanyActivity[];
  international?: {
    modes: InternationalMode[];
    scope: InternationalScope;
    countries: string[];
    regions: ServiceRegion[];
  };
  domestic?: {
    allRegions: boolean;
    regions: string[];
    vehicleTypes: VehicleType[];
    vehicleTypeOther?: string;
    fleetSize?: number;
  };
  china?: { sites: ChinaSite[]; siteOther?: string; services: ChinaService[] };
};

export const SERVICE_CHANGE_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type ServiceChangeStatus = (typeof SERVICE_CHANGE_STATUSES)[number];

export type ServiceChange = {
  id: string;
  status: ServiceChangeStatus;
  /** New activities waiting for approval (not used for matching until approved). */
  addedActivities: ServiceActivity[];
  createdAt: string;
  decidedAt: string | null;
};

/** GET /api/company/services */
export type CompanyServicesSettings = {
  country: CompanyCountry;
  services: CompanyServicesData;
  /** The latest pending change, with the services it would apply. */
  pending: (ServiceChange & { services: CompanyServicesData }) | null;
};

// ── 8.3 documents ────────────────────────────────────────────────────────────────────

/** Required documents: when one expires, offers are suspended (spec §8.3). */
export const EXPIRING_DOCUMENT_TYPES = [
  'commercial_register',
  'tax_card',
  'customs_license',
] as const;
export type ExpiringDocumentType = (typeof EXPIRING_DOCUMENT_TYPES)[number];
export const REQUIRED_DOCUMENT_TYPES = ['commercial_register', 'tax_card'] as const;

export const DOCUMENT_STATUSES = [
  'approved',
  'pending_review',
  'expired',
  'expiring_soon',
  'superseded',
  'rejected',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export type CompanyDocumentItem = {
  id: string;
  type: ExpiringDocumentType;
  name: string;
  uploadedAt: string;
  expiresAt: string | null;
  status: DocumentStatus;
  version: number;
};

/** GET /api/company/documents: the current version of each type + older versions. */
export type CompanyDocuments = {
  current: CompanyDocumentItem[];
  pending: CompanyDocumentItem[];
  history: CompanyDocumentItem[];
};

/** POST /api/company/documents (multipart: these fields + `file`). */
export const documentUploadSchema = z.object({
  type: z.enum(EXPIRING_DOCUMENT_TYPES, required()),
  expiresAt: optional(z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'validation.required')),
});

// ── 8.4 account & login ──────────────────────────────────────────────────────────────

export type AccountSettings = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  pendingEmail: string | null;
};

export const accountNameSchema = z.object({ firstName: nameSchema, lastName: nameSchema });
export type AccountNameInput = z.infer<typeof accountNameSchema>;

export const currentPasswordField = z.string().min(1, 'validation.required').max(128);

export const phoneChangeSchema = z.object({
  phone: phoneSchema,
  currentPassword: currentPasswordField,
});
export type PhoneChangeInput = z.infer<typeof phoneChangeSchema>;

export const emailChangeSchema = z.object({
  email: emailSchema,
  currentPassword: currentPasswordField,
});
export type EmailChangeInput = z.infer<typeof emailChangeSchema>;

export const emailChangeVerifySchema = z.object({ code: otpCodeSchema });
export type EmailChangeVerifyInput = z.infer<typeof emailChangeVerifySchema>;

export type SessionInfo = {
  id: string;
  device: string;
  browser: string;
  ip: string | null;
  createdAt: string;
  lastActiveAt: string;
  current: boolean;
};

export type LoginRecord = {
  id: string;
  at: string;
  ip: string | null;
  device: string;
  browser: string;
  success: boolean;
};

// ── 8.5 contact details ──────────────────────────────────────────────────────────────

export const companyContactSettingsSchema = z.object({
  contactEmail: emailSchema,
  contactPhone: phoneSchema,
  whatsapp: optional(phoneSchema),
  /** Receives notification emails; empty = the contact email. */
  operationsEmail: optional(emailSchema),
});
export type CompanyContactSettingsInput = z.input<typeof companyContactSettingsSchema>;
export type CompanyContactSettings = {
  contactEmail: string;
  contactPhone: string;
  whatsapp: string | null;
  operationsEmail: string | null;
};

// ── 8.10 preferences ─────────────────────────────────────────────────────────────────

export const memberPreferencesSchema = z.object({
  language: z.enum(['ar', 'en']),
  defaultCurrency: z.enum(CURRENCY_CODES),
  defaultValidityDays: z.coerce
    .number()
    .int('validation.validityDays')
    .min(1, 'validation.validityDays')
    .max(OFFER_VALIDITY.maxDays, 'validation.validityDays'),
});
export type MemberPreferences = z.infer<typeof memberPreferencesSchema>;
export const DEFAULT_PREFERENCES: MemberPreferences = {
  language: 'ar',
  defaultCurrency: 'EGP' satisfies CurrencyCode,
  defaultValidityDays: OFFER_VALIDITY.defaultDays,
};

export const quickReplySchema = z.object({
  title: textSchema(SETTINGS_LIMITS.quickReplyTitle, 'validation.quickReplyTitleLength'),
  text: textSchema(SETTINGS_LIMITS.quickReplyText, 'validation.replyLength', { multiline: true }),
});
export type QuickReplyInput = z.infer<typeof quickReplySchema>;
export type QuickReply = QuickReplyInput & { id: string };

/** GET / PATCH /api/company/settings/preferences */
export const preferencesUpdateSchema = z.object({
  preferences: memberPreferencesSchema,
  quickReplies: z.array(quickReplySchema).max(SETTINGS_LIMITS.quickReplies),
});
export type PreferencesSettings = { preferences: MemberPreferences; quickReplies: QuickReply[] };

// ── 8.12 danger zone + team (§3) ─────────────────────────────────────────────────────

export const deactivateCompanySchema = z.object({
  password: currentPasswordField,
  companyName: z.string().trim().min(1, 'validation.required').max(200),
});
export type DeactivateCompanyInput = z.infer<typeof deactivateCompanySchema>;

export const inviteMemberSchema = z.object({
  email: emailSchema,
  firstName: nameSchema,
  lastName: nameSchema,
  role: z.enum(ASSIGNABLE_ROLES, required()),
});
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;

export const updateMemberSchema = z
  .object({
    role: z.enum(ASSIGNABLE_ROLES).optional(),
    status: z.enum(['active', 'deactivated']).optional(),
  })
  .refine((v) => v.role !== undefined || v.status !== undefined, 'validation.required');
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const transferOwnershipSchema = z.object({
  memberId: z.string().uuid('validation.required'),
  password: currentPasswordField,
});
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;

/** POST /api/invitations/:token/accept: the invitee completes the account. */
export const acceptInvitationSchema = z
  .object({
    phone: phoneSchema,
    gender: z.enum(GENDERS, required()),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'validation.passwordMismatch',
    path: ['confirmPassword'],
  });
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;

export const INVITATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
