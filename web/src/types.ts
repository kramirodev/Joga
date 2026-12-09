export type Role = "OWNER" | "ADMIN" | "OPERATOR";

export interface WebUser {
  id: string;
  status: string;
}

export interface WebSessionPayload {
  access_token: string;
  access_expires_at: string;
  csrf_token: string;
  user: WebUser;
  capabilities: string[];
}

export type VerificationStatus = "pending" | "verified" | "invalid" | string;

export interface Organization {
  id: string;
  name: string;
  status: string;
  role: Role;
  cnpj: string | null;
  cnpj_status: string | null;
  verification_status: VerificationStatus;
  cnpj_verified_at: string | null;
  cnpj_next_check_at: string | null;
  payout_ready: boolean;
  payout_status: string;
  pix_key_type: string | null;
  pix_key_masked: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationListResponse {
  organizations: Organization[];
}

export interface Member {
  user_id: string;
  display_name: string | null;
  role: Role;
  created_at: string;
}

export interface MemberListResponse {
  members: Member[];
}

export interface Venue {
  id: string;
  organization_id: string;
  venue_id: string | null;
  name: string;
  city: string | null;
  state: string | null;
  address_line: string | null;
  latitude: number | null;
  longitude: number | null;
  postal_code: string | null;
  geocoding_source: string | null;
  geocoding_precision: GeocodingPrecision | "manual" | null;
  geocoded_at: string | null;
  timezone: string;
  status: "active" | "inactive";
  created_at: string;
  updated_at: string;
}

export interface VenueListResponse {
  venues: Venue[];
}

export interface VenueSport {
  id: string;
  slug: string;
  name: string;
}

export interface VenueSpace {
  id: string;
  venue_id: string;
  name: string;
  description: string | null;
  is_covered: boolean;
  status: "active" | "inactive";
  sports: VenueSport[];
  created_at: string;
  updated_at: string;
}

export interface VenueSpaceListResponse {
  spaces: VenueSpace[];
}

export interface VenueAvailability {
  id: string;
  space_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  price_cents: number;
  slot_minutes: number;
  band_id: string | null;
}

export interface VenueAvailabilityListResponse {
  availability: VenueAvailability[];
}

export interface VenueBlackout {
  id: string;
  space_id: string;
  starts_at: string;
  ends_at: string;
  reason: string;
  external_reference: string | null;
  created_at: string;
}

export interface VenueBlackoutListResponse {
  blackouts: VenueBlackout[];
}

export interface BusinessHour {
  id: string;
  weekday: number;
  opens_at: string;
  closes_at: string;
}

export interface BusinessHourListResponse {
  business_hours: BusinessHour[];
}

export interface VenueClosure {
  id: string;
  starts_at: string;
  ends_at: string;
  reason: string;
  created_at: string;
}

export interface VenueClosureListResponse {
  closures: VenueClosure[];
}

export interface VenuePhoto {
  id: string;
  venue_id: string;
  space_id: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "REMOVED";
  content_type: string;
  size_bytes: number;
  width: number;
  height: number;
  caption: string | null;
  rejection_reason: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  content_url: string;
  can_review: boolean;
}

export interface VenuePhotoListResponse {
  photos: VenuePhoto[];
  can_review: boolean;
}

export interface BookingParticipant {
  id: string;
  user_id: string;
  seat: number;
  active: boolean;
  contribution_cents: number;
  payment_status: string;
  confirmed_at: string | null;
  declined_at: string | null;
  replaced_by_user_id: string | null;
  settled_with: string | null;
  tickets_consumed: number;
  presence_status: string;
  presence_method: string | null;
  presence_confirmed_at: string | null;
}

export interface BookingTimer {
  timer_type: "T1" | "T2" | "T3";
  status: string;
  started_at: string;
  deadline_at: string;
  ended_at: string | null;
}

export interface BookingHold {
  id: string;
  space_id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  released_at: string | null;
}

export interface BookingPayment {
  id: string;
  participant_id: string;
  version: number;
  amount_cents: number;
  status: string;
  paid_at: string | null;
}

export interface Booking {
  id: string;
  lobby_id: string;
  organization_id: string;
  organization_venue_id: string;
  venue_space_id: string;
  organization_venue_name: string | null;
  venue_space_name: string | null;
  format_id: string | null;
  format_name: string | null;
  band_code: string | null;
  band_label: string | null;
  tickets_per_seat: number | null;
  status: string;
  starts_at: string;
  ends_at: string;
  price_cents: number;
  currency: string;
  seats: number;
  policy_version: string;
  cancellation_policy: string;
  response_due_at: string | null;
  payment_due_at: string | null;
  hold_expires_at: string | null;
  accepted_at: string | null;
  confirmed_at: string | null;
  cancelled_at: string | null;
  expired_at: string | null;
  completed_at: string | null;
  presence_closed_at: string | null;
  players_per_team: number | null;
  formation_note: string | null;
  cancellation_reason: string | null;
  created_at: string;
  updated_at: string;
  participants: BookingParticipant[];
  timers: BookingTimer[];
  hold: BookingHold | null;
  payments: BookingPayment[];
  timezone: string | null;
}

export interface BookingListResponse {
  bookings: Booking[];
  total: number;
  limit: number;
  offset: number;
}

export interface BookingListParams {
  status?: string | null;
  from?: string | null;
  to?: string | null;
  limit?: number;
  offset?: number;
}

export interface OrganizationFinancialSummary {
  charged_cents: number;
  paid_cents: number;
  refunded_cents: number;
  pending_cents: number;
  released_cents: number;
  pending_release_cents: number;
  reversed_cents: number;
  failed_cents: number;
  disputed_cents: number;
  /** Valor do fornecedor. Nunca é receita do JOGA. */
  venue_price_cents: number;
  payments: number;
  refunds: number;
}

export type ReleaseStatus = "PENDING" | "RELEASED" | "FAILED" | "REVERSED";
export type DisputeStatus = "OPEN" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";

export interface Receivable {
  booking_id: string;
  release_id: string;
  /** Valor devido ao fornecedor (igual a venue_price_cents). */
  amount_cents: number;
  status: ReleaseStatus;
  eligible_at: string;
  released_at: string | null;
  starts_at: string;
  ends_at: string;
  has_open_dispute: boolean;
  dispute_id: string | null;
  venue_price_cents: number;
  fee_cents: number;
  total_cents: number;
  /** `simulated:<release_id>` no protótipo; comprovante real fica para a 14B. */
  receipt_reference: string | null;
  dispute_deadline: string;
  reason: string | null;
  /**
   * Fuso do estabelecimento da reserva. O backend ainda não envia este campo em
   * toda resposta; quando presente, todas as datas do repasse são exibidas nele.
   */
  timezone?: string | null;
}

export interface ReceivableListResponse {
  receivables: Receivable[];
  total: number;
  limit: number;
  offset: number;
}

export interface LedgerEntry {
  id: string;
  booking_payment_id: string | null;
  release_id: string | null;
  entry_type: "PAYMENT_CONFIRMED" | "PAYMENT_REFUNDED" | "VENUE_RELEASE" | string;
  direction: "CREDIT" | "DEBIT";
  amount_cents: number;
  venue_price_cents: number | null;
  fee_cents: number | null;
  total_cents: number | null;
  status: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface FinancialStatementEntry extends LedgerEntry {
  booking_id: string;
}

export interface BookingPricing {
  venue_price_cents: number;
  fee_cents: number;
  fee_percent_applied: number;
  total_cents: number;
  pricing_version: string;
}

export interface FiscalDocument {
  id: string;
  status: string;
  amount_cents: number;
  number: string | null;
  provider_ref: string | null;
  issued_at: string | null;
}

export interface BookingRefund {
  id: string;
  booking_payment_id: string;
  amount_cents: number;
  status: "PENDING" | "PROCESSED" | "FAILED" | string;
  reason: string | null;
  provider_reference: string | null;
  processed_at: string | null;
  created_at: string;
}

export interface BookingFinancialResponse {
  booking_id: string;
  pricing: BookingPricing;
  release: Receivable | null;
  dispute: FinancialDispute | null;
  fiscal_document: FiscalDocument | null;
  ledger: LedgerEntry[];
  refunds: BookingRefund[];
}

export interface FinancialStatementListResponse {
  entries: FinancialStatementEntry[];
  total: number;
  limit: number;
  offset: number;
}

export interface FinancialDispute {
  id: string;
  organization_id: string;
  booking_id: string;
  release_id: string | null;
  amount_cents: number;
  status: DisputeStatus;
  deadline_at: string;
  reason: string;
  evidence: string | null;
  decision_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /** Fuso do estabelecimento; opcional enquanto o backend não o envia. */
  timezone?: string | null;
}

export interface FinancialDisputeListResponse {
  disputes: FinancialDispute[];
  total: number;
  limit: number;
  offset: number;
}

export interface CommissionRow {
  booking_id: string;
  starts_at: string;
  confirmed_at: string;
  venue_price_cents: number;
  fee_cents: number;
  total_cents: number;
  release_status: ReleaseStatus | null;
}

export interface CommissionTotals {
  bookings: number;
  venue_price_cents: number;
  total_cents: number;
}

export interface CommissionResponse {
  rows: CommissionRow[];
  totals: CommissionTotals;
  limit: number;
  offset: number;
}

export interface SportCatalogItem {
  id: string;
  slug: string;
  name: string;
  formats: Array<{ id: string; slug: string; name: string }>;
}

export interface SportCatalogResponse {
  sports: SportCatalogItem[];
}

export interface AuditEvent {
  id: string;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface AuditListResponse {
  audit: AuditEvent[];
  total: number;
  limit: number;
  offset: number;
}

export type AdminUserStatus = "pending" | "active" | "suspended" | "deleted";

export interface AdminUserSummary {
  id: string;
  /** Tag pública (`#E38C69F5`), usada para desambiguar nomes repetidos. */
  tag: string;
  email: string | null;
  display_name: string | null;
  status: AdminUserStatus | string;
  suspended_until: string | null;
  created_at: string;
}

export interface AdminUserDetail extends AdminUserSummary {
  /** CPF sempre mascarado pela API; o painel nunca recebe o valor completo. */
  cpf_masked: string | null;
  email_verified?: boolean;
  last_login_at?: string | null;
  updated_at?: string | null;
  roles?: string[];
  capabilities?: string[];
}

export interface AdminUserListResponse {
  users: AdminUserSummary[];
  total: number;
  page: number;
  page_size: number;
}

export interface AdminSessionsRevokeResponse {
  revoked: number;
}

export interface AdminAuditEvent {
  id: string;
  actor_user_id: string | null;
  action: string;
  reason: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface AdminUserAuditResponse {
  events: AdminAuditEvent[];
}

export interface AdminSportFormat {
  id: string;
  slug: string;
  name: string;
  team_size: number;
  players_per_team: number;
  total_participants: number;
  duration_minutes: number;
  period_count: number;
  score_model: string;
  positions: string[];
  active: boolean;
  version: number;
  /** Reservas já usam este formato; o tamanho de equipe não pode mudar. */
  in_use?: boolean;
}

export interface AdminSport {
  id: string;
  slug: string;
  name: string;
  icon_key: string;
  sort_order: number;
  active: boolean;
  formats: AdminSportFormat[];
}

export interface AdminSportFormatPayload {
  slug: string;
  name: string;
  team_size: number;
  players_per_team: number;
  duration_minutes: number;
  period_count: number;
  score_model: string;
  positions: string[];
}

export interface AdminSportCreatePayload {
  slug: string;
  name: string;
  icon_key: string;
  sort_order: number;
  formats: AdminSportFormatPayload[];
  reason: string;
}

export interface AdminSportUpdatePayload {
  name: string;
  icon_key: string;
  sort_order: number;
  reason: string;
}

export interface AdminSportListResponse {
  sports: AdminSport[];
}

export interface AdminPricingBandSuggestion {
  code: string;
  label: string;
  max_price_cents: number;
  tickets: number;
  player_price_cents: number;
  invariant_ok: boolean;
}

export interface AdminPricingSuggestionResponse {
  team_size: number;
  mode: string;
  calibration_cents: number;
  bands: AdminPricingBandSuggestion[];
}

export type AdminPricingMode = "standard" | "contingency";

export interface AdminBandTicketsPayload {
  band_code: string;
  team_size: number;
  tickets: number;
  mode: AdminPricingMode;
  reason: string;
}

export interface VisualCatalogItem {
  key: string;
  kind: string;
  name: string;
  asset_ref: string;
  season: string | null;
  unlock_state: string;
  /** O backend devolve apenas itens ativos; o campo é aceito para filtro. */
  active?: boolean;
}

export interface VisualCatalogResponse {
  catalog_version: number;
  items: VisualCatalogItem[];
}

export interface AdminPublicVenueSpace {
  id: string;
  venue_id: string;
  name: string;
  description: string | null;
  is_covered: boolean;
  sport_id: string | null;
  format_id: string | null;
  price_cents: number | null;
  status: "active" | "inactive";
  created_at?: string;
  updated_at?: string;
}

export interface AdminPublicVenue {
  id: string;
  organization_id?: string;
  name: string;
  city: string | null;
  state: string | null;
  address_line: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  geocoding_source?: string | null;
  geocoding_precision?: string | null;
  is_public: boolean;
  status: "active" | "inactive" | string;
  spaces_count: number;
  /** Somente espaços com `status = "active"`; usado para decidir a descoberta. */
  active_spaces_count: number;
  created_at?: string;
  updated_at?: string;
}

export interface AdminPublicVenueDetail extends AdminPublicVenue {
  spaces: AdminPublicVenueSpace[];
}

export interface AdminPublicVenueListResponse {
  venues: AdminPublicVenue[];
  total: number;
  page: number;
  page_size: number;
}

/** Quadra de qualquer organização, como a administração da plataforma a enxerga. */
export interface AdminVenue {
  id: string;
  organization_id: string;
  organization_name: string;
  organization_is_platform: boolean;
  organization_status: string;
  name: string;
  city: string | null;
  state: string | null;
  address_line: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  is_public: boolean;
  status: "active" | "inactive" | string;
  spaces_count: number;
  active_spaces_count: number;
  created_at: string;
  updated_at: string;
}

export interface AdminVenueListResponse {
  total: number;
  page: number;
  page_size: number;
  venues: AdminVenue[];
}

/** Detalhe da quadra na administração, com os espaços vinculados. */
export interface AdminVenueDetail extends AdminVenue {
  spaces: AdminPublicVenueSpace[];
}

export interface AdminVenueUpdatePayload {
  name?: string;
  city?: string;
  state?: string;
  address_line?: string;
  postal_code?: string | null;
  latitude?: number;
  longitude?: number;
  is_public?: boolean;
  reason: string;
}

export interface AdminPublicVenueCreatePayload {
  name: string;
  city: string;
  state: string;
  address_line: string;
  postal_code: string | null;
  latitude: number;
  longitude: number;
  is_public: boolean;
  reason: string;
}

export interface AdminPublicVenueUpdatePayload {
  name?: string;
  city?: string;
  state?: string;
  address_line?: string;
  postal_code?: string | null;
  latitude?: number;
  longitude?: number;
  is_public?: true;
  reason: string;
}

export interface AdminPublicVenueSpacePayload {
  name: string;
  description?: string | null;
  is_covered?: boolean;
  sport_id: string;
  format_id: string;
  price_cents: number;
  status: "active" | "inactive";
  reason: string;
}

export interface AdminVenueAvailability {
  id: string;
  space_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  price_cents: number;
  slot_minutes: number;
}

export interface AdminVenueAvailabilityPayload {
  space_id: string;
  weekday: number;
  start_time: string;
  end_time: string;
  price_cents: number;
  slot_minutes?: number;
  reason: string;
}

export interface AdminVenueBusinessHour {
  id: string;
  weekday: number;
  opens_at: string;
  closes_at: string;
}

export interface AdminVenueBusinessHourPayload {
  weekday: number;
  opens_at: string;
  closes_at: string;
  reason: string;
}

/**
 * Evento do índice interno de confiabilidade da quadra (ADR 0090).
 *
 * A trilha é somente de IDs e códigos; não há PII de jogador nem contato.
 * `reversed_at` preenchido indica evento revertido por contestação procedente.
 */
export interface AdminVenueTrustEvent {
  id: string;
  event_type: string;
  label: string;
  base_delta: number;
  multiplier: number;
  effective_delta: number;
  booking_id: string | null;
  ref: string;
  occurred_at: string;
  created_at: string;
  reversed_at: string | null;
  source: string;
}

/** Leitura de `GET /admin/venues/{venue_space_id}/trust`. */
export interface AdminVenueTrust {
  venue_space_id: string;
  score: number;
  qualifying_events: number;
  status: "active" | "insufficient_sample" | string;
  algorithm_version: string;
  computed_at: string;
  total_events: number;
  page: number;
  page_size: number;
  events: AdminVenueTrustEvent[];
}

export interface AdminVenueTrustParams {
  page?: number;
  pageSize?: number;
}

export interface ChallengeResponse {
  challenge_id: string;
  expires_at: string;
  resend_after_seconds: number;
}

export interface VerifyResponse {
  challenge_id: string;
  purpose: string;
  verified_at: string;
  receipt_expires_at: string;
}

export interface PricingBand {
  id: string;
  code: string;
  label: string;
  max_price_cents: number;
  version: number;
}

export interface Presence {
  user_id: string;
  seat: number;
  active: boolean;
  pre_checked_in_at: string | null;
  status: string;
  method: string | null;
  confirmed_at: string | null;
  distance_m: number | null;
  accuracy_m: number | null;
}

export interface ModeratorMe {
  user_id: string;
  role: "ADMIN" | "MODERATOR";
}

export interface ModerationContextMessage {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

export interface ModerationReport {
  id: string;
  category: string;
  status: string;
  severity: string;
  priority: number;
  created_at: string;
  reviewed_at: string | null;
  decision_reason: string | null;
  reporter_id: string;
  target_user_id: string;
  lobby_id: string;
  description: string;
  context: ModerationContextMessage[];
  classifier_version: string;
  classifier_signals: Record<string, unknown> | null;
  reviewed_by: string | null;
}

export interface ModerationQueue {
  reports: ModerationReport[];
  stats: {
    open: number;
    in_review: number;
    appealed: number;
    high_priority: number;
  };
}

export interface ModerationAppeal {
  id: string;
  action_id: string;
  status: string;
  reason: string;
  created_at: string;
  decided_at: string | null;
  decision_reason: string | null;
}

export interface ModerationOperator {
  user_id: string;
  role: "ADMIN" | "MODERATOR";
  active: boolean;
  created_at: string;
  deactivated_at: string | null;
}

export interface OperatorNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  created_at: string;
  read_at: string | null;
}

export interface OperatorNotificationListResponse {
  notifications: OperatorNotification[];
  unread_count: number;
  limit: number;
  offset: number;
}

/** Notificação da central do usuário (`/me/notifications`). */
export interface UserNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  created_at: string;
  read_at: string | null;
}

export interface UserNotificationListResponse {
  notifications: UserNotification[];
  unread_count: number;
  limit: number;
  offset: number;
}

export interface MarkAllReadResponse {
  marked: number;
  unread_count: number;
}

export type GeocodingPrecision = "street" | "venue" | "approximate" | "unresolved";

export interface PostalCodeLookup {
  postal_code: string;
  street: string | null;
  neighborhood: string | null;
  city: string;
  state: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  precision: GeocodingPrecision;
  source: string;
  resolved_at: string;
}

export interface ObservabilityLevelCount {
  level: string;
  count: number;
}

export interface ObservabilityCategoryCount {
  category: string;
  count: number;
}

export interface ObservabilitySuspiciousUser {
  user_id: string;
  events: number;
  security_events: number;
  last_seen_at: string;
}

export interface ObservabilityHttpSummary {
  requests: number;
  status_4xx: number;
  status_5xx: number;
  slow_requests: number;
  avg_duration_ms: number | null;
}

export interface ObservabilityAuthSummary {
  unauthorized: number;
  forbidden: number;
  rate_limited: number;
  failed_logins: number;
}

export interface ObservabilityJobSummary {
  started: number;
  finished: number;
  failed: number;
}

export interface ObservabilitySummaryWindow {
  from_at: string;
  to_at: string;
  total_events: number;
  by_level: ObservabilityLevelCount[];
  by_category: ObservabilityCategoryCount[];
  http: ObservabilityHttpSummary;
  auth: ObservabilityAuthSummary;
  jobs: ObservabilityJobSummary;
  audit_events: number;
  security_events: number;
  suspicious_users: ObservabilitySuspiciousUser[];
}

export interface ObservabilitySummaryResponse {
  window: string;
  current: ObservabilitySummaryWindow;
  previous: ObservabilitySummaryWindow;
}

export interface ObservabilityAlert {
  code: string;
  level: string;
  count: number;
  threshold: number;
}

export interface ObservabilityAlertsResponse {
  window: string;
  from_at: string;
  to_at: string;
  alerts: ObservabilityAlert[];
}

export interface ObservabilityEvent {
  id: string;
  occurred_at: string;
  level: string;
  category: string;
  source: string;
  module: string | null;
  request_id: string | null;
  correlation_id: string | null;
  user_id: string | null;
  ip: string | null;
  ip_masked: boolean;
  user_agent: string | null;
  endpoint: string | null;
  status: number | null;
  duration_ms: number | null;
  message: string | null;
  error_code: string | null;
  details: Record<string, unknown> | null;
}

export interface ObservabilityEventDetail extends ObservabilityEvent {
  stack: string | null;
  result: string | null;
}

export interface ObservabilityEventListResponse {
  events: ObservabilityEvent[];
  next_cursor: string | null;
}

export interface ObservabilityUserActivityResponse {
  user_id: string;
  events: ObservabilityEvent[];
  next_cursor: string | null;
}

export interface ObservabilityIpUserEntry {
  user_id: string;
  events: number;
  last_seen_at: string;
}

export interface ObservabilityIpReport {
  ip: string;
  ip_hash: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  total_events: number;
  security_events: number;
  failed_logins: number;
  users: ObservabilityIpUserEntry[];
  events: ObservabilityEvent[];
}

export interface ObservabilityEventFilters {
  from?: string;
  to?: string;
  level?: string;
  category?: string;
  userId?: string;
  ip?: string;
  endpoint?: string;
  status?: number;
  requestId?: string;
  correlationId?: string;
  q?: string;
}

export interface ObservabilityEventPageParams extends ObservabilityEventFilters {
  cursor?: string;
  limit?: number;
}

export interface ObservabilityExportParams extends ObservabilityEventFilters {
  format: "csv" | "json";
  fullIp?: boolean;
}

export interface ObservabilityExportFile {
  blob: Blob;
  filename: string;
  rows: number;
  truncated: boolean;
}

/** Evento do extrato financeiro (`finance_events`), somente leitura. */
export interface FinanceEvent {
  id: string;
  event_type: string;
  occurred_at: string;
  recorded_at: string;
  user_id: string | null;
  ref_type: string | null;
  ref_id: string | null;
  amount_cents: number | null;
  currency: string;
  metadata: Record<string, unknown>;
  source: string;
  dedupe_key: string | null;
  created_at: string;
}

export interface FinanceEventListResponse {
  items: FinanceEvent[];
  total: number;
  limit: number;
  offset: number;
}

export interface FinanceEventFilters {
  from?: string;
  to?: string;
  eventType?: string;
  limit?: number;
  offset?: number;
}

export interface FinanceExportFile {
  blob: Blob;
  filename: string;
}

/**
 * Evento de negócio do read model administrativo (`/admin/events`).
 * O servidor já remove PII; `properties` carrega apenas códigos estáveis.
 */
export interface ActivityEvent {
  id: string;
  source: string;
  type: string;
  occurred_at: string;
  summary: string;
  entity_ids: string[];
  properties: Record<string, unknown>;
}

export interface ActivityEventListResponse {
  events: ActivityEvent[];
  next_cursor: string | null;
}

export interface ActivityEventFilters {
  source?: string;
  type?: string;
  from?: string;
  to?: string;
  entityId?: string;
  cursor?: string;
  limit?: number;
}

/** Fonte de um cartão do painel de inteligência. */
export type InsightsSource = "postgres" | "posthog";

/** Unidade de apresentação do valor de um cartão. */
export type InsightsUnit = "count" | "percent" | "cents" | "seconds";

/**
 * Cartão agregado de `GET /admin/insights/overview`.
 *
 * `value` é `null` quando a métrica não tem número (fonte indisponível ou
 * definição ainda não derivável). `available` é a autoridade para exibir ou não
 * o valor; `reason` explica a indisponibilidade em código estável.
 */
export interface InsightsCard {
  key: string;
  label: string;
  value: number | null;
  unit: InsightsUnit | string;
  source: InsightsSource | string;
  available: boolean;
  definition: string;
  reason?: string | null;
}

export interface InsightsOverviewPeriod {
  from: string;
  to: string;
}

export interface InsightsOverviewEchoedFilters {
  sport: string | null;
  city: string | null;
  mode: string | null;
}

export interface InsightsOverviewResponse {
  period: InsightsOverviewPeriod;
  generated_at: string;
  filters: InsightsOverviewEchoedFilters;
  cards: InsightsCard[];
}

export interface InsightsOverviewFilters {
  from?: string;
  to?: string;
  sport?: string;
  city?: string;
  mode?: string;
}

/** As seis famílias de `GET /admin/insights/families`. */
export type InsightsFamilyKey =
  | "liquidity"
  | "reservations_finance"
  | "users_retention"
  | "quality"
  | "notifications"
  | "venues_b2b";

/** Dimensão do detalhamento devolvido pela família. */
export type InsightsBreakdownDimension = "day" | "organization" | "notification_kind";

/**
 * Métrica de uma família.
 *
 * `available` é a autoridade para exibir o valor. Quando `false`, o painel
 * mostra o motivo estável em `reason` no lugar do número — nunca zero.
 */
export interface InsightsFamilyMetric {
  key: string;
  label: string;
  value: number | null;
  unit: InsightsUnit | "score" | string;
  source: InsightsSource | string;
  available: boolean;
  definition: string;
  reason?: string | null;
}

/** Item do índice de famílias; resumo de disponibilidade por família. */
export interface InsightsFamilySummary {
  family: InsightsFamilyKey;
  label: string;
  available: boolean;
  reason: string | null;
  source: InsightsSource | string;
  definition: string;
  metrics_total: number;
  metrics_available: number;
}

export interface InsightsFamilyIndex {
  generated_at: string;
  families: InsightsFamilySummary[];
}

export interface InsightsFamilyPeriod {
  from: string;
  to: string;
}

export interface InsightsFamilyEchoedFilters {
  organization_id: string | null;
}

export interface InsightsBreakdownRow {
  bucket: string;
  label: string | null;
  values: Record<string, number | null>;
}

export interface InsightsFamilyBreakdown {
  dimension: InsightsBreakdownDimension | string;
  rows: InsightsBreakdownRow[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Resposta de `GET /admin/insights/families/{family}`.
 *
 * A resposta sempre traz todas as métricas catalogadas; as indisponíveis vêm
 * com `available: false` e `reason`, e `value: null`.
 */
export interface InsightsFamilyDetail {
  family: InsightsFamilyKey;
  label: string;
  available: boolean;
  reason: string | null;
  source: InsightsSource | string;
  definition: string;
  period: InsightsFamilyPeriod;
  generated_at: string;
  filters: InsightsFamilyEchoedFilters;
  metrics: InsightsFamilyMetric[];
  breakdown: InsightsFamilyBreakdown;
}

/** Filtros enviados ao endpoint de uma família. */
export interface InsightsFamilyRequestFilters {
  from?: string;
  to?: string;
  organizationId?: string;
  limit?: number;
  offset?: number;
}
