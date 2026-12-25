import { readKey } from './cached-read';

describe('readKey', () => {
  it('is the same for the same question in another order, and different for anything else', () => {
    const k = readKey('u1', '/api/leads?status=new&limit=50');
    expect(readKey('u1', '/api/leads?limit=50&status=new')).toBe(k);
    expect(readKey('u2', '/api/leads?status=new&limit=50')).not.toBe(k);
    expect(readKey('u1', '/api/leads?status=new&limit=51')).not.toBe(k);
    expect(readKey('u1', '/api/bookings?status=new&limit=50')).not.toBe(k);
    // a value holding a separator is not two values
    expect(readKey('u1', '/api/leads?q=a%26b%3Dc')).not.toBe(readKey('u1', '/api/leads?q=a&b=c'));
  });
});
