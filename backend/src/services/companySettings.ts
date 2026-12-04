import {
  SERVICE_ACTIVITIES,
  SETTINGS_LIMITS,
  companyServicesStepSchema,
  type BillingProfile,
  type BillingProfileInput,
  type CompanyActivity,
  type CompanyContactSettings,
  type CompanyContactSettingsInput,
  type CompanyCountry,
  type CompanyDocumentItem,
  type CompanyDocuments,
  type CompanyProfileSettings,
  type CompanyProfileValues,
  type CompanyServicesData,
  type CompanyServicesSettings,
  type DeactivateCompanyInput,
  type DocumentStatus,
  type ExpiringDocumentType,
  type Invoice,
  type PreferencesSettings,
  type PublicCompanyProfile,
  type ServiceActivity,
  cairoToday,
  cairoDatePlus,
} from '@mirhalgo/shared';
import { db } from '../lib/supabase.js';
import { HttpError } from '../middleware/errorHandler.js';
import type { CompanyActor } from '../middleware/requireMember.js';
import type { CompanyDocumentRow, ServiceChangeRow } from '../types/database.js';
import { audit } from './audit.js';
import { servicesColumns } from './companies.js';
import { prepareFile, type IncomingFile } from './companyFiles.js';
import { assertPassword } from './credentials.js';
import { notFound, rowsOf, rpc } from './marketplace.js';
import { checkPortalFile, signedUrl } from './portalFiles.js';
import { removeFiles, uploadCompanyFiles } from './storage.js';
import { revokeSessions } from './users.js';

/*
 * MW_006 §8: company settings. Each tab saves on its own. Legal data is locked (a change goes
 * through a support ticket); new activities wait for `approve-change`; a replaced document
 * waits for review while the old one stays valid. Every change is audited (spec §14).
 */

type Ctx = { ip?: string };
const LOGO_BUCKET = 'company-logos';
const DOCUMENT_BUCKET = 'company-documents';

async function company(actor: CompanyActor) {
  const { data, error } = await db.from('companies').select('*').eq('id', actor.companyId).single();
  if (error || !data) throw error ?? notFound();
  return data;
}

async function logoUrl(companyId: string): Promise<string | null> {
  const { data } = await db
    .from('company_documents')
    .select('storage_path, original_name')
    .eq('company_id', companyId)
    .eq('type', 'logo')
    .eq('status', 'approved')
    .maybeSingle();
  if (!data) return null;
  return (await signedUrl(data.storage_path, data.original_name, LOGO_BUCKET)).url;
}

// ── 8.1 profile ─────────────────────────────────────────────────────────────────────────

export async function getProfile(actor: CompanyActor): Promise<CompanyProfileSettings> {
  const [row, services, logo] = await Promise.all([
    company(actor),
    db
      .from('company_services')
      .select('fleet_size')
      .eq('company_id', actor.companyId)
      .maybeSingle(),
    logoUrl(actor.companyId),
  ]);
  return {
    legal: {
      legalName: row.legal_name,
      country: row.country_code as CompanyCountry,
      commercialRegisterNumber: row.commercial_register_number,
      taxNumber: row.tax_number,
    },
    displayName: row.display_name ?? row.legal_name,
    aboutAr: row.about_ar ?? undefined,
    aboutEn: row.about_en ?? undefined,
    yearsInBusiness: row.years_in_business ?? undefined,
    fleetSize: ((services.data as { fleet_size?: number | null } | null)?.fleet_size ??
      undefined) as number | undefined,
    website: row.website ?? undefined,
    socialLinks: row.social_links ?? {},
    representativeName: row.representative_name,
    representativeTitle: row.representative_title,
    region: row.region_id,
    city: row.city,
    street: row.street,
    logoUrl: logo,
  };
}

export async function updateProfile(actor: CompanyActor, input: CompanyProfileValues, ctx: Ctx) {
  const before = await getProfile(actor);
  const socialLinks = Object.fromEntries(
    Object.entries(input.socialLinks ?? {}).filter(([, url]) => Boolean(url)),
  );
  const { error } = await db
    .from('companies')
    .update({
      display_name: input.displayName,
      about_ar: input.aboutAr ?? null,
      about_en: input.aboutEn ?? null,
      years_in_business: input.yearsInBusiness ?? null,
      website: input.website ?? null,
      social_links: socialLinks,
      representative_name: input.representativeName,
      representative_title: input.representativeTitle,
      region_id: input.region,
      city: input.city,
      street: input.street,
    })
    .eq('id', actor.companyId);
  // the region must belong to the (locked) country: composite foreign key
  if (error?.code === '23503' || error?.code === '23514') {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid input');
  }
  if (error) throw error;
  if (input.fleetSize !== undefined) {
    await rpcFleet(actor.companyId, input.fleetSize);
  }
  const after = await getProfile(actor);
  const { logoUrl: _b, ...beforeAudit } = before;
  const { logoUrl: _a, ...afterAudit } = after;
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'settings.profile',
    before: beforeAudit,
    after: afterAudit,
    ip: ctx.ip,
  });
  return after;
}

/** Fleet size lives with the services (registration Step 2): written through the same function. */
async function rpcFleet(companyId: string, fleetSize: number) {
  const current = await currentServices(companyId);
  const services = { ...current.services };
  if (services.domestic) services.domestic = { ...services.domestic, fleetSize };
  await rpc('apply_company_services', {
    p_company: companyId,
    p_activities: current.services.activities,
    p_services: { ...servicesColumns(services as never), fleet_size: fleetSize },
    p_regions: services.domestic?.regions ?? [],
  });
}

/** POST /api/company/profile/logo: PNG / JPG / WEBP ≤ 2 MB, re-encoded as a square. */
export async function uploadLogo(actor: CompanyActor, file: IncomingFile | undefined, ctx: Ctx) {
  if (!file) throw new HttpError(400, 'FILE_REQUIRED', 'A file is required');
  if (file.size > SETTINGS_LIMITS.logoMaxBytes)
    throw new HttpError(413, 'FILE_TOO_LARGE', 'File too large');
  const prepared = await prepareFile('logo', file);
  const [stored] = await uploadCompanyFiles(actor.companyId, [prepared]);
  if (!stored) throw new Error('logo upload failed');
  const { data: previous } = await db
    .from('company_documents')
    .select('version')
    .eq('company_id', actor.companyId)
    .eq('type', 'logo')
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  await db
    .from('company_documents')
    .update({ status: 'superseded' })
    .eq('company_id', actor.companyId)
    .eq('type', 'logo')
    .eq('status', 'approved');
  const { error } = await db.from('company_documents').insert({
    company_id: actor.companyId,
    type: 'logo',
    storage_bucket: LOGO_BUCKET,
    storage_path: stored.path,
    original_name: prepared.originalName,
    mime_type: prepared.mime,
    size_bytes: prepared.size,
    version: (previous?.version ?? 0) + 1,
    status: 'approved',
    uploaded_by: actor.memberId,
  });
  if (error) {
    await removeFiles([stored]);
    throw error;
  }
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'settings.logo',
    ip: ctx.ip,
  });
  return getProfile(actor);
}

// ── public profile (directory + "Preview public profile") ───────────────────────────────

export async function publicProfile(companyId: string): Promise<PublicCompanyProfile | null> {
  const [raw] = await rpc('directory_companies', { p_company: companyId });
  if (!raw) return null;
  return {
    id: raw.id,
    displayName: raw.displayName,
    logoUrl: raw.logoPath ? await logoUrl(raw.id) : null,
    aboutAr: raw.aboutAr,
    aboutEn: raw.aboutEn,
    yearsInBusiness: raw.yearsInBusiness,
    fleetSize: raw.fleetSize,
    website: raw.website,
    socialLinks: raw.socialLinks ?? {},
    country: raw.country as CompanyCountry,
    region: raw.region,
    activities: raw.activities,
    rating: raw.rating === null ? null : Number(raw.rating),
    reviewsCount: raw.reviewsCount,
    completedOrders: raw.completedOrders,
  };
}

// ── 8.2 services ────────────────────────────────────────────────────────────────────────

async function currentServices(companyId: string) {
  const [row, services, regions] = await Promise.all([
    db.from('companies').select('activities, country_code').eq('id', companyId).single(),
    db.from('company_services').select('*').eq('company_id', companyId).single(),
    rowsOf(db.from('company_domestic_regions').select('region_id').eq('company_id', companyId)),
  ]);
  if (row.error) throw row.error;
  if (services.error) throw services.error;
  const s = services.data as Record<string, unknown>;
  const activities = row.data.activities as CompanyActivity[];
  const data: CompanyServicesData = { activities };
  if (activities.includes('international')) {
    data.international = {
      modes: (s.international_modes as never) ?? [],
      scope: s.international_scope as never,
      countries: (s.international_countries as string[]) ?? [],
      regions: (s.international_regions as never) ?? [],
    };
  }
  if (activities.includes('domestic')) {
    data.domestic = {
      allRegions: Boolean(s.domestic_all_regions),
      regions: regions.map((r) => r.region_id),
      vehicleTypes: (s.vehicle_types as never) ?? [],
      ...(s.vehicle_type_other ? { vehicleTypeOther: s.vehicle_type_other as string } : {}),
      ...(s.fleet_size != null ? { fleetSize: Number(s.fleet_size) } : {}),
    };
  }
  if (activities.includes('china')) {
    data.china = {
      sites: (s.china_sites as never) ?? [],
      ...(s.china_site_other ? { siteOther: s.china_site_other as string } : {}),
      services: (s.china_services as never) ?? [],
    };
  }
  return { country: row.data.country_code as CompanyCountry, services: data };
}

async function pendingChange(companyId: string) {
  const { data, error } = await db
    .from('company_service_changes')
    .select('*')
    .eq('company_id', companyId)
    .eq('status', 'pending')
    .maybeSingle();
  if (error) throw error;
  return data as ServiceChangeRow | null;
}

/** GET /api/company/services */
export async function getServices(actor: CompanyActor): Promise<CompanyServicesSettings> {
  const [current, pending] = await Promise.all([
    currentServices(actor.companyId),
    pendingChange(actor.companyId),
  ]);
  return {
    country: current.country,
    services: current.services,
    pending: pending && {
      id: pending.id,
      status: pending.status,
      addedActivities: pending.added_activities as ServiceActivity[],
      createdAt: pending.created_at,
      decidedAt: pending.decided_at,
      services: (pending.services as { input: CompanyServicesData }).input,
    },
  };
}

/**
 * PATCH /api/company/services. Changes inside approved activities apply now (new orders only:
 * matches are made at submission). New activities wait for `approve-change <id>`; removing
 * every activity is refused.
 */
export async function updateServices(actor: CompanyActor, raw: unknown, ctx: Ctx) {
  const current = await currentServices(actor.companyId);
  const parsed = companyServicesStepSchema.safeParse({
    ...(raw as Record<string, unknown>),
    country: current.country,
  });
  if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid input');
  const wanted = parsed.data;
  if (!wanted.activities.some((a) => (SERVICE_ACTIVITIES as readonly string[]).includes(a))) {
    throw new HttpError(400, 'ACTIVITY_REQUIRED', 'ACTIVITY_REQUIRED');
  }
  const added = wanted.activities.filter(
    (a): a is ServiceActivity =>
      (SERVICE_ACTIVITIES as readonly string[]).includes(a) &&
      !current.services.activities.includes(a),
  );

  // what applies now: the wanted services without the new activities
  const keep = wanted.activities.filter((a) => !added.includes(a as ServiceActivity));
  const now = { ...wanted, activities: keep } as typeof wanted;
  for (const a of added) delete (now as Record<string, unknown>)[a];
  if (!keep.some((a) => (SERVICE_ACTIVITIES as readonly string[]).includes(a))) {
    // only new activities were chosen: nothing would be left to match on until approval
    throw new HttpError(400, 'ACTIVITY_REQUIRED', 'ACTIVITY_REQUIRED');
  }
  if (added.length && (await pendingChange(actor.companyId))) {
    throw new HttpError(409, 'SERVICE_CHANGE_PENDING', 'SERVICE_CHANGE_PENDING');
  }

  await rpc('apply_company_services', {
    p_company: actor.companyId,
    p_activities: keep as CompanyActivity[],
    p_services: servicesColumns(now),
    p_regions: now.domestic?.regions ?? [],
  });
  if (added.length) {
    const { error } = await db.from('company_service_changes').insert({
      company_id: actor.companyId,
      services: {
        activities: wanted.activities,
        row: servicesColumns(wanted),
        regions: wanted.domestic?.regions ?? [],
        input: wanted,
      },
      added_activities: added,
      requested_by: actor.memberId,
    });
    if (error) throw error;
  }
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: added.length ? 'settings.services_change_requested' : 'settings.services',
    before: current.services,
    after: wanted,
    ip: ctx.ip,
  });
  return getServices(actor);
}

// ── 8.3 documents ───────────────────────────────────────────────────────────────────────

function documentStatus(row: CompanyDocumentRow, today: string): DocumentStatus {
  if (row.status !== 'approved') return row.status;
  if (row.expires_at && row.expires_at < today) return 'expired';
  if (row.expires_at && row.expires_at <= cairoDatePlus(SETTINGS_LIMITS.expiringSoonDays)) {
    return 'expiring_soon';
  }
  return 'approved';
}

const toDocument = (row: CompanyDocumentRow, today: string): CompanyDocumentItem => ({
  id: row.id,
  type: row.type as ExpiringDocumentType,
  name: row.original_name,
  uploadedAt: row.uploaded_at,
  expiresAt: row.expires_at,
  status: documentStatus(row, today),
  version: row.version,
});

/** GET /api/company/documents */
export async function listDocuments(actor: CompanyActor): Promise<CompanyDocuments> {
  const rows = (await rowsOf(
    db
      .from('company_documents')
      .select('*')
      .eq('company_id', actor.companyId)
      .neq('type', 'logo')
      .order('version', { ascending: false }),
  )) as CompanyDocumentRow[];
  const today = cairoToday();
  return {
    current: rows.filter((r) => r.status === 'approved').map((r) => toDocument(r, today)),
    pending: rows.filter((r) => r.status === 'pending_review').map((r) => toDocument(r, today)),
    history: rows
      .filter((r) => r.status === 'superseded' || r.status === 'rejected')
      .map((r) => toDocument(r, today)),
  };
}

/** POST /api/company/documents: a new version, pending review; the old one stays valid. */
export async function uploadDocument(
  actor: CompanyActor,
  input: { type: ExpiringDocumentType; expiresAt?: string },
  file: IncomingFile | undefined,
  ctx: Ctx,
) {
  if (!file) throw new HttpError(400, 'FILE_REQUIRED', 'A file is required');
  if (input.expiresAt && input.expiresAt < cairoToday()) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid input');
  }
  const checked = await checkPortalFile(file, SETTINGS_LIMITS.documentMaxBytes);
  if (checked.mime === 'image/webp') {
    throw new HttpError(400, 'FILE_TYPE_NOT_ALLOWED', 'File type not allowed');
  }
  const [stored] = await uploadCompanyFiles(actor.companyId, [
    {
      type: input.type,
      buffer: checked.buffer,
      mime: checked.mime,
      extension: checked.extension,
      originalName: checked.name,
      size: checked.buffer.length,
    },
  ]);
  if (!stored) throw new Error('document upload failed');
  const { data: last } = await db
    .from('company_documents')
    .select('version')
    .eq('company_id', actor.companyId)
    .eq('type', input.type)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();
  // a newer replacement takes the place of an older one still waiting (kept as history)
  await db
    .from('company_documents')
    .update({ status: 'superseded' })
    .eq('company_id', actor.companyId)
    .eq('type', input.type)
    .eq('status', 'pending_review');
  const { data, error } = await db
    .from('company_documents')
    .insert({
      company_id: actor.companyId,
      type: input.type,
      storage_bucket: DOCUMENT_BUCKET,
      storage_path: stored.path,
      original_name: checked.name,
      mime_type: checked.mime,
      size_bytes: checked.buffer.length,
      version: (last?.version ?? 0) + 1,
      status: 'pending_review',
      expires_at: input.expiresAt ?? null,
      uploaded_by: actor.memberId,
    })
    .select('id')
    .single();
  if (error || !data) {
    await removeFiles([stored]);
    throw error ?? new Error('document insert failed');
  }
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'settings.document_upload',
    entityId: data.id,
    after: { type: input.type, expiresAt: input.expiresAt ?? null },
    ip: ctx.ip,
  });
  return listDocuments(actor);
}

/** GET /api/company/documents/:id/url (signed, 5 minutes). */
export async function documentUrl(actor: CompanyActor, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound();
  const { data, error } = await db
    .from('company_documents')
    .select('storage_bucket, storage_path, original_name')
    .eq('id', id)
    .eq('company_id', actor.companyId)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw notFound();
  return signedUrl(data.storage_path, data.original_name, data.storage_bucket);
}

// ── 8.5 contact, 8.8 privacy ────────────────────────────────────────────────────────────

export async function getContact(actor: CompanyActor): Promise<CompanyContactSettings> {
  const row = await company(actor);
  return {
    contactEmail: row.contact_email ?? '',
    contactPhone: row.contact_phone ?? '',
    whatsapp: row.whatsapp,
    operationsEmail: row.operations_email,
  };
}

export async function updateContact(
  actor: CompanyActor,
  input: CompanyContactSettingsInput & { contactEmail: string; contactPhone: string },
  ctx: Ctx,
) {
  const before = await getContact(actor);
  const { error } = await db
    .from('companies')
    .update({
      contact_email: input.contactEmail,
      contact_phone: input.contactPhone,
      whatsapp: input.whatsapp ?? null,
      operations_email: input.operationsEmail ?? null,
    })
    .eq('id', actor.companyId);
  if (error) throw error;
  const after = await getContact(actor);
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'settings.contact',
    before,
    after,
    ip: ctx.ip,
  });
  return after;
}

/** PATCH /api/company/settings/privacy: logged in the activity log with the member's name. */
export async function updatePrivacy(actor: CompanyActor, hideOffers: boolean, ctx: Ctx) {
  const before = (await company(actor)).hide_offers;
  const { error } = await db
    .from('companies')
    .update({ hide_offers: hideOffers })
    .eq('id', actor.companyId);
  if (error) throw error;
  if (before !== hideOffers) {
    await rpc('add_company_activity', {
      p_company: actor.companyId,
      p_type: 'privacy_changed',
      p_actor: actor.memberId,
      p_metadata: { hideOffers },
    });
  }
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'settings.privacy',
    before: { hideOffers: before },
    after: { hideOffers },
    ip: ctx.ip,
  });
  return { hideOffers };
}

// ── 8.10 preferences + quick replies ────────────────────────────────────────────────────

export async function getPreferences(actor: CompanyActor): Promise<PreferencesSettings> {
  const [prefs, replies] = await Promise.all([
    db.from('member_preferences').select('*').eq('user_id', actor.memberId).maybeSingle(),
    rowsOf(
      db.from('quick_replies').select('*').eq('company_id', actor.companyId).order('position'),
    ),
  ]);
  if (prefs.error) throw prefs.error;
  return {
    preferences: {
      language: prefs.data?.language ?? 'ar',
      defaultCurrency: prefs.data?.default_currency ?? 'EGP',
      defaultValidityDays: prefs.data?.default_validity_days ?? 7,
    },
    quickReplies: replies.map((r) => ({ id: r.id, title: r.title, text: r.text })),
  };
}

export async function updatePreferences(
  actor: CompanyActor,
  input: Omit<PreferencesSettings, 'quickReplies'> & {
    quickReplies: Array<{ title: string; text: string }>;
  },
  ctx: Ctx,
) {
  const { error } = await db.from('member_preferences').upsert(
    {
      user_id: actor.memberId,
      language: input.preferences.language,
      default_currency: input.preferences.defaultCurrency,
      default_validity_days: input.preferences.defaultValidityDays,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'user_id' },
  );
  if (error) throw error;
  // quick replies are shared by the company team: positions 1..n, the rest removed
  const replies = input.quickReplies.map((r, i) => ({
    company_id: actor.companyId,
    position: i + 1,
    title: r.title,
    text: r.text,
    updated_by: actor.memberId,
    updated_at: new Date().toISOString(),
  }));
  if (replies.length) {
    const saved = await db
      .from('quick_replies')
      .upsert(replies, { onConflict: 'company_id,position' });
    if (saved.error) throw saved.error;
  }
  const removed = await db
    .from('quick_replies')
    .delete()
    .eq('company_id', actor.companyId)
    .gt('position', replies.length);
  if (removed.error) throw removed.error;
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'settings.preferences',
    after: input.preferences,
    ip: ctx.ip,
  });
  return getPreferences(actor);
}

// ── 8.11 billing (Owner only; payments stay off) ───────────────────────────────────────

export async function getBillingProfile(actor: CompanyActor): Promise<BillingProfile | null> {
  const { data, error } = await db
    .from('billing_profiles')
    .select('*')
    .eq('company_id', actor.companyId)
    .maybeSingle();
  if (error) throw error;
  return (
    data && {
      legalName: data.legal_name,
      taxNumber: data.tax_number ?? undefined,
      address: data.address,
      email: data.email,
      updatedAt: data.updated_at,
    }
  );
}

export async function updateBillingProfile(
  actor: CompanyActor,
  input: BillingProfileInput & { legalName: string; address: string; email: string },
  ctx: Ctx,
) {
  const before = await getBillingProfile(actor);
  const { error } = await db.from('billing_profiles').upsert(
    {
      company_id: actor.companyId,
      legal_name: input.legalName,
      tax_number: input.taxNumber ?? null,
      address: input.address,
      email: input.email,
      updated_by: actor.memberId,
    },
    { onConflict: 'company_id' },
  );
  if (error) throw error;
  const after = await getBillingProfile(actor);
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'billing.profile',
    before,
    after,
    ip: ctx.ip,
  });
  return after;
}

export async function listInvoices(actor: CompanyActor): Promise<Invoice[]> {
  const rows = await rowsOf(
    db
      .from('invoices')
      .select('*')
      .eq('company_id', actor.companyId)
      .neq('status', 'draft')
      .order('created_at', { ascending: false })
      .limit(200),
  );
  const orderIds = rows.flatMap((r) => (r.order_id ? [r.order_id] : []));
  const orders = orderIds.length
    ? await rowsOf(db.from('orders').select('id, reference').in('id', orderIds))
    : [];
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    status: r.status,
    orderReference: orders.find((o) => o.id === r.order_id)?.reference ?? null,
    subtotal: { amountMinor: Number(r.subtotal_minor), currency: r.currency },
    tax: { amountMinor: Number(r.tax_minor), currency: r.currency },
    total: { amountMinor: Number(r.total_minor), currency: r.currency },
    issuedAt: r.issued_at,
  }));
}

// ── 8.12 danger zone ────────────────────────────────────────────────────────────────────

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * POST /api/company/account/deactivate (Owner): password + the company name typed; no active
 * shipments; open offers withdrawn; every member signed out and blocked. Data is kept.
 */
export async function deactivateCompany(
  actor: CompanyActor,
  input: DeactivateCompanyInput,
  ctx: Ctx,
) {
  await assertPassword(actor.memberId, actor.email, input.password);
  const row = await company(actor);
  const names = [row.legal_name, row.display_name].filter(Boolean).map((n) => normalize(n!));
  if (!names.includes(normalize(input.companyName))) {
    throw new HttpError(400, 'CONFIRMATION_MISMATCH', 'CONFIRMATION_MISMATCH');
  }
  await rpc('deactivate_company', { p_company: actor.companyId, p_actor: actor.memberId });
  const members = await rowsOf(
    db.from('company_members').select('user_id').eq('company_id', actor.companyId),
  );
  for (const m of members) await revokeSessions(m.user_id).catch(() => undefined);
  await audit({
    companyId: actor.companyId,
    actorId: actor.memberId,
    action: 'company.deactivate',
    ip: ctx.ip,
  });
  return { ok: true };
}
