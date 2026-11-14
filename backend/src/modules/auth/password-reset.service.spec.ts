jest.mock('argon2', () => ({ hash: async (p: string) => `$argon2id$fake$${p}` }));
import { JwtService } from '@nestjs/jwt';
import { PasswordResetService } from './password-reset.service';
import { UserStatus } from '../users/entities/user.entity';

const SECRET = 'x'.repeat(40);

function setup(over: Partial<{ status: UserStatus; email: string }> = {}) {
  const user: any = { id: 'u1', name: 'Dr A', email: 'a@x.com', status: over.status ?? UserStatus.ACTIVE, token_version: 0, phone_key: null };
  const rows = new Map<string, any>();
  const users = { findOne: async ({ where }: any) => (where.email ? (where.email === user.email ? user : null) : where.id === user.id ? user : null) };
  const tokens: any = {
    findOne: async ({ where }: any) => (where.id ? rows.get(where.id) ?? null : [...rows.values()].filter((r) => r.user_id === where.user_id).sort((a, b) => +b.created_at - +a.created_at)[0] ?? null),
    create: (r: any) => ({ created_at: new Date(), ...r }),
    save: async (r: any) => { rows.set(r.id, r); return r; },
    manager: {
      transaction: async (cb: any) => cb({
        update: async (entity: any, where: any, set: any) => {
          if (entity.name === 'PasswordResetToken') {
            const hit = [...rows.values()].filter((r) => (where.id ? r.id === where.id : r.user_id === where.user_id) && !r.used_at);
            hit.forEach((r) => Object.assign(r, set));
            return { affected: hit.length };
          }
          Object.assign(user, set); return { affected: 1 };
        },
        increment: async (_e: any, _w: any, col: string, n: number) => { user[col] += n; },
      }),
    },
  };
  const sent: any[] = [];
  const mail: any = { send: async (m: any) => { sent.push(m); return true; } };
  const config: any = { get: (k: string) => ({ JWT_SECRET: SECRET, FRONTEND_URL: 'https://app.test' } as any)[k] };
  const svc = new PasswordResetService(users as any, tokens, new JwtService({ secret: SECRET }), config, mail);
  const tokenFromMail = () => decodeURIComponent(/token=([^\s"]+)/.exec(sent[sent.length - 1].text)![1]);
  return { svc, user, rows, sent, tokenFromMail };
}
const codeOf = async (p: Promise<any>) => p.then(() => 'ok', (e) => e.getResponse().code);

describe('PasswordResetService', () => {
  it('sends a link for a registered active email and nothing for anyone else', async () => {
    const s = setup();
    await s.svc.request('nobody@x.com');
    await s.svc.request('');
    expect(s.sent).toHaveLength(0);
    await s.svc.request(' A@X.com ');
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].to).toBe('a@x.com');
    expect(s.sent[0].text).toContain('https://app.test/reset-password?token=');
    expect(setup({ status: UserStatus.SUSPENDED }).sent).toHaveLength(0);
    const blocked = setup({ status: UserStatus.SUSPENDED });
    await blocked.svc.request('a@x.com');
    expect(blocked.sent).toHaveLength(0);
  });

  it('sends one email when asked twice in a row', async () => {
    const s = setup();
    await s.svc.request('a@x.com'); await s.svc.request('a@x.com');
    expect(s.sent).toHaveLength(1);
  });

  it('accepts a fresh link, sets the password once, ends sessions, then calls the link used', async () => {
    const s = setup();
    await s.svc.request('a@x.com');
    const token = s.tokenFromMail();
    expect((await s.svc.check(token)).valid).toBe(true);
    await s.svc.reset(token, 'a brand new pass');
    expect(s.user.password_hash).toMatch(/^\$argon2/);
    expect(s.user.token_version).toBe(1);
    expect(await codeOf(s.svc.check(token))).toBe('used');
    expect(await codeOf(s.svc.reset(token, 'another new pass'))).toBe('used');
  });

  it('rejects garbage, a token signed with the login key, an expired one and one whose account changed', async () => {
    const s = setup();
    expect(await codeOf(s.svc.check('not-a-token'))).toBe('invalid');
    const loginToken = new JwtService({ secret: SECRET }).sign({ sub: 'u1', email: 'a@x.com', jti: 'j', purpose: 'password-reset' });
    expect(await codeOf(s.svc.check(loginToken))).toBe('invalid');

    await s.svc.request('a@x.com');
    const token = s.tokenFromMail();
    const row = [...s.rows.values()][0];
    row.expires_at = new Date(Date.now() - 1000);
    expect(await codeOf(s.svc.check(token))).toBe('expired');
    row.expires_at = new Date(Date.now() + 60000);
    s.user.email = 'changed@x.com';
    expect(await codeOf(s.svc.check(token))).toBe('invalid');
    s.user.email = 'a@x.com'; s.user.status = UserStatus.SUSPENDED;
    expect(await codeOf(s.svc.check(token))).toBe('invalid');
  });

  it('masks the email it reports', async () => {
    const s = setup();
    await s.svc.request('a@x.com');
    expect((await s.svc.check(s.tokenFromMail())).email).toBe('a*@x.com');
  });
});
