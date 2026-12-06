import { useTranslation } from 'react-i18next';
import { Check, X } from 'lucide-react';
import type { OfferTerms } from '@mirhalgo/shared';

/**
 * What the price includes / excludes and the company's terms (MW_006 §2.2). Shown in the company
 * portal and to the client (the same copy: `companyPortal.offerForm.inclusion.*`). Plain text.
 */
export function OfferTermsView({ terms }: { terms: OfferTerms }) {
  const { t } = useTranslation();
  if (!terms.included.length && !terms.excluded.length && !terms.inclusionsNote && !terms.notes) {
    return null;
  }
  return (
    <div className="mt-3 flex flex-col gap-2 text-small">
      {(terms.included.length > 0 || terms.excluded.length > 0) && (
        <ul className="flex flex-wrap gap-2">
          {terms.included.map((key) => (
            <li
              key={key}
              className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-caption font-semibold text-blue-700"
            >
              <Check aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t('companyPortal.offerForm.included')}: </span>
              {t(`companyPortal.offerForm.inclusion.${key}`)}
            </li>
          ))}
          {terms.excluded.map((key) => (
            <li
              key={key}
              className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-caption font-semibold text-red-700"
            >
              <X aria-hidden="true" className="size-3.5" />
              <span className="sr-only">{t('companyPortal.offerForm.excluded')}: </span>
              {t(`companyPortal.offerForm.inclusion.${key}`)}
            </li>
          ))}
        </ul>
      )}
      {terms.inclusionsNote && (
        <p dir="auto" className="whitespace-pre-line text-body">
          {terms.inclusionsNote}
        </p>
      )}
      {terms.notes && (
        <p dir="auto" className="whitespace-pre-line text-body">
          <span className="font-semibold">{t('companyPortal.offerForm.terms')}: </span>
          {terms.notes}
        </p>
      )}
    </div>
  );
}
