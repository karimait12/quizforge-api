import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicAddress } from './safe-url.ts';

test('public URL fetcher address checks reject private, local, and reserved IP ranges', () => {
  for (const address of [
    '0.0.0.0',
    '10.0.0.5',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.20.0.1',
    '192.168.1.1',
    '198.18.0.1',
    '203.0.113.1',
    '224.0.0.1',
    '::1',
    'fc00::1',
    'fe80::1',
    '2001:0::1',
    '2001:2::1',
    '2001:db8::1',
    '2002:c0a8:101::1',
    '3fff::1',
  ]) {
    assert.equal(isPublicAddress(address), false, `${address} must be blocked`);
  }

  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('1.1.1.1'), true);
  assert.equal(isPublicAddress('2001:4860:4860::8888'), true);
});
