/**
 * Unit Tests - Logging Interceptor
 */

import { Logger, StreamableFile } from '@nestjs/common';
import { LoggingInterceptor } from './logging.interceptor';
import { firstValueFrom, of } from 'rxjs';
import { tap } from 'rxjs/operators';

describe('LoggingInterceptor', () => {
  let interceptor: LoggingInterceptor;

  beforeEach(() => {
    interceptor = new LoggingInterceptor();
  });

  it('should be defined', () => {
    expect(interceptor).toBeDefined();
  });

  it('should intercept and log requests', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'GET',
          url: '/api/test',
          ip: '127.0.0.1',
        }),
        getResponse: () => ({ statusCode: 200 }),
      }),
    } as any;

    const call = {
      handle: () => of({ message: 'success' }),
    } as any;

    const spy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});

    try {
      expect(await firstValueFrom(interceptor.intercept(context, call))).toEqual({ message: 'success' });
      expect(spy).toHaveBeenCalledWith('[GET] /api/test - IP: 127.0.0.1');
      expect(spy).toHaveBeenCalledWith(expect.stringMatching(/^\[GET\] \/api\/test - 200 - \d+ms$/));
    } finally {
      spy.mockRestore();
    }
  });
});

/**
 * Unit Tests - Sensitive Data Interceptor
 */

import { SensitiveDataInterceptor } from './sensitive-data.interceptor';

describe('SensitiveDataInterceptor', () => {
  let interceptor: SensitiveDataInterceptor;

  beforeEach(() => {
    interceptor = new SensitiveDataInterceptor();
  });

  it('should be defined', () => {
    expect(interceptor).toBeDefined();
  });

  it('should strip sensitive data from response', async () => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ method: 'GET', url: '/api/test' }),
      }),
    } as any;

    const call = {
      handle: () => of({
        id: '1',
        name: 'Test',
        password_hash: 'secret-hash',
        password: 'plain',
        token: 'reset-token',
        refresh_token: 'refresh',
        email: 'test@example.com',
      }),
    } as any;

    // Awaited, not asserted inside subscribe: a failure there is rethrown after the test ends and crashes the run
    const result: any = await firstValueFrom(interceptor.intercept(context, call));
    expect(result).toEqual({ id: '1', name: 'Test', email: 'test@example.com' });
  });
});

describe('SensitiveDataInterceptor keeps values that are not plain data', () => {
  const run = (body: unknown) => {
    const interceptor = new SensitiveDataInterceptor();
    const context = { switchToHttp: () => ({ getRequest: () => ({}) }), getHandler: () => null, getClass: () => null } as any;
    return firstValueFrom(interceptor.intercept(context, { handle: () => of(body) } as any));
  };

  it('dates survive (they used to come out as {} in every response)', async () => {
    const at = new Date('2026-12-01T10:00:00.000Z');
    const out: any = await run({ current_period_end: at, items: [{ created_at: at }], nested: { at } });
    expect(out.current_period_end).toBeInstanceOf(Date);
    expect(JSON.parse(JSON.stringify(out))).toEqual({
      current_period_end: '2026-12-01T10:00:00.000Z',
      items: [{ created_at: '2026-12-01T10:00:00.000Z' }],
      nested: { at: '2026-12-01T10:00:00.000Z' },
    });
  });

  it('still strips credentials from class instances (entities) and nested relations', async () => {
    class User { id = 'u1'; password_hash = 'secret'; created_at = new Date(0); }
    const out: any = await run({ user: new User(), list: [new User()] });
    expect(out.user.password_hash).toBeUndefined();
    expect(out.list[0].password_hash).toBeUndefined();
    expect(out.user.created_at).toBeInstanceOf(Date);
  });

  it('leaves a file download alone (it used to be rebuilt into a plain object)', async () => {
    const file = new StreamableFile(Buffer.from('PK'));
    expect(await run(file)).toBe(file);
  });

  it('leaves buffers and null alone', async () => {
    const out: any = await run({ file: Buffer.from('x'), none: null });
    expect(Buffer.isBuffer(out.file)).toBe(true);
    expect(out.none).toBeNull();
  });
});
