import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { JwtAuthGuard } from './jwt-auth.guard';

const ctx = (method: string, path = '/api/leads') =>
  ({ switchToHttp: () => ({ getRequest: () => ({ method, path }) }), getHandler: () => ({}), getClass: () => ({}) }) as unknown as ExecutionContext;

describe('JwtAuthGuard company view', () => {
  const guard = new JwtAuthGuard();
  const viewer = { id: 'u', must_change_password: false, view_as: true };

  it('lets a company-view session read', () => {
    expect(guard.handleRequest(null, viewer, null, ctx('GET'))).toBe(viewer);
  });

  it('refuses every write in company view, with a code the web can show', () => {
    for (const m of ['POST', 'PATCH', 'PUT', 'DELETE']) {
      expect(() => guard.handleRequest(null, viewer, null, ctx(m))).toThrow(ForbiddenException);
    }
  });

  it('still lets the admin sign out', () => {
    expect(guard.handleRequest(null, viewer, null, ctx('POST', '/api/auth/logout'))).toBe(viewer);
  });

  it('does not touch a normal session', () => {
    const normal = { id: 'u', must_change_password: false };
    expect(guard.handleRequest(null, normal, null, ctx('POST'))).toBe(normal);
  });
});
