---
title: Handoff — UI editorial mobile (protótipo visual)
status: HANDOFF
domain: development
branch: feat/editorial-mobile-visual
verified_against: working-tree
verified_at: 2026-12-06
code_paths:
  - mobile/App.tsx
  - mobile/src/ui/theme.ts
  - mobile/src/ui/kit.tsx
  - mobile/src/ui/editorial.tsx
  - mobile/src/screens/core.tsx
  - mobile/src/screens/venues.tsx
  - mobile/src/screens/season.tsx
  - mobile/src/screens/social.tsx
  - mobile/src/screens/wallet.tsx
  - mobile/src/screens/queue.tsx
  - mobile/src/screens/entrance.tsx
adr_refs: []
supersedes: []
---

# Handoff — UI editorial mobile

Este handoff é para continuar a implementação visual do protótipo
`prototypes/joga-editorial-product-redesign` no app mobile do JOGA. A implementação
começou nesta branch, mas **não está finalizada**. O objetivo desta rodada foi parar,
limpar o ambiente e deixar contexto suficiente para outro agente continuar sem
redescobrir o que já foi feito.

## 0. Leia primeiro, nesta ordem

1. Este documento.
2. `docs/brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md` — design system oficial recebido no
   handoff (fonte de verdade de cor, tipo, espaçamento, forma e movimento).
3. `docs/product/PROTOTIPO_EDITORIAL_GAP_ANALYSIS.md` — o que o protótipo inventou, o
   que o app tem de verdade e o que deve ser substituído.
4. O protótipo:
   `prototypes/joga-editorial-product-redesign/light/<tela>/code.html` e
   `dark/<tela>/code.html`. O `manifest.csv` lista todas as telas e imagens.
5. O código implementado em `mobile/src/ui/theme.ts`, `mobile/src/ui/kit.tsx`,
   `mobile/src/ui/editorial.tsx` e as telas em `mobile/src/screens/`.

Se houver conflito entre este documento e o código, **o código implementado vence** para
estado atual; a referência visual vence para intenção de design. Registre o conflito em
`docs/_meta/OPEN_QUESTIONS.md`.

## 1. Seu papel

Você é o(a) responsável por **implementar o visual do protótipo no app mobile**, não por
inventar um produto novo. O papel tem quatro regras duras:

1. **Fidelidade à referência.** Compare cada tela com o `code.html` claro e escuro do
   protótipo, no celular, lado a lado. Tipografia, hierarquia, respiro, imagens, margens
   e o único vermelho de marca são parte do requisito, não “detalhe”.
2. **Funcionalidade existente é intocável.** Se a tela do app tem um fluxo que o protótipo
   não mostra (fila em duas etapas, níveis, carteira, moderação, etc.), o fluxo continua.
   O visual se adapta ao fluxo, não o contrário.
3. **Não invente dado.** Se o protótipo mostra quadra, placar, ELO, capacidade, selo ou
   preço que a API não tem, use o dado real com rótulo honesto. A lista está na análise de
   lacunas. Nunca crie mock em produção.
4. **Detalhismo de referência.** A diferença entre “parecido” e “fiel” está em 20 px de
   margem, no line-height do Anton, no scrim da foto, no alinhamento do ícone e no estado escuro.
   Trate cada tela como uma comparação pixel a pixel, não como “ficou bom”.

## 2. Estado da branch e do ambiente

- Branch criada: **`feat/editorial-mobile-visual`** (a partir do estado atual da `main`
  suja; ver abaixo).
- **Nada foi commitado.** A árvore tem 234 arquivos alterados/renomeados que já existiam
  antes desta rodada (reestruturação de docs). Não faça `git add .` cego. Os arquivos
  desta rodada estão listados na seção 10.
- Processos foram encerrados no handoff: Metro, Gradle, servidor estático do protótipo,
  emulador. Não há emulador rodando.
- **Não use emulador.** O usuário tem um celular físico conectado:
  - serial `988a1c474636334453`
  - modelo `SM_G950F` (Samsung), Android 9, arm64-v8a.
- O host está em `192.168.0.106` (Ethernet) e o celular alcança esse IP por Wi-Fi
  (`ping` validado). Use **Wi-Fi/LAN**, não `localhost` e não `adb reverse`.
- O Expo Go do celular é 58.0.5 e o projeto é SDK 58.0.26. **Expo Go quebra** com
  `TypeError: Cannot read property 'EventEmitter' of undefined`. Portanto, para ver o app
  de verdade, use o **dev build nativo** `com.anonymous.joga` (já compilado nesta rodada
  para arm64) conectado ao Metro por Wi-Fi.
- A demo API usada foi `https://joga-demo.onrender.com/api/v1`. Login de jogador:
  `jogador@demo.joga.test`; a senha está em `backend/.env.supabase` na variável
  `JOGA_DEMO_SEED_PASSWORD` (não copie a senha para documento/código). A sessão demo pode
  ser invalidada pelo backend; se isso acontecer, o app volta para “Crie sua conta” e você
  precisa entrar de novo.

## 3. Fonte de verdade visual

### 3.1 Protótipo

- Mobile claro: `prototypes/joga-editorial-product-redesign/light/`
- Mobile escuro: `prototypes/joga-editorial-product-redesign/dark/`
- Telas: `0-auth-criar-conta`, `1-jogar-home`, `1-jogar-buscar-partida`,
  `2-partidas-lista`, `2-partidas-detalhe`,
  `3-temporada-visao-geral`, `3-temporada-passe-de-elite-20-recompensas`,
  `4-social-amigos`, `4-social-amigos-variante-2`, `4-social-meu-cla`,
  `4-social-ranking`, `5-perfil-jogador`, `5-perfil-ingressos-carteira`.
- O `code.html` define o visual em Tailwind. Leia as classes, não só o screenshot.
- As imagens ficam em `<tela>/images/` e foram copiadas para
  `mobile/assets/editorial/{light,dark}/`.

### 3.2 Design system

- Documento oficial: `docs/brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md`.
- Implementação dos tokens: `mobile/src/ui/theme.ts`.
- Componentes: `mobile/src/ui/kit.tsx` e `mobile/src/ui/editorial.tsx`.
- Fontes locais: `mobile/assets/fonts/` (Anton + Plus Jakarta Sans, OFL).
- Nada de hex solto em tela. Se faltar um token, adicione em `theme.ts` **e** no YAML do
  design system, com teste de contraste quando for texto.

## 4. O que já foi implementado

### 4.1 Sistema

- Paleta nova em `theme.ts`:
  - claro: `#FFFFFF` / `#F5F5F7` / `#171717` / `#59595E` / `#ECECEE` / `#C62828`.
  - escuro: `#0E0E10` / `#1A1A1F` / `#F5F5F7` / `#A1A1AA` / `#27272D` / `#C62828`,
    com `brandStrong` `#EF4444` para texto pequeno em superfície escura.
- Tipografia: Anton para display/números; Plus Jakarta Sans para corpo. `Txt` escolhe a
  família pelo variant/peso e `Text` aplica a família em textos diretos.
- `Page` ganhou:
  - `brandHeader`: wordmark JOGA + ponto vermelho, ações circulares e voltar à direita.
  - `footer`: CTA fixo fora do scroll.
- `ScreenDef.immersive`: esconde o dock flutuante em telas de detalhe (fila, detalhe de
  partida, trilha, clã, ranking, carteira). Use quando a tela é “de foco”, como no
  protótipo.
- Dock flutuante (tab bar) com borda, sombra no claro e ícone ativo vermelho.
- `Btn`, `Chip`, `Badge`, `Card`, `Seg`, `Progress`, `IconBtn` redesenhados para o
  vocabulário editorial (pílulas, superfícies suaves, sem contorno pesado).
- `editorial.tsx`: `ScreenHero`, `Kicker`, `SectionTitle`, `Muted`, `BottomScrim` e
  `useEditorialArt` (arte por tema).
- Testes de tema atualizados (`theme.test.mjs`), 115 testes verdes.
- Validação desta rodada: `tsc --noEmit` limpo, `eslint .` limpo, `pnpm test` 115/115,
  `expo export --platform android` gerado com sucesso.

### 4.2 Telas (12)

| Protótipo | App (`id`) | Estado |
|---|---|---|
| `0-auth-criar-conta` | `welcome` | Implementada, **imagem a corrigir** |
| `1-jogar-home` | `home` | Implementada |
| `1-jogar-buscar-partida` | `queue` (passo 1) | Implementada; passo 2 preservado |
| `2-partidas-lista` | `matches` | Implementada |
| `2-partidas-detalhe` | `match-detail` | Implementada |
| `3-temporada-visao-geral` | `season` | Implementada |
| `3-temporada-passe-de-elite-20-recompensas` | `season-track` | Implementada com nº real de níveis |
| `4-social-amigos` / `variante-2` | `friends` | Implementada, **usar variante 2** |
| `4-social-meu-cla` | `clan` | Implementada |
| `4-social-ranking` | `ranking` | Implementada |
| `5-perfil-jogador` | `profile-me` | Implementada |
| `5-perfil-ingressos-carteira` | `wallet` | Implementada |

## 5. O que está quebrado ou precisa de correção imediata

### 5.1 Criar conta — imagem (prioridade 1)

A tela `welcome` usa `mobile/assets/editorial/auth.png` em `resizeMode="cover"` dentro de
um `View` full-bleed, com `BottomScrim`. Em 393×852 o resultado mostra um recorte
dominado por “JO” gigante e parte da cabeça da silhueta, e não a composição editorial da
referência.

O que fazer:

1. Abra `prototypes/joga-editorial-product-redesign/light/0-auth-criar-conta/code.html`
   e `dark/.../code.html` e compare o enquadramento (a referência usa a imagem
   `768×1376` com `object-cover object-center` e scrim inferior de 58%).
2. Verifique se o asset copiado é o mesmo da referência e se não houve troca de arquivo.
3. Ajuste o enquadramento no React Native. Opções, em ordem de preferência:
   - `Image` com `resizeMode="cover"` + wrapper com `overflow: hidden` e `transform`
     de escala/translate para escolher o crop (o RN não tem `object-position`).
   - Asset recortado para a proporção do telefone (gerar uma versão 1179×2556 ou
     1080×2340) preservando a silhueta e a tipografia.
   - `resizeMode="contain"` sobre `#111111` com alinhamento superior, se o corte
     continuar comendo a composição.
4. O texto “CRIE SUA CONTA”, o botão vermelho, os termos e o link de login devem
   continuar legíveis sobre o scrim. Não coloque card branco.
5. Teste em 360×800, 393×852 e 412×915, claro e escuro.

### 5.2 Social — usar a variante 2 (prioridade 1)

O usuário pediu explicitamente: **no Social, use a variante 2 nas imagens**.

- A tela `friends` hoje usa `useEditorialArt('social')` (variante 1, grupo de três
  atletas de costas em camaradagem).
- Troque para a variante 2 (`social-alt` / `4-social-amigos-variante-2`):
  - claro: `tres-atletas-de-costas-sentados-no-banco-antes-do-jogo.png`;
  - escuro: o protótipo **não** tem uma versão escura dessa cena; a pasta dark da
    variante 2 contém o grupo da variante 1. Não troque silenciosamente: ou gere um
    recorte escuro da cena do banco, ou registre a decisão em `OPEN_QUESTIONS.md` e use
    a mesma cena com tratamento escuro.
- Mantenha a hierarquia: foto full-bleed (margem horizontal negativa de 20 px), scrim
  inferior na cor da página, `Kicker` sobre o scrim (não sobre a foto crua), título
  `SOCIAL` em Anton e subtítulo. A margem atual `marginTop: -64` foi um ajuste; valide
  que o kicker não cai sobre a imagem sem scrim.
- A foto deve manter a estética P&B, sem logos de marca.

### 5.3 Imagens e margens — auditoria geral

- O componente `ScreenHero` tem `artWidth`, `artHeight`, `artRight`, `titleWidth`,
  `titleSize`, `titleLines`, `minHeight`. Esses parâmetros existem porque cada arte do
  protótipo tem um enquadramento diferente. Não use os defaults em todas as telas.
- Regra de ouro: a arte é fundo (renderizada antes do bloco de texto), mas se ela for
  opaca e invadir o texto, **reduza a largura / afaste para a direita / use scrim**. Não
  deixe texto sobre bola escura ou perna de atleta.
- Margens: 20 px de gutter de página (24 px no auth), 16 px de padding de card, 24 px de
  gap entre seções, 48 px de respiro de seção. Verifique cards e listas.
- Títulos display: line-height 0.88–0.95; `titleLines={1}` com `adjustsFontSizeToFit`
  quando a palavra é longa (ex.: `PARTIDAS`). Evite quebrar “PARTIDA / S”.
- Números de tempo, XP, ingressos, posição e placar sempre `tabular-nums`.

### 5.4 Tema escuro — reauditar estados

Já corrigimos alguns bugs encontrados no celular:

- `Btn` default: texto estava branco sobre pill branca no escuro; agora usa `palette.bg`.
- `Chip` selecionado: fundo `ink` claro + texto `onInk` claro; agora usa `surface3`/`ink`.
- Card de formato selecionado na fila: mesmo problema; corrigido.
- Pill “PROVISÓRIO” do perfil: texto branco sobre pill branca; corrigido.

Ainda assim, faça uma varredura por padrões `backgroundColor: palette.ink` +
`color: palette.onInk` em telas sem referência, e por `palette.brandInk` sobre `lime`
(claro) no escuro. Teste `Seg`, `Badge tone="ink"`, `Input`, `Notice`, `Toggle`,
`Check`, `Switch`, `TabBar`, `BottomSheetFrame` e estados de erro.

### 5.5 Telas sem referência

O protótipo cobre 12 telas. O app tem mais de 100. Elas herdaram tokens/componentes, mas
**não foram desenhadas uma a uma**. O usuário pediu para consumir o design system
principalmente nelas. Prioridade sugerida:

1. Login, onboarding 1–3, termos, código de e-mail, passkey.
2. Fila passo 2, buscas ativas, lobby, chat do lobby.
3. Quadras, detalhe da quadra, reserva, pagamento Pix, check-in, resultado, disputa.
4. Missões, insígnias, inventário, resgate.
5. Descobrir/criar clã, membros, configurações, chat do clã, notificações.
6. Configurações, acessibilidade, segurança, privacidade, LGPD, suporte.
7. Carteira: extrato, custo, checkout, passe, reembolso.

Diretriz: não invente uma segunda linguagem. Use `Page` com `brandHeader`/`footer` quando
a tela for de foco; `Card` para blocos; `Btn`/`Chip`/`Badge` existentes; `Kicker`,
`SectionTitle` e `Muted` para hierarquia. Se precisar de um componente novo, crie em
`editorial.tsx` e documente no design system.

## 6. Regras de dado real (não invente)

Consulte a tabela completa em `docs/product/PROTOTIPO_EDITORIAL_GAP_ANALYSIS.md`.
Resumo do que o protótipo mostra e o app **não** tem:

- quadra, formato, preço e capacidade por partida em `MatchSummary`;
- placar por time e variação de ELO por partida;
- selos/streak/verificação de clã;
- total do catálogo de insígnias (“4 a conquistar”);
- ELO bruto e delta de posição;
- contagem de solicitações de amizade e lista de bloqueados na UI (a API existe);
- “Passe de Elite” como compra única (o app tem assinatura trimestral).

O que a UI faz hoje: usa data/hora, estado, participantes, presença, divisão, posição,
trofés, XP, lotes, assinatura e status reais. Mantenha essa honestidade.

## 7. Design system — como consumir

- **Cor:** só tokens de `theme.ts`. O vermelho `#C62828` é o único acento; no escuro,
  texto pequeno de marca usa `brandStrong #EF4444`. Sem glow, sem gradiente colorido.
- **Tipo:** `display`/`h1`/`h1xl`/`h2`/`num` = Anton; `h3`/`lead`/`sub`/`tiny`/`label` =
  Plus Jakarta Sans. Títulos display em caixa alta; UI funcional em caixa de frase.
- **Espaço:** grid de 4/8; gutter de página 20 (auth 24); card 16; seção 24–48.
- **Forma:** botão/chip/badge = pill 999; card 16; painel 24; input 12.
- **Elevação:** tom + hairline antes de sombra. Sombra só no dock/superfícies flutuantes.
- **Foto:** P&B, alto contraste, sem marca de terceiros. Scrim vertical para texto sobre
  foto.
- **Movimento:** 100 ms estado, 220 ms entrada, 150 ms saída; só transform/opacity/cor;
  respeite `reducedMotion`.
- **Conteúdo:** pt-BR, direto, verbo primeiro (“Criar conta com e-mail”, “Entrar”,
  “Confirmar”). Sem “OK” genérico.

## 8. Como rodar no celular por Wi-Fi (sem emulador)

### 8.1 Metro

No host, a partir de `mobile/`:

```powershell
. C:\prog\joga\.tools\joga-env.ps1
$env:EXPO_PUBLIC_API_URL='https://joga-demo.onrender.com/api/v1'
$env:REACT_NATIVE_PACKAGER_HOSTNAME='192.168.0.106'
pnpm exec expo start --lan
```

O CLI pode imprimir `http://localhost:8081`; o servidor escuta em todas as interfaces.
O endereço para o celular é `exp://192.168.0.106:8081`. **Não use `adb reverse`.**

Teste a rede do celular:

```powershell
adb -s 988a1c474636334453 shell ping -c 2 192.168.0.106
```

### 8.2 App nativo (necessário, porque o Expo Go quebra)

O app de debug é `com.anonymous.joga`. Para ele buscar o bundle por Wi-Fi, configure o
host de debug no aparelho:

1. Abra o app, agite o celular e abra o Dev Menu.
2. “Settings” → “Debug server host & port for device” → `192.168.0.106:8081`.
3. Recarregue.

Alternativa por `adb` (app debuggable):

```powershell
# prefs.xml local
# <?xml version='1.0' encoding='utf-8' standalone='yes' ?>
# <map><string name="debug_http_host">192.168.0.106:8081</string></map>
adb -s 988a1c474636334453 push prefs.xml /data/local/tmp/prefs.xml
adb -s 988a1c474636334453 shell run-as com.anonymous.joga mkdir -p shared_prefs
adb -s 988a1c474636334453 shell run-as com.anonymous.joga cp /data/local/tmp/prefs.xml shared_prefs/com.anonymous.joga_preferences.xml
adb -s 988a1c474636334453 shell am force-stop com.anonymous.joga
adb -s 988a1c474636334453 shell am start -n com.anonymous.joga/.MainActivity
```

Observação: no handoff o build arm64 foi concluído, mas a instalação/abertura foi
interrompida pelo pedido de “pare tudo”. O APK está em
`mobile/android/app/build/outputs/apk/debug/app-debug.apk` (ou em `C:\j\...` após o
workaround). Reinstale com `adb install -r` se necessário.

### 8.3 Build no Windows (arm64) — workaround de path

O build arm64 falha em `C:\prog\joga\mobile` por causa do
`CMake ... react_codegen_safeareacontext.dir\C_\prog\joga\mobile\...` (MAX_PATH). O que
funcionou foi um **junction curto**:

```powershell
New-Item -ItemType Junction -Path C:\j -Target C:\prog\joga\mobile
cd C:\j
$env:JAVA_HOME='C:\prog\joga\.tools\jdk-17.0.21+9'
$env:ANDROID_HOME='C:\prog\joga\.tools\android-sdk'
$env:ANDROID_SDK_ROOT='C:\prog\joga\.tools\android-sdk'
pnpm exec expo run:android --no-bundler --device 988a1c474636334453
```

`subst M:` não funcionou no Gradle (settings.gradle não resolveu o autolinking). Use
junction. O build arm64 levou ~3m40s com cache; o primeiro build levou ~14 min.

### 8.4 Login demo

- e-mail: `jogador@demo.joga.test`
- senha: `backend/.env.supabase` → `JOGA_DEMO_SEED_PASSWORD`
- O login pode pedir “Criar passkey?”; escolha “Entrar sem passkey” para ver as telas.
- Se o backend invalidar a sessão, o app volta para `welcome`; entre de novo.

## 9. Checklist de verificação

Para cada uma das 12 telas, em claro e escuro, no celular:

- [ ] Comparar com `light/<tela>/code.html` e `dark/<tela>/code.html`.
- [ ] Conferir gutter de 20 px (auth 24), card 16, seção 24–48.
- [ ] Conferir display Anton, line-height e caixa alta; corpo em Plus Jakarta.
- [ ] Conferir arte: enquadramento, escala, lado, sobreposição e scrim.
- [ ] Conferir o único vermelho de marca (sem segundo sinal).
- [ ] Conferir `tabular-nums` em tempo/XP/ingressos/posição.
- [ ] Conferir dock flutuante (ativo vermelho) e `immersive` nas telas de detalhe.
- [ ] Conferir estados vazio, carregando, erro e sem conexão.
- [ ] Conferir alvo de toque ≥44, contraste de texto, `reduce motion`.
- [ ] Testar 360, 390 e 412 de largura e font scale 1.3.

Comandos:

```powershell
. C:\prog\joga\.tools\joga-env.ps1
cd C:\prog\joga\mobile
pnpm exec tsc --noEmit
pnpm exec eslint .
pnpm test
pnpm exec prettier --check .
```

## 10. Arquivos desta rodada (não os 234 preexistentes)

Novos:

- `docs/brand/JOGA_EDITORIAL_DESIGN_SYSTEM.md`
- `docs/product/PROTOTIPO_EDITORIAL_GAP_ANALYSIS.md`
- `docs/development/HANDOFF_EDITORIAL_MOBILE.md` (este arquivo)
- `mobile/src/ui/editorial.tsx`
- `mobile/assets/editorial/{light,dark}/*.png`
- `mobile/assets/fonts/Anton-Regular.ttf`
- `mobile/assets/fonts/PlusJakartaSans-{Regular,Medium,SemiBold,Bold,ExtraBold}.ttf`
- `mobile/assets/fonts/OFL-Anton.txt`
- `mobile/assets/fonts/OFL-PlusJakartaSans.txt`

Alterados:

- `mobile/App.tsx`
- `mobile/app.json`
- `mobile/src/ui/theme.ts`
- `mobile/src/ui/theme.test.mjs`
- `mobile/src/ui/text.tsx`
- `mobile/src/ui/kit.tsx`
- `mobile/src/ui/BrandLoader.tsx`
- `mobile/src/screens/core.tsx`
- `mobile/src/screens/entrance.tsx`
- `mobile/src/screens/queue.tsx`
- `mobile/src/screens/season.tsx`
- `mobile/src/screens/social.tsx`
- `mobile/src/screens/types.ts`
- `mobile/src/screens/venues.tsx`
- `mobile/src/screens/wallet.tsx`

Também foram adicionados apontamentos em `docs/_meta/OPEN_QUESTIONS.md` (E1–E4) e uma
entrada no build log arquivado.

## 11. Decisões de produto ainda abertas

- Trilha da temporada: **20 × 30 níveis** e nome do passe (“Passe de Elite” × “Passe JOGA”).
- Contrato de partida: incluir `venue_name`, `format_id`, `ticket_cost`, `capacity`?
- Semântica de `streak` (partidas × semanas) e rótulo “Win streak”.
- Catálogo total de insígnias para “x a conquistar”.
- Solicitações de amizade/bloqueios: a API existe, a UI ainda não lista.
- Social dark: qual asset usar para a variante 2 no tema escuro.

## 12. O que não fazer

- Não use emulador. O alvo é o celular `988a1c474636334453`.
- Não rode `adb reverse` para o Metro; o pedido é Wi-Fi/LAN.
- Não commite/push sem autorização explícita; a árvore tem mudanças alheias.
- Não invente placar, ELO, capacidade, selo, preço ou “2 ingressos”.
- Não troque a variante 2 do Social por outra imagem em silêncio.
- Não introduza hex solto, fonte nova ou biblioteca de UI.
- Não mexa no painel web nesta rodada.

## 13. Primeiro passo sugerido para o próximo agente

1. Instalar/abrir o dev build no celular e conectar via Wi-Fi (seção 8).
2. Entrar com a conta demo e percorrer as 12 telas em claro e escuro.
3. Atacar primeiro os dois bugs visuais apontados: **imagem do criar conta** e
   **variante 2 do Social**.
4. Depois, auditoria de margens/imagens e states escuros.
5. Só então expandir o design system para as telas sem referência, na ordem da seção 5.5.
