import type {
  Availability,
  AvatarMetadata,
  AvatarUploadFile,
  AvatarUploadResult,
  Badge,
  BookableVenueDetail,
  BookableVenuePage,
  Booking,
  BillingCatalog,
  BootstrapView,
  CatalogReceipt,
  CatalogRefund,
  CatalogRefundQuote,
  CatalogSeasonPassDetail,
  CatalogSeasonPassPurchase,
  CatalogSubscriptionDetail,
  CatalogSubscriptionPurchase,
  Challenge,
  ChatMessage,
  Clan,
  ClanInvite,
  ClanJoinRequestRow,
  ClanJoinResult,
  ClanMember,
  ClanMessage,
  ClanRanking,
  ClanUpdate,
  CpfStatus,
  Device,
  EmailCredential,
  EmailVerification,
  Friend,
  FriendChatMessage,
  FriendChatMessagesPage,
  FriendChatSummary,
  FriendRequest,
  Insignia,
  LobbyInvite,
  MatchSummary,
  Mission,
  ModerationAction,
  ModerationAppeal,
  ModerationReport,
  LobbyKeys,
  ClosedLobbyCreatePayload,
  ClosedLobbyDetail,
  ClosedLobbyJoinRequest,
  ClosedLobbyList,
  ClosedLobbyListQuery,
  ClosedLobbySuggestion,
  HonorResult,
  MyClanRequest,
  MyRating,
  Network,
  NetworkSummary,
  NetworkWindowDays,
  Notification,
  PassReceipt,
  PassSubscription,
  PassPlan,
  Passkey,
  PasskeyOptions,
  Passport,
  PlayerSearchResult,
  PostalCode,
  Presence,
  Profile,
  Progress,
  PublicPlayer,
  QueueEntry,
  QueueSelectionPayload,
  QueueStateResponse,
  Ranking,
  ReferralOverview,
  ResultView,
  SeasonPassState,
  Sport,
  Stats,
  Substitute,
  TermsAcceptance,
  TermsVersion,
  Tokens,
  Track,
  TrackLevel,
  VenuePage,
  VisualCatalog,
  VisualIdentity,
  VisualIdentityResponse,
  Wallet,
} from './types';

import { File } from 'expo-file-system';

import { APP_BUILD, APP_VERSION, CLIENT_NAME, CLIENT_PLATFORM } from './version';
import { isExplicitSessionRevocation } from './refreshPolicy';
import { retryTokenAfterRefresh } from './tokenRetry';
import { getInstallationId } from '../installation';
import { cache } from '../cache';
import { recordRequest } from '../perf/metrics';
import { avatarFormData } from '../state/avatar';

// Configure pela variável de ambiente EXPO_PUBLIC_API_URL.
// Sem a variável, usa o backend local via `adb reverse tcp:8000 tcp:8000`.
const configuredApiUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
export const API_BASE_URL = (configuredApiUrl || 'http://127.0.0.1:8000/api/v1').replace(
  /\/+$/,
  '',
);
export const API_ORIGIN = API_BASE_URL.replace(/\/api\/v1$/i, '');

export function apiAssetUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  return `${API_ORIGIN}${path.startsWith('/') ? '' : '/'}${path}`;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly retryAfterSeconds?: number,
    readonly body?: unknown,
  ) {
    super(code);
  }
}

/** Diagnóstico legível para erros inesperados: status, código e corpo. */
export function describeApiError(error: unknown): string {
  if (error instanceof ApiError) {
    let detail = '';
    if (error.body !== undefined && error.body !== null) {
      try {
        detail = JSON.stringify(error.body);
      } catch {
        detail = String(error.body);
      }
      if (detail.length > 300) {
        detail = `${detail.slice(0, 300)}…`;
      }
    }
    return `HTTP ${error.status} · ${error.code}${detail ? ` · ${detail}` : ''}`;
  }
  return error instanceof Error ? error.message : String(error);
}

const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Depois de uma escrita bem-sucedida o snapshot salvo pode ser anterior à
 * mutação. Limpar o cache força a próxima leitura a esperar o servidor (em vez
 * de mostrar o dado velho por até o TTL). Presença e autenticação não alteram
 * dados de tela e ficam de fora.
 */
function isCacheNeutralMutation(path: string): boolean {
  return path.includes('/presence/') || path.startsWith('/auth/');
}

/**
 * Resultado explícito do refresh. `unavailable` cobre rede/timeout/5xx/429 e
 * 4xx sem revogação explícita; `retry` é a corrida transitória da ADR 0058.
 * Nenhum dos dois desloga nem acusa suspensão.
 */
export type RefreshResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'suspended' | 'retry' | 'expired' | 'unavailable' };

let refreshHandler: (() => Promise<RefreshResult>) | null = null;
let refreshPromise: Promise<RefreshResult> | null = null;
let currentTokenProvider: (() => string | null) | null = null;
let suspensionHandler: (() => void) | null = null;
let sessionExpiredHandler: ((token?: string | null) => void) | null = null;
let updateRequiredHandler: (() => void) | null = null;

export function setRefreshHandler(handler: (() => Promise<RefreshResult>) | null) {
  refreshHandler = handler;
  if (!handler) {
    refreshPromise = null;
  }
}

/**
 * Token da sessão agora. `call()` consulta antes de renovar: se o token já
 * mudou, a resposta 401 veio de um token antigo e a chamada só precisa ser
 * repetida — renovar de novo revogaria o token recém-rotacionado.
 */
export function setCurrentTokenProvider(provider: (() => string | null) | null) {
  currentTokenProvider = provider;
}

export function setSuspensionHandler(handler: (() => void) | null) {
  suspensionHandler = handler;
}

/** Sessão inválida (401/403 explícito de token revogado; nunca transitório). */
export function setSessionExpiredHandler(handler: ((token?: string | null) => void) | null) {
  sessionExpiredHandler = handler;
}

export function setUpdateRequiredHandler(handler: (() => void) | null) {
  updateRequiredHandler = handler;
}

type Init = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Multipart nativo; quando presente, o `fetch` define o boundary. */
  form?: FormData;
  token?: string | null;
  headers?: Record<string, string>;
  /** Não dispara o handler de sessão expirada (ex.: revalidar suspensão). */
  keepSession?: boolean;
  /** Envio de arquivo pode passar do teto padrão de 15 s. */
  timeoutMs?: number;
};

async function call<T>(path: string, init: Init = {}, allowRefresh = true): Promise<T> {
  const form = init.form;
  const headers: Record<string, string> = {
    ...(form ? {} : { 'Content-Type': 'application/json' }),
    'X-Client': CLIENT_NAME,
    'X-App-Version': APP_VERSION,
    'X-Build-Number': APP_BUILD,
    'X-Platform': CLIENT_PLATFORM,
    ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
    ...(init.headers ?? {}),
  };
  let response: Response;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const method = init.method ?? 'GET';
  const startedAt = Date.now();
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: form ?? (init.body === undefined ? undefined : JSON.stringify(init.body)),
      signal: controller.signal,
    });
    recordRequest({
      method,
      path,
      durationMs: Date.now() - startedAt,
      ok: response.ok,
    });
  } catch (error) {
    recordRequest({
      method,
      path,
      durationMs: Date.now() - startedAt,
      ok: false,
    });
    if (error instanceof Error && error.name === 'AbortError') {
      throw new ApiError(0, 'request_timeout');
    }
    throw new ApiError(0, 'network_unavailable');
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 426) {
    updateRequiredHandler?.();
  }

  let unauthorizedHandled = false;

  const retryWithToken = async (token: string): Promise<T> => {
    try {
      return await call<T>(path, { ...init, token }, false);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        // Só o corpo explícito do servidor pode acusar suspensão ou provar
        // que a sessão morreu. Rede/token recém-rotacionado e códigos
        // transitórios mantêm a sessão local.
        if (error.code === 'account_suspended') {
          suspensionHandler?.();
        } else if (!init.keepSession && isExplicitSessionRevocation(error.code)) {
          sessionExpiredHandler?.(token);
        }
      }
      throw error;
    }
  };

  if (response.status === 401 && init.token && allowRefresh) {
    const currentToken = currentTokenProvider?.() ?? null;
    if (currentToken && currentToken !== init.token) {
      // A sessão já tem um token mais novo: este 401 veio do token antigo.
      // Repetir com o atual evita outra rotação e a revogação em cascata.
      return retryWithToken(currentToken);
    }

    if (refreshHandler) {
      const refreshToken = init.token;
      if (!refreshPromise) {
        refreshPromise = refreshHandler().finally(() => {
          refreshPromise = null;
        });
      }
      const refreshed = await refreshPromise;
      if (refreshed.ok) {
        const latestToken = currentTokenProvider?.() ?? null;
        return retryWithToken(retryTokenAfterRefresh(refreshToken, latestToken, refreshed.token));
      }
      if (refreshed.reason === 'suspended') {
        suspensionHandler?.();
        unauthorizedHandled = true;
        throw new ApiError(401, 'account_suspended');
      }
      if (refreshed.reason === 'expired') {
        if (!init.keepSession) {
          sessionExpiredHandler?.(refreshToken);
        }
        unauthorizedHandled = true;
      }
      // `retry` persistente (ADR 0058) e `unavailable` (rede/timeout/5xx/429)
      // mantêm a sessão; o erro original chega à tela e a próxima chamada pode
      // recuperar. Nunca desloga nem acusa suspensão.
      if (refreshed.reason === 'retry' || refreshed.reason === 'unavailable') {
        unauthorizedHandled = true;
      }
    }
  }

  if (response.ok && method !== 'GET' && !isCacheNeutralMutation(path)) {
    // A escrita pode ter mudado qualquer recurso visível; a próxima leitura
    // encontra cache vazio e espera o servidor, em vez de repetir o snapshot.
    void cache.clearAll();
  }

  if (response.status === 204) {
    return undefined as T;
  }
  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const detail = (body as { detail?: unknown } | null)?.detail;
    let code = 'request_failed';
    if (typeof detail === 'string') {
      code = detail;
    } else if (detail && typeof detail === 'object') {
      const candidate = (detail as { code?: unknown }).code;
      if (typeof candidate === 'string') {
        code = candidate;
      } else if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') {
        code = detail[0].msg;
      }
    }
    const error = new ApiError(
      response.status,
      code,
      retryAfterSeconds(response.headers.get('Retry-After')),
      body,
    );
    // Sem refresh disponível, um 401 com token só encerra a sessão quando o
    // servidor diz explicitamente que o token não vale mais. Nunca suspensão,
    // a menos que o corpo diga `account_suspended`.
    if (error.status === 401 && init.token && allowRefresh && !unauthorizedHandled) {
      if (error.code === 'account_suspended') {
        suspensionHandler?.();
      } else if (!init.keepSession && isExplicitSessionRevocation(error.code)) {
        sessionExpiredHandler?.(init.token);
      }
    }
    throw error;
  }
  return body as T;
}

function retryAfterSeconds(value: string | null): number | undefined {
  if (!value) {
    return undefined;
  }
  const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  return Math.max(0, Math.ceil((date.getTime() - Date.now()) / 1000));
}

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const entries = Object.entries(params).filter(
    ([, value]) => value !== undefined && value !== null,
  );
  if (entries.length === 0) {
    return '';
  }
  return `?${entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    .join('&')}`;
}

function key(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Chave para cabeçalho `Idempotency-Key`; o backend limita a 120 caracteres. */
export function newIdempotencyKey(): string {
  return key();
}

/**
 * Id opaco da instalação para as chamadas de auth. É um atrito antiabuso, não
 * identidade: se o Keychain/Keystore falhar, a chamada segue sem o header.
 */
async function installationHeaders(): Promise<Record<string, string> | undefined> {
  try {
    const installationId = await getInstallationId();
    return installationId ? { 'X-Installation-Id': installationId } : undefined;
  } catch {
    return undefined;
  }
}

export const api = {
  auth: {
    async requestChallenge(phone: string, purpose: 'registration' | 'login') {
      return call<Challenge>('/auth/phone/challenges', {
        method: 'POST',
        body: { phone, purpose },
        headers: await installationHeaders(),
      });
    },
    async verifyChallenge(challengeId: string, code: string) {
      return call<{ challenge_id: string; purpose: string }>(
        `/auth/phone/challenges/${encodeURIComponent(challengeId)}/verify`,
        { method: 'POST', body: { code }, headers: await installationHeaders() },
      );
    },
    async register(challengeId: string, device?: { name: string; platform: string }) {
      return call<Tokens>('/auth/registration', {
        method: 'POST',
        body: { challenge_id: challengeId, ...(device ?? {}) },
        headers: await installationHeaders(),
      });
    },
    async login(challengeId: string, device?: { name: string; platform: string }) {
      return call<Tokens>('/auth/login', {
        method: 'POST',
        body: { challenge_id: challengeId, ...(device ?? {}) },
        headers: await installationHeaders(),
      });
    },
    async refresh(refreshToken: string) {
      return call<Tokens>('/auth/refresh', {
        method: 'POST',
        body: { refresh_token: refreshToken },
        headers: await installationHeaders(),
      });
    },
    me(token: string, keepSession = false) {
      return call<{ id: string; status: string }>('/auth/me', { token, keepSession });
    },
    logout(token: string) {
      return call<void>('/auth/logout', { method: 'POST', token });
    },
    logoutAll(token: string) {
      return call<void>('/auth/logout-all', { method: 'POST', token });
    },
    async emailRequestCode(email: string, purpose: 'registration' | 'password_reset') {
      return call<Challenge>('/auth/email/code', {
        method: 'POST',
        body: { email, purpose },
        headers: await installationHeaders(),
      });
    },
    async emailVerify(challengeId: string, code: string) {
      return call<EmailVerification>('/auth/email/verify', {
        method: 'POST',
        body: { challenge_id: challengeId, code },
        headers: await installationHeaders(),
      });
    },
    async emailRegister(
      challengeId: string,
      email: string,
      password: string,
      displayName: string | null,
      device?: { name: string; platform: string },
      referral?: { code?: string | null; installationId?: string | null },
    ) {
      const code = referral?.code?.trim();
      const installationId = referral?.installationId?.trim();
      return call<Tokens>('/auth/email/register', {
        method: 'POST',
        body: {
          challenge_id: challengeId,
          email,
          password,
          ...(displayName?.trim() ? { display_name: displayName.trim() } : {}),
          ...(device ? { device_name: device.name, platform: device.platform } : {}),
          // O convite é opcional; um código vazio não entra no payload.
          ...(code ? { referral_code: code } : {}),
          ...(installationId ? { installation_id: installationId } : {}),
        },
        headers: await installationHeaders(),
      });
    },
    async emailPasswordLogin(
      email: string,
      password: string,
      device?: { name: string; platform: string },
    ) {
      return call<Tokens>('/auth/email/login', {
        method: 'POST',
        body: {
          email,
          password,
          ...(device ? { device_name: device.name, platform: device.platform } : {}),
        },
        headers: await installationHeaders(),
      });
    },
    async passwordReset(challengeId: string, email: string, newPassword: string) {
      return call<{ status: string }>('/auth/email/password/reset', {
        method: 'POST',
        body: {
          challenge_id: challengeId,
          email,
          new_password: newPassword,
        },
        headers: await installationHeaders(),
      });
    },
    changePassword(token: string, currentPassword: string, newPassword: string) {
      return call<{ status: string }>('/me/password', {
        method: 'POST',
        body: {
          current_password: currentPassword,
          new_password: newPassword,
        },
        token,
      });
    },
    emails(token: string) {
      return call<{ emails: EmailCredential[] }>('/auth/emails', { token });
    },
    emailChangeChallenge(token: string, newEmail: string) {
      return call<Challenge>('/me/account/email/challenges', {
        method: 'POST',
        body: { new_email: newEmail },
        token,
      });
    },
    emailChangeConfirm(token: string, newEmail: string, challengeId: string, code: string) {
      return call<EmailCredential>('/me/account/email', {
        method: 'PATCH',
        body: { new_email: newEmail, challenge_id: challengeId, code },
        token,
      });
    },
    phoneChangeChallenge(token: string, newPhone: string) {
      return call<Challenge>('/auth/phone-change/challenges', {
        method: 'POST',
        body: { new_phone: newPhone },
        token,
      });
    },
    phoneChangeConfirm(token: string, challengeId: string, code: string) {
      return call<void>('/auth/phone-change', {
        method: 'POST',
        body: { challenge_id: challengeId, code },
        token,
      });
    },
    passkeyRegistrationOptions(token: string) {
      return call<PasskeyOptions>('/auth/passkeys/registration/options', {
        method: 'POST',
        token,
      });
    },
    passkeyRegistrationVerify(
      token: string,
      challengeId: string,
      credential: Record<string, unknown>,
      name: string | null,
    ) {
      return call<{ credential_id: string; name: string | null }>(
        '/auth/passkeys/registration/verify',
        {
          method: 'POST',
          body: { challenge_id: challengeId, credential, name },
          token,
        },
      );
    },
    async passkeyAuthenticationOptions() {
      return call<PasskeyOptions>('/auth/passkeys/authentication/options', {
        method: 'POST',
        headers: await installationHeaders(),
      });
    },
    async passkeyAuthenticationVerify(
      challengeId: string,
      credential: Record<string, unknown>,
      device?: { name: string; platform: string },
    ) {
      return call<Tokens>('/auth/passkeys/authentication/verify', {
        method: 'POST',
        body: {
          challenge_id: challengeId,
          credential,
          ...(device ? { device_name: device.name, platform: device.platform } : {}),
        },
        headers: await installationHeaders(),
      });
    },
    passkeys(token: string) {
      return call<{ credentials: Passkey[] }>('/auth/passkeys', { token });
    },
    revokePasskey(token: string, credentialId: string) {
      return call<void>(`/auth/passkeys/${encodeURIComponent(credentialId)}`, {
        method: 'DELETE',
        token,
      });
    },
    devices(token: string) {
      return call<{ devices: Device[] }>('/auth/devices', { token });
    },
    revokeDevice(token: string, deviceId: string) {
      return call<void>(`/auth/devices/${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
        token,
      });
    },
  },

  // Direitos do titular. O export devolve o próprio conteúdo; o delete exige
  // a confirmação literal e revoga as sessões no sucesso.
  privacy: {
    export(token: string) {
      return call<Record<string, unknown>>('/me/privacy/export', { token });
    },
    delete(token: string, confirmation: string) {
      return call<{ status: string }>('/me/privacy/delete', {
        method: 'POST',
        token,
        body: { confirm: confirmation },
      });
    },
  },

  // Consulta de CEP usada no cadastro de quadras e na busca de região do
  // Passe de Elite. O servidor autentica, aplica rate limit e devolve os
  // endereços já normalizados; o app nunca consulta o provedor por conta própria.
  geo: {
    postalCode(token: string, postalCode: string, number?: string | null) {
      const digits = postalCode.replace(/\D/g, '');
      const suffix = number?.trim() ? qs({ number: number.trim() }) : '';
      return call<PostalCode>(`/geo/postal-codes/${encodeURIComponent(digits)}${suffix}`, {
        token,
      });
    },
  },

  profile: {
    catalog() {
      return call<{ sports: Sport[] }>('/sports');
    },
    me(token: string) {
      return call<Profile>('/me/profile', { token });
    },
    email(token: string) {
      return call<{ email: string | null }>('/me/email', { token });
    },
    updateEmail(token: string, email: string | null) {
      return call<{ email: string | null }>('/me/email', {
        method: 'PUT',
        body: { email },
        token,
      });
    },
    cpf(token: string) {
      return call<CpfStatus>('/me/cpf', { token });
    },
    updateCpf(token: string, cpf: string) {
      return call<CpfStatus>('/me/cpf', { method: 'PUT', body: { cpf }, token });
    },
    clearCpf(token: string) {
      return call<CpfStatus>('/me/cpf', { method: 'DELETE', token });
    },
    update(token: string, displayName: string | null, bio: string | null) {
      return call<Profile>('/me/profile', {
        method: 'PUT',
        body: { display_name: displayName, bio },
        token,
      });
    },
    /** Card do perfil público; `null` volta ao card padrão. */
    updateTheme(token: string, themeId: string | null) {
      return call<{ theme_id: string | null }>('/me/theme', {
        method: 'PUT',
        body: { theme_id: themeId },
        token,
      });
    },
    replaceSports(
      token: string,
      sports: { format_id: string; level: string; court_preference: string }[],
    ) {
      return call<Profile>('/me/sports', { method: 'PUT', body: { sports }, token });
    },
    replaceAvailability(token: string, windows: Availability[]) {
      return call<Profile>('/me/availability', {
        method: 'PUT',
        body: {
          windows: windows.map((item) => ({
            weekday: item.weekday,
            start_time: item.start_time,
            end_time: item.end_time,
            ...(item.timezone ? { timezone: item.timezone } : {}),
          })),
        },
        token,
      });
    },
    setRegionCep(token: string, cep: string, radiusKm: number) {
      return call<Profile>('/me/region', {
        method: 'PUT',
        body: { cep, radius_km: radiusKm },
        token,
      });
    },
    setRegionLocation(token: string, lat: number, lng: number, radiusKm: number) {
      return call<Profile>('/me/location', {
        method: 'PUT',
        body: { lat, lng, radius_km: radiusKm },
        token,
      });
    },
    venues(token: string, page = 1, pageSize = 20) {
      return call<VenuePage>(`/discovery/venues${qs({ page, page_size: pageSize })}`, { token });
    },
  },

  discovery: {
    bookableVenues(
      token: string,
      options: {
        page?: number;
        pageSize?: number;
        city?: string | null;
        formatId?: string | null;
        sportId?: string | null;
        covered?: boolean | null;
        maxDistanceKm?: number | null;
      } = {},
    ) {
      return call<BookableVenuePage>(
        `/discovery/bookable-venues${qs({
          page: options.page ?? 1,
          page_size: options.pageSize ?? 20,
          ...(options.city ? { city: options.city } : {}),
          ...(options.formatId ? { format_id: options.formatId } : {}),
          ...(options.sportId ? { sport_id: options.sportId } : {}),
          ...(options.covered !== undefined && options.covered !== null
            ? { covered: options.covered }
            : {}),
          ...(options.maxDistanceKm != null ? { max_distance_km: options.maxDistanceKm } : {}),
        })}`,
        { token },
      );
    },
    bookableVenue(token: string, venueId: string) {
      return call<BookableVenueDetail>(
        `/discovery/bookable-venues/${encodeURIComponent(venueId)}`,
        { token },
      );
    },
  },

  // Contrato 0057 (ADR 0057): a fila é substituída de forma atômica por
  // `PUT /matchmaking/queue`. `POST` continua existindo apenas para a retomada
  // single-entry do perfil de modalidades.
  queue: {
    replace(token: string, payload: QueueSelectionPayload) {
      return call<QueueStateResponse>('/matchmaking/queue', {
        method: 'PUT',
        body: payload,
        token,
      });
    },
    state(token: string) {
      return call<QueueStateResponse>('/matchmaking/queue', { token });
    },
    leave(token: string) {
      return call<void>('/matchmaking/queue', { method: 'DELETE', token });
    },
  },

  matchmaking: {
    enqueue(
      token: string,
      formatId: string,
      mode: 'casual' | 'ranked',
      courtPreference: 'PUBLIC_ONLY' | 'PRIVATE_ONLY' | 'ANY',
    ) {
      return call<QueueEntry>('/matchmaking/queue', {
        method: 'POST',
        body: { format_id: formatId, mode, court_preference: courtPreference },
        token,
      });
    },
    lobbySuggestions(
      token: string,
      query: {
        format_id?: string;
        mode?: 'casual' | 'ranked';
        starts_after?: string;
        starts_before?: string;
        limit?: number;
      } = {},
    ) {
      return call<ClosedLobbySuggestion[]>(`/matchmaking/lobby-suggestions${qs(query)}`, { token });
    },
  },

  matches: {
    list(token: string) {
      return call<{ matches: MatchSummary[] }>('/matches', { token });
    },
    get(token: string, matchId: string) {
      return call<MatchSummary>(`/matches/${encodeURIComponent(matchId)}`, { token });
    },
    confirm(token: string, matchId: string) {
      return call<MatchSummary>(`/matches/${encodeURIComponent(matchId)}/confirm`, {
        method: 'POST',
        token,
      });
    },
    decline(token: string, matchId: string) {
      return call<MatchSummary>(`/matches/${encodeURIComponent(matchId)}/decline`, {
        method: 'POST',
        token,
      });
    },
    checkIn(token: string, matchId: string) {
      return call<MatchSummary>(`/matches/${encodeURIComponent(matchId)}/check-in`, {
        method: 'POST',
        token,
      });
    },
    honor(token: string, matchId: string, playerIds: readonly string[]) {
      return call<HonorResult>(`/matches/${encodeURIComponent(matchId)}/honors`, {
        method: 'POST',
        body: { player_ids: playerIds },
        token,
      });
    },
  },

  ratings: {
    me(token: string, formatId: string) {
      return call<MyRating>(`/ratings/me${qs({ format_id: formatId })}`, { token });
    },
    ranking(token: string, formatId: string, limit = 50, offset = 0) {
      return call<Ranking>(`/rankings${qs({ format_id: formatId, limit, offset })}`, { token });
    },
  },

  /**
   * Snapshot versionado da home. A resposta agrega perfil, carteira, chaves,
   * progresso, Passe de Elite, fila e contador de notificações; telas de
   * detalhe continuam usando as rotas específicas sob demanda.
   */
  bootstrap: {
    get(token: string) {
      return call<BootstrapView>('/me/bootstrap', { token });
    },
  },

  progress: {
    get(token: string) {
      return call<Progress>('/me/progress', { token });
    },
    track(token: string) {
      return call<Track>('/me/progress/track', { token });
    },
    claim(token: string, level: number) {
      return call<TrackLevel>(`/me/progress/track/${level}/claim`, { method: 'POST', token });
    },
    /**
     * Coleção canônica completa (conquistadas e bloqueadas), na ordem do
     * produto. Nome, descrição, critério e arte vêm do servidor.
     */
    insignias(token: string) {
      return call<{ insignias: Insignia[] }>('/me/progress/insignias', { token });
    },
    badges(token: string) {
      return call<{ badges: Badge[] }>('/me/progress/badges', { token });
    },
    equipBadge(token: string, badgeId: string, slot: number) {
      return call<Badge>('/me/progress/badges/equip', {
        method: 'PUT',
        body: { badge_id: badgeId, slot },
        token,
      });
    },
    /**
     * Libera um espaço do perfil. O servidor responde 204 mesmo se o espaço já
     * estiver vazio; 404 `slot_not_found` só para espaço fora de 1..3.
     */
    unequipBadge(token: string, slot: number) {
      return call<void>(`/me/progress/badges/equip/${slot}`, { method: 'DELETE', token });
    },
    missions(token: string) {
      return call<{ week_start: string; missions: Mission[] }>('/me/progress/missions', { token });
    },
  },

  tickets: {
    wallet(token: string, limit = 20) {
      return call<Wallet>(`/me/tickets${qs({ limit })}`, { token });
    },
  },

  lobbyKeys: {
    get(token: string) {
      return call<LobbyKeys>('/me/lobby-keys', { token });
    },
  },

  /**
   * Indicação por código. O install id é opaco (UUID no SecureStore) e só
   * ajuda o servidor na checagem de autoindicação; nunca identifica hardware.
   */
  referral: {
    get(token: string, installationId?: string | null) {
      return call<ReferralOverview>('/me/referral', {
        token,
        headers: installationId ? { 'X-Installation-Id': installationId } : undefined,
      });
    },
  },

  closedLobbies: {
    list(token: string, query: ClosedLobbyListQuery = {}) {
      return call<ClosedLobbyList>(`/closed-lobbies${qs(query)}`, { token });
    },
    get(token: string, lobbyId: string) {
      return call<ClosedLobbyDetail>(`/closed-lobbies/${encodeURIComponent(lobbyId)}`, { token });
    },
    create(token: string, payload: ClosedLobbyCreatePayload) {
      return call<ClosedLobbyDetail>('/closed-lobbies', {
        method: 'POST',
        body: payload,
        token,
      });
    },
    join(token: string, lobbyId: string) {
      return call<ClosedLobbyDetail>(`/closed-lobbies/${encodeURIComponent(lobbyId)}/join`, {
        method: 'POST',
        token,
      });
    },
    leave(token: string, lobbyId: string) {
      return call<ClosedLobbyDetail>(`/closed-lobbies/${encodeURIComponent(lobbyId)}/leave`, {
        method: 'POST',
        token,
      });
    },
    cancel(token: string, lobbyId: string) {
      return call<ClosedLobbyDetail>(`/closed-lobbies/${encodeURIComponent(lobbyId)}/cancel`, {
        method: 'POST',
        token,
      });
    },
    joinRequests(
      token: string,
      lobbyId: string,
      status?: 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED',
    ) {
      return call<ClosedLobbyJoinRequest[]>(
        `/closed-lobbies/${encodeURIComponent(lobbyId)}/join-requests${qs({ status })}`,
        { token },
      );
    },
    requestJoin(token: string, lobbyId: string) {
      return call<ClosedLobbyJoinRequest>(
        `/closed-lobbies/${encodeURIComponent(lobbyId)}/join-requests`,
        { method: 'POST', token },
      );
    },
    cancelJoinRequest(token: string, lobbyId: string, requestId: string) {
      return call<void>(
        `/closed-lobbies/${encodeURIComponent(lobbyId)}/join-requests/${encodeURIComponent(requestId)}`,
        { method: 'DELETE', token },
      );
    },
    approveJoinRequest(token: string, lobbyId: string, requestId: string) {
      return call<ClosedLobbyDetail>(
        `/closed-lobbies/${encodeURIComponent(lobbyId)}/join-requests/${encodeURIComponent(requestId)}/approve`,
        { method: 'POST', token },
      );
    },
    declineJoinRequest(token: string, lobbyId: string, requestId: string) {
      return call<ClosedLobbyJoinRequest>(
        `/closed-lobbies/${encodeURIComponent(lobbyId)}/join-requests/${encodeURIComponent(requestId)}/decline`,
        { method: 'POST', token },
      );
    },
  },

  passes: {
    plans(token: string) {
      return call<{ plans: PassPlan[] }>('/me/pass/plans', { token });
    },
    get(token: string) {
      return call<{ subscription: PassSubscription | null }>('/me/pass', { token });
    },
    subscribe(token: string, planCode: string, idempotencyKey?: string, termsVersionId?: string) {
      return call<PassSubscription>('/me/pass/subscriptions', {
        method: 'POST',
        body: {
          plan_code: planCode,
          ...(termsVersionId ? { terms_version_id: termsVersionId } : {}),
        },
        token,
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      });
    },
    subscription(token: string, subscriptionId: string) {
      return call<PassSubscription>(
        `/me/pass/subscriptions/${encodeURIComponent(subscriptionId)}`,
        { token },
      );
    },
    receipt(token: string, subscriptionId: string) {
      return call<PassReceipt>(
        `/me/pass/subscriptions/${encodeURIComponent(subscriptionId)}/receipt`,
        { token },
      );
    },
    sync(token: string, subscriptionId: string) {
      return call<PassSubscription>(
        `/me/pass/subscriptions/${encodeURIComponent(subscriptionId)}/sync`,
        { method: 'POST', token },
      );
    },
    cancel(token: string, subscriptionId: string) {
      return call<PassSubscription>(
        `/me/pass/subscriptions/${encodeURIComponent(subscriptionId)}`,
        { method: 'DELETE', token },
      );
    },
  },

  /**
   * Catálogo v2: assinatura mensal 20/40/70 e passe de temporada separado.
   * Preço, parcelamento e reembolso vêm do serviço; o app só envia a escolha.
   */
  billing: {
    catalog(token: string) {
      return call<BillingCatalog>('/me/catalog', { token });
    },
    subscribe(
      token: string,
      input: {
        product_code: string;
        payment_method: 'pix' | 'card';
        installments: number;
        terms_version_id?: string;
      },
      idempotencyKey: string,
    ) {
      return call<CatalogSubscriptionPurchase>('/me/catalog/subscriptions', {
        method: 'POST',
        body: {
          // A P1 do backend fixou `plan_code`; o contrato mobile usou
          // `product_code`. Os dois campos mantêm o app compatível sem preço.
          plan_code: input.product_code,
          product_code: input.product_code,
          payment_method: input.payment_method,
          installments: input.installments,
          ...(input.terms_version_id ? { terms_version_id: input.terms_version_id } : {}),
        },
        token,
        headers: { 'Idempotency-Key': idempotencyKey },
      });
    },
    subscription(token: string, subscriptionId: string) {
      return call<CatalogSubscriptionDetail>(
        `/me/catalog/subscriptions/${encodeURIComponent(subscriptionId)}`,
        { token },
      );
    },
    syncSubscription(token: string, subscriptionId: string) {
      return call<CatalogSubscriptionDetail>(
        `/me/catalog/subscriptions/${encodeURIComponent(subscriptionId)}/sync`,
        { method: 'POST', token },
      );
    },
    async subscriptionReceipt(token: string, subscriptionId: string) {
      const result = await call<CatalogReceipt | { receipt: CatalogReceipt }>(
        `/me/catalog/subscriptions/${encodeURIComponent(subscriptionId)}/receipt`,
        { token },
      );
      return 'receipt' in result ? result.receipt : result;
    },
    refundSubscription(token: string, subscriptionId: string, reason: string) {
      return call<CatalogRefund>(
        `/me/catalog/subscriptions/${encodeURIComponent(subscriptionId)}/refund`,
        { method: 'POST', body: { reason, confirm: true }, token },
      );
    },
    subscriptionRefundQuote(token: string, subscriptionId: string) {
      return call<CatalogRefundQuote>(
        `/me/catalog/subscriptions/${encodeURIComponent(subscriptionId)}/refund/quote`,
        { token },
      );
    },
    buySeasonPass(
      token: string,
      input: {
        product_code: string;
        payment_method: 'pix' | 'card';
        installments: number;
        terms_version_id?: string;
      },
      idempotencyKey: string,
    ) {
      return call<CatalogSeasonPassPurchase>('/me/catalog/season-passes', {
        method: 'POST',
        body: {
          product_code: input.product_code,
          payment_method: input.payment_method,
          installments: input.installments,
          ...(input.terms_version_id ? { terms_version_id: input.terms_version_id } : {}),
        },
        token,
        headers: { 'Idempotency-Key': idempotencyKey },
      });
    },
    seasonPass(token: string, seasonPassId: string) {
      return call<CatalogSeasonPassDetail>(
        `/me/catalog/season-passes/${encodeURIComponent(seasonPassId)}`,
        { token },
      );
    },
    syncSeasonPass(token: string, seasonPassId: string) {
      return call<CatalogSeasonPassDetail>(
        `/me/catalog/season-passes/${encodeURIComponent(seasonPassId)}/sync`,
        { method: 'POST', token },
      );
    },
    async seasonPassReceipt(token: string, seasonPassId: string) {
      const result = await call<CatalogReceipt | { receipt: CatalogReceipt }>(
        `/me/catalog/season-passes/${encodeURIComponent(seasonPassId)}/receipt`,
        { token },
      );
      return 'receipt' in result ? result.receipt : result;
    },
    refundSeasonPass(token: string, seasonPassId: string, reason: string) {
      return call<CatalogRefund>(
        `/me/catalog/season-passes/${encodeURIComponent(seasonPassId)}/refund`,
        { method: 'POST', body: { reason, confirm: true }, token },
      );
    },
    seasonPassRefundQuote(token: string, seasonPassId: string) {
      return call<CatalogRefundQuote>(
        `/me/catalog/season-passes/${encodeURIComponent(seasonPassId)}/refund/quote`,
        { token },
      );
    },
  },

  /**
   * Passe de Elite: o servidor decide o benefício. O app apresenta `active`,
   * `source`, `expires_at`, `benefits` e a oferta; nunca infere a partir da
   * assinatura mensal nem calcula preço.
   */
  seasonPass: {
    state(token: string) {
      return call<SeasonPassState>('/me/season-pass', { token });
    },
  },

  /**
   * Resumo agregado da rede. `pass_only` é decidido no servidor: `available`
   * vem antes de qualquer número e listas `null` significam "não liberado".
   */
  network: {
    summary(
      token: string,
      input: { region?: string; windowDays: NetworkWindowDays } = { windowDays: 7 },
    ) {
      const region = input.region?.trim();
      return call<NetworkSummary>(
        `/network/summary${qs({ region: region || undefined, window_days: input.windowDays })}`,
        { token },
      );
    },
  },

  stats: {
    me(token: string, formatId?: string) {
      return call<Stats>(`/me/stats${qs({ format_id: formatId })}`, { token });
    },
    courts(token: string) {
      return call<{
        courts: {
          space_id: string;
          name: string;
          matches: number;
          wins: number;
          last_played_at: string;
        }[];
      }>('/me/stats/courts', { token });
    },
    passport(token: string) {
      return call<Passport>('/me/stats/passport', { token });
    },
    network(token: string) {
      return call<Network>('/me/network', { token });
    },
  },

  bookings: {
    create(
      token: string,
      input: {
        lobby_id: string;
        organization_venue_id: string;
        venue_space_id: string;
        starts_at: string;
        ends_at: string;
      },
    ) {
      return call<Booking>('/bookings', { method: 'POST', body: input, token });
    },
    list(token: string) {
      return call<{ bookings: Booking[] }>('/bookings', { token });
    },
    get(token: string, bookingId: string) {
      return call<Booking>(`/bookings/${encodeURIComponent(bookingId)}`, { token });
    },
    syncPayment(token: string, bookingId: string, paymentId: string) {
      return call<{ payment_id: string; status: string; provider_status: string | null }>(
        `/bookings/${encodeURIComponent(bookingId)}/payments/${encodeURIComponent(paymentId)}/sync`,
        { method: 'POST', token },
      );
    },
    preCheckIn(token: string, bookingId: string) {
      return call<Presence>(`/bookings/${encodeURIComponent(bookingId)}/pre-check-in`, {
        method: 'POST',
        token,
      });
    },
    confirmPresence(
      token: string,
      bookingId: string,
      input: {
        method: 'GPS' | 'VENUE';
        latitude?: number;
        longitude?: number;
        accuracy_m?: number;
      },
    ) {
      return call<Presence>(`/bookings/${encodeURIComponent(bookingId)}/presence`, {
        method: 'POST',
        body: input,
        token,
      });
    },
    presence(token: string, bookingId: string) {
      return call<{ participants: Presence[] }>(
        `/bookings/${encodeURIComponent(bookingId)}/presence`,
        { token },
      );
    },
    participantConfirmation(token: string, bookingId: string, decision: 'CONFIRM' | 'DECLINE') {
      return call<Booking>(`/bookings/${encodeURIComponent(bookingId)}/participant-confirmation`, {
        method: 'POST',
        body: { decision },
        token,
      });
    },
    settleWithTickets(token: string, bookingId: string) {
      return call<Booking>(`/bookings/${encodeURIComponent(bookingId)}/settle-with-tickets`, {
        method: 'POST',
        token,
      });
    },
    cancel(token: string, bookingId: string, reason: string) {
      return call<Booking>(`/bookings/${encodeURIComponent(bookingId)}/cancel`, {
        method: 'POST',
        body: { reason },
        token,
      });
    },
    substitutions(token: string, bookingId: string) {
      return call<{ substitutions: unknown[] }>(
        `/bookings/${encodeURIComponent(bookingId)}/substitutions`,
        { token },
      );
    },
  },

  legal: {
    currentTerms() {
      return call<{ terms: TermsVersion | null }>('/legal/terms/current');
    },
    acceptTerms(
      token: string,
      termsVersionId: string,
      context: 'signup' | 'credit_purchase' | 'pass_purchase' | 'booking_ceiling',
    ) {
      return call<TermsAcceptance>('/legal/terms/accept', {
        method: 'POST',
        body: { terms_version_id: termsVersionId, context },
        token,
      });
    },
  },

  notifications: {
    list(token: string, options: { unreadOnly?: boolean; limit?: number; offset?: number } = {}) {
      return call<{
        notifications: Notification[];
        unread_count: number;
        limit: number;
        offset: number;
      }>(
        `/me/notifications${qs({
          unread_only: options.unreadOnly ?? false,
          limit: options.limit ?? 30,
          offset: options.offset ?? 0,
        })}`,
        { token },
      );
    },
    unreadCount(token: string) {
      return call<{ unread_count: number }>('/me/notifications/unread-count', { token });
    },
    markRead(token: string, notificationId: string) {
      return call<Notification>(`/me/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: 'POST',
        token,
      });
    },
    markAllRead(token: string) {
      return call<{ updated: number }>('/me/notifications/read-all', {
        method: 'POST',
        token,
      });
    },
  },

  moderation: {
    createReport(
      token: string,
      input: {
        target_user_id: string;
        lobby_id: string;
        category: string;
        description: string;
        message_ids?: string[];
      },
    ) {
      return call<ModerationReport>('/moderation/reports', {
        method: 'POST',
        body: input,
        token,
      });
    },
    listMyReports(token: string) {
      return call<{ reports: ModerationReport[] }>('/moderation/reports/me', { token });
    },
    listMyActions(token: string) {
      return call<{ actions: ModerationAction[] }>('/moderation/actions/me', { token });
    },
    listMyAppeals(token: string) {
      return call<{ appeals: ModerationAppeal[] }>('/moderation/appeals/me', { token });
    },
    appeal(token: string, actionId: string, reason: string) {
      return call<ModerationAppeal>(`/moderation/actions/${encodeURIComponent(actionId)}/appeal`, {
        method: 'POST',
        body: { reason },
        token,
      });
    },
  },

  substitutions: {
    joinQueue(token: string, lobbyId: string) {
      return call<Substitute>(`/lobbies/${encodeURIComponent(lobbyId)}/substitutes`, {
        method: 'POST',
        token,
      });
    },
    leaveQueue(token: string, lobbyId: string) {
      return call<void>(`/lobbies/${encodeURIComponent(lobbyId)}/substitutes`, {
        method: 'DELETE',
        token,
      });
    },
    listQueue(token: string, lobbyId: string) {
      return call<{ substitutes: Substitute[]; count: number }>(
        `/lobbies/${encodeURIComponent(lobbyId)}/substitutes`,
        { token },
      );
    },
    cancelParticipant(token: string, bookingId: string) {
      return call<unknown>(`/bookings/${encodeURIComponent(bookingId)}/participant-cancellations`, {
        method: 'POST',
        token,
      });
    },
    noShow(token: string, bookingId: string, userId: string, reason?: string) {
      return call<unknown>(
        `/bookings/${encodeURIComponent(bookingId)}/participants/${encodeURIComponent(userId)}/no-show`,
        { method: 'POST', body: { reason: reason ?? null }, token },
      );
    },
    assign(token: string, bookingId: string, substitutionId: string, substituteUserId: string) {
      return call<unknown>(
        `/bookings/${encodeURIComponent(bookingId)}/substitutions/${encodeURIComponent(substitutionId)}/assign`,
        { method: 'POST', body: { substitute_user_id: substituteUserId }, token },
      );
    },
    accept(token: string, bookingId: string, substitutionId: string) {
      return call<unknown>(
        `/bookings/${encodeURIComponent(bookingId)}/substitutions/${encodeURIComponent(substitutionId)}/accept`,
        { method: 'POST', token },
      );
    },
    decline(token: string, bookingId: string, substitutionId: string) {
      return call<unknown>(
        `/bookings/${encodeURIComponent(bookingId)}/substitutions/${encodeURIComponent(substitutionId)}/decline`,
        { method: 'POST', token },
      );
    },
  },

  results: {
    get(token: string, matchId: string) {
      return call<ResultView>(`/matches/${encodeURIComponent(matchId)}/result`, { token });
    },
    reports(token: string, matchId: string, round?: number) {
      return call<unknown>(
        `/matches/${encodeURIComponent(matchId)}/result-reports${qs({ round })}`,
        {
          token,
        },
      );
    },
    submit(token: string, matchId: string, round: number, outcome: 'TEAM_1' | 'TEAM_2' | 'DRAW') {
      return call<unknown>(`/matches/${encodeURIComponent(matchId)}/result-reports`, {
        method: 'POST',
        body: { round, outcome },
        token,
        headers: { 'Idempotency-Key': key() },
      });
    },
    confirm(token: string, matchId: string, round: number, outcome: 'TEAM_1' | 'TEAM_2' | 'DRAW') {
      return call<unknown>(`/matches/${encodeURIComponent(matchId)}/result-confirmations`, {
        method: 'POST',
        body: { round, outcome },
        token,
        headers: { 'Idempotency-Key': key() },
      });
    },
    submitEvidence(token: string, matchId: string, disputeId: string, text: string) {
      return call<unknown>(
        `/matches/${encodeURIComponent(matchId)}/disputes/${encodeURIComponent(disputeId)}/evidence`,
        {
          method: 'POST',
          body: { text },
          token,
          headers: { 'Idempotency-Key': key() },
        },
      );
    },
    myEvidence(token: string, matchId: string, disputeId: string) {
      return call<{ evidence_id: string; text: string; char_count: number; created_at: string }>(
        `/matches/${encodeURIComponent(matchId)}/disputes/${encodeURIComponent(disputeId)}/evidence/me`,
        { token },
      );
    },
  },

  chat: {
    list(token: string, lobbyId: string, before?: string) {
      return call<{ messages: ChatMessage[] }>(
        `/lobbies/${encodeURIComponent(lobbyId)}/messages${qs({ before })}`,
        { token },
      );
    },
    send(token: string, lobbyId: string, body: string) {
      return call<ChatMessage>(`/lobbies/${encodeURIComponent(lobbyId)}/messages`, {
        method: 'POST',
        body: { body },
        token,
        headers: { 'Idempotency-Key': key() },
      });
    },
  },

  /**
   * Chat 1:1 entre amigos. O backend autoriza por amizade aceita e bloqueio a
   * cada chamada; o app nunca decide acesso sozinho. O cursor é o id da
   * mensagem mais antiga da página e `next_cursor` nulo significa que acabou.
   */
  friendChats: {
    list(token: string) {
      return call<{ chats: FriendChatSummary[] }>('/me/friend-chats', { token });
    },
    messages(
      token: string,
      friendId: string,
      options: { cursor?: string | null; limit?: number } = {},
    ) {
      return call<FriendChatMessagesPage>(
        `/me/friend-chats/${encodeURIComponent(friendId)}/messages${qs({
          cursor: options.cursor,
          limit: options.limit ?? 50,
        })}`,
        { token },
      );
    },
    /** `Idempotency-Key` é reutilizada na repetição do mesmo envio. */
    send(token: string, friendId: string, body: string, idempotencyKey = newIdempotencyKey()) {
      return call<FriendChatMessage>(`/me/friend-chats/${encodeURIComponent(friendId)}/messages`, {
        method: 'POST',
        body: { body },
        token,
        headers: { 'Idempotency-Key': idempotencyKey },
      });
    },
    markRead(token: string, friendId: string) {
      return call<void>(`/me/friend-chats/${encodeURIComponent(friendId)}/read`, {
        method: 'POST',
        token,
      });
    },
  },

  users: {
    /** Busca pública por nome parcial, tag exata ou `NOME#TAG`. */
    search(token: string, q: string, limit = 20) {
      return call<{ results: PlayerSearchResult[] }>(`/users/search${qs({ q, limit })}`, {
        token,
      });
    },
    /** Perfil público mínimo; conta inexistente, inativa ou bloqueada é 404. */
    get(token: string, userId: string) {
      return call<PublicPlayer>(`/users/${encodeURIComponent(userId)}`, { token });
    },
  },

  presence: {
    heartbeat(token: string) {
      return call<{ online: boolean }>('/me/presence/heartbeat', { method: 'POST', token });
    },
  },

  avatar: {
    get(token: string) {
      return call<AvatarMetadata>('/me/avatar', { token });
    },
    /** Multipart `file`; o servidor recorta, modera e grava. */
    upload(token: string, file: AvatarUploadFile) {
      // O `expo/fetch` só converte partes `Blob`/`File`. Um `content://` de
      // provedor externo não vira `File` local; barramos aqui para a tela
      // tratar como arquivo ilegível em vez de "sem conexão".
      if (!file.uri.startsWith('file://')) {
        return Promise.reject(new ApiError(0, 'invalid_avatar_image'));
      }
      let form: FormData;
      try {
        // A `File` do expo-file-system implementa `Blob` e expõe `bytes()`,
        // que é o que o `expo/fetch` consome no multipart.
        form = avatarFormData(file, (uri) => new File(uri));
      } catch {
        return Promise.reject(new ApiError(0, 'invalid_avatar_image'));
      }
      return call<AvatarUploadResult>('/me/avatar', {
        method: 'POST',
        token,
        form,
        timeoutMs: 60_000,
      });
    },
  },

  social: {
    friends(token: string) {
      return call<{ friends: Friend[] }>('/friends', { token });
    },
    friendRequests(
      token: string,
      direction: 'incoming' | 'outgoing' = 'incoming',
      status: 'pending' | 'history' = 'pending',
    ) {
      return call<{ requests: FriendRequest[] }>(`/friends/requests${qs({ direction, status })}`, {
        token,
      });
    },
    requestFriend(token: string, userId: string) {
      return call<{ id: string; status: string }>('/friends/requests', {
        method: 'POST',
        body: { user_id: userId },
        token,
      });
    },
    acceptFriend(token: string, requestId: string) {
      return call<{ id: string; status: string }>(
        `/friends/requests/${encodeURIComponent(requestId)}/accept`,
        { method: 'POST', token },
      );
    },
    declineFriendRequest(token: string, requestId: string) {
      return call<{ id: string; status: string }>(
        `/friends/requests/${encodeURIComponent(requestId)}/decline`,
        { method: 'POST', token },
      );
    },
    cancelFriendRequest(token: string, requestId: string) {
      return call<{ id: string; status: string }>(
        `/friends/requests/${encodeURIComponent(requestId)}`,
        { method: 'DELETE', token },
      );
    },
    removeFriend(token: string, userId: string) {
      return call<void>(`/friends/${encodeURIComponent(userId)}`, { method: 'DELETE', token });
    },
    blocks(token: string) {
      return call<{ blocks: Friend[] }>('/blocks', { token });
    },
    blockUser(token: string, userId: string) {
      return call<{ status: string }>('/blocks', {
        method: 'POST',
        body: { user_id: userId },
        token,
      });
    },
    unblockUser(token: string, userId: string) {
      return call<void>(`/blocks/${encodeURIComponent(userId)}`, { method: 'DELETE', token });
    },
    invites(token: string) {
      return call<{ invites: LobbyInvite[] }>('/lobby-invites', { token });
    },
    inviteToLobby(token: string, lobbyId: string, userId: string) {
      return call<LobbyInvite>(`/lobbies/${encodeURIComponent(lobbyId)}/invites`, {
        method: 'POST',
        body: { user_id: userId },
        token,
      });
    },
    acceptInvite(token: string, inviteId: string) {
      return call<LobbyInvite>(`/lobby-invites/${encodeURIComponent(inviteId)}/accept`, {
        method: 'POST',
        token,
      });
    },
    declineInvite(token: string, inviteId: string) {
      return call<LobbyInvite>(`/lobby-invites/${encodeURIComponent(inviteId)}/decline`, {
        method: 'POST',
        token,
      });
    },
  },

  clans: {
    /** A tag é gerada pelo servidor (4 caracteres) e não vai no payload. */
    create(token: string, name: string, description: string | null) {
      return call<Clan>('/clans', {
        method: 'POST',
        body: { name, description },
        token,
      });
    },
    list(
      token: string,
      filters: { q?: string; open?: boolean; has_slots?: boolean; limit?: number } = {},
    ) {
      return call<{ clans: Clan[] }>(
        `/clans${qs({
          q: filters.q,
          open: filters.open,
          has_slots: filters.has_slots,
          limit: filters.limit ?? 20,
        })}`,
        { token },
      );
    },
    /** Só nome, descrição e política: a tag é imutável e não existe no tipo. */
    update(token: string, clanId: string, patch: ClanUpdate) {
      return call<Clan>(`/clans/${encodeURIComponent(clanId)}`, {
        method: 'PATCH',
        body: patch,
        token,
      });
    },
    ranking(token: string, formatId?: string, limit = 20) {
      return call<ClanRanking>(`/clans/ranking${qs({ format_id: formatId, limit })}`, { token });
    },
    mine(token: string) {
      return call<Clan | null>('/me/clan', { token });
    },
    myRequests(token: string, status: 'pending' | 'history' = 'pending') {
      return call<{ requests: MyClanRequest[] }>(`/me/clan-requests${qs({ status })}`, { token });
    },
    get(token: string, clanId: string) {
      return call<Clan>(`/clans/${encodeURIComponent(clanId)}`, { token });
    },
    join(token: string, clanId: string, message?: string) {
      return call<ClanJoinResult>(`/clans/${encodeURIComponent(clanId)}/join`, {
        method: 'POST',
        body: { message: message ?? null },
        token,
      });
    },
    members(token: string, clanId: string) {
      return call<{ members: ClanMember[] }>(`/clans/${encodeURIComponent(clanId)}/members`, {
        token,
      });
    },
    leave(token: string, clanId: string) {
      return call<void>(`/clans/${encodeURIComponent(clanId)}/leave`, {
        method: 'POST',
        token,
      });
    },
    messages(token: string, clanId: string, limit = 50) {
      return call<{ messages: ClanMessage[] }>(
        `/clans/${encodeURIComponent(clanId)}/messages${qs({ limit })}`,
        { token },
      );
    },
    sendMessage(token: string, clanId: string, body: string) {
      return call<ClanMessage>(`/clans/${encodeURIComponent(clanId)}/messages`, {
        method: 'POST',
        body: { body },
        token,
      });
    },
    reportMessage(token: string, clanId: string, messageId: string, reason: string) {
      return call<unknown>(
        `/clans/${encodeURIComponent(clanId)}/messages/${encodeURIComponent(messageId)}/report`,
        { method: 'POST', body: { reason }, token },
      );
    },
    removeMember(token: string, clanId: string, userId: string) {
      return call<ClanMember>(
        `/clans/${encodeURIComponent(clanId)}/members/${encodeURIComponent(userId)}`,
        { method: 'DELETE', token },
      );
    },
    setRole(token: string, clanId: string, userId: string, role: 'admin' | 'member') {
      return call<ClanMember>(
        `/clans/${encodeURIComponent(clanId)}/members/${encodeURIComponent(userId)}/role`,
        { method: 'POST', body: { role }, token },
      );
    },
    transfer(token: string, clanId: string, userId: string) {
      return call<ClanMember>(`/clans/${encodeURIComponent(clanId)}/transfer`, {
        method: 'POST',
        body: { user_id: userId },
        token,
      });
    },
    requests(token: string, clanId: string, status: 'pending' | 'history' = 'pending') {
      return call<{ requests: ClanJoinRequestRow[] }>(
        `/clans/${encodeURIComponent(clanId)}/requests${qs({ status })}`,
        { token },
      );
    },
    decideRequest(
      token: string,
      clanId: string,
      requestId: string,
      approve: boolean,
      note?: string,
    ) {
      return call<ClanJoinRequestRow>(
        `/clans/${encodeURIComponent(clanId)}/requests/${encodeURIComponent(requestId)}/decide`,
        { method: 'POST', body: { approve, note: note?.trim() || null }, token },
      );
    },
    cancelRequest(token: string, clanId: string, requestId: string) {
      return call<ClanJoinRequestRow>(
        `/clans/${encodeURIComponent(clanId)}/requests/${encodeURIComponent(requestId)}`,
        { method: 'DELETE', token },
      );
    },
    invites(token: string, clanId: string, status: 'pending' | 'history' = 'pending') {
      return call<{ invites: ClanInvite[] }>(
        `/clans/${encodeURIComponent(clanId)}/invites${qs({ status })}`,
        { token },
      );
    },
    invite(token: string, clanId: string, userId: string) {
      return call<ClanInvite>(`/clans/${encodeURIComponent(clanId)}/invites`, {
        method: 'POST',
        body: { user_id: userId },
        token,
      });
    },
    receivedInvites(token: string) {
      return call<{ invites: ClanInvite[] }>('/me/clan-invites', { token });
    },
    acceptInvite(token: string, inviteId: string) {
      return call<Clan>(`/clans/invites/${encodeURIComponent(inviteId)}/accept`, {
        method: 'POST',
        token,
      });
    },
    declineInvite(token: string, inviteId: string) {
      return call<ClanInvite>(`/clans/invites/${encodeURIComponent(inviteId)}/decline`, {
        method: 'POST',
        token,
      });
    },
    cancelInvite(token: string, clanId: string, inviteId: string) {
      return call<ClanInvite>(
        `/clans/${encodeURIComponent(clanId)}/invites/${encodeURIComponent(inviteId)}`,
        { method: 'DELETE', token },
      );
    },
  },

  visual: {
    catalog() {
      return call<VisualCatalog>('/catalog/visual');
    },
    me(token: string) {
      return call<VisualIdentityResponse>('/me/visual', { token });
    },
    update(token: string, identity: Omit<VisualIdentity, 'catalog_version'>) {
      return call<VisualIdentityResponse>('/me/visual', {
        method: 'PUT',
        body: identity,
        token,
      });
    },
  },

  health(token?: string) {
    return call<{ status: string }>('/ready', { token });
  },
};
