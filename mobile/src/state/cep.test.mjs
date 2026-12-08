import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canUseCepRegion,
  cepApplyError,
  cepDigits,
  cepLookupError,
  cityStateLabel,
  formatCep,
  isCepComplete,
  mergeCepHistory,
  parseCepHistory,
  precisionLabel,
  serializeCepHistory,
  sourceLabel,
} from './cep.ts';

const result = (overrides = {}) => ({
  postal_code: '20541004',
  street: 'Rua Barão de Mesquita',
  neighborhood: 'Tijuca',
  city: 'Rio de Janeiro',
  state: 'RJ',
  country: 'BR',
  latitude: -22.9234,
  longitude: -43.2456,
  precision: 'street',
  source: 'brasilapi',
  resolved_at: '2026-12-08T10:00:00Z',
  ...overrides,
});

test('CEP aceita só 8 números e aplica a máscara sem perder dígitos', () => {
  assert.equal(cepDigits('20.541-004'), '20541004');
  assert.equal(cepDigits('  20541 004 99 '), '20541004');
  assert.equal(cepDigits(null), '');
  assert.equal(formatCep('20541004'), '20541-004');
  assert.equal(formatCep('20541'), '20541');
  assert.equal(formatCep('2054100499'), '20541-004');
  assert.equal(isCepComplete('20541-004'), true);
  assert.equal(isCepComplete('20541'), false);
});

test('cidade e UF não inventam a parte ausente', () => {
  assert.equal(cityStateLabel('Rio de Janeiro', 'rj'), 'Rio de Janeiro · RJ');
  assert.equal(cityStateLabel('  Rio de Janeiro  ', ' RJ '), 'Rio de Janeiro · RJ');
  assert.equal(cityStateLabel('Rio de Janeiro', null), 'Rio de Janeiro');
  assert.equal(cityStateLabel(null, 'RJ'), 'RJ');
  assert.equal(cityStateLabel('', ''), '—');
});

test('precisão e fonte são apresentadas em linguagem simples', () => {
  assert.equal(precisionLabel(result()), 'Rua e bairro');
  assert.equal(precisionLabel(result({ precision: 'approximate' })), 'Aproximada');
  assert.equal(precisionLabel(result({ precision: 'unresolved' })), 'Sem localização exata');
  assert.equal(precisionLabel(result({ precision: 'outra-coisa' })), 'Não informada');
  assert.equal(precisionLabel(null), 'Não informada');
  assert.equal(sourceLabel('brasilapi'), 'BrasilAPI');
  assert.equal(sourceLabel(' '), 'Não informada');
});

test('resultado só posiciona a fila com precisão e coordenadas', () => {
  assert.equal(canUseCepRegion(result()), true);
  assert.equal(canUseCepRegion(result({ precision: 'unresolved' })), false);
  assert.equal(canUseCepRegion(result({ latitude: null })), false);
  assert.equal(canUseCepRegion(result({ longitude: null })), false);
  assert.equal(canUseCepRegion(null), false);
});

test('erros da busca têm copy humana e retry só quando faz sentido', () => {
  assert.deepEqual(cepLookupError({ status: 400, code: 'invalid_postal_code' }), {
    kind: 'invalid',
    title: 'CEP inválido',
    message: 'Digite os 8 números do CEP, como 20541-004.',
    canRetry: false,
    retryAfterSeconds: null,
  });

  const missing = cepLookupError({ status: 404, code: 'postal_code_not_found' });
  assert.equal(missing.kind, 'not_found');
  assert.equal(missing.title, 'CEP não encontrado');
  assert.equal(missing.canRetry, false);
  assert.equal(missing.message.includes('postal_code_not_found'), false);

  const limited = cepLookupError({ status: 429, code: 'rate_limited', retryAfterSeconds: 30 });
  assert.equal(limited.kind, 'rate_limited');
  assert.equal(limited.canRetry, true);
  assert.equal(limited.retryAfterSeconds, 30);
  assert.equal(limited.message, 'Aguarde 30 segundos e tente novamente.');

  const oneSecond = cepLookupError({ code: 'rate_limited', retryAfterSeconds: 1 });
  assert.equal(oneSecond.message, 'Aguarde 1 segundo e tente novamente.');

  const noHeader = cepLookupError({ code: 'rate_limited' });
  assert.equal(noHeader.retryAfterSeconds, null);
  assert.equal(noHeader.message, 'Aguarde alguns instantes e tente novamente.');
});

test('provedor, rede, sessão e passe têm estados distintos', () => {
  const timeout = cepLookupError({ status: 504, code: 'geocoding_timeout' });
  assert.equal(timeout.kind, 'provider');
  assert.equal(timeout.canRetry, true);
  assert.equal(timeout.message.includes('504'), false);

  assert.equal(cepLookupError({ status: 502 }).kind, 'provider');
  assert.equal(cepLookupError({ status: 0, code: 'network_unavailable' }).kind, 'network');
  assert.equal(cepLookupError({ code: 'request_timeout' }).kind, 'network');
  assert.equal(cepLookupError({ status: 401 }).kind, 'unauthorized');
  assert.equal(cepLookupError({ status: 403 }).kind, 'locked');
  assert.equal(cepLookupError({ code: 'season_pass_required' }).kind, 'locked');
  assert.equal(cepLookupError({ status: 500 }).kind, 'unknown');
});

test('aplicar região explica CEP sem localização e preserva a região atual', () => {
  const unresolved = cepApplyError({ status: 503, code: 'cep_unavailable' });
  assert.equal(unresolved.kind, 'unresolved');
  assert.equal(unresolved.canRetry, false);
  assert.equal(unresolved.title, 'Esse CEP não serve para buscar partidas');

  const missing = cepApplyError({ status: 404, code: 'cep_not_found' });
  assert.equal(missing.kind, 'not_found');
  assert.equal(missing.canRetry, false);

  const offline = cepApplyError({ status: 0, code: 'network_unavailable' });
  assert.equal(offline.kind, 'network');
  assert.equal(offline.title, 'Não foi possível atualizar sua região');
  assert.equal(offline.message, 'Tente de novo em instantes. Sua região atual não mudou.');
});

test('histórico recente guarda no máximo 3, sem repetir CEP', () => {
  const a = { postal_code: '20541004', city: 'Rio de Janeiro', state: 'RJ' };
  const b = { postal_code: '01001000', city: 'São Paulo', state: 'SP' };
  const c = { postal_code: '30130010', city: 'Belo Horizonte', state: 'MG' };
  const d = { postal_code: '80010000', city: 'Curitiba', state: 'PR' };

  let history = mergeCepHistory([], a);
  history = mergeCepHistory(history, b);
  history = mergeCepHistory(history, c);
  assert.deepEqual(history, [c, b, a]);

  history = mergeCepHistory(history, a);
  assert.deepEqual(history, [a, c, b]);

  history = mergeCepHistory(history, d);
  assert.deepEqual(history, [d, a, c]);
  assert.equal(history.length, 3);

  // CEP inválido não entra nem apaga o histórico bom.
  assert.deepEqual(
    mergeCepHistory(history, { postal_code: '123', city: 'X', state: 'Y' }),
    history,
  );
});

test('histórico tolera JSON inválido e limita o que veio do armazenamento', () => {
  assert.deepEqual(parseCepHistory(null), []);
  assert.deepEqual(parseCepHistory('não é json'), []);
  assert.deepEqual(parseCepHistory('{"postal_code":"20541004"}'), []);

  const raw = JSON.stringify([
    { postal_code: '20541004', city: 'Rio de Janeiro', state: 'RJ' },
    { postal_code: '20541-004', city: 'Rio de Janeiro', state: 'RJ' },
    { postal_code: '01001000', city: 'São Paulo', state: 'SP' },
    { postal_code: '30130010', city: 'Belo Horizonte', state: 'MG' },
    { postal_code: '80010000', city: 'Curitiba', state: 'PR' },
    { postal_code: '123', city: 'Inválido', state: '' },
  ]);
  assert.deepEqual(
    parseCepHistory(raw).map((entry) => entry.postal_code),
    ['20541004', '01001000', '30130010'],
  );
  assert.equal(parseCepHistory(serializeCepHistory(parseCepHistory(raw))).length, 3);
});
