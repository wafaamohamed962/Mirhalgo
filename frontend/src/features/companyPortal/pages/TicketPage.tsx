import { useState } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Download } from 'lucide-react';
import { SUPPORT_RULES, type SupportTicket } from '@mirhalgo/shared';
import { Button, Input, QueryState, Textarea } from '../../../components/ui';
import { errorKey } from '../../../lib/apiClient';
import { useDateFormat } from '../../../lib/dateFormat';
import { cn } from '../../../lib/utils';
import { companyApi, openSignedUrl } from '../../../services/api/company';
import { companyKeys, useTicket } from '../../../services/api/companyQueries';
import { StatusPill } from '../../portal/components/StatusBadge';
import { CompanyPageHeader } from '../components/common';
import { TICKET_TONES } from '../support/config';

/** One ticket (MW_006 §10): the conversation and a new message (a resolved ticket reopens). */
function Conversation({ ticket }: { ticket: SupportTicket }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const send = useMutation({
    mutationFn: () => companyApi.addTicketMessage(ticket.id, message.trim(), file),
    onSuccess: async () => {
      setMessage('');
      setFile(null);
      await queryClient.invalidateQueries({ queryKey: companyKeys.tickets });
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  const tooShort = message.trim().length < SUPPORT_RULES.message.min;
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2 text-small text-muted">
        <StatusPill
          tone={TICKET_TONES[ticket.status]}
          label={t(`companyPortal.support.status.${ticket.status}`)}
        />
        <span>{t(`companyPortal.support.categories.${ticket.category}`)}</span>
        {ticket.orderReference && <span dir="ltr">{ticket.orderReference}</span>}
      </div>
      <ol className="flex flex-col gap-3">
        {ticket.messages.map((m) => (
          <li
            key={m.id}
            className={cn(
              'flex max-w-2xl flex-col gap-1 rounded-lg border p-4',
              m.from === 'support'
                ? 'self-end border-blue-50 bg-blue-50'
                : 'border-slate-200 bg-white',
            )}
          >
            <span className="text-caption font-semibold text-heading">
              {m.from === 'support'
                ? t('companyPortal.support.team')
                : (m.author ?? t('companyPortal.support.you'))}
              <span className="ms-2 font-normal text-muted">{formatDate(m.at, true)}</span>
            </span>
            <p dir="auto" className="text-small whitespace-pre-line text-body">
              {m.body}
            </p>
            {m.attachment && (
              <button
                type="button"
                onClick={() =>
                  void openSignedUrl(() => companyApi.ticketFileUrl(ticket.id, m.attachment!.id))
                }
                className="inline-flex items-center gap-1 self-start text-small font-semibold text-link"
              >
                <Download aria-hidden="true" className="size-4" />
                {m.attachment.name}
              </button>
            )}
          </li>
        ))}
      </ol>
      <form
        className="flex max-w-2xl flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!tooShort) send.mutate();
        }}
      >
        <Textarea
          label={t('companyPortal.support.reply')}
          hint={t('companyPortal.support.replyHint')}
          maxLength={SUPPORT_RULES.message.max}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <Input
          type="file"
          accept="application/pdf,image/jpeg,image/png,image/webp"
          label={t('companyPortal.support.attachment')}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Button
          type="submit"
          shape="form"
          className="self-start"
          disabled={tooShort}
          loading={send.isPending}
        >
          {t('companyPortal.support.send')}
        </Button>
      </form>
    </div>
  );
}

export default function TicketPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const ticket = useTicket(id);
  return (
    <>
      <CompanyPageHeader
        title={ticket.data ? `${id} — ${ticket.data.subject}` : id}
        note={t('companyPortal.support.ticketNote')}
      />
      <QueryState query={ticket}>{(data) => <Conversation ticket={data} />}</QueryState>
    </>
  );
}
