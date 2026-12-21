// What the app makes of the server's settings: whether screenshots are taken (the Head Admin's switch).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { shotsOn } from '../../src/shared/settings';

describe('shotsOn', () => {
  it('follows the Head Admin’s switch', () => {
    assert.equal(shotsOn({ screenshots: true }), true);
    assert.equal(shotsOn({ screenshots: false }), false);
  });
  it('takes none before the server’s settings are known', () => {
    assert.equal(shotsOn(null), false);
    assert.equal(shotsOn(undefined), false);
  });
  it('reads a server from before the switch (no `screenshots`) as on, as it was then', () => {
    assert.equal(shotsOn({}), true);
    assert.equal(shotsOn({ shotEveryMinutes: 5 } as never), true);
  });
});
