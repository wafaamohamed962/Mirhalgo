import { useState } from 'react';
import { Controller } from 'react-hook-form';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import {
  COMPANY_PREFERENCE_TYPES,
  CURRENCY_CODES,
  OFFER_VALIDITY,
  SETTINGS_LIMITS,
  accountNameSchema,
  changePasswordSchema,
  emailChangeSchema,
  phoneChangeSchema,
  type NotificationPreferences,
  type PreferencesSettings,
} from '@mirhalgo/shared';
import {
  Badge,
  Button,
  Input,
  OtpInput,
  PasswordInput,
  PhoneInput,
  QueryState,
  Select,
  Switch,
  Textarea,
} from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { hasChanges, useZodForm } from '../../../lib/forms';
import { companyApi } from '../../../services/api/company';
import { useSettings } from '../../../services/api/companyQueries';
import { SaveBar, SettingsCard } from './common';
import { useFieldError, useSave } from './hooks';

// ── 8.4 account & login (the current member) ───────────────────────────────────────────

function NameForm({ firstName, lastName }: { firstName: string; lastName: string }) {
  const { t } = useTranslation();
  const err = useFieldError();
  const form = useZodForm(accountNameSchema, { defaultValues: { firstName, lastName } });
  const save = useSave(companyApi.updateName, { onDone: () => form.reset(form.getValues()) });
  return (
    <SettingsCard title={t('companyPortal.settings.account.name')}>
      <form
        id="name-form"
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Input
          label={t('companyPortal.settings.account.firstName')}
          required
          {...form.register('firstName')}
          error={err(form.formState.errors.firstName)}
        />
        <Input
          label={t('companyPortal.settings.account.lastName')}
          required
          {...form.register('lastName')}
          error={err(form.formState.errors.lastName)}
        />
      </form>
      <SaveBar
        form="name-form"
        dirty={hasChanges(form.formState.dirtyFields)}
        saving={save.isPending}
      />
    </SettingsCard>
  );
}

function EmailForm({ email, pendingEmail }: { email: string; pendingEmail: string | null }) {
  const { t } = useTranslation();
  const err = useFieldError();
  const [code, setCode] = useState('');
  const form = useZodForm(emailChangeSchema, { defaultValues: { email: '', currentPassword: '' } });
  const start = useSave(companyApi.startEmailChange, {
    success: 'companyPortal.settings.account.codeSent',
    onDone: () => form.reset(),
  });
  const verify = useSave(companyApi.verifyEmailChange, {
    success: 'companyPortal.settings.account.emailChanged',
    onDone: () => setCode(''),
  });
  return (
    <SettingsCard
      title={t('companyPortal.settings.account.email')}
      description={t('companyPortal.settings.account.emailNote')}
    >
      <p dir="ltr" className="text-small font-semibold text-heading rtl:text-end">
        {email}
      </p>
      {pendingEmail ? (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.length === 6) verify.mutate(code);
          }}
        >
          <p className="text-small text-body">
            {t('companyPortal.settings.account.enterCode', { email: pendingEmail })}
          </p>
          <OtpInput
            value={code}
            onChange={setCode}
            label={t('companyPortal.settings.account.code')}
          />
          <Button
            type="submit"
            shape="form"
            className="self-start"
            disabled={code.length !== 6}
            loading={verify.isPending}
          >
            {t('companyPortal.settings.account.confirmEmail')}
          </Button>
        </form>
      ) : (
        <form
          noValidate
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={form.handleSubmit((v) => start.mutate(v))}
        >
          <Input
            type="email"
            dir="ltr"
            label={t('companyPortal.settings.account.newEmail')}
            required
            {...form.register('email')}
            error={err(form.formState.errors.email)}
          />
          <PasswordInput
            label={t('companyPortal.settings.account.currentPassword')}
            required
            autoComplete="current-password"
            {...form.register('currentPassword')}
            error={err(form.formState.errors.currentPassword)}
          />
          <Button type="submit" shape="form" className="self-start" loading={start.isPending}>
            {t('companyPortal.settings.account.sendCode')}
          </Button>
        </form>
      )}
    </SettingsCard>
  );
}

function PhoneForm({ phone }: { phone: string }) {
  const { t } = useTranslation();
  const err = useFieldError();
  const form = useZodForm(phoneChangeSchema, { defaultValues: { phone, currentPassword: '' } });
  const save = useSave(companyApi.changePhone, {
    onDone: (r) => form.reset({ phone: r.phone, currentPassword: '' }),
  });
  return (
    <SettingsCard title={t('companyPortal.settings.account.phone')}>
      <form
        id="phone-form"
        noValidate
        className="grid gap-4 sm:grid-cols-2"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <Controller
          control={form.control}
          name="phone"
          render={({ field }) => (
            <PhoneInput
              label={t('companyPortal.settings.account.phone')}
              required
              value={field.value}
              onChange={field.onChange}
              onBlur={field.onBlur}
              error={err(form.formState.errors.phone)}
            />
          )}
        />
        <PasswordInput
          label={t('companyPortal.settings.account.currentPassword')}
          required
          autoComplete="current-password"
          {...form.register('currentPassword')}
          error={err(form.formState.errors.currentPassword)}
        />
      </form>
      <SaveBar
        form="phone-form"
        dirty={Boolean(form.formState.dirtyFields.phone)}
        saving={save.isPending}
      />
    </SettingsCard>
  );
}

function PasswordForm() {
  const { t } = useTranslation();
  const err = useFieldError();
  const form = useZodForm(changePasswordSchema, {
    defaultValues: { currentPassword: '', password: '', confirmPassword: '' },
  });
  const save = useSave(companyApi.changePassword, {
    success: 'companyPortal.settings.account.passwordChanged',
    onDone: () => form.reset(),
  });
  return (
    <SettingsCard
      title={t('companyPortal.settings.account.password')}
      description={t('companyPortal.settings.account.passwordNote')}
    >
      <form
        noValidate
        className="grid gap-4 sm:grid-cols-3"
        onSubmit={form.handleSubmit((v) => save.mutate(v))}
      >
        <PasswordInput
          label={t('companyPortal.settings.account.currentPassword')}
          required
          autoComplete="current-password"
          {...form.register('currentPassword')}
          error={err(form.formState.errors.currentPassword)}
        />
        <PasswordInput
          label={t('companyPortal.settings.account.newPassword')}
          required
          showStrength
          autoComplete="new-password"
          {...form.register('password')}
          error={err(form.formState.errors.password)}
        />
        <PasswordInput
          label={t('companyPortal.settings.account.confirmPassword')}
          required
          autoComplete="new-password"
          {...form.register('confirmPassword')}
          error={err(form.formState.errors.confirmPassword)}
        />
        <Button type="submit" shape="form" className="self-start" loading={save.isPending}>
          {t('companyPortal.settings.account.changePassword')}
        </Button>
      </form>
    </SettingsCard>
  );
}

function Sessions() {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const sessions = useSettings('sessions', companyApi.listSessions);
  const logins = useSettings('logins', companyApi.listLogins);
  const queryClient = useQueryClient();
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['company', 'settings', 'sessions'] });
  const revoke = useSave(companyApi.revokeSession, {
    success: 'companyPortal.settings.account.signedOut',
    onDone: () => void refresh(),
  });
  const revokeAll = useSave(companyApi.revokeOtherSessions, {
    success: 'companyPortal.settings.account.signedOutAll',
    onDone: () => void refresh(),
  });
  return (
    <>
      <SettingsCard title={t('companyPortal.settings.account.sessions')}>
        <QueryState query={sessions}>
          {(list) => (
            <ul className="flex flex-col gap-2">
              {list.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-slate-200 p-3"
                >
                  <span className="flex flex-col">
                    <span className="text-small font-semibold text-heading">
                      {s.browser} · {s.device}{' '}
                      {s.current && (
                        <Badge variant="chip">
                          {t('companyPortal.settings.account.thisDevice')}
                        </Badge>
                      )}
                    </span>
                    <span className="text-caption text-muted" dir="auto">
                      {s.ip ?? '—'} ·{' '}
                      {t('companyPortal.settings.account.lastActive', {
                        date: formatDate(s.lastActiveAt, true),
                      })}
                    </span>
                  </span>
                  {!s.current && (
                    <Button
                      variant="ghost"
                      shape="form"
                      className="h-10 px-3 text-small"
                      loading={revoke.isPending && revoke.variables === s.id}
                      onClick={() => revoke.mutate(s.id)}
                    >
                      {t('companyPortal.settings.account.signOut')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </QueryState>
        <Button
          variant="secondary"
          shape="form"
          className="self-start"
          loading={revokeAll.isPending}
          onClick={() => revokeAll.mutate(undefined)}
        >
          {t('companyPortal.settings.account.signOutOthers')}
        </Button>
      </SettingsCard>
      <SettingsCard title={t('companyPortal.settings.account.logins')}>
        <QueryState query={logins}>
          {(list) => (
            <table className="w-full text-small">
              <thead className="text-muted">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    {t('companyPortal.settings.account.when')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('companyPortal.settings.account.device')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    IP
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('companyPortal.settings.account.result')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((l) => (
                  <tr key={l.id} className="border-t border-slate-200">
                    <td className="p-2">{formatDate(l.at, true)}</td>
                    <td className="p-2">
                      {l.browser} · {l.device}
                    </td>
                    <td className="p-2" dir="ltr">
                      {l.ip ?? '—'}
                    </td>
                    <td className="p-2">
                      {t(
                        l.success
                          ? 'companyPortal.settings.account.success'
                          : 'companyPortal.settings.account.failure',
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </QueryState>
      </SettingsCard>
    </>
  );
}

export function AccountTab() {
  const { t } = useTranslation();
  const account = useSettings('account', companyApi.getAccountSettings);
  return (
    <QueryState query={account}>
      {(data) => (
        <>
          <NameForm
            key={`${data.firstName}${data.lastName}`}
            firstName={data.firstName}
            lastName={data.lastName}
          />
          <EmailForm email={data.email} pendingEmail={data.pendingEmail} />
          <PhoneForm key={data.phone} phone={data.phone} />
          <PasswordForm />
          <Sessions />
          <SettingsCard title={t('companyPortal.settings.account.twoFactor')}>
            <Badge variant="chip">{t('companyPortal.settings.account.comingSoon')}</Badge>
          </SettingsCard>
        </>
      )}
    </QueryState>
  );
}

// ── 8.7 notifications ───────────────────────────────────────────────────────────────────

export function NotificationsTab() {
  const prefs = useSettings('notifications', companyApi.getNotificationPrefs);
  return (
    <QueryState query={prefs}>
      {(data) => <PrefsMatrix key={JSON.stringify(data)} data={data} />}
    </QueryState>
  );
}

function PrefsMatrix({ data }: { data: NotificationPreferences }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(data);
  const save = useSave(companyApi.updateNotificationPrefs);
  const dirty = JSON.stringify(value) !== JSON.stringify(data);
  const toggle = (type: keyof NotificationPreferences['events'], channel: 'inApp' | 'email') =>
    setValue((v) => ({
      ...v,
      events: { ...v.events, [type]: { ...v.events[type], [channel]: !v.events[type][channel] } },
    }));
  return (
    <SettingsCard
      title={t('companyPortal.settings.tabs.notifications')}
      description={t('companyPortal.settings.notifications.note')}
    >
      <form
        id="prefs-form"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(value);
        }}
        className="flex flex-col gap-4"
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-small">
            <thead className="text-muted">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('companyPortal.settings.notifications.event')}
                </th>
                <th scope="col" className="p-2">
                  {t('companyPortal.settings.notifications.inApp')}
                </th>
                <th scope="col" className="p-2">
                  {t('companyPortal.settings.notifications.email')}
                </th>
              </tr>
            </thead>
            <tbody>
              {COMPANY_PREFERENCE_TYPES.map((type) => (
                <tr key={type} className="border-t border-slate-200">
                  <th scope="row" className="p-2 text-start font-normal">
                    {t(`notifications.types.${type}`)}
                  </th>
                  {(['inApp', 'email'] as const).map((channel) => (
                    <td key={channel} className="p-2 text-center">
                      <input
                        type="checkbox"
                        className="size-5 accent-blue-600"
                        aria-label={`${t(`notifications.types.${type}`)} — ${t(`companyPortal.settings.notifications.${channel}`)}`}
                        checked={value.events[type][channel]}
                        onChange={() => toggle(type, channel)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-caption text-muted">
          {t('companyPortal.settings.notifications.security')}
        </p>
        <Switch
          label={t('companyPortal.settings.notifications.daily')}
          checked={value.dailySummary}
          onChange={(e) => setValue((v) => ({ ...v, dailySummary: e.target.checked }))}
        />
      </form>
      <SaveBar form="prefs-form" dirty={dirty} saving={save.isPending} />
    </SettingsCard>
  );
}

// ── 8.10 preferences + quick replies ────────────────────────────────────────────────────

export function PreferencesTab() {
  const prefs = useSettings('preferences', companyApi.getPreferences);
  return (
    <QueryState query={prefs}>
      {(data) => <PreferencesForm key={JSON.stringify(data)} data={data} />}
    </QueryState>
  );
}

/** The typed validity as whole days in 1–60; empty or not a number → `fallback`. */
function clampValidityDays(text: string, fallback: number): number {
  const days = Number(text);
  if (!text.trim() || !Number.isFinite(days)) return fallback;
  return Math.min(OFFER_VALIDITY.maxDays, Math.max(1, Math.round(days)));
}

function PreferencesForm({ data }: { data: PreferencesSettings }) {
  const { t } = useTranslation();
  const [value, setValue] = useState(data);
  // typed freely (it can be empty while editing); clamped on blur and on save
  const [validityText, setValidityText] = useState(String(data.preferences.defaultValidityDays));
  const save = useSave(companyApi.updatePreferences);
  const p = {
    ...value.preferences,
    defaultValidityDays: clampValidityDays(validityText, value.preferences.defaultValidityDays),
  };
  const dirty = JSON.stringify({ ...value, preferences: p }) !== JSON.stringify(data);
  const setPref = (patch: Partial<typeof p>) =>
    setValue((v) => ({ ...v, preferences: { ...v.preferences, ...patch } }));
  const commitValidity = () => {
    setPref({ defaultValidityDays: p.defaultValidityDays });
    setValidityText(String(p.defaultValidityDays));
  };
  const replies = value.quickReplies;
  const setReply = (i: number, patch: Partial<(typeof replies)[number]>) =>
    setValue((v) => ({
      ...v,
      quickReplies: v.quickReplies.map((r, k) => (k === i ? { ...r, ...patch } : r)),
    }));
  const invalid = replies.some(
    (r) => !r.title.trim() || r.text.trim().length < SETTINGS_LIMITS.quickReplyText.min,
  );
  return (
    <SettingsCard title={t('companyPortal.settings.tabs.preferences')}>
      <form
        id="preferences-form"
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          commitValidity();
          if (!invalid)
            save.mutate({
              preferences: p,
              quickReplies: replies.map(({ title, text }) => ({ title, text })),
            });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Select
            label={t('companyPortal.settings.preferences.language')}
            options={(['ar', 'en'] as const).map((value) => ({
              value,
              label: t(`companyPortal.settings.preferences.languages.${value}`),
            }))}
            value={p.language}
            onChange={(e) => setPref({ language: e.target.value as 'ar' | 'en' })}
          />
          <Select
            label={t('companyPortal.settings.preferences.currency')}
            options={CURRENCY_CODES.map((c) => ({ value: c, label: t(`money.${c}`) }))}
            value={p.defaultCurrency}
            onChange={(e) =>
              setPref({ defaultCurrency: e.target.value as typeof p.defaultCurrency })
            }
          />
          <Input
            type="number"
            min={1}
            max={OFFER_VALIDITY.maxDays}
            label={t('companyPortal.settings.preferences.validity')}
            hint={t('companyPortal.settings.preferences.validityHint')}
            value={validityText}
            onChange={(e) => setValidityText(e.target.value)}
            onBlur={commitValidity}
          />
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-1 font-semibold text-heading">
            {t('companyPortal.settings.preferences.quickReplies')}
          </legend>
          <p className="text-small text-muted">
            {t('companyPortal.settings.preferences.quickRepliesNote', {
              max: SETTINGS_LIMITS.quickReplies,
            })}
          </p>
          {replies.map((reply, i) => (
            <div
              key={i}
              className="grid gap-2 rounded-sm border border-slate-200 p-3 sm:grid-cols-[1fr_2fr_auto]"
            >
              <Input
                label={t('companyPortal.settings.preferences.replyTitle')}
                maxLength={SETTINGS_LIMITS.quickReplyTitle.max}
                value={reply.title}
                onChange={(e) => setReply(i, { title: e.target.value })}
              />
              <Textarea
                label={t('companyPortal.settings.preferences.replyText')}
                maxLength={SETTINGS_LIMITS.quickReplyText.max}
                value={reply.text}
                onChange={(e) => setReply(i, { text: e.target.value })}
              />
              <Button
                variant="ghost"
                shape="form"
                className="self-end"
                aria-label={t('companyPortal.settings.preferences.removeReply')}
                onClick={() =>
                  setValue((v) => ({
                    ...v,
                    quickReplies: v.quickReplies.filter((_, k) => k !== i),
                  }))
                }
              >
                <Trash2 aria-hidden="true" className="size-4" />
              </Button>
            </div>
          ))}
          {replies.length < SETTINGS_LIMITS.quickReplies && (
            <Button
              variant="secondary"
              shape="form"
              className="self-start"
              onClick={() =>
                setValue((v) => ({
                  ...v,
                  quickReplies: [...v.quickReplies, { id: '', title: '', text: '' }],
                }))
              }
            >
              <Plus aria-hidden="true" className="size-4" />
              {t('companyPortal.settings.preferences.addReply')}
            </Button>
          )}
          {invalid && (
            <p className="text-caption text-error">
              {t('companyPortal.settings.preferences.replyInvalid')}
            </p>
          )}
        </fieldset>
      </form>
      <SaveBar form="preferences-form" dirty={dirty} saving={save.isPending} />
    </SettingsCard>
  );
}
