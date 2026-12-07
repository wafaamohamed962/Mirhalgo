import { useTranslation } from 'react-i18next';
import type { ServiceType, UploadedFile } from '@mirhalgo/shared';
import '../../i18n/portal'; // the order field labels of the New Request summary
import { REQUEST_STEPS, type RequestStep } from './model';
import { summarize, type SummaryRow } from './summary';
import { useReferenceNames } from './useReferenceNames';

export type OrderSection = {
  step: Exclude<RequestStep, 'review'>;
  title: string;
  rows: SummaryRow[];
};

/**
 * A stored order as sections and fields, grouped like the form steps, with the New Request
 * summary's labels, option names and reference names. Used by the client's order details
 * (MW_005) and the company's order modal (MW_004, without the contact block).
 */
export function useOrderSections(
  service: ServiceType | undefined,
  order: Record<string, unknown> | undefined,
  uploads: Record<string, UploadedFile> = {},
): OrderSection[] {
  const { t, i18n } = useTranslation();
  const names = useReferenceNames();
  if (!service || !order) return [];
  const sections = summarize(service, order, { t, language: i18n.language, names, uploads });
  return REQUEST_STEPS[service]
    .filter((step): step is Exclude<RequestStep, 'review'> => step !== 'review')
    .map((step) => ({
      step,
      title: t(`portal.request.steps.${step}`),
      rows: sections.get(step) ?? [],
    }));
}
