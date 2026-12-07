import { useState } from 'react';
import { useParams } from 'react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { CheckCircle2, Circle, Download, EyeOff, FileText, Lock } from 'lucide-react';
import {
  SHIPMENT_DOCUMENT_TYPES,
  SHIPMENT_RULES,
  type ShipmentDetails,
  type ShipmentDocumentType,
} from '@mirhalgo/shared';
import {
  Alert,
  Button,
  ConfirmDialog,
  Input,
  QueryState,
  Select,
  Switch,
  Textarea,
} from '../../../components/ui';
import { errorKey } from '../../../lib/apiClient';
import { useDateFormat } from '../../../lib/dateFormat';
import { companyApi, openSignedUrl } from '../../../services/api/company';
import { companyKeys, useShipment } from '../../../services/api/companyQueries';
import { useOrderSections as useSections } from '../../requests/useOrderSections';
import { CategoryChip } from '../categories';
import { useOfferTotal } from '../companyFormat';
import { CompanyPageHeader } from '../components/common';
import { ClientDetails, Rows } from '../components/OrderDetailsModal';
import { CompanyOrderStatusBadge } from '../components/StatusBadges';
import { useMilestoneName } from '../shipments/milestones';

/*
 * Shipment details (MW_006 §4.2): the client contact (winner only), the order data and
 * attachments, the agreed offer, the milestones (forward only, each with a note, a file and
 * the member), the tracking reference and the shipment documents (shared or internal).
 * "Delivered" is the last milestone and starts the client's confirmation (MW_005 flow).
 */

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp';

function useRefresh(orderId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: companyKeys.shipment(orderId) }),
      queryClient.invalidateQueries({ queryKey: companyKeys.all }),
    ]);
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-base font-semibold text-heading">{title}</h2>
      {children}
    </section>
  );
}

function Milestones({ shipment }: { shipment: ShipmentDetails }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const name = useMilestoneName();
  const reached = new Map(shipment.updates.map((u) => [u.milestone, u]));
  return (
    <ol className="flex flex-col gap-3">
      {shipment.milestones.map((m) => {
        const update = reached.get(m.code);
        return (
          <li key={m.code} className="flex items-start gap-3">
            {update ? (
              <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
            ) : (
              <Circle aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-slate-200" />
            )}
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className={update ? 'font-semibold text-heading' : 'text-muted'}>
                {name(m)}
              </span>
              {update && (
                <>
                  <span className="text-caption text-muted">
                    {formatDate(update.at, true)}
                    {update.by && ` · ${t('companyPortal.shipments.by', { name: update.by })}`}
                    {!update.visibleToClient && (
                      <span className="ms-2 inline-flex items-center gap-1 text-amber-800">
                        <EyeOff aria-hidden="true" className="size-3.5" />
                        {t('companyPortal.shipments.internal')}
                      </span>
                    )}
                  </span>
                  {update.note && (
                    <p dir="auto" className="text-small whitespace-pre-line text-body">
                      {update.note}
                    </p>
                  )}
                  {update.file && (
                    <button
                      type="button"
                      onClick={() =>
                        void openSignedUrl(() =>
                          companyApi.shipmentFileUrl(shipment.orderId, update.file!.id),
                        )
                      }
                      className="inline-flex items-center gap-1 self-start text-small font-semibold text-link"
                    >
                      <Download aria-hidden="true" className="size-4" />
                      {update.file.name}
                    </button>
                  )}
                </>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function AddUpdate({ shipment }: { shipment: ShipmentDetails }) {
  const { t } = useTranslation();
  const name = useMilestoneName();
  const refresh = useRefresh(shipment.orderId);
  const lastPosition = Math.max(
    0,
    ...shipment.updates.map(
      (u) => shipment.milestones.find((m) => m.code === u.milestone)?.position ?? 0,
    ),
  );
  // forward only (spec §4.2); "delivered" has its own button
  const next = shipment.milestones.filter(
    (m) => m.position > lastPosition && m.code !== SHIPMENT_RULES.finalMilestone,
  );
  const [picked, setPicked] = useState(next[0]?.code ?? '');
  // after an update the next steps move on: a choice no longer offered falls back to the first
  const milestone = next.some((m) => m.code === picked) ? picked : (next[0]?.code ?? '');
  const [note, setNote] = useState('');
  const [visible, setVisible] = useState(true);
  const [tracking, setTracking] = useState(shipment.trackingReference ?? '');
  const [file, setFile] = useState<File | null>(null);
  const save = useMutation({
    mutationFn: () =>
      companyApi.addShipmentUpdate(
        shipment.orderId,
        {
          milestone,
          note: note.trim() || undefined,
          visibleToClient: visible,
          trackingReference:
            tracking.trim() && tracking.trim() !== shipment.trackingReference
              ? tracking.trim()
              : undefined,
        },
        file,
      ),
    onSuccess: async () => {
      toast.success(t('companyPortal.shipments.updateAdded'));
      setNote('');
      setFile(null);
      await refresh();
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  if (shipment.status !== 'in_progress') return null;
  if (!next.length)
    return (
      <p className="text-small text-muted">{t('companyPortal.shipments.onlyDeliveredLeft')}</p>
    );
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Select
        label={t('companyPortal.shipments.milestone')}
        options={next.map((m) => ({ value: m.code, label: name(m) }))}
        value={milestone}
        onChange={(e) => setPicked(e.target.value)}
      />
      <Textarea
        label={t('companyPortal.shipments.note')}
        maxLength={SHIPMENT_RULES.note.max}
        value={note}
        onChange={(e) => setNote(e.target.value)}
      />
      <Input
        label={t('companyPortal.shipments.tracking')}
        hint={t('companyPortal.shipments.trackingHint')}
        maxLength={SHIPMENT_RULES.tracking.max}
        dir="ltr"
        value={tracking}
        onChange={(e) => setTracking(e.target.value)}
      />
      <Input
        type="file"
        accept={ACCEPT}
        label={t('companyPortal.shipments.file')}
        hint={t('companyPortal.shipments.fileHint')}
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <Switch
        label={t('companyPortal.shipments.visibleToClient')}
        checked={visible}
        onChange={(e) => setVisible(e.target.checked)}
      />
      <Button type="submit" shape="form" loading={save.isPending} className="self-start">
        {t('companyPortal.shipments.addUpdate')}
      </Button>
    </form>
  );
}

function Documents({ shipment }: { shipment: ShipmentDetails }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const refresh = useRefresh(shipment.orderId);
  const [type, setType] = useState<ShipmentDocumentType>('bill_of_lading');
  const [shared, setShared] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const upload = useMutation({
    mutationFn: () =>
      companyApi.addShipmentDocument(shipment.orderId, { type, sharedWithClient: shared }, file!),
    onSuccess: async () => {
      toast.success(t('companyPortal.shipments.documentAdded'));
      setFile(null);
      await refresh();
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });
  return (
    <div className="flex flex-col gap-4">
      {shipment.documents.length === 0 ? (
        <p className="text-small text-muted">{t('companyPortal.shipments.noDocuments')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shipment.documents.map((doc) => (
            <li
              key={doc.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-slate-200 p-3"
            >
              <span className="flex items-center gap-2">
                <FileText aria-hidden="true" className="size-5 text-muted" />
                <span className="flex flex-col">
                  <span className="text-small font-semibold text-heading">
                    {t(`companyPortal.shipments.documentTypes.${doc.type}`)}
                  </span>
                  <span className="text-caption text-muted">
                    {doc.name} · {formatDate(doc.uploadedAt)}
                    {doc.uploadedBy && ` · ${doc.uploadedBy}`}
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-2">
                {doc.sharedWithClient ? (
                  <span className="rounded-full bg-blue-50 px-2 py-0.5 text-caption font-semibold text-blue-700">
                    {t('companyPortal.shipments.shared')}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-2 py-0.5 text-caption font-semibold text-muted">
                    <Lock aria-hidden="true" className="size-3" />
                    {t('companyPortal.shipments.internal')}
                  </span>
                )}
                <Button
                  variant="ghost"
                  shape="form"
                  className="h-10 px-3 text-small"
                  onClick={() =>
                    void openSignedUrl(() => companyApi.shipmentFileUrl(shipment.orderId, doc.id))
                  }
                  aria-label={`${t('companyPortal.shipments.download')} — ${doc.name}`}
                >
                  <Download aria-hidden="true" className="size-4" />
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (file) upload.mutate();
        }}
      >
        <Select
          label={t('companyPortal.shipments.documentType')}
          options={SHIPMENT_DOCUMENT_TYPES.map((value) => ({
            value,
            label: t(`companyPortal.shipments.documentTypes.${value}`),
          }))}
          value={type}
          onChange={(e) => setType(e.target.value as ShipmentDocumentType)}
        />
        <Input
          type="file"
          accept={ACCEPT}
          label={t('companyPortal.shipments.file')}
          hint={t('companyPortal.shipments.documentHint')}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
        <Switch
          label={t('companyPortal.shipments.shareWithClient')}
          checked={shared}
          onChange={(e) => setShared(e.target.checked)}
        />
        <Button
          type="submit"
          shape="form"
          disabled={!file}
          loading={upload.isPending}
          className="self-start"
        >
          {t('companyPortal.shipments.uploadDocument')}
        </Button>
      </form>
    </div>
  );
}

function Details({ shipment }: { shipment: ShipmentDetails }) {
  const { t } = useTranslation();
  const { formatDate } = useDateFormat();
  const total = useOfferTotal();
  const refresh = useRefresh(shipment.orderId);
  const [confirmDelivered, setConfirmDelivered] = useState(false);
  const { clientType, ...rest } = shipment.order;
  const sections = useSections(shipment.service, { ...rest, contact: { clientType } });
  const delivered = useMutation({
    mutationFn: () => companyApi.markDelivered(shipment.offer.id),
    onSuccess: async () => {
      toast.success(t('companyPortal.offers.delivered'));
      await refresh();
    },
    onError: (error) => toast.error(t(errorKey(error))),
  });

  return (
    <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2 text-small text-muted">
          <CategoryChip category={shipment.category} />
          <CompanyOrderStatusBadge status={shipment.status} />
          <span>
            {t('companyPortal.shipments.acceptedOn', { date: formatDate(shipment.acceptedAt) })}
          </span>
          {shipment.trackingReference && (
            <span
              dir="ltr"
              className="rounded-full bg-slate-50 px-2 py-0.5 font-semibold text-heading"
            >
              {shipment.trackingReference}
            </span>
          )}
        </div>
        <ClientDetails client={shipment.client} />
        <Section title={t('companyPortal.shipments.progress')}>
          <Milestones shipment={shipment} />
          <AddUpdate shipment={shipment} />
          {shipment.status === 'in_progress' && (
            <Button
              variant="secondary"
              shape="form"
              className="self-start"
              onClick={() => setConfirmDelivered(true)}
            >
              {t('companyPortal.offers.markDelivered')}
            </Button>
          )}
          {shipment.status === 'delivered' && (
            <Alert tone="info">{t('companyPortal.shipments.awaitingClient')}</Alert>
          )}
        </Section>
        <Section title={t('companyPortal.shipments.documents')}>
          <Documents shipment={shipment} />
        </Section>
        {sections.map((section) => (
          <Section key={section.step} title={section.title}>
            <Rows rows={section.rows} />
          </Section>
        ))}
      </div>
      <div className="flex flex-col gap-5">
        <Section title={t('companyPortal.shipments.agreedOffer')}>
          <p className="text-h3 text-heading">{total(shipment.agreedTotal)}</p>
          <p className="text-caption text-muted">
            {shipment.offer.id} · {formatDate(shipment.offer.createdAt)}
          </p>
          {shipment.offer.terms.notes && (
            <p dir="auto" className="text-small whitespace-pre-line text-body">
              {shipment.offer.terms.notes}
            </p>
          )}
        </Section>
        <Section title={t('companyPortal.details.attachments')}>
          {shipment.attachments.length ? (
            <ul className="flex flex-col gap-1">
              {shipment.attachments.map((file) => (
                <li key={file.id}>
                  <button
                    type="button"
                    onClick={() =>
                      void openSignedUrl(() =>
                        companyApi.shipmentFileUrl(shipment.orderId, file.id),
                      )
                    }
                    className="inline-flex items-center gap-1 text-small font-semibold text-link"
                  >
                    <Download aria-hidden="true" className="size-4" />
                    <span dir="ltr">{file.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-small text-heading">—</p>
          )}
        </Section>
      </div>
      {confirmDelivered && (
        <ConfirmDialog
          title={t('companyPortal.offers.deliveredConfirm.title', { id: shipment.orderId })}
          description={t('companyPortal.offers.deliveredConfirm.text')}
          confirmLabel={t('companyPortal.offers.deliveredConfirm.confirm')}
          cancelLabel={t('ui.cancel')}
          onConfirm={() => {
            setConfirmDelivered(false);
            delivered.mutate();
          }}
          onCancel={() => setConfirmDelivered(false)}
        />
      )}
    </div>
  );
}

export default function ShipmentDetailsPage() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const shipment = useShipment(id);
  return (
    <>
      <CompanyPageHeader title={t('companyPortal.shipments.detailTitle', { id })} />
      <QueryState query={shipment}>{(data) => <Details shipment={data} />}</QueryState>
    </>
  );
}
