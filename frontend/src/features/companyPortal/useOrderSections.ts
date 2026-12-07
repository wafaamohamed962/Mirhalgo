import type { CompanyRequestDetails } from '@mirhalgo/shared';
import { useOrderSections as useSections } from '../requests/useOrderSections';

/** A company order has no contact block (privacy): only the client type, in its section. */
const withClientTypeOnly = ({ order }: CompanyRequestDetails) => {
  const { clientType, ...rest } = order;
  return { ...rest, contact: { clientType } };
};

/** The order's sections and fields for the company's order modal. */
export const useOrderSections = (details: CompanyRequestDetails | undefined) =>
  useSections(details?.service, details && withClientTypeOnly(details));
