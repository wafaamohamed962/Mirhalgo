import type { SupportStatus } from '@mirhalgo/shared';
import type { StatusTone } from '../../portal/components/StatusBadge';

/** Support channels (MW_006 §10) and the ticket status colours. */
export const SUPPORT_WHATSAPP = '201000000000';
export const SUPPORT_EMAIL = 'mirhalgov1@gmail.com';
export const TICKET_TONES: Record<SupportStatus, StatusTone> = {
  open: 'warning',
  in_progress: 'blue',
  resolved: 'success',
};
