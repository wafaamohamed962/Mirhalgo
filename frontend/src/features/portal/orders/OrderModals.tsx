import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  MARKETPLACE_LIMITS,
  QUESTION_LIMITS,
  askQuestionSchema,
  cancelOrderSchema,
  rejectOfferSchema,
} from '@mirhalgo/shared';
import { Button, Modal, Textarea } from '../../../components/ui';
import { useZodForm } from '../../../lib/forms';

type ReasonProps = {
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onClose: () => void;
};

/** Reject an offer (MW_005 spec §6.2): an optional reason, at most 300 characters. */
export function RejectModal({
  onConfirm,
  ...props
}: ReasonProps & { onConfirm: (reason?: string) => void }) {
  const { t } = useTranslation();
  const form = useZodForm(rejectOfferSchema, { defaultValues: { reason: '' } });
  return (
    <ReasonDialog
      {...props}
      onSubmit={form.handleSubmit((values) => onConfirm(values.reason))}
      field={
        <Textarea
          label={t('portal.offers.rejectReason')}
          rows={3}
          maxLength={MARKETPLACE_LIMITS.rejectReason.max}
          error={form.formState.errors.reason?.message}
          {...form.register('reason')}
        />
      }
    />
  );
}

/** Cancel an order (spec §6.2): the reason is required. */
export function CancelModal({
  onConfirm,
  ...props
}: ReasonProps & { onConfirm: (reason: string) => void }) {
  const { t } = useTranslation();
  const form = useZodForm(cancelOrderSchema, { defaultValues: { reason: '' } });
  return (
    <ReasonDialog
      {...props}
      onSubmit={form.handleSubmit((values) => onConfirm(values.reason))}
      field={
        <Textarea
          label={t('portal.orders.cancelReason')}
          rows={3}
          required
          maxLength={MARKETPLACE_LIMITS.cancelReason.max}
          error={form.formState.errors.reason?.message}
          {...form.register('reason')}
        />
      }
    />
  );
}

function ReasonDialog({
  title,
  description,
  confirmLabel,
  busy,
  onClose,
  onSubmit,
  field,
}: ReasonProps & { onSubmit: () => void; field: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Modal
      title={title}
      description={description}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" shape="form" onClick={onClose} data-autofocus>
            {t('ui.cancel')}
          </Button>
          <Button variant="danger" shape="form" loading={busy} onClick={onSubmit}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {field}
    </Modal>
  );
}

/** "Ask a question" about an offer: the reply appears under that offer. */
export function QuestionModal({
  busy,
  onSend,
  onClose,
}: {
  busy: boolean;
  onSend: (question: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const form = useZodForm(askQuestionSchema, { defaultValues: { question: '' } });
  return (
    <Modal
      title={t('portal.offers.askTitle')}
      description={t('portal.offers.askText')}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" shape="form" onClick={onClose}>
            {t('ui.cancel')}
          </Button>
          <Button
            shape="form"
            loading={busy}
            onClick={form.handleSubmit((values) => onSend(values.question))}
          >
            {t('portal.offers.send')}
          </Button>
        </>
      }
    >
      <Textarea
        label={t('portal.offers.question')}
        rows={4}
        required
        maxLength={QUESTION_LIMITS.max}
        error={form.formState.errors.question?.message}
        data-autofocus
        {...form.register('question')}
      />
    </Modal>
  );
}
