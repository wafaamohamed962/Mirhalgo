import { useTranslation } from 'react-i18next';
import { NotificationsList } from '../../notifications/NotificationsPage';
import { CompanyPageHeader } from '../components/common';

/** /company/notifications (MW_006 §9.1): every notification of the logged-in member. */
export default function NotificationsPage() {
  const { t } = useTranslation();
  return (
    <>
      <CompanyPageHeader title={t('companyPortal.nav.notifications')} />
      <NotificationsList portal="company" />
    </>
  );
}
