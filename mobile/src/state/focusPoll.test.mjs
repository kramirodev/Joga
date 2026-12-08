import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { createFocusPoll } from './focusPoll.ts';

test('poll de foco atualiza no foco e a cada 60 s, e para no blur', async () => {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let calls = 0;
    const poll = createFocusPoll({
      refresh: () => {
        calls += 1;
      },
      immediate: true,
    });
    poll.focus();
    assert.equal(calls, 1);
    assert.equal(poll.isActive(), true);

    mock.timers.tick(60_000);
    await Promise.resolve();
    assert.equal(calls, 2);

    poll.focus();
    await Promise.resolve();
    assert.equal(calls, 2, 'foco repetido não duplica o intervalo');

    poll.blur();
    assert.equal(poll.isActive(), false);
    mock.timers.tick(120_000);
    await Promise.resolve();
    assert.equal(calls, 2);
  } finally {
    mock.timers.reset();
  }
});
