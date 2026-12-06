import { isOrderOpen, type OrderStatus } from '@mirhalgo/shared';

/** How a company sees an order: both open statuses read "receiving offers". */
export type CompanyOrderView = 'open' | 'in_progress' | 'delivered' | 'completed' | 'cancelled';

export const companyOrderView = (status: OrderStatus): CompanyOrderView =>
  isOrderOpen(status)
    ? 'open'
    : status === 'awaiting_payment'
      ? 'in_progress'
      : status === 'in_progress' || status === 'delivered' || status === 'completed'
        ? status
        : 'cancelled';
