import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyEquippedSlot,
  badgeIdForInsignia,
  earnedInsigniaCount,
  equipBadgeErrorCopy,
  insigniaArtKey,
  insigniaSlots,
  normalizeInsigniaKey,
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
  ...overrides,
});

const badge = (overrides = {}) => ({
  badge_id: 'b1',
  code: 'trono',
  name: 'Trono',
  kind: 'season',
  equipped_slot: null,
  awarded_at: '2026-12-07T20:00:00Z',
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

test('insígnias: badge_id vem do registro conquistado, inclusive por nome legado', () => {
  const legacy = badge({
    badge_id: 'legacy-id',
    code: 'legacy_cacador',
    name: 'caçador de gigantes',
  });
  assert.equal(
    badgeIdForInsignia(insignia({ code: 'cacador-de-gigantes', name: 'Caçador de Gigantes' }), [
      legacy,
    ]),
    'legacy-id',
  );
  assert.equal(badgeIdForInsignia(insignia(), [badge()]), 'b1');
  assert.equal(badgeIdForInsignia(insignia({ earned: false }), [badge()]), null);
  assert.equal(badgeIdForInsignia(insignia({ code: 'coringa', name: 'Coringa' }), [badge()]), null);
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
