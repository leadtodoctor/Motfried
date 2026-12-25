import { Controller, Get, Module, Res } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { configureApp } from './app.setup';

@Controller()
class Answers {
  @Get('big') big() { return Array.from({ length: 200 }, (_, id) => ({ id, name: `عميل ${id}` })); }
  @Get('small') small() { return { ok: true }; }
  @Get('stream') stream(@Res() res: any) { res.set('Content-Type', 'text/event-stream; charset=utf-8'); res.end('data: x\n\n'.repeat(500)); }
}
@Module({ controllers: [Answers] })
class AnswersModule {}

describe('compressed answers', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AnswersModule] }).compile()).createNestApplication<NestExpressApplication>({ rawBody: true });
    configureApp(app);
    await app.init();
  });
  afterAll(() => app.close());
  const get = (path: string, encoding = 'gzip') => request(app.getHttpServer()).get(`/api/${path}`).set('Accept-Encoding', encoding);

  it('compresses a large answer for whoever can read it, with the same content', async () => {
    const zipped = await get('big');
    const plain = await get('big', 'identity');
    expect(zipped.headers['content-encoding']).toBe('gzip');
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect(zipped.body).toEqual(plain.body);
  });

  it('leaves a small answer and a live stream as they are', async () => {
    expect((await get('small')).headers['content-encoding']).toBeUndefined();
    expect((await get('stream')).headers['content-encoding']).toBeUndefined();
  });
});
