import assert from 'node:assert/strict';
import test from 'node:test';

import {
  levelUpSignal,
  missionSignals,
  rewardClaimPayload,
  seedMissionCodes,
} from './progression.ts';

test('progressão: primeira leitura semeia sem celebrar', () => {
  assert.equal(levelUpSignal(null, 23), null);
});

test('progressão: nível maior devolve o intervalo real, nunca uma festa por nível', () => {
  assert.deepEqual(levelUpSignal(23, 24), { from: 23, to: 24 });
  assert.deepEqual(levelUpSignal(23, 26), { from: 23, to: 26 });
});

test('progressão: mesmo nível, nível zero e correção para baixo não geram sinal', () => {
  assert.equal(levelUpSignal(24, 24), null);
  assert.equal(levelUpSignal(24, 0), null);
  assert.equal(levelUpSignal(24, 23), null);
  // 0 é ausência de dado; a primeira leitura real não é level up.
  assert.equal(levelUpSignal(0, 23), null);
});

test('progressão: missão já concluída na primeira leitura não celebra', () => {
  const seen = seedMissionCodes([{ code: 'play_one', completed: true }]);
  const result = missionSignals(seen, [
    { code: 'play_one', completed: true, xp_reward: 40 },
    { code: 'new_venue', completed: false, xp_reward: 60 },
  ]);
  assert.deepEqual(result.events, []);
  assert.equal(result.seen.has('play_one'), true);
});

test('progressão: missão que passa a concluída celebra uma vez e não repete', () => {
  const first = missionSignals(new Set(), [{ code: 'play_one', completed: true, xp_reward: 40 }]);
  assert.deepEqual(first.events, [{ code: 'play_one', xp: 40 }]);

  const again = missionSignals(first.seen, [{ code: 'play_one', completed: true, xp_reward: 40 }]);
  assert.deepEqual(again.events, []);
});

test('progressão: reset semanal libera a mesma missão para a semana seguinte', () => {
  const seen = new Set(['play_one']);
  const reset = missionSignals(seen, [{ code: 'play_one', completed: false, xp_reward: 40 }]);
  assert.equal(reset.seen.has('play_one'), false);

  const nextWeek = missionSignals(reset.seen, [
    { code: 'play_one', completed: true, xp_reward: 40 },
  ]);
  assert.deepEqual(nextWeek.events, [{ code: 'play_one', xp: 40 }]);
});

test('progressão: payload do resgate usa o TrackLevel e cobre item ausente', () => {
  const payload = rewardClaimPayload(
    {
      level: 12,
      xp_required: 1200,
      item_code: 'emote_chat',
      item_name: 'Emote de chat',
      free_tickets: 2,
      track: 'free',
      claimed: true,
      available: false,
    },
    { level: 12, itemName: 'Recompensa', track: 'free' },
  );
  assert.deepEqual(payload, {
    level: 12,
    itemName: 'Emote de chat',
    itemCode: 'emote_chat',
    track: 'free',
    freeTickets: 2,
  });
});

test('progressão: payload cai no nome já conhecido e zera ingressos negativos', () => {
  const payload = rewardClaimPayload(
    {
      level: 4,
      xp_required: 400,
      item_code: null,
      item_name: null,
      free_tickets: -1,
      track: '',
      claimed: true,
      available: false,
    },
    { level: 4, itemName: 'Acessório de personagem', track: 'pass' },
  );
  assert.equal(payload.itemName, 'Acessório de personagem');
  assert.equal(payload.itemCode, null);
  assert.equal(payload.track, 'pass');
  assert.equal(payload.freeTickets, 0);
});
