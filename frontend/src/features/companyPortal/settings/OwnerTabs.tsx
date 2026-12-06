import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CreditCard, FileText } from 'lucide-react';
import {
  ASSIGNABLE_ROLES,
  billingProfileSchema,
  deactivateCompanySchema,
  inviteMemberSchema,
  type AssignableRole,
  type BillingProfile,
  type BillingProfileInput,
  type CompanyMember,
} from '@mirhalgo/shared';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Input,
  PasswordInput,
  QueryState,
  Select,
  Textarea,
} from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { hasChanges, useZodForm } from '../../../lib/forms';
import { companyApi } from '../../../services/api/company';
import { useCompanyAccount, useSettings } from '../../../services/api/companyQueries';
import { useAuth } from '../../auth/hooks/useAuth';
import { useCompanyMoney } from '../companyFormat';
import { SaveBar, SettingsCard } from './common';
import { useFieldError, useSave } from './hooks';

// ── 8.6 team (spec §3) ──────────────────────────────────────────────────────────────────

type Pending = { kind: 'remove' | 'deactivate'; member: CompanyMember } | null;

export function TeamTab() {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const err = useFieldError();
  const me = useCompanyAccount().data?.member;
  const team = useSettings('team', companyApi.getTeam);
  const [pending, setPending] = useState<Pending>(null);
  const [transferTo, setTransferTo] = useState('');
  const [transferPassword, setTransferPassword] = useState('');
  const invite = useZodForm(inviteMemberSchema, {
    defaultValues: { email: '', firstName: '', lastName: '', role: 'agent' },
  });
  const sendInvite = useSave(companyApi.invite, {
    success: 'companyPortal.settings.team.invited',
    onDone: () => invite.reset(),
  });
  const update = useSave(
    ({ id, ...input }: { id: string; role?: AssignableRole; status?: 'active' | 'deactivated' }) =>
      companyApi.updateMember(id, input),
  );
  const remove = useSave(companyApi.removeMember, {
    success: 'companyPortal.settings.team.removed',
  });
  const resend = useSave(companyApi.resendInvitation, {
    success: 'companyPortal.settings.team.resent',
  });
  const revoke = useSave(companyApi.revokeInvitation, {
    success: 'companyPortal.settings.team.revoked',
  });
  const transfer = useSave(companyApi.transferOwnership, {
    success: 'companyPortal.settings.team.transferred',
  });

  return (
    <QueryState query={team}>
      {(data) => {
        const managers = data.members.filter((m) => m.role === 'manager' && m.status === 'active');
        const full = data.members.length + data.invitations.length >= data.maxMembers;
        return (
          <>
            <SettingsCard
              title={t('companyPortal.settings.team.members')}
              description={t('companyPortal.settings.team.count', {
                count: data.members.length,
                max: data.maxMembers,
              })}
            >
              <ul className="flex flex-col gap-2">
                {data.members.map((m) => (
                  <li
                    key={m.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-slate-200 p-3"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="text-small font-semibold text-heading">
                        {m.firstName} {m.lastName}{' '}
                        {m.id === me?.id && (
                          <Badge variant="chip">{t('companyPortal.settings.team.you')}</Badge>
                        )}
                        {m.status === 'deactivated' && (
                          <Badge variant="chip">
                            {t('companyPortal.settings.team.deactivated')}
                          </Badge>
                        )}
                      </span>
                      <span className="text-caption text-muted" dir="ltr">
                        {m.email}
                      </span>
                      <span className="text-caption text-muted">
                        {t('companyPortal.settings.team.joined', { date: formatDate(m.joinedAt) })}
                        {m.lastLoginAt &&
                          ` · ${t('companyPortal.settings.team.lastLogin', { date: formatDate(m.lastLoginAt) })}`}
                      </span>
                    </span>
                    {m.role === 'owner' || m.id === me?.id ? (
                      <Badge variant="chip">{t(`companyPortal.roles.${m.role}`)}</Badge>
                    ) : (
                      <span className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={t('companyPortal.settings.team.roleFor', {
                            name: m.firstName,
                          })}
                          className="h-10 rounded-sm border border-slate-200 bg-white px-2 text-small"
                          value={m.role}
                          onChange={(e) =>
                            update.mutate({ id: m.id, role: e.target.value as AssignableRole })
                          }
                        >
                          {ASSIGNABLE_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {t(`companyPortal.roles.${r}`)}
                            </option>
                          ))}
                        </select>
                        {m.status === 'active' ? (
                          <Button
                            variant="secondary"
                            shape="form"
                            className="h-10 px-3 text-small"
                            onClick={() => setPending({ kind: 'deactivate', member: m })}
                          >
                            {t('companyPortal.settings.team.deactivate')}
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            shape="form"
                            className="h-10 px-3 text-small"
                            onClick={() => update.mutate({ id: m.id, status: 'active' })}
                          >
                            {t('companyPortal.settings.team.reactivate')}
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          shape="form"
                          className="h-10 px-3 text-small text-error"
                          onClick={() => setPending({ kind: 'remove', member: m })}
                        >
                          {t('companyPortal.settings.team.remove')}
                        </Button>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </SettingsCard>

            <SettingsCard
              title={t('companyPortal.settings.team.invite')}
              description={t('companyPortal.settings.team.inviteNote')}
            >
              {full && <Alert tone="info">{t('companyPortal.settings.team.full')}</Alert>}
              <form
                noValidate
                className="grid gap-3 sm:grid-cols-2"
                onSubmit={invite.handleSubmit((v) => sendInvite.mutate(v))}
              >
                <fieldset disabled={full} className="contents">
                  <Input
                    type="email"
                    dir="ltr"
                    label={t('companyPortal.settings.team.email')}
                    required
                    {...invite.register('email')}
                    error={err(invite.formState.errors.email)}
                  />
                  <Select
                    label={t('companyPortal.settings.team.role')}
                    options={ASSIGNABLE_ROLES.map((r) => ({
                      value: r,
                      label: t(`companyPortal.roles.${r}`),
                    }))}
                    {...invite.register('role')}
                  />
                  <Input
                    label={t('companyPortal.settings.account.firstName')}
                    required
                    {...invite.register('firstName')}
                    error={err(invite.formState.errors.firstName)}
                  />
                  <Input
                    label={t('companyPortal.settings.account.lastName')}
                    required
                    {...invite.register('lastName')}
                    error={err(invite.formState.errors.lastName)}
                  />
                  <Button
                    type="submit"
                    shape="form"
                    className="self-start"
                    loading={sendInvite.isPending}
                  >
                    {t('companyPortal.settings.team.send')}
                  </Button>
                </fieldset>
              </form>
              {data.invitations.length > 0 && (
                <>
                  <h3 className="text-small font-semibold">
                    {t('companyPortal.settings.team.pending')}
                  </h3>
                  <ul className="flex flex-col gap-2">
                    {data.invitations.map((inv) => (
                      <li
                        key={inv.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-slate-200 p-3"
                      >
                        <span className="flex flex-col">
                          <span className="text-small font-semibold">
                            {inv.firstName} {inv.lastName} · {t(`companyPortal.roles.${inv.role}`)}
                          </span>
                          <span className="text-caption text-muted" dir="ltr">
                            {inv.email}
                          </span>
                          <span className="text-caption text-muted">
                            {inv.status === 'expired'
                              ? t('companyPortal.settings.team.expired')
                              : t('companyPortal.settings.team.expires', {
                                  date: formatDate(inv.expiresAt),
                                })}
                          </span>
                        </span>
                        <span className="flex gap-2">
                          <Button
                            variant="secondary"
                            shape="form"
                            className="h-10 px-3 text-small"
                            onClick={() => resend.mutate(inv.id)}
                          >
                            {t('companyPortal.settings.team.resend')}
                          </Button>
                          <Button
                            variant="ghost"
                            shape="form"
                            className="h-10 px-3 text-small text-error"
                            onClick={() => revoke.mutate(inv.id)}
                          >
                            {t('companyPortal.settings.team.revoke')}
                          </Button>
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </SettingsCard>

            <SettingsCard
              title={t('companyPortal.settings.team.transfer')}
              description={t('companyPortal.settings.team.transferNote')}
            >
              {managers.length === 0 ? (
                <p className="text-small text-muted">
                  {t('companyPortal.settings.team.noManagers')}
                </p>
              ) : (
                <form
                  className="grid gap-3 sm:grid-cols-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (transferTo && transferPassword)
                      transfer.mutate({ memberId: transferTo, password: transferPassword });
                  }}
                >
                  <Select
                    label={t('companyPortal.settings.team.newOwner')}
                    placeholder={t('companyPortal.support.choose')}
                    options={managers.map((m) => ({
                      value: m.id,
                      label: `${m.firstName} ${m.lastName}`,
                    }))}
                    value={transferTo}
                    onChange={(e) => setTransferTo(e.target.value)}
                  />
                  <PasswordInput
                    label={t('companyPortal.settings.account.currentPassword')}
                    autoComplete="current-password"
                    value={transferPassword}
                    onChange={(e) => setTransferPassword(e.target.value)}
                  />
                  <Button
                    type="submit"
                    variant="secondary"
                    shape="form"
                    className="self-end"
                    disabled={!transferTo || !transferPassword}
                    loading={transfer.isPending}
                  >
                    {t('companyPortal.settings.team.transferAction')}
                  </Button>
                </form>
              )}
            </SettingsCard>

            {pending && (
              <ConfirmDialog
                title={t(`companyPortal.settings.team.${pending.kind}Title`, {
                  name: pending.member.firstName,
                })}
                description={t(`companyPortal.settings.team.${pending.kind}Text`)}
                confirmLabel={t(`companyPortal.settings.team.${pending.kind}`)}
                cancelLabel={t('ui.cancel')}
                tone="danger"
                onConfirm={() => {
                  if (pending.kind === 'remove') remove.mutate(pending.member.id);
                  else update.mutate({ id: pending.member.id, status: 'deactivated' });
                  setPending(null);
                }}
                onCancel={() => setPending(null)}
              />
            )}
          </>
        );
      }}
    </QueryState>
  );
}

// ── 8.11 billing (payments are off) ─────────────────────────────────────────────────────

export function BillingTab() {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const money = useCompanyMoney();
  const profile = useSettings('billing', companyApi.getBillingProfile);
  const invoices = useSettings('invoices', companyApi.listInvoices);
  return (
    <>
      <QueryState query={profile}>{(data) => <BillingForm data={data} />}</QueryState>
      <SettingsCard title={t('companyPortal.settings.billing.methods')}>
        <div className="flex items-center gap-3 text-small text-muted">
          <CreditCard aria-hidden="true" className="size-5" />
          {t('companyPortal.settings.billing.methodsSoon')}
        </div>
      </SettingsCard>
      <SettingsCard title={t('companyPortal.settings.billing.invoices')}>
        <QueryState
          query={invoices}
          isEmpty={(list) => list.length === 0}
          empty={
            <EmptyState icon={FileText} title={t('companyPortal.settings.billing.noInvoices')} />
          }
        >
          {(list) => (
            <ul className="flex flex-col gap-2">
              {list.map((inv) => (
                <li
                  key={inv.id}
                  className="flex justify-between gap-2 rounded-sm border border-slate-200 p-3 text-small"
                >
                  <span dir="ltr">{inv.number}</span>
                  <span>{inv.issuedAt ? formatDate(inv.issuedAt) : '—'}</span>
                  <span className="font-semibold">{money(inv.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </SettingsCard>
    </>
  );
}

function BillingForm({ data }: { data: BillingProfile | null }) {
  const { t } = useTranslation();
  const err = useFieldError();
  const form = useZodForm(billingProfileSchema, {
    defaultValues: {
      legalName: data?.legalName ?? '',
      taxNumber: data?.taxNumber ?? '',
      address: data?.address ?? '',
      email: data?.email ?? '',
    },
  });
  const save = useSave(companyApi.updateBillingProfile, {
    onDone: () => form.reset(form.getValues()),
  });
  const e = form.formState.errors;
  return (
    <SettingsCard
      title={t('companyPortal.settings.billing.profile')}
      description={t('companyPortal.settings.billing.note')}
    >
      <form
        id="billing-form"
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={form.handleSubmit((v) => save.mutate(v as BillingProfileInput))}
      >
        <Input
          label={t('companyPortal.settings.billing.legalName')}
          required
          {...form.register('legalName')}
          error={err(e.legalName)}
        />
        <Input
          label={t('companyPortal.settings.billing.taxNumber')}
          dir="ltr"
          {...form.register('taxNumber')}
          error={err(e.taxNumber)}
        />
        <Input
          type="email"
          dir="ltr"
          label={t('companyPortal.settings.billing.email')}
          required
          {...form.register('email')}
          error={err(e.email)}
        />
        <Textarea
          label={t('companyPortal.settings.billing.address')}
          required
          {...form.register('address')}
          error={err(e.address)}
        />
      </form>
      <SaveBar
        form="billing-form"
        dirty={hasChanges(form.formState.dirtyFields)}
        saving={save.isPending}
      />
    </SettingsCard>
  );
}

// ── 8.12 danger zone ────────────────────────────────────────────────────────────────────

export function DangerTab() {
  const { t } = useTranslation();
  const err = useFieldError();
  const { signOut } = useAuth();
  const account = useCompanyAccount().data;
  const [confirm, setConfirm] = useState(false);
  const form = useZodForm(deactivateCompanySchema, {
    defaultValues: { password: '', companyName: '' },
  });
  const deactivate = useSave(companyApi.deactivate, {
    success: 'companyPortal.settings.danger.done',
    onDone: () => void signOut(),
  });
  return (
    <SettingsCard
      title={t('companyPortal.settings.danger.title')}
      description={t('companyPortal.settings.danger.note')}
    >
      <Alert tone="error">{t('companyPortal.settings.danger.warning')}</Alert>
      <form
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={form.handleSubmit(() => setConfirm(true))}
      >
        <Input
          label={t('companyPortal.settings.danger.typeName', { name: account?.legalName ?? '' })}
          required
          {...form.register('companyName')}
          error={err(form.formState.errors.companyName)}
        />
        <PasswordInput
          label={t('companyPortal.settings.account.currentPassword')}
          required
          autoComplete="current-password"
          {...form.register('password')}
          error={err(form.formState.errors.password)}
        />
        <Button
          type="submit"
          variant="danger"
          shape="form"
          className="self-start"
          loading={deactivate.isPending}
        >
          {t('companyPortal.settings.danger.action')}
        </Button>
      </form>
      {confirm && (
        <ConfirmDialog
          title={t('companyPortal.settings.danger.confirmTitle')}
          description={t('companyPortal.settings.danger.confirmText')}
          confirmLabel={t('companyPortal.settings.danger.action')}
          cancelLabel={t('ui.cancel')}
          tone="danger"
          onConfirm={() => {
            setConfirm(false);
            deactivate.mutate(form.getValues());
          }}
          onCancel={() => setConfirm(false)}
        />
      )}
    </SettingsCard>
  );
}
