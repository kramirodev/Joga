import type { ReactElement } from 'react';

import type { Params, TabKey } from '../state/context';

export type ScreenProps = {
  params: Params;
};

export type ScreenDef = {
  id: string;
  tab?: TabKey;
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
