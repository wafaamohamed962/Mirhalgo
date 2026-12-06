import { NavLink, Navigate, useNavigate, useParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { SETTINGS_SECTIONS, can, type Permission, type SettingsSection } from '@mirhalgo/shared';
import { Select } from '../../../components/ui';
import { cn } from '../../../lib/utils';
import { useCompanyAccount, useCompanyDashboard } from '../../../services/api/companyQueries';
import { CompanyPageHeader } from '../components/common';
import { AccountTab, NotificationsTab, PreferencesTab } from './AccountTabs';
import {
  ContactTab,
  DocumentsTab,
  PrivacyTab,
  ProfileTab,
  ServicesTab,
  SubmissionTab,
} from './CompanyTabs';
import { BillingTab, DangerTab, TeamTab } from './OwnerTabs';

/*
 * Settings (MW_006 §8): tabs on desktop, a list on phones. Each tab saves on its own. Tabs the
 * role cannot open (Team, Billing, Danger zone: Owner) are hidden and their URL redirects.
 */

const TAB_PERMISSION: Partial<Record<SettingsSection, Permission>> = {
  team: 'team',
  billing: 'billing',
  danger: 'deactivate',
};

const TABS: Record<SettingsSection, () => JSX.Element | null> = {
  profile: ProfileTab,
  services: ServicesTab,
  documents: DocumentsTab,
  account: AccountTab,
  contact: ContactTab,
  team: TeamTab,
  notifications: NotificationsTab,
  privacy: PrivacyTab,
  submission: SubmissionTab,
  preferences: PreferencesTab,
  billing: BillingTab,
  danger: DangerTab,
};

export default function SettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { section } = useParams();
  const account = useCompanyAccount().data;
  const alerts = useCompanyDashboard().data?.counts.settingsAlerts ?? 0;
  if (!account) return null;
  const visible = SETTINGS_SECTIONS.filter((s) => {
    const permission = TAB_PERMISSION[s];
    return !permission || can(account.member.role, permission);
  });
  const current = visible.find((s) => s === section);
  if (!current) return <Navigate to={`/company/settings/${visible[0]}`} replace />;
  const Tab = TABS[current];

  return (
    <>
      <CompanyPageHeader title={t('companyPortal.nav.settings')} />
      <div className="mb-5 md:hidden">
        <Select
          label={t('companyPortal.settings.section')}
          options={visible.map((s) => ({ value: s, label: t(`companyPortal.settings.tabs.${s}`) }))}
          value={current}
          onChange={(e) => void navigate(`/company/settings/${e.target.value}`)}
        />
      </div>
      <div className="grid gap-6 md:grid-cols-[13rem_1fr]">
        <nav aria-label={t('companyPortal.settings.section')} className="hidden md:block">
          <ul className="sticky top-24 flex flex-col gap-1">
            {visible.map((s) => (
              <li key={s}>
                <NavLink
                  to={`/company/settings/${s}`}
                  className={({ isActive }) =>
                    cn(
                      'flex min-h-11 items-center justify-between gap-2 rounded-sm px-3 text-small font-semibold',
                      isActive
                        ? 'bg-blue-50 text-blue-700'
                        : s === 'danger'
                          ? 'text-error hover:bg-slate-50'
                          : 'text-body hover:bg-slate-50',
                    )
                  }
                >
                  {t(`companyPortal.settings.tabs.${s}`)}
                  {s === 'documents' && alerts > 0 && (
                    <span className="rounded-full bg-error px-1.5 text-caption text-white">
                      {alerts}
                    </span>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-5">
          <Tab />
        </div>
      </div>
    </>
  );
}
