---
title: Cadeia de NFS-e: emissão, prazo, verificação e custo
status: PROPOSED
domain: decisions
verified_against: 23a5dcc
verified_at: 2026-12-05
code_paths:
  - backend/app/modules/fiscal
adr_refs: []
supersedes: []
decision_status: ACTIVE
---

# ADR 0068 — Cadeia de NFS-e: emissão, prazo, verificação e custo

- **Status:** **Proposto** em 2026-11-22. Não aprovado. Bloqueado pelos pareceres da
  ADR 0049 §10 — em especial o tratamento fiscal do pacote pré-pago.
- **Data:** 2026-11-22
- **Decisores:** responsável pelo produto (pendente). Homologação pendente de contador
  e advogado tributarista.
- **Relaciona:** ADR 0049 (§2.7, §7, §9, §13), ADR 0042 (§2.8, §5), ADR 0040 (repasse
  em `starts_at + 2h`), ADR 0039 (cancelamento), `docs/ESTUDO_EMISSAO_FISCAL_E_REPASSE.md`,
  `docs/JURIDICO_PENDENCIAS.md` §2 e §4, `backend/app/modules/fiscal/`.
- **Substituirá, no que conflitar, se aprovada:** ADR 0049 §2.7 (uma nota da arena por
  jogador **por partida**) e §9 item 1 (obrigação de emitir "no prazo legal", sem prazo
  contratual definido).
- **Não substitui:** a natureza da intermediação (ADR 0049 §2.1), a base de cálculo
  (§2.2) nem a custódia (§2.8).

---

## 0. Natureza deste documento

Não é parecer fiscal nem jurídico. É a decisão de **desenho operacional** da cadeia de
documentos fiscais: quem emite, quando, com qual prazo, como se verifica, o que o
sistema precisa validar e quanto custa.

Marcação:

| Marca | Significa |
|---|---|
| **[F]** | Fato verificado em fonte oficial ou no repositório |
| **[D]** | Decisão proposta neste documento |
| **[H]** | Hipótese que exige validação profissional |
| **[E]** | Estimativa de custo ou prazo — não é medição |

---

## 1. Contexto

O modelo vigente é de **tickets pré-pagos**: o pacote é passivo, o consumo ocorre no
cut-off e o repasse à arena acontece em `starts_at + 2h` (ADR 0049 §7 e §13.7).

Nesse fluxo, **o valor da quadra só existe a partir do cut-off**. Antes disso há crédito
genérico do jogador, sem fornecedor nem tomador determinados. É por isso que a antiga
exigência de que "o dinheiro da quadra não seja do JOGA em nenhum intervalo" (ADR 0049
§2.8) não é executável como escrita: a janela relevante é **cut-off → repasse**.

O estado atual do código:

- `backend/app/modules/fiscal/models.py:3` — "O backend **não emite** NFS-e."
- `FiscalDocument` registra apenas a **intenção** da nota da arena, por reserva, em
  `pending_manual` (`fiscal/service.py:74`).
- `JOGA_FISCAL_MODE=provider` **recusa o boot** (`core/config.py:576-578`).
- `payout_requires_fiscal_document` e `fiscal_document_grace_days` existem em
  `core/config.py:246-247` e **não são lidos em nenhum outro ponto** — o gate não está
  implementado.
- A nota do JOGA **não existe** no modelo de dados: `FiscalDocument` é, por definição,
  "nota do estabelecimento contra o jogador" (`models.py:37`).

---

## 2. Problema

| # | Problema | Consequência hoje |
|---|---|---|
| P1 | Nenhuma nota é emitida automaticamente | receita sem documento correspondente |
| P2 | A nota do JOGA não tem entidade própria | impossível provar que a receita é só a comissão |
| P3 | Não há prazo contratual para a arena entregar | repasse sem lastro e sem consequência |
| P4 | Não há verificação automática | dependência de palavra e de conferência manual |
| P5 | O gate é configuração sem implementação | "sem nota, sem repasse" é blefe |
| P6 | O custo por nota não foi medido | modelo pode operar com margem negativa |

---

## 3. Decisão

### D1 — A nota do JOGA é automática

**[D]** O JOGA emite a própria NFS-e **sem intervenção humana**, por API nacional, com
certificado A1 próprio.

| Item | Definição |
|---|---|
| Emitente | JOGA (CNPJ, inscrição municipal, município) |
| Tomador | jogador (CPF) |
| Valor | comissão real: `k × 3,10 − space_charge`, nunca o percentual nominal |
| Subitem | **10.02** (hipótese forte — ver ADR em estudo §2, F12/F13) |
| Periodicidade | **mensal por jogador**, dentro da competência |
| Discriminação | cada reserva, com data, quadra e valor da quadra |
| `interm` | não se aplica — o JOGA é o prestador |
| Gatilho | job de fechamento no último dia útil do mês |

**Invariante:** toda `fee_revenue` reconhecida tem nota emitida ou está em fila
controlada. Receita não existe sem documento.

**Por que mensal e não por partida:** o custo marginal é R$ 0, mas 10.000 notas/mês
multiplicam conciliação, cancelamento e suporte sem ganho de prova. A consolidação
discrimina cada partida — a prova por evento é preservada dentro da nota.

#### D1.1 — Pacote pré-pago não gera nota na compra

**[D]** A compra de pacote é **crédito**, não prestação. Não há nota fiscal na compra: há
**recibo de compra de crédito**. A nota nasce no consumo.

Fundamentos:

1. **Nenhum serviço foi prestado** — existe apenas direito de uso futuro; não há fato
   gerador de ISS nem de IBS/CBS.
2. **O crédito é reembolsável** (CDC art. 49 nos 7 dias; devolução no encerramento da
   conta, ADR 0049 C8/C13). Dinheiro devolvível é passivo, não receita.
3. **Não expira e não gera breakage** (ADR 0049 §2.5) — nunca vira receita por decurso.
4. **A escrituração já trata assim:** `player_credit` é passivo (ADR 0049 §7).

Analogia: o pacote é um **vale-presente**. Compra-se o crédito com recibo; a nota sai no
resgate.

| Momento | Documento | Valor |
|---|---|---|
| Compra do pacote | recibo de crédito (não fiscal) | valor pago |
| Consumo no cut-off | nota da arena + nota do JOGA | por jogador |
| Fim do pacote | soma das notas = valor pago | — |

Regras operacionais:

- O recibo **não pode** ter aparência de nota fiscal (sem chave, sem "nota fiscal"), e
  deve declarar que não constitui prestação de serviço.
- Nenhum DAS/ISS na compra.
- Reconciliação periódica: créditos vendidos × consumidos × reembolsados.
- Crédito não consumido permanece passivo; jamais é reconhecido como receita.

**O passe é diferente:** é assinatura de franquia mensal (ADR 0049 §2.6), com serviço
prestado pela disponibilização da cota. Gera receita e nota todo mês, mesmo sem uso.

**Risco [H]:** se o Fisco tratar o recebimento do pacote como fato gerador, o modelo muda
na raiz — o tributo incidiria sobre o valor do pacote, não sobre a comissão. É a pendência
de maior impacto da ADR 0049 §10 e precede qualquer decisão desta ADR.

#### D1.2 — Assinatura com cota mensal: o que pode expirar

**[D]** Em plano por assinatura, a expiração só pode recair sobre o **direito de uso**
(serviço). O **dinheiro da quadra** não expira.

| Nível de expiração | Exemplo | Legítimo? |
|---|---|---|
| Fim do plano | contrato de 3 meses | sim — prazo contratual |
| Cota mensal de serviço | 8 partidas/mês, não acumula | sim — benefício |
| Dinheiro da quadra acumulado | R$ 60 não usados | **não** — confisco (CDC art. 51; CC art. 884) |

| Camada | Natureza | Expira | Receita | Nota |
|---|---|---|---|---|
| Cota de partidas | serviço | sim, mensal | no mês, pela disponibilização | JOGA, mensal |
| Dinheiro da quadra | passivo | não | no consumo | arena, no consumo |
| Taxa de intermediação | serviço | segue o consumo | no consumo | JOGA, no consumo |

Desenhos possíveis:

| Desenho | O que expira | Veredito |
|---|---|---|
| Assinatura pura (só serviço; quadra paga à parte) | cota mensal | **recomendado** — nenhum dinheiro de terceiro no plano |
| Híbrido com dois buckets (cota expira, fundo de quadra não) | cota mensal | aceitável, com comunicação explícita |
| Pacote fechado que expira inteiro | tudo | **vedado** |

**Refinamento proposto à ADR 0049 §2.6 [H]:** a reconhecimento de receita "na
disponibilização da franquia" vale apenas para o **componente de serviço**. Se o passe
incluir quadra, essa parcela é passivo e o passe **não fica fora do escrow** — há valor de
terceiro a custodiar. A §2.6 só se sustenta integralmente no desenho de assinatura pura.

### D2 — A nota da arena é mensal por tomador, com `interm`

**[D]** A arena emite **uma NFS-e por jogador por competência**, discriminando as
partidas, com `interm` = CNPJ do JOGA.

| Item | Definição |
|---|---|
| Emitente | arena |
| Tomador | jogador (CPF) |
| Valor | soma de `space_charge` das reservas do jogador naquela arena no mês |
| `interm` | **CNPJ do JOGA — obrigatório** |
| Periodicidade | mensal por tomador |
| Alternativa aceita | por partida, se a arena preferir (não é obrigatório consolidar) |

**Por que não por partida:** a nota por partida custa R$ 2–3 ao contador da arena e há
10 notas por partida. O break-even é R$ 0,67–0,95 por nota (estudo §4.3) — abaixo do
custo real. A consolidação mensal eleva o break-even para R$ 2,67–3,79.

**Vedado:** nota da arena contra o JOGA pelo uso do espaço. É o ato que materializa
compra e revenda (ADR 0049 §2.7).

### D3 — Prazo (SLA) da nota da arena

**[D]** O prazo contratual é **mais curto que o legal**, e é o mesmo para todas as arenas.

| Marco | Prazo | Efeito |
|---|---|---|
| Emissão pela arena | **5º dia útil** do mês seguinte à competência | prazo-alvo |
| Visibilidade no ADN | até **2 dias úteis** após a emissão | verificação |
| **Prazo final** | **10º dia útil** do mês seguinte | vencido → `overdue` |
| Multa e retenção | a partir do 11º dia útil | ver D4 e D5 |
| Notificação formal | D+15 | registro auditável |
| Suspensão de novas reservas | D+30 | catálogo bloqueado |
| Rescisão por justa causa | D+60 | contrato |

**Leitura:** `D+n` = dias corridos após o **prazo final** (10º dia útil do mês seguinte à
competência), não após o fim do mês.

**Carência de estreia:** a primeira competência de uma arena nova tem **30 dias
corridos**, contados do primeiro repasse, para entrar no regime.

**Base [H]:** o prazo legal de emissão varia por município e por regime. O contrato pode
exigir prazo menor que o legal; não pode exigir maior. Confirmar por município de
operação antes de assinar.

### D4 — Multa por nota ausente ou incorreta

**[D]** Multa de **20% do valor da nota não emitida**, com **mínimo de R$ 2,00 por nota**
e **teto de 10% do repasse do mês**.

| Situação | Multa |
|---|---|
| Nota não emitida até o prazo final | 20% do valor, mínimo R$ 2,00 |
| Nota com tomador errado | idem, até substituição |
| Nota com valor menor que o devido | 20% da diferença, mínimo R$ 2,00 |
| Nota cancelada sem substituição | idem |
| Teto | 10% do repasse do mês |

**Razão:** sem consequência econômica o gate é blefe. O percentual acompanha o dano; o
mínimo cobre o custo administrativo; o teto evita inviabilizar a operação do parceiro.

### D5 — Gate de repasse por arena, não por partida

**[D]** O repasse em `+2h` é preservado para arena adimplente. A retenção é **por arena**
e incide sobre o **repasse do mês seguinte**, nunca sobre a partida isolada.

| Condição da arena | Repasse |
|---|---|
| Em dia (≤ 5% de notas vencidas) | `+2h`, normal |
| 5%–20% vencidas | `+2h`, com alerta e prazo de 48h |
| > 20% vencidas ou qualquer nota vencida há > 15 dias | retido até regularização |
| > 30 dias | suspensão de novas reservas |

**Por que por arena:** a retenção por partida transforma o contador da arena em gargalo
do fluxo de caixa dela, gera atrito comercial e não melhora a emissão. A retenção por
arena cria incentivo correto sem quebrar a promessa de `+2h`.

### D6 — Verificação por ADN; número de nota nunca é prova

**[D]** A verificação usa a distribuição `GET /DFe/{NSU}` com e-CNPJ do JOGA. Fallback:
XML enviado pela arena. **Número de nota isolado não valida nada** — a consulta pública
mostra dado parcial por sigilo fiscal e não confirma tomador nem valor.

Ordem de força probatória:

| Fonte | Prova tomador | Prova valor | Automação |
|---|---|---|---|
| ADN com `interm` | sim | sim | total |
| XML enviado pela arena | sim (assinatura) | sim | parcial |
| Procuração (JOGA emite) | sim | sim | total |
| Consulta pública por chave | não | parcial | manual |
| Número informado | não | não | — |

### D7 — Procuração eletrônica é opcional, por adesão

**[D]** A arena pode outorgar procuração para o JOGA emitir em seu nome. Não é
pré-requisito. Quando existe, o JOGA opera a emissão da arena com o próprio certificado e
preenche `interm` (FAQ NFS-e v1.4 §17.7).

**Escopo:** contratual, não técnico. A procuração nacional não permite restringir por
série; a limitação é cláusula + série dedicada + auditoria.

### D8 — Modelo de dados próprio para notas

**[D]** `fiscal_documents` (uma linha por reserva) **não serve**: a `UniqueConstraint`
é `booking_id` e a nota passa a ser mensal por tomador. Criar estrutura nova.

| Tabela | Função |
|---|---|
| `fiscal_notes` | uma linha por nota: emitente, tomador, competência, valor, status, chave, XML |
| `fiscal_note_items` | vínculo nota ↔ reserva, com valor e data de cada partida |
| `fiscal_note_events` | `issued`, `cancelled`, `substituted`, `rejected`, com payload |
| `fiscal_outbox` | fila de emissão e de consumo, com retry e idempotência |

Restrições:

- `UNIQUE (issuer_kind, issuer_cnpj, taker_user_id, competencia)` — impede nota duplicada.
- `CHECK` de status no banco, como já se faz em `fiscal_documents`.
- `SUM(fiscal_note_items.amount_cents) = fiscal_notes.amount_cents` — invariante
  verificada por teste de integração.
- CPF nunca em claro: herdar o padrão de `FiscalDocumentTaker` (ciphertext + `key_id`).

### D9 — Retenção e entrega do documento

**[D]** Guarda mínima de **5 anos** (prazo decadencial), com XML, DANFSe, chave e
eventos. O jogador acessa pelo app; a arena acessa o que ela mesma emitiu.

---

## 4. Estrutura necessária

### 4.1 Backend — dados

- `fiscal_notes`, `fiscal_note_items`, `fiscal_note_events`, `fiscal_outbox` (D8).
- Migração Alembic revisável, com `CHECK` de status e `UNIQUE` de competência.
- Índices: `(taker_user_id, competencia)`, `(issuer_cnpj, status)`, `(due_at, status)`.
- Cifra de CPF reaproveitando o módulo existente (`PRIVACIDADE_CPF_E_RETENCAO.md`).

### 4.2 Backend — serviços

| Serviço | Responsabilidade |
|---|---|
| `FiscalEmitter` | interface: `emit`, `cancel`, `substitute`, `query` |
| `NationalNfseClient` | DPS via API nacional, mTLS, retry, timeout |
| `AdnConsumer` | polling de NSU, cursor persistido, descompressão, parse |
| `FiscalReconciler` | esperado × recebido × divergente |
| `FiscalGate` | cálculo de adimplência por arena e decisão de retenção |
| `FiscalScheduler` | fechamento mensal, lembretes, varredura de vencidos |

### 4.3 Backend — jobs

| Job | Frequência | Função |
|---|---|---|
| `monthly_close` | último dia útil | gera as notas do JOGA da competência |
| `adn_poll` | contínuo | consome documentos e eventos |
| `venue_reminder` | D+1, D+5, D+9 | notifica a arena |
| `overdue_sweep` | diário | marca `overdue`, calcula multa |
| `retention_sweep` | mensal | expurgo após 5 anos |

Todos idempotentes e re-executáveis. Nenhum job pode criar receita; só documento.

### 4.4 Backend — endpoints

| Endpoint | Uso |
|---|---|
| `GET /api/v1/me/fiscal-notes` | jogador lista e baixa DANFSe |
| `GET /api/v1/bookings/{id}/fiscal` | documentos da reserva |
| `GET /api/v1/admin/fiscal/overdue` | fila de vencidos por arena |
| `POST /api/v1/admin/fiscal/{id}/retry` | reprocessa emissão/consumo |
| `POST /api/v1/admin/fiscal/{id}/register` | registra nota recebida por XML/número |
| `POST /api/v1/admin/fiscal/{id}/cancel` | cancela com motivo |

Rotas finas; regra nos serviços (AGENTS.md §6).

### 4.5 Backend — validações obrigatórias

| # | Validação | Quando |
|---|---|---|
| V1 | CPF do tomador: formato, dígito, vínculo com conta ativa | antes de emitir |
| V2 | CNPJ do emissor: 14 dígitos e dígito verificador | cadastro da arena |
| V3 | `space_charge + fee_charge = k × 310` | no cut-off |
| V4 | `Σ itens = valor da nota` | antes de emitir e ao receber |
| V5 | Competência = mês do cut-off | antes de emitir |
| V6 | Chave de acesso: 50 dígitos e dígito verificador | ao receber |
| V7 | Emissor da nota = CNPJ da arena esperada | ao receber |
| V8 | Tomador da nota = CPF esperado | ao receber |
| V9 | Valor da nota = `space_charge` esperado | ao receber |
| V10 | `interm` = CNPJ do JOGA (fonte ADN) | ao receber |
| V11 | Status ≠ cancelada/substituída | ao receber |
| V12 | Duplicidade: uma nota por emitente/tomador/competência | antes de emitir e ao receber |
| V13 | Assinatura digital do XML (ICP-Brasil) | upload manual |
| V14 | Data de emissão ≥ data do evento | ao receber |
| V15 | Município do ISSQN compatível, quando aplicável | ao receber |

Falha em V7–V10 gera `divergent`, nunca aceite silencioso. Falha em V1–V6 bloqueia a
emissão e vai para a fila de exceção.

### 4.6 Painel

- Conciliação por competência e por arena: esperado, recebido, divergente, vencido.
- Detalhe da nota: itens, XML, eventos, histórico.
- Ação de retry, registro manual e cancelamento, com autor e motivo.
- Trilha de retenção e multa, com valor e justificativa.
- Exportação mensal para a contabilidade.

### 4.7 Mobile

- Lista de notas do jogador por competência.
- Download do DANFSe (PDF) e do XML.
- Estado da nota da arena quando pendente — sem prometer prazo que o JOGA não controla.

### 4.8 Infra e segurança

- Certificado A1 em *secret manager*, com rotação e alerta de vencimento.
- mTLS para a API nacional; timeout, retry com *backoff* e *circuit breaker*.
- Outbox transacional: o evento fiscal é gravado na mesma transação do `fee_revenue`.
- Backup do XML; armazenamento privado; sem exposição pública.
- Monitoramento: fila parada, taxa de divergência, notas vencidas, certificado a vencer.

### 4.9 Contábil

- Exportação mensal de notas emitidas, recebidas e retidas.
- Conciliação ADN × ledger × extrato × nota.
- Apuração do DAS por competência, com alíquota vinda de parâmetro.

---

## 5. Custos

### 5.1 Custos diretos (dinheiro)

| Item | Valor | Base |
|---|---:|---|
| Certificado A1 e-CNPJ | **R$ 200–400/ano** | mercado **[E]** |
| Taxa de emissão de NFS-e | **R$ 0** | não há cobrança por nota **[F]** |
| Armazenamento (XML + PDF) | ~5 KB/nota; 60 mil/ano ≈ 300 MB | **R$ 0–20/mês [E]** |
| Processamento e polling | desprezível | **[E]** |
| Monitoramento | incluso na infra existente | — |
| **Total recorrente** | **R$ 200–400/ano + infra irrisória** | |

### 5.2 Custo por nota

| Documento | Quem paga | Custo marginal | Observação |
|---|---|---:|---|
| Nota do JOGA (API) | JOGA | **R$ 0** | só certificado e engenharia |
| Nota da arena (contador) | **arena** | **R$ 2–3** | hipótese a medir no piloto **[H]** |
| Nota da arena (procuração) | arena | **R$ 0** | custo é onboarding, não emissão |

**Este custo não é despesa do JOGA.** Ele entra na análise por dois motivos: (i) decide se
a arena aceita emitir ou repassa o custo; (ii) se o JOGA optar por absorvê-lo para destravar
um parceiro, vira despesa própria.

Impacto sobre a arena, por partida de R$ 150:

| Modelo | Notas/partida | Custo a R$ 2,00 | % da receita da arena |
|---|---:|---:|---:|
| Por partida | 10 | R$ 20,00 | **13,3%** |
| Mensal | 2,5 | R$ 5,00 | **3,3%** |

É por isso que a consolidação mensal é exigência de desenho: a R$ 13,3% de custo
administrativo a arena recusa ou reprecifica.

### 5.3 Custo de engenharia

| Bloco | Semanas |
|---|---:|
| Modelo de dados + migração (D8) | 1 |
| Nota do JOGA: DPS, mTLS, storage, entrega | 2–4 |
| Consumidor ADN + conciliação | 2–4 |
| Gate, multa e painel | 1–2 |
| Testes de integração e homologação | 1 |
| **Total** | **7–12** |

### 5.4 Custos de terceiros

| Item | Valor |
|---|---|
| Contador do JOGA (fechamento mensal) | contrato existente + 1–2 h/mês **[E]** |
| Parecer fiscal | a cotar |
| Revisão contratual com as arenas | a cotar |

### 5.5 Custo de não fazer

| Risco | Efeito |
|---|---|
| Receita sem documento | autuação e multa de ofício |
| Repasse sem lastro | impossibilidade de reaver valores |
| Cadeia incompleta | reclassificação como revenda, com cascata de tributo |
| Gate inexistente | arena deixa de emitir sem consequência |

---

## 6. Números de referência

Quadra R$ 150, 5x5, 10 jogadores, 6 tickets a R$ 3,10: arrecadado R$ 186,00, comissão
R$ 36,00. Custos operacionais R$ 8,14/partida. Imposto 15,5%–17,2%. Sobra antes de nota:
R$ 21,67–22,28.

| Cenário | Break-even por nota | Margem a R$ 2,00/nota |
|---|---:|---:|
| Nota por partida (10) | R$ 0,67–0,73 | 1,1% |
| Nota mensal (2,5) | R$ 2,67–2,91 | 11,1% |

Em 1.000 partidas/mês: 2.500 notas da arena + 2.500 do JOGA; 167 documentos/dia no ADN;
sobra R$ 16.670 (11,1% da quadra).

---

## 7. Riscos

| # | Risco | Mitigação |
|---|---|---|
| R1 | Prazo legal municipal menor que o contratual | confirmar por município antes de assinar |
| R2 | E1294 por consolidação tardia | prazo do 5º dia útil; teste no piloto |
| R3 | `interm` não preenchido pela arena | fallback XML; cláusula; treinamento do contador |
| R4 | Autuação do JOGA por nota da arena errada | contrato + evidência + provisão |
| R5 | Custo por nota acima do break-even | medir no piloto; migrar para procuração |
| R6 | Certificado vencido | alerta 30 dias antes; rotação documentada |
| R7 | Arena em sistema municipal | procuração nacional não cobre; fallback manual |
| R8 | Multa inexequível na prática | teto de 10% e cobrança por compensação |

**Ressalva estrutural:** responsabilizar a arena recupera o prejuízo **depois**. Não
impede a autuação contra o JOGA, que responde primeiro se a cadeia falhar.

---

## 8. Critérios de revisão

- Se o piloto medir custo por nota **abaixo de R$ 0,50** e recusa **abaixo de 20%**, a
  consolidação mensal pode ser revista para por partida.
- Se o custo por nota passar de **R$ 2,67**, a procuração deixa de ser opcional.
- Se o parecer concluir que o pacote é fato gerador, esta ADR é suspensa: o problema está
  antes do documento.
- Se o subitem correto não for 10.02, atualizar D1 e reprocessar o piloto.
- Revisão obrigatória quando o split payment entrar em operação (ADR 0049 §6.4).

---

## 9. O que esta ADR não decide

- Não decide a natureza da intermediação, a base de cálculo nem a custódia (ADR 0049).
- Não decide o tratamento fiscal do pacote pré-pago.
- Não decide subitem, alíquota ou regime — apenas registra a hipótese 10.02.
- Não aprova contrato nem minuta; define o que o contrato precisa conter.
- Não autoriza código nem operação com dinheiro real antes dos pareceres.
- Não fixa preço ao jogador: o custo da nota está embutido na comissão.