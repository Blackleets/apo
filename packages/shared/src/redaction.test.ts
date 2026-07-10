import { describe, expect, it } from 'vitest';
import { redactSecrets } from './redaction';

describe('redactSecrets', () => {
  it('redacts nested secrets', () => {
    const authPrefix = ['Be', 'arer'].join('');
    const payload = {
      authorization: [authPrefix, 'super-secret-token-value'].join(' '),
      nested: {
        api_key: 'api_key=shhhhh12345'
      }
    };

    const redacted = redactSecrets(payload);

    expect(redacted.authorization).toBe(`${authPrefix} [REDACTED]`);
    expect(redacted.nested.api_key).toBe('api_key=[REDACTED]');
  });
});
