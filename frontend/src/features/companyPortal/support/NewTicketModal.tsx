import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { SUPPORT_CATEGORIES, SUPPORT_RULES, supportTicketSchema } from '@mirhalgo/shared';
import { Button, Input, Modal, Select, Textarea } from '../../../components/ui';
import { errorKey } from '../../../lib/apiClient';
import { companyApi } from '../../../services/api/company';
import { companyKeys } from '../../../services/api/companyQueries';

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';

/** New support ticket (MW_006 §10); also opened by "Request a change" of the locked legal data. */
export function NewTicketModal({
  onClose,
  defaults,
}: {
  onClose: () => void;
  defaults?: { category?: (typeof SUPPORT_CATEGORIES)[number]; subject?: string };
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [category, setCategory] = useState<string>(defaults?.category ?? '');
  const [subject, setSubject] = useState(defaults?.subject ?? '');
  const [orderReference, setOrder] = useState('');
  const [message, setMessage] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => companyApi.createTicket({ category, subject, orderReference, message }, file),
    onSuccess: async (ticket) => {
      toast.success(t('companyPortal.support.created', { id: ticket.id }));
      await queryClient.invalidateQueries({ queryKey: companyKeys.tickets });
      onClose();
      void navigate(`/company/support/tickets/${ticket.id}`);
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  const submit = () => {
    const parsed = supportTicketSchema.safeParse({ category, subject, orderReference, message });
    if (!parsed.success) {
      setErrors(
        Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), t(i.message)])),
      );
      return;
    }
    setErrors({});
    create.mutate();
  };
  return (
    <Modal
      title={t('companyPortal.support.newTicket')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" shape="form" onClick={onClose}>
            {t('ui.cancel')}
          </Button>
          <Button shape="form" loading={create.isPending} onClick={submit}>
            {t('companyPortal.support.send')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Select
          label={t('companyPortal.support.category')}
          required
          placeholder={t('companyPortal.support.choose')}
          options={SUPPORT_CATEGORIES.map((value) => ({
            value,
            label: t(`companyPortal.support.categories.${value}`),
          }))}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          error={errors.category}
        />
        <Input
          label={t('companyPortal.support.subject')}
          required
          maxLength={SUPPORT_RULES.subject.max}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          error={errors.subject}
        />
        <Input
          label={t('companyPortal.support.order')}
          hint={t('companyPortal.support.orderHint')}
          dir="ltr"
          value={orderReference}
          onChange={(e) => setOrder(e.target.value)}
          error={errors.orderReference}
        />
        <Textarea
          label={t('companyPortal.support.message')}
          required
          maxLength={SUPPORT_RULES.message.max}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          error={errors.message}
        />
        <Input
          type="file"
          accept={ACCEPT}
          label={t('companyPortal.support.attachment')}
          hint={t('companyPortal.support.attachmentHint')}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
    </Modal>
  );
}
