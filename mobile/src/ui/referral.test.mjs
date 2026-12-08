import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatReferralCode,
  isCompleteReferralCode,
  isReferralErrorCode,
  maskReferralCodeInput,
  normalizeReferralCode,
  referralErrorMessage,
  referralShareMessage,
} from './referral.ts';

test('normaliza maiúsculas, espaços, hífen e símbolos para 8 caracteres', () => {
  assert.equal(normalizeReferralCode(' jg7k-2m4p '), 'JG7K2M4P');
  assert.equal(normalizeReferralCode('jg7k 2m4p'), 'JG7K2M4P');
  assert.equal(normalizeReferralCode('JG7K.2M4P!'), 'JG7K2M4P');
  assert.equal(normalizeReferralCode('abcdefghij'), 'ABCDEFGH');
  assert.equal(normalizeReferralCode(''), '');
});

test('máscara exibe XXXX-XXXX sem alterar o código enviado', () => {
  assert.equal(maskReferralCodeInput('jg7k2m4p'), 'JG7K-2M4P');
  assert.equal(maskReferralCodeInput('JG7K-2M4P'), 'JG7K-2M4P');
  assert.equal(maskReferralCodeInput('JG7K'), 'JG7K');
  assert.equal(maskReferralCodeInput('JG7K-'), 'JG7K');
  assert.equal(formatReferralCode('jg7k2m4p'), 'JG7K-2M4P');
  assert.equal(formatReferralCode('JG7K'), 'JG7K');
});

test('só aceita código completo com 8 caracteres', () => {
  assert.equal(isCompleteReferralCode('JG7K2M4P'), true);
  assert.equal(isCompleteReferralCode('JG7K-2M4P'), true);
  assert.equal(isCompleteReferralCode('JG7K'), false);
  assert.equal(isCompleteReferralCode(''), false);
});

test('texto de compartilhamento é curto, sem link e sem prometer chave imediata', () => {
  const message = referralShareMessage('jg7k2m4p');
  assert.match(message, /JG7K-2M4P/);
  assert.match(message, /primeira partida realizada/);
  assert.doesNotMatch(message, /https?:\/\//i);
  assert.doesNotMatch(message, /www\./i);
  assert.equal(referralShareMessage(''), 'Joga comigo no JOGA.');
});

test('erros de convite têm texto humano e são reconhecidos', () => {
  assert.match(referralErrorMessage('invalid_referral_code') ?? '', /não encontrado/);
  assert.match(referralErrorMessage('referral_expired') ?? '', /venceu/);
  assert.match(referralErrorMessage('referral_already_used') ?? '', /já tem um código/);
  assert.equal(referralErrorMessage('rate_limited'), null);
  assert.equal(referralErrorMessage('email_already_registered'), null);
  assert.equal(isReferralErrorCode('invalid_referral_code'), true);
  assert.equal(isReferralErrorCode('rate_limited'), false);
});
