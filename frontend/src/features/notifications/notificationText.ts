import { useTranslation } from 'react-i18next';
import type { UserNotification } from '@mirhalgo/shared';

/** The text of one notification: plain text from i18n, values interpolated (never HTML). */
export function useNotificationText() {
  const { t } = useTranslation();
  return (item: UserNotification) =>
    t(`notifications.text.${item.type}`, {
      orderId: item.data.orderId ?? '',
      offerId: item.data.offerId ?? '',
      ticketId: item.data.ticketId ?? '',
      memberName: item.data.memberName ?? '',
      days: item.data.days ?? '',
      device: item.data.device ?? '',
      documentType: item.data.documentType
        ? t(`notifications.documents.${item.data.documentType}`)
        : '',
    });
}
