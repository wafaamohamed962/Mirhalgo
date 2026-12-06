import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react';
import type { UserNotification } from '@mirhalgo/shared';
import { Popover } from '../../components/ui';
import { useRelativeTime } from '../../lib/relativeTime';
import { cn } from '../../lib/utils';
import { useNotificationText } from './notificationText';
import {
  notificationLink,
  useLatestNotifications,
  useMarkNotificationsRead,
  useNotificationsLive,
} from './useNotifications';

type Portal = 'company' | 'customer';

export function NotificationRow({
  item,
  portal,
  onOpen,
}: {
  item: UserNotification;
  portal: Portal;
  onOpen?: () => void;
}) {
  const text = useNotificationText();
  const ago = useRelativeTime();
  const read = useMarkNotificationsRead();
  return (
    <Link
      to={notificationLink(item, portal)}
      onClick={() => {
        if (!item.readAt) read.mutate({ ids: [item.id] });
        onOpen?.();
      }}
      className={cn(
        'flex items-start gap-3 rounded-sm px-3 py-2.5 hover:bg-slate-50',
        !item.readAt && 'bg-blue-50/60',
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'mt-2 size-2 shrink-0 rounded-full',
          item.readAt ? 'bg-transparent' : 'bg-blue-600',
        )}
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={cn('text-small text-body', !item.readAt && 'font-semibold text-heading')}>
          {text(item)}
        </span>
        <span className="text-caption text-muted">{ago(item.createdAt)}</span>
      </span>
    </Link>
  );
}

/** Bell (spec §9.1): unread count, the latest 10, "Mark all as read", the full page. */
export function NotificationBell({ portal }: { portal: Portal }) {
  const { t, i18n } = useTranslation();
  useNotificationsLive();
  const latest = useLatestNotifications();
  const markAll = useMarkNotificationsRead();
  const unread = latest.data?.unread ?? 0;
  const items = latest.data?.items ?? [];
  const allPath = portal === 'company' ? '/company/notifications' : '/app/notifications';

  return (
    <Popover
      label={unread ? t('notifications.bellUnread', { count: unread }) : t('notifications.bell')}
      trigger={
        <>
          <Bell aria-hidden="true" className="size-6" />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="absolute -end-0.5 -top-0.5 flex min-w-5 items-center justify-center rounded-full bg-error px-1 text-caption font-semibold text-white"
            >
              {unread > 99 ? '99+' : unread.toLocaleString(i18n.language)}
            </span>
          )}
        </>
      }
    >
      {(close) => (
        <div className="flex w-80 max-w-[calc(100vw-2rem)] flex-col">
          <div className="flex items-center justify-between gap-2 px-2 py-1">
            <p className="font-semibold text-heading">{t('notifications.title')}</p>
            <button
              type="button"
              disabled={unread === 0 || markAll.isPending}
              onClick={() => markAll.mutate({ all: true })}
              className="min-h-11 rounded-full px-3 text-small font-semibold text-link hover:bg-blue-50 disabled:opacity-50"
            >
              {t('notifications.markAll')}
            </button>
          </div>
          {latest.isPending && <p className="p-3 text-small text-muted">{t('ui.loading')}</p>}
          {latest.isError && (
            <p className="p-3 text-small text-error">{t('notifications.error')}</p>
          )}
          {latest.data && items.length === 0 && (
            <p className="p-3 text-small text-muted">{t('notifications.empty')}</p>
          )}
          <ul className="flex max-h-96 flex-col overflow-y-auto">
            {items.map((item) => (
              <li key={item.id}>
                <NotificationRow item={item} portal={portal} onOpen={close} />
              </li>
            ))}
          </ul>
          <Link
            to={allPath}
            onClick={close}
            className="mt-1 rounded-sm px-3 py-2 text-center text-small font-semibold hover:bg-blue-50"
          >
            {t('notifications.viewAll')}
          </Link>
        </div>
      )}
    </Popover>
  );
}
