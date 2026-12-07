import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react';
import {
  CLIENT_NOTIFICATION_TYPES,
  COMPANY_NOTIFICATION_TYPES,
  type NotificationType,
} from '@mirhalgo/shared';
import { Button, EmptyState, ErrorState, Select, SkeletonList, Tabs } from '../../components/ui';
import { useQueryParam } from '../../lib/useUrlState';
import { NotificationRow } from './NotificationBell';
import { useMarkNotificationsRead, useNotificationPages } from './useNotifications';

const FILTERS = ['all', 'unread'] as const;

/** The full notifications page (spec §9.1): All · Unread · by type, "Load more". */
export function NotificationsList({ portal }: { portal: 'company' | 'customer' }) {
  const { t } = useTranslation();
  const types: readonly NotificationType[] =
    portal === 'company' ? COMPANY_NOTIFICATION_TYPES : CLIENT_NOTIFICATION_TYPES;
  const [filter, setFilter] = useQueryParam('filter', 'all', FILTERS);
  const [type, setType] = useQueryParam<NotificationType | ''>('type', '', ['', ...types]);
  const pages = useNotificationPages({ filter, type: type || undefined });
  const markAll = useMarkNotificationsRead();
  const items = pages.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs
          id="notifications-filter"
          label={t('notifications.filter')}
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'all', label: t('notifications.all') },
            {
              value: 'unread',
              label: t('notifications.unread'),
              count: pages.data?.pages[0]?.unread,
            },
          ]}
        />
        <div className="flex flex-wrap items-end gap-2">
          <Select
            label={t('notifications.type')}
            placeholder={t('notifications.allTypes')}
            options={types.map((value) => ({ value, label: t(`notifications.types.${value}`) }))}
            value={type}
            onChange={(e) => setType(e.target.value as NotificationType | '')}
          />
          <Button
            variant="secondary"
            shape="form"
            disabled={!pages.data?.pages[0]?.unread || markAll.isPending}
            onClick={() => markAll.mutate({ all: true })}
          >
            {t('notifications.markAll')}
          </Button>
        </div>
      </div>
      {pages.isPending && <SkeletonList count={5} />}
      {pages.isError && <ErrorState error={pages.error} onRetry={() => void pages.refetch()} />}
      {pages.data && items.length === 0 && (
        <EmptyState icon={Bell} title={t('notifications.empty')} />
      )}
      {items.length > 0 && (
        <ul className="flex flex-col divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {items.map((item) => (
            <li key={item.id}>
              <NotificationRow item={item} portal={portal} />
            </li>
          ))}
        </ul>
      )}
      {pages.hasNextPage && (
        <Button
          variant="secondary"
          shape="form"
          className="self-center"
          loading={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t('notifications.loadMore')}
        </Button>
      )}
    </div>
  );
}
