import { BackButton } from '../../../components/ui';
import { NotificationsList } from '../../notifications/NotificationsPage';

/**
 * /app/notifications: real since MW_006 §9 (offers, replies, shipment updates, delivery,
 * completion, review prompt and reply), filtered by All · Unread · type.
 */
export default function NotificationsPage() {
  return (
    <div className="flex flex-col gap-4">
      <BackButton />
      <NotificationsList portal="customer" />
    </div>
  );
}
