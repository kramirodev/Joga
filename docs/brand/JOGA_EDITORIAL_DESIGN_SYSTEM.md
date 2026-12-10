---
title: JOGA — Editorial Sports System
name: "JOGA — Editorial Sports System"
description: "High-contrast Swiss-editorial design system unifying the JOGA player mobile app and the B2B arena management panel across light and dark modes."
status: IMPLEMENTED
domain: brand
verified_against: a381135
verified_at: 2026-12-10
code_paths: [mobile/src/ui, web/src]
adr_refs: []
supersedes: []
---

## Overview

**JOGA** is a Brazilian sports ecosystem connecting players, pickup matches, and arena operators across two tightly coupled surfaces:

- **JOGA App (Mobile):** Matchmaking queues (3×3 basketball, society, volleyball), passes and ticket wallet, seasons and elite pass tracks, clans, rankings, and editorial B&W onboarding/auth.
- **JOGA Painel de Gestão (Desktop):** B2B operational governance for partner organizations, arena schedules, court catalogs, photo moderation, and platform administration.

The visual language blends **Swiss Editorial Minimalism** with **High-Contrast Sports Brutalism**: generous breathing room, condensed uppercase `Anton` display typography, crisp `Plus Jakarta Sans` functional UI, monochrome photography with sharp rim lighting, and a disciplined crimson-red (`#C62828`) focal accent.

### Do's and Don'ts

- **Do** use high-contrast black-and-white editorial photography (empty courts, backlit silhouettes, operations desks, facility managers from behind) with clean negative space for typography and gradients.
- **Do** separate surfaces with tonal shifts (`surface` → `surface-soft`) and hairline `1px` dividers (`divider`) before reaching for shadows.
- **Do** use `tabular-nums` for all queue timers, scores, ticket counts, prices, and table columns.
- **Don't** introduce neon glows, colored gradients, 3D renders, generic gamer aesthetics, or third-party sports brand logos in imagery.
- **Don't** place Terms/Privacy acceptance checkboxes on Login or Method-Choice screens; keep consent checkboxes on the registration form step.
- **Don't** invent arbitrary hex colors, generic Tailwind palette utilities (`bg-blue-500`, `text-gray-600`), or unscaled font sizes.

## Colors

The palette is anchored in stark monochrome neutrals paired with a single crimson-red brand accent (`#C62828`). Light mode uses crisp white and cool off-white (`#F5F5F7`) surfaces; dark mode uses deep charcoal (`#0E0E10` and `#1A1A1F`)—never pure `#000000` on text-bearing UI surfaces—and keeps the same `#C62828` fill with white ink, while small red text shifts to `#EF4444` (`accent-text`) for accessible contrast. `line-strong` is the interactive outline token: `#85858B` on light and `#75757F` on dark, always at least 3:1 against the four surfaces; `divider` stays decorative.

- **Accent (`#C62828`):** Reserved for primary CTAs, active status dots, and key brand moments.
- **Surfaces (`surface` / `surface-soft`):** Two-tier tonal hierarchy for pages, cards, and inputs.
- **Ink (`ink` / `ink-muted`):** High-contrast primary copy and secondary metadata, meeting WCAG AA (>= 4.5:1).

```yaml
colors:
  primary: "#C62828"
  on-primary: "#FFFFFF"
  accent: "#C62828"
  on-accent: "#FFFFFF"
  success: "#166534"
  on-success: "#FFFFFF"
  warning: "#92400E"
  on-warning: "#FFFFFF"
  error: "#B91C1C"
  on-error: "#FFFFFF"
  light:
    surface: "#FFFFFF"
    on-surface: "#111111"
    surface-soft: "#F5F5F7"
    on-surface-soft: "#171717"
    ink: "#111111"
    on-ink: "#FFFFFF"
    ink-muted: "#59595E"
    divider: "#ECECEE"
    line-strong: "#85858B"
    accent-soft: "#FDECEC"
    on-accent-soft: "#93000E"
    accent-text: "#C62828"
  dark:
    surface: "#0E0E10"
    on-surface: "#F5F5F7"
    surface-soft: "#1A1A1F"
    on-surface-soft: "#F5F5F7"
    ink: "#F5F5F7"
    on-ink: "#0E0E10"
    ink-muted: "#A1A1AA"
    divider: "#27272D"
    line-strong: "#75757F"
    accent: "#C62828"
    on-accent: "#FFFFFF"
    accent-soft: "#2B1618"
    on-accent-soft: "#FFDAD6"
    accent-text: "#EF4444"
```

## Typography

A dual-font pairing balances campaign impact with operational legibility:

- **Display (`Anton`):** Condensed, uppercase-first headline face used for hero statements, auth titles, and editorial callouts (`line-height` 0.88–0.95).
- **Body (`Plus Jakarta Sans`):** Clean geometric sans-serif for forms, navigation, tables, cards, and metadata.

Every display level above `32px` defines a `-mobile` counterpart for compact viewports.

```yaml
typography:
  campaign-xl:
    fontFamily: "Anton"
    fontSize: 76px
    fontWeight: 400
    lineHeight: 66px
    letterSpacing: -1.5px
  campaign-xl-mobile:
    fontFamily: "Anton"
    fontSize: 32px
    fontWeight: 400
    lineHeight: 34px
    letterSpacing: -0.5px
  display-lg:
    fontFamily: "Anton"
    fontSize: 56px
    fontWeight: 400
    lineHeight: 52px
    letterSpacing: -1px
  display-lg-mobile:
    fontFamily: "Anton"
    fontSize: 32px
    fontWeight: 400
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Anton"
    fontSize: 36px
    fontWeight: 400
    lineHeight: 38px
    letterSpacing: -0.5px
  headline-lg-mobile:
    fontFamily: "Anton"
    fontSize: 28px
    fontWeight: 400
    lineHeight: 30px
    letterSpacing: -0.25px
  section-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 18px
    fontWeight: 700
    lineHeight: 23px
    letterSpacing: 0px
  body-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 13px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0px
  caption-xs:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 15px
    letterSpacing: 0px
```

## Layout & Spacing

- **Mobile App (`390px`, `max-w-md`):** Single-column fluid stack with `20px`–`24px` horizontal page padding, sticky translucent top bar, and bottom tab navigation on primary destinations (omitted on auth and focused task flows).
- **Desktop Panel (`1280px+`):** Persistent left sidebar (`240px`) + top utility bar + `12`-column fluid content grid (`max-w-7xl`) with `24px` gutters. Auth splits `50/50` (`lg:grid-cols-12`) between an editorial B2B panel and a clean form column.
- **Scale:** Strict `4px` / `8px` grid. Component internal padding stays distinct from section-level vertical rhythm (`24px`–`48px`).

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  section: 48px
  page-margin: 24px
```

## Elevation & Depth

Hierarchy relies on **tonal surface contrast and hairline borders** rather than drop shadows:

- Primary canvas sits on `surface`; grouped cards, banners, and secondary buttons sit on `surface-soft` with optional `1px` `divider` borders.
- Sticky headers use subtle backdrop translucency (`bg-surface/90 backdrop-blur-md`) over scrolling content.
- Full-bleed editorial banners use a functional vertical gradient scrim (`transparent` → `#0E0E10` / `#111111`) to guarantee WCAG-compliant text legibility without boxing content into floating cards.

## Shapes

Interactive pills and rounded containers create a sharp contrast against the condensed `Anton` typography:

- **Full pills (`9999px`):** Primary/secondary buttons, status badges, filter chips, and state toggles.
- **Cards & banners (`16px`–`24px`):** `rounded-2xl` (`16px`) for alerts, match cards, and inline form containers; `rounded-3xl` (`24px`) for feature panels.
- **Inputs (`12px`):** `rounded-xl` (`12px`) text fields with `1px` `divider` borders and crisp `ink` focus rings.

```yaml
rounded:
  sm: 4px
  DEFAULT: 8px
  md: 12px
  lg: 16px
  xl: 24px
  full: 9999px
```

## Motion & Micro-interaction

Motion is crisp, athletic, and functional—never decorative or looping. State changes (button presses, tab switches, focus rings) resolve in `100ms`; panels and inline forms enter with a `220ms` decelerating curve and exit in `150ms`. Always animate only `transform`, `opacity`, and color, and honor `prefers-reduced-motion`.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 220ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Language & Tone:** Brazilian Portuguese (`pt-BR`), direct, confident, and athletic—never verbose or bureaucratic.
- **Capitalisation:** Display headings (`Anton`) render uppercase (`CRIE SUA CONTA`, `CONTROLE TOTAL DAS SUAS QUADRAS.`); functional UI labels, buttons, and body copy use sentence case.
- **Action Labels:** Verb-first, outcome-specific labels (`Criar conta com e-mail`, `Usar passkey`, `Confirmar`, `Entrar`, `Solicitar acesso`)—never generic `OK` or `Enviar`.
- **States:** Empty states, loading states, and errors state what happened clearly and offer the immediate next action (e.g., falling back to e-mail when passkey is unavailable).

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Card** → `@components/card.html` — `card-elevated`, `card-action`, `card-interactive`, `card-interactive-2`
- **Input Field** → `@components/input-field.html` — `input-field-text`, `input-field-icon`
- **Typography** → `@components/typography.html` — `typography-display`, `typography-body`, `typography-label`

## Uso no repositório JOGA

Este documento é a fonte de verdade visual do handoff editorial. No app mobile:

- Os tokens implementados ficam em `mobile/src/ui/theme.ts` (`light`, `dark`, `space`, `type`,
  `displayFamily`, `bodyFamilies`). Não use hex solto em telas: adicione o token no tema e
  no YAML acima.
- Os componentes editoriais compartilhados ficam em `mobile/src/ui/editorial.tsx`
  (`ScreenHero`, `Kicker`, `SectionTitle`, `Muted`, `BottomScrim`, `useEditorialArt`) e em
  `mobile/src/ui/kit.tsx` (`Page` com `brandHeader`/`footer`, `Btn`, `Chip`, `Badge`,
  `Card`, `Seg`, `Progress`).
- A escala de texto do app usa `Txt` (`display`, `h1`, `h1xl`, `h2`, `h3`, `num`, `label`,
  `lead`, `sub`, `tiny`) mapeada a partir de `typography`.
- As artes editoriais ficam em `mobile/assets/editorial/{light,dark}` e são escolhidas por
  tema em `useEditorialArt`; não carregue PNG de URL.
- As fontes **Anton** e **Plus Jakarta Sans** estão em `mobile/assets/fonts` e são
  carregadas via `expo-font` no `App.tsx`.

Os arquivos HTML de `@components/` citados acima não vieram no pacote recebido; o app
implementa os equivalentes em React Native. Se forem adicionados depois, manter o mesmo
nome semântico (`button-primary`, `badge-numeric`, `card-interactive` etc.) para facilitar
a comparação.

