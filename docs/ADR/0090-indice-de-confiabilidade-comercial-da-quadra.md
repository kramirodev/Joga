# ADR 0090 — Índice de confiabilidade comercial da quadra (venue trust)

- **Status:** Aprovada como decisão do dono em 2026-12-08.
  **PLANNED_CONFIRMED:** aprovada, **não implementada**. Não existe tabela,
  migração, cálculo, tela, uso no matchmaking, uso na descoberta nem gatilho de
  repasse deste índice. Nada desta ADR altera o comportamento atual.
- **Data:** 2026-12-08
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0090**. Conferência em `docs/ADR/`:
  o maior número é **0089** e **0090 estava livre**; nenhum arquivo existente é
  renumerado.
- **Relaciona:** [ADR 0041](0041-trust-factor-eventos-e-restricao.md) (Trust
  Factor do **jogador** — indicador separado), [ADR 0086](0086-faixas-de-trust-no-matchmaking.md)
  (faixas de trust do jogador no matchmaking — não confundir), [ADR 0039](0039-politica-consolidada-cancelamento-substituicao-ausencia.md)
  (cancelamento, substituição, presença e T2), [ADR 0040](0040-repasse-no-horario-da-partida.md)
  (repasse no horário da partida), [ADR 0037](0037-reembolsos-e-conciliacao-beta.md)
  e [ADR 0080](0080-catalogo-v2-p1-checkout-e-reembolso.md) (reembolso),
  [ADR 0047](0047-painel-moderacao-e-operadores.md) (painel e operadores),
  [`../DATA_MODEL.md`](../DATA_MODEL.md) e
  [`../JOGA_DOCUMENTACAO_CONCEITO_PRODUTO.md`](../JOGA_DOCUMENTACAO_CONCEITO_PRODUTO.md)
  §14.5, §14.6, §21.1 e §21.4.
- **Substitui, no que conflitar:** o trecho de §21.4 do conceito de produto que
  prometia ao estabelecimento **acesso ao histórico do indicador**. A decisão de
  08/12/2026 é que o número é **interno, só admin**; a quadra não acessa o score.
  A possibilidade de contestar **fatos** por suporte continua valendo (§2.8).
  Não substitui a ADR 0039, a ADR 0040, o Trust Factor da ADR 0041 nem as
  faixas da ADR 0086.

Legenda: **[D]** decisão do dono em 08/12/2026, não reabrir. **[C]** decisão de
contrato derivada, necessária para implementar e testar; revisável pelo dono.
**[PROPOSED]** ponto ainda não fechado; não implementar como se estivesse.

---

## 1. Contexto

### 1.1 O que existe hoje

**[F]** O JOGA já tem um indicador de confiabilidade do **jogador** (Trust
Factor, ADR 0041) e faixas de trust para o matchmaking casual (ADR 0086). Não
existe indicador de confiabilidade da **quadra**.

**[F]** O schema atual já registra os fatos que podem alimentar esse indicador:

- `venue_spaces` identifica a quadra/espaço; `organization_venues` e
  `organizations` identificam o estabelecimento e a organização.
- `bookings` tem os estados `DECLINED`, `EXPIRED`, `CANCELLED_BY_VENUE`,
  `CANCELLED_BY_PLAYER`, `CONFIRMED` e `COMPLETED`.
- `booking_events` é o histórico append-only de transições e ações da reserva.
- `booking_timers` guarda T1/T2/T3 independentes; o T2 é a resposta da quadra
  (30 min comerciais, máximo de 60 min, ADR 0039).
- `venue_blackouts` guarda bloqueios manuais e reservas externas.
- `venue_releases` e `financial_disputes` registram repasse e contestação
  financeira do fornecedor, com `dispute_deadline` de 72 h. **Não** são o
  mesmo que contestação do índice de confiabilidade.

**[F]** Não existe hoje: score de quadra, tabela de eventos desse score,
agregação por estabelecimento/organização, vínculo de evento com `ref`
idempotente, trilha de contestação do índice, leitura restrita a admin, uso no
matchmaking/descoberta ou gatilho de repasse.

### 1.2 O problema

**[D]** Falhas da quadra prejudicam o jogador depois que ele já pagou e se
organizou: recusa, cancelamento após confirmação, falha de disponibilidade,
bloqueio em cima de uma reserva e resposta fora do T2. Hoje esses fatos ficam
espalhados em estados e eventos de reserva, sem um sinal consolidado que ajude
a (a) escolher quadra no matchmaking, (b) ordenar a descoberta e (c) apoiar a
decisão humana de reembolso e liberação de repasse.

**[D]** O indicador é da **quadra**, não do jogador. Ele não substitui o Trust
Factor, o MMR, o ranking, as faixas da ADR 0086 nem a política de cancelamento
da ADR 0039. Também não é score público, selo, avaliação de estrelas ou
julgamento automático de culpa.

### 1.3 Princípios

**[D]**

- **Número interno.** Só admin lê o score. A quadra não acessa o número.
- **Efeito indireto.** O score influencia descoberta e desempate; não é
  critério único e não bloqueia reserva direta.
- **Humano no dinheiro.** O score nunca nega reembolso ao jogador e nunca
  retém repasse de forma automática e definitiva; casos graves passam por
  revisão humana.
- **Auditável e contestável.** Todo evento e toda reversão têm trilha; a quadra
  pode contestar fatos por suporte.
- **Sem PII.** O índice usa IDs de quadra, reserva e evento; não usa nome,
  e-mail, telefone, CPF, texto de chat ou coordenada precisa.
- **Derivado, não fonte.** Estabelecimento e organização são agregações
  calculadas das quadras; a fonte é o evento da quadra.

---

## 2. Decisão

### 2.1 Finalidade

**[D]** O índice serve a três usos, nesta ordem:

1. **Escolha de quadra no matchmaking** — desempate/peso suave entre quadras
   compatíveis.
2. **Visibilidade e descoberta** — ordenação padrão e ocultação de quadras
   abaixo do corte de descoberta.
3. **Resolução de denúncia e reembolso** — sinal interno para a revisão humana
   e para segurar a liberação do repasse em casos graves/reincidentes.

O índice **não** é usado para fixar preço, cobrar taxa diferente, alterar MMR,
ranking, troféus ou elegibilidade competitiva.

### 2.2 Escala, ponto de partida e limites

**[D]**

| Parâmetro | Valor |
|---|---:|
| Escala | **0–100** |
| Início | **70** |
| Piso | **20** |
| Teto | **100** |

- O score começa em **70** e é limitado a **[20, 100]** em todos os níveis.
- O piso de 20 não zera a quadra nem a remove da plataforma; evita que uma
  sequência antiga apague a possibilidade de recuperação.
- O teto de 100 impede que o ganho por conclusão ultrapasse a escala.
- Arredondamento e precisão persistida são detalhe de implementação; a leitura
  administrativa usa no máximo duas casas.

### 2.3 Janela e decaimento

**[D]**

| Parâmetro | Valor |
|---|---|
| Janela de consideração | **180 dias** |
| Meia-vida | **90 dias** |
| Evento fora da janela | **não conta** |

- O peso de um evento cai pela meia-vida de 90 dias dentro da janela de 180
  dias. Depois de 180 dias, o evento deixa de contar.
- A janela e a meia-vida são parâmetros versionados. Mudar a régua cria uma
  nova versão do cálculo e **não reescreve** o passado.
- Reincidência **multiplica** a penalidade do evento repetido (§2.5). A
  existência do multiplicador é decisão; a fórmula exata é **[PROPOSED]** (§9).

### 2.4 Pirâmide: quadra → estabelecimento → organização

**[D]**

1. **Score por quadra (`venue_space_id`).** É a unidade-fonte. Cada evento
   pertence a uma quadra.
2. **Estabelecimento = média ponderada por eventos das suas quadras**, com
   *shrinkage* para a média da rede quando a amostra é pequena.
3. **Organização = a mesma operação um grau acima**, sobre os estabelecimentos.
4. **Estabelecimento e organização não têm eventos próprios.** O valor deles é
   **derivado**; a fonte continua sendo o evento da quadra. Não existe evento
   “do estabelecimento” nem “da organização”.
5. **Amostra mínima: 3 unidades no grau inferior.** O estabelecimento só é
   tratado como tendo score próprio com **pelo menos 3 quadras com eventos
   qualificáveis**; a organização, com **pelo menos 3 estabelecimentos com
   score próprio**. Abaixo disso, o valor é apenas a média encolhida para a
   rede e não deve ser lido como score próprio.
   A decisão do dono registra “≥ 3 quadras/eventos”; a leitura operacional de
   “3 quadras com eventos” fica registrada aqui e o ponto exato está na §9.
6. **Ponderação por eventos.** O peso de cada quadra na média do estabelecimento
   é o número de eventos qualificáveis dela na janela; a organização pondera os
   estabelecimentos do mesmo modo. O detalhe de usar contagem simples ou soma
   dos pesos decaídos é **[C]**, desde que seja determinístico e versionado.

Fórmula de referência da agregação:

```text
S_ponderado = Σ(score_i × eventos_i) / Σ(eventos_i)

S_agregado = (n / (n + k)) × S_ponderado + (k / (n + k)) × S_rede
```

- `n` é o número de eventos qualificáveis do agrupamento na janela.
- `k` é a força do *shrinkage*; é parâmetro de calibração, **não fixado** nesta
  decisão (§9).
- `S_rede` é a média das quadras com amostra suficiente na rede.
- O resultado é limitado a **[20, 100]**.
- Sem amostra suficiente, o valor tende a `S_rede`; não vira score autônomo.

### 2.5 Eventos e pesos

**[D]** A tabela abaixo é a base. O delta é aplicado ao score da **quadra** e
depois decaído pela janela/meia-vida.

| Evento observável | Delta base | Observação |
|---|---:|---|
| Cancelamento pela quadra após confirmação | **−8** | `CANCELLED_BY_VENUE` depois de `CONFIRMED`; o cancelamento antes da confirmação segue a ADR 0039 e não é este evento. |
| Recusa | **−4** | `DECLINED` da quadra. Recusa dentro do prazo não é falha grave; o peso é menor. |
| Falha de disponibilidade / bloqueio sobre reserva | **−6** | `venue_blackout` ou indisponibilidade que atinge uma reserva já solicitada/confirmada; sem vínculo com reserva, não conta. |
| T2 fora do SLA | **−2** | Resposta da quadra acima do prazo da ADR 0039 (30 min comerciais, máximo de 60 min). |
| Conclusão sem incidente | **+1** | Reserva `COMPLETED` sem evento negativo no ciclo; sujeita ao teto de ganho mensal. |
| Contestação procedente | **reverte o evento + 2** | O evento original é revertido e o ajuste de **+2** é aplicado; o total continua limitado ao teto de 100. |

**[D]** Regras de aplicação:

1. **Limite por reserva.** Uma reserva não gera eventos em quantidade
   ilimitada. Cada tipo de evento conta no máximo uma vez por reserva; o
   conjunto de eventos da mesma reserva é limitado pelo tipo do desfecho. Se o
   mesmo fato se enquadra em mais de um tipo (por exemplo, bloqueio que vira
   cancelamento), vale **um** evento — o mais específico/grave —, não a soma.
2. **Idempotência por `ref`.** Todo evento tem uma referência determinística,
   por exemplo `booking:<booking_id>:venue_cancel`. Reprocessar a mesma
   transição não cria segundo evento nem aplica o delta duas vezes.
3. **Reincidência.** Eventos negativos repetidos do mesmo tipo dentro da janela
   recebem multiplicador. O multiplicador **não** é o da ADR 0041; a fórmula
   exata é **[PROPOSED]** (§9).
4. **Ganho mensal.** A conclusão sem incidente soma **+1**, mas o total de
   ganho por conclusão tem teto mensal. O valor do teto é **[PROPOSED]**
   (§9); a existência do teto é decisão.
5. **Contestação procedente.** Reverte o evento original e aplica **+2**; não
   apaga o histórico. A reversão é um novo evento, com autor e motivo
   auditáveis, no padrão append-only da ADR 0041.
6. **Evento fora da janela ou duplicado não conta.** Vale para todos os tipos,
   inclusive o ganho por conclusão.
7. **Fato do servidor.** O evento nasce de transição de domínio no servidor;
   nunca de relato do cliente, da quadra ou do jogador.

### 2.6 Matchmaking e descoberta

**[D]**

- **Desempate/peso suave.** Entre quadras já compatíveis por modalidade,
  formato, região, distância, disponibilidade, preço e demais critérios duros,
  o score pode desempatar ou pesar na ordenação. **Nunca é critério único** e
  nunca relaxa um critério duro para “fechar” a partida.
- **Corte de descoberta: 30.** Quadra com score **< 30** sai da **descoberta
  padrão**. O **link direto** continua funcionando e a plataforma mantém uma
  **alternativa** (outra quadra compatível) para o jogador.
- **Sem rótulo público.** A quadra oculta não recebe selo, aviso de “score
  baixo” ou motivo visível. O corte é regra de ordenação/visibilidade, não
  punição pública.
- **Sem bloqueio de reserva direta.** O score baixo não impede a quadra de
  receber uma reserva por link direto nem de operar.
- **Sem efeito no MMR/ranking.** O score da quadra não entra no MMR, no
  ranking do jogador, nos troféus de clã nem nas faixas da ADR 0086.

### 2.7 Repasse e reembolso

**[D]**

1. **O score nunca nega reembolso ao jogador.** A política de reembolso
   continua sendo a das ADRs 0037, 0039 e 0080. O índice não é condição de
   reembolso.
2. **Sinal interno + revisão humana.** O score é insumo para a análise de
   denúncia, reembolso e repasse; a decisão é humana e auditável.
3. **Casos graves/reincidentes seguram a liberação do repasse até revisão.**
   O hold é exceção operacional, registrado e revisável, não regra automática
   para toda quadra com score baixo.
4. **Nunca retenção automática definitiva.** Não existe confisco automático,
   retenção permanente ou “clawback” por score. Sem decisão humana registrada,
   o repasse segue a ADR 0040 (`starts_at + 2h`).
5. **Contestação financeira existente continua separada.** `financial_disputes`
   e `venue_releases.dispute_deadline` seguem a política de 72 h; o índice não
   altera esse prazo nem cria um segundo tipo de disputa financeira.

### 2.8 Contestação

**[D]**

- A contestação é feita **por suporte**, sobre o **fato** que gerou o evento, não
  sobre a fórmula nem sobre a visibilidade do número.
- A decisão é **humana**, com trilha auditável: quem abriu, qual evento, qual
  evidência, quem decidiu, quando e por quê.
- Procedente: o evento original é **revertido** e o ajuste de **+2** é aplicado
  (§2.5). Improcedente: o evento permanece; o registro da tentativa fica na
  trilha.
- A quadra não vê o score nem o histórico do índice; ela pode contestar o fato
  concreto (por exemplo, “o cancelamento não partiu de nós”).
- A contestação não é canal para apagar evento válido nem para atrasar
  indefinidamente a análise; o prazo e o fluxo operacional são **[PROPOSED]**
  (§9).

### 2.9 Antiabuso

**[D]**

- **Fato do jogador não conta para a quadra.** No-show do jogador, cancelamento
  por culpa do jogador, desistência após confirmação e ausência de pagamento
  **não** geram evento negativo da quadra. A quadra é considerada cumpridora
  quando manteve o horário disponível (ADR 0039/0040).
- **Evento duplicado não conta.** A `ref` é a autoridade de idempotência.
- **Evento fora da janela não conta.**
- **Sem evento sem reserva vinculada.** Falha de disponibilidade/bloqueio só
  conta quando atinge uma reserva concreta; bloqueio de agenda sem reserva não
  é falha da quadra.
- **Sem denúncia como prova automática.** Denúncia isolada não reduz o score;
  o evento exige fato de domínio verificável ou decisão humana.
- **Sem manipulação pelo cliente.** A quadra e o jogador não enviam delta,
  evento ou score; só o servidor grava.
- **Sem PII.** Nome, contato, CPF, texto de chat e coordenada precisa ficam
  fora da tabela de eventos, dos logs e do painel.
- **Recuperação possível.** O piso de 20, a janela de 180 dias e a conclusão
  sem incidente permitem que a quadra volte a subir; o índice não é sentença
  permanente.

### 2.10 Eventos observáveis (catálogo fechado desta decisão)

**[D]** Só estes eventos alimentam o índice nesta fase:

1. cancelamento pela quadra após confirmação;
2. recusa;
3. falha de disponibilidade/bloqueio sobre reserva;
4. tempo de resposta T2 fora do SLA;
5. conclusão sem incidente;
6. contestação procedente (reversão + ajuste).

Qualquer evento novo exige revisão desta ADR. Não há evento de “avaliação”,
“estrela”, “reclamação genérica” ou “percepção do jogador”.

---

## 3. Alternativas consideradas

1. **Um único score por organização.** Descartada: esconde a quadra que falha
   dentro de uma rede boa e não permite escolher a quadra no matchmaking.
2. **Score público, selo ou acesso da quadra ao número.** Descartada: rotula,
   estimula manipulação e transforma um sinal operacional em avaliação pública.
   A decisão é número interno, só admin.
3. **Retenção automática de repasse ou reembolso negado pelo score.**
   Descartada: transfere ao algoritmo uma decisão financeira e de consumidor que
   exige revisão humana, contradiz a ADR 0040 e cria risco jurídico.
4. **Exclusão dura da quadra no matchmaking/descoberta.** Descartada: viola a
   regra de “peso suave, nunca critério único”; o corte < 30 só oculta da
   descoberta padrão e preserva link direto e alternativa.
5. **Contagem simples, sem janela nem decaimento.** Descartada: pune para sempre
   por fatos antigos e não reflete recuperação.
6. **Reutilizar o Trust Factor do jogador como score da quadra.** Descartada:
   mede pessoas, não operação; mistura indicadores que a ADR 0041 e o conceito
   de produto mantêm separados.
7. **Evento enviado pelo app, pela quadra ou pelo jogador.** Descartada: o
   cliente não é autoridade do fato; abriria fraude e duplicidade.
8. **Score sem piso (0–100) ou sem teto de ganho.** Descartada: o piso 20
   preserva recuperação; o teto de ganho mensal evita *farming* de +1.

---

## 4. Consequências

### 4.1 Produto

- A escolha de quadra passa a ter um sinal interno de confiabilidade, mas o
  jogador não vê score, selo ou motivo.
- A descoberta padrão pode ocultar quadras < 30; link direto e alternativa
  continuam.
- A quadra não vê o número; pode contestar fatos por suporte.
- O indicador é separado do Trust Factor do jogador, do MMR e do ranking.

### 4.2 Backend e dados

- Passa a existir uma fonte append-only de eventos por quadra e uma conta
  derivada por quadra; estabelecimento e organização são agregações calculadas.
- O cálculo precisa de versão de régua, janela, meia-vida, pesos, multiplicador
  e teto de ganho.
- A idempotência por `ref` e o limite por reserva são pré-requisitos para não
  inflar o score.
- O painel admin precisa de leitura restrita, trilha de contestação e motivo de
  hold de repasse.

### 4.3 Operação e suporte

- Denúncias e pedidos de reembolso passam a ter um sinal adicional, não uma
  decisão automática.
- Casos graves/reincidentes podem segurar repasse até revisão; isso exige fila,
  prazo e responsável, que ainda não existem.
- A contestação da quadra precisa de fluxo e SLA; sem isso, o hold de repasse
  pode virar gargalo.

### 4.4 Jurídico e transparência

- O índice é interno e não é preço; ainda assim, decisões de repasse e
  visibilidade precisam de base e comunicação compatíveis com consumidor e
  LGPD.
- O estabelecimento tem direito de contestar **fatos**; não tem direito de ver
  o score nesta decisão.
- Nenhum dado pessoal entra no índice.

### 4.5 O que não muda agora

- Nenhuma reserva, reembolso, repasse, matchmaking, descoberta, painel ou app
  muda de comportamento nesta fase.
- O Trust Factor do jogador (ADR 0041) e as faixas da ADR 0086 continuam
  exatamente como estão.

---

## 5. Modelo de dados futuro (PLANNED)

**Nada abaixo existe.** É o desenho mínimo para implementar a decisão sem
transformar agregação em fonte.

### 5.1 `venue_trust_events` — fonte append-only

| Coluna | Papel |
|---|---|
| `id` | UUID do evento |
| `ref` | Referência determinística e **única** (ex.: `booking:<id>:venue_cancel`) |
| `venue_space_id` | Quadra dona do evento (obrigatório) |
| `organization_id` | Organização para auditoria e agregação |
| `booking_id` | Reserva que originou o evento, quando houver |
| `event_type` | Um dos seis eventos de §2.10 |
| `base_delta` | Delta da tabela de §2.5, antes de multiplicador |
| `multiplier` | Multiplicador de reincidência aplicado |
| `effective_delta` | Delta final do evento |
| `occurred_at` | Instante do fato no servidor |
| `created_at` | Instante da gravação |
| `reversed_at` | Nulo, ou instante da reversão |
| `reversal_of_event_id` | Evento revertido, quando for reversão |
| `reversal_reason` | Motivo interno da reversão, sem PII |
| `decided_by_operator_id` | Operador que decidiu, quando houver |
| `source` | `system` ou `support` |
| `algorithm_version` | Versão da régua usada |

Regras: append-only; correção é novo evento; `ref` única é a idempotência;
nenhum texto livre com dado pessoal.

### 5.2 `venue_trust_accounts` — conta derivada por quadra

| Coluna | Papel |
|---|---|
| `venue_space_id` | PK |
| `score` | Score atual calculado (0–100, piso 20) |
| `qualifying_events` | Eventos qualificáveis na janela |
| `computed_at` | Instante do cálculo |
| `algorithm_version` | Versão da régua |
| `status` | `active` ou `insufficient_sample` |

Regras: é **cache derivado**, reconstruível a partir de `venue_trust_events`;
nunca é editado à mão; não é fonte de verdade. Se ficar inconsistente, o
recálculo vence.

### 5.3 Estabelecimento e organização — agregação derivada

- Não há tabela-fonte por estabelecimento ou organização.
- O score é calculado por consulta/visão a partir das contas das quadras, com
  ponderação por eventos e *shrinkage* para a média da rede (§2.4).
- Se houver cache para performance, ele é explicitamente derivado, versionado e
  descartável; nunca autoriza repasse nem substitui o evento.
- Abaixo da amostra mínima, o valor não é promovido a score próprio.

### 5.4 Migração futura

- Migração **aditiva**, depois do head atual, criando apenas as duas tabelas
  novas e seus índices; nenhuma tabela existente muda de significado.
- A migração **não grava score**. A política de backfill de eventos históricos
  está em aberto (§9); se houver, só entram eventos classificáveis com segurança
  a partir de `booking_events`/estados.
- A implementação entra por flag, em sombra, antes de qualquer efeito em
  descoberta ou repasse.
- Ordem segura: tabelas → emissão de eventos → score em sombra e leitura admin
  → desempate no matchmaking → corte < 30 na descoberta → hold de repasse com
  revisão humana.
- Reversão: desligar a flag; as tabelas novas podem ser removidas sem tocar no
  ledger, nas reservas ou no Trust Factor do jogador.

---

## 6. Dados existentes e lacunas

| Fonte atual | Uso possível | Lacuna |
|---|---|---|
| `venue_spaces` | Unidade do score | Não há score nem histórico de confiabilidade |
| `organization_venues` / `organizations` | Estabelecimento e organização da pirâmide | Agregação não existe |
| `bookings.status = CANCELLED_BY_VENUE` | Cancelamento pela quadra após confirmação | Exige distinguir antes/depois de `CONFIRMED` e vincular `ref` |
| `bookings.status = DECLINED` | Recusa | Exige saber se houve solicitação e prazo |
| `venue_blackouts` | Falha de disponibilidade/bloqueio | Só conta se atingir reserva concreta; não há vínculo explícito |
| `booking_timers` (T2) | T2 fora do SLA | Exige cálculo de SLA comercial e exposição do resultado |
| `bookings.status = COMPLETED` | Conclusão sem incidente (+1) | Exige definir “sem incidente” e teto mensal |
| `booking_events` | Trilha de transições para derivar eventos | Não substitui um evento de confiança com `ref` única |
| `venue_releases` / `financial_disputes` | Contexto de repasse e contestação financeira | Não são eventos do índice nem contestação do score |
| `trust_events` / `trust_accounts` | Referência de padrão append-only | São do **jogador**; não devem ser reutilizados |

**Lacunas que a implementação precisa fechar:** tabela de eventos com `ref`
única; conta derivada por quadra; definição de “conclusão sem incidente”;
vínculo bloqueio↔reserva; cálculo do T2/SLA; trilha de contestação do índice;
leitura admin; versão da régua; teto de ganho; multiplicador de reincidência;
política de início/backfill; e testes de antiabuso.

---

## 7. Critérios de aceite (para quando implementar)

**Nada abaixo está implementado.** São critérios de aceite da fase futura.

1. **Determinismo e versão.** O cálculo é determinístico, tem
   `algorithm_version` e não depende de relógio do cliente.
2. **Escala.** Score sempre em **[20, 100]**, início em **70**, teto de 100
   respeitado após +1/+2.
3. **Janela e meia-vida.** Evento com mais de **180 dias** não conta; o peso
   cai pela meia-vida de **90 dias**; teste de borda nos 180 dias.
4. **Pesos.** Teste unitário para cada delta: −8, −4, −6, −2, +1, reversão +2.
5. **Idempotência.** A mesma `ref` processada duas vezes não duplica evento nem
   delta; duas reservas diferentes não colidem.
6. **Limite por reserva.** Uma reserva não gera eventos além do desfecho
   permitido; evento de jogador (no-show/cancelamento do jogador) não cria
   evento da quadra.
7. **Reincidência.** Evento repetido na janela aplica o multiplicador
   versionado; a fórmula não é a da ADR 0041.
8. **Ganho mensal.** +1 por conclusão sem incidente respeita o teto mensal.
9. **Pirâmide.** Estabelecimento é média ponderada com *shrinkage*; sem 3
   quadras com eventos não há score próprio; organização idem um grau acima;
   nenhum valor agregado é gravado como fonte.
10. **Matchmaking.** O score só desempata/pesa entre candidatos já compatíveis;
    teste prova que ele **não** é critério único e **não** relaxa critério duro.
11. **Descoberta.** Score < 30 sai da descoberta padrão; link direto continua
    funcionando; existe alternativa compatível; nenhum rótulo ou motivo é
    exibido ao jogador.
12. **Reembolso.** Nenhum caminho de reembolso consulta o score para negar
    reembolso ao jogador.
13. **Repasse.** Hold só ocorre em caso grave/reincidente, com registro,
    responsável e revisão humana; não existe retenção automática definitiva;
    sem hold, vale `starts_at + 2h` da ADR 0040.
14. **Contestação.** Reversão é evento novo, com autor/motivo; procedente
    devolve o evento e aplica +2; improcedente preserva o evento; tudo
    auditável.
15. **Privacidade.** Nenhuma PII em tabela, log, CSV ou painel; só IDs
    internos.
16. **Acesso.** Endpoint/painel do índice é restrito a admin; a quadra recebe
    negação e não vê score nem histórico; o catálogo público não expõe o
    número.
17. **Reconstrução.** Apagar/rebuildar `venue_trust_accounts` a partir de
    `venue_trust_events` reproduz o mesmo score para a mesma versão.
18. **Documentação.** Links desta ADR e do modelo de dados resolvem; o conceito
    de produto aponta para o estado `PLANNED_CONFIRMED`.

---

## 8. Relação com as ADRs

- **ADR 0041 e 0086 (jogador):** indicadores separados. O score da quadra não
  lê nem escreve `trust_accounts`, não altera faixas e não restringe jogador.
- **ADR 0039:** define os fatos de cancelamento, recusa, T2 e presença. Esta
  ADR usa esses fatos, não muda a política.
- **ADR 0040:** o repasse segue `starts_at + 2h`; o hold por score é exceção
  humana e auditada, nunca retenção automática.
- **ADR 0037/0080:** reembolso continua com a política vigente; score não é
  condição.
- **ADR 0047:** leitura admin e trilha de contestação seguem o painel de
  moderação/operadores.
- **ADR 0055:** quadra pública gratuita não tem repasse; o índice pode existir,
  mas não cria valor financeiro nem repasse onde não há.

---

## 9. Questões abertas (PROPOSED)

**[PROPOSED]** Nada abaixo está decidido; não implementar como se estivesse.

| # | Questão | Estado |
|---|---|---|
| 1 | Fórmula exata do multiplicador de reincidência (quantos eventos, qual fator, se conta por tipo ou por quadra). | **PROPOSED** |
| 2 | Força do *shrinkage* (`k`) e leitura exata de “≥ 3 quadras/eventos”: 3 quadras com eventos ou 3 eventos? | **PROPOSED** |
| 3 | Teto mensal de ganho por conclusão sem incidente. | **PROPOSED** |
| 4 | Peso do score no desempate do matchmaking e se ele é somado a outros desempates. | **PROPOSED** |
| 5 | Definição operacional de “conclusão sem incidente” (basta `COMPLETED`? exige ausência de denúncia? exige janela?). | **PROPOSED** |
| 6 | Limiar de “grave/reincidente” que segura o repasse e quem decide a liberação. | **PROPOSED** |
| 7 | Prazo e fluxo da contestação por suporte; SLA de resposta. | **PROPOSED** |
| 8 | Política de início: backfill de eventos históricos ou contagem a partir da entrada em vigor. | **PROPOSED** |
| 9 | Se o score de organização tem algum efeito ou é apenas leitura administrativa. | **PROPOSED** |
| 10 | UX da alternativa quando a quadra está < 30 (raio, formato, como explicar sem revelar score). | **PROPOSED** |
| 11 | Se o T2 fora do SLA usa 30 min comerciais ou o máximo de 60 min como referência do evento. | **PROPOSED** |
| 12 | Se uma quadra pode contestar mais de uma vez o mesmo fato e como evitar uso do suporte para atrasar hold. | **PROPOSED** |

---

## 10. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe, hoje:

- tabela `venue_trust_events` nem `venue_trust_accounts`;
- cálculo de score por quadra, estabelecimento ou organização;
- agregação com ponderação/*shrinkage*;
- pesos, janela, meia-vida, multiplicador ou teto de ganho em código;
- uso do score no matchmaking ou na descoberta;
- corte < 30, link direto assistido ou alternativa;
- leitura admin, tela, endpoint ou trilha de contestação do índice;
- hold de repasse por score ou revisão humana correspondente;
- migração, backfill ou evento emitido.

A quadra, o jogador, o matchmaking, a descoberta, o reembolso e o repasse
continuam exatamente como hoje até a implementação.

---

## 11. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| O que é medido? | Confiabilidade comercial da **quadra**, por eventos de reserva. |
| Quem vê o número? | **Só admin**; a quadra não acessa. |
| A quadra é punida publicamente? | **Não**; sem selo, score ou motivo visível. |
| Escala? | **0–100**, início **70**, piso **20**, teto **100**. |
| Janela? | **180 dias**, meia-vida **90**; fora da janela não conta. |
| Como sobe? | Conclusão sem incidente **+1**, com teto mensal; contestação procedente **+2**. |
| Como desce? | Cancelamento após confirmação **−8**; recusa **−4**; falha/bloqueio **−6**; T2 fora do SLA **−2**; reincidência multiplica. |
| Como agrega? | Quadra como fonte; estabelecimento e organização por média ponderada com *shrinkage*; derivado, não fonte. |
| Matchmaking? | Desempate/peso **suave**, nunca critério único. |
| Descoberta? | **< 30** sai da descoberta padrão; link direto e alternativa continuam. |
| Reembolso? | O score **nunca** nega reembolso ao jogador. |
| Repasse? | Sinal interno + revisão humana; grave/reincidente segura até revisão; **nunca** retenção automática definitiva. |
| Contestação? | Por suporte, decisão humana, trilha auditável; procedente reverte o evento e aplica +2. |
| Antiabuso? | Fato do jogador não conta; duplicado/fora da janela não conta. |
| Está implementado? | **Não. PLANNED_CONFIRMED.** |
