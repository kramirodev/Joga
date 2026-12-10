/**
 * Tutorial guiado de primeira conta (Q-17, parte A).
 *
 * Módulo puro: nada de I/O aqui. A leitura/gravação fica em
 * `tutorialStorage.ts`, para o teste em Node não depender do SecureStore.
 *
 * Regras do produto:
 * - aparece uma vez por conta (chave própria, nunca do aparelho);
 * - durante o tour o app não recebe toques nem o voltar do Android;
 * - a única saída é "Pular tutorial" (ou "Concluir" no último passo);
 * - rever sempre pela Ajuda.
 */

export const TUTORIAL_VERSION = 1;
export const TUTORIAL_HOME_ROUTE = 'home';

export type TutorialStep = {
  id: string;
  route: string;
  /**
   * Âncoras em ordem de preferência. A primeira que estiver montada é medida;
   * se nenhuma existir (ou a área estiver fora da tela), o cartão aparece sem
   * furo e nunca bloqueia o passo.
   */
  anchors: readonly string[];
  title: string;
  body: string;
};

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: 'home-search',
    route: 'home',
    anchors: ['home-search'],
    title: 'Buscar partida',
    body: 'Este botão abre a busca. Se já houver partida, ele confirma sua presença.',
  },
  {
    id: 'queue-search',
    route: 'queue',
    anchors: ['queue-steps', 'queue-overview'],
    title: 'Busca em quatro etapas',
    body: 'Esportes, nível, horário e região: o progresso mostra em qual etapa você está.',
  },
  {
    id: 'queue-start',
    route: 'queue',
    anchors: ['queue-search-form', 'queue-edit', 'queue-steps'],
    title: 'Comece pelos esportes',
    body: 'Escolha um ou mais esportes e siga para nível, horário e região.',
  },
  {
    id: 'explore-lobbies',
    route: 'explore',
    anchors: ['explore-segments'],
    title: 'Lobbies',
    body: 'Lobbies abertos ficam em Explorar. Entre em um ou crie o seu.',
  },
  {
    id: 'social-chat',
    route: 'friends',
    anchors: ['social-tabs', 'social-add'],
    title: 'Conversas e amigos',
    body: 'Converse com amigos e veja solicitações nestas abas.',
  },
  {
    id: 'season-progress',
    route: 'season',
    anchors: ['season-progress'],
    title: 'Temporada',
    body: 'Sua temporada: XP, ingressos e trilha. O Passe de Elite é opcional.',
  },
  {
    id: 'wallet-balance',
    route: 'wallet',
    anchors: ['wallet-balance'],
    title: 'Ingressos',
    body: 'Ingressos são créditos do plano. Pública é grátis; privada ainda não abre no beta.',
  },
  {
    id: 'profile-card',
    route: 'profile-me',
    anchors: ['profile-card'],
    title: 'Seu cartão',
    body: 'Seu cartão reúne nível, divisão e presença. Ele cresce com você.',
  },
  {
    id: 'profile-settings',
    route: 'profile-me',
    anchors: ['profile-settings'],
    title: 'Configurações e Ajuda',
    body: 'Em Configurações, Ajuda e suporte guarda este tutorial para rever.',
  },
];

/**
 * Chave por conta. O `userId` é UUID do backend (alfabeto aceito pelo
 * SecureStore); a leitura/gravação tolerante fica em `tutorialStorage.ts`.
 */
export function tutorialSeenKey(userId: string): string {
  return `joga.tutorial.${userId}`;
}

/** Versão já vista ou `null` quando nunca concluiu/pulou. */
export function isTutorialDone(seenVersion: number | null): boolean {
  return seenVersion !== null && seenVersion >= TUTORIAL_VERSION;
}

/** Contrato mínimo do armazenamento local (SecureStore em produção). */
export type TutorialStore = {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
};

/** Leitura tolerante: chave ausente, valor inválido ou erro = nunca viu. */
export async function readTutorialSeen(
  store: TutorialStore,
  userId: string,
): Promise<number | null> {
  try {
    const raw = await store.getItemAsync(tutorialSeenKey(userId));
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Grava a versão vista; `false` quando o armazenamento não aceitou. */
export async function writeTutorialSeen(
  store: TutorialStore,
  userId: string,
  version: number = TUTORIAL_VERSION,
): Promise<boolean> {
  try {
    await store.setItemAsync(tutorialSeenKey(userId), String(version));
    return true;
  } catch {
    return false;
  }
}

export type TutorialGate = {
  ready: boolean;
  signedIn: boolean;
  hydrated: boolean;
  route: string;
  /** `undefined` = leitura da chave ainda em andamento. */
  seenVersion: number | null | undefined;
  active: boolean;
  /** Suspensão, atualização obrigatória, modal ou partida encontrada. */
  blocked: boolean;
  transitioning: boolean;
};

/**
 * Auto-início só na Home, com sessão pronta e sem nada competindo pela tela.
 * Depois de pular/concluir, `seenVersion` passa a ser a versão atual e a
 * função retorna `false` pelo resto da sessão (e das próximas).
 */
export function shouldAutoStartTutorial(gate: TutorialGate): boolean {
  if (!gate.ready || !gate.signedIn || !gate.hydrated) {
    return false;
  }
  if (gate.active || gate.blocked || gate.transitioning) {
    return false;
  }
  if (gate.route !== TUTORIAL_HOME_ROUTE) {
    return false;
  }
  if (gate.seenVersion === undefined) {
    return false;
  }
  return !isTutorialDone(gate.seenVersion);
}
