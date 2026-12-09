/**
 * Regras puras da tela de privacidade (Q-18): confirmação de exclusão, leitura
 * do bloco do bootstrap e resumo da exportação.
 *
 * O resumo usa só chaves e contagens do JSON; nunca valores. Assim a tela pode
 * mostrar o que veio sem repetir e-mail, telefone, bio ou qualquer dado pessoal
 * em texto.
 */

export const DELETE_CONFIRMATION = 'APAGAR';

export type PrivacyState = { can_delete_account?: boolean | null } | null | undefined;

/**
 * Ausente/desconhecido = pode apagar. A restrição real vem do backend; esconder
 * o direito por falta do bloco (backend antigo) seria pior.
 */
export function canDeleteAccount(privacy: PrivacyState): boolean {
  return privacy?.can_delete_account !== false;
}

/** Só a palavra exata: sem caixa alta automática, espaço extra ou sinônimo. */
export function isDeleteConfirmation(value: string): boolean {
  return value === DELETE_CONFIRMATION;
}

export type PrivacyExportSection = {
  key: string;
  /** Itens do array ou chaves do objeto; `null` para valores simples. */
  count: number | null;
};

export type PrivacyExportSummary = {
  sections: PrivacyExportSection[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Chaves + contagens do topo do JSON; nenhum valor é serializado. */
export function privacyExportSummary(data: unknown): PrivacyExportSummary {
  if (!isRecord(data)) {
    return { sections: [] };
  }
  return {
    sections: Object.entries(data).map(([key, value]) => ({
      key,
      count:
        value == null
          ? 0
          : Array.isArray(value)
            ? value.length
            : isRecord(value)
              ? Object.keys(value).length
              : null,
    })),
  };
}

export function privacyExportSummaryText(data: unknown): string {
  const { sections } = privacyExportSummary(data);
  if (sections.length === 0) {
    return 'A exportação veio sem seções para mostrar.';
  }
  return sections
    .map(({ key, count }) =>
      count == null ? `${key} · presente` : `${key} · ${count} ${count === 1 ? 'item' : 'itens'}`,
    )
    .join('\n');
}

/** Mensagens da exclusão sem código técnico cru. */
export function privacyDeleteMessage(code: string | null | undefined): string {
  switch (code) {
    case 'account_restricted':
      return 'Sua conta tem uma restrição ativa. Fale com o suporte.';
    case 'invalid_confirmation':
      return 'Digite APAGAR exatamente para confirmar.';
    case 'network_unavailable':
      return 'Sem conexão. Tente novamente.';
    case 'request_timeout':
      return 'A conexão demorou demais. Tente novamente.';
    default:
      return 'Não foi possível apagar seus dados. Tente novamente.';
  }
}

/** Mensagens da exportação; o resumo nunca carrega os valores. */
export function privacyExportMessage(code: string | null | undefined): string {
  switch (code) {
    case 'account_restricted':
      return 'Sua conta tem uma restrição ativa. Fale com o suporte.';
    case 'network_unavailable':
      return 'Sem conexão. Tente novamente.';
    case 'request_timeout':
      return 'A conexão demorou demais. Tente novamente.';
    default:
      return 'Não foi possível preparar sua exportação. Tente novamente.';
  }
}
