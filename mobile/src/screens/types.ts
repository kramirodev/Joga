import type { ReactElement } from 'react';

import type { Params, TabKey } from '../state/context';

export type ScreenProps = {
  params: Params;
  /**
   * Fecha o overlay global que hospeda a tela e, opcionalmente, executa a ação
   * depois da animação (ex.: navegar para o destino de uma notificação).
   * Só existe quando a tela é renderizada dentro de um `overlay`.
   */
  closeOverlay?: (after?: () => void) => void;
};

export type ScreenDef = {
  id: string;
  tab?: TabKey;
  /**
   * Tela global de sobreposição: aberta como sheet sobre a aba atual e nunca
   * empilhada. `go`/`reset` para o id abrem o overlay, sem trocar de aba.
   */
  overlay?: { title: string };
  /**
   * Rota de origem de uma tela de detalhe. Quando a tela é aberta por rota
   * global (deep link, notificação ou tutorial), o shell empilha esta origem
   * antes dela — assim o voltar do header sempre tem destino.
   */
  parent?: string;
  /**
   * Tela preservada apenas como referência de estado. Não tem caminho de
   * navegação no app atual e não deve ser registrada no shell.
   */
  hidden?: true;
  /**
   * Tela de detalhe que ocupa a tela inteira, como no protótipo editorial:
   * esconde o dock flutuante e deixa o rodapé/CTA da própria tela respirar.
   */
  immersive?: true;
  render: (props: ScreenProps) => ReactElement;
};
