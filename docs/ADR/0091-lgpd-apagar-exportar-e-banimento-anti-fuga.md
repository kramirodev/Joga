# ADR 0091 — LGPD do jogador e banimento anti-fuga

- **Status:** Aprovada pelo dono em 2026-12-09.
- **Relaciona:** ADR 0041 (Trust Factor do jogador), ADR 0047 (painel/moderadores),
  ADR 0050 (credenciais de e-mail), ADR 0086 (faixas de trust).

## 1. Contexto

A conta do jogador reúne contato, biografia, preferências esportivas, região de
busca, disponibilidade e credenciais. O histórico competitivo, financeiro,
fiscal, de ingressos e a moderação precisam sobreviver ao pedido de exclusão.

O banimento precisa impedir a recriação da mesma conta por e-mail, telefone ou
instalação, sem transformar sinais em texto claro nem banir automaticamente
contas que compartilham um aparelho.

## 2. Apagar

O titular autenticado pode apagar a própria conta com confirmação literal
`{"confirm":"APAGAR"}`.

Apagados/anonymizados:

- nome de exibição e biografia (`user_profiles.display_name`, `bio`);
- credenciais de e-mail (`user_emails`), telefone (`user_phones`) e senha
  (`user_passwords`);
- passkeys da conta;
- preferências: `user_sport_profiles`, `availabilities` e `user_regions`
  (região/CEP).

Mantidos:

- a linha `users`, marcada `status='deleted'`, sem `users.email`;
- partidas e resultados;
- ratings e histórico competitivo;
- histórico financeiro, fiscal, ingressos e ledger;
- moderação, denúncias e auditoria.

A linha `users` permanece para preservar as referências históricas. O login
deixa de funcionar porque as credenciais são removidas. O CPF e snapshots
fiscais seguem a regra de retenção financeira/fiscal; não são apagados nesta
decisão.

Conta suspensa ou com sinal de restrição ativo não pode apagar os dados
(`403 account_restricted`). O endpoint usa sessão autenticada mesmo para conta
suspensa, mas não executa o apagamento.

## 3. Exportar

`GET /me/privacy/export` devolve apenas dados do próprio titular:

- nome, biografia e tema;
- e-mails, presença de telefone (sem número/hash), região/CEP e preferências;
- referências de partidas, reservas, pagamentos, lotes e extrato de ingressos.

Nunca devolve dados de terceiros, senhas, tokens, hashes de sinal/telefone ou
segredos. Como o telefone é persistido apenas como HMAC, o export confirma sua
presença e instantes, sem reconstruir o número.

## 4. Banimento anti-fuga

Dois níveis:

- **temporário:** `users.status='suspended'` e `suspended_until` preenchido;
- **permanente:** `users.status='suspended'` e `suspended_until=NULL`.

Banir revoga todas as sessões e cria alvos de restrição para todos os sinais
conhecidos da conta:

- e-mail(s) ativo(s), hasheados com HMAC;
- telefone(s) ativo(s), já persistidos como HMAC;
- instalações/dispositivos conhecidos, hasheados com HMAC.

A tabela `user_installation_signals` guarda `user_id`, `installation_hash`,
`first_seen` e `last_seen`; é alimentada no cadastro e no login quando o header
`X-Installation-Id` está presente. A tabela `user_restriction_targets` guarda
tipo, hash, criação e revogação; a API administrativa lista apenas tipo e
instantes, nunca o hash.

Cadastro por e-mail/telefone ou instalação restrita responde genericamente
`account_restricted`, sem revelar qual sinal bateu. Login de conta suspensa ou
com instalação restrita responde `403 account_restricted` e não emite sessão.

Desbanir reativa a conta, limpa `suspended_until`, revoga os alvos ativos e
mantém o histórico.

Contas já existentes que compartilham um sinal **não** são suspensas
automaticamente: o admin decide, evitando falso positivo de aparelho
compartilhado. A decisão fica no audit log.

A contestação é feita por suporte humano; não existe fluxo automático de
recurso para restrições de sinal.

## 5. Bootstrap

`GET /me/bootstrap` expõe `privacy.can_delete_account`. O app usa o booleano
para esconder a tela de apagar dados quando a conta está suspensa ou tem sinal
de restrição ativo, sem receber o motivo interno.
