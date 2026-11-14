import { describe, expect, it } from 'vitest';
import { RESET_ERRORS, resetErrorMessage } from '../lib/password-reset';

describe('resetErrorMessage', () => {
  it('has a distinct Arabic message for each reason the API gives', () => {
    for (const code of ['invalid', 'expired', 'used']) expect(resetErrorMessage(code)).toBe(RESET_ERRORS[code]);
    expect(new Set(Object.values(RESET_ERRORS)).size).toBe(3);
  });
  it('shows nothing for anything else (including prototype keys)', () => {
    for (const v of [undefined, '', 'x', 'constructor', '__proto__', 42, null]) expect(resetErrorMessage(v)).toBe('');
  });
});
