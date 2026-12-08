---
title: Indicação por código
status: PLANNED_CONFIRMED
domain: product
verified_against: 6fa3ae3
verified_at: 2026-12-08
code_paths: []
adr_refs: [ADR-0015, ADR-0081, ADR-0082]
supersedes: []
---

# Indicação por código

Contrato da **indicação por código digitável**: um jogador compartilha um código curto e,
quando um convidado cria conta com esse código e valida o telefone, o servidor credita
**+1 Chave de Lobby para cada lado**, uma vez por convidado.

**Fonte:** decisão do dono em 08/12/2026. **Estado:** `PLANNED_CONFIRMED` — nenhum código,
tabela ou tela desta feature existe. O que já existe e é reutilizado está na §1.3.

Legenda: **[D]** decisão do dono (08/12/2026), não reabrir. **[C]** decisão de contrato
derivada, necessária para implementar e testar; revisável pelo dono.

---

## 1. Objetivo e escopo

### 1.1 O que é

**[D]** Um programa de indicação com **código digitável no cadastro**:

- cada conta tem um código próprio, gerado e mantido pelo servidor;
- o convidado digita o código no cadastro;
- o convidado valida o telefone;
- o servidor credita **1 Chave de Lobby** ao convidante e **1** ao convidado.

A Chave de Lobby é a da **ADR 0082**: ela libera a abertura de um lobby fechado à fila
casual. Indicação **não** gera ingresso, crédito em dinheiro ou MMR.

### 1.2 O que não é

- **Sem link, sem deep link, sem App Links.** Não há URL de indicação.
- **Sem domínio e sem página pública de jogadores.** O produto é mobile; não existe site
  público (AGENTS §3).
- **Sem QR code.**
- **Sem convite por contato/agenda.**
- **Sem resgate retroativo:** quem já tem conta não aplica código depois.
- **Sem venda, troca ou transferência de chave** (ADR 0082 §2.4).
- **Sem recompensa em dinheiro.**

### 1.3 O que existe hoje (verificado em `6fa3ae3`)

| Item | Estado | Onde |
|---|---|---|
| Chaves de Lobby: tabela, eventos append-only, saldo e extrato | `IMPLEMENTED` | `backend/app/modules/lobby_keys/`, `GET /api/v1/me/lobby-keys` |
| Concessão de chave genérica com `source` e `source_ref` | `IMPLEMENTED` | `lobby_keys.service.grant(...)` |
| Concessão pelo passe (`source='pass'`, `source_ref='level:<n>'`) | `IMPLEMENTED` | `backend/app/modules/season/service.py` |
| Cadastro por telefone + OTP + recibo | `IMPLEMENTED` | `POST /api/v1/auth/phone/challenges`, `.../verify`, `POST /api/v1/auth/registration` |
| Cadastro por e-mail + senha (beta) | `IMPLEMENTED` | `POST /api/v1/auth/email/*` |
| Código de indicação, convites e crédito por referral | **não existe** | — |

**Consequência para o app:** a indicação só pode ser oferecida no **cadastro por telefone**.
O cadastro por e-mail do beta não aceita `referral_code` nesta fase.

**Conflito doc × código:** `docs/PENDENCIAS.md` ainda descreve as chaves de lobby como
`PLANNED`. O código acima é a autoridade para o estado atual; a pendência deve ser corrigida
fora desta entrega.

---

## 2. Regras de negócio

### 2.1 Código

- **[D]** O código é **por conta**, gerado pelo servidor e **sem PII**: não deriva de nome,
  tag, telefone, e-mail ou `user_id`.
- **[C]** Formato: 8 caracteres do alfabeto sem ambíguos (`A–Z` sem `I`/`O`, mais `2–9`),
  maiúsculos. Gerado com aleatoriedade criptográfica; colisão tratada por constraint.
- **[C]** Um código **ativo** por conta. A API devolve e aceita o formato canônico sem
  separador; o app pode exibir `XXXX-XXXX`. O resgate normaliza maiúsculas, hífens e
  espaços.
- **[D]** **Validade de 30 dias** contados da emissão.
- **[C]** Depois de 30 dias o código vence e o servidor emite outro quando o dono abre a
  tela de indicação ("rotação preguiçosa", como `expire_lazy` das chaves). O código antigo
  deixa de valer; convites já creditados não são afetados.

### 2.2 Resgate

- **[D]** O resgate acontece **no cadastro**, por campo opcional do payload, e **só depois
  de o convidado validar o telefone**.
- **[C]** O recibo de telefone verificado (ADR 0015) é pré-requisito do cadastro por
  telefone. Portanto o crédito ocorre no `POST /api/v1/auth/registration`, na mesma
  transação que cria a conta.
- **[C]** Código inválido, expirado ou já usado **não cria a conta** e **não consome o
  recibo**: o app oferece corrigir o código ou continuar sem indicação.
- **[C]** Não existe endpoint de resgate para conta existente. Quem já tem conta não aplica
  código; a tentativa termina no conflito de cadastro (`phone_already_registered`, 409).

### 2.3 Uso único

- **[D]** **Uma vez por convidado**: a mesma conta (e o mesmo telefone verificado) não
  resgata mais de um código, nunca.
- **[C]** Um código pode ser usado por vários convidados diferentes; o "uso único" é do
  convidado, não do código.
- **[C]** Cada convidado tem no máximo **uma linha de convite na vida** (inclusive
  rejeitada). Não há segunda tentativa.

### 2.4 Crédito

- **[D]** Recompensa: **+1 Chave de Lobby para quem indica e +1 para quem entra**,
  creditada pelo servidor, uma vez por convidado.
- **[C]** Quando os dois lados estão elegíveis, as duas chaves nascem `AVAILABLE` no mesmo
  commit, com `source='referral'` e `source_ref` único por convite e lado
  (`referral:<invite_id>:referrer` / `referral:<invite_id>:invitee`).
- **[C]** A chave de indicação usa a **temporada ativa** no momento do crédito
  (`season_id`) e vence no fim dela, como as chaves do passe (ADR 0082 §2.4). Os
  30 dias são do **código**, não da chave.
- **[C]** Se não houver temporada ativa, o cadastro **não** falha e o crédito não é
  inventado: o convite fica `QUALIFIED` com as chaves pendentes, concedidas na abertura da
  temporada por reprocessamento idempotente.
- **[C]** Depois de concedida, a chave segue o ciclo da ADR 0082 (reserva, consumo,
  devolução, expiração). Indicação não cria regra paralela.

### 2.5 Casos de borda decididos

| Situação | Regra |
|---|---|
| Convidado **já tem conta** | Não resgata nada. O cadastro falha com `phone_already_registered`; o app não oferece indicação a quem já tem conta. |
| **Convite expira** | Não fica convite pendente: o vínculo nasce qualificado ou rejeitado na mesma transação. O que expira em 30 dias é o **código**; depois disso o resgate responde `referral_expired`. |
| Convidante **banido/suspenso antes** do resgate | O código é aceito (o convidado não tem culpa), o convidado recebe a chave e o convidante **não** recebe. Nada sobre o estado do convidante é revelado ao convidado. |
| Convidante **banido/suspenso no momento** do crédito | O convidante não recebe a chave; o convidado recebe se estiver elegível. |
| Convidante **banido depois** do crédito | A chave já concedida **não é estornada automaticamente**. Revogação é ação operacional auditada, fora desta fase. |
| Convidado **não elegível** no crédito (conta suspensa/banida por outro fluxo) | Convite `REJECTED`; ninguém recebe. |
| Convidado digita **o próprio código** | Conta é criada; convite `REJECTED` com `referral_self`; ninguém recebe. Não se pune o convidado por engano. |
| Convidante **atingiu o limite** | Conta é criada; convite `REJECTED` com `referral_limit`; ninguém recebe. |
| Código **rotacionado** | Código antigo responde `invalid_referral_code`; convites anteriores permanecem. |

---

## 3. Fluxos

### 3.1 Convidado

1. Abre o app sem conta e escolhe **criar conta com telefone**.
2. Informa o telefone; recebe e valida o OTP
   (`POST /api/v1/auth/phone/challenges` → `POST .../{challenge_id}/verify`).
   O servidor devolve um **recibo** de telefone verificado.
3. Na tela de cadastro, digita o **código** (opcional) e conclui
   (`POST /api/v1/auth/registration` com `referral_code`).
4. O servidor, na mesma transação, valida o código, cria a conta, registra o convite e
   credita as chaves dos lados elegíveis.
5. A resposta `201` traz `referral.status = "credited"` e o app mostra "Você ganhou
   1 Chave de Lobby".

O app pode coletar o código antes ou depois do OTP; ele só é aplicado no passo 4. Nenhum
crédito existe antes disso.

### 3.2 Convidante

1. Na tela de **Chaves** (carteira), toca no card **"Indicar amigos"**.
2. O app lê `GET /api/v1/me/referral` e mostra o código, a validade, quantos convidados
   resgataram e quantas chaves vieram de indicação.
3. Ações: **copiar** e **compartilhar** pelo share sheet do sistema (texto com o código,
   sem link e sem URL).
4. O status é atualizado ao abrir/atualizar a tela. Não há push de qualificação nesta
   fase.

**Sem link não há rastreio de convite enviado.** A tela só mostra quem já resgatou; não
existe "convite pendente" antes do cadastro.

---

## 4. Antiabuso

### 4.1 Regras

- **[D]** Uso único por convidado (conta + telefone verificado).
- **[D]** Limite por **conta** e por **dispositivo**.
- **[D]** Validade de **30 dias** do código.
- **[D]** Resgate só depois de o convidado **validar o telefone**.
- **[D]** **Rate limit** no resgate.
- **[D]** Código **sem PII**.

### 4.2 Sinais e limites

| Mecanismo | Papel | Observação |
|---|---|---|
| Conta do convidante (convidados qualificados) | Limite **duro** | Serializado por lock na linha do código do convidante. |
| Telefone verificado do convidado (`phone_hash`) | Limite **duro** de uso único | Persistido como hash; impede recadastro do mesmo telefone para farmar. |
| Dispositivo/instalação do convidado | Limite **duro quando disponível** | Exige identificador estável (§10); hoje o cadastro não tem. |
| IP | **Sinal** e rate limit de requisições | Nunca decide sozinho (CGNAT, escola, lan house). |
| Rajada de cadastros, telefones vizinhos, mesmo DDD, contas que nunca jogam | **Sinais** para revisão | Não bloqueiam automaticamente sem combinação com limite duro. |

### 4.3 Regras de segurança

- **IP e dispositivo não são prova** de pessoa única; telefone verificado também não
  (AGENTS §4). Nenhum dos três autoriza sozinho uma punição.
- **Nunca bloquear somente por IP.** O limite por IP existe para conter força bruta e spam
  de requisições; a rejeição de um resgate por suspeita exige mais de um sinal ou limite de
  conta/telefone.
- Denúncia isolada não gera punição automática (AGENTS §5).
- Casos suspeitos vão para revisão humana; créditos já consumidos não são estornados em
  silêncio.
- Falso positivo (telefone reciclado, conta excluída e recriada) é liberado por revisão
  manual auditada, nunca por regra automática.
- O servidor é a única fonte de validade, elegibilidade, crédito e idempotência. O app não
  decide nada disso e não é confiável.

---

## 5. Contrato de API

### 5.1 `GET /api/v1/me/referral`

Autenticado (`Authorization: Bearer`). Sem parâmetro de conta: o servidor usa apenas o
token. Não existe rota para ler o código de outra pessoa.

**200:**

```json
{
  "code": "JG7K2M4P",
  "expires_at": "2027-01-07T12:00:00Z",
  "invitees": {"qualified": 2, "rejected": 1},
  "keys_credited": 2
}
```

| Campo | Uso |
|---|---|
| `code` | Código canônico (8 caracteres, sem separador). |
| `expires_at` | Fim dos 30 dias; depois disso um novo código é emitido na próxima leitura. |
| `invitees` | Contagem de convidados que resgataram (qualificados e rejeitados). Não inclui convites enviados. |
| `keys_credited` | Chaves que o chamador recebeu por indicação (todas as concessões `source='referral'`). |

- `401 invalid_token` sem sessão válida.
- A leitura pode rotacionar o código vencido (**side effect idempotente**, um código ativo
  por conta).
- Autorização negativa: o token de A nunca devolve dados de B; não há `user_id` aceito.

### 5.2 Resgate no cadastro

```http
POST /api/v1/auth/registration
Content-Type: application/json

{
  "challenge_id": "3f6c2c1e-9a6b-4f0e-9a54-1c2b3d4e5f60",
  "device_name": "Moto G",
  "platform": "android",
  "referral_code": "JG7K2M4P"
}
```

- `referral_code` é **opcional**; ausente ou vazio não altera o cadastro.
- `challenge_id` é o recibo de telefone verificado (ADR 0015), de uso único.
- A resposta `201` é o `TokenResponse` atual, com o bloco `referral` quando houve código:

```json
"referral": {"status": "credited", "keys_granted": 1}
```

Rejeições que **não** impedem o cadastro (201):

```json
"referral": {"status": "rejected", "reason_code": "referral_self"}
```

### 5.3 Erros

Códigos que impedem o cadastro (conta não criada, recibo preservado):

| HTTP | Código | Quando |
|---:|---|---|
| 422 | `invalid_referral_code` | Formato inválido, código desconhecido, revogado ou de conta removida. Não revela o motivo. |
| 409 | `referral_expired` | Código fora dos 30 dias. |
| 409 | `referral_already_used` | O telefone verificado já tem convite registrado; não é conta nova. |
| 429 | `rate_limited` | Excesso de tentativas de resgate; `Retry-After` quando aplicável. |

Rejeições que **mantêm** o cadastro (201, `referral.status = "rejected"`):

| `reason_code` | Quando |
|---|---|
| `referral_self` | Telefone verificado do convidado é o mesmo do convidante. |
| `referral_limit` | Limite por conta ou por dispositivo atingido. |

- Nenhum erro revela nome, tag, telefone ou estado de moderação do convidante.
- `referral_self` e `referral_limit` são razões de rejeição, não falhas de cadastro: o
  convidado precisa de conta de qualquer forma.

### 5.4 Idempotência e concorrência

- **Recibo de uso único:** repetir o `POST /auth/registration` responde `400
  invalid_receipt` (comportamento atual). Não há crédito duplicado por replay.
- **Convidado único:** `UNIQUE (invitee_user_id)` e `UNIQUE (invitee_phone_hash)` garantem
  um convite por convidado mesmo com requisições concorrentes.
- **Crédito único por lado:** `UNIQUE` parcial em `lobby_keys(source_ref)` para
  `source='referral'` garante uma chave por convite e lado.
- **Concorrência por convidante:** o resgate trava a linha do código (`FOR UPDATE`), logo
  dois convidados usando o mesmo código não estouram o limite por conta.
- **Concorrência entre convidantes:** não há lock global; códigos diferentes creditam em
  paralelo.
- **Repetição da concessão** (retry interno ou job de temporada): é idempotente pelo
  `source_ref`; a segunda execução não cria chave nova.

### 5.5 Autorização

- `GET /me/referral`: sessão obrigatória; só o próprio código, convidados e chaves.
- Cadastro: público, mas só consome um recibo válido de telefone verificado.
- Não existe rota de busca por código, listagem de convidados de terceiros, nem parâmetro
  de `user_id`.
- O código não é credencial de login.

---

## 6. Modelo de dados proposto

Migração **aditiva e reversível** (Alembic), sem alterar tabelas existentes além do índice
parcial em `lobby_keys`. Nada aqui está implementado.

### 6.1 `referral_codes`

| Campo | Tipo | Regra |
|---|---|---|
| `id` | uuid | PK |
| `user_id` | uuid | FK `users.id`, `ON DELETE CASCADE`, `NOT NULL` |
| `code` | char(8) | `NOT NULL`, `UNIQUE` |
| `created_at` | timestamptz | `NOT NULL` |
| `expires_at` | timestamptz | `NOT NULL`, `created_at + 30 dias` |
| `revoked_at` | timestamptz | `NULL`; rotação preenche |

Constraints:

- `UNIQUE (code)`.
- Índice único parcial `UNIQUE (user_id) WHERE revoked_at IS NULL` — um código ativo por
  conta.
- `CHECK (expires_at > created_at)`.

### 6.2 `referral_invites`

| Campo | Tipo | Regra |
|---|---|---|
| `id` | uuid | PK |
| `code_id` | uuid | FK `referral_codes.id`, `NOT NULL` |
| `referrer_user_id` | uuid | FK `users.id`, `NOT NULL` |
| `invitee_user_id` | uuid | FK `users.id`, `NOT NULL`, `UNIQUE` |
| `invitee_phone_hash` | char(64) | HMAC do telefone verificado, `NOT NULL`, `UNIQUE` |
| `invitee_installation_hash` | char(64) | `NULL`; HMAC do identificador de instalação, quando existir |
| `status` | text | `QUALIFIED` ou `REJECTED` |
| `reason_code` | text | `NULL` se qualificado; senão `referral_self` / `referral_limit` |
| `created_at` | timestamptz | `NOT NULL` |

Constraints:

- `CHECK (referrer_user_id <> invitee_user_id)`.
- `CHECK (status IN ('QUALIFIED', 'REJECTED'))`.
- `CHECK ((status = 'QUALIFIED') = (reason_code IS NULL))`.
- Índice `(referrer_user_id, status)` para a contagem e a tela.
- Índice `(invitee_installation_hash)` para o limite por dispositivo.
- Sem telefone em claro, sem nome, tag ou e-mail.

`QUALIFIED` sem chave é estado transitório permitido (sem temporada ativa, §2.4) e não se
confunde com rejeição. A ligação convite → chave é feita pelo `source_ref` (§6.3), sem FK
cruzada.

### 6.3 `lobby_keys` (ADR 0082, já implementada)

- `source='referral'` já é aceito (`LOBBY_KEY_SOURCES`).
- `source_ref` guarda `referral:<invite_id>:referrer` ou `:invitee`.
- Novo índice único parcial:
  `UNIQUE (source_ref) WHERE source = 'referral'` — impede chave duplicada por convite e
  lado, sem tocar nas chaves do passe (`level:<n>`) nem nas administrativas.
- `season_id` e `expires_at` vêm da temporada ativa; `status` inicial `AVAILABLE`; o evento
  `granted` é gravado por `lobby_keys.service.grant(...)`. Sem temporada ativa, a concessão
  fica pendente (§2.4).

### 6.4 Retenção

- `invitee_phone_hash` existe **só** para antiabuso e uso único; não serve para login,
  contato ou busca.
- `invitee_installation_hash` é sinal agregado, nunca identidade nem autorização.
- A retenção desses hashes deve acompanhar a política de identidade; ver §10.

---

## 7. Eventos de analytics

Emitidos **pelo servidor**, sem PII (sem telefone, nome, tag, e-mail, IP em claro ou código
completo). `user_id`/`invite_id` são UUIDs internos.

| Evento | Quando | Propriedades |
|---|---|---|
| `referral_code_viewed` | Tela de Chaves/Indicação aberta | `user_id`, `qualified_count` |
| `referral_code_copied` | Copiar ou compartilhar | `user_id`, `method` (`copy`/`share`) |
| `referral_code_rotated` | Código vencido trocado na leitura | `user_id`, `reason` (`expired`) |
| `referral_redeemed` | Cadastro aceitou o código | `invite_id`, `referrer_user_id`, `invitee_user_id` |
| `referral_qualified` | Convite creditado | `invite_id`, `referrer_user_id` |
| `referral_credit_granted` | Cada chave concedida | `invite_id`, `side` (`referrer`/`invitee`), `key_id` |
| `referral_rejected` | Convite rejeitado | `invite_id`, `reason_code` |
| `referral_rate_limited` | Resgate barrado por rate limit | `scope`, sem IP em claro |

- Eventos de negócio (`redeemed`, `qualified`, `credit_granted`, `rejected`) são emitidos na
  transação; eventos de UI são telemetria e nunca fonte de verdade.
- Não registrar o código, o telefone, o hash ou o IP em claro.

---

## 8. Critérios de aceite e casos de teste

### 8.1 Critérios de aceite

- [ ] Toda conta tem no máximo um código ativo; o código tem 8 caracteres, é único e não
      contém PII.
- [ ] O código vence em 30 dias e é rotacionado pelo servidor na leitura seguinte.
- [ ] O resgate só ocorre no cadastro por telefone, com recibo verificado.
- [ ] Um convidado resgata no máximo um código, para sempre (conta + telefone).
- [ ] O crédito é +1 para cada lado elegível, uma vez por convidado, na mesma transação do
      cadastro.
- [ ] Código inválido/expirado/já usado não cria conta e não consome o recibo.
- [ ] Autoindicação e limite rejeitam só o convite, sem derrubar o cadastro.
- [ ] Convidante suspenso/banido não recebe; chave já creditada não é estornada.
- [ ] Nenhuma resposta expõe dados de outra conta.
- [ ] A chave nasce `AVAILABLE`, `source='referral'`, `expires_at` no fim da temporada.
- [ ] Sem temporada ativa, o cadastro não falha e o crédito é aplicado na abertura.

### 8.2 Casos de teste

| # | Cenário | Esperado |
|---:|---|---|
| 1 | `GET /me/referral` sem token | `401 invalid_token` |
| 2 | A autenticado tenta ler B | Não existe rota/parâmetro; só os dados de A |
| 3 | Geração de código | 8 chars, alfabeto sem ambíguos, `UNIQUE`, sem PII |
| 4 | Dois códigos ativos para a mesma conta | Constraint impede; rotação revoga o anterior |
| 5 | Cadastro com código válido | Convite `QUALIFIED`, +1 chave para cada lado, resposta `credited` |
| 6 | Cadastro sem código | Nenhum convite, nenhuma chave, cadastro normal |
| 7 | Cadastro com código inválido | `422 invalid_referral_code`; conta não criada; recibo válido |
| 8 | Código com 31 dias | `409 referral_expired`; conta não criada; recibo válido |
| 9 | Mesmo telefone resgata de novo | `409 referral_already_used`; nenhuma chave |
| 10 | Convidado já tem conta | `409 phone_already_registered`; sem indicação |
| 11 | Autoindicação (mesmo telefone verificado) | 201 com `referral_self`; conta criada; nenhuma chave |
| 12 | Limite por conta atingido | 201 com `referral_limit`; conta criada; nenhuma chave |
| 13 | Duas verificações concorrentes do mesmo recibo | Uma conta, um convite e uma chave por lado; a segunda responde `400 invalid_receipt` |
| 14 | Dois convidados, mesmo código, em paralelo | Dois convites; convidante recebe 2 chaves |
| 15 | Rajada no mesmo código pelo mesmo convidante | Limite por conta respeitado sob lock; sem estouro |
| 16 | Convidante suspenso no crédito | Convidado recebe 1; convidante 0; convite `QUALIFIED` |
| 17 | Convidante banido depois do crédito | Chave permanece; sem estorno automático |
| 18 | Convidado suspenso no crédito | Convite `REJECTED`; ninguém recebe |
| 19 | Rate limit de resgate | `429 rate_limited`; sem conta, sem convite |
| 20 | IP sozinho suspeito | Não bloqueia o resgate; no máximo rate limit de requisições |
| 21 | Sem temporada ativa no crédito | Cadastro concluído; convite `QUALIFIED`; chaves concedidas na abertura da temporada, uma por lado |
| 22 | Replay do `POST /auth/registration` | `400 invalid_receipt`; sem crédito duplicado |
| 23 | Migração | Constraints de convite único, self e chave única por lado existem no banco de teste |
| 24 | Chave concedida | `source='referral'`, `source_ref` único, `AVAILABLE`, `expires_at` da temporada |

---

## 9. Fora de escopo agora

- Link, deep link, App Links e universal links.
- Domínio próprio de indicação e página pública de jogadores.
- QR code.
- Convite por contato/agenda, importação de agenda e SMS de convite.
- Resgate retroativo para conta existente.
- Push/notificação de qualificação.
- Painel web (leitura de suporte fica para decisão posterior, como na ADR 0082).
- Compra, venda ou transferência de Chave de Lobby.
- Recompensa em dinheiro, ingresso ou MMR.
- Revogação automática de chave por banimento posterior.

---

## 10. Pendências que dependem do dono

| # | Pendência | Por que importa |
|---:|---|---|
| 1 | Números do limite por conta e por dispositivo/instalação | O contrato fixa a recompensa (+1/+1); os limites numéricos seguem **PROPOSED** (a ADR 0082 §9, item 2, permanece aberta só no limite). |
| 2 | Identificador de instalação | O cadastro atual (`devices`) guarda só `name`/`platform`; sem um `installation_id` opaco (HMAC) o limite por dispositivo não tem chave estável. Aprovar o campo e a retenção. |
| 3 | Valores do rate limit | Janela e teto por IP e por dispositivo; números não decididos. |
| 4 | Texto do compartilhamento | O que o share sheet envia (sem link); o formato de exibição do código fica com o app. |
| 5 | Retenção do `invitee_phone_hash` | Antiabuso exige persistir o hash; alinhar à política de retenção da identidade e ao parecer de LGPD. |
| 6 | Chave já creditada em banimento posterior | O contrato assume **sem estorno automático**; confirmar se a operação deve revogar. |
| 7 | Atualizar a ADR 0082 | Registrar que o gate de qualificação passa a ser **telefone verificado** (não "primeira partida real") e que a resposta da §9 item 2 é **+1/+1**. Não feito nesta entrega. |

---

## 11. Relação com as ADRs

- **ADR 0082 (Chaves de Lobby):** este contrato usa a chave existente, `source='referral'`
  e o ciclo `AVAILABLE → HELD → CONSUMED`/`EXPIRED`. **Substitui, na parte de indicação,**
  a condição de qualificação da §2.5 ("conta nova + primeira partida real") por **telefone
  verificado**, e responde à **§9, item 2** com **+1 chave para cada lado**. O restante da
  ADR 0082 (criação gratuita, reserva/consumo, antiabuso geral) permanece.
- **ADR 0081:** lobby fechado e distribuição na fila continuam como estão; a indicação só
  alimenta a chave.
- **ADR 0015:** o recibo de telefone verificado é o pré-requisito do resgate.
- **AGENTS §3/§4/§5:** sem site público, telefone não é identidade civil, IP/dispositivo não
  são prova e nenhuma punição automática por sinal isolado.
