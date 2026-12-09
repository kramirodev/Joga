/**
 * Regras puras do wizard de busca (Q-27).
 *
 * Quatro etapas, um nível casual único e sincronização do perfil esportivo:
 * o backend deriva o nível da fila do perfil de cada formato, então confirmar
 * a busca grava o mesmo nível/quadra nos formatos selecionados antes do PUT.
 */

export const QUEUE_WIZARD_STEPS = 4;
export type QueueWizardStep = 1 | 2 | 3 | 4;

export const QUEUE_WIZARD_TITLES: Record<QueueWizardStep, string> = {
  1: 'Escolha os esportes',
  2: 'Ajuste os esportes',
  3: 'Horário de disponibilidade',
  4: 'Região e revisão',
};

export function clampWizardStep(value: number): QueueWizardStep {
  const rounded = Number.isFinite(value) ? Math.round(value) : 1;
  return Math.min(QUEUE_WIZARD_STEPS, Math.max(1, rounded)) as QueueWizardStep;
}

export function nextWizardStep(step: QueueWizardStep): QueueWizardStep {
  return clampWizardStep(step + 1);
}

export function previousWizardStep(step: QueueWizardStep): QueueWizardStep {
  return clampWizardStep(step - 1);
}

/** 25/50/75/100: a barra acompanha a etapa atual. */
export function wizardProgress(step: QueueWizardStep): number {
  return (step / QUEUE_WIZARD_STEPS) * 100;
}

export type QueueLevelValue = 'beginner' | 'intermediate' | 'advanced';

const LEVEL_VALUES = new Set<string>(['beginner', 'intermediate', 'advanced']);

export function isQueueLevelValue(value: unknown): value is QueueLevelValue {
  return typeof value === 'string' && LEVEL_VALUES.has(value);
}

/**
 * Um nível casual para toda a busca. Usa o primeiro valor válido (rascunho,
 * fila ativa, perfil) e cai em `intermediate` quando não há nenhum — assim o
 * passo 2 nasce preenchido e o confirmar não fica preso.
 */
export function defaultCasualLevel(
  values: readonly unknown[],
  fallback: QueueLevelValue = 'intermediate',
): QueueLevelValue {
  for (const value of values) {
    if (isQueueLevelValue(value)) {
      return value;
    }
  }
  return fallback;
}

export type SportProfileLike = {
  format_id: string;
  level: string;
  court_preference: string;
};

/**
 * Mescla a seleção da fila no perfil esportivo: mantém os outros esportes,
 * atualiza nível/quadra dos selecionados e cria o perfil dos formatos novos.
 * O resultado é o corpo de `PUT /me/sports`.
 */
export function mergeSelectedSports(
  profileSports: readonly SportProfileLike[],
  selectedFormatIds: readonly string[],
  casualLevel: QueueLevelValue,
  courtPreference = 'PUBLIC_ONLY',
): SportProfileLike[] {
  const selected = new Set(selectedFormatIds);
  const merged = profileSports.map((sport) =>
    selected.has(sport.format_id)
      ? { ...sport, level: casualLevel, court_preference: courtPreference }
      : { ...sport },
  );
  const existing = new Set(merged.map((sport) => sport.format_id));
  for (const formatId of selected) {
    if (!existing.has(formatId)) {
      merged.push({ format_id: formatId, level: casualLevel, court_preference: courtPreference });
      existing.add(formatId);
    }
  }
  return merged;
}
