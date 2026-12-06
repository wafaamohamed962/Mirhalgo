import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Card } from '../../../components/ui';
import { useUnsavedChangesGuard } from '../../../lib/useUnsavedChangesGuard';

/*
 * Shared pieces of the settings tabs (MW_006 §8): a card per form, one Save per tab, a success
 * toast, API errors as toasts, and the unsaved-changes guard (leaving the page asks first).
 */

export function SettingsCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 className="text-h3">{title}</h2>
        {description && <p className="text-small text-muted">{description}</p>}
      </div>
      {children}
    </Card>
  );
}

/** The tab's Save button + the leave guard while there are unsaved changes. */
export function SaveBar({
  dirty,
  saving,
  form,
}: {
  dirty: boolean;
  saving: boolean;
  form: string;
}) {
  const { t } = useTranslation();
  const guard = useUnsavedChangesGuard(dirty && !saving, {
    title: t('companyPortal.settings.leaveTitle'),
    description: t('companyPortal.settings.leaveText'),
  });
  return (
    <>
      <div className="flex items-center gap-3">
        <Button type="submit" form={form} shape="form" loading={saving} disabled={!dirty}>
          {t('companyPortal.settings.save')}
        </Button>
        {dirty && (
          <span className="text-caption text-muted">{t('companyPortal.settings.unsaved')}</span>
        )}
      </div>
      {guard.dialog}
    </>
  );
}

/** "You cannot change this": shown to roles that may only read a tab. */
export function ReadOnlyNote() {
  const { t } = useTranslation();
  return (
    <p className="rounded-sm bg-slate-50 p-3 text-small text-muted">
      {t('companyPortal.settings.readOnly')}
    </p>
  );
}
