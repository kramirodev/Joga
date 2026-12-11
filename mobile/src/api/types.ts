export type Challenge = {
  challenge_id: string;
  expires_at: string;
  resend_after_seconds: number;
};

export type EmailVerification = {
  challenge_id: string;
  purpose: string;
  verified_at: string;
  receipt_expires_at: string;
};

export type EmailCredential = {
  email: string;
  is_primary: boolean;
  verified_at: string | null;
  created_at: string;
};

/** Resultado do convite no cadastro; convite `pending` não credita chave. */
export type ReferralRegistrationStatus = {
  status: string;
  reason_code: string | null;
};

export type Tokens = {
  access_token: string;
  refresh_token: string;
  token_type: string;
  access_expires_at: string;
  refresh_expires_at: string;
  user: { id: string; status: string };
  /** Só o cadastro por e-mail devolve o desfecho do código de convite. */
  referral?: ReferralRegistrationStatus | null;
};

export type SportFormat = {
  id: string;
  slug: string;
  name: string;
  team_size: number;
  total_participants: number;
  play_minutes: number;
  break_minutes: number;
  duration_minutes: number;
  version: number;
};

export type Sport = { id: string; slug: string; name: string; formats: SportFormat[] };

export type UserSport = {
  format_id: string;
  sport_slug: string;
  sport_name: string;
  format_name: string;
  level: string;
  court_preference: string;
};

export type Availability = {
  weekday: number;
  start_time: string;
  end_time: string;
  timezone: string;
};

export type Region = {
  source: string;
  cep: string | null;
  city: string | null;
  state: string | null;
  radius_km: number;
  updated_at: string;
};

/**
 * `GET /geo/postal-codes/{postal_code}`: endereço resolvido pelo servidor.
 * `latitude`/`longitude` podem vir nulos; `precision = "unresolved"` avisa que
 * o CEP existe mas não serve para posicionar a fila.
 */
export type PostalCode = {
  postal_code: string;
  street: string | null;
  neighborhood: string | null;
  city: string;
  state: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  precision: string;
  source: string;
  resolved_at: string;
};

export type Profile = {
  user_id: string;
  display_name: string | null;
  /** Tag canônica do servidor, no formato `#A1B2C3D4` (ADR 0071). */
  tag: string;
  bio: string | null;
  /** Card do perfil; `null` = sem escolha, o app usa o card padrão. */
  theme_id: string | null;
  sports: UserSport[];
  availability: Availability[];
  region: Region | null;
};

export type Venue = {
  id: string;
  name: string;
  kind: string;
  city: string;
  state: string;
  cep: string | null;
  address: string | null;
  lat: number;
  lng: number;
};

export type VenuePage = { items: Venue[]; total: number; page: number; page_size: number };

export type BookableVenueCardSport = {
  sport_id: string;
  sport_name: string;
  format_id: string;
  name: string;
};

export type BookableVenue = {
  id: string;
  organization_id: string;
  name: string;
  city: string;
  state: string;
  address_line: string | null;
  latitude: number;
  longitude: number;
  timezone: string;
  covered: boolean;
  is_public?: boolean;
  /** Formatos publicados na quadra; o servidor devolve a união usada no filtro. */
  sports?: BookableVenueCardSport[];
  spaces_count: number;
  min_price_cents: number;
  /** Menor quantidade de ingressos entre as faixas ativas; `0` = pública e `null` = não configurado. */
  min_tickets: number | null;
  distance_km: number | null;
  photo_url: string | null;
};

export type BookableVenuePage = {
  venues: BookableVenue[];
  total: number;
  page: number;
  page_size: number;
};

export type BookableVenuePhoto = {
  id: string;
  caption: string | null;
  content_type: string;
  content_url: string;
};

export type BookableVenueBand = {
  id: string;
  code: string;
  label: string;
  max_price_cents: number;
};

export type BookableVenueAvailability = {
  weekday: number;
  start_time: string;
  end_time: string;
  price_cents: number;
  slot_minutes: number;
  band: BookableVenueBand | null;
};

export type BookableVenueNextSlot = {
  starts_at: string;
  ends_at: string;
  price_cents: number;
  band_code: string;
};

export type BookableVenueFormat = {
  id: string;
  slug: string;
  name: string;
  team_size: number;
  total_participants: number;
  tickets_by_band: Record<string, number>;
};

export type BookableVenueSport = {
  id: string;
  slug: string;
  name: string;
  formats: BookableVenueFormat[];
};

export type BookableVenueSpace = {
  id: string;
  name: string;
  is_covered: boolean;
  sports: BookableVenueSport[];
  availability: BookableVenueAvailability[];
  next_slots: BookableVenueNextSlot[];
};

export type BookableVenueDetail = {
  id: string;
  organization_id: string;
  name: string;
  timezone: string;
  is_public?: boolean;
  photos: BookableVenuePhoto[];
  spaces: BookableVenueSpace[];
};

export type QueueMode = 'casual' | 'ranked';

export type QueueCourtPreference = 'PUBLIC_ONLY' | 'PRIVATE_ONLY' | 'ANY';

export type QueueLevel = 'beginner' | 'intermediate' | 'advanced';

/**
 * Par explícito da seleção da fila (contrato 0057).
 *
 * `level` só existe em `mode="casual"`; em ranqueada o campo é omitido porque o
 * pareamento usa MMR/divisão. `undefined` nunca vira `null` no JSON.
 */
export type QueueSelectionItem = {
  format_id: string;
  mode: QueueMode;
  level?: QueueLevel;
  /**
   * Preferência de quadra **do par** (ADR 0067). O app envia em todos os itens;
   * o global abaixo é apenas compatibilidade de leitura.
   */
  court_preference?: QueueCourtPreference;
};

export type QueueLobby = {
  id: string;
  mode: string;
  court_preference: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  duration_minutes: number;
};

export type QueueEntry = {
  id: string;
  format_id: string;
  mode: string;
  court_preference: string;
  level: string;
  status: string;
  radius_km: number;
  created_at: string;
  expires_at: string;
  lobby: QueueLobby | null;
};

/**
 * Contrato 0057: `entries` traz todas as entradas `waiting`, `matched` lista as
 * partidas encontradas com lobby `scheduled` e `entry` é o campo legado (última
 * `waiting` ou `matched`) mantido para compatibilidade. A UI lê `matched`; o
 * campo `entry` só entra quando o servidor antigo não devolve a lista.
 */
export type QueueStateResponse = {
  entry: QueueEntry | null;
  entries: QueueEntry[];
  matched?: QueueEntry[];
};

export type QueueSelectionPayload = {
  /** Lista exata de entradas; substitui o antigo `formats × modes`. */
  selections: QueueSelectionItem[];
  /**
   * @deprecated Legado para clientes antigos. O app envia a quadra em cada item
   * de `selections[]` e não preenche este campo.
   */
  court_preference?: QueueCourtPreference | null;
};

export type MatchParticipant = {
  user_id: string;
  display_name: string | null;
  tag?: string | null;
  team: number;
  level: string;
  status: string;
  is_substitute: boolean;
  confirmed_at: string | null;
  checked_in_at: string | null;
  avatar_url?: string | null;
};

export type MatchSummary = {
  id: string;
  /** Lobby de matchmaking; nulo quando a partida nasceu de um lobby fechado. */
  lobby_id: string | null;
  /** Vínculo da partida casual criada por lobby fechado; exclusivo com `lobby_id`. */
  closed_lobby_id: string | null;
  state: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  confirmation_deadline: string;
  check_in_opens_at: string;
  check_in_deadline: string;
  substitution_deadline: string;
  cancelled_reason: string | null;
  my_status: string;
  participants: MatchParticipant[] | null;
};

export type MyRating = {
  format_id: string;
  algorithm_version: string;
  division: string;
  provisional: boolean;
  placement_matches_remaining: number;
  progress: number | null;
  next_division: string | null;
  position: number | null;
  matches_played: number;
  last_rated_at: string | null;
  /** OP da temporada; leitura pública nunca inclui MMR, RD ou volatilidade. */
  op: number;
  /** Elo canônico do servidor; nulo durante a colocação. */
  elo: string | null;
  /** 1 = I, 2 = II, 3 = III, 4 = IV; nulo na colocação e em Lenda. */
  subdivision: number | null;
  in_placement: boolean;
  placement_matches_played: number;
  in_legend: boolean;
  placed_at: string | null;
};

export type RankingEntry = {
  position: number;
  user_id: string;
  display_name: string | null;
  division: string;
  matches_played: number;
  avatar_url?: string | null;
  /** `progress` 0..1 dentro da divisão, quando o backend expõe. */
  progress?: number | null;
  /**
   * Leitura por OP da temporada (ADR 0092 §2.11). `op=0` e `elo=null` é a
   * leitura legada: jogador sem estado de OP, exibido pela `division` do MMR.
   */
  op: number;
  /** Elo canônico do servidor; nulo na leitura legada. */
  elo: string | null;
  /** 1 = I, 2 = II, 3 = III, 4 = IV; nulo em Lenda e na leitura legada. */
  subdivision: number | null;
  in_legend: boolean;
};

export type Ranking = {
  format_id: string;
  algorithm_version: string;
  placement_matches: number;
  total: number;
  limit: number;
  offset: number;
  entries: RankingEntry[];
};

export type SeasonView = { code: string; starts_at: string; ends_at: string };

export type Progress = {
  season: SeasonView;
  xp_total: number;
  level: number;
  tier: string;
  next_level_xp: number | null;
  streak: { current: number; best: number };
};

export type TrackLevel = {
  level: number;
  xp_required: number;
  item_code: string | null;
  item_name: string | null;
  free_tickets: number;
  track: string;
  claimed: boolean;
  available: boolean;
};

export type Track = {
  season: SeasonView;
  xp_total: number;
  level: number;
  has_pass: boolean;
  levels: TrackLevel[];
};

export type Badge = {
  badge_id: string;
  code: string;
  name: string;
  kind: string;
  equipped_slot: number | null;
  awarded_at: string;
};

/**
 * Item do catálogo `GET /me/progress/insignias` (docs/product/ELOS_E_INSIGNIAS.md).
 *
 * A coleção vem completa e na ordem do produto, inclusive as bloqueadas.
 * `earned` é o único estado que o contrato expõe — não existe progresso
 * parcial nem motivo de bloqueio além de `criteria`.
 */
export type Insignia = {
  code: string;
  name: string;
  description: string;
  criteria: string;
  /** Caminho da arte no servidor (`insignias/<code>`); o app usa o asset local. */
  art_ref: string;
  earned: boolean;
  season_code: string | null;
  equipped_slot: number | null;
  awarded_at: string | null;
  /**
   * Id equipável do badge, o mesmo aceito por `PUT /me/progress/badges/equip`.
   * `null` quando o servidor não tem o id (bloqueada ou ainda não emitida).
   */
  badge_id: string | null;
};

export type Mission = {
  code: string;
  progress: number;
  target: number;
  xp_reward: number;
  completed: boolean;
};

export type Wallet = {
  balance: number;
  source: string;
  lots: TicketLot[];
  entries: {
    id: string;
    amount: number;
    source: string;
    ref_type: string | null;
    ref_id: string | null;
    created_at: string;
  }[];
};

export type TicketLot = {
  id: string;
  source: string;
  original_amount: number;
  remaining: number;
  period: string | null;
  expires_at: string | null;
  ref_type: string | null;
  ref_id: string | null;
};

export type PurchasePayment = {
  provider: string | null;
  provider_status: string | null;
  status_detail: string | null;
  external_reference: string | null;
  amount_cents: number | null;
  qr_code: string | null;
  qr_code_base64: string | null;
  ticket_url: string | null;
  expires_at: string | null;
  paid: boolean;
};

/** Catálogo da assinatura (ADR 0070). O cliente só envia `plan_code`. */
export type PassPlan = {
  code: string;
  label: string;
  months: number;
  tickets_per_month: number;
  unit_price_cents: number;
  monthly_cents: number;
  cycle_total_cents: number;
  installments: number;
  catalog_version: number;
  /** Espelho de `monthly_cents` mantido pelo backend para compatibilidade. */
  price_per_month_cents: number;
};

export type PassDelivery = {
  month_index: number;
  tickets: number;
  period: string;
  starts_at: string;
  ends_at: string;
  status: string;
  delivered_at: string | null;
  closed_at: string | null;
};

export type PassCurrentCycle = {
  period: string;
  starts_at: string;
  ends_at: string;
  tickets_granted: number;
  tickets_used: number;
  tickets_remaining: number;
  expires_at: string | null;
};

export type PassSubscription = {
  id: string;
  plan_code: string;
  plan_label: string;
  tickets_per_month: number;
  amount_cents: number;
  cycle_months: number;
  unit_price_cents: number;
  installments: number;
  status: string;
  starts_at: string | null;
  ends_at: string | null;
  paid_at: string | null;
  refund_window_ends_at: string | null;
  created_at: string;
  deliveries: PassDelivery[];
  cycles: PassDelivery[];
  current_cycle: PassCurrentCycle | null;
  next_delivery_at: string | null;
  payment: PurchasePayment | null;
};

/** Comprovante interno da compra; não é documento fiscal. */
export type PassReceipt = {
  receipt_id: string;
  subscription_id: string;
  document_type: string;
  fiscal_document: null;
  status: string;
  issued_at: string;
  plan_code: string;
  plan_label: string;
  cycle_months: number;
  tickets_per_month: number;
  unit_price_cents: number;
  monthly_cents: number;
  cycle_total_cents: number;
  amount_cents: number;
  currency: string;
  provider: string | null;
  payment_status: string | null;
  paid_at: string;
};

/** Catálogo mensal 20/40/70 e passe de temporada (ADR 0079). */
export type CatalogPlan = {
  code: string;
  label: string;
  tickets_per_month: number;
  months: number;
  pix_cents: number;
  card_1x_cents: number;
  entitlements: string[];
};

export type CatalogSeasonPassProduct = {
  code: string;
  label: string;
  months: number;
  tickets_included: number;
  pix_cents: number;
  card_1x_cents: number;
  card_3x_cents: number;
  card_3x_installments_cents: number[];
  entitlements: string[];
};

export type CatalogPaymentMethods = {
  pix: { installments: number[] };
  card: { subscription: number[]; season_pass: number[] };
};

export type CatalogPaymentPix = {
  qr_code: string | null;
  copy_paste: string | null;
  expires_at: string | null;
};

export type CatalogPayment = {
  status: string;
  amount_cents: number;
  pix: CatalogPaymentPix | null;
  checkout_url: string | null;
};

export type CatalogCycle = {
  month_index: number;
  tickets: number;
  period: string;
  starts_at: string;
  ends_at: string;
  status: string;
  delivered_at: string | null;
};

export type CatalogSubscription = {
  id: string;
  plan_code: string;
  plan_label: string;
  status: string;
  tickets_per_month: number;
  amount_cents: number;
  payment_method: string;
  installments: number;
  starts_at: string | null;
  ends_at: string | null;
  paid_at: string | null;
  cycles?: CatalogCycle[];
};

export type CatalogSeasonPass = {
  id: string;
  status: string;
  tickets_included: number;
  tickets_granted: number;
  tickets_redeemed: number;
  amount_cents: number;
  payment_method: string;
  installments: number;
  starts_at: string | null;
  ends_at: string | null;
  paid_at: string | null;
};

export type BillingCatalog = {
  catalog_version: number;
  plans: CatalogPlan[];
  season_pass: CatalogSeasonPassProduct | null;
  payment_methods: CatalogPaymentMethods;
  refund_enabled: boolean;
  current_subscription: CatalogSubscription | null;
  current_season_pass: CatalogSeasonPass | null;
};

export type CatalogSubscriptionPurchase = {
  subscription: CatalogSubscription;
  payment: CatalogPayment | null;
};

export type CatalogSeasonPassPurchase = {
  season_pass: CatalogSeasonPass;
  payment: CatalogPayment | null;
};

/** Origem do benefício do Passe de Elite, decidida pelo servidor. */
export type SeasonPassSource = 'subscription' | 'season_pass';

/** Oferta do Passe de Elite; preço, parcelas e inclusos vêm do servidor. */
export type SeasonPassOffer = {
  product_code: string;
  label: string;
  months: number;
  tickets_included: number;
  pix_cents: number;
  card_1x_cents: number;
  card_3x_cents: number;
  card_3x_installments_cents: number[];
};

/**
 * `GET /me/season-pass`: o servidor é a única autoridade sobre o benefício.
 * O app nunca infere `active` a partir de assinatura ou de outra rota.
 */
export type SeasonPassState = {
  active: boolean;
  source: SeasonPassSource | null;
  status: string;
  expires_at: string | null;
  season_pass_id: string | null;
  benefits: string[];
  purchase_available: boolean;
  offer: SeasonPassOffer | null;
};

/**
 * Resposta de `GET /{id}` e `POST /{id}/sync`: o contrato fixa o produto; o
 * pagamento pode vir junto ou ficar de fora. O app normaliza os dois formatos.
 */
export type CatalogSubscriptionDetail =
  CatalogSubscription | { subscription: CatalogSubscription; payment?: CatalogPayment };

export type CatalogSeasonPassDetail =
  CatalogSeasonPass | { season_pass: CatalogSeasonPass; payment?: CatalogPayment };

/** Reembolso calculado pelo serviço; o app nunca calcula o valor localmente. */
export type CatalogRefund = {
  status: string;
  refunded_at: string | null;
  gross_cents: number;
  fee_cents: number;
  deduction_cents: number;
  net_cents: number;
};

/**
 * Cotação sem side effects. `refund_enabled` e `eligible` são a autoridade
 * para mostrar ou esconder o pedido; o app só formata os valores.
 */
export type CatalogRefundQuote = {
  status: 'quoted' | 'processed' | 'pending' | 'failed';
  eligible: boolean;
  refund_enabled: boolean;
  gross_cents: number;
  fee_cents: number;
  deduction_cents: number;
  net_cents: number;
  unavailable_reason: string | null;
  window_ends_at: string | null;
};

/** Recibo interno; o contrato não fixa todos os campos, então só mostramos os presentes. */
export type CatalogReceipt = {
  receipt_id?: string | null;
  status?: string | null;
  product?: string | null;
  product_label?: string | null;
  product_code?: string | null;
  plan_code?: string | null;
  plan_label?: string | null;
  payment_method?: string | null;
  installments?: number | null;
  amount_cents?: number | null;
  unit_amount_cents?: number | null;
  tickets?: number | null;
  provider?: string | null;
  paid_at?: string | null;
  issued_at?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  tickets_per_month?: number | null;
  tickets_included?: number | null;
  tickets_granted?: number | null;
  tickets_redeemed?: number | null;
  gross_cents?: number | null;
  fee_cents?: number | null;
  net_cents?: number | null;
  description?: string | null;
};

export type Band = {
  id: string;
  code: string;
  label: string;
  max_price_cents: number;
  version: number;
};

export type Stats = {
  totals: {
    matches: number;
    wins: number;
    draws: number;
    losses: number;
    presence_rate: number | null;
    streak_current: number;
    streak_best: number;
  };
  by_format: { format_id: string; name: string; matches: number; wins: number }[];
  has_pass: boolean;
};

export type CourtHistory = {
  space_id: string;
  name: string;
  matches: number;
  wins: number;
  last_played_at: string;
};

export type Passport = {
  totals: Stats['totals'];
  seasons_played: number;
  badges: number;
  courts: number;
};

export type Network = {
  updated_on: string;
  window_days: number;
  min_sample: number;
  sample_size: number;
  has_pass: boolean;
  peak_band: string | null;
  own_hours: string[];
  venues: { space_id: string; name: string; matches: number; level: string }[];
  cells: { space_id: string; space_name: string; band: string; matches: number; level: string }[];
};

/** Janelas aceitas pelo contrato de `/network/summary`. */
export type NetworkWindowDays = 7 | 30;

export type NetworkBestSlot = {
  band: string;
  bookings: number;
  free_seats: number;
};

export type NetworkCourt = {
  court_id: string;
  name: string;
  city: string | null;
  state: string | null;
  matches: number;
  lobbies: number;
  best_slots: NetworkBestSlot[];
};

export type NetworkMovementPoint = {
  date: string;
  matches: number;
  lobbies: number;
};

export type NetworkDensityCell = {
  court_id: string;
  court_name: string;
  city: string | null;
  state: string | null;
  band: string;
  matches: number;
  level: string;
};

export type NetworkStrongestCourt = {
  court_id: string;
  name: string;
  city: string | null;
  state: string | null;
  matches: number;
  level: string;
};

export type NetworkOccupancy = {
  court_id: string;
  name: string;
  bookings: number;
  seats: number;
  filled_seats: number;
  occupancy_rate: number;
};

/**
 * Bloco pago do resumo. `null` é ausência de liberação, nunca zero: só leia as
 * listas quando `available` for `true`.
 */
export type NetworkPassOnly = {
  available: boolean;
  reason: string | null;
  density: NetworkDensityCell[] | null;
  strongest_courts: NetworkStrongestCourt[] | null;
  occupancy: NetworkOccupancy[] | null;
};

export type NetworkSummary = {
  generated_at: string;
  updated_on: string;
  window_days: number;
  region: string | null;
  sample_size: number;
  minimum_sample: number;
  available: boolean;
  reason: string | null;
  courts: NetworkCourt[];
  movement: NetworkMovementPoint[];
  pass_only: NetworkPassOnly;
};

export type BookingParticipant = {
  id: string;
  user_id: string;
  seat: number;
  active: boolean;
  contribution_cents: number;
  space_charge_cents: number;
  fee_charge_cents: number;
  funding_source: string | null;
  payment_status: string;
  settled_with: string | null;
  tickets_consumed: number;
  confirmed_at: string | null;
  declined_at: string | null;
  replaced_by_user_id: string | null;
  presence_status: string;
  presence_method: string | null;
  presence_confirmed_at: string | null;
};

export type Presence = {
  user_id: string;
  seat: number;
  active: boolean;
  pre_checked_in_at: string | null;
  status: string;
  method: string | null;
  confirmed_at: string | null;
  distance_m: number | null;
  accuracy_m: number | null;
};

export type BookingTimer = {
  timer_type: string;
  status: string;
  started_at: string;
  deadline_at: string;
  ended_at: string | null;
};

export type BookingPayment = {
  id: string;
  participant_id: string;
  version: number;
  amount_cents: number;
  status: string;
  provider: string | null;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  provider_status: string | null;
  status_detail: string | null;
  external_reference: string | null;
  qr_code: string | null;
  qr_code_base64: string | null;
  ticket_url: string | null;
  expires_at: string | null;
  last_synced_at: string | null;
  paid_at: string | null;
};

export type Booking = {
  id: string;
  lobby_id: string;
  organization_id: string;
  organization_venue_id: string;
  organization_venue_name: string;
  venue_space_id: string;
  venue_space_name: string;
  format_id: string | null;
  format_name: string | null;
  band_code: string | null;
  band_label: string | null;
  tickets_per_seat: number | null;
  status: string;
  starts_at: string;
  ends_at: string;
  price_cents: number;
  venue_price_cents: number;
  fee_cents: number;
  fee_percent_applied: number;
  total_cents: number;
  pricing_version: string;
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
  timezone: string | null;
  participants: BookingParticipant[];
  timers: BookingTimer[];
  hold: {
    id: string;
    space_id: string;
    starts_at: string;
    ends_at: string;
    status: string;
    released_at: string | null;
  } | null;
  payments: BookingPayment[];
};

export type ResultView = {
  match_id: string;
  state: string;
  round: number | null;
  round_status: string | null;
  opens_at: string | null;
  deadline: string | null;
  eligible_count: number | null;
  quorum: number | null;
  valid_votes: number | null;
  can_vote: boolean;
  my_vote: { outcome: string; submitted_at: string } | null;
  aggregate_visible: boolean;
  aggregate: {
    valid_votes: number;
    counts: Record<string, number>;
    leaders: string[];
    evaluated: string | null;
    divergent: number | null;
    divergence_ratio: number | null;
  } | null;
  captain_confirmations_visible: boolean;
  final_result: string | null;
  dispute_id: string | null;
  review: { pending: boolean; reason: string } | null;
};

export type ChatMessage = {
  id: string;
  lobby_id: string;
  sender_id: string;
  body: string;
  created_at: string;
  sender_avatar_url?: string | null;
};

/** Mensagem do chat 1:1 entre amigos aceitos (`/me/friend-chats`). */
export type FriendChatMessage = {
  id: string;
  chat_id: string;
  sender_id: string;
  body: string;
  created_at: string;
};

/**
 * Conversa na lista de Social, do ponto de vista de quem consulta. O backend já
 * devolve apenas `friend_name`/`friend_tag` públicos e o último corpo visível.
 */
export type FriendChatSummary = {
  chat_id: string;
  friend_id: string;
  friend_name: string | null;
  friend_tag: string;
  last_message: FriendChatMessage | null;
  unread_count: number;
};

/** Página de mensagens em ordem cronológica; `next_cursor` carrega a mais antiga. */
export type FriendChatMessagesPage = {
  messages: FriendChatMessage[];
  next_cursor: string | null;
};

export type Friend = {
  user_id: string;
  display_name: string | null;
  tag: string;
  /** Presença do backend novo; ausente = offline. */
  online?: boolean;
  avatar_url?: string | null;
};

/** Metadados do avatar atual; foto enviada ou ausência de foto. */
export type AvatarMetadata = {
  source: string | null;
  avatar_url: string | null;
  width: number | null;
  height: number | null;
  size_bytes: number | null;
  updated_at: string | null;
};

/** Arquivo local escolhido no aparelho, no formato do multipart do React Native. */
export type AvatarUploadFile = {
  uri: string;
  name: string;
  type: string;
};

/** Resposta de `POST /me/avatar`; a URL é a rota autenticada de conteúdo. */
export type AvatarUploadResult = {
  source: 'upload';
  avatar_url: string;
  width: number;
  height: number;
  size_bytes: number;
};

/** Relação de amizade devolvida pela busca de jogador. */
export type PlayerRelation = 'friend' | 'incoming_request' | 'outgoing_request' | 'none';

export type PlayerSearchResult = {
  user_id: string;
  display_name: string | null;
  tag: string;
  relation: PlayerRelation;
};

/** Clã ativo exibido no perfil público. */
export type PublicClan = {
  id: string;
  name: string;
  tag: string;
};

export type PublicCardBadge = {
  code: string;
  name: string;
  kind: string;
};

/**
 * Snapshot do cartão que o dono vê, para o perfil público renderizar o mesmo
 * `ProfileCard`. Campos ausentes (`null`) não são preenchidos com valores
 * inventados no app; o cartão mostra `—` e a falta é tratada como contrato
 * incompleto do backend.
 */
export type PublicPlayerCard = {
  theme_id: string | null;
  /** Chaves de identidade do dono; aceita resposta parcial como `/me/visual`. */
  visual: Partial<VisualIdentity> | null;
  tier: string | null;
  level: number | null;
  qualifier: string | null;
  season_label: string | null;
  /** `progress` 0..1 dentro da divisão, quando o backend expõe. */
  progress?: number | null;
  /** Número exibido no bloco de recorde do cartão (hoje, total de partidas). */
  record: number | null;
  /** Sequência atual de vitórias (`/me/progress.streak.current`). */
  win_streak: number | null;
  /** Insígnias equipadas, na ordem dos quadros do cartão. */
  badges: PublicCardBadge[];
};

/**
 * Perfil público mínimo de `GET /users/{id}`: nome, tag, relação, clã ativo e,
 * quando o backend expõe, o snapshot do cartão. A rota não devolve e-mail,
 * telefone, CPF, localização nem MMR bruto.
 */
export type PublicPlayer = {
  user_id: string;
  display_name: string | null;
  tag: string;
  relation: PlayerRelation;
  clan: PublicClan | null;
  avatar_url?: string | null;
  /** Opcional até o backend publicar o snapshot; ausente = cartão incompleto. */
  card?: PublicPlayerCard | null;
};

export type FriendRequest = {
  id: string;
  counterpart_id: string;
  counterpart_name: string | null;
  counterpart_tag: string;
  counterpart_avatar_url?: string | null;
  direction: 'incoming' | 'outgoing';
  status: string;
  created_at: string;
  responded_at: string | null;
};

export type LobbyInvite = {
  id: string;
  lobby_id: string;
  inviter_id: string;
  invitee_id: string;
  status: string;
  created_at: string;
  expires_at: string;
  responded_at: string | null;
};

export type Notification = {
  id: string;
  kind: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  created_at: string;
  read_at: string | null;
};

export type ModerationReport = {
  id: string;
  category: string;
  status: string;
  created_at: string;
  reviewed_at: string | null;
  decision_reason: string | null;
};

export type ModerationAction = {
  id: string;
  action_type: string;
  status: string;
  starts_at: string;
  ends_at: string | null;
  reason: string;
  created_at: string;
  revoked_at: string | null;
};

export type ModerationAppeal = {
  id: string;
  action_id: string;
  status: string;
  reason: string;
  created_at: string;
  decided_at: string | null;
  decision_reason: string | null;
};

/** Status do pedido do próprio jogador para entrar em um clã. */
export type ClanMyRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** Pedido do próprio jogador embutido no clã (lista, detalhe e `/me/clan`). */
export type ClanMyRequest = {
  id: string;
  status: ClanMyRequestStatus;
  message: string | null;
  created_at: string;
  decision_note: string | null;
};

export type Clan = {
  id: string;
  name: string;
  tag: string;
  description: string | null;
  join_policy: string;
  members: number;
  max_members: number;
  trophies: number;
  my_role: string | null;
  is_member: boolean;
  my_request: ClanMyRequest | null;
};

/** Política de entrada aceita na edição do clã. */
export type ClanJoinPolicy = 'open' | 'approval' | 'closed';

/**
 * Corpo do `PATCH /clans/{id}`. A tag **nunca** entra aqui: ela é imutável e o
 * tipo existe justamente para impedir que uma tela futura a envie.
 */
export type ClanUpdate = {
  name?: string;
  description?: string | null;
  join_policy?: ClanJoinPolicy;
};

export type ClanInvite = {
  id: string;
  clan_id: string;
  clan_name: string;
  clan_tag: string;
  inviter_id: string;
  inviter_display_name: string | null;
  inviter_tag: string;
  invitee_id: string;
  invitee_display_name: string | null;
  invitee_tag: string;
  status: string;
  created_at: string;
  expires_at: string;
  answered_at: string | null;
};

/** Pedido do jogador para entrar em um clã, com o clã de destino. */
export type MyClanRequest = {
  id: string;
  clan_id: string;
  clan_name: string;
  clan_tag: string;
  status: ClanMyRequestStatus;
  message: string | null;
  decision_note: string | null;
  created_at: string;
  decided_at: string | null;
};

/** Fila do dono/admin: pedido de outro jogador para entrar no clã. */
export type ClanJoinRequestRow = {
  id: string;
  user_id: string;
  display_name: string | null;
  tag: string;
  status: ClanMyRequestStatus;
  message: string | null;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decision_note: string | null;
};

/** Resposta de `POST /clans/{id}/join`: entrou direto ou ficou na fila. */
export type ClanJoinResult = { status: 'joined' } | { status: 'pending'; request: ClanMyRequest };

export type ClanMember = {
  user_id: string;
  display_name: string | null;
  tag: string;
  role: string;
  joined_at: string;
  avatar_url?: string | null;
};

export type ClanMessage = {
  id: string;
  sender_id: string;
  display_name: string | null;
  body: string;
  hidden: boolean;
  created_at: string;
  sender_avatar_url?: string | null;
  avatar_url?: string | null;
};

export type ClanRanking = {
  season_code: string | null;
  format_id: string | null;
  entries: { clan_id: string; name: string; tag: string; trophies: number; position: number }[];
};

export type LobbyKeyLedgerEntry = {
  id?: string;
  kind?: string;
  reason?: string;
  label?: string;
  description?: string;
  occurred_at?: string;
  created_at?: string;
  amount?: number;
  delta?: number;
};

export type LobbyKey = {
  id: string;
  source: string;
  status: string;
  season_id?: string | null;
  lobby_id?: string | null;
  granted_at: string;
  consumed_at?: string | null;
  expires_at: string;
};

export type LobbyKeyEvent = {
  id: string;
  key_id: string;
  kind: 'granted' | 'held' | 'consumed' | 'released' | 'expired' | string;
  lobby_id?: string | null;
  created_at: string;
  metadata: Record<string, unknown>;
};

/**
 * `GET /me/lobby-keys` (backend #147): saldo + chaves + extrato append-only.
 * Campos legados são aceitos apenas como leitura defensiva.
 */
export type LobbyKeys = {
  balance?: number;
  keys?: LobbyKey[];
  events?: LobbyKeyEvent[];
  available?: number;
  ledger?: LobbyKeyLedgerEntry[];
  history?: LobbyKeyLedgerEntry[];
  entries?: LobbyKeyLedgerEntry[];
  expires_at?: string | null;
  active_lobby?: { id?: string; lobby_id?: string; name?: string } | null;
};

/**
 * `GET /me/referral` (contrato de 08/12/2026): só o código, os convidados e as
 * chaves do próprio jogador. O app nunca calcula crédito nem quota localmente.
 */
export type ReferralQuotaBucket = {
  used: number;
  limit: number;
};

export type ReferralOverview = {
  code: string;
  expires_at: string;
  invitees: {
    pending: number;
    qualified: number;
    rejected: number;
    expired: number;
  };
  keys_credited: number;
  quota: {
    month: ReferralQuotaBucket;
    season: ReferralQuotaBucket;
  };
};

export type HonorResult = { honors?: number };

export type ClosedLobbyCreatePayload = {
  format_id: string;
  court_type: 'PUBLIC' | 'PRIVATE';
  payment_split?: 'OWNER_100' | 'OWNER_50' | 'ALL';
  level?: 'beginner' | 'intermediate' | 'advanced';
  scheduled_start_at: string;
  duration_minutes?: number;
  queue_join_mode: 'CLOSED' | 'AUTO' | 'APPROVAL';
};

export type ClosedLobbyPerson = {
  user_id: string;
  display_name: string | null;
  tag: string;
  avatar_url: string | null;
};

export type ClosedLobbySport = {
  id: string;
  slug: string;
  name: string;
};

export type ClosedLobbyFormat = {
  id: string;
  slug: string;
  name: string;
  team_size: number;
  total_participants: number;
};

export type ClosedLobbyStatus =
  'OPEN' | 'FULL' | 'COURT_PENDING' | 'CONFIRMED' | 'CANCELLED' | string;

export type ClosedLobbyQueueJoinMode = 'CLOSED' | 'AUTO' | 'APPROVAL' | string;

export type ClosedLobbySummary = {
  id: string;
  type: 'closed';
  court_type: 'PUBLIC' | 'PRIVATE' | string;
  payment_split: 'OWNER_100' | 'OWNER_50' | 'ALL' | string;
  status: ClosedLobbyStatus;
  queue_join_mode: ClosedLobbyQueueJoinMode;
  level: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  duration_minutes: number;
  min_players: number;
  max_players: number;
  participant_count: number;
  spots_left: number;
  tickets_required_min: number | null;
  sport: ClosedLobbySport;
  format: ClosedLobbyFormat;
  owner: ClosedLobbyPerson;
};

export type ClosedLobbyDetail = ClosedLobbySummary & {
  participants: ClosedLobbyPerson[];
  viewer: { is_owner: boolean; is_member: boolean };
  tickets_balance: number;
};

export type ClosedLobbyList = {
  items: ClosedLobbySummary[];
  total: number;
  limit: number;
  offset: number;
};

export type ClosedLobbyListQuery = {
  sport_id?: string;
  format_id?: string;
  court_type?: 'PUBLIC' | 'PRIVATE';
  level?: 'beginner' | 'intermediate' | 'advanced';
  queue_join_mode?: 'CLOSED' | 'AUTO' | 'APPROVAL';
  starts_after?: string;
  starts_before?: string;
  limit?: number;
  offset?: number;
};

/** Resposta de `/matchmaking/lobby-suggestions`: resumo + estado do jogador. */
export type ClosedLobbySuggestion = ClosedLobbySummary & {
  is_member: boolean;
  has_pending_request: boolean;
  can_auto_join: boolean;
  can_request_join: boolean;
};

export type ClosedLobbyJoinRequest = {
  id: string;
  lobby_id: string;
  user_id: string;
  status: 'PENDING' | 'APPROVED' | 'DECLINED' | 'CANCELLED' | string;
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  person: ClosedLobbyPerson;
};

export type Substitute = {
  id: string;
  lobby_id: string;
  user_id: string;
  status: string;
  position: number;
  called_at: string | null;
  confirmed_at: string | null;
  played_at: string | null;
  created_at: string;
};

export type Device = {
  id: string;
  name: string | null;
  platform: string;
  last_seen_at: string | null;
  revoked_at: string | null;
};

export type Passkey = {
  credential_id: string;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
};

export type PasskeyOptions = {
  challenge_id: string;
  public_key: Record<string, unknown>;
  expires_at: string;
};

export type CpfStatus = {
  cpf_present: boolean;
  cpf_masked: string | null;
};

export type VisualKind = 'icon' | 'frame' | 'accent' | 'entry' | 'emote' | 'badge';

export type VisualUnlockState = 'free' | 'xp' | 'pass';

export type VisualItem = {
  key: string;
  kind: VisualKind;
  name: string;
  asset_ref: string;
  unlock_state: VisualUnlockState;
  /** O backend devolve apenas itens ativos, então o campo é opcional. */
  active?: boolean;
  season?: string | null;
};

export type VisualCatalog = {
  /** Contrato conceitual (`version`); o backend atual usa `catalog_version`. */
  version?: string;
  catalog_version?: string | number;
  items: VisualItem[];
};

export type VisualIdentity = {
  icon_key: string;
  frame_key: string;
  accent_key: string;
  entry_key: string;
  emote_key: string;
  badge_key: string;
  catalog_version: string | number;
};

/** Resposta do backend: chaves podem vir nulas antes da primeira escolha. */
export type VisualIdentityResponse = {
  user_id?: string;
  icon_key: string | null;
  frame_key: string | null;
  accent_key: string | null;
  entry_key: string | null;
  emote_key: string | null;
  badge_key: string | null;
  catalog_version: string | number;
};

export type TermsVersion = {
  id: string;
  version: string;
  content: string;
  published_at: string;
  terms_hash: string;
};

export type TermsAcceptance = {
  id: string;
  terms_version_id: string;
  version: string;
  context: string;
  accepted_at: string;
  terms_hash: string;
};

/**
 * `GET /me/bootstrap` (schema_version=1): snapshot da home em um round trip.
 * Cada bloco tem `available`/`error`/`data`; um bloco indisponível não derruba
 * os demais e o cliente mantém o estado anterior daquele recurso.
 */
export type BootstrapBlock<T> = {
  available: boolean;
  error: string | null;
  data: T | null;
};

/** Resumo da carteira; extrato e lotes completos continuam em `/me/tickets`. */
export type BootstrapWalletSummary = {
  balance: number;
  source: string;
  active_lots: number;
  next_expiry_at: string | null;
};

export type BootstrapLobbyKeySummary = { balance: number };

/** Insígnia equipada exposta pelo progresso do bootstrap (sem `awarded_at`). */
export type BootstrapEquippedBadge = {
  badge_id: string;
  code: string;
  name: string;
  kind: string;
  slot: number;
};

export type BootstrapProgressSummary = {
  season: SeasonView;
  xp_total: number;
  level: number;
  tier: string;
  next_level_xp: number | null;
  streak: { current: number; best: number };
  equipped_badges: BootstrapEquippedBadge[];
};

export type BootstrapSeasonPassSummary = {
  active: boolean;
  source: SeasonPassSource | null;
  status: string;
  expires_at: string | null;
  season_pass_id: string | null;
  purchase_available: boolean;
};

export type BootstrapQueueState = 'idle' | 'waiting' | 'matched';

export type BootstrapQueueSummary = {
  state: BootstrapQueueState;
  waiting_count: number;
  matched_count: number;
  current_match: QueueEntry | null;
};

export type BootstrapNotificationSummary = { unread_count: number };

/** Bloco de privacidade: o atalho e/ou `data` decidem se a conta pode ser apagada. */
export type BootstrapPrivacySummary = { can_delete_account: boolean | null };

export type BootstrapPrivacyBlock = BootstrapBlock<BootstrapPrivacySummary> & {
  /** Atalho do contrato; quando booleano, vence o `data`. */
  can_delete_account?: boolean | null;
};

export type BootstrapView = {
  schema_version: 1;
  generated_at: string;
  partial: boolean;
  profile: BootstrapBlock<Profile>;
  wallet: BootstrapBlock<BootstrapWalletSummary>;
  lobby_keys: BootstrapBlock<BootstrapLobbyKeySummary>;
  progress: BootstrapBlock<BootstrapProgressSummary>;
  season_pass: BootstrapBlock<BootstrapSeasonPassSummary>;
  queue: BootstrapBlock<BootstrapQueueSummary>;
  notifications: BootstrapBlock<BootstrapNotificationSummary>;
  /** Opcional: backend antigo não manda; ausente = não restrito. */
  privacy?: BootstrapPrivacyBlock | null;
};
