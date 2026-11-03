import { describe, expect, it } from 'vitest';
import { gate, isPublicPath, safeNext } from '../lib/redirect';

describe('sign-up is reachable without a session', () => {
  it('/register is public; the dashboard is not', () => {
    expect(isPublicPath('/register')).toBe(true);
    expect(gate({ pathname: '/register', search: '', hasSession: false })).toBeNull();
    expect(gate({ pathname: '/doctors', search: '', hasSession: false })).toEqual({ redirect: '/login?next=%2Fdoctors' });
  });
  it('signing in never sends someone back to the sign-up page', () => {
    expect(safeNext('/register')).toBe('/');
    expect(safeNext('/register?x=1')).toBe('/');
  });
  it('a lookalike path is not public', () => {
    expect(isPublicPath('/registerx')).toBe(false);
    expect(isPublicPath('/register/../doctors')).toBe(false);
  });
});
