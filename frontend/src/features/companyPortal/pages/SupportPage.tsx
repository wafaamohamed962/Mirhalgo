import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LifeBuoy, Mail, MessageCircle, Plus } from 'lucide-react';
import { Accordion, Button, Card, EmptyState, QueryState } from '../../../components/ui';
import { useDateFormat } from '../../../lib/dateFormat';
import { normalizeSearch } from '../../../lib/search';
import { useTickets } from '../../../services/api/companyQueries';
import { StatusPill } from '../../portal/components/StatusBadge';
import { CompanyPageHeader, NewBadge } from '../components/common';
import { SearchBox } from '../components/SearchBox';
import { SUPPORT_EMAIL, SUPPORT_WHATSAPP, TICKET_TONES } from '../support/config';
import { NewTicketModal } from '../support/NewTicketModal';

/*
 * Help & Support (MW_006 §10): FAQ with search, WhatsApp and email, and support tickets.
 * Every new ticket and message is emailed to the support inbox; replies come from the team
 * (the `ticket-reply` CLI until the admin panel exists).
 */

const FAQ_KEYS = [
  'matching',
  'offers',
  'validity',
  'shipments',
  'documents',
  'reviews',
  'billing',
  'team',
] as const;

export default function SupportPage() {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const tickets = useTickets();
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const faq = useMemo(() => {
    const q = normalizeSearch(search);
    return FAQ_KEYS.map((key) => ({
      id: key,
      title: t(`companyPortal.support.faq.${key}.q`),
      content: t(`companyPortal.support.faq.${key}.a`),
    })).filter((item) => !q || normalizeSearch(`${item.title} ${item.content}`).includes(q));
  }, [search, t]);

  return (
    <>
      <CompanyPageHeader
        title={t('companyPortal.nav.support')}
        actions={
          <Button shape="form" onClick={() => setCreating(true)}>
            <Plus aria-hidden="true" className="size-4" />
            {t('companyPortal.support.newTicket')}
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-3">
            <h2 className="text-h3">{t('companyPortal.support.myTickets')}</h2>
            <QueryState
              query={tickets}
              isEmpty={(data) => data.length === 0}
              empty={<EmptyState icon={LifeBuoy} title={t('companyPortal.support.noTickets')} />}
            >
              {(data) => (
                <ul className="flex flex-col gap-2">
                  {data.map((ticket) => (
                    <li key={ticket.id}>
                      <Link
                        to={`/company/support/tickets/${ticket.id}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-4 hover:shadow-md"
                      >
                        <span className="flex min-w-0 flex-col gap-1">
                          <span className="flex items-center gap-2 font-semibold text-heading">
                            <span dir="ltr">{ticket.id}</span> {ticket.subject}
                            {ticket.hasNewReply && <NewBadge />}
                          </span>
                          <span className="text-caption text-muted">
                            {t(`companyPortal.support.categories.${ticket.category}`)} ·{' '}
                            {formatDate(ticket.updatedAt)}
                            {ticket.orderReference && ` · ${ticket.orderReference}`}
                          </span>
                        </span>
                        <StatusPill
                          tone={TICKET_TONES[ticket.status]}
                          label={t(`companyPortal.support.status.${ticket.status}`)}
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </QueryState>
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="text-h3">{t('companyPortal.support.faqTitle')}</h2>
            <SearchBox
              id="faq-search"
              label={t('companyPortal.support.faqSearch')}
              placeholder={t('companyPortal.support.faqSearch')}
              value={search}
              onChange={setSearch}
            />
            {faq.length ? (
              <Accordion items={faq} />
            ) : (
              <p className="text-small text-muted">{t('companyPortal.support.faqEmpty')}</p>
            )}
          </section>
        </div>
        <Card className="flex h-fit flex-col gap-3">
          <h2 className="text-h3">{t('companyPortal.support.contact')}</h2>
          <a
            href={`https://wa.me/${SUPPORT_WHATSAPP}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 text-small font-semibold text-link"
          >
            <MessageCircle aria-hidden="true" className="size-5" />
            {t('companyPortal.support.whatsapp')}
          </a>
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="flex items-center gap-2 text-small font-semibold text-link"
          >
            <Mail aria-hidden="true" className="size-5" />
            <span dir="ltr">{SUPPORT_EMAIL}</span>
          </a>
        </Card>
      </div>
      {creating && <NewTicketModal onClose={() => setCreating(false)} />}
    </>
  );
}
