import assert from 'node:assert/strict';
import {test} from 'node:test';
import {localError, browserErrorCode} from '../src/local-errors.ts';

test('local error categories provide safe recovery without forwarding arbitrary tool output', () => {
  for (const input of [undefined, '__proto__', 'constructor', 'https://private/token', {message: 'secret'}]) {
    const error = localError(input);
    assert.equal(error.code, 'processing');
    assert.equal(error.action, 'retry');
    assert.ok(!error.text.includes('secret'));
    assert.ok(error.text.length <= 300);
  }
  assert.equal(localError('host_missing').action, 'setup');
  assert.equal(localError('network').action, 'retry');
  assert.equal(localError('rate_limit').action, 'none');
  assert.match(localError('restricted').hint, /cookies/);
  assert.match(localError('tls').hint, /segurança ativada/);
});

test('browser disk, security and connection errors have distinct recovery guidance', () => {
  assert.equal(browserErrorCode('FILE_NO_SPACE'), 'disk_full');
  assert.equal(browserErrorCode('FILE_ACCESS_DENIED'), 'file_access');
  assert.equal(browserErrorCode('FILE_SECURITY_CHECK_FAILED'), 'browser_blocked');
  assert.equal(browserErrorCode('NETWORK_TIMEOUT'), 'timeout');
  assert.equal(browserErrorCode('NETWORK_DISCONNECTED'), 'network');
  assert.equal(browserErrorCode('unknown'), 'browser_interrupted');
});
