import { useState } from 'react';
import { Controller } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Download, ExternalLink, Upload } from 'lucide-react';
import {
  CHINA_SERVICES,
  CHINA_SITES,
  EXPIRING_DOCUMENT_TYPES,
  INTERNATIONAL_MODES,
  INTERNATIONAL_SCOPES,
  SERVICE_ACTIVITIES,
  SETTINGS_LIMITS,
  SOCIAL_NETWORKS,
  VEHICLE_TYPES,
  companyContactSettingsSchema,
  companyProfileSchema,
  type CompanyDocumentItem,
  type CompanyProfileInput,
  type CompanyServicesData,
  type DocumentStatus,
  type ExpiringDocumentType,
} from '@mirhalgo/shared';
import {
  Alert,
  Button,
  CheckboxGroup,
  Input,
  Modal,
  PhoneInput,
  QueryState,
  RadioGroup,
  Select,
  Switch,
  Textarea,
} from '../../../components/ui';
import { Combobox } from '../../../components/ui/Combobox';
import { useDateFormat } from '../../../lib/dateFormat';
import { hasChanges, useZodForm } from '../../../lib/forms';
import { companyApi, openSignedUrl } from '../../../services/api/company';
import {
  useCompanyAccount,
  usePermission,
  useSettings,
} from '../../../services/api/companyQueries';
import { comboboxOptions, useReference } from '../../../services/api/reference';
import { StatusPill, type StatusTone } from '../../portal/components/StatusBadge';
import { NewTicketModal } from '../support/NewTicketModal';
import { ReadOnlyNote, SaveBar, SettingsCard } from './common';
import { useFieldError, useSave } from './hooks';

// ── 8.1 company profile ─────────────────────────────────────────────────────────────────

function PublicPreview({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const profile = useSettings('public', companyApi.getPublicProfile);
  return (
    <Modal title={t('companyPortal.settings.profile.preview')} onClose={onClose} size="lg">
      <QueryState query={profile}>
        {(p) => (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              {p.logoUrl && (
                <img src={p.logoUrl} alt="" className="size-16 rounded-lg object-cover" />
              )}
              <div>
                <p className="text-h3">{p.displayName}</p>
                <p className="text-small text-muted">
                  {p.rating === null
                    ? t('companyPortal.settings.profile.noRating')
                    : `${p.rating.toFixed(1)}★ · ${p.reviewsCount}`}{' '}
                  · {t('companyPortal.settings.profile.completed', { count: p.completedOrders })}
                </p>
              </div>
            </div>
            <p dir="auto" className="text-small whitespace-pre-line text-body">
              {(i18n.language === 'en' ? (p.aboutEn ?? p.aboutAr) : (p.aboutAr ?? p.aboutEn)) ??
                '—'}
            </p>
            {p.website && (
              <a
                href={p.website}
                target="_blank"
                rel="noopener noreferrer"
                dir="ltr"
                className="text-small text-link"
              >
                {p.website}
              </a>
            )}
          </div>
        )}
      </QueryState>
    </Modal>
  );
}

export function ProfileTab() {
  const canEdit = Boolean(usePermission('profile'));
  const profile = useSettings('profile', companyApi.getProfile);
  return (
    <QueryState query={profile}>
      {(data) => <ProfileForm data={data} canEdit={canEdit} />}
    </QueryState>
  );
}

function ProfileForm({
  data,
  canEdit,
}: {
  data: Awaited<ReturnType<typeof companyApi.getProfile>>;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const err = useFieldError();
  const [preview, setPreview] = useState(false);
  const [ticket, setTicket] = useState(false);
  const regions = useReference('regions', { country: data.legal.country });
  const form = useZodForm(companyProfileSchema, {
    defaultValues: {
      displayName: data.displayName,
      aboutAr: data.aboutAr ?? '',
      aboutEn: data.aboutEn ?? '',
      yearsInBusiness: data.yearsInBusiness ?? '',
      fleetSize: data.fleetSize ?? '',
      website: data.website ?? '',
      socialLinks: Object.fromEntries(SOCIAL_NETWORKS.map((n) => [n, data.socialLinks[n] ?? ''])),
      representativeName: data.representativeName,
      representativeTitle: data.representativeTitle,
      region: data.region,
      city: data.city,
      street: data.street,
    } as unknown as CompanyProfileInput,
  });
  const { register, handleSubmit, formState, control, reset } = form;
  const save = useSave(companyApi.updateProfile, { onDone: () => reset(form.getValues()) });
  const logo = useSave(companyApi.uploadLogo, {
    success: 'companyPortal.settings.profile.logoSaved',
  });
  const dirty = hasChanges(formState.dirtyFields);
  const e = formState.errors as Record<string, { message?: string } | undefined>;

  return (
    <>
      <SettingsCard
        title={t('companyPortal.settings.profile.legal')}
        description={t('companyPortal.settings.profile.legalNote')}
      >
        <dl className="grid gap-3 text-small sm:grid-cols-2">
          {(
            [
              ['legalName', data.legal.legalName],
              ['country', t(`companyPortal.settings.countries.${data.legal.country}`)],
              ['cr', data.legal.commercialRegisterNumber],
              ['tax', data.legal.taxNumber],
            ] as const
          ).map(([key, value]) => (
            <div key={key}>
              <dt className="text-caption text-muted">
                {t(`companyPortal.settings.profile.${key}`)}
              </dt>
              <dd className="font-semibold text-heading" dir="auto">
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <Button
          variant="secondary"
          shape="form"
          className="self-start"
          onClick={() => setTicket(true)}
        >
          {t('companyPortal.settings.profile.requestChange')}
        </Button>
      </SettingsCard>

      <SettingsCard
        title={t('companyPortal.settings.profile.logo')}
        description={t('companyPortal.settings.profile.logoHint')}
      >
        <div className="flex flex-wrap items-center gap-4">
          {data.logoUrl ? (
            <img
              src={data.logoUrl}
              alt={t('companyPortal.settings.profile.logo')}
              className="size-20 rounded-lg border border-slate-200 object-cover"
            />
          ) : (
            <span className="flex size-20 items-center justify-center rounded-lg border border-dashed border-slate-200 text-caption text-muted">
              {t('companyPortal.settings.profile.noLogo')}
            </span>
          )}
          {canEdit && (
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm border border-slate-200 px-4 text-small font-semibold text-heading hover:bg-slate-50">
              <Upload aria-hidden="true" className="size-4" />
              {t('companyPortal.settings.profile.uploadLogo')}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) logo.mutate(file);
                }}
              />
            </label>
          )}
          <Button variant="ghost" shape="form" onClick={() => setPreview(true)}>
            <ExternalLink aria-hidden="true" className="size-4" />
            {t('companyPortal.settings.profile.preview')}
          </Button>
        </div>
      </SettingsCard>

      <SettingsCard title={t('companyPortal.settings.profile.public')}>
        {!canEdit && <ReadOnlyNote />}
        <form
          id="profile-form"
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={handleSubmit((values) => save.mutate(values as unknown as CompanyProfileInput))}
        >
          <fieldset disabled={!canEdit} className="contents">
            <Input
              label={t('companyPortal.settings.profile.displayName')}
              hint={t('companyPortal.settings.profile.displayNameHint')}
              required
              maxLength={SETTINGS_LIMITS.displayName.max}
              {...register('displayName')}
              error={err(e.displayName)}
            />
            <Input
              label={t('companyPortal.settings.profile.years')}
              inputMode="numeric"
              dir="ltr"
              {...register('yearsInBusiness' as never)}
              error={err(e.yearsInBusiness)}
            />
            <Textarea
              label={t('companyPortal.settings.profile.aboutAr')}
              maxLength={SETTINGS_LIMITS.about.max}
              dir="rtl"
              {...register('aboutAr')}
              error={err(e.aboutAr)}
            />
            <Textarea
              label={t('companyPortal.settings.profile.aboutEn')}
              maxLength={SETTINGS_LIMITS.about.max}
              dir="ltr"
              {...register('aboutEn')}
              error={err(e.aboutEn)}
            />
            <Input
              label={t('companyPortal.settings.profile.fleet')}
              inputMode="numeric"
              dir="ltr"
              {...register('fleetSize' as never)}
              error={err(e.fleetSize)}
            />
            <Input
              label={t('companyPortal.settings.profile.website')}
              dir="ltr"
              placeholder="https://"
              {...register('website')}
              error={err(e.website)}
            />
            {SOCIAL_NETWORKS.map((network) => (
              <Input
                key={network}
                label={t(`companyPortal.settings.profile.social.${network}`)}
                dir="ltr"
                placeholder="https://"
                {...register(`socialLinks.${network}` as never)}
                error={err(
                  (
                    formState.errors.socialLinks as Record<string, { message?: string }> | undefined
                  )?.[network],
                )}
              />
            ))}
            <Input
              label={t('companyPortal.settings.profile.representative')}
              required
              {...register('representativeName')}
              error={err(e.representativeName)}
            />
            <Input
              label={t('companyPortal.settings.profile.representativeTitle')}
              required
              {...register('representativeTitle')}
              error={err(e.representativeTitle)}
            />
            <Controller
              control={control}
              name="region"
              render={({ field }) => (
                <Combobox
                  label={t('companyPortal.settings.profile.region')}
                  required
                  options={comboboxOptions(regions.data ?? [], i18n.language, { flags: false })}
                  loading={regions.isPending}
                  value={field.value || null}
                  onChange={(value) => field.onChange(value ?? '')}
                  onBlur={field.onBlur}
                  error={err(e.region)}
                  disabled={!canEdit}
                />
              )}
            />
            <Input
              label={t('companyPortal.settings.profile.city')}
              required
              {...register('city')}
              error={err(e.city)}
            />
            <div className="sm:col-span-2">
              <Input
                label={t('companyPortal.settings.profile.street')}
                required
                {...register('street')}
                error={err(e.street)}
              />
            </div>
          </fieldset>
        </form>
        {canEdit && <SaveBar form="profile-form" dirty={dirty} saving={save.isPending} />}
      </SettingsCard>
      {preview && <PublicPreview onClose={() => setPreview(false)} />}
      {ticket && (
        <NewTicketModal
          onClose={() => setTicket(false)}
          defaults={{
            category: 'legal_change',
            subject: t('companyPortal.settings.profile.ticketSubject'),
          }}
        />
      )}
    </>
  );
}

// ── 8.2 services ────────────────────────────────────────────────────────────────────────

export function ServicesTab() {
  const services = useSettings('services', companyApi.getServices);
  return (
    <QueryState query={services}>
      {(data) => <ServicesForm key={JSON.stringify(data.services)} data={data} />}
    </QueryState>
  );
}

function ServicesForm({ data }: { data: Awaited<ReturnType<typeof companyApi.getServices>> }) {
  const { t, i18n } = useTranslation();
  const canEdit = Boolean(usePermission('profile'));
  const [value, setValue] = useState<CompanyServicesData>(data.services);
  const regions = useReference('regions', { country: data.country });
  const save = useSave(companyApi.updateServices);
  const dirty = JSON.stringify(value) !== JSON.stringify(data.services);
  const opt =
    (group: string) =>
    <V extends string>(v: V) => ({
      value: v,
      label: t(`companyPortal.settings.services.${group}.${v as string}` as const) as string,
    });
  const activities = value.activities.filter((a) => a !== 'other');
  const set = (patch: Partial<CompanyServicesData>) =>
    setValue((current) => ({ ...current, ...patch }));

  return (
    <SettingsCard
      title={t('companyPortal.settings.tabs.services')}
      description={t('companyPortal.settings.services.note')}
    >
      {data.pending && (
        <Alert tone="info">
          {t('companyPortal.settings.services.pending', {
            activities: data.pending.addedActivities
              .map((a) => t(`companyPortal.settings.services.activity.${a}`))
              .join('، '),
          })}
        </Alert>
      )}
      {!canEdit && <ReadOnlyNote />}
      <form
        id="services-form"
        noValidate
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate({
            ...value,
            domestic: value.domestic && {
              ...value.domestic,
              fleetSize: value.domestic.fleetSize ?? '',
            },
          });
        }}
      >
        <fieldset disabled={!canEdit} className="contents">
          <CheckboxGroup
            legend={t('companyPortal.settings.services.activities')}
            hint={t('companyPortal.settings.services.activitiesHint')}
            options={SERVICE_ACTIVITIES.map(opt('activity'))}
            value={activities}
            onChange={(next) =>
              set({
                activities: [
                  ...next,
                  ...(value.activities.includes('other') ? (['other'] as const) : []),
                ],
                international: next.includes('international')
                  ? (value.international ?? {
                      modes: [],
                      scope: 'shipping',
                      countries: [],
                      regions: [],
                    })
                  : undefined,
                domestic: next.includes('domestic')
                  ? (value.domestic ?? { allRegions: true, regions: [], vehicleTypes: [] })
                  : undefined,
                china: next.includes('china')
                  ? (value.china ?? { sites: [], services: [] })
                  : undefined,
              })
            }
          />
          {value.international && (
            <fieldset className="flex flex-col gap-3 rounded-lg border border-slate-200 p-4">
              <legend className="px-1 font-semibold">
                {t('companyPortal.settings.services.activity.international')}
              </legend>
              <CheckboxGroup
                variant="chip"
                legend={t('companyPortal.settings.services.modes')}
                options={INTERNATIONAL_MODES.map(opt('mode'))}
                value={value.international.modes}
                onChange={(modes) => set({ international: { ...value.international!, modes } })}
              />
              <RadioGroup
                variant="chip"
                legend={t('companyPortal.settings.services.scopeLegend')}
                options={INTERNATIONAL_SCOPES.map(opt('scope'))}
                value={value.international.scope}
                onChange={(scope) => set({ international: { ...value.international!, scope } })}
              />
            </fieldset>
          )}
          {value.domestic && (
            <fieldset className="flex flex-col gap-3 rounded-lg border border-slate-200 p-4">
              <legend className="px-1 font-semibold">
                {t('companyPortal.settings.services.activity.domestic')}
              </legend>
              <Switch
                label={t('companyPortal.settings.services.allRegions')}
                checked={value.domestic.allRegions}
                onChange={(e) =>
                  set({
                    domestic: { ...value.domestic!, allRegions: e.target.checked, regions: [] },
                  })
                }
              />
              {!value.domestic.allRegions && (
                <CheckboxGroup
                  variant="chip"
                  legend={t('companyPortal.settings.services.regions')}
                  options={comboboxOptions(regions.data ?? [], i18n.language, { flags: false }).map(
                    (o) => ({ value: o.value, label: o.label }),
                  )}
                  value={value.domestic.regions}
                  onChange={(next) => set({ domestic: { ...value.domestic!, regions: next } })}
                />
              )}
              <CheckboxGroup
                variant="chip"
                legend={t('companyPortal.settings.services.vehicles')}
                options={VEHICLE_TYPES.map(opt('vehicle'))}
                value={value.domestic.vehicleTypes}
                onChange={(vehicleTypes) => set({ domestic: { ...value.domestic!, vehicleTypes } })}
              />
              {value.domestic.vehicleTypes.includes('other') && (
                <Input
                  label={t('companyPortal.settings.services.vehicleOther')}
                  value={value.domestic.vehicleTypeOther ?? ''}
                  onChange={(e) =>
                    set({ domestic: { ...value.domestic!, vehicleTypeOther: e.target.value } })
                  }
                />
              )}
            </fieldset>
          )}
          {value.china && (
            <fieldset className="flex flex-col gap-3 rounded-lg border border-slate-200 p-4">
              <legend className="px-1 font-semibold">
                {t('companyPortal.settings.services.activity.china')}
              </legend>
              <CheckboxGroup
                variant="chip"
                legend={t('companyPortal.settings.services.sites')}
                options={CHINA_SITES.map(opt('site'))}
                value={value.china.sites}
                onChange={(sites) => set({ china: { ...value.china!, sites } })}
              />
              {value.china.sites.includes('other') && (
                <Input
                  label={t('companyPortal.settings.services.siteOther')}
                  value={value.china.siteOther ?? ''}
                  onChange={(e) => set({ china: { ...value.china!, siteOther: e.target.value } })}
                />
              )}
              <CheckboxGroup
                variant="chip"
                legend={t('companyPortal.settings.services.chinaServices')}
                options={CHINA_SERVICES.map(opt('chinaService'))}
                value={value.china.services}
                onChange={(services) => set({ china: { ...value.china!, services } })}
              />
            </fieldset>
          )}
        </fieldset>
      </form>
      {canEdit && <SaveBar form="services-form" dirty={dirty} saving={save.isPending} />}
    </SettingsCard>
  );
}

// ── 8.3 documents ───────────────────────────────────────────────────────────────────────

const DOC_TONES: Record<DocumentStatus, StatusTone> = {
  approved: 'success',
  pending_review: 'blue',
  expired: 'error',
  expiring_soon: 'warning',
  superseded: 'muted',
  rejected: 'muted',
};

function DocumentRow({ doc }: { doc: CompanyDocumentItem }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-slate-200 p-3">
      <span className="flex flex-col">
        <span className="text-small font-semibold text-heading">
          {t(`companyPortal.settings.documents.types.${doc.type}`)}{' '}
          <span className="font-normal text-muted">v{doc.version}</span>
        </span>
        <span className="text-caption text-muted">
          {doc.name} ·{' '}
          {t('companyPortal.settings.documents.uploaded', { date: formatDate(doc.uploadedAt) })}
          {doc.expiresAt &&
            ` · ${t('companyPortal.settings.documents.expires', { date: formatDate(doc.expiresAt) })}`}
        </span>
      </span>
      <span className="flex items-center gap-2">
        <StatusPill
          tone={DOC_TONES[doc.status]}
          label={t(`companyPortal.settings.documents.status.${doc.status}`)}
        />
        <Button
          variant="ghost"
          shape="form"
          className="h-10 px-3"
          aria-label={`${t('companyPortal.settings.documents.view')} — ${doc.name}`}
          onClick={() => void openSignedUrl(() => companyApi.documentUrl(doc.id))}
        >
          <Download aria-hidden="true" className="size-4" />
        </Button>
      </span>
    </li>
  );
}

export function DocumentsTab() {
  const { t } = useTranslation();
  const canEdit = usePermission('profile');
  const docs = useSettings('documents', companyApi.getDocuments);
  const [type, setType] = useState<ExpiringDocumentType>('commercial_register');
  const [expiresAt, setExpiresAt] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const upload = useSave(
    () => companyApi.uploadDocument({ type, expiresAt: expiresAt || undefined }, file!),
    {
      success: 'companyPortal.settings.documents.uploadedToast',
      onDone: () => setFile(null),
    },
  );
  return (
    <>
      <SettingsCard
        title={t('companyPortal.settings.tabs.documents')}
        description={t('companyPortal.settings.documents.note')}
      >
        <QueryState query={docs}>
          {(data) => (
            <div className="flex flex-col gap-4">
              <ul className="flex flex-col gap-2">
                {data.current.map((d) => (
                  <DocumentRow key={d.id} doc={d} />
                ))}
              </ul>
              {data.pending.length > 0 && (
                <>
                  <h3 className="text-small font-semibold">
                    {t('companyPortal.settings.documents.pending')}
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {data.pending.map((d) => (
                      <DocumentRow key={d.id} doc={d} />
                    ))}
                  </ul>
                </>
              )}
              {data.history.length > 0 && (
                <details>
                  <summary className="cursor-pointer text-small font-semibold text-link">
                    {t('companyPortal.settings.documents.history')}
                  </summary>
                  <ul className="mt-2 flex flex-col gap-2">
                    {data.history.map((d) => (
                      <DocumentRow key={d.id} doc={d} />
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}
        </QueryState>
      </SettingsCard>
      {canEdit && (
        <SettingsCard
          title={t('companyPortal.settings.documents.replace')}
          description={t('companyPortal.settings.documents.replaceNote')}
        >
          <form
            className="grid gap-3 sm:grid-cols-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (file) upload.mutate(undefined);
            }}
          >
            <Select
              label={t('companyPortal.settings.documents.type')}
              options={EXPIRING_DOCUMENT_TYPES.map((v) => ({
                value: v,
                label: t(`companyPortal.settings.documents.types.${v}`),
              }))}
              value={type}
              onChange={(e) => setType(e.target.value as ExpiringDocumentType)}
            />
            <Input
              type="date"
              label={t('companyPortal.settings.documents.expiry')}
              hint={t('companyPortal.settings.documents.expiryHint')}
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
            />
            <Input
              type="file"
              accept="application/pdf,image/jpeg,image/png"
              label={t('companyPortal.settings.documents.file')}
              hint={t('companyPortal.settings.documents.fileHint')}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            <Button
              type="submit"
              shape="form"
              disabled={!file}
              loading={upload.isPending}
              className="self-start"
            >
              {t('companyPortal.settings.documents.upload')}
            </Button>
          </form>
        </SettingsCard>
      )}
    </>
  );
}

// ── 8.5 contact, 8.8 privacy, 8.9 submission ───────────────────────────────────────────

export function ContactTab() {
  const contact = useSettings('contact', companyApi.getContact);
  return <QueryState query={contact}>{(data) => <ContactForm data={data} />}</QueryState>;
}

function ContactForm({ data }: { data: Awaited<ReturnType<typeof companyApi.getContact>> }) {
  const { t } = useTranslation();
  const err = useFieldError();
  const canEdit = Boolean(usePermission('profile'));
  const form = useZodForm(companyContactSettingsSchema, {
    defaultValues: {
      contactEmail: data.contactEmail,
      contactPhone: data.contactPhone,
      whatsapp: data.whatsapp ?? '',
      operationsEmail: data.operationsEmail ?? '',
    },
  });
  const { register, handleSubmit, control, formState, reset } = form;
  const save = useSave(companyApi.updateContact, { onDone: () => reset(form.getValues()) });
  return (
    <SettingsCard
      title={t('companyPortal.settings.tabs.contact')}
      description={t('companyPortal.settings.contact.note')}
    >
      {!canEdit && <ReadOnlyNote />}
      <form
        id="contact-form"
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={handleSubmit((v) => save.mutate(v))}
      >
        <fieldset disabled={!canEdit} className="contents">
          <Input
            type="email"
            dir="ltr"
            label={t('companyPortal.settings.contact.email')}
            required
            {...register('contactEmail')}
            error={err(formState.errors.contactEmail)}
          />
          <Input
            type="email"
            dir="ltr"
            label={t('companyPortal.settings.contact.operations')}
            hint={t('companyPortal.settings.contact.operationsHint')}
            {...register('operationsEmail')}
            error={err(formState.errors.operationsEmail)}
          />
          <Controller
            control={control}
            name="contactPhone"
            render={({ field }) => (
              <PhoneInput
                label={t('companyPortal.settings.contact.phone')}
                required
                value={field.value}
                onChange={field.onChange}
                onBlur={field.onBlur}
                error={err(formState.errors.contactPhone)}
                disabled={!canEdit}
              />
            )}
          />
          <Controller
            control={control}
            name="whatsapp"
            render={({ field }) => (
              <PhoneInput
                label={t('companyPortal.settings.contact.whatsapp')}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                error={err(formState.errors.whatsapp)}
                disabled={!canEdit}
              />
            )}
          />
        </fieldset>
      </form>
      {canEdit && (
        <SaveBar
          form="contact-form"
          dirty={hasChanges(formState.dirtyFields)}
          saving={save.isPending}
        />
      )}
    </SettingsCard>
  );
}

export function PrivacyTab() {
  const { t } = useTranslation();
  const account = useCompanyAccount().data;
  const canEdit = usePermission('privacy');
  const save = useSave(companyApi.updatePrivacy);
  if (!account) return null;
  return (
    <SettingsCard
      title={t('companyPortal.settings.tabs.privacy')}
      description={t('companyPortal.settings.privacy.note')}
    >
      {!canEdit && <ReadOnlyNote />}
      <Switch
        label={t('companyPortal.settings.privacy.hideOffers')}
        checked={account.hideOffers}
        disabled={!canEdit || save.isPending}
        onChange={(e) => save.mutate({ hideOffers: e.target.checked })}
      />
      <p className="text-caption text-muted">{t('companyPortal.settings.privacy.logged')}</p>
    </SettingsCard>
  );
}

export function SubmissionTab() {
  const { t } = useTranslation();
  const account = useCompanyAccount().data;
  if (!account) return null;
  const allowed = account.offerSubmission === 'allowed';
  return (
    <SettingsCard title={t('companyPortal.settings.tabs.submission')}>
      <StatusPill
        tone={allowed ? 'success' : 'error'}
        label={t(`companyPortal.settings.submission.${account.offerSubmission}`)}
      />
      {!allowed && account.suspensionReason && (
        <p className="text-small text-body">
          {t(`companyPortal.settings.submission.reason.${account.suspensionReason}`)}
        </p>
      )}
      <p className="text-caption text-muted">{t('companyPortal.settings.submission.readOnly')}</p>
    </SettingsCard>
  );
}
