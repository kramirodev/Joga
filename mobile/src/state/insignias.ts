import type { Insignia } from '../api/types';

/**
 * Coleção de insígnias (Fase 7.1).
 *
 * O servidor é a fonte de verdade de nome, descrição, critério, arte e estado
 * (`GET /me/progress/insignias`). Este módulo só traduz o contrato para a tela:
 * não inventa conquista, progresso nem critério.
 */

/** Os três espaços do perfil, na ordem em que o servidor os numera. */
export const INSIGNIA_SLOTS = [1, 2, 3] as const;

export type InsigniaSlot = (typeof INSIGNIA_SLOTS)[number];

/** Normaliza código, nome ou `art_ref` para comparar sem acento/caixa. */
export function normalizeInsigniaKey(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * `art_ref` do servidor → chave da arte local.
 *
 * O contrato usa `insignias/<code>`; aceita também a chave pura para não
 * quebrar se o servidor mudar o prefixo. Retorna `null` quando não há chave
 * utilizável — a tela cai no fallback local sem inventar arte.
 */
export function insigniaArtKey(artRef: string | null | undefined): string | null {
  const raw = (artRef ?? '').trim();
  if (!raw) {
    return null;
  }
  // URL absoluta não é um asset empacotado no app.
  if (/^https?:\/\//i.test(raw)) {
    return null;
  }
  const segments = raw.split('/').filter(Boolean);
  const last = segments[segments.length - 1] ?? '';
  const key = normalizeInsigniaKey(last);
  return key || null;
}

/**
 * Id equipável da insígnia.
 *
 * `GET /me/progress/insignias` já entrega o `badge_id` — o mesmo id aceito por
 * `PUT /me/progress/badges/equip`. Não existe correlação por código ou nome: se
 * o servidor não mandou o id numa conquistada, o app não equipa e avisa.
 */
export function equipableBadgeId(insignia: Insignia | null | undefined): string | null {
  if (!insignia?.earned) {
    return null;
  }
  const id = (insignia.badge_id ?? '').trim();
  return id || null;
}

/** Os três espaços na ordem do perfil; `null` é espaço livre. */
export function insigniaSlots(
  insignias: readonly Insignia[] | null | undefined,
): (Insignia | null)[] {
  const list = insignias ?? [];
  return INSIGNIA_SLOTS.map((slot) => list.find((item) => item.equipped_slot === slot) ?? null);
}

/**
 * Aplica a resposta confirmada do servidor depois do `PUT .../badges/equip`:
 * o espaço alvo fica com a insígnia e quem o ocupava é liberado. Devolve a
 * mesma referência quando nada muda.
 */
export function applyEquippedSlot(
  insignias: readonly Insignia[],
  code: string,
  slot: number,
): readonly Insignia[] {
  if (!INSIGNIA_SLOTS.includes(slot as InsigniaSlot)) {
    return insignias;
  }
  if (!insignias.some((item) => item.code === code)) {
    return insignias;
  }
  return insignias.map((item) => {
    if (item.code === code) {
      return { ...item, equipped_slot: slot };
    }
    if (item.equipped_slot === slot) {
      return { ...item, equipped_slot: null };
    }
    return item;
  });
}

/**
 * Aplica o `204` de `DELETE .../badges/equip/{slot}`: o espaço fica livre e as
 * demais insígnias não mudam. Devolve a mesma referência quando nada muda.
 */
export function applyUnequippedSlot(
  insignias: readonly Insignia[],
  slot: number,
): readonly Insignia[] {
  if (!INSIGNIA_SLOTS.includes(slot as InsigniaSlot)) {
    return insignias;
  }
  if (!insignias.some((item) => item.equipped_slot === slot)) {
    return insignias;
  }
  return insignias.map((item) =>
    item.equipped_slot === slot ? { ...item, equipped_slot: null } : item,
  );
}

/** Quantas insígnias o servidor entregou como conquistadas. */
export function earnedInsigniaCount(insignias: readonly Insignia[] | null | undefined): number {
  return (insignias ?? []).filter((item) => item.earned).length;
}

/**
 * Copy de erro da ação de remover do espaço. O servidor confirma antes da UI
 * mudar; aqui só traduzimos a falha para o jogador.
 */
export function unequipBadgeErrorCopy(code: string | null | undefined, status = 0): string {
  const value = (code ?? '').toLowerCase();
  if (status === 401 || value === 'unauthorized' || value === 'token_expired') {
    return 'Sua sessão expirou. Entre de novo para remover a insígnia do perfil.';
  }
  if (status === 404 || value === 'slot_not_found') {
    return 'O servidor não reconheceu esse espaço do perfil. Atualize a coleção e tente de novo.';
  }
  if (status === 0 || value === 'network_unavailable' || value === 'request_timeout') {
    return 'Sem conexão com o servidor. A insígnia continua no espaço; tente de novo.';
  }
  if (value === 'season_not_found') {
    return 'A temporada atual não está disponível agora. Tente de novo em instantes.';
  }
  return 'Não foi possível remover a insígnia agora. Tente de novo em instantes.';
}

/**
 * Copy de erro da ação de equipar. Não expõe código técnico ao jogador e
 * termina com um próximo passo claro.
 */
export function equipBadgeErrorCopy(code: string | null | undefined, status = 0): string {
  const value = (code ?? '').toLowerCase();
  if (status === 401 || value === 'unauthorized' || value === 'token_expired') {
    return 'Sua sessão expirou. Entre de novo para equipar a insígnia.';
  }
  if (value === 'slot_invalid') {
    return 'Esse espaço não existe. Escolha um dos três espaços do perfil.';
  }
  if (value === 'badge_not_owned') {
    return 'O servidor ainda não registrou esta conquista para você. Ela só pode ser equipada depois da emissão.';
  }
  if (value === 'season_not_found') {
    return 'A temporada atual não está disponível agora. Tente de novo em instantes.';
  }
  if (status === 404 || value === 'not_found' || value === 'badge_not_found') {
    return 'A insígnia não foi encontrada no servidor. Atualize a coleção e tente de novo.';
  }
  return 'Não foi possível equipar agora. Tente de novo em instantes.';
}

/** Copy do erro de carregamento da coleção. */
export function insigniasLoadErrorCopy(code: string | null | undefined, status = 0): string {
  const value = (code ?? '').toLowerCase();
  if (status === 401 || value === 'unauthorized' || value === 'token_expired') {
    return 'Sua sessão expirou. Entre de novo para ver suas insígnias.';
  }
  return 'Não foi possível consultar suas insígnias agora.';
}
