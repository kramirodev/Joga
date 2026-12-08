---
title: Indicação por código
status: PLANNED_CONFIRMED
domain: product
verified_against: 6fa3ae3
verified_at: 2026-12-08
code_paths: []
adr_refs: [ADR-0081, ADR-0082]
supersedes: []
---

# Indicação por código

Contrato da **indicação por código digitável**: um jogador compartilha um código curto e,
quando um convidado cria conta com esse código e joga a primeira partida realizada, o
servidor credita **+1 Chave de Lobby para cada lado**, uma vez por convidado.

**Fonte:** decisão do dono em 08/12/2026. **Estado:** `PLANNED_CONFIRMED` — nenhum código,
tabela ou tela desta feature existe. O que já existe e é reutilizado está na §1.3.

**Rev. 2 — 08/12/2026:** a qualificação deixa de depender de telefone/SMS e passa a ser a
**primeira partida realizada** (regra original da ADR 0082); entram os limites 3/9, o
*install id* e a retenção.

Legenda: **[D]** decisão do dono (08/12/2026), não reabrir. **[C]** decisão de contrato
derivada, necessária para implementar e testar; revisável pelo dono.

---

## 1. Objetivo e escopo

### 1.1 O que é

**[D]** Um programa de indicação com **código digitável no cadastro**:

- cada conta tem um código próprio, gerado e mantido pelo servidor;
- o convidado digita o código no cadastro;
- o convite nasce `PENDING`, sem chave;
- o convidado joga a **primeira partida realizada**;
- o servidor credita **1 Chave de Lobby** ao convidante e **1** ao convidado.

**Partida realizada** é a mesma definição do painel e das estatísticas: partida com
`state='FINALIZED'` e participante com presença confirmada (`status='checked_in'`). Partida
cancelada, anulada, expirada, `DISPUTED` ou com `no_show` não conta.

A Chave de Lobby é a da **ADR 0082**: ela libera a abertura de um lobby fechado à fila
casual. Indicação **não** gera ingresso, crédito em dinheiro ou MMR.

### 1.2 O que não é

- **Sem verificação por celular, SMS ou WhatsApp** nesta fase. Não existe meio gratuito, o
  crédito **não** depende disso e nenhum provedor é proposto aqui.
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
| Cadastro por e-mail + senha (beta) | `IMPLEMENTED` | `POST /api/v1/auth/email/*` |
| Cadastro por telefone + OTP + recibo | `IMPLEMENTED` (código); provedor SMS real pendente | `POST /api/v1/auth/phone/challenges`, `.../verify`, `POST /api/v1/auth/registration` |
| Definição de "partida realizada" (`FINALIZED` + `checked_in`) | `IMPLEMENTED` | `backend/app/modules/stats/service.py` |
| Código de indicação, convites e crédito por referral | **não existe** | — |

**Consequência para o app:** o código é oferecido no **cadastro ativo** — e-mail + senha no
beta e telefone quando/se for habilitado. A indicação **não** depende de SMS nem de
verificação de telefone.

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
  deixa de valer; convites já criados não são afetados.

### 2.2 Resgate

- **[D]** O resgate acontece **no cadastro**, por campo opcional do payload, e **só valida
  o código**: cria o convite `PENDING` e não credita nada.
- **[C]** Vale para o cadastro que estiver ativo — e-mail + senha no beta, telefone quando
  habilitado. Não exige telefone verificado nem SMS.
- **[C]** Código inválido, expirado ou já usado **não cria a conta** e **não consome o
  recibo/desafio** do cadastro: o app oferece corrigir o código ou continuar sem indicação.
- **[C]** Não existe endpoint de resgate para conta existente. Quem já tem conta não aplica
  código; a tentativa termina no conflito do cadastro (`email_already_registered` ou
  `phone_already_registered`, 409).
- **[C]** O convite `PENDING` tem **90 dias** para qualificar (prazo sugerido; ver §10). Se
  o convidado não tiver uma partida realizada dentro da janela, o convite vira `EXPIRED` e
  não credita nada.

### 2.3 Uso único

- **[D]** **Uma vez por convidado**: a mesma conta não resgata mais de um código, nunca.
- **[C]** Um código pode ser usado por vários convidados diferentes; o "uso único" é do
  convidado, não do código.
- **[C]** Cada convidado tem no máximo **uma linha de convite na vida**, em qualquer status
  (`PENDING`, `QUALIFIED`, `REJECTED` ou `EXPIRED`). Não há segunda tentativa.
- **[C]** O telefone **não** é chave de uso único nesta fase. Recadastro após exclusão de
  conta é contido pelo limite por instalação e pela revisão (§4).

### 2.4 Crédito

- **[D]** Recompensa: **+1 Chave de Lobby para quem indica e +1 para quem entra**,
  creditada pelo servidor, uma vez por convidado, quando o convidado tem a **primeira
  partida realizada**.
- **[C]** O gatilho é a transição para `FINALIZED` com o convidado `checked_in`, ou um
  evento/worker idempotente equivalente. A partida pode ser de qualquer modalidade.
- **[C]** A partida precisa ter sido realizada **dentro da janela do convite** (§2.2). O
  processamento pode ser posterior; o que conta é a data de finalização da partida.
- **[C]** O crédito é assíncrono em relação ao cadastro. O cadastro responde `pending`; as
  chaves aparecem depois, na carteira e em `GET /me/referral`.
- **[C]** Quando os dois lados estão elegíveis, as duas chaves nascem `AVAILABLE` no mesmo
  commit, com `source='referral'` e `source_ref` único por convite e lado
  (`referral:<invite_id>:referrer` / `referral:<invite_id>:invitee`).
- **[C]** A chave usa a **temporada ativa** no momento do crédito (`season_id`) e vence no
  fim dela, como as chaves do passe (ADR 0082 §2.4). Os 30 dias são do **código**, não da
  chave.
- **[C]** Se não houver temporada ativa, o convite fica `QUALIFIED` com as chaves pendentes,
  concedidas na abertura da temporada por reprocessamento idempotente.
- **[D]** O crédito ao convidante respeita **3 convidados qualificados por mês de
  calendário** e **9 por temporada** (temporada de 3 meses; o limite de temporada é o
  **teto**). O mês é o calendário, não uma janela móvel de 30 dias; só convites
  `QUALIFIED` contam, pela data de qualificação (UTC).
- **[D]** O limite é **por conta do convidante**: é ele quem tem o teto, não o convidado.
- **[C]** O limite é verificado **na qualificação** (quando o crédito acontece), não no
  cadastro. Um convite `PENDING` pode ser criado mesmo com o teto cheio; ele será rejeitado
  se o teto continuar cheio quando qualificar.
- **[C]** Depois de concedida, a chave segue o ciclo da ADR 0082 (reserva, consumo,
  devolução, expiração). Indicação não cria regra paralela.

### 2.5 Casos de borda decididos

| Situação | Regra |
|---|---|
| Convidado **nunca joga** | Convite `PENDING` até 90 dias; depois `EXPIRED`, sem crédito. |
| Partida **cancelada, anulada ou expirada** | Não conta; o convite continua `PENDING` até a janela fechar. |
| Partida **`DISPUTED`** | Não conta enquanto disputada; se virar `FINALIZED` com presença dentro da janela, conta. |
| Partida **`FINALIZED` com `no_show`** do convidado | Não conta. |
| Convidado **já tem conta** | Não resgata nada; o cadastro falha com `email_already_registered`/`phone_already_registered` (409). |
| **Autoindicação na mesma conta** | Impossível por construção (`CHECK referrer <> invitee` + convite único). |
| **Autoindicação em segunda conta** | Sem telefone não há prova de pessoa. O servidor compara o *install id* do convidado com o último *install id* do dono do código, quando o app o envia (§5.1); igual → `REJECTED` com `referral_self`. Sem o header, valem o limite por instalação e a revisão. |
| Convidante **banido/suspenso antes ou no** crédito | O convidado recebe a chave; o convidante **não** recebe. Nada sobre o estado do convidante é revelado. |
| Convidante **banido depois** do crédito | A chave já concedida **não é estornada automaticamente**. Revogação é ação operacional auditada, fora desta fase. |
| Convidado **suspenso/banido** na qualificação | O convite fica `PENDING` e é reavaliado; se não voltar até a janela fechar, expira sem crédito. |
| Convidante **atingiu o limite** na qualificação | Convite `REJECTED` com `referral_limit`; ninguém recebe. |
| Código **rotacionado** | Código antigo responde `invalid_referral_code`; convites anteriores permanecem. |
| Convidado **exclui a conta** antes de qualificar | Convite removido em cascata; ninguém recebe. |

---

## 3. Fluxos

### 3.1 Convidado

1. Abre o app sem conta e escolhe o cadastro disponível (e-mail + senha no beta).
2. Informa o **código** (opcional) no cadastro e conclui
   (`POST /api/v1/auth/email/register` no beta, ou `POST /api/v1/auth/registration` quando
   o cadastro por telefone estiver habilitado).
3. O servidor valida o código e cria o convite `PENDING`. A resposta `201` traz
   `referral.status = "pending"` e **nenhuma chave** é creditada.
4. O convidado joga uma partida que termina `FINALIZED` com presença confirmada.
5. O servidor qualifica o convite e credita as duas chaves. O app mostra o resultado na
   carteira/indicação na próxima leitura.

Nada é creditado antes do passo 5. O convite é uma promessa, não uma chave.

### 3.2 Convidante

1. Na tela de **Chaves** (carteira), toca no card **"Indicar amigos"**.
2. O app lê `GET /api/v1/me/referral` e mostra o código, a validade, quantos convidados
   estão pendentes/qualificados e quantas chaves vieram de indicação.
3. Ações: **copiar** e **compartilhar** pelo share sheet do sistema (texto com o código,
   sem link e sem URL).
4. O status é atualizado ao abrir/atualizar a tela. Não há push de qualificação nesta
   fase.

**Sem link não há rastreio de convite enviado.** A tela só mostra quem resgatou o código;
não existe "convite enviado" antes do cadastro.

---

## 4. Antiabuso

### 4.1 Regras

- **[D]** Uso único por **conta do convidado**.
- **[D]** Limite por **conta do convidante**: 3 convidados qualificados por mês de
  calendário e 9 por temporada (teto).
- **[D]** Limite por **dispositivo/instalação**, com *install id* aleatório gerado no app no
  primeiro uso (UUID, sem permissão, sem PII) e guardado no servidor **só como hash**.
- **[D]** Nunca usar *advertising id* ou IMEI como identificador.
- **[D]** **Sem verificação por celular/SMS/WhatsApp**; o telefone não é gatilho nem limite
  principal.
- **[D]** Validade de **30 dias** do código; o convite `PENDING` vale até a primeira partida
  realizada dentro da janela (§2.2).
- **[D]** **Só a partida realizada credita**: jogar de verdade é o custo que separa convite
  legítimo de farm.
- **[D]** **Rate limit** no resgate.
- **[D]** Código **sem PII**.
- **[D]** Retenção do convite e dos hashes **enquanto a conta do convidado existir**;
  apagar na exclusão da conta (LGPD), mantendo apenas o que a lei exigir.

### 4.2 Sinais e limites

| Mecanismo | Papel | Observação |
|---|---|---|
| Conta do convidante (convidados qualificados) | Limite **duro**: 3/mês de calendário, 9/temporada (teto) | Só `QUALIFIED` contam, pela data de qualificação (UTC). Serializado por lock na linha do código do convidante. |
| Conta do convidado | Limite **duro** de uso único | Um convite por conta, em qualquer status. |
| Instalação do convidado (`invitee_installation_hash`) | Limite **duro** com o **mesmo teto da conta** [C] | Soma todas as contas que usam a instalação. Sem *install id* no payload, não se aplica; conta e limites da conta continuam valendo. |
| Partida realizada | **Prova de custo** | Sem partida `FINALIZED` com presença, não há chave. |
| IP | **Sinal** e rate limit de requisições | Nunca decide sozinho (CGNAT, escola, lan house). |
| Rajada de cadastros, e-mails descartáveis, mesma instalação, contas que nunca jogam | **Sinais** para revisão | Não bloqueiam automaticamente sem combinação com limite duro. |

- O teto de temporada **prevalece**: uma temporada que atravessa meses de calendário não
  passa de 9, mesmo que algum mês tenha menos de 3.
- O teto por instalação é decisão derivada **[C]**: o dono decidiu que há limite por
  dispositivo, mas não fixou número; este contrato aplica o mesmo 3/9 da conta até revisão.
- O *install id* pode ser trocado ao reinstalar o app; ele é um atrito, não identidade.

### 4.3 Regras de segurança

- **IP e instalação não são prova** de pessoa única (AGENTS §4). Nenhum dos dois autoriza
  sozinho uma punição.
- **Nunca bloquear somente por IP.** O limite por IP existe para conter força bruta e spam
  de requisições; a rejeição de um resgate por suspeita exige mais de um sinal ou limite de
  conta/instalação.
- Denúncia isolada não gera punição automática (AGENTS §5).
- Casos suspeitos vão para revisão humana; créditos já concedidos não são estornados em
  silêncio.
- Falso positivo (instalação compartilhada, aparelho revendido) é liberado por revisão
  manual auditada, nunca por regra automática.
- O servidor é a única fonte de validade, elegibilidade, crédito e idempotência. O app não
  decide nada disso e não é confiável.

---

## 5. Contrato de API

### 5.1 `GET /api/v1/me/referral`

Autenticado (`Authorization: Bearer`). Sem parâmetro de conta: o servidor usa apenas o
token. Não existe rota para ler o código de outra pessoa.

Headers opcionais: `X-Installation-Id` (o mesmo *install id* opaco do cadastro). Quando
presente, o servidor guarda só o hash no código do dono e o usa na checagem de
autoindicação (§2.5).

**200:**

```json
{
  "code": "JG7K2M4P",
  "expires_at": "2027-01-07T12:00:00Z",
  "invitees": {"pending": 2, "qualified": 3, "rejected": 0, "expired": 1},
  "keys_credited": 3,
  "quota": {
    "month": {"used": 2, "limit": 3},
    "season": {"used": 5, "limit": 9}
  }
}
```

| Campo | Uso |
|---|---|
| `code` | Código canônico (8 caracteres, sem separador). |
| `expires_at` | Fim dos 30 dias; depois disso um novo código é emitido na próxima leitura. |
| `invitees` | Contagem de convidados que resgataram, por estado. Não inclui convites enviados. |
| `keys_credited` | Chaves que o chamador recebeu por indicação (todas as concessões `source='referral'`). |
| `quota` | Uso e teto do mês de calendário e da temporada; `used` conta só `QUALIFIED`. |

- `401 invalid_token` sem sessão válida.
- A leitura pode rotacionar o código vencido (**side effect idempotente**, um código ativo
  por conta).
- Autorização negativa: o token de A nunca devolve dados de B; não há `user_id` aceito.

### 5.2 Resgate no cadastro

```http
POST /api/v1/auth/email/register     # beta
# ou POST /api/v1/auth/registration  # telefone, quando habilitado
Content-Type: application/json

{
  "challenge_id": "3f6c2c1e-9a6b-4f0e-9a54-1c2b3d4e5f60",
  "email": "jogador@example.com",
  "password": "uma frase longa e fácil de lembrar",
  "display_name": "Jogador",
  "device_name": "Moto G",
  "platform": "android",
  "referral_code": "JG7K2M4P",
  "installation_id": "9c1e7f52-8b3a-4f1d-9c2e-7a6b5d4c3e21"
}
```

- `referral_code` é **opcional**; ausente ou vazio não altera o cadastro.
- `installation_id` é **opcional**, mas o app novo deve enviar: UUID aleatório gerado no
  primeiro uso, sem permissão e sem PII. Sem ele, só o limite por conta se aplica.
- O resgate **não credita**: cria o convite `PENDING` e devolve `201` com:

```json
"referral": {"status": "pending"}
```

- O crédito é assíncrono e aparece depois em `GET /me/referral` e na carteira.
- Se a autoindicação for detectada pelo *install id* do dono do código (§2.5), a conta é
  criada e a resposta traz `{"status": "rejected", "reason_code": "referral_self"}`.

### 5.3 Erros

Códigos que impedem o cadastro (conta não criada, recibo/desafio preservado):

| HTTP | Código | Quando |
|---:|---|---|
| 422 | `invalid_referral_code` | Formato inválido, código desconhecido, revogado ou de conta removida. Não revela o motivo. |
| 409 | `referral_expired` | Código fora dos 30 dias. |
| 409 | `referral_already_used` | O convidado já tem convite registrado, inclusive de tentativa anterior; não há segundo resgate. |
| 429 | `rate_limited` | Excesso de tentativas de resgate; `Retry-After` quando aplicável. |

Estados de convite que **não** são erro de cadastro:

| Estado / `reason_code` | Quando |
|---|---|
| `PENDING` | Cadastro aceitou o código; aguarda a primeira partida realizada. |
| `QUALIFIED` | Primeira partida realizada; chaves concedidas (ou pendentes de temporada). |
| `REJECTED` + `referral_self` | Autoindicação detectada pela instalação do dono do código. |
| `REJECTED` + `referral_limit` | Teto por conta ou por instalação atingido na qualificação. |
| `EXPIRED` | Nenhuma partida realizada dentro dos 90 dias; sem crédito. |

- Nenhum erro revela nome, tag, telefone ou estado de moderação do convidante.
- `referral_self` e `referral_limit` são resultados da qualificação, não falhas de cadastro:
  o convidado já tem conta quando eles aparecem.

### 5.4 Idempotência e concorrência

- **Cadastro:** o recibo/desafio é de uso único; repetir o `POST` responde `400
  invalid_receipt`. `UNIQUE (invitee_user_id)` garante um convite por convidado mesmo com
  requisições concorrentes.
- **Crédito único por lado:** `UNIQUE` parcial em `lobby_keys(source_ref)` para
  `source='referral'` garante uma chave por convite e lado.
- **Qualificação idempotente:** o evento de partida pode chegar mais de uma vez (retry,
  replay, backfill). O convite é travado (`FOR UPDATE`), a transição `PENDING → QUALIFIED`
  acontece uma vez e a segunda execução é no-op.
- **Limite sob concorrência:** a contagem e a concessão travam a linha do código do
  convidante, serializando qualificações do mesmo convidante. Convidantes diferentes não
  disputam lock.
- **Backfill:** um job procura convites `PENDING` com partida realizada dentro da janela e
  qualifica de forma idempotente.
- **Repetição da concessão:** idempotente pelo `source_ref`; a segunda execução não cria
  chave nova.

### 5.5 Autorização

- `GET /me/referral`: sessão obrigatória; só o próprio código, convidados e chaves.
- Cadastro: público, mas só consome um recibo/desafio válido.
- Não existe rota de busca por código, listagem de convidados de terceiros, nem parâmetro
  de `user_id`.
- O código não é credencial de login.
- O crédito é decidido pelo servidor a partir do estado da partida; o cliente não envia
  "partida realizada" nem "crédito".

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
| `owner_installation_hash` | char(64) | `NULL`; HMAC do último *install id* do dono, para a checagem de autoindicação |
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
| `referrer_user_id` | uuid | FK `users.id`, `ON DELETE CASCADE`, `NOT NULL` |
| `invitee_user_id` | uuid | FK `users.id`, `ON DELETE CASCADE`, `NOT NULL`, `UNIQUE` |
| `invitee_installation_hash` | char(64) | `NULL`; HMAC do *install id* enviado no cadastro |
| `status` | text | `PENDING`, `QUALIFIED`, `REJECTED` ou `EXPIRED` |
| `reason_code` | text | `NULL` fora de `REJECTED`; senão `referral_self` / `referral_limit` |
| `season_id` | uuid | FK `seasons.id`, `NULL`; temporada da qualificação |
| `qualified_match_id` | uuid | FK `matches.id`, `NULL`; partida que disparou o crédito |
| `created_at` | timestamptz | `NOT NULL` |
| `expires_at` | timestamptz | `NOT NULL`, `created_at + 90 dias` |
| `qualified_at` | timestamptz | `NULL`; preenchido na qualificação |

Constraints:

- `CHECK (referrer_user_id <> invitee_user_id)`.
- `CHECK (status IN ('PENDING', 'QUALIFIED', 'REJECTED', 'EXPIRED'))`.
- `CHECK ((status = 'REJECTED') = (reason_code IS NOT NULL))`.
- `CHECK (status <> 'QUALIFIED' OR (qualified_at IS NOT NULL AND qualified_match_id IS NOT NULL))`.
- `CHECK (expires_at > created_at)`.
- Índice `(referrer_user_id, status, qualified_at)` para contagem e tela.
- Índice `(invitee_installation_hash, qualified_at)` para o limite por instalação.
- Sem telefone, sem nome, tag, e-mail ou IP.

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

- A política de retenção definida em 08/12 — apagar com a conta, mantendo só o exigido por
  lei — passa a valer para o **convite** e para o `invitee_installation_hash`:
  guardados **enquanto a conta do convidado existir** e removidos na exclusão da conta
  (cascata).
- `owner_installation_hash` segue a vida do código e da conta do dono.
- A chave já concedida **não** é removida quando o convite é apagado: ela é um direito do
  jogador e vive em `lobby_keys`.
- Sem telefone em claro, sem nome, tag ou e-mail em nenhuma tabela de indicação.

---

## 7. Eventos de analytics

Emitidos **pelo servidor**, sem PII (sem telefone, nome, tag, e-mail, IP em claro ou código
completo). `user_id`/`invite_id` são UUIDs internos.

| Evento | Quando | Propriedades |
|---|---|---|
| `referral_code_viewed` | Tela de Chaves/Indicação aberta | `user_id`, `pending_count`, `qualified_count` |
| `referral_code_copied` | Copiar ou compartilhar | `user_id`, `method` (`copy`/`share`) |
| `referral_code_rotated` | Código vencido trocado na leitura | `user_id`, `reason` (`expired`) |
| `referral_redeemed` | Cadastro aceitou o código (convite `PENDING`) | `invite_id`, `referrer_user_id`, `invitee_user_id` |
| `referral_qualified` | Primeira partida realizada | `invite_id`, `referrer_user_id`, `match_id` |
| `referral_credit_granted` | Cada chave concedida | `invite_id`, `side` (`referrer`/`invitee`), `key_id` |
| `referral_rejected` | Convite rejeitado | `invite_id`, `reason_code` |
| `referral_invite_expired` | Convite venceu sem partida | `invite_id` |
| `referral_rate_limited` | Resgate barrado por rate limit | `scope`, sem IP em claro |

- Eventos de negócio (`redeemed`, `qualified`, `credit_granted`, `rejected`, `invite_expired`)
  são emitidos na transação; eventos de UI são telemetria e nunca fonte de verdade.
- Não registrar o código, o telefone, o hash ou o IP em claro.

---

## 8. Critérios de aceite e casos de teste

### 8.1 Critérios de aceite

- [ ] Toda conta tem no máximo um código ativo; o código tem 8 caracteres, é único e não
      contém PII.
- [ ] O código vence em 30 dias e é rotacionado pelo servidor na leitura seguinte.
- [ ] O resgate só acontece no cadastro e só cria convite `PENDING`; nenhuma chave nasce
      antes da partida realizada.
- [ ] Só a primeira partida `FINALIZED` com `checked_in` qualifica; cancelada, anulada,
      expirada, `DISPUTED` e `no_show` não contam.
- [ ] Um convidado resgata no máximo um código, para sempre (conta única).
- [ ] O crédito é +1 para cada lado elegível, uma vez por convidado.
- [ ] O convite vence em 90 dias sem partida e não credita.
- [ ] O limite de 3/mês de calendário e 9/temporada vale por conta do convidante, contando
      só `QUALIFIED`.
- [ ] O limite por instalação é aplicado quando o app envia o *install id*.
- [ ] Convidante suspenso/banido não recebe; chave já concedida não é estornada.
- [ ] Nenhuma resposta expõe dados de outra conta.
- [ ] A chave nasce `AVAILABLE`, `source='referral'`, `expires_at` no fim da temporada.
- [ ] Convite e hashes somem na exclusão da conta do convidado, mantendo só o exigido por
      lei.
- [ ] Sem temporada ativa, o cadastro não falha e o crédito é aplicado na abertura.

### 8.2 Casos de teste

| # | Cenário | Esperado |
|---:|---|---|
| 1 | `GET /me/referral` sem token | `401 invalid_token` |
| 2 | A autenticado tenta ler B | Não existe rota/parâmetro; só os dados de A |
| 3 | Geração de código | 8 chars, alfabeto sem ambíguos, `UNIQUE`, sem PII |
| 4 | Dois códigos ativos para a mesma conta | Constraint impede; rotação revoga o anterior |
| 5 | Cadastro com código válido | `201` com `referral: pending`; nenhuma chave |
| 6 | Cadastro sem código | Nenhum convite, nenhuma chave, cadastro normal |
| 7 | Cadastro com código inválido | `422 invalid_referral_code`; conta não criada |
| 8 | Código com 31 dias | `409 referral_expired`; conta não criada |
| 9 | Mesma conta resgata de novo | `409 referral_already_used`; nenhuma chave |
| 10 | Convidado já tem conta | `409 email_already_registered`/`phone_already_registered` |
| 11 | Primeira partida `FINALIZED` + `checked_in` | Convite `QUALIFIED`; +1 chave para cada lado |
| 12 | `FINALIZED` com `no_show` do convidado | Não qualifica; convite segue `PENDING` |
| 13 | Partida `CANCELLED`/`VOIDED`/`EXPIRED` | Não qualifica |
| 14 | Partida `DISPUTED` que vira `FINALIZED` | Qualifica quando finalizar com presença, dentro da janela |
| 15 | 4º convite a qualificar no mesmo mês de calendário | `REJECTED` com `referral_limit`; nenhuma chave |
| 16 | 10º convite a qualificar na temporada (temporada atravessando 4 meses) | `REJECTED` com `referral_limit`, mesmo com mês abaixo de 3 |
| 17 | Qualificações simultâneas do mesmo convidante | Lock serializa; teto não estoura |
| 18 | 4ª conta na mesma instalação no mês | `REJECTED` com `referral_limit` |
| 19 | Cadastro sem `installation_id` | Limite por instalação não se aplica; conta/convite seguem |
| 20 | Convidado não joga em 90 dias | Convite `EXPIRED`; nenhuma chave |
| 21 | Evento de partida repetido/replay | Um crédito por lado; segunda execução no-op |
| 22 | Autoindicação com o mesmo *install id* do dono | Convite `REJECTED` com `referral_self`; conta criada; nenhuma chave |
| 23 | Autoindicação sem *install id* | Não detectável; valem limite por instalação e revisão |
| 24 | Convidante suspenso na qualificação | Convidado recebe 1; convidante 0; convite `QUALIFIED` |
| 25 | Convidante banido depois do crédito | Chave permanece; sem estorno automático |
| 26 | Convidado suspenso na qualificação | Convite segue `PENDING`; expira sem crédito se não voltar |
| 27 | Rate limit de resgate | `429 rate_limited`; sem conta, sem convite |
| 28 | IP sozinho suspeito | Não bloqueia o resgate; no máximo rate limit de requisições |
| 29 | Sem temporada ativa no crédito | Cadastro concluído; convite `QUALIFIED`; chaves na abertura, uma por lado |
| 30 | Replay do `POST` de cadastro | Erro de recibo/desafio já usado; sem convite duplicado |
| 31 | Exclusão da conta do convidado | Convite e hashes removidos; chave concedida permanece |
| 32 | Migração | Constraints de convite único, self, estados, chave única por lado e índices existem no banco de teste |
| 33 | Chave concedida | `source='referral'`, `source_ref` único, `AVAILABLE`, `expires_at` da temporada |

---

## 9. Fora de escopo agora

- Verificação por celular, SMS ou WhatsApp; provedor de SMS; OTP como gatilho de crédito.
- *Advertising id*, IMEI ou qualquer identificador de hardware.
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
| 1 | Confirmar a janela de **90 dias** do convite `PENDING` | Sugestão deste contrato **[C]**; o dono ainda não fixou o prazo. |
| 2 | Teto numérico por **instalação** | O dono decidiu que há limite por dispositivo, mas não fixou número; o contrato aplica 3/9 por analogia **[C]**. |
| 3 | Valores do **rate limit** | Janela e teto por IP e por instalação; números não decididos. |
| 4 | Texto do **compartilhamento** | O que o share sheet envia (sem link); o formato de exibição do código fica com o app. |
| 5 | **Autoindicação em segunda conta** | Sem telefone, só é detectável com o *install id* do dono do código. Confirmar se o app deve enviar `X-Installation-Id` em `GET /me/referral` (é o que torna o `referral_self` real). |
| 6 | Chave já concedida em **banimento posterior** | O contrato assume **sem estorno automático**; confirmar se a operação deve revogar. |

---

## 11. Relação com as ADRs

- **ADR 0082 (Chaves de Lobby):** este contrato usa a chave existente, `source='referral'`
  e o ciclo `AVAILABLE → HELD → CONSUMED`/`EXPIRED`. A decisão de 08/12 **mantém** a
  qualificação da §2.5 — conta nova + primeira partida real — e **remove** a exigência de
  telefone/SMS, que nunca foi implementável de graça. Fixa ainda +1 chave para cada lado,
  código de 30 dias, convite de 90 dias e limites 3/9. O restante da ADR 0082 (criação
  gratuita, reserva/consumo, antiabuso geral) permanece.
- **ADR 0081:** lobby fechado e distribuição na fila continuam como estão; a indicação só
  alimenta a chave.
- **ADR 0015:** o recibo de telefone **não** é pré-requisito deste contrato; fica fora da
  indicação.
- **AGENTS §3/§4/§5:** sem site público, telefone não é identidade civil, IP/instalação não
  são prova e nenhuma punição automática por sinal isolado.

> A base `docs-indicacao` não tem `docs/_meta/OPEN_QUESTIONS.md`; por isso a nota de
> supersessão da ADR 0082 é registrada no próprio contrato e no topo da ADR, sem criar
> arquivo novo.
