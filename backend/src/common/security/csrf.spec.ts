import { csrfVerdict } from './csrf';

const allowed = ['https://app.motafaredcrm.com', /^https:\/\/([a-z0-9-]+\.)?motafaredcrm\.com$/i];
const req = (method: string, headers: Record<string, string> = {}, url = '/api/leads') => ({ method, url, headers });

describe('CSRF protection', () => {
  it('lets reads through, whoever asks', () => {
    expect(csrfVerdict(req('GET', { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }), allowed)).toBe('ok');
  });

  it('accepts changes from the site’s own pages', () => {
    expect(csrfVerdict(req('POST', { origin: 'https://app.motafaredcrm.com', 'sec-fetch-site': 'same-origin' }), allowed)).toBe('ok');
    expect(csrfVerdict(req('PATCH', { origin: 'https://motafaredcrm.com' }), allowed)).toBe('ok');
    expect(csrfVerdict(req('DELETE', { referer: 'https://app.motafaredcrm.com/leads?x=1' }), allowed)).toBe('ok');
  });

  it('refuses changes another site sends', () => {
    expect(csrfVerdict(req('POST', { origin: 'https://evil.example' }), allowed)).toBe('refused');
    expect(csrfVerdict(req('POST', { origin: 'https://motafaredcrm.com.evil.io' }), allowed)).toBe('refused');
    expect(csrfVerdict(req('POST', { 'sec-fetch-site': 'cross-site' }), allowed)).toBe('refused');
    expect(csrfVerdict(req('PUT', { origin: 'null' }), allowed)).toBe('refused');
    expect(csrfVerdict(req('POST', { referer: 'https://evil.example/page' }), allowed)).toBe('refused');
  });

  it('leaves the phone app, server calls and signed webhooks alone', () => {
    expect(csrfVerdict(req('POST', { authorization: 'Bearer x' }), allowed)).toBe('ok');
    expect(csrfVerdict(req('POST', { origin: 'https://accept.paymob.com' }, '/api/webhooks/paymob'), allowed)).toBe('ok');
  });
});
