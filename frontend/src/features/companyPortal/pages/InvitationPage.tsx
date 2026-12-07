import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Controller } from 'react-hook-form';
import {
  acceptInvitationSchema,
  type AcceptInvitationInput,
  type InvitationPreview,
} from '@mirhalgo/shared';
import { Alert, Button, PasswordInput, PhoneInput, RadioGroup } from '../../../components/ui';
import { SimpleLayout } from '../../../components/layout/SimpleLayout';
import { apiRequest, errorKey } from '../../../lib/apiClient';
import { useZodForm } from '../../../lib/forms';
import { AuthCard } from '../../auth/components/AuthCard';
import '../../../i18n/company';

/*
 * Accept a team invitation (MW_006 §3.2): public page, the single-use token in the link is the
 * secret. The invitee completes the account (phone, gender, a password with the sign-up policy);
 * the email is verified by the link. Then they log in from /login like every member.
 */

export default function InvitationPage() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const preview = useQuery({
    queryKey: ['invitation', token],
    queryFn: () =>
      apiRequest<InvitationPreview>('GET', `/invitations/${encodeURIComponent(token)}`),
    retry: false,
  });
  const form = useZodForm(acceptInvitationSchema, {
    defaultValues: { phone: '', gender: undefined, password: '', confirmPassword: '' } as never,
  });
  const accept = useMutation({
    mutationFn: (values: AcceptInvitationInput) =>
      apiRequest<{ email: string }>('POST', `/invitations/${encodeURIComponent(token)}/accept`, {
        body: values,
      }),
    onSuccess: ({ email }) =>
      void navigate('/login', { replace: true, state: { email, invited: true } }),
  });
  const { register, handleSubmit, control, formState } = form;
  const err = (name: keyof AcceptInvitationInput) => {
    const message = formState.errors[name]?.message;
    return message ? t(String(message)) : undefined;
  };

  return (
    <SimpleLayout>
      <AuthCard title={t('companyPortal.invitation.title')}>
        {preview.isPending && <p className="text-small text-muted">{t('ui.loading')}</p>}
        {preview.isError && <Alert tone="error">{t('companyPortal.invitation.invalid')}</Alert>}
        {preview.data && (
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={handleSubmit((values) => accept.mutate(values as AcceptInvitationInput))}
          >
            <p className="text-small text-body">
              {t('companyPortal.invitation.intro', {
                name: preview.data.firstName,
                company: preview.data.companyName,
                role: t(`companyPortal.roles.${preview.data.role}`),
              })}
            </p>
            <p
              dir="ltr"
              className="rounded-sm bg-slate-50 p-3 text-small font-semibold text-heading rtl:text-end"
            >
              {preview.data.email}
            </p>
            {accept.isError && <Alert tone="error">{t(errorKey(accept.error))}</Alert>}
            <Controller
              control={control}
              name="phone"
              render={({ field }) => (
                <PhoneInput
                  label={t('companyPortal.invitation.phone')}
                  required
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={err('phone')}
                />
              )}
            />
            <Controller
              control={control}
              name="gender"
              render={({ field }) => (
                <RadioGroup
                  legend={t('companyPortal.invitation.gender')}
                  name="gender"
                  options={[
                    { value: 'male', label: t('companyPortal.invitation.male') },
                    { value: 'female', label: t('companyPortal.invitation.female') },
                  ]}
                  value={field.value}
                  onChange={field.onChange}
                  error={err('gender')}
                />
              )}
            />
            <PasswordInput
              label={t('companyPortal.invitation.password')}
              required
              showStrength
              autoComplete="new-password"
              {...register('password')}
              error={err('password')}
            />
            <PasswordInput
              label={t('companyPortal.invitation.confirm')}
              required
              autoComplete="new-password"
              {...register('confirmPassword')}
              error={err('confirmPassword')}
            />
            <Button type="submit" loading={accept.isPending}>
              {t('companyPortal.invitation.accept')}
            </Button>
          </form>
        )}
      </AuthCard>
    </SimpleLayout>
  );
}
