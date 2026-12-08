# ADR 0088 — Upload de foto de avatar com moderação automática e storage de objetos

- **Status:** Proposto em 2026-12-07 (implementação no backend nesta rodada).
- **Data:** 2026-12-07; atualizado em 2026-12-08.
- **Decisores:** responsável pelo produto e equipe técnica.
- **Relaciona:** `backend/app/api/v1/avatar.py`;
  `backend/app/modules/avatar/`; `backend/app/modules/venues/storage.py`;
  supersede a ADR 0073 (importação temporária de avatar).

## Contexto

O perfil não tinha foto real e o beta usou uma importação temporária de foto de
perfil (ADR 0073, superada). Esse caminho dependia de raspagem de página pública,
não era integração oficial e não serve para o produto. A decisão do dono é
aposentar aquela importação por completo: o jogador envia a própria foto e essa
é a única origem de foto real. Foto enviada por usuário é conteúdo público:
publicar sem moderação automática é inaceitável, e moderação que "passa" quando
o provedor cai é pior que não ter moderação.

## Decisões

1. **Contrato:** `POST /api/v1/me/avatar`, autenticado como os demais `/me/*`,
   `multipart/form-data` com o campo `file`. Resposta:
   `{source: "upload", avatar_url, width, height, size_bytes}`, onde
   `avatar_url` é a rota interna autenticada
   `/api/v1/users/{id}/avatar/content`. A importação temporária foi removida:
   não há rota, flag ou schema de importação.
2. **Validação da imagem:** teto de 5 MB (`JOGA_AVATAR_UPLOAD_MAX_BYTES`),
   limite de pixels (`JOGA_AVATAR_UPLOAD_MAX_PIXELS`), bytes mágicos +
   decodificação real pelo Pillow e reencode obrigatório para **JPEG 512×512**
   com recorte central quadrado, sem EXIF/ICC. Nada do arquivo original é
   gravado. Códigos estáveis: `avatar_too_large` (413),
   `invalid_avatar_image` (422).
3. **Moderação obrigatória e fail closed:** Azure AI Content Safety Image API
   (`POST {endpoint}/contentsafety/image:analyze?api-version=2024-09-01`).
   Reprova `Sexual >= JOGA_AVATAR_NSFW_THRESHOLD` (2) ou
   `Violence >= JOGA_AVATAR_VIOLENCE_THRESHOLD` (4) com `avatar_rejected` (422).
   Timeout, erro de transporte, status diferente de 200 ou resposta sem as duas
   categorias resultam em `avatar_moderation_unavailable` (503) e **nada** é
   gravado. A imagem e o base64 nunca entram em log, erro ou auditoria.
4. **Flag desligada:** `JOGA_AVATAR_UPLOAD_ENABLED=false` é o padrão e responde
   `404 avatar_upload_disabled` sem ler o arquivo e sem chamar rede.
5. **Configuração que falha no boot:** ligar a flag sem
   `JOGA_AZURE_CONTENT_SAFETY_ENDPOINT` e `JOGA_AZURE_CONTENT_SAFETY_KEY` faz o
   boot recusar a configuração. A rota também falha fechada se a configuração
   desaparecer em runtime. Nenhum segredo tem valor padrão versionado nem
   aparece em mensagem de erro.
6. **Persistência:** `user_avatars` com `source='upload'`, `storage_key`,
   `content_type`, `size_bytes`, `width`/`height`; o avatar anterior é
   substituído e o objeto antigo é apagado quando o storage responde. A tabela
   guarda apenas `source` (`preset` ou `upload`), arquivo e `updated_at`.
7. **Storage:** Protocol `PhotoStorage` já existente. `JOGA_AVATAR_STORAGE=local`
   (padrão de desenvolvimento) usa disco privado; `supabase` usa a REST do
   Supabase Storage (`PUT/GET/DELETE /storage/v1/object/{bucket}/{key}`) com
   `Authorization: Bearer <service_role>`. O bucket configurado por
   `JOGA_SUPABASE_AVATAR_BUCKET` (padrão `avatars`) **precisa existir e ser
   privado**. A leitura é sempre stream de bytes pela rota autenticada do
   backend; o cliente nunca recebe URL do bucket nem a service role.
8. **Limite de corpo:** o middleware de corpo usa um teto próprio para o
   caminho de upload (5 MB + folga do multipart), sem afrouxar o limite global
   das demais rotas.
9. **Cooldown de troca:** depois de haver foto armazenada, uma nova troca só é
   aceita após `JOGA_AVATAR_CHANGE_COOLDOWN_DAYS` dias (padrão 5; `0` desliga),
   contados a partir de `user_avatars.updated_at`. Dentro da janela a resposta é
   `429 avatar_change_cooldown`, com `Retry-After` em segundos e `retry_at`
   ISO-8601 no `detail`. A checagem acontece antes de decodificar a imagem e de
   chamar Azure/storage. O primeiro avatar (linha ausente ou `storage_key`
   nulo) é sempre permitido. A regra vale só para upload; leitura e listagem
   não a aplicam.

## Consequências

- O dono precisa criar o recurso Azure AI Content Safety e o bucket privado no
  Supabase, e configurar as variáveis no ambiente; sem isso a flag fica
  `false` e o endpoint responde desligado.
- Custo externo por upload moderado; o provedor é o único caminho de
  publicação de foto de usuário. O cooldown de 5 dias limita a frequência de
  chamadas por jogador à quota do Azure.
- O adaptador Supabase é o mesmo contrato do local, então a rota de leitura de
  avatar e os testes não mudam de forma.
- A migração `e3f4a5b6c7d8` apaga linhas de importação e remove
  `source_url`/`imported_at`; não há caminho de importação nem dado a migrar.
