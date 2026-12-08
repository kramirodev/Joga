import assert from 'node:assert/strict';
import test from 'node:test';

import { decideCardThemeSync } from './cardThemeSync.ts';

test('arte conhecida no servidor vence o cache e é aplicada sem upload', () => {
  assert.deepEqual(
    decideCardThemeSync({ serverThemeId: 'noite-quadra', localCardThemeId: 'golden-hour' }),
    { kind: 'apply', cardThemeId: 'noite-quadra' },
  );
});

test('sem-arte no servidor aplica o fundo sólido sem upload', () => {
  assert.deepEqual(
    decideCardThemeSync({ serverThemeId: 'sem-arte', localCardThemeId: 'ceu-vermelho' }),
    { kind: 'apply', cardThemeId: 'sem-arte' },
  );
});

test('theme_id nulo volta ao padrão e não reusa o cache', () => {
  assert.deepEqual(decideCardThemeSync({ serverThemeId: null, localCardThemeId: 'dia-de-jogo' }), {
    kind: 'apply',
    cardThemeId: 'noite-quadra',
  });
});

test('arte desconhecida cai no fallback do catálogo sem PUT', () => {
  assert.deepEqual(
    decideCardThemeSync({ serverThemeId: 'arte-do-futuro', localCardThemeId: 'sem-arte' }),
    { kind: 'apply', cardThemeId: 'claro' },
  );
});

test('sem resposta do servidor mantém o cache local', () => {
  assert.deepEqual(
    decideCardThemeSync({ serverThemeId: undefined, localCardThemeId: 'sem-arte' }),
    { kind: 'keep' },
  );
});

test('escolha local pendente é reenviada mesmo com card no servidor', () => {
  assert.deepEqual(
    decideCardThemeSync({
      serverThemeId: 'golden-hour',
      localCardThemeId: 'sem-arte',
      pendingUpload: true,
    }),
    { kind: 'upload', cardThemeId: 'sem-arte' },
  );
});

test('pendência sem card local válido não inventa upload', () => {
  assert.deepEqual(
    decideCardThemeSync({
      serverThemeId: 'claro',
      localCardThemeId: null,
      pendingUpload: true,
    }),
    { kind: 'apply', cardThemeId: 'claro' },
  );
});
