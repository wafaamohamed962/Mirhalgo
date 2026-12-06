import { useTranslation } from 'react-i18next';
import { isOrderOpen, type ClientContact, type CompanyRequestDetails } from '@mirhalgo/shared';
import { Alert, Button, Modal, QueryState } from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { useCompanyRequest } from '../../../services/api/companyQueries';
import type { SummaryRow } from '../../requests/summary';
import { CategoryChip } from '../categories';
import { useOrderSections } from '../useOrderSections';
import { useRefreshListsWhenOpened } from '../useRefreshListsWhenOpened';
import { CompanyOrderStatusBadge } from './StatusBadges';

export function Rows({ rows }: { rows: SummaryRow[] }) {
  if (rows.length === 0) return <p className="text-small text-heading">—</p>;
  return (
    <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {rows.map((row, i) => (
        <div key={`${row.label}-${i}`} className="flex min-w-0 flex-col">
          <dt className="text-caption text-muted">{row.label}</dt>
          {/* client content as plain text (spec B10: never raw HTML) */}
          <dd dir="auto" className="text-small break-words whitespace-pre-line text-heading">
            {row.value || '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The winner only, after acceptance (spec §5): who to contact and where to collect / deliver. */
export function ClientDetails({ client }: { client: ClientContact }) {
  const { t } = useTranslation();
  const k = (key: string) => t(`companyPortal.details.client.${key}`);
  const rows: SummaryRow[] = [
    { label: k('name'), value: client.name },
    { label: k('phone'), value: client.phone },
    { label: k('whatsapp'), value: client.whatsapp },
    ...(client.businessName ? [{ label: k('businessName'), value: client.businessName }] : []),
    ...(client.receiverName ? [{ label: k('receiverName'), value: client.receiverName }] : []),
    ...(client.receiverPhone ? [{ label: k('receiverPhone'), value: client.receiverPhone }] : []),
    ...client.addresses.map((a) => ({ label: k('address'), value: a.value })),
  ];
  return (
    <section className="rounded-lg border border-success bg-white p-4">
      <h3 className="mb-1 text-base font-semibold text-heading">{k('title')}</h3>
      <p className="mb-3 text-small text-muted">{k('note')}</p>
      <Rows rows={rows} />
    </section>
  );
}

function Details({ details }: { details: CompanyRequestDetails }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const sections = useOrderSections(details);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2 text-small text-muted">
        <CategoryChip category={details.category} />
        <CompanyOrderStatusBadge status={details.status} />
        <span>{formatDate(details.createdAt)}</span>
      </div>
      {details.client ? (
        <ClientDetails client={details.client} />
      ) : (
        <Alert tone="info">{t('companyPortal.details.privacy')}</Alert>
      )}
      {sections.map((section) => (
        <section key={section.step} className="rounded-lg border border-slate-200 p-4">
          <h3 className="mb-3 text-base font-semibold text-heading">{section.title}</h3>
          <Rows rows={section.rows} />
        </section>
      ))}
      <section className="rounded-lg border border-slate-200 p-4">
        <h3 className="mb-3 text-base font-semibold text-heading">
          {t('companyPortal.details.attachments')}
        </h3>
        {details.attachments.length ? (
          <ul className="flex flex-col gap-1 text-small text-heading">
            {details.attachments.map((file) => (
              <li key={file.name} dir="ltr" className="rtl:text-end">
                {file.name}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-small text-heading">—</p>
        )}
      </section>
    </div>
  );
}

/**
 * Order details (spec B4, MW_005 §5): the privacy notice (or, for the winning company, the
 * client's contact), every visible section and field ("—" when empty), and Submit offer.
 * Opening it marks the request as seen on the server, so "New" disappears from the lists.
 */
export function OrderDetailsModal({
  orderId,
  onClose,
  onSubmitOffer,
}: {
  orderId: string;
  onClose: () => void;
  /** Absent when an offer cannot be submitted (closed order, suspended account). */
  onSubmitOffer?: () => void;
}) {
  const { t } = useTranslation();
  const details = useCompanyRequest(orderId);
  useRefreshListsWhenOpened(details.data);
  const canSubmit = details.data && isOrderOpen(details.data.status) && onSubmitOffer;

  return (
    <Modal
      title={t('companyPortal.details.title', { id: orderId })}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="secondary" shape="form" onClick={onClose}>
            {t('ui.close')}
          </Button>
          {canSubmit && (
            <Button shape="form" onClick={onSubmitOffer}>
              {details.data!.ourOffersCount > 0
                ? t('companyPortal.requests.submitAdditional')
                : t('companyPortal.submitOffer')}
            </Button>
          )}
        </>
      }
    >
      <QueryState query={details}>{(data) => <Details details={data} />}</QueryState>
    </Modal>
  );
}
