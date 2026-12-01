import type { ReactNode } from 'react';
import { Controller } from 'react-hook-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  changePasswordSchema,
  companyContactSchema,
  type ChangePasswordInput,
  type CompanyAccount,
  type CompanyContactInput,
} from '@mirhalgo/shared';
import {
  Alert,
  Button,
  Input,
  PasswordInput,
  PhoneInput,
  QueryState,
  Switch,
  cardClasses,
} from '../../../components/ui';
import { errorKey } from '../../../lib/apiClient';
import { flags } from '../../../lib/env';
import { hasChanges, useZodForm } from '../../../lib/forms';
import { useUnsavedChangesGuard } from '../../../lib/useUnsavedChangesGuard';
import { companyApi } from '../../../services/api/company';
import { companyKeys, useCompanyAccount } from '../../../services/api/companyQueries';
import { StatusPill } from '../../portal/components/StatusBadge';
import { CompanyPageHeader } from '../components/common';

/*
 * Account settings (MW_004 spec B9): company data (contact email / phone editable, validated),
 * offer privacy, the offer submission status (set by the administration), the password
 * (current + new + confirm, the sign-up policy). The saves stay mocked (MW_005 plan Q2); the
 * submission status is real and set with `approve-company --suspend | --allow` (plan Q3).
 */

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className={cardClasses({ className: 'flex flex-col gap-4 p-5' })}>
      <h2 className="text-h3">{title}</h2>
      {children}
    </section>
  );
}

/** Invalidates the whole company portal (badges, KPIs, the activity log follow). */
function useRefreshPortal() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: companyKeys.all });
}

function CompanyData({ account }: { account: CompanyAccount }) {
  const { t } = useTranslation();
  const refresh = useRefreshPortal();
  const defaults = { contactEmail: account.contactEmail, contactPhone: account.contactPhone };
  const form = useZodForm(companyContactSchema, { defaultValues: defaults });
  const { errors, dirtyFields } = form.formState;
  const guard = useUnsavedChangesGuard(hasChanges(dirtyFields));
  const save = useMutation({
    mutationFn: (input: CompanyContactInput) => companyApi.updateContact(input),
    onSuccess: async (saved) => {
      form.reset({ contactEmail: saved.contactEmail, contactPhone: saved.contactPhone });
      toast.success(t('companyPortal.settings.contactSaved'));
      await refresh();
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  const activity = [
    ...account.activities.map((a) => t(`companyPortal.settings.activities.${a}`)),
  ].join('، ');
  const scope = account.internationalScope
    ? ` (${t(`companyPortal.settings.scopes.${account.internationalScope}`)})`
    : '';

  return (
    <Block title={t('companyPortal.settings.company')}>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div>
          <dt className="text-caption text-muted">{t('companyPortal.settings.legalName')}</dt>
          <dd className="text-base font-semibold text-heading">{account.legalName}</dd>
        </div>
        <div>
          <dt className="text-caption text-muted">{t('companyPortal.settings.activity')}</dt>
          <dd className="text-base font-semibold text-heading">
            {activity}
            {scope}
          </dd>
        </div>
      </dl>
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => save.mutate(values))}
        className="grid gap-4 sm:grid-cols-2"
      >
        <Input
          label={t('companyPortal.settings.contactEmail')}
          type="email"
          dir="ltr"
          autoComplete="email"
          required
          error={errors.contactEmail?.message}
          {...form.register('contactEmail')}
        />
        <Controller
          control={form.control}
          name="contactPhone"
          render={({ field }) => (
            <PhoneInput
              label={t('companyPortal.settings.contactPhone')}
              required
              error={errors.contactPhone?.message}
              {...field}
            />
          )}
        />
        <p className="text-caption text-muted sm:col-span-2">
          {t('companyPortal.settings.contactNote')}
        </p>
        <Button type="submit" shape="form" className="justify-self-start" loading={save.isPending}>
          {t('companyPortal.settings.save')}
        </Button>
      </form>
      {guard.dialog}
    </Block>
  );
}

function OfferPrivacy({ account }: { account: CompanyAccount }) {
  const { t } = useTranslation();
  const refresh = useRefreshPortal();
  const update = useMutation({
    mutationFn: (hideOffers: boolean) => companyApi.updatePrivacy({ hideOffers }),
    onSuccess: async (saved) => {
      toast.success(
        t(
          saved.hideOffers
            ? 'companyPortal.settings.privacyOn'
            : 'companyPortal.settings.privacyOff',
        ),
      );
      await refresh(); // the activity log records the change
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  return (
    <Block title={t('companyPortal.settings.privacy')}>
      <Switch
        label={t('companyPortal.settings.hideOffers')}
        checked={update.isPending ? update.variables : account.hideOffers}
        disabled={update.isPending}
        onChange={(event) => update.mutate(event.target.checked)}
      />
      <p className="text-small text-muted">{t('companyPortal.settings.privacyNote')}</p>
    </Block>
  );
}

function SubmissionStatus({ account }: { account: CompanyAccount }) {
  const { t } = useTranslation();
  const allowed = account.offerSubmission === 'allowed';
  return (
    <Block title={t('companyPortal.settings.submission')}>
      {/* a wrapper keeps the pill its own size (the block is a column) */}
      <div>
        <StatusPill
          tone={allowed ? 'success' : 'error'}
          label={t(`companyPortal.settings.submissionStatus.${account.offerSubmission}`)}
        />
      </div>
      <p className="text-small text-muted">{t('companyPortal.settings.submissionNote')}</p>
    </Block>
  );
}

const EMPTY_PASSWORD: ChangePasswordInput = {
  currentPassword: '',
  password: '',
  confirmPassword: '',
};

function Password() {
  const { t } = useTranslation();
  const refresh = useRefreshPortal();
  const form = useZodForm(changePasswordSchema, { defaultValues: EMPTY_PASSWORD });
  const { errors } = form.formState;
  const change = useMutation({
    mutationFn: (input: ChangePasswordInput) => companyApi.changePassword(input),
    onSuccess: async () => {
      form.reset(EMPTY_PASSWORD);
      toast.success(t('companyPortal.settings.passwordChanged'));
      await refresh();
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  return (
    <Block title={t('companyPortal.settings.password')}>
      <form
        noValidate
        onSubmit={form.handleSubmit((values) => change.mutate(values))}
        className="grid gap-4 sm:grid-cols-2"
      >
        <div className="sm:col-span-2 sm:max-w-sm">
          <PasswordInput
            label={t('companyPortal.settings.currentPassword')}
            autoComplete="current-password"
            required
            error={errors.currentPassword?.message}
            {...form.register('currentPassword')}
          />
        </div>
        <PasswordInput
          label={t('companyPortal.settings.newPassword')}
          autoComplete="new-password"
          showStrength
          required
          error={errors.password?.message}
          {...form.register('password')}
        />
        <PasswordInput
          label={t('companyPortal.settings.confirmPassword')}
          autoComplete="new-password"
          required
          error={errors.confirmPassword?.message}
          {...form.register('confirmPassword')}
        />
        <Button
          type="submit"
          shape="form"
          className="justify-self-start"
          loading={change.isPending}
        >
          {t('companyPortal.settings.changePassword')}
        </Button>
      </form>
    </Block>
  );
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const account = useCompanyAccount();
  return (
    <>
      <CompanyPageHeader title={t('companyPortal.nav.settings')} />
      <QueryState query={account}>
        {(data) => (
          <div className="flex flex-col gap-6">
            {/* the saves are mocked (out of scope): without mocks they would 404 */}
            {flags.useMocks ? (
              <>
                <CompanyData account={data} />
                <OfferPrivacy account={data} />
              </>
            ) : (
              <Alert tone="info">{t('companyPortal.settings.comingSoon')}</Alert>
            )}
            <SubmissionStatus account={data} />
            {flags.useMocks && <Password />}
          </div>
        )}
      </QueryState>
    </>
  );
}
