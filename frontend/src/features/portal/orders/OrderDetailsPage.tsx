import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import { canCancelOrder, type ClientOrderDetails, type UploadedFile } from '@mirhalgo/shared';
import {
  Alert,
  BackButton,
  Button,
  ConfirmDialog,
  QueryState,
  Skeleton,
  Tabs,
  tabPanelProps,
} from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { ordersApi } from '../../../services/api/orders';
import { keys, useApiMutation, useOrder } from '../../../services/api/queries';
import { useOrderSections } from '../../requests/useOrderSections';
import { OrderStatusBadge } from '../components/StatusBadge';
import { OffersPanel } from './OffersPanel';
import { CancelModal } from './OrderModals';

const TABS = ['details', 'offers', 'timeline'] as const;
type Tab = (typeof TABS)[number];

/** The order's own files, by upload id, so the sections show their names. */
const uploadsOf = (order: ClientOrderDetails): Record<string, UploadedFile> =>
  Object.fromEntries(
    order.attachments.map((file) => [
      file.id,
      { ...file, purpose: 'document', createdAt: order.submittedAt } as UploadedFile,
    ]),
  );

/** Delivered / completed / cancelled: what happened and what the client can do. */
function StatusBanner({ order }: { order: ClientOrderDetails }) {
  const { t } = useTranslation();
  if (order.status === 'delivered')
    return <Alert tone="info">{t('portal.orders.deliveredBanner')}</Alert>;
  if (order.status === 'completed') {
    return (
      <Alert tone="success">
        {t(
          order.completionMode === 'auto'
            ? 'portal.orders.completedAuto'
            : 'portal.orders.completedBanner',
        )}
      </Alert>
    );
  }
  if (order.status === 'cancelled') {
    return (
      <Alert>
        {t('portal.orders.cancelledBanner')}
        {order.cancelReason && ` ${t('portal.orders.reasonWas', { reason: order.cancelReason })}`}
      </Alert>
    );
  }
  return null;
}

function Actions({ order }: { order: ClientOrderDetails }) {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState<'cancel' | 'receipt' | null>(null);
  const close = () => setDialog(null);
  const sync = { invalidate: [keys.orders, keys.summary], onSuccess: close };
  const cancel = useApiMutation(
    (reason: string) => ordersApi.cancelOrder(order.reference, reason),
    {
      ...sync,
      success: 'portal.orders.cancelled',
    },
  );
  const receipt = useApiMutation(() => ordersApi.confirmReceipt(order.reference), {
    ...sync,
    success: 'portal.orders.received',
  });

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {order.status === 'delivered' && (
          <Button shape="form" onClick={() => setDialog('receipt')}>
            {t('portal.orders.confirmReceipt')}
          </Button>
        )}
        {canCancelOrder(order.status) && (
          <Button variant="danger" shape="form" onClick={() => setDialog('cancel')}>
            {t('portal.orders.cancel')}
          </Button>
        )}
      </div>
      {dialog === 'cancel' && (
        <CancelModal
          title={t('portal.orders.cancelTitle')}
          description={t('portal.orders.cancelText')}
          confirmLabel={t('portal.orders.cancel')}
          busy={cancel.isPending}
          onConfirm={(reason) => cancel.mutate(reason)}
          onClose={close}
        />
      )}
      {dialog === 'receipt' && (
        <ConfirmDialog
          title={t('portal.orders.confirmReceiptTitle')}
          description={t('portal.orders.confirmReceiptText')}
          confirmLabel={t('portal.orders.confirmReceipt')}
          cancelLabel={t('ui.cancel')}
          onConfirm={() => {
            if (!receipt.isPending) receipt.mutate(undefined);
          }}
          onCancel={close}
        />
      )}
    </>
  );
}

function DetailsPanel({ order }: { order: ClientOrderDetails }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const sections = useOrderSections(order.service, order.order, uploadsOf(order));
  const dates: Array<[string, string | null]> = [
    [t('portal.orders.created'), order.submittedAt],
    [t('portal.orders.updated'), order.updatedAt],
    [t('portal.orders.deliveredAt'), order.deliveredAt],
    [t('portal.orders.completedAt'), order.completedAt],
    [t('portal.orders.cancelledAt'), order.cancelledAt],
  ];

  return (
    <div className="flex flex-col gap-5">
      <StatusBanner order={order} />
      <section aria-label={t('portal.orders.dates')} className="rounded-lg bg-white p-5 shadow-md">
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
          <div className="flex flex-col">
            <dt className="text-caption text-muted">{t('portal.orders.service')}</dt>
            <dd className="text-small font-semibold text-heading">
              {t(`portal.services.${order.service}.title`)}
            </dd>
          </div>
          {dates
            .filter((row): row is [string, string] => Boolean(row[1]))
            .map(([label, at]) => (
              <div key={label} className="flex flex-col">
                <dt className="text-caption text-muted">{label}</dt>
                <dd className="text-small font-semibold text-heading">{formatDate(at, true)}</dd>
              </div>
            ))}
        </dl>
      </section>
      {sections.map((section) => (
        <section key={section.step} className="rounded-lg bg-white p-5 shadow-md">
          <h3 className="mb-3 font-semibold text-heading">{section.title}</h3>
          {section.rows.length ? (
            <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
              {section.rows.map((row, i) => (
                <div key={`${row.label}-${i}`} className="flex min-w-0 flex-col">
                  <dt className="text-caption text-muted">{row.label}</dt>
                  {/* the client's own content, as plain text */}
                  <dd
                    dir="auto"
                    className="text-small break-words whitespace-pre-line text-heading"
                  >
                    {row.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-small text-heading">—</p>
          )}
        </section>
      ))}
      <Actions order={order} />
    </div>
  );
}

/** The real status history (MW_005 spec §6.2), oldest first. */
function TimelinePanel({ order }: { order: ClientOrderDetails }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  if (order.timeline.length === 0) {
    return (
      <p className="rounded-lg bg-white p-5 text-small text-muted shadow-md">
        {t('portal.timeline.empty')}
      </p>
    );
  }
  return (
    <ol className="flex flex-col rounded-lg bg-white p-5 shadow-md">
      {order.timeline.map((entry, index) => (
        <li key={`${entry.status}-${entry.at}`} className="relative flex gap-4 pb-6 last:pb-0">
          {index < order.timeline.length - 1 && (
            <span
              aria-hidden="true"
              className="absolute start-4 top-9 h-[calc(100%-2.25rem)] w-0.5 bg-blue-600"
            />
          )}
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-blue-600 bg-blue-600 text-white">
            <Check aria-hidden="true" className="size-4" />
          </span>
          <div className="pt-1.5">
            <p className="text-small font-semibold text-heading">
              {t(`portal.timeline.${entry.status}`)}
            </p>
            <p className="text-caption text-muted">
              <time dateTime={entry.at}>{formatDate(entry.at, true)}</time>
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** /app/orders/:reference (MW_005 spec §6.2): Details · Offers · Timeline. */
export default function OrderDetailsPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '')
    ? (params.get('tab') as Tab)
    : 'details';
  const order = useOrder(id);

  return (
    <div className="flex flex-col gap-5">
      <BackButton />
      <QueryState query={order} skeleton={<Skeleton className="h-96 rounded-lg" />}>
        {(data) => (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <h2 dir="ltr" className="font-mono text-h2">
                {data.reference}
              </h2>
              <OrderStatusBadge status={data.status} />
            </div>
            <Tabs
              id="order"
              label={t('portal.orders.detailTabs')}
              value={tab}
              onChange={(value) =>
                setParams(value === 'details' ? {} : { tab: value }, { replace: true })
              }
              items={TABS.map((value) => ({
                value,
                label: t(`portal.orders.detailTab.${value}`),
                count: value === 'offers' ? data.offers.length : undefined,
              }))}
            />
            <div {...tabPanelProps('order', tab)}>
              {tab === 'details' && <DetailsPanel order={data} />}
              {tab === 'offers' && <OffersPanel order={data} />}
              {tab === 'timeline' && <TimelinePanel order={data} />}
            </div>
          </>
        )}
      </QueryState>
    </div>
  );
}
