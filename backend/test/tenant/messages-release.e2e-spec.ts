/** Phase 4d: the wording reps send (system templates + each doctor's messages) and publishing the Android build. */
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { CompanyMembership } from '../../src/modules/company-memberships/entities/company-membership.entity';
import { readApkVersion, zipEntry } from '../../src/features/app-release/apk-version';

const FIXTURE = readFileSync(join(__dirname, 'fixtures', 'manifest-only-1.11.1.apk'));
const apkWithCode = (code: number) => {
  const buf = Buffer.from(FIXTURE);
  // stored, not deflated, so the entry is a view on the buffer and the write lands in it
  zipEntry(buf, 'AndroidManifest.xml')!.writeUInt32LE(code, (readApkVersion(buf) as any).versionCodeOffset);
  return buf;
};

describe('Messages admin + app release', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const put = (who: string, url: string, body: any) => h.http().put('/api' + url).set(h.as(who)).send(body);

  beforeAll(async () => {
    process.env.RELEASE_DIR = mkdtempSync(join(tmpdir(), 'releases-'));
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Msg A'); const B = await h.mkCompany('Msg B');
    await h.subscribe(A.id); await h.subscribe(B.id);
    ids.A = A.id; ids.B = B.id;
    ids.admin = (await h.mkUser('admin', 'admin@m.test', A.id, 'admin')).id; h.tokenFor('admin', ids.admin);
    ids.adminB = (await h.mkUser('adminB', 'admin-b@m.test', B.id, 'admin')).id; h.tokenFor('adminB', ids.adminB);
    ids.owner = (await h.mkUser('owner', 'owner@m.test', A.id, 'owner')).id; h.tokenFor('owner', ids.owner);
    ids.t1 = (await h.post('owner', '/teams', { name: 'فريق 1', code: 'A' })).body.id;
    ids.t2 = (await h.post('owner', '/teams', { name: 'فريق 2', code: 'B' })).body.id;
    for (const [key, role, team] of [['tl1', 'team_lead', 1], ['tl2', 'team_lead', 2], ['rep', 'sales', 1]] as const) {
      ids[key] = (await h.mkUser(key, `${key}@m.test`, A.id, role)).id;
      await h.db.getRepository(CompanyMembership).update({ company_id: A.id, user_id: ids[key] }, { team_id: team === 1 ? ids.t1 : ids.t2 });
      h.tokenFor(key, ids[key]);
    }
    ids.pa = (await h.mkUser('padmin', 'pa@m.test', null, undefined, 'platform_admin')).id; h.tokenFor('pa', ids.pa);
    ids.d1 = await fx.mkDoctor(A.id, 'د. أحمد', { team_id: ids.t1 });
    ids.d2 = await fx.mkDoctor(A.id, 'د. سارة', { team_id: ids.t1 });
    ids.dB = await fx.mkDoctor(B.id, 'د. غريب');
    ids.camp = await fx.mkCampaign(A.id, ids.d1);
    await fx.link(A.id, ids.rep, ids.d1, 'primary');
  });
  afterAll(async () => { await h.app?.close(); });

  describe('system templates', () => {
    it('lists the shipped templates with the names the editor may use', async () => {
      const r = (await h.get('admin', '/templates')).body;
      expect(r.templates.map((t: any) => t.key).sort()).toEqual(['booking_summary', 'reminder_call_script', 'whatsapp_followup']);
      expect(r.templates.every((t: any) => t.custom === false && t.body === t.shippedBody)).toBe(true);
      expect(r.placeholders.find((p: any) => p.key === 'case_name').help).toContain('اسم الحالة');
      expect((await h.get('tl1', '/templates')).status).toBe(200);
      expect((await h.get('rep', '/templates')).status).toBe(403);
    });

    it('only an admin rewords one, and typos are refused while the admin is there', async () => {
      expect((await put('tl1', '/templates/whatsapp_followup', { body: 'x' })).status).toBe(403);
      expect((await put('admin', '/templates/nope', { body: 'x' })).status).toBe(404);
      expect((await put('admin', '/templates/whatsapp_followup', { body: '  ' })).status).toBe(400);
      expect((await put('admin', '/templates/whatsapp_followup', { body: 'x'.repeat(4001) })).status).toBe(400);
      const bad = await put('admin', '/templates/whatsapp_followup', { body: 'أهلاً {{lead_nam}}' });
      expect(bad.status).toBe(400);
      expect(bad.body.unknown).toEqual(['lead_nam']);
      expect(JSON.stringify(bad.body)).toContain('{{lead_nam}}');
    });

    it('a reworded template reaches the rep, and only that company', async () => {
      expect((await put('admin', '/templates/whatsapp_followup', { body: 'مرحباً {{lead_name}} من {{doctor_name}}' })).status).toBe(200);
      const t = (await h.get('admin', '/templates')).body.templates.find((x: any) => x.key === 'whatsapp_followup');
      expect(t).toMatchObject({ custom: true, body: 'مرحباً {{lead_name}} من {{doctor_name}}' });
      expect(t.shippedBody).not.toBe(t.body);
      expect((await h.get('adminB', '/templates')).body.templates.every((x: any) => !x.custom)).toBe(true);
      const lead = await fx.mkLead(ids.A, ids.camp, 'عميل', { owner_user_id: ids.rep, status: 'new' });
      const m = await h.get('rep', `/mobile/leads/${lead.id}/message/whatsapp_followup`);
      expect(JSON.stringify(m.body)).toContain('مرحباً عميل من د. أحمد');
    });

    it('goes back to the shipped wording on reset', async () => {
      expect((await h.del('tl1', '/templates/whatsapp_followup')).status).toBe(403);
      expect((await h.del('admin', '/templates/whatsapp_followup')).status).toBe(200);
      expect((await h.get('admin', '/templates')).body.templates.find((x: any) => x.key === 'whatsapp_followup').custom).toBe(false);
      expect((await h.del('admin', '/templates/nope')).status).toBe(404);
    });
  });

  describe("a doctor's messages", () => {
    it('are written by an admin, in order, with the names checked', async () => {
      expect((await h.post('tl1', `/doctors/${ids.d1}/messages`, { title: 'x', body: 'y' })).status).toBe(403);
      const a = await h.post('admin', `/doctors/${ids.d1}/messages`, { title: 'العنوان', body: 'عيادة {{doctor_name}} - {{lead_name}}' });
      expect(a.status).toBe(201);
      expect(a.body).toMatchObject({ ok: true, sortOrder: 1 });
      ids.m1 = a.body.id;
      const b = await h.post('admin', `/doctors/${ids.d1}/messages`, { title: 'تأكيد', body: 'ميعادك {{scheduled_date}}' });
      expect(b.body.sortOrder).toBe(2);
      ids.m2 = b.body.id;
      expect((await h.post('admin', `/doctors/${ids.d1}/messages`, { title: '', body: 'x' })).status).toBe(400);
      expect((await h.post('admin', `/doctors/${ids.d1}/messages`, { title: 't', body: '' })).status).toBe(400);
      const typo = await h.post('admin', `/doctors/${ids.d1}/messages`, { title: 't', body: '{{nope}}' });
      expect(typo.status).toBe(400);
      expect(JSON.stringify(typo.body)).toContain('{{nope}}');
      expect((await h.post('admin', `/doctors/${ids.dB}/messages`, { title: 't', body: 'b' })).status).toBe(404);
    });

    it('are listed to every manager of the company (one group), not to reps or other companies', async () => {
      const r = (await h.get('tl1', `/doctors/${ids.d1}/messages`)).body;
      expect(r).toMatchObject({ doctorId: ids.d1, doctorName: 'د. أحمد' });
      expect(r.messages.map((m: any) => m.title)).toEqual(['العنوان', 'تأكيد']);
      expect(r.placeholders).toContain('case_name');
      expect((await h.get('tl2', `/doctors/${ids.d1}/messages`)).status).toBe(200);
      expect((await h.get('rep', `/doctors/${ids.d1}/messages`)).status).toBe(403);
      expect((await h.get('admin', `/doctors/${ids.dB}/messages`)).status).toBe(404);
    });

    it('reach the rep\'s phone filled with the lead\'s data', async () => {
      const lead = await fx.mkLead(ids.A, ids.camp, 'منى', { owner_user_id: ids.rep, status: 'new' });
      const r = await h.get('rep', `/mobile/leads/${lead.id}/doctor-messages`);
      expect(r.status).toBe(200);
      expect(r.body.messages.find((m: any) => m.title === 'العنوان').text).toBe('عيادة د. أحمد - منى');
    });

    it('can be edited and deleted, in the company only', async () => {
      expect((await h.patch('admin', `/doctor-messages/${ids.m2}`, { body: 'ميعادك {{scheduled_date}} الساعة {{scheduled_time}}' })).status).toBe(200);
      expect((await h.patch('admin', `/doctor-messages/${ids.m2}`, { body: '{{bad}}' })).status).toBe(400);
      expect((await h.patch('admin', `/doctor-messages/${ids.m2}`, { title: '' })).status).toBe(400);
      expect((await h.patch('adminB', `/doctor-messages/${ids.m2}`, { title: 'سرقة' })).status).toBe(404);
      expect((await h.del('adminB', `/doctor-messages/${ids.m2}`)).status).toBe(404);
      expect((await h.patch('tl1', `/doctor-messages/${ids.m2}`, { title: 'x' })).status).toBe(403);
      const list = (await h.get('admin', `/doctors/${ids.d1}/messages`)).body.messages;
      expect(list.find((m: any) => m.id === ids.m2).body).toContain('الساعة');
      const extra = await h.post('admin', `/doctors/${ids.d1}/messages`, { title: 'مؤقتة', body: 'x' });
      expect((await h.del('admin', `/doctor-messages/${extra.body.id}`)).status).toBe(200);
      expect((await h.del('admin', `/doctor-messages/${extra.body.id}`)).status).toBe(404);
    });

    it('copy from another doctor, renaming and never doubling', async () => {
      const first = await h.post('admin', `/doctors/${ids.d2}/messages/copy`, { fromDoctorId: ids.d1 });
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ copied: 2, skipped: 0, from: 'د. أحمد' });
      const second = await h.post('admin', `/doctors/${ids.d2}/messages/copy`, { fromDoctorId: ids.d1 });
      expect(second.body).toMatchObject({ copied: 0, skipped: 2 });
      const list = (await h.get('admin', `/doctors/${ids.d2}/messages`)).body.messages;
      expect(list.map((m: any) => m.title)).toEqual(['العنوان', 'تأكيد']);
      expect(list[0].body).toBe('عيادة {{doctor_name}} - {{lead_name}}');
      expect((await h.post('admin', `/doctors/${ids.d2}/messages/copy`, { fromDoctorId: ids.d2 })).status).toBe(400);
      expect((await h.post('admin', `/doctors/${ids.d2}/messages/copy`, { fromDoctorId: ids.dB })).status).toBe(404);
      expect((await h.post('admin', `/doctors/${ids.d2}/messages/copy`, {})).status).toBe(400);
      expect((await h.post('tl1', `/doctors/${ids.d2}/messages/copy`, { fromDoctorId: ids.d1 })).status).toBe(403);
    });
  });

  describe('publishing the Android build', () => {
    const publish = (who: string | null, buf: Buffer, fields: Record<string, string> = {}) => {
      let r = h.http().post('/api/app-release');
      if (who) r = r.set(h.as(who));
      r = r.attach('file', buf, 'app-latest.apk');
      for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
      return r;
    };
    const binary = (res: any, cb: any) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

    it('the reader finds the version in a real manifest', () => {
      expect(readApkVersion(FIXTURE)).toMatchObject({ versionCode: 27, versionName: '1.11.1', packageName: expect.stringContaining('com.leadtodoctor.sales') });
      expect(readApkVersion(Buffer.from('not an apk at all, just text'.repeat(5)))).toBeNull();
    });

    it('answers "nothing published" until a build is', async () => {
      const r = await h.http().get('/api/mobile/downloads/version.json');
      expect(r.status).toBe(404);
      expect((await h.http().get('/api/mobile/downloads/app-latest.apk')).status).toBe(404);
    });

    it('is for platform admins only, and only for a real build of the app', async () => {
      expect((await publish(null, FIXTURE)).status).toBe(401);
      expect((await publish('admin', FIXTURE)).status).toBe(403);
      expect((await h.get('admin', '/app-release')).status).toBe(403);
      expect((await publish('pa', Buffer.from('definitely not an apk file'.repeat(4)))).status).toBe(400);
      expect((await h.http().post('/api/app-release').set(h.as('pa')).send({})).status).toBe(400);
      expect((await publish('pa', FIXTURE, { versionCode: '99' })).status).toBe(400);
    });

    it('publishes, and the phones see what the file carries', async () => {
      const r = await publish('pa', FIXTURE, { notes: 'نسخة فيها إصلاح التذكيرات' });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ versionCode: 27, versionName: '1.11.1', notes: 'نسخة فيها إصلاح التذكيرات' });
      expect(r.body.url).toMatch(/\/api\/mobile\/downloads\/app-latest\.apk$/);
      const v = await h.http().get('/api/mobile/downloads/version.json');
      expect(v.status).toBe(200);
      expect(v.body).toEqual({ versionCode: 27, versionName: '1.11.1', url: expect.stringMatching(/^https?:\/\/[^/]+\/api\/mobile\/downloads\/app-latest\.apk$/), notes: 'نسخة فيها إصلاح التذكيرات', mandatory: false });
      const apk = await h.http().get('/api/mobile/downloads/app-latest.apk').buffer().parse(binary);
      expect(apk.status).toBe(200);
      expect(apk.headers['content-type']).toContain('application/vnd.android.package-archive');
      expect((apk.body as Buffer).equals(FIXTURE)).toBe(true);
      expect((await h.get('pa', '/app-release')).body.current).toMatchObject({ versionCode: 27 });
    });

    it('turns the forced update on and off for the published build, without a re-upload', async () => {
      expect((await h.post('admin', '/app-release/mandatory', { mandatory: true })).status).toBe(403);
      expect((await h.post('pa', '/app-release/mandatory', { mandatory: true })).body).toEqual({ ok: true, mandatory: true });
      expect((await h.http().get('/api/mobile/downloads/version.json')).body).toMatchObject({ versionCode: 27, mandatory: true });
      expect((await h.get('pa', '/app-release')).body.current).toMatchObject({ mandatory: true });
      expect((await h.post('pa', '/app-release/mandatory', { mandatory: false })).body).toEqual({ ok: true, mandatory: false });
      expect((await h.http().get('/api/mobile/downloads/version.json')).body).toMatchObject({ mandatory: false });
    });

    it('lets the build pipeline publish with its own token, and refuses everything else', async () => {
      const prev = process.env.APP_RELEASE_TOKEN;
      try {
        delete process.env.APP_RELEASE_TOKEN;
        const none = await h.http().post('/api/app-release/ci').set('x-release-token', 'anything').attach('file', FIXTURE, 'app-latest.apk');
        expect(none.status).toBe(401); // no token configured: refuses even a correct-looking one
        process.env.APP_RELEASE_TOKEN = 'ci-secret-for-the-test-1234567890';
        expect((await h.http().post('/api/app-release/ci').attach('file', FIXTURE, 'app-latest.apk')).status).toBe(401);
        expect((await h.http().post('/api/app-release/ci').set('x-release-token', 'wrong').attach('file', FIXTURE, 'app-latest.apk')).status).toBe(401);
        const same = await h.http().post('/api/app-release/ci').set('x-release-token', process.env.APP_RELEASE_TOKEN).attach('file', FIXTURE, 'app-latest.apk');
        expect(same.status).toBe(409); // version 27 is already published: a repeat is refused like any other
      } finally {
        if (prev === undefined) delete process.env.APP_RELEASE_TOKEN; else process.env.APP_RELEASE_TOKEN = prev;
      }
    });

    it('refuses a build that is not newer unless forced', async () => {
      expect((await publish('pa', FIXTURE)).status).toBe(409);
      expect((await publish('pa', apkWithCode(26))).status).toBe(409);
      expect((await publish('pa', apkWithCode(28))).status).toBe(200);
      expect((await h.http().get('/api/mobile/downloads/version.json')).body.versionCode).toBe(28);
      expect((await publish('pa', apkWithCode(27), { force: 'true' })).status).toBe(200);
      expect((await h.http().get('/api/mobile/downloads/version.json')).body.versionCode).toBe(27);
    });
  });
});
