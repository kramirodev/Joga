import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyEquippedSlot,
  applyUnequippedSlot,
  earnedInsigniaCount,
  equipableBadgeId,
  equipBadgeErrorCopy,
  insigniaArtKey,
  insigniaSlots,
  normalizeInsigniaKey,
  unequipBadgeErrorCopy,
} from './insignias.ts';

const insignia = (overrides = {}) => ({
  code: 'trono',
  name: 'Trono',
  description: 'descrição do servidor',
  criteria: 'critério do servidor',
  art_ref: 'insignias/trono',
  earned: true,
  season_code: '2026-Q4',
  equipped_slot: null,
  awarded_at: '2026-12-07T20:00:00Z',
  badge_id: 'b1',
  ...overrides,
});

test('insígnias: art_ref do servidor aponta para a arte local', () => {
  assert.equal(insigniaArtKey('insignias/trono'), 'trono');
  assert.equal(insigniaArtKey('insignias/cacador-de-gigantes'), 'cacador-de-gigantes');
  assert.equal(insigniaArtKey('insignias/o-honrado'), 'o-honrado');
  assert.equal(insigniaArtKey('https://cdn.example/insignias/trono.png'), null);
  assert.equal(insigniaArtKey(''), null);
  assert.equal(normalizeInsigniaKey('Caçador de Gigantes'), 'cacador-de-gigantes');
});

test('insígnias: badge_id do próprio item é o id de equipar; sem id não equipa', () => {
  assert.equal(equipableBadgeId(insignia()), 'b1');
  assert.equal(equipableBadgeId(insignia({ badge_id: '  uuid-2  ' })), 'uuid-2');
  assert.equal(equipableBadgeId(insignia({ badge_id: null })), null);
  assert.equal(equipableBadgeId(insignia({ badge_id: '' })), null);
  assert.equal(equipableBadgeId(insignia({ earned: false, badge_id: 'b1' })), null);
  assert.equal(equipableBadgeId(null), null);
});

test('insígnias: espaços seguem o slot devolvido pelo servidor', () => {
  const items = [
    insignia({ code: 'trono', equipped_slot: 2 }),
    insignia({ code: 'coringa', equipped_slot: null }),
    insignia({ code: 'fundador', equipped_slot: 3 }),
  ];
  const slots = insigniaSlots(items);
  assert.equal(slots.length, 3);
  assert.equal(slots[0], null);
  assert.equal(slots[1]?.code, 'trono');
  assert.equal(slots[2]?.code, 'fundador');
});

test('insígnias: equipar no slot limpa quem ocupava o mesmo espaço', () => {
  const items = [
    insignia({ code: 'trono', equipped_slot: 1 }),
    insignia({ code: 'coringa', equipped_slot: null }),
  ];
  const next = applyEquippedSlot(items, 'coringa', 1);
  assert.equal(next.find((item) => item.code === 'trono')?.equipped_slot, null);
  assert.equal(next.find((item) => item.code === 'coringa')?.equipped_slot, 1);
  assert.equal(applyEquippedSlot(items, 'coringa', 9), items);
  assert.equal(applyEquippedSlot(items, 'desconhecida', 1), items);
  assert.equal(earnedInsigniaCount(items), 2);
});

test('insígnias: erro de equipar tem copy clara sem código técnico', () => {
  const slot = equipBadgeErrorCopy('slot_invalid', 409);
  assert.match(slot, /espaço/i);
  assert.doesNotMatch(slot, /slot_invalid/);
  assert.match(equipBadgeErrorCopy('badge_not_owned', 404), /conquista/i);
  assert.match(equipBadgeErrorCopy('unauthorized', 401), /sessão/i);
  assert.match(equipBadgeErrorCopy('', 500), /Tente de novo/);
});

test('insígnias: remover do espaço limpa só aquele slot', () => {
  const items = [
    insignia({ code: 'trono', equipped_slot: 1 }),
    insignia({ code: 'coringa', equipped_slot: 2 }),
    insignia({ code: 'fundador', equipped_slot: null }),
  ];
  const next = applyUnequippedSlot(items, 1);
  assert.equal(next.find((item) => item.code === 'trono')?.equipped_slot, null);
  assert.equal(next.find((item) => item.code === 'coringa')?.equipped_slot, 2);
  assert.equal(next.find((item) => item.code === 'fundador')?.equipped_slot, null);
  // Espaço vazio ou fora de 1..3: nada muda e a referência é preservada.
  assert.equal(applyUnequippedSlot(items, 3), items);
  assert.equal(applyUnequippedSlot(items, 9), items);
});

test('insígnias: erro de remover tem copy humana e mantém o estado', () => {
  const notFound = unequipBadgeErrorCopy('slot_not_found', 404);
  assert.match(notFound, /espaço/i);
  assert.doesNotMatch(notFound, /slot_not_found/);
  const offline = unequipBadgeErrorCopy('network_unavailable', 0);
  assert.match(offline, /conexão/i);
  assert.match(offline, /continua no espaço/i);
  assert.match(unequipBadgeErrorCopy('unauthorized', 401), /sessão/i);
  assert.match(unequipBadgeErrorCopy('', 500), /Tente de novo/);
});
