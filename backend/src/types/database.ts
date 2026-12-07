import type {
  ApplicationStatus,
  AttachmentSlot,
  CompanyActivity,
  CompanyOverviewExtras,
  CompanyRequest,
  CurrencyCode,
  ForeignCurrency,
  InvitationStatus,
  MemberRole,
  MemberStatus,
  ReportType,
  ReviewsSummary,
  ShipmentDocumentType,
  SupportCategory,
  SupportStatus,
  ClientEventType,
  ClientOrderFilter,
  ClientOrderList,
  CompanyCounts,
  CompanyEventType,
  CompanyKpis,
  DashboardRange,
  InquiryStatus,
  InternationalScope,
  OfferStatus,
  OfferSubmissionStatus,
  OfferTemplate,
  OrderStatus,
  ServiceCategory,
  DocumentType,
  Gender,
  OrderMime,
  OrderUploadPurpose,
  OtpPurpose,
  ServiceType,
  StatusActorType,
  TransitMethod,
  TransitSource,
  UserRole,
} from '@mirhalgo/shared';

/**
 * Typed view of the tables in backend/supabase/migrations (hand-written, keep in sync).
 * Can be regenerated with `supabase gen types typescript --linked`.
 */
type Timestamp = string;

type Table<Row, Insert, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};

export type ProfileRow = {
  id: string;
  role: UserRole;
  /** null for companies (MW_002), required for customers (check constraint) */
  first_name: string | null;
  last_name: string | null;
  gender: Gender | null;
  email: string;
  phone: string;
  email_verified_at: Timestamp | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type EmailOtpRow = {
  id: string;
  user_id: string;
  email: string;
  purpose: OtpPurpose;
  code_hash: string;
  attempts: number;
  expires_at: Timestamp;
  consumed_at: Timestamp | null;
  invalidated_at: Timestamp | null;
  ip: string | null;
  created_at: Timestamp;
};

export type ContactMessageRow = {
  id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  message: string;
  email_sent: boolean;
  ip: string | null;
  created_at: Timestamp;
};

export type CompanyDocumentRow = {
  id: string;
  company_id: string;
  type: DocumentType;
  storage_bucket: string;
  storage_path: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: Timestamp;
  /** MW_006 §8.3: versions, review status, expiry */
  version: number;
  status: 'approved' | 'pending_review' | 'superseded' | 'rejected';
  expires_at: string | null;
  uploaded_by: string | null;
  reviewed_at: Timestamp | null;
  reminders_sent: string[];
};

export type CompanyApplicationRow = {
  id: string;
  company_id: string;
  reference_number: string;
  status: ApplicationStatus;
  submitted_at: Timestamp;
  declaration_accepted_at: Timestamp;
  terms_version: string;
  terms_accepted_at: Timestamp;
  submit_ip: string | null;
  user_agent: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};

/** The columns the API reads (uniqueness pre-check, notification email). */
export type CompanyRow = {
  id: string;
  legal_name: string;
  country_code: string;
  region_id: string;
  activities: string[];
  commercial_register_number: string;
  tax_number: string;
  whatsapp: string | null;
  /** MW_005: set by approve-company (--suspend / --allow) */
  offer_submission: OfferSubmissionStatus;
  // MW_006 §8
  representative_name: string;
  representative_title: string;
  city: string;
  street: string;
  website: string | null;
  years_in_business: number | null;
  display_name: string | null;
  about_ar: string | null;
  about_en: string | null;
  social_links: Record<string, string>;
  contact_email: string | null;
  contact_phone: string | null;
  operations_email: string | null;
  hide_offers: boolean;
  suspension_reason: 'document_expired' | 'administration' | null;
  max_members: number;
  deactivated_at: Timestamp | null;
};

/** Reference lists (MW_003): public read of active rows, written by migrations only. */
export type CountryRow = {
  code: string;
  name_ar: string;
  name_en: string;
  dial_code: string | null;
  company_signup: boolean;
  china_delivery: boolean;
  sort: number;
  active: boolean;
};

export type RegionRow = {
  id: string;
  country_code: string;
  name_ar: string;
  name_en: string;
  sort: number;
  active: boolean;
};

/** Cities, airports: same shape as regions (id + country + names). Ports add the UN/LOCODE. */
export type PlaceRow = RegionRow;
export type PortRow = RegionRow & { unlocode: string | null };

/** Container types, truck types, shipping lines. */
export type OptionRow = {
  id: string;
  name_ar: string;
  name_en: string;
  sort: number;
  active: boolean;
};

export type TransitEstimateRow = {
  source: TransitSource;
  method: TransitMethod;
  min_days: number;
  max_days: number;
  active: boolean;
};

/** Request balance (MW_003 B2): written only by grant_balance() / submit_order(). */
export type CustomerBalanceRow = { customer_id: string; balance: number; updated_at: Timestamp };

/** Drafts + uploads (MW_003 B3). Written by the backend only. */
export type OrderDraftRow = {
  id: string;
  customer_id: string;
  service: ServiceType;
  payload: Record<string, unknown>;
  form_version: string;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type OrderUploadRow = {
  id: string;
  customer_id: string;
  purpose: OrderUploadPurpose;
  storage_path: string;
  original_name: string;
  mime_type: OrderMime;
  size_bytes: number;
  draft_id: string | null;
  order_id: string | null;
  /** set with order_id by submit_order() (MW_003 B4) */
  slot: AttachmentSlot | null;
  cargo_item_id: number | null;
  created_at: Timestamp;
};

/** A stored file: bucket + path (from list_expired_company_registrations / company_documents). */
export type StoredFile = { bucket: string; path: string };

export type ClaimOtpStatus = 'ok' | 'none' | 'expired' | 'exhausted';

// ── MW_005: marketplace (written only through the marketplace functions) ───────────────────

export type OfferRow = {
  id: string;
  order_id: string;
  company_id: string;
  template: OfferTemplate;
  details: Record<string, unknown>;
  /** MW_006: integer minor units (bigint; supabase-js returns numbers) */
  foreign_amount_minor: number | null;
  foreign_currency: ForeignCurrency | null;
  egp_amount_minor: number | null;
  status: OfferStatus;
  valid_until: string;
  terms: Record<string, unknown>;
  submitted_by: string | null;
  updated_by: string | null;
  withdrawn_at: Timestamp | null;
  withdrawal_reason: string | null;
  rejection_reason: string | null;
  submitted_at: Timestamp;
  updated_at: Timestamp;
  edited_at: Timestamp | null;
  decided_at: Timestamp | null;
  client_seen_at: Timestamp | null;
};

export type OrderCompanyMatchRow = {
  order_id: string;
  company_id: string;
  matched_at: Timestamp;
  first_viewed_at: Timestamp | null;
};

export type InquiryRow = {
  id: string;
  offer_id: string;
  order_id: string;
  company_id: string;
  customer_id: string;
  question: string;
  reply: string | null;
  status: InquiryStatus;
  asked_at: Timestamp;
  replied_at: Timestamp | null;
  replied_by: string | null;
  reply_file_path: string | null;
  reply_file_name: string | null;
  reply_file_mime: string | null;
  reply_file_size: number | null;
};

export type ActivityEventRow = {
  id: number;
  audience: 'company' | 'customer';
  recipient_id: string;
  type: CompanyEventType | ClientEventType;
  order_id: string | null;
  offer_id: string | null;
  inquiry_id: string | null;
  actor_type: 'system' | 'customer' | 'company' | 'admin';
  actor_id: string | null;
  metadata: Record<string, unknown>;
  created_at: Timestamp;
};

export type OrderStatusHistoryRow = {
  id: number;
  order_id: string;
  status: OrderStatus;
  actor_type: 'system' | 'customer' | 'company' | 'admin';
  actor_id: string | null;
  note: string | null;
  created_at: Timestamp;
};

/** One row of company_requests(): a matched order with its counts. */
export type CompanyRequestRow = {
  order_id: string;
  reference: string;
  service: ServiceType;
  category: ServiceCategory;
  status: OrderStatus;
  submitted_at: Timestamp;
  offers_count: number;
  our_offers_count: number;
  first_viewed_at: Timestamp | null;
  accepted_offer_company: string | null;
  hidden: boolean;
};

type OfferAmounts = {
  p_details: Record<string, unknown>;
  p_foreign_minor: number | null;
  p_foreign_currency: ForeignCurrency | null;
  p_egp_minor: number | null;
  p_valid_until: string;
  p_terms: Record<string, unknown>;
};

// ── MW_006 ──────────────────────────────────────────────────────────────────────────────

/** New tables: inserts / updates are checked by the database constraints. */
type Writable<Row> = Table<Row, Partial<Row>, Partial<Row>>;

/** A file stored with a row: {path, name, mime, size} (function argument). */
export type FileArg = { path: string; name: string; mime: string; size: number } | null;

export type CompanyMemberRow = {
  user_id: string;
  company_id: string;
  role: MemberRole;
  status: MemberStatus;
  invited_by: string | null;
  joined_at: Timestamp;
  deactivated_at: Timestamp | null;
  updated_at: Timestamp;
};

export type CompanyInvitationRow = {
  id: string;
  company_id: string;
  email: string;
  first_name: string;
  last_name: string;
  role: MemberRole;
  token_hash: string;
  status: InvitationStatus;
  invited_by: string | null;
  created_at: Timestamp;
  expires_at: Timestamp;
  sent_count: number;
  accepted_at: Timestamp | null;
  accepted_user_id: string | null;
  revoked_at: Timestamp | null;
};

export type ServiceChangeRow = {
  id: string;
  company_id: string;
  status: 'pending' | 'approved' | 'rejected';
  services: Record<string, unknown>;
  added_activities: CompanyActivity[];
  requested_by: string | null;
  created_at: Timestamp;
  decided_at: Timestamp | null;
};

export type MilestoneRow = {
  category: ServiceCategory;
  code: string;
  position: number;
  label_ar: string;
  label_en: string;
  active: boolean;
};

export type ShipmentUpdateRow = {
  id: number;
  order_id: string;
  company_id: string;
  category: ServiceCategory;
  milestone: string;
  note: string | null;
  file_path: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
  visible_to_client: boolean;
  member_id: string | null;
  created_at: Timestamp;
};

export type ShipmentDocumentRow = {
  id: string;
  order_id: string;
  company_id: string;
  type: ShipmentDocumentType;
  storage_path: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  shared_with_client: boolean;
  member_id: string | null;
  uploaded_at: Timestamp;
};

export type ReviewRow = {
  id: string;
  order_id: string;
  company_id: string;
  customer_id: string;
  overall: number;
  communication: number | null;
  punctuality: number | null;
  value: number | null;
  comment: string | null;
  created_at: Timestamp;
  edited_at: Timestamp | null;
  reply: string | null;
  replied_at: Timestamp | null;
  reply_edited_at: Timestamp | null;
  replied_by: string | null;
  company_seen_at: Timestamp | null;
};

export type NotificationRow = {
  id: number;
  recipient_id: string;
  type: string;
  data: Record<string, unknown>;
  created_at: Timestamp;
  read_at: Timestamp | null;
};

export type NotificationPreferenceRow = {
  user_id: string;
  type: string;
  in_app: boolean;
  email: boolean;
};

export type MemberPreferencesRow = {
  user_id: string;
  language: 'ar' | 'en';
  default_currency: CurrencyCode;
  default_validity_days: number;
  daily_summary: boolean;
  updated_at: Timestamp;
};

export type QuickReplyRow = {
  id: string;
  company_id: string;
  position: number;
  title: string;
  text: string;
  updated_by: string | null;
  updated_at: Timestamp;
};

export type EmailOutboxRow = {
  id: number;
  to_email: string;
  user_id: string | null;
  template: string;
  data: Record<string, unknown>;
  language: 'ar' | 'en';
  status: 'pending' | 'sending' | 'sent' | 'failed';
  attempts: number;
  next_attempt_at: Timestamp;
  locked_until: Timestamp | null;
  last_error: string | null;
  dedupe_key: string | null;
  created_at: Timestamp;
  sent_at: Timestamp | null;
};

export type SupportTicketRow = {
  id: string;
  company_id: string;
  created_by: string | null;
  category: SupportCategory;
  subject: string;
  order_id: string | null;
  status: SupportStatus;
  created_at: Timestamp;
  updated_at: Timestamp;
  company_seen_at: Timestamp;
};

export type SupportMessageRow = {
  id: number;
  ticket_id: string;
  author_type: 'company' | 'support';
  author_id: string | null;
  body: string;
  file_path: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: number | null;
  created_at: Timestamp;
};

export type LoginHistoryRow = {
  id: number;
  user_id: string;
  success: boolean;
  ip: string | null;
  user_agent: string | null;
  device_key: string | null;
  created_at: Timestamp;
};

export type EmailChangeRequestRow = {
  id: string;
  user_id: string;
  new_email: string;
  code_hash: string;
  attempts: number;
  expires_at: Timestamp;
  used_at: Timestamp | null;
  created_at: Timestamp;
};

export type AuditLogRow = {
  id: number;
  company_id: string | null;
  actor_id: string | null;
  action: string;
  entity_id: string | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  created_at: Timestamp;
};

export type BillingProfileRow = {
  company_id: string;
  legal_name: string;
  tax_number: string | null;
  address: string;
  email: string;
  updated_by: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
};

export type InvoiceRow = {
  id: string;
  number: string;
  party: 'company' | 'customer';
  company_id: string | null;
  customer_id: string | null;
  order_id: string | null;
  currency: CurrencyCode;
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  status: 'draft' | 'issued' | 'paid' | 'void';
  issued_at: Timestamp | null;
  pdf_path: string | null;
  created_at: Timestamp;
};

export type PaymentWebhookEventRow = {
  id: number;
  provider: string;
  event_id: string;
  payload: Record<string, unknown>;
  signature_valid: boolean;
  received_at: Timestamp;
  processed_at: Timestamp | null;
};

export type MemberContextRow = {
  company_id: string;
  role: MemberRole;
  member_status: MemberStatus;
  company_status: ApplicationStatus | null;
  deactivated: boolean;
  offer_submission: OfferSubmissionStatus;
  suspension_reason: 'document_expired' | 'administration' | null;
};

export type CompanyShipmentRow = {
  order_id: string;
  reference: string;
  service: ServiceType;
  category: ServiceCategory;
  status: OrderStatus;
  customer_id: string;
  contact_name: string;
  accepted_at: Timestamp;
  accepted_offer_id: string;
  agreed_foreign_minor: number | null;
  agreed_foreign_currency: ForeignCurrency | null;
  agreed_egp_minor: number | null;
  tracking_reference: string | null;
  current_milestone: string | null;
  last_update_at: Timestamp | null;
};

export type SessionRow = {
  id: string;
  created_at: Timestamp;
  last_active_at: Timestamp;
  user_agent: string | null;
  ip: string | null;
};

/** Totals as the SQL reads return them (minor units). */
export type RawTotal = {
  foreignMinor: number | null;
  foreignCurrency: ForeignCurrency | null;
  egpMinor: number | null;
};

export type CompetitorRowRaw = {
  orderId: string;
  category: ServiceCategory;
  service: ServiceType;
  ours: Array<RawTotal & { id: string; status: OfferStatus }>;
  visibleCount: number;
  hiddenCount: number;
};

export type CompetitorOffersRaw = {
  orderId: string;
  category: ServiceCategory;
  ourOfferIds: string[];
  competitors: Array<
    RawTotal & { label: number; status: OfferStatus; template: OfferTemplate; createdAt: Timestamp }
  >;
  hiddenCount: number;
};

export type DirectoryCompanyRaw = {
  id: string;
  displayName: string;
  activities: CompanyActivity[];
  internationalScope: InternationalScope | null;
  aboutAr: string | null;
  aboutEn: string | null;
  yearsInBusiness: number | null;
  fleetSize: number | null;
  website: string | null;
  socialLinks: Record<string, string>;
  country: string;
  region: string;
  domesticAllRegions: boolean | null;
  domesticRegions: string[];
  rating: number | null;
  reviewsCount: number;
  completedOrders: number;
  logoPath: string | null;
};

type ReviewArgs = {
  p_customer: string;
  p_reference: string;
  p_overall: number;
  p_communication: number | null;
  p_punctuality: number | null;
  p_value: number | null;
  p_comment: string | null;
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<
        ProfileRow,
        Omit<ProfileRow, 'role' | 'email_verified_at' | 'created_at' | 'updated_at'> &
          Partial<Pick<ProfileRow, 'role' | 'email_verified_at'>>,
        Partial<
          Pick<
            ProfileRow,
            'first_name' | 'last_name' | 'gender' | 'phone' | 'email' | 'email_verified_at'
          >
        >
      >;
      email_otps: Table<
        EmailOtpRow,
        Pick<EmailOtpRow, 'user_id' | 'email' | 'purpose' | 'code_hash' | 'expires_at' | 'ip'>,
        Partial<Pick<EmailOtpRow, 'consumed_at' | 'invalidated_at'>>
      >;
      contact_messages: Table<
        ContactMessageRow,
        Omit<ContactMessageRow, 'id' | 'email_sent' | 'created_at'>,
        Partial<Pick<ContactMessageRow, 'email_sent'>>
      >;
      // MW_002: written only through create_company_registration(); read by the backend.
      companies: Table<CompanyRow, never, Partial<CompanyRow>>;
      company_documents: Writable<CompanyDocumentRow>;
      company_services: Table<
        Record<string, unknown> & {
          company_id: string;
          international_scope: InternationalScope | null;
        },
        never,
        never
      >;
      company_applications: Table<CompanyApplicationRow, never, never>;
      // MW_003
      countries: Table<CountryRow, never, never>;
      regions: Table<RegionRow, never, never>;
      cities: Table<PlaceRow, never, never>;
      ports: Table<PortRow, never, never>;
      airports: Table<PlaceRow, never, never>;
      container_types: Table<OptionRow, never, never>;
      truck_types: Table<OptionRow, never, never>;
      shipping_lines: Table<OptionRow, never, never>;
      transit_estimates: Table<TransitEstimateRow, never, never>;
      customer_balances: Table<CustomerBalanceRow, never, never>;
      order_drafts: Table<OrderDraftRow, never, never>;
      // MW_003 B4: written only by submit_order(); read back as plain rows (orderRows.ts)
      orders: Table<Record<string, unknown> & { id: string; reference: string }, never, never>;
      order_shipments: Table<Record<string, unknown>, never, never>;
      order_container_groups: Table<Record<string, unknown>, never, never>;
      order_truck_groups: Table<Record<string, unknown>, never, never>;
      order_cargo_items: Table<Record<string, unknown>, never, never>;
      order_china_details: Table<Record<string, unknown>, never, never>;
      order_china_products: Table<Record<string, unknown>, never, never>;
      order_china_product_variants: Table<Record<string, unknown>, never, never>;
      order_uploads: Table<
        OrderUploadRow,
        Pick<
          OrderUploadRow,
          'customer_id' | 'purpose' | 'storage_path' | 'original_name' | 'mime_type' | 'size_bytes'
        >,
        never
      >;
      // MW_005
      order_status_history: Table<OrderStatusHistoryRow, never, never>;
      order_company_matches: Table<
        OrderCompanyMatchRow,
        never,
        Partial<Pick<OrderCompanyMatchRow, 'first_viewed_at'>>
      >;
      offers: Table<OfferRow, never, Partial<Pick<OfferRow, 'client_seen_at'>>>;
      inquiries: Table<InquiryRow, never, never>;
      activity_events: Table<ActivityEventRow, never, never>;
      // MW_006
      company_members: Writable<CompanyMemberRow>;
      company_invitations: Writable<CompanyInvitationRow>;
      company_service_changes: Writable<ServiceChangeRow>;
      company_domestic_regions: Table<{ company_id: string; region_id: string }, never, never>;
      shipment_milestones: Table<MilestoneRow, never, never>;
      shipment_updates: Table<ShipmentUpdateRow, never, never>;
      shipment_documents: Writable<ShipmentDocumentRow>;
      reviews: Table<ReviewRow, never, Partial<Pick<ReviewRow, 'company_seen_at'>>>;
      review_reports: Table<
        {
          id: number;
          review_id: string;
          company_id: string;
          member_id: string | null;
          reason: string | null;
          created_at: Timestamp;
        },
        never,
        never
      >;
      notifications: Table<NotificationRow, never, Partial<Pick<NotificationRow, 'read_at'>>>;
      notification_preferences: Writable<NotificationPreferenceRow>;
      member_preferences: Writable<MemberPreferencesRow>;
      quick_replies: Writable<QuickReplyRow>;
      email_outbox: Writable<EmailOutboxRow>;
      support_tickets: Writable<SupportTicketRow>;
      support_messages: Table<SupportMessageRow, never, never>;
      login_history: Writable<LoginHistoryRow>;
      email_change_requests: Writable<EmailChangeRequestRow>;
      audit_log: Writable<AuditLogRow>;
      billing_profiles: Writable<BillingProfileRow>;
      invoices: Table<InvoiceRow, never, never>;
      payment_webhook_events: Writable<PaymentWebhookEventRow>;
    };
    Views: {
      unmatched_orders: {
        Row: {
          id: string;
          reference: string;
          service: ServiceType;
          category: ServiceCategory | null;
          status: OrderStatus;
          submitted_at: Timestamp;
        };
        Relationships: [];
      };
    };
    Functions: {
      claim_otp_attempt: {
        Args: { p_email: string; p_purpose: OtpPurpose; p_max_attempts: number };
        Returns: Array<{
          status: ClaimOtpStatus;
          otp_id: string | null;
          user_id: string | null;
          code_hash: string | null;
          attempts: number | null;
        }>;
      };
      create_company_registration: {
        Args: {
          p_user_id: string;
          p_email: string;
          p_phone: string;
          p_company: Record<string, unknown>;
          p_services: Record<string, unknown>;
          /** Region ids of the company country (MW_003); empty with domestic_all_regions. */
          p_domestic_regions: string[];
          p_documents: Array<
            Pick<
              CompanyDocumentRow,
              | 'type'
              | 'storage_bucket'
              | 'storage_path'
              | 'original_name'
              | 'mime_type'
              | 'size_bytes'
            >
          >;
          p_consent: { terms_version: string; submit_ip: string | null; user_agent: string | null };
        };
        Returns: Array<{ application_id: string; reference_number: string }>;
      };
      save_order_draft: {
        Args: {
          p_customer_id: string;
          p_service: ServiceType;
          p_payload: Record<string, unknown>;
          p_form_version: string;
          p_upload_ids: string[];
        };
        Returns: Array<{ draft_id: string; updated_at: Timestamp }>;
      };
      list_orphan_uploads: {
        Args: { p_older_than?: string; p_limit?: number };
        Returns: Array<{ upload_id: string; storage_path: string }>;
      };
      list_expired_drafts: {
        Args: { p_older_than?: string; p_limit?: number };
        Returns: Array<{ draft_id: string; files: Array<{ id: string; path: string }> }>;
      };
      claim_job_lease: { Args: { p_name: string; p_seconds: number }; Returns: boolean };
      submit_order: {
        Args: {
          p_customer_id: string;
          p_order: Record<string, unknown>;
          p_attachments: Array<Record<string, unknown>>;
          p_idempotency_key: string;
          p_payload_hash: string;
        };
        Returns: Array<{
          order_id: string;
          reference: string;
          balance_after: number;
          replayed: boolean;
        }>;
      };
      grant_balance: {
        Args: {
          p_customer_id: string;
          p_amount: number;
          p_reason: string;
          p_unique_key: string;
          p_actor_type?: 'system' | 'customer' | 'admin';
          p_actor_id?: string | null;
        };
        /** The balance after the call. */
        Returns: number;
      };
      transition_application_status: {
        Args: {
          p_application_id: string;
          p_to: ApplicationStatus;
          p_actor_type: StatusActorType;
          p_actor_id?: string | null;
          p_note?: string | null;
        };
        Returns: ApplicationStatus;
      };
      list_expired_company_registrations: {
        Args: { p_older_than?: string; p_limit?: number };
        Returns: Array<{ user_id: string; documents: StoredFile[] }>;
      };
      revoke_user_sessions: { Args: { p_user_id: string }; Returns: number };
      // MW_005 (each raises its ErrorCode as the message, see services/marketplace.ts)
      submit_offer: {
        Args: OfferAmounts & {
          p_company: string;
          p_member: string;
          p_reference: string;
          p_template: OfferTemplate;
        };
        /** the new offer id */
        Returns: string;
      };
      update_offer: {
        Args: OfferAmounts & { p_company: string; p_member: string; p_offer: string };
        Returns: undefined;
      };
      accept_offer: {
        Args: {
          p_customer: string;
          p_reference: string;
          p_offer: string;
          p_require_payment?: boolean;
        };
        Returns: OrderStatus;
      };
      reject_offer: {
        Args: { p_customer: string; p_reference: string; p_offer: string; p_reason: string | null };
        Returns: OrderStatus;
      };
      cancel_order: {
        Args: { p_customer: string; p_reference: string; p_reason: string };
        Returns: OrderStatus;
      };
      mark_delivered: {
        Args: { p_company: string; p_member: string; p_offer: string };
        Returns: OrderStatus;
      };
      confirm_receipt: { Args: { p_customer: string; p_reference: string }; Returns: OrderStatus };
      complete_overdue_orders: { Args: { p_limit?: number }; Returns: number };
      ask_inquiry: {
        Args: { p_customer: string; p_reference: string; p_offer: string; p_question: string };
        /** the new inquiry id */
        Returns: string;
      };
      reply_inquiry: {
        Args: {
          p_company: string;
          p_member: string;
          p_inquiry: string;
          p_reply: string;
          p_file: FileArg;
        };
        Returns: undefined;
      };
      company_requests: {
        Args: { p_company: string; p_reference?: string | null };
        Returns: CompanyRequestRow[];
      };
      company_dashboard: {
        Args: { p_company: string; p_member: string; p_range: DashboardRange };
        Returns: { kpis: CompanyKpis; counts: CompanyCounts; extras: CompanyOverviewExtras };
      };
      // MW_006
      add_company_activity: {
        Args: {
          p_company: string;
          p_type: CompanyEventType;
          p_actor: string;
          p_metadata?: Record<string, unknown>;
        };
        Returns: undefined;
      };
      member_context: { Args: { p_user: string }; Returns: MemberContextRow[] };
      notify_user: {
        Args: { p_user: string; p_type: string; p_data?: Record<string, unknown> };
        Returns: undefined;
      };
      accept_invitation: { Args: { p_token_hash: string; p_user: string }; Returns: string };
      transfer_ownership: {
        Args: { p_company: string; p_from: string; p_to: string };
        Returns: undefined;
      };
      set_member_status: {
        Args: { p_company: string; p_actor: string; p_member: string; p_status: MemberStatus };
        Returns: undefined;
      };
      withdraw_offer: {
        Args: { p_company: string; p_member: string; p_offer: string; p_reason: string | null };
        Returns: undefined;
      };
      expire_offers: { Args: { p_limit?: number }; Returns: number };
      record_manual_payment: {
        Args: {
          p_reference: string;
          p_amount_minor: number;
          p_currency: CurrencyCode;
          p_provider_ref: string;
          p_note: string | null;
        };
        Returns: OrderStatus;
      };
      hide_request: {
        Args: { p_company: string; p_member: string; p_reference: string; p_hidden: boolean };
        Returns: undefined;
      };
      add_shipment_update: {
        Args: {
          p_company: string;
          p_member: string;
          p_reference: string;
          p_milestone: string;
          p_note: string | null;
          p_visible: boolean;
          p_tracking: string | null;
          p_file: FileArg;
        };
        Returns: number;
      };
      submit_review: { Args: ReviewArgs; Returns: string };
      update_review: { Args: ReviewArgs; Returns: undefined };
      reply_review: {
        Args: { p_company: string; p_member: string; p_review: string; p_text: string };
        Returns: undefined;
      };
      update_review_reply: {
        Args: { p_company: string; p_member: string; p_review: string; p_text: string };
        Returns: undefined;
      };
      report_review: {
        Args: { p_company: string; p_member: string; p_review: string; p_reason: string | null };
        Returns: undefined;
      };
      apply_company_services: {
        Args: {
          p_company: string;
          p_activities: CompanyActivity[];
          p_services: Record<string, unknown>;
          p_regions: string[];
        };
        Returns: undefined;
      };
      approve_service_change: { Args: { p_change: string }; Returns: string };
      approve_company_document: { Args: { p_document: string }; Returns: string };
      document_expiry_job: {
        Args: Record<string, never>;
        Returns: { reminders: number; suspended: number };
      };
      deactivate_company: { Args: { p_company: string; p_actor: string }; Returns: undefined };
      create_support_ticket: {
        Args: {
          p_company: string;
          p_member: string;
          p_category: SupportCategory;
          p_subject: string;
          p_order: string | null;
          p_body: string;
          p_file: FileArg;
        };
        Returns: string;
      };
      add_support_message: {
        Args: {
          p_ticket: string;
          p_author_type: 'company' | 'support';
          p_author: string | null;
          p_body: string;
          p_file?: FileArg;
          p_status?: SupportStatus | null;
        };
        Returns: number;
      };
      claim_outbox_batch: { Args: { p_limit?: number }; Returns: EmailOutboxRow[] };
      finish_outbox: {
        Args: { p_id: number; p_ok: boolean; p_error?: string | null };
        Returns: undefined;
      };
      queue_daily_summaries: { Args: Record<string, never>; Returns: number };
      expire_invitations: { Args: Record<string, never>; Returns: number };
      list_user_sessions: { Args: { p_user: string }; Returns: SessionRow[] };
      revoke_session: { Args: { p_user: string; p_session: string }; Returns: boolean };
      revoke_other_sessions: { Args: { p_user: string; p_keep: string | null }; Returns: number };
      company_request_page: {
        Args: {
          p_company: string;
          p_search: string | null;
          p_service: string | null;
          p_mode: string | null;
          p_from: string | null;
          p_to: string | null;
          p_unviewed: boolean;
          p_hidden: boolean;
          p_oldest: boolean;
          p_offset: number;
          p_limit: number;
        };
        Returns: { items: CompanyRequest[]; total: number; hiddenCount: number };
      };
      company_competitors: { Args: { p_company: string }; Returns: CompetitorRowRaw[] };
      company_competitor_offers: {
        Args: { p_company: string; p_reference: string };
        Returns: CompetitorOffersRaw;
      };
      company_shipments: {
        Args: { p_company: string; p_reference?: string | null };
        Returns: CompanyShipmentRow[];
      };
      company_review_summary: { Args: { p_company: string }; Returns: ReviewsSummary };
      company_report: {
        Args: { p_company: string; p_type: ReportType; p_from: string; p_to: string };
        Returns: unknown;
      };
      directory_companies: {
        Args: { p_company?: string | null };
        Returns: DirectoryCompanyRaw[];
      };
      customer_orders: {
        Args: {
          p_customer: string;
          p_status: ClientOrderFilter;
          p_search: string | null;
          p_oldest: boolean;
          p_offset: number;
          p_limit: number;
        };
        Returns: Omit<ClientOrderList, 'nextCursor'>;
      };
    };
    Enums: {
      user_role: UserRole;
      application_status: ApplicationStatus;
      status_actor_type: StatusActorType;
      company_document_type: DocumentType;
      gender: Gender;
      otp_purpose: OtpPurpose;
    };
    CompositeTypes: Record<never, never>;
  };
};
