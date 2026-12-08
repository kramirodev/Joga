import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { createPresenceHeartbeat } from './presenceHeartbeat.ts';

test('heartbeat envia no start, a cada 60 s e não duplica', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let calls = 0;
    const heartbeat = createPresenceHeartbeat({
      send: () => {
        calls += 1;
      },
    });
    heartbeat.start();
    assert.equal(calls, 1);
    assert.equal(heartbeat.isRunning(), true);

    mock.timers.tick(60_000);
    await Promise.resolve();
    assert.equal(calls, 2);

    heartbeat.start();
    await Promise.resolve();
    assert.equal(calls, 2, 'start repetido não cria segundo intervalo');

    mock.timers.tick(120_000);
    await Promise.resolve();
    assert.equal(calls, 4);

    heartbeat.stop();
    assert.equal(heartbeat.isRunning(), false);
    mock.timers.tick(180_000);
    await Promise.resolve();
    assert.equal(calls, 4);
  } finally {
    mock.timers.reset();
  }
});

test('background pausa e foreground reenvia imediatamente', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let calls = 0;
    const heartbeat = createPresenceHeartbeat({
      send: () => {
        calls += 1;
      },
    });
    heartbeat.handleAppState('active');
    assert.equal(calls, 1);

    heartbeat.handleAppState('background');
    assert.equal(heartbeat.isRunning(), false);
    mock.timers.tick(120_000);
    await Promise.resolve();
    assert.equal(calls, 1);

    heartbeat.handleAppState('active');
    assert.equal(calls, 2);
    assert.equal(heartbeat.isRunning(), true);
  } finally {
    mock.timers.reset();
  }
});

test('falha do heartbeat não propaga nem interrompe o intervalo', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let calls = 0;
    const heartbeat = createPresenceHeartbeat({
      send: async () => {
        calls += 1;
        throw new Error('404');
      },
    });
    heartbeat.start();
    mock.timers.tick(60_000);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(calls, 2);
    assert.equal(heartbeat.isRunning(), true);
  } finally {
    mock.timers.reset();
  }
});
