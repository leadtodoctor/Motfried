import { viewedCompany } from './view-company';

const ID = '0b6f1c1e-2a3b-4c5d-8e9f-0a1b2c3d4e5f';
const req = (headers: Record<string, string>) => ({ headers }) as any;

describe('viewedCompany', () => {
  it('reads the X-View-Company header', () => {
    expect(viewedCompany(req({ 'x-view-company': ID.toUpperCase() }))).toBe(ID);
  });

  it('ignores a header that is not a company id', () => {
    expect(viewedCompany(req({ 'x-view-company': '1 OR 1=1' }))).toBeNull();
  });

  it('reads a Referer from a view page on our own site', () => {
    expect(viewedCompany(req({ host: 'app.example.com', referer: `https://app.example.com/platform/view/${ID}/leads?x=1` }))).toBe(ID);
    expect(viewedCompany(req({ host: 'backend:3000', 'x-forwarded-host': 'app.example.com', referer: `https://app.example.com/platform/view/${ID}` }))).toBe(ID);
    expect(viewedCompany(req({ host: 'backend:3000', referer: `https://app.example.com/platform/view/${ID}/` }), 'https://app.example.com')).toBe(ID);
  });

  it('ignores a Referer from another site or from any other page', () => {
    expect(viewedCompany(req({ host: 'app.example.com', referer: `https://evil.example.com/platform/view/${ID}/leads` }), '')).toBeNull();
    expect(viewedCompany(req({ host: 'app.example.com', referer: 'https://app.example.com/platform/companies' }))).toBeNull();
    expect(viewedCompany(req({ host: 'app.example.com', referer: `https://app.example.com/leads/platform/view/${ID}` }))).toBeNull();
    expect(viewedCompany(req({}))).toBeNull();
    expect(viewedCompany(undefined)).toBeNull();
  });
});
