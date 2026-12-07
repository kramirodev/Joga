# ADR 0085 — Personalização: tema do app e card do perfil

- **Status:** Aprovada como decisão de produto em 2026-12-07. **Implementação
  PLANNED:** o backend e o app ainda não têm esta separação; nada desta ADR
  está implementado.
- **Data:** 2026-12-07
- **Decisores:** responsável pelo produto (decisão) e equipe técnica.
- **Numeração:** esta ADR ocupa o número **0085**. Conferência em `docs/ADR/`:
  o maior número é 0084 e **0085 estava livre**; nenhum arquivo existente é
  renumerado.
- **Relaciona:** ADR 0043 (temporada, passe e customização), ADR 0029
  (identidade por ícones e catálogo fechado), ADR 0079 (catálogo e passe),
  `docs/BRAND_ASSETS.md`, `docs/ASSETS_SVG_INVENTARIO.md`,
  `docs/PENDENCIAS.md` e `PLANS.md`.
- **Substitui, no que conflitar:** a parte da **ADR 0043 §5/§6** que trata
  “temas” como aparência do app inteiro. Os temas decorativos antigos deixam de
  ser tema do app e passam a ser **opções de card do perfil**. O restante da
  customização da ADR 0043 e as regras de identidade da ADR 0029 permanecem.

---

## 1. Contexto

### 1.1 O que a documentação prevê hoje

**[F]** A ADR 0043 §5 lista **3 temas livres** e **6 temas extras** como itens
de customização; a §6 trata “temas adicionais e cor de destaque” como ajustes
de aparência e densidade da interface. Na prática, um “tema” decorativo pinta o
aplicativo inteiro.

**[F]** A ADR 0029 fixa a identidade visual do jogador em **catálogo fechado**
(ícone, moldura, cor de destaque, ícone de entrada, emote e badge), sem foto de
pessoa, upload livre ou texto no ícone. O `docs/BRAND_ASSETS.md` concentra os
tokens da marca e o `docs/ASSETS_SVG_INVENTARIO.md` o inventário de artes.

### 1.2 O problema: duas escolhas diferentes tratadas como uma

**[D]** **Tema do app** e **card do perfil** são personalizações
**diferentes e independentes**. O tema decide como o aplicativo inteiro
aparece; o card decide a arte que representa o jogador no perfil e no card
compartilhável.

**[D]** Misturar as duas em uma única lista de “temas” faz o jogador acreditar
que escolher um card muda o app — ou que trocar o app muda seu perfil. Também
impede que o card tenha identidade própria, com artes como “card do sol
vermelho” ou “card do noite na quadra”, sem pintar a interface.

**[D]** O dono decidiu separar os dois eixos: o app fica na base claro/escuro;
a coleção decorativa vira card. As artes existentes são reaproveitadas e
nenhuma cor hexadecimal nova é criada fora do design system.

---

## 2. Decisão

### 2.1 Dois eixos independentes

**[D]**

| Eixo | O que é | Onde aparece | O que não afeta |
|---|---|---|---|
| **Tema do app** | Claro ou escuro; base do aplicativo inteiro | Todas as telas, componentes e superfícies | O card do perfil e o card compartilhável |
| **Card do perfil** | Arte/cores do card escolhido | Card do perfil e card compartilhável | O tema, o fundo ou os componentes do app |

- Os dois eixos são **escolhidos, salvos e sincronizados separadamente**.
- Trocar o tema **não altera** o card; trocar o card **não altera** o tema.
- Não existe “tema pacote” que junte as duas escolhas.

### 2.2 Tema do app

**[D]**

- O tema do app tem **apenas claro e escuro**. É a base visual de todo o
  aplicativo.
- **Temas decorativos antigos não existem mais como tema de app.** Eles deixam
  de pintar a interface inteira e passam a ser **opções de card do perfil**.
- A interface usa os **tokens do design system** (`docs/BRAND_ASSETS.md` e
  inventário de assets); não se cria uma paleta hexadecimal nova para um tema.
- Acessibilidade e contraste continuam valendo nos dois temas.

### 2.3 Card do perfil

**[D]**

- O card é uma **coleção de artes/cores do card**, com nomes próprios (ex.:
  “card do sol vermelho”, “card do noite na quadra”).
- O card afeta **somente** o card do perfil e o **card compartilhável**. Não
  muda fundo, navegação, botões ou qualquer tela do app.
- O card usa as **artes existentes** do catálogo. **Não há hex novo fora do
  design system**, nem upload livre de imagem.
- O jogador escolhe um **id de card válido**; o servidor valida contra o
  catálogo vigente.
- O card compartilhável usa a mesma escolha do card do perfil.

### 2.4 Seletor de personalização

**[D]** A tela de personalização separa visualmente:

1. **“Tema do app”** — escolha claro/escuro com prévia do app.
2. **“Card do perfil”** — galeria de cards com **prévia do card** (perfil e
   compartilhável).

As duas seções têm títulos, estados e ações próprios. Não há lista misturada de
“temas” e “cards”, nem um único botão que salve as duas escolhas como se fossem
uma.

### 2.5 Persistência

**[D]**

- O backend guarda **dois campos separados**: `app_theme` (claro/escuro) e
  `profile_card_id` (id do card).
- Cada campo é **salvo e sincronizado separadamente**; atualizar um não
  sobrescreve o outro.
- O card compartilhável lê o mesmo `profile_card_id`.
- A ausência de escolha usa o padrão definido na implementação; a escolha
  explícita sempre prevalece.
- A seleção antiga de um tema decorativo é convertida para o **card
  correspondente** quando a arte existir; o app passa a usar claro/escuro. A
  migração não pode perder a escolha cosmética do jogador.

---

## 3. UX

**PLANNED.** O dono está desenhando a referência visual; o contrato de conteúdo
é o abaixo.

### 3.1 Estrutura

**[D]** A tela “Personalização” tem dois blocos visualmente distintos:

- **Tema do app:** seletor claro/escuro com prévia da interface.
- **Card do perfil:** grade de cards com prévia do card do perfil e do card
  compartilhável.

Cada bloco tem seu próprio estado de carregamento, salvamento e erro. A prévia
do card nunca é usada como prévia do app, e vice-versa.

### 3.2 Prévia e confirmação

**[D]**

- A prévia do card mostra como ele aparece no perfil e no compartilhável.
- A prévia do tema mostra o app na base clara ou escura.
- Selecionar um card não muda o tema da prévia do app.
- Selecionar um tema não muda o card da prévia do perfil.

### 3.3 Estados obrigatórios

**[D]** Cobrir: padrão, selecionado, carregando, salvo, erro de rede, offline,
card indisponível ou fora da versão do catálogo e **claro/escuro** (incluindo a
própria tela de personalização).

### 3.4 Acessibilidade

**[D]** Contraste, foco e legibilidade valem nos dois temas. A arte do card não
pode reduzir o contraste de textos ou controles do app, porque o card não é
usado como fundo da interface.

---

## 4. Backend (PLANNED)

### 4.1 Modelo

**[D]** Esboço:

- `app_theme` — enum de **claro/escuro**, com atualização independente.
- `profile_card_id` — referência ao **catálogo existente** de cards, com
  validação de id e versão.
- Os dois campos ficam na preferência do usuário, mas com **versionamento e
  atualização separados**; não são um único blob de “tema”.
- Nenhuma tabela de hex, paleta livre ou upload de card.

### 4.2 Endpoints

- `GET /me/preferences` — devolve tema do app e card do perfil.
- `PATCH /me/preferences/app-theme` — atualiza somente o tema.
- `PATCH /me/preferences/profile-card` — atualiza somente o card.
- As chamadas são idempotentes e parciais: uma não altera o campo da outra.
- Card inválido, fora do catálogo ou de versão incompatível recebe erro
  estável; o campo anterior permanece.
- O card compartilhável lê `profile_card_id`; o tema do app não entra no card
  compartilhável.

### 4.3 Sincronização

**[D]** Cada campo tem seu próprio estado de sincronização. Conflito de
dispositivos resolve **por campo** (o último valor daquele campo prevalece), sem
sobrescrever o outro eixo. Falha de rede em um campo não desfaz o outro.

---

## 5. Relação com as ADRs

**[D]**

- **ADR 0043 §5/§6:** os “temas” deixam de ser aparência do app inteiro e viram
  **opções de card**. O restante da customização (ícones, molduras, densidade,
  blocos da home, sons, animações) não é alterado por esta ADR.
- **ADR 0029:** o card segue o **catálogo fechado**, sem foto de pessoa, upload
  livre ou texto; a identidade por ícones continua.
- **ADR 0079:** a disponibilidade das artes no catálogo/passe não é redefinida
  aqui; o acesso a cada card existente é questão aberta (§8).
- **`docs/BRAND_ASSETS.md` e `docs/ASSETS_SVG_INVENTARIO.md`:** os tokens e as
  artes existentes são a fonte; esta ADR não cria hex nem asset novo.

---

## 6. Riscos e mitigação

| Risco | Mitigação |
|---|---|
| **Jogador confundir tema com card** | Dois blocos separados, títulos explícitos e prévias independentes; nunca uma lista única. |
| **Migração perder a escolha antiga** | Mapear tema decorativo para o card correspondente quando a arte existir; fallback explícito e testado. |
| **Contraste ruim no app** | Testar claro/escuro nos componentes; o card não é fundo de tela. |
| **Hex/arte nova fora do design system** | Validar id contra catálogo; usar somente tokens e artes existentes. |
| **Um eixo sobrescrever o outro** | Campos, endpoints e sincronização separados por eixo. |
| **Card antigo sair do catálogo** | Erro estável e fallback para o card padrão, preservando o resto do perfil. |
| **Card compartilhável inconsistente** | O compartilhável lê o mesmo `profile_card_id` do perfil. |
| **Offline com conflito** | Sincronização por campo, com retry e último valor daquele campo. |

---

## 7. Métricas

**[D]** Medir:

| Métrica | Leitura |
|---|---|
| Adoção do tema claro/escuro | Uso real de cada base. |
| Cards selecionados | Interesse na coleção. |
| Prévia → salvamento do card | Se a prévia ajuda a decisão. |
| Compartilhamentos com card | Uso do card compartilhável. |
| Erros de sincronização por campo | Saúde da persistência separada. |
| Migração de temas antigos | Cobertura e fallback. |

---

## 8. Questões abertas (PROPOSED)

**[PROPOSED]** Nada abaixo está decidido.

| # | Questão | Estado |
|---|---|---|
| 1 | Como fica o acesso às antigas artes de tema como card: livre, XP ou passe. | **PROPOSED** |
| 2 | Qual é o tema padrão para quem nunca escolheu (claro ou escuro). | **PROPOSED** |
| 3 | Se o catálogo de cards terá versão própria e como aposentar uma arte. | **PROPOSED** |

---

## 9. O que não está implementado agora

**Nada desta ADR está implementado.** Não existe, hoje:

- separação entre tema do app e card do perfil;
- campos `app_theme` e `profile_card_id` com atualização independente;
- endpoints de tema e card;
- seletor com dois blocos e prévia do card;
- card no perfil e no compartilhável;
- migração dos temas decorativos para cards.

Até a implementação, a personalização continua como está.

---

## 10. Resumo da decisão

| Pergunta | Resposta |
|---|---|
| Tema do app e card são a mesma coisa? | **Não**; são independentes. |
| Quais temas o app tem? | **Claro e escuro**. |
| O que o card afeta? | Só o card do perfil e o compartilhável. |
| Temas decorativos antigos? | Deixam de ser tema do app e viram **opções de card**. |
| O seletor mistura os dois? | **Não**; dois blocos separados, com prévia do card. |
| Como persiste? | `app_theme` e `profile_card_id` separados, salvos e sincronizados por campo. |
| Pode criar hex novo? | **Não**; usa tokens e artes existentes. |
| Está implementado? | **Não. PLANNED** para backend e app. |
