import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DELETE_CONFIRMATION,
  canDeleteAccount,
  isDeleteConfirmation,
  privacyDeleteMessage,
  privacyExportMessage,
  privacyExportSummary,
  privacyExportSummaryText,
} from './privacy.ts';

test('confirmação de exclusão aceita só APAGAR exato', () => {
  assert.equal(DELETE_CONFIRMATION, 'APAGAR');
  assert.equal(isDeleteConfirmation('APAGAR'), true);
  assert.equal(isDeleteConfirmation('apagar'), false);
  assert.equal(isDeleteConfirmation(' APAGAR'), false);
  assert.equal(isDeleteConfirmation('APAGAR '), false);
  assert.equal(isDeleteConfirmation('EXCLUIR'), false);
  assert.equal(isDeleteConfirmation(''), false);
});

test('apagar só some com restrição explícita; ausência não esconde o direito', () => {
  assert.equal(canDeleteAccount(null), true);
  assert.equal(canDeleteAccount(undefined), true);
  assert.equal(canDeleteAccount({}), true);
  assert.equal(canDeleteAccount({ can_delete_account: null }), true);
  assert.equal(canDeleteAccount({ can_delete_account: true }), true);
  assert.equal(canDeleteAccount({ can_delete_account: false }), false);
});

test('resumo do export usa chaves e contagens, nunca valores', () => {
  const data = {
    profile: { display_name: 'Ana', email: 'ana@example.com', phone: '+5511999999999' },
    matches: [{ id: 'm1' }, { id: 'm2' }],
    consents: [],
    exported_at: '2026-12-09T00:00:00Z',
  };
  assert.deepEqual(privacyExportSummary(data), {
    sections: [
      { key: 'profile', count: 3 },
      { key: 'matches', count: 2 },
      { key: 'consents', count: 0 },
      { key: 'exported_at', count: null },
    ],
  });
  const text = privacyExportSummaryText(data);
  assert.ok(text.includes('profile · 3 itens'));
  assert.ok(text.includes('matches · 2 itens'));
  assert.ok(!text.includes('Ana'));
  assert.ok(!text.includes('ana@example.com'));
  assert.ok(!text.includes('+5511999999999'));
});

test('resumo vazio não inventa seção e mensagens não vazam código cru', () => {
  assert.deepEqual(privacyExportSummary(null), { sections: [] });
  assert.equal(privacyExportSummaryText({}), 'A exportação veio sem seções para mostrar.');
  assert.match(privacyDeleteMessage('account_restricted'), /restrição ativa/);
  assert.match(privacyDeleteMessage('invalid_confirmation'), /APAGAR/);
  assert.doesNotMatch(privacyDeleteMessage('internal_error'), /internal_error/);
  assert.match(privacyExportMessage('account_restricted'), /restrição ativa/);
  assert.doesNotMatch(privacyExportMessage('internal_error'), /internal_error/);
});
