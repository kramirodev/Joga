import type {
  ActivityEventFilters,
  ActivityEventListResponse,
  AdminBandTicketsPayload,
  AdminPricingMode,
  AdminPricingSuggestionResponse,
  AdminPublicVenue,
  AdminPublicVenueCreatePayload,
  AdminPublicVenueDetail,
  AdminPublicVenueListResponse,
  AdminPublicVenueSpace,
  AdminPublicVenueSpacePayload,
  AdminPublicVenueUpdatePayload,
  AdminSessionsRevokeResponse,
  AdminSport,
  AdminSportCreatePayload,
  AdminSportListResponse,
  AdminSportUpdatePayload,
  AdminUserAuditResponse,
  AdminUserDetail,
  AdminUserListResponse,
  AdminVenue,
  AdminVenueAvailability,
  AdminVenueAvailabilityPayload,
  AdminVenueBusinessHour,
  AdminVenueBusinessHourPayload,
  AdminVenueDetail,
  AdminVenueListResponse,
  AdminVenueTrust,
  AdminVenueTrustParams,
  AdminVenueUpdatePayload,
  AuditListResponse,
  Booking,
  BookingFinancialResponse,
  BookingListParams,
  BookingListResponse,
  BusinessHour,
  BusinessHourListResponse,
  ChallengeResponse,
  CommissionResponse,
  FinancialDispute,
  FinancialDisputeListResponse,
  FinancialStatementListResponse,
  FinanceEventFilters,
  FinanceEventListResponse,
  FinanceExportFile,
  GeocodingPrecision,
  InsightsFamilyDetail,
  InsightsFamilyIndex,
  InsightsFamilyRequestFilters,
  InsightsOverviewFilters,
  InsightsOverviewResponse,
  MarkAllReadResponse,
  Member,
  MemberListResponse,
  ModerationAppeal,
  ModerationOperator,
  ModerationQueue,
  ModerationReport,
  ModeratorMe,
  ObservabilityAlertsResponse,
  ObservabilityEventDetail,
  ObservabilityEventFilters,
  ObservabilityEventListResponse,
  ObservabilityEventPageParams,
  ObservabilityExportFile,
  ObservabilityExportParams,
  ObservabilityIpReport,
  ObservabilitySummaryResponse,
  ObservabilityUserActivityResponse,
  OperatorNotification,
  OperatorNotificationListResponse,
  Organization,
  OrganizationFinancialSummary,
  OrganizationListResponse,
  PostalCodeLookup,
  Presence,
  PricingBand,
  ReceivableListResponse,
  Role,
  SportCatalogResponse,
  UserNotification,
  UserNotificationListResponse,
  Venue,
  VenueAvailability,
  VenueAvailabilityListResponse,
  VenueBlackout,
  VenueBlackoutListResponse,
  VenueClosure,
  VenueClosureListResponse,
  VenueListResponse,
  VenuePhoto,
  VenuePhotoListResponse,
  VenueSpace,
  VenueSpaceListResponse,
  VerifyResponse,
  VisualCatalogResponse,
  WebSessionPayload,
} from "../types";

const API_BASE = "/api/v1";
const CSRF_COOKIE = "joga_web_csrf";

const CLIENT_HEADERS = {
  "X-Client": "web",
  "X-App-Version": "0.1.0",
} as const;

function withClientHeaders(headers?: HeadersInit): Headers {
  const merged = new Headers(headers);
  for (const [key, value] of Object.entries(CLIENT_HEADERS)) {
    merged.set(key, value);
  }
  return merged;
}

export const SESSION_EXPIRED_EVENT = "joga:session-expired";

let accessToken: string | null = null;
let csrfToken: string | null = null;
let refreshInFlight: Promise<WebSessionPayload | null> | null = null;

export interface ValidationField {
  field: string;
  code: string;
  message: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | null;
  readonly fields: ValidationField[];
  readonly retryAfterSeconds: number | null;

  constructor(
    status: number,
    code: string,
    message?: string,
    requestId?: string | null,
    fields?: ValidationField[],
    retryAfterSeconds?: number | null,
  ) {
    super(message ?? code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId ?? null;
    this.fields = fields ?? [];
    this.retryAfterSeconds = retryAfterSeconds ?? null;
  }
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value.trim());
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  return Math.ceil(seconds);
}

export function setAuthTokens(tokens: { accessToken: string; csrfToken: string }): void {
  accessToken = tokens.accessToken;
  csrfToken = tokens.csrfToken;
}

export function clearAuthTokens(): void {
  accessToken = null;
  csrfToken = null;
}

function readCookie(name: string): string | null {
  const prefix = `${encodeURIComponent(name)}=`;
  for (const part of document.cookie.split(";")) {
    const item = part.trim();
    if (item.startsWith(prefix)) {
      return decodeURIComponent(item.slice(prefix.length));
    }
  }
  return null;
}

function currentCsrf(): string | null {
  return csrfToken ?? readCookie(CSRF_COOKIE);
}

function buildApiError(
  status: number,
  text: string,
  requestId: string | null,
  retryAfterSeconds: number | null,
): ApiError {
  let code = "request_failed";
  let message = `Falha na requisição (${status}).`;
  let fields: ValidationField[] = [];
  if (text) {
    try {
      const body = JSON.parse(text) as { detail?: unknown };
      if (typeof body.detail === "object" && body.detail !== null) {
        const detail = body.detail as {
          code?: unknown;
          message?: unknown;
          fields?: unknown;
        };
        if (typeof detail.code === "string") code = detail.code;
        if (typeof detail.message === "string") message = detail.message;
        if (Array.isArray(detail.fields)) {
          fields = detail.fields
            .filter(
              (field): field is ValidationField =>
                typeof field === "object" &&
                field !== null &&
                typeof (field as ValidationField).field === "string" &&
                typeof (field as ValidationField).code === "string" &&
                typeof (field as ValidationField).message === "string",
            )
            .map((field) => ({
              field: field.field,
              code: field.code,
              message: field.message,
            }));
        }
      } else if (typeof body.detail === "string") {
        message = body.detail;
      }
    } catch {
      // Resposta não JSON: mantém a mensagem genérica.
    }
  }
  return new ApiError(status, code, message, requestId, fields, retryAfterSeconds);
}

async function parseResponse<T>(response: Response): Promise<T> {
  if (response.status === 204) {
    return undefined as T;
  }

  const requestId = response.headers.get("x-request-id");
  const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
  const text = await response.text();
  if (!response.ok) {
    throw buildApiError(response.status, text, requestId, retryAfterSeconds);
  }

  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

async function readApiError(response: Response): Promise<ApiError> {
  const requestId = response.headers.get("x-request-id");
  const retryAfterSeconds = parseRetryAfter(response.headers.get("retry-after"));
  const text = await response.text();
  return buildApiError(response.status, text, requestId, retryAfterSeconds);
}

async function publicRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = withClientHeaders(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  return parseResponse<T>(response);
}

async function requestRaw(path: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const headers = withClientHeaders(init.headers);
  if (accessToken) {
    headers.set("Authorization", `Bearer ${accessToken}`);
  }
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const method = (init.method ?? "GET").toUpperCase();
  if (!["GET", "HEAD"].includes(method)) {
    const csrf = currentCsrf();
    if (csrf) headers.set("X-CSRF-Token", csrf);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: "same-origin",
  });

  if (response.status === 401 && retry && !path.startsWith("/auth/web/")) {
    const refreshed = await refreshSession();
    if (refreshed) {
      return requestRaw(path, init, false);
    }
    clearAuthTokens();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
  }

  return response;
}

async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  return parseResponse<T>(await requestRaw(path, init, retry));
}

async function doRefresh(): Promise<WebSessionPayload | null> {
  const csrf = currentCsrf();
  if (!csrf) return null;

  let retried = false;
  for (;;) {
    const response = await fetch(`${API_BASE}/auth/web/refresh`, {
      method: "POST",
      credentials: "same-origin",
      headers: withClientHeaders({ "X-CSRF-Token": csrf }),
    });
    if (response.ok) {
      const payload = await parseResponse<WebSessionPayload>(response);
      setAuthTokens({ accessToken: payload.access_token, csrfToken: payload.csrf_token });
      return payload;
    }

    const error = await readApiError(response);
    if (error.status !== 401 && error.status !== 403) {
      throw error;
    }
    // Conta suspensa é um estado próprio: não apaga tokens nem anuncia sessão expirada.
    if (error.code === "account_suspended") {
      throw error;
    }
    // Corrida de refresh (ADR 0058): o par vencedor já está no cookie; repete uma vez.
    if (error.code === "refresh_retry_required") {
      if (!retried) {
        retried = true;
        continue;
      }
      // Ainda transitório: não limpa a sessão; a próxima chamada pode recuperar.
      throw error;
    }

    clearAuthTokens();
    return null;
  }
}

export function refreshSession(): Promise<WebSessionPayload | null> {
  if (!refreshInFlight) {
    refreshInFlight = doRefresh().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

export type EmailCodePurpose = "registration" | "password_reset";

export async function requestEmailCode(
  email: string,
  purpose: EmailCodePurpose,
): Promise<ChallengeResponse> {
  return publicRequest<ChallengeResponse>("/auth/email/code", {
    method: "POST",
    body: JSON.stringify({ email, purpose }),
  });
}

export async function verifyEmailChallenge(
  challengeId: string,
  code: string,
): Promise<VerifyResponse> {
  return publicRequest<VerifyResponse>("/auth/email/verify", {
    method: "POST",
    body: JSON.stringify({ challenge_id: challengeId, code }),
  });
}

async function webEmailSession(
  path: "/auth/web/email/login" | "/auth/web/email/registration",
  body: { email: string; password: string; challenge_id?: string },
): Promise<WebSessionPayload> {
  const payload = await publicRequest<WebSessionPayload>(path, {
    method: "POST",
    body: JSON.stringify({ ...body, device_name: "Painel" }),
  });
  setAuthTokens({
    accessToken: payload.access_token,
    csrfToken: payload.csrf_token,
  });
  return payload;
}

export function webEmailLogin(email: string, password: string): Promise<WebSessionPayload> {
  return webEmailSession("/auth/web/email/login", { email, password });
}

export function webEmailRegistration(
  challengeId: string,
  email: string,
  password: string,
): Promise<WebSessionPayload> {
  return webEmailSession("/auth/web/email/registration", {
    challenge_id: challengeId,
    email,
    password,
  });
}

export function resetEmailPassword(
  challengeId: string,
  email: string,
  newPassword: string,
): Promise<void> {
  return publicRequest<void>("/auth/email/password/reset", {
    method: "POST",
    body: JSON.stringify({
      challenge_id: challengeId,
      email,
      new_password: newPassword,
    }),
  });
}

export function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  return request<void>("/me/password", {
    method: "POST",
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });
}

export async function webLogout(): Promise<void> {
  const csrf = currentCsrf();
  try {
    if (csrf) {
      await fetch(`${API_BASE}/auth/web/logout`, {
        method: "POST",
        credentials: "same-origin",
        headers: withClientHeaders({ "X-CSRF-Token": csrf }),
      });
    }
  } finally {
    clearAuthTokens();
  }
}

function memberPath(organizationId: string, userId: string): string {
  return `/organizations/${encodeURIComponent(organizationId)}/members/${encodeURIComponent(
    userId,
  )}`;
}

function venuePath(organizationId: string, venueId?: string): string {
  const base = `/organizations/${encodeURIComponent(organizationId)}/venues`;
  return venueId ? `${base}/${encodeURIComponent(venueId)}` : base;
}

function venueBase(organizationId: string, venueId: string): string {
  return venuePath(organizationId, venueId);
}

function adminUserPath(userId: string): string {
  return `/admin/users/${encodeURIComponent(userId)}`;
}

function adminVenuePath(venueId: string): string {
  return `/admin/venues/${encodeURIComponent(venueId)}`;
}

function adminObservabilityPath(suffix: string): string {
  return `/admin/observability${suffix}`;
}

function observabilityQuery(filters: ObservabilityEventFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.level) query.set("level", filters.level);
  if (filters.category) query.set("category", filters.category);
  if (filters.userId) query.set("user_id", filters.userId);
  if (filters.ip) query.set("ip", filters.ip);
  if (filters.endpoint) query.set("endpoint", filters.endpoint);
  if (filters.status) query.set("status", String(filters.status));
  if (filters.requestId) query.set("request_id", filters.requestId);
  if (filters.correlationId) query.set("correlation_id", filters.correlationId);
  if (filters.q) query.set("q", filters.q);
  return query;
}

/** Query do extrato financeiro. O endpoint usa `event_type`, `from`, `to` e offset/limit. */
function financeQuery(filters: FinanceEventFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.eventType) query.set("event_type", filters.eventType);
  return query;
}

/**
 * Query da visão geral de inteligência (`GET /admin/insights/overview`).
 * Todos os filtros são opcionais no contrato; o servidor decide o período
 * padrão quando `from`/`to` não são enviados.
 */
function insightsQuery(filters: InsightsOverviewFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.sport) query.set("sport", filters.sport);
  if (filters.city) query.set("city", filters.city);
  if (filters.mode) query.set("mode", filters.mode);
  return query;
}

/**
 * Query de uma família de insights. `from`/`to` são obrigatórios no contrato;
 * `organization_id` só é enviado quando a família suporta o filtro.
 */
function insightsFamilyQuery(filters: InsightsFamilyRequestFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.organizationId) query.set("organization_id", filters.organizationId);
  if (filters.limit !== undefined) query.set("limit", String(filters.limit));
  if (filters.offset !== undefined) query.set("offset", String(filters.offset));
  return query;
}

/**
 * Query da central de eventos (`GET /admin/events`). `from`/`to` vão em ISO e
 * `entity_id` só é enviado quando o operador informou um UUID válido.
 */
function eventsQuery(filters: ActivityEventFilters): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.source) query.set("source", filters.source);
  if (filters.type) query.set("type", filters.type);
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.entityId) query.set("entity_id", filters.entityId);
  return query;
}

export const api = {
  listOrganizations(): Promise<OrganizationListResponse> {
    return request<OrganizationListResponse>("/organizations");
  },

  createOrganization(payload: { name: string; cnpj: string; cpf: string }): Promise<Organization> {
    return request<Organization>("/organizations", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  verifyOrganization(
    organizationId: string,
    payload: { cnpj: string; cpf: string },
  ): Promise<Organization> {
    return request<Organization>(
      `/organizations/${encodeURIComponent(organizationId)}/verification`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  getOrganization(organizationId: string): Promise<Organization> {
    return request<Organization>(`/organizations/${encodeURIComponent(organizationId)}`);
  },

  updateOrganization(organizationId: string, name: string): Promise<Organization> {
    return request<Organization>(`/organizations/${encodeURIComponent(organizationId)}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  },

  updatePayout(
    organizationId: string,
    payload: { legal_document: string; pix_key_type: string; pix_key: string },
  ): Promise<Organization> {
    return request<Organization>(`/organizations/${encodeURIComponent(organizationId)}/payout`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  listMembers(organizationId: string): Promise<MemberListResponse> {
    return request<MemberListResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/members`,
    );
  },

  addMember(organizationId: string, userId: string, role: Role): Promise<Member> {
    return request<Member>(`/organizations/${encodeURIComponent(organizationId)}/members`, {
      method: "POST",
      body: JSON.stringify({ user_id: userId, role }),
    });
  },

  changeMemberRole(organizationId: string, userId: string, role: Role): Promise<Member> {
    return request<Member>(memberPath(organizationId, userId), {
      method: "PATCH",
      body: JSON.stringify({ role }),
    });
  },

  removeMember(organizationId: string, userId: string): Promise<void> {
    return request<void>(memberPath(organizationId, userId), { method: "DELETE" });
  },

  listVenues(organizationId: string): Promise<VenueListResponse> {
    return request<VenueListResponse>(venuePath(organizationId));
  },

  getVenue(organizationId: string, venueId: string): Promise<Venue> {
    return request<Venue>(venuePath(organizationId, venueId));
  },

  lookupPostalCode(postalCode: string, number?: string | null): Promise<PostalCodeLookup> {
    const cep = postalCode.replace(/\D/g, "");
    const trimmed = number?.trim();
    const query = trimmed ? `?number=${encodeURIComponent(trimmed)}` : "";
    return request<PostalCodeLookup>(`/geo/postal-codes/${encodeURIComponent(cep)}${query}`);
  },

  createVenue(
    organizationId: string,
    payload: {
      name: string;
      city: string | null;
      state: string | null;
      address_line: string | null;
      latitude: number;
      longitude: number;
      postal_code?: string | null;
      geocoding_source?: string | null;
      geocoding_precision?: GeocodingPrecision | "manual" | null;
      timezone?: string | null;
    },
  ): Promise<Venue> {
    return request<Venue>(venuePath(organizationId), {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateVenue(
    organizationId: string,
    venueId: string,
    payload: Partial<
      Pick<
        Venue,
        | "name"
        | "city"
        | "state"
        | "address_line"
        | "latitude"
        | "longitude"
        | "postal_code"
        | "geocoding_source"
        | "geocoding_precision"
        | "timezone"
        | "status"
      >
    >,
  ): Promise<Venue> {
    return request<Venue>(venuePath(organizationId, venueId), {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  listAudit(organizationId: string, limit = 50, offset = 0): Promise<AuditListResponse> {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    return request<AuditListResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/audit?${params.toString()}`,
    );
  },

  listOrganizationBookings(
    organizationId: string,
    params: BookingListParams = {},
  ): Promise<BookingListResponse> {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.from) query.set("from", params.from);
    if (params.to) query.set("to", params.to);
    query.set("limit", String(params.limit ?? 50));
    query.set("offset", String(params.offset ?? 0));
    return request<BookingListResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/bookings?${query.toString()}`,
    );
  },

  getOrganizationFinancialSummary(organizationId: string): Promise<OrganizationFinancialSummary> {
    return request<OrganizationFinancialSummary>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/summary`,
    );
  },

  listReceivables(
    organizationId: string,
    options: { status?: string | null; limit?: number; offset?: number } = {},
  ): Promise<ReceivableListResponse> {
    const params = new URLSearchParams({
      limit: String(options.limit ?? 50),
      offset: String(options.offset ?? 0),
    });
    if (options.status) params.set("status", options.status);
    return request<ReceivableListResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/receivables?${params.toString()}`,
    );
  },

  getFinancialStatement(
    organizationId: string,
    limit = 50,
    offset = 0,
  ): Promise<FinancialStatementListResponse> {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    return request<FinancialStatementListResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/statement?${params.toString()}`,
    );
  },

  listFinancialDisputes(
    organizationId: string,
    options: { status?: string | null; limit?: number; offset?: number } = {},
  ): Promise<FinancialDisputeListResponse> {
    const params = new URLSearchParams({
      limit: String(options.limit ?? 50),
      offset: String(options.offset ?? 0),
    });
    if (options.status) params.set("status", options.status);
    return request<FinancialDisputeListResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/disputes?${params.toString()}`,
    );
  },

  getFinancialCommission(
    organizationId: string,
    options: { from?: string | null; to?: string | null; limit?: number; offset?: number } = {},
  ): Promise<CommissionResponse> {
    const params = new URLSearchParams({
      limit: String(options.limit ?? 50),
      offset: String(options.offset ?? 0),
    });
    if (options.from) params.set("from", options.from);
    if (options.to) params.set("to", options.to);
    return request<CommissionResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/commission?${params.toString()}`,
    );
  },

  openFinancialDispute(
    organizationId: string,
    payload: { booking_id: string; reason: string; evidence?: string | null },
  ): Promise<FinancialDispute> {
    return request<FinancialDispute>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/disputes`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  getFinancialDispute(organizationId: string, disputeId: string): Promise<FinancialDispute> {
    return request<FinancialDispute>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/disputes/${encodeURIComponent(
        disputeId,
      )}`,
    );
  },

  decideFinancialDispute(
    organizationId: string,
    disputeId: string,
    payload: { decision: "ACCEPTED" | "REJECTED"; reason: string },
  ): Promise<FinancialDispute> {
    return request<FinancialDispute>(
      `/organizations/${encodeURIComponent(organizationId)}/financial/disputes/${encodeURIComponent(
        disputeId,
      )}/decision`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  acceptBooking(organizationId: string, bookingId: string): Promise<Booking> {
    return request<Booking>(
      `/organizations/${encodeURIComponent(organizationId)}/bookings/${encodeURIComponent(
        bookingId,
      )}/accept`,
      { method: "POST" },
    );
  },

  declineBooking(organizationId: string, bookingId: string, reason: string): Promise<Booking> {
    return request<Booking>(
      `/organizations/${encodeURIComponent(organizationId)}/bookings/${encodeURIComponent(
        bookingId,
      )}/decline`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    );
  },

  completeBooking(organizationId: string, bookingId: string): Promise<Booking> {
    return request<Booking>(
      `/organizations/${encodeURIComponent(organizationId)}/bookings/${encodeURIComponent(
        bookingId,
      )}/complete`,
      { method: "POST" },
    );
  },

  cancelBookingByVenue(
    organizationId: string,
    bookingId: string,
    reason: string,
  ): Promise<Booking> {
    return request<Booking>(
      `/organizations/${encodeURIComponent(organizationId)}/bookings/${encodeURIComponent(
        bookingId,
      )}/cancel`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    );
  },

  refundBooking(
    organizationId: string,
    bookingId: string,
    reason: string,
  ): Promise<{ refunded: number }> {
    return request<{ refunded: number }>(
      `/organizations/${encodeURIComponent(organizationId)}/bookings/${encodeURIComponent(
        bookingId,
      )}/refund`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    );
  },

  getBookingFinancial(
    organizationId: string,
    bookingId: string,
  ): Promise<BookingFinancialResponse> {
    return request<BookingFinancialResponse>(
      `/organizations/${encodeURIComponent(organizationId)}/bookings/${encodeURIComponent(
        bookingId,
      )}/financial`,
    );
  },

  listPresence(bookingId: string): Promise<{ participants: Presence[] }> {
    return request<{ participants: Presence[] }>(
      `/bookings/${encodeURIComponent(bookingId)}/presence`,
    );
  },

  confirmPresence(bookingId: string, userId: string, method: "VENUE" | "GPS"): Promise<Presence> {
    return request<Presence>(`/bookings/${encodeURIComponent(bookingId)}/presence`, {
      method: "POST",
      body: JSON.stringify({ target_user_id: userId, method }),
    });
  },

  listSports(): Promise<SportCatalogResponse> {
    return request<SportCatalogResponse>("/sports");
  },

  listBands(): Promise<{ bands: PricingBand[] }> {
    return request<{ bands: PricingBand[] }>("/pricing/bands");
  },

  listSpaces(organizationId: string, venueId: string): Promise<VenueSpaceListResponse> {
    return request<VenueSpaceListResponse>(`${venueBase(organizationId, venueId)}/spaces`);
  },

  createSpace(
    organizationId: string,
    venueId: string,
    payload: { name: string; description: string | null; is_covered?: boolean },
  ): Promise<VenueSpace> {
    return request<VenueSpace>(`${venueBase(organizationId, venueId)}/spaces`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateSpace(
    organizationId: string,
    venueId: string,
    spaceId: string,
    payload: Partial<Pick<VenueSpace, "name" | "description" | "status" | "is_covered">>,
  ): Promise<VenueSpace> {
    return request<VenueSpace>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(spaceId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteSpace(organizationId: string, venueId: string, spaceId: string): Promise<void> {
    return request<void>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(spaceId)}`,
      { method: "DELETE" },
    );
  },

  replaceSpaceSports(
    organizationId: string,
    venueId: string,
    spaceId: string,
    sportIds: string[],
  ): Promise<VenueSpace["sports"]> {
    return request<VenueSpace["sports"]>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(spaceId)}/sports`,
      {
        method: "PUT",
        body: JSON.stringify({ sport_ids: sportIds }),
      },
    );
  },

  listAvailability(
    organizationId: string,
    venueId: string,
    spaceId: string,
  ): Promise<VenueAvailabilityListResponse> {
    return request<VenueAvailabilityListResponse>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(spaceId)}/availability`,
    );
  },

  createAvailability(
    organizationId: string,
    venueId: string,
    spaceId: string,
    payload: {
      weekday: number;
      start_time: string;
      end_time: string;
      price_cents: number;
      slot_minutes: number;
    },
  ): Promise<VenueAvailability> {
    return request<VenueAvailability>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(spaceId)}/availability`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  updateAvailability(
    organizationId: string,
    venueId: string,
    spaceId: string,
    availabilityId: string,
    payload: Partial<{
      weekday: number;
      start_time: string;
      end_time: string;
      price_cents: number;
      slot_minutes: number;
    }>,
  ): Promise<VenueAvailability> {
    return request<VenueAvailability>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(
        spaceId,
      )}/availability/${encodeURIComponent(availabilityId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteAvailability(
    organizationId: string,
    venueId: string,
    spaceId: string,
    availabilityId: string,
  ): Promise<void> {
    return request<void>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(
        spaceId,
      )}/availability/${encodeURIComponent(availabilityId)}`,
      { method: "DELETE" },
    );
  },

  listBlackouts(
    organizationId: string,
    venueId: string,
    spaceId: string,
  ): Promise<VenueBlackoutListResponse> {
    return request<VenueBlackoutListResponse>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(spaceId)}/blackouts`,
    );
  },

  createBlackout(
    organizationId: string,
    venueId: string,
    spaceId: string,
    payload: {
      starts_at: string;
      ends_at: string;
      reason: string;
      external_reference: string | null;
    },
  ): Promise<VenueBlackout> {
    return request<VenueBlackout>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(spaceId)}/blackouts`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteBlackout(
    organizationId: string,
    venueId: string,
    spaceId: string,
    blackoutId: string,
  ): Promise<void> {
    return request<void>(
      `${venueBase(organizationId, venueId)}/spaces/${encodeURIComponent(
        spaceId,
      )}/blackouts/${encodeURIComponent(blackoutId)}`,
      { method: "DELETE" },
    );
  },

  listBusinessHours(organizationId: string, venueId: string): Promise<BusinessHourListResponse> {
    return request<BusinessHourListResponse>(
      `${venueBase(organizationId, venueId)}/business-hours`,
    );
  },

  createBusinessHour(
    organizationId: string,
    venueId: string,
    payload: { weekday: number; opens_at: string; closes_at: string },
  ): Promise<BusinessHour> {
    return request<BusinessHour>(`${venueBase(organizationId, venueId)}/business-hours`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateBusinessHour(
    organizationId: string,
    venueId: string,
    businessHourId: string,
    payload: Partial<{ weekday: number; opens_at: string; closes_at: string }>,
  ): Promise<BusinessHour> {
    return request<BusinessHour>(
      `${venueBase(organizationId, venueId)}/business-hours/${encodeURIComponent(businessHourId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteBusinessHour(
    organizationId: string,
    venueId: string,
    businessHourId: string,
  ): Promise<void> {
    return request<void>(
      `${venueBase(organizationId, venueId)}/business-hours/${encodeURIComponent(businessHourId)}`,
      { method: "DELETE" },
    );
  },

  listClosures(organizationId: string, venueId: string): Promise<VenueClosureListResponse> {
    return request<VenueClosureListResponse>(`${venueBase(organizationId, venueId)}/closures`);
  },

  createClosure(
    organizationId: string,
    venueId: string,
    payload: { starts_at: string; ends_at: string; reason: string },
  ): Promise<VenueClosure> {
    return request<VenueClosure>(`${venueBase(organizationId, venueId)}/closures`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  deleteClosure(organizationId: string, venueId: string, closureId: string): Promise<void> {
    return request<void>(
      `${venueBase(organizationId, venueId)}/closures/${encodeURIComponent(closureId)}`,
      { method: "DELETE" },
    );
  },

  listPhotos(organizationId: string, venueId: string): Promise<VenuePhotoListResponse> {
    return request<VenuePhotoListResponse>(`${venueBase(organizationId, venueId)}/photos`);
  },

  async uploadPhoto(
    organizationId: string,
    venueId: string,
    payload: { file: File; caption?: string; spaceId?: string },
  ): Promise<VenuePhoto> {
    const form = new FormData();
    form.set("file", payload.file);
    if (payload.caption) form.set("caption", payload.caption);
    if (payload.spaceId) form.set("space_id", payload.spaceId);
    const response = await requestRaw(`${venueBase(organizationId, venueId)}/photos`, {
      method: "POST",
      body: form,
    });
    return parseResponse<VenuePhoto>(response);
  },

  reviewPhoto(
    organizationId: string,
    venueId: string,
    photoId: string,
    decision: "APPROVED" | "REJECTED",
    reason?: string,
  ): Promise<VenuePhoto> {
    return request<VenuePhoto>(
      `${venueBase(organizationId, venueId)}/photos/${encodeURIComponent(photoId)}/review`,
      {
        method: "POST",
        body: JSON.stringify({ decision, reason: reason ?? null }),
      },
    );
  },

  removePhoto(organizationId: string, venueId: string, photoId: string): Promise<void> {
    return request<void>(
      `${venueBase(organizationId, venueId)}/photos/${encodeURIComponent(photoId)}`,
      { method: "DELETE" },
    );
  },

  async fetchPhoto(contentUrl: string): Promise<Blob> {
    const path = contentUrl.startsWith(API_BASE) ? contentUrl.slice(API_BASE.length) : contentUrl;
    const response = await requestRaw(path);
    if (!response.ok) {
      await parseResponse<unknown>(response);
    }
    return response.blob();
  },

  getModeratorMe(): Promise<ModeratorMe> {
    return request<ModeratorMe>("/moderation/me");
  },

  getModerationQueue(statusFilter = "OPEN", limit = 30, offset = 0): Promise<ModerationQueue> {
    const query = new URLSearchParams({
      status_filter: statusFilter,
      limit: String(limit),
      offset: String(offset),
    });
    return request<ModerationQueue>(`/moderation/queue?${query.toString()}`);
  },

  getModerationReport(reportId: string): Promise<ModerationReport> {
    return request<ModerationReport>(`/moderation/reports/${encodeURIComponent(reportId)}`);
  },

  decideModerationReport(
    reportId: string,
    payload: { decision: string; reason: string; days?: number },
  ): Promise<ModerationReport> {
    return request<ModerationReport>(
      `/moderation/reports/${encodeURIComponent(reportId)}/decision`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  listModerationAppeals(): Promise<ModerationAppeal[]> {
    return request<ModerationAppeal[]>("/moderation/appeals?status_filter=OPEN");
  },

  decideModerationAppeal(
    appealId: string,
    payload: { decision: "ACCEPTED" | "REJECTED"; reason: string },
  ): Promise<ModerationAppeal> {
    return request<ModerationAppeal>(
      `/moderation/appeals/${encodeURIComponent(appealId)}/decision`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
  },

  listModerationOperators(): Promise<ModerationOperator[]> {
    return request<ModerationOperator[]>("/moderation/operators");
  },

  upsertModerationOperator(
    userId: string,
    role: "ADMIN" | "MODERATOR",
  ): Promise<ModerationOperator> {
    return request<ModerationOperator>("/moderation/operators", {
      method: "POST",
      body: JSON.stringify({ user_id: userId, role }),
    });
  },

  removeModerationOperator(userId: string): Promise<void> {
    return request<void>(`/moderation/operators/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
  },

  listModerationNotifications(
    params: { unreadOnly?: boolean; limit?: number; offset?: number } = {},
  ): Promise<OperatorNotificationListResponse> {
    const query = new URLSearchParams();
    if (params.unreadOnly) query.set("unread_only", "true");
    query.set("limit", String(params.limit ?? 30));
    query.set("offset", String(params.offset ?? 0));
    return request<OperatorNotificationListResponse>(
      `/moderation/notifications?${query.toString()}`,
    );
  },

  getModerationNotificationsUnreadCount(): Promise<{ unread_count: number }> {
    return request<{ unread_count: number }>("/moderation/notifications/unread-count");
  },

  markModerationNotificationRead(notificationId: string): Promise<OperatorNotification> {
    return request<OperatorNotification>(
      `/moderation/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: "POST" },
    );
  },

  markAllModerationNotificationsRead(): Promise<MarkAllReadResponse> {
    return request<MarkAllReadResponse>("/moderation/notifications/read-all", { method: "POST" });
  },

  listNotifications(
    params: { unreadOnly?: boolean; limit?: number; offset?: number } = {},
  ): Promise<UserNotificationListResponse> {
    const query = new URLSearchParams();
    if (params.unreadOnly) query.set("unread_only", "true");
    query.set("limit", String(params.limit ?? 30));
    query.set("offset", String(params.offset ?? 0));
    return request<UserNotificationListResponse>(`/me/notifications?${query.toString()}`);
  },

  getNotificationsUnreadCount(): Promise<{ unread_count: number }> {
    return request<{ unread_count: number }>("/me/notifications/unread-count");
  },

  markNotificationRead(notificationId: string): Promise<UserNotification> {
    return request<UserNotification>(
      `/me/notifications/${encodeURIComponent(notificationId)}/read`,
      { method: "POST" },
    );
  },

  markAllNotificationsRead(): Promise<MarkAllReadResponse> {
    return request<MarkAllReadResponse>("/me/notifications/read-all", { method: "POST" });
  },

  listAdminUsers(
    params: { query?: string; status?: string; page?: number } = {},
  ): Promise<AdminUserListResponse> {
    const query = new URLSearchParams();
    const search = params.query?.trim();
    if (search) {
      // O contrato do painel usa `query`; a API real usa `q`.
      query.set("query", search);
      query.set("q", search);
    }
    if (params.status) query.set("status", params.status);
    query.set("page", String(params.page ?? 1));
    query.set("page_size", "20");
    return request<AdminUserListResponse>(`/admin/users?${query.toString()}`);
  },

  getAdminUser(userId: string): Promise<AdminUserDetail> {
    return request<AdminUserDetail>(adminUserPath(userId));
  },

  createAdminUser(payload: {
    email: string;
    password: string;
    display_name: string;
    verify_email: boolean;
    reason: string;
  }): Promise<AdminUserDetail> {
    return request<AdminUserDetail>("/admin/users", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAdminUserEmail(
    userId: string,
    payload: { email: string; reason: string },
  ): Promise<AdminUserDetail> {
    return request<AdminUserDetail>(`${adminUserPath(userId)}/email`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  /**
   * Define a nova senha de uma conta diretamente (somente `platform_admin`).
   * O servidor encerra as sessões existentes e registra a ação na auditoria;
   * a senha nunca é devolvida nem exibida depois do envio.
   */
  setAdminUserPassword(userId: string, payload: { password: string }): Promise<void> {
    return request<void>(`${adminUserPath(userId)}/password`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  suspendAdminUser(
    userId: string,
    payload: { reason: string; until?: string },
  ): Promise<AdminUserDetail> {
    return request<AdminUserDetail>(`${adminUserPath(userId)}/suspend`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  reactivateAdminUser(userId: string, payload: { reason: string }): Promise<AdminUserDetail> {
    return request<AdminUserDetail>(`${adminUserPath(userId)}/reactivate`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async revokeAdminUserSessions(
    userId: string,
    payload: { reason: string },
  ): Promise<AdminSessionsRevokeResponse> {
    const response = await request<{ revoked?: number }>(
      `${adminUserPath(userId)}/sessions/revoke`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );
    return { revoked: response.revoked ?? 0 };
  },

  listAdminUserAudit(userId: string): Promise<AdminUserAuditResponse> {
    return request<AdminUserAuditResponse>(`${adminUserPath(userId)}/audit`);
  },

  listAdminSports(): Promise<AdminSportListResponse> {
    return request<AdminSportListResponse>("/admin/sports");
  },

  createAdminSport(payload: AdminSportCreatePayload): Promise<AdminSport> {
    return request<AdminSport>("/admin/sports", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAdminSport(slug: string, payload: AdminSportUpdatePayload): Promise<AdminSport> {
    return request<AdminSport>(`/admin/sports/${encodeURIComponent(slug)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  activateAdminSport(slug: string, reason: string): Promise<AdminSport> {
    return request<AdminSport>(`/admin/sports/${encodeURIComponent(slug)}/activate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  deactivateAdminSport(slug: string, reason: string): Promise<AdminSport> {
    return request<AdminSport>(`/admin/sports/${encodeURIComponent(slug)}/deactivate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  getAdminPricingSuggestion(
    teamSize: number,
    mode: AdminPricingMode,
  ): Promise<AdminPricingSuggestionResponse> {
    const query = new URLSearchParams({ team_size: String(teamSize), mode });
    return request<AdminPricingSuggestionResponse>(`/admin/pricing/suggest?${query.toString()}`);
  },

  updateAdminBandTickets(payload: AdminBandTicketsPayload): Promise<unknown> {
    return request<unknown>("/admin/pricing/band-tickets", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  },

  listVisualCatalog(): Promise<VisualCatalogResponse> {
    return request<VisualCatalogResponse>("/catalog/visual");
  },

  listAdminVenues(
    params: {
      q?: string;
      status?: "active" | "inactive";
      is_public?: boolean;
      organization_id?: string;
      active?: boolean;
      page?: number;
      page_size?: number;
    } = {},
  ): Promise<AdminVenueListResponse> {
    const query = new URLSearchParams();
    if (params.q?.trim()) query.set("q", params.q.trim());
    if (params.status) query.set("status", params.status);
    if (params.is_public !== undefined) query.set("is_public", String(params.is_public));
    if (params.organization_id) query.set("organization_id", params.organization_id);
    if (params.active !== undefined) query.set("active", String(params.active));
    query.set("page", String(params.page ?? 1));
    query.set("page_size", String(params.page_size ?? 20));
    return request<AdminVenueListResponse>(`/admin/venues?${query.toString()}`);
  },

  getAdminVenue(venueId: string): Promise<AdminVenueDetail> {
    return request<AdminVenueDetail>(adminVenuePath(venueId));
  },

  /**
   * Índice interno de confiabilidade da quadra (por espaço). Exclusivo de
   * `platform_admin`; o histórico é paginado por `page`/`page_size`.
   */
  getAdminVenueTrust(
    venueSpaceId: string,
    params: AdminVenueTrustParams = {},
  ): Promise<AdminVenueTrust> {
    const query = new URLSearchParams({
      page: String(params.page ?? 1),
      page_size: String(params.pageSize ?? 20),
    });
    return request<AdminVenueTrust>(`${adminVenuePath(venueSpaceId)}/trust?${query.toString()}`);
  },

  createAdminVenue(payload: AdminPublicVenueCreatePayload): Promise<AdminVenue> {
    return request<AdminVenue>("/admin/venues", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAdminVenue(venueId: string, payload: AdminVenueUpdatePayload): Promise<AdminVenue> {
    return request<AdminVenue>(adminVenuePath(venueId), {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  suspendAdminVenue(venueId: string, reason: string): Promise<AdminVenue> {
    return request<AdminVenue>(`${adminVenuePath(venueId)}/suspend`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  reactivateAdminVenue(venueId: string, reason: string): Promise<AdminVenue> {
    return request<AdminVenue>(`${adminVenuePath(venueId)}/reactivate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  listAdminPublicVenues(
    params: { active?: string; page?: number } = {},
  ): Promise<AdminPublicVenueListResponse> {
    const query = new URLSearchParams();
    if (params.active) query.set("active", params.active);
    query.set("page", String(params.page ?? 1));
    return request<AdminPublicVenueListResponse>(`/admin/venues?${query.toString()}`);
  },

  createAdminPublicVenue(payload: AdminPublicVenueCreatePayload): Promise<AdminPublicVenue> {
    return request<AdminPublicVenue>("/admin/venues", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAdminPublicVenue(
    venueId: string,
    payload: AdminPublicVenueUpdatePayload,
  ): Promise<AdminPublicVenue> {
    return request<AdminPublicVenue>(adminVenuePath(venueId), {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  activateAdminPublicVenue(venueId: string, reason: string): Promise<AdminPublicVenue> {
    return request<AdminPublicVenue>(`${adminVenuePath(venueId)}/activate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  deactivateAdminPublicVenue(venueId: string, reason: string): Promise<AdminPublicVenue> {
    return request<AdminPublicVenue>(`${adminVenuePath(venueId)}/deactivate`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    });
  },

  getAdminPublicVenue(venueId: string): Promise<AdminPublicVenueDetail> {
    return request<AdminPublicVenueDetail>(adminVenuePath(venueId));
  },

  listAdminPublicVenueSpaces(venueId: string): Promise<AdminPublicVenueSpace[]> {
    return request<AdminPublicVenueSpace[]>(`${adminVenuePath(venueId)}/spaces`);
  },

  createAdminPublicVenueSpace(
    venueId: string,
    payload: AdminPublicVenueSpacePayload,
  ): Promise<AdminPublicVenueSpace> {
    return request<AdminPublicVenueSpace>(`${adminVenuePath(venueId)}/spaces`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAdminPublicVenueSpace(
    venueId: string,
    spaceId: string,
    payload: AdminPublicVenueSpacePayload,
  ): Promise<AdminPublicVenueSpace> {
    return request<AdminPublicVenueSpace>(
      `${adminVenuePath(venueId)}/spaces/${encodeURIComponent(spaceId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  listAdminPublicVenueAvailability(
    venueId: string,
    spaceId: string,
  ): Promise<AdminVenueAvailability[]> {
    const query = new URLSearchParams({ space_id: spaceId });
    return request<AdminVenueAvailability[]>(
      `${adminVenuePath(venueId)}/availability?${query.toString()}`,
    );
  },

  createAdminPublicVenueAvailability(
    venueId: string,
    payload: AdminVenueAvailabilityPayload,
  ): Promise<AdminVenueAvailability> {
    return request<AdminVenueAvailability>(`${adminVenuePath(venueId)}/availability`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAdminPublicVenueAvailability(
    venueId: string,
    availabilityId: string,
    payload: AdminVenueAvailabilityPayload,
  ): Promise<AdminVenueAvailability> {
    return request<AdminVenueAvailability>(
      `${adminVenuePath(venueId)}/availability/${encodeURIComponent(availabilityId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteAdminPublicVenueAvailability(
    venueId: string,
    availabilityId: string,
    spaceId: string,
    reason: string,
  ): Promise<void> {
    const query = new URLSearchParams({ space_id: spaceId, reason });
    return request<void>(
      `${adminVenuePath(venueId)}/availability/${encodeURIComponent(availabilityId)}?${query.toString()}`,
      { method: "DELETE" },
    );
  },

  listAdminPublicVenueBusinessHours(venueId: string): Promise<AdminVenueBusinessHour[]> {
    return request<AdminVenueBusinessHour[]>(`${adminVenuePath(venueId)}/business-hours`);
  },

  createAdminPublicVenueBusinessHour(
    venueId: string,
    payload: AdminVenueBusinessHourPayload,
  ): Promise<AdminVenueBusinessHour> {
    return request<AdminVenueBusinessHour>(`${adminVenuePath(venueId)}/business-hours`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  updateAdminPublicVenueBusinessHour(
    venueId: string,
    businessHourId: string,
    payload: AdminVenueBusinessHourPayload,
  ): Promise<AdminVenueBusinessHour> {
    return request<AdminVenueBusinessHour>(
      `${adminVenuePath(venueId)}/business-hours/${encodeURIComponent(businessHourId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
    );
  },

  deleteAdminPublicVenueBusinessHour(
    venueId: string,
    businessHourId: string,
    reason: string,
  ): Promise<void> {
    const query = new URLSearchParams({ reason });
    return request<void>(
      `${adminVenuePath(venueId)}/business-hours/${encodeURIComponent(businessHourId)}?${query.toString()}`,
      { method: "DELETE" },
    );
  },

  getObservabilitySummary(window: "24h" | "7d"): Promise<ObservabilitySummaryResponse> {
    const query = new URLSearchParams({ window });
    return request<ObservabilitySummaryResponse>(adminObservabilityPath(`/summary?${query}`));
  },

  getObservabilityAlerts(window: "24h" | "7d"): Promise<ObservabilityAlertsResponse> {
    const query = new URLSearchParams({ window });
    return request<ObservabilityAlertsResponse>(adminObservabilityPath(`/alerts?${query}`));
  },

  listObservabilityEvents(
    params: ObservabilityEventPageParams = {},
  ): Promise<ObservabilityEventListResponse> {
    const query = observabilityQuery(params);
    if (params.cursor) query.set("cursor", params.cursor);
    query.set("limit", String(params.limit ?? 50));
    return request<ObservabilityEventListResponse>(
      adminObservabilityPath(`/events?${query.toString()}`),
    );
  },

  getObservabilityEvent(eventId: string): Promise<ObservabilityEventDetail> {
    return request<ObservabilityEventDetail>(
      adminObservabilityPath(`/events/${encodeURIComponent(eventId)}`),
    );
  },

  getObservabilityUserActivity(
    userId: string,
    params: ObservabilityEventPageParams = {},
  ): Promise<ObservabilityUserActivityResponse> {
    const query = observabilityQuery({ ...params, userId: undefined });
    if (params.cursor) query.set("cursor", params.cursor);
    query.set("limit", String(params.limit ?? 50));
    return request<ObservabilityUserActivityResponse>(
      adminObservabilityPath(`/users/${encodeURIComponent(userId)}/activity?${query.toString()}`),
    );
  },

  getObservabilityIp(ip: string): Promise<ObservabilityIpReport> {
    return request<ObservabilityIpReport>(adminObservabilityPath(`/ips/${encodeURIComponent(ip)}`));
  },

  async exportObservability(params: ObservabilityExportParams): Promise<ObservabilityExportFile> {
    const query = observabilityQuery(params);
    query.set("format", params.format);
    query.set("full_ip", params.fullIp ? "true" : "false");
    const response = await requestRaw(adminObservabilityPath(`/export?${query.toString()}`));
    if (!response.ok) {
      throw await readApiError(response);
    }
    const rawRows = Number(response.headers.get("x-export-rows") ?? "0");
    const disposition = response.headers.get("content-disposition") ?? "";
    const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
    return {
      blob: await response.blob(),
      filename: filename ?? `observabilidade.${params.format}`,
      rows: Number.isFinite(rawRows) ? rawRows : 0,
      truncated: response.headers.get("x-export-truncated") === "true",
    };
  },

  listAdminFinanceEvents(filters: FinanceEventFilters = {}): Promise<FinanceEventListResponse> {
    const query = financeQuery(filters);
    query.set("limit", String(filters.limit ?? 50));
    query.set("offset", String(filters.offset ?? 0));
    return request<FinanceEventListResponse>(`/admin/finance/events?${query.toString()}`);
  },

  /**
   * Baixa o CSV gerado pelo próprio endpoint (`?format=csv`), com os filtros
   * aplicados. O backend limita a 200 linhas por resposta; usamos esse teto.
   */
  async exportAdminFinanceEvents(filters: FinanceEventFilters = {}): Promise<FinanceExportFile> {
    const query = financeQuery(filters);
    query.set("format", "csv");
    query.set("limit", "200");
    query.set("offset", "0");
    const response = await requestRaw(`/admin/finance/events?${query.toString()}`);
    if (!response.ok) {
      throw await readApiError(response);
    }
    const disposition = response.headers.get("content-disposition") ?? "";
    const filename = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
    return {
      blob: await response.blob(),
      filename: filename ?? "finance-events.csv",
    };
  },

  /**
   * Eventos de negócio da plataforma (somente `platform_admin`). A resposta é
   * paginada por cursor opaco e já vem ordenada do mais recente ao mais antigo.
   */
  listAdminEvents(filters: ActivityEventFilters = {}): Promise<ActivityEventListResponse> {
    const query = eventsQuery(filters);
    if (filters.cursor) query.set("cursor", filters.cursor);
    query.set("limit", String(filters.limit ?? 50));
    return request<ActivityEventListResponse>(`/admin/events?${query.toString()}`);
  },

  /**
   * Visão geral de inteligência do produto. O endpoint é exclusivo de
   * administração da plataforma e devolve os 12 cartões em uma única resposta;
   * cartões sem fonte disponível vêm com `available: false` e `reason`.
   */
  getAdminInsightsOverview(
    filters: InsightsOverviewFilters = {},
  ): Promise<InsightsOverviewResponse> {
    const query = insightsQuery(filters);
    const suffix = query.toString();
    return request<InsightsOverviewResponse>(
      `/admin/insights/overview${suffix ? `?${suffix}` : ""}`,
    );
  },

  /**
   * Índice das seis famílias de insights. É estático em relação ao período;
   * o painel busca uma vez por sessão e usa a disponibilidade para as abas.
   */
  getAdminInsightsFamilies(): Promise<InsightsFamilyIndex> {
    return request<InsightsFamilyIndex>("/admin/insights/families");
  },

  /**
   * Agregação de uma família. O backend devolve todas as métricas catalogadas,
   * com `available: false` e `reason` quando a fonte não existe.
   */
  getAdminInsightsFamily(
    family: string,
    filters: InsightsFamilyRequestFilters = {},
  ): Promise<InsightsFamilyDetail> {
    const query = insightsFamilyQuery(filters);
    const suffix = query.toString();
    return request<InsightsFamilyDetail>(
      `/admin/insights/families/${encodeURIComponent(family)}${suffix ? `?${suffix}` : ""}`,
    );
  },
};
