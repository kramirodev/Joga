import assert from 'node:assert/strict';
import test from 'node:test';

import { dark, light } from './theme.ts';

const TOLERANCE = 0.05;

/** Luminância relativa WCAG 2.x para um hex `#RRGGBB`. */
function luminance(hex) {
  const value = hex.replace('#', '');
  const channels = [0, 2, 4].map((offset) => parseInt(value.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((channel) =>
    channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/** Razão de contraste entre duas cores, arredondada como na documentação. */
function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  const [lighter, darker] = a > b ? [a, b] : [b, a];
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

function atLeast(foreground, background, minimum, label) {
  const ratio = contrast(foreground, background);
  assert.ok(
    ratio >= minimum - TOLERANCE,
    `${label}: ${foreground} sobre ${background} = ${ratio}, esperado >= ${minimum}`,
  );
  return ratio;
}

function below(foreground, background, maximum, label) {
  const ratio = contrast(foreground, background);
  assert.ok(
    ratio <= maximum + TOLERANCE,
    `${label}: ${foreground} sobre ${background} = ${ratio}, esperado <= ${maximum}`,
  );
  return ratio;
}

test('as chaves de paleta continuam existindo nos dois temas', () => {
  for (const key of [
    'brand',
    'brandStrong',
    'brandInk',
    'lineSubtle',
    'focus',
    'subtle',
    'success',
    'warning',
    'danger',
    'info',
  ]) {
    assert.equal(typeof dark[key], 'string', `dark.${key} ausente`);
    assert.equal(typeof light[key], 'string', `light.${key} ausente`);
    assert.match(dark[key], /^#[0-9A-F]{6}$/i, `dark.${key} não é hex`);
  }
});

test('escuro usa a paleta editorial do protótipo', () => {
  assert.equal(dark.bg, '#0E0E10');
  assert.equal(dark.surface, '#0E0E10');
  assert.equal(dark.surface2, '#1A1A1F');
  assert.equal(dark.surface3, '#27272D');
  assert.equal(dark.ink, '#F5F5F7');
  assert.equal(dark.muted, '#A1A1AA');
  assert.equal(dark.line, '#27272D');
  assert.equal(dark.lineSubtle, '#27272D');
  assert.equal(dark.brand, '#C62828');
  assert.equal(dark.brandStrong, '#EF4444');
  assert.equal(dark.brandInk, '#FFFFFF');
  assert.equal(dark.focus, '#EF4444');
  assert.equal(dark.limeSoft, '#2B1618');
});

test('claro usa a paleta editorial do protótipo', () => {
  assert.equal(light.bg, '#FFFFFF');
  assert.equal(light.surface, '#FFFFFF');
  assert.equal(light.surface2, '#F5F5F7');
  assert.equal(light.ink, '#171717');
  assert.equal(light.muted, '#59595E');
  assert.equal(light.line, '#ECECEE');
  assert.equal(light.brand, '#C62828');
  assert.equal(light.brandInk, '#FFFFFF');
  assert.equal(light.limeSoft, '#FDECEC');
});

test('texto do escuro tem contraste >= 4,5 nas superfícies', () => {
  atLeast(dark.ink, dark.surface, 4.5, 'ink');
  atLeast(dark.ink, dark.bg, 4.5, 'ink no fundo');
  atLeast(dark.ink, dark.surface2, 4.5, 'ink em surface2');
  atLeast(dark.muted, dark.surface, 4.5, 'muted');
  atLeast(dark.muted, dark.surface2, 4.5, 'muted em surface2');
  atLeast(dark.subtle, dark.surface2, 4.5, 'subtle em surface2');
});

test('texto do claro tem contraste >= 4,5 nas superfícies', () => {
  atLeast(light.ink, light.surface, 4.5, 'ink');
  atLeast(light.muted, light.surface, 4.5, 'muted');
  atLeast(light.muted, light.surface2, 4.5, 'muted em surface2');
  atLeast(light.subtle, light.surface, 4.5, 'subtle');
});

test('preenchimento de marca usa brandInk; no escuro danger é texto (fill é brand)', () => {
  atLeast(dark.brandInk, dark.brand, 4.5, 'escuro: brandInk sobre brand');
  atLeast(light.brandInk, light.brand, 4.5, 'claro: brandInk sobre brand');
  atLeast(light.brandInk, light.danger, 4.5, 'claro: brandInk sobre danger');
  // No escuro `danger` é cor de TEXTO (precisa >=4,5 sobre surface). Por isso
  // ele não serve de preenchimento: o fill destrutivo usa `brand`.
  below(dark.brandInk, dark.danger, 4.5, 'escuro: white sobre danger não é fill');
});

test('brandStrong é texto: passa em surface/surface2 e NÃO deve ir em surface3', () => {
  atLeast(dark.brandStrong, dark.surface, 4.5, 'brandStrong em surface');
  atLeast(dark.brandStrong, dark.surface2, 4.5, 'brandStrong em surface2');
  atLeast(dark.brandStrong, dark.limeSoft, 4.5, 'brandStrong em limeSoft');
  // surface3 (3,95:1) é proibida para brandStrong; o uso vira ink ou fill brand.
  below(dark.brandStrong, dark.surface3, 4.5, 'brandStrong em surface3 (proibido)');
});

test('texto de marca no claro também passa nas superfícies', () => {
  atLeast(light.brandStrong, light.surface, 4.5, 'brandStrong em surface');
  atLeast(light.brandStrong, light.surface2, 4.5, 'brandStrong em surface2');
  atLeast(light.brandStrong, light.surface3, 4.5, 'brandStrong em surface3');
});

test('contorno interativo (lineStrong) tem contraste >= 3 nas quatro superfícies', () => {
  for (const [name, palette] of [
    ['escuro', dark],
    ['claro', light],
  ]) {
    for (const surface of ['surface', 'bg', 'surface2', 'surface3']) {
      atLeast(palette.lineStrong, palette[surface], 3, `${name}: lineStrong em ${surface}`);
    }
  }
});

test('line continua divisor decorativo e mais fraco que o contorno interativo', () => {
  for (const [name, palette] of [
    ['escuro', dark],
    ['claro', light],
  ]) {
    for (const surface of ['surface', 'bg', 'surface2', 'surface3']) {
      const divider = atLeast(palette.line, palette[surface], 1.05, `${name}: line em ${surface}`);
      const interactive = contrast(palette.lineStrong, palette[surface]);
      assert.ok(
        divider < interactive,
        `${name}: line (${divider}) deve ficar abaixo de lineStrong (${interactive}) em ${surface}`,
      );
    }
  }
});

test('semânticos como texto têm >= 4,5 nas superfícies dos dois temas', () => {
  for (const [name, palette] of [
    ['escuro', dark],
    ['claro', light],
  ]) {
    for (const tone of ['success', 'warning', 'danger', 'info']) {
      for (const surface of ['surface', 'surface2', 'surface3']) {
        atLeast(palette[tone], palette[surface], 4.5, `${name}: ${tone} em ${surface}`);
      }
      assert.notEqual(palette[tone], palette.brand, `${name}: ${tone} não vira marca`);
    }
  }
});

test('foco tem contraste >= 3 em surface e bg', () => {
  atLeast(dark.focus, dark.surface, 3, 'focus em surface');
  atLeast(dark.focus, dark.bg, 3, 'focus em bg');
  atLeast(light.focus, light.surface, 3, 'focus em surface');
});

test('divisores são discretos e ainda visíveis', () => {
  const divider = contrast(dark.line, dark.surface);
  assert.ok(divider > 1.1, `divisor ${divider} precisa existir`);
  assert.ok(divider < 2, `divisor ${divider} deve ficar abaixo do texto`);
  const lightDivider = contrast(light.line, light.surface);
  assert.ok(lightDivider > 1.05, `divisor claro ${lightDivider} precisa existir`);
});

test('semânticos existem e não viram vermelho de marca', () => {
  for (const tone of ['success', 'warning', 'danger', 'info']) {
    atLeast(dark[tone], dark.surface, 4.5, `${tone} como texto`);
    assert.notEqual(dark[tone], dark.brand, `${tone} não pode ser a cor de marca`);
  }
});
