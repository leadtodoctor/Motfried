import { decodeCursor, encodeCursor } from './cursor';

describe('cursor', () => {
  it('round-trips a time and an id', () => {
    const at = new Date('2026-12-20T10:00:00.123Z');
    expect(decodeCursor(encodeCursor(at, 42))).toEqual({ at: at.getTime(), id: 42 });
    expect(decodeCursor(encodeCursor(1766224800123, '7'))).toEqual({ at: 1766224800123, id: 7 });
  });

  it('reads a missing or malformed cursor as the first page', () => {
    expect(decodeCursor(undefined)).toBeNull();
    expect(decodeCursor('')).toBeNull();
    expect(decodeCursor('not a cursor')).toBeNull();
    expect(decodeCursor(Buffer.from('abc_def').toString('base64url'))).toBeNull();
    expect(decodeCursor('x'.repeat(80))).toBeNull();
  });
});
