import { useTranslation } from 'react-i18next';
import type { InquiryStatus, OfferStatus, OrderStatus } from '@mirhalgo/shared';
import { StatusPill, type StatusTone } from '../../portal/components/StatusBadge';
import { companyOrderView, type CompanyOrderView } from '../orderView';

/* Company portal statuses, on the customer portal's status pill (AA text, coloured dot). */

const OFFER_TONES: Record<OfferStatus, StatusTone> = {
  submitted: 'blue',
  accepted: 'success',
  rejected: 'error',
  not_selected: 'muted',
  order_cancelled: 'muted',
  withdrawn: 'muted',
  expired: 'muted',
};

const ORDER_TONES: Record<CompanyOrderView, StatusTone> = {
  open: 'warning',
  in_progress: 'violet',
  delivered: 'blue',
  completed: 'success',
  cancelled: 'muted',
};
const INQUIRY_TONES: Record<InquiryStatus, StatusTone> = {
  awaiting_reply: 'warning',
  replied: 'success',
};

export function OfferStatusBadge({ status }: { status: OfferStatus }) {
  const { t } = useTranslation();
  return <StatusPill tone={OFFER_TONES[status]} label={t(`companyPortal.offerStatus.${status}`)} />;
}

export function CompanyOrderStatusBadge({ status }: { status: OrderStatus }) {
  const { t } = useTranslation();
  const view = companyOrderView(status);
  return <StatusPill tone={ORDER_TONES[view]} label={t(`companyPortal.orderStatus.${view}`)} />;
}

export function InquiryStatusBadge({ status }: { status: InquiryStatus }) {
  const { t } = useTranslation();
  return (
    <StatusPill tone={INQUIRY_TONES[status]} label={t(`companyPortal.inquiryStatus.${status}`)} />
  );
}
