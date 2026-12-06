/** Phase 2: importing leads from Excel/CSV files in three steps, through the real HTTP pipeline. */
import * as ExcelJS from 'exceljs';
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { Lead } from '../../src/domain/core/lead.entity';
import { LeadPhone } from '../../src/domain/core/lead-phone.entity';
import { Upload } from '../../src/domain/core/upload.entity';
import { Doctor } from '../../src/domain/core/doctor.entity';
import { decodeUploadedText } from '../../src/common/text/decode-text';
import { parseCsv } from '../../src/common/sheet/csv';

describe('Uploads: Excel / CSV import', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const csv = (s: string) => Buffer.from(s, 'utf8');
  const send = (who: string, campaign: number, file: Buffer, name = 'leads.csv') =>
    h.http().post(`/api/campaigns/${campaign}/upload`).set(h.as(who)).attach('file', file, name);
  const cols = (who: string, campaign: number, token: string, body: any) => h.post(who, `/campaigns/${campaign}/upload/${token}/columns`, body);
  const confirm = (who: string, campaign: number, token: string, body: any = {}) => h.post(who, `/campaigns/${campaign}/upload/${token}/confirm`, body);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    const A = await h.mkCompany('Up A');
    const B = await h.mkCompany('Up B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    ids.A = A.id;
    ids.B = B.id;
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'admin', 'team_lead', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r, `${r}-${t}@up.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
    ids.docA = await fx.mkDoctor(A.id, 'د. أحمد');
    ids.campA = await fx.mkCampaign(A.id, ids.docA, 'حملة أ');
    ids.docB = await fx.mkDoctor(B.id, 'د. ب');
    ids.campB = await fx.mkCampaign(B.id, ids.docB, 'حملة ب');
    ids.docOff = await fx.mkDoctor(A.id, 'د. متوقف', { active: false });
    ids.campOff = await fx.mkCampaign(A.id, ids.docOff, 'حملة متوقفة');
    ids.svc = await fx.mkService(A.id, 'تقويم');
    ids.svcOff = await fx.mkService(A.id, 'قديمة', false);
  });
  afterAll(async () => { await h.app?.close(); });

  describe('helpers', () => {
    it('decodes UTF-8, BOM, UTF-16 and windows-1256 text', () => {
      const ar = 'الاسم,الرقم\nأحمد,01012345678';
      expect(decodeUploadedText(Buffer.from(ar, 'utf8')).encoding).toBe('utf-8');
      expect(decodeUploadedText(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ar)])).text).toBe(ar);
      const u16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(ar, 'utf16le')]);
      expect(decodeUploadedText(u16)).toMatchObject({ text: ar, encoding: 'utf-16le' });
      expect(decodeUploadedText(Buffer.from(ar, 'utf16le')).encoding).toBe('utf-16le');
      const cp1256 = Buffer.from([0xc7, 0xe1, 0xc7, 0xdf, 0xe3]); // "الاكم" in windows-1256
      expect(decodeUploadedText(cp1256).encoding).toBe('windows-1256');
    });
    it('parses quoted CSV cells, doubled quotes, embedded newlines and semicolon files', () => {
      expect(parseCsv('a,b\n"x, y","he said ""hi"""\n"l1\nl2",3')).toEqual([['a', 'b'], ['x, y', 'he said "hi"'], ['l1\nl2', '3']]);
      expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    });
  });

  describe('access', () => {
    it('is for those with uploads.manage only, inside their own company', async () => {
      for (const w of ['sales_A', 'team_lead_A']) expect((await send(w, ids.campA, csv('p\n01012345678'))).status).toBe(403);
      expect((await send('owner_B', ids.campA, csv('p\n01012345678'))).status).toBe(404);
      expect((await h.get('sales_A', `/campaigns/${ids.campA}/uploads`)).status).toBe(403);
      expect((await h.get('owner_B', `/campaigns/${ids.campA}/uploads`)).status).toBe(404);
      expect((await h.http().post(`/api/campaigns/${ids.campA}/upload`).attach('file', csv('p\n1'), 'x.csv')).status).toBe(401);
    });
  });

  describe('step 1: reading the file', () => {
    it('needs a file or a sheet link, a campaign of an active doctor, and at least one data row', async () => {
      expect((await h.post('admin_A', `/campaigns/${ids.campA}/upload`, {})).body.message).toContain('ارفع ملف');
      expect((await send('admin_A', ids.campOff, csv('p\n01012345678'))).body.code).toBe('DOCTOR_INACTIVE');
      expect((await send('admin_A', ids.campA, csv('الاسم,الرقم\n'))).status).toBe(400);
      expect((await send('admin_A', ids.campA, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0, 0, 0]), 'old.xls')).body.message).toContain('تعذر قراءة الملف');
      expect((await h.post('admin_A', `/campaigns/${ids.campA}/upload`, { sheetUrl: 'https://evil.example/x' })).body.message).toContain('Google Sheets');
    });
    it('returns the headers, a five-row sample and the total, skipping blank columns and empty rows', async () => {
      const rows = ['الاسم,الرقم,,الرقم'];
      for (let i = 0; i < 8; i++) rows.push(`عميل ${i},0101000000${i},,x`);
      rows.push(',,,');
      const res = await send('admin_A', ids.campA, csv(rows.join('\n')));
      expect(res.status).toBe(200);
      expect(res.body.headers).toEqual(['الاسم', 'الرقم', 'الرقم (2)']);
      expect(res.body.totalRows).toBe(8);
      expect(res.body.sampleRows).toHaveLength(5);
      expect(res.body.sourceEncoding).toBe('utf-8');
      expect(typeof res.body.rawToken).toBe('string');
    });
    it('reads the first tab of an xlsx file (numbers typed as numbers lose their leading zero and still count)', async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('one');
      ws.addRow(['Name', 'Phone']);
      ws.addRow(['منى', 1012345670]);
      wb.addWorksheet('two').addRow(['x']);
      const buf = Buffer.from(await wb.xlsx.writeBuffer());
      const res = await send('admin_A', ids.campA, buf, 'leads.xlsx');
      expect(res.status).toBe(200);
      expect(res.body.sheetTabCount).toBe(2);
      expect(res.body.sheetWarning).toContain('2');
      const c = await cols('admin_A', ids.campA, res.body.rawToken, { phone: 'Phone', name: 'Name' });
      expect(c.body).toMatchObject({ totalRows: 1, validCount: 1 });
    });
  });

  describe('steps 2 and 3: columns, preview, confirm', () => {
    it('validates the column mapping and the service', async () => {
      const r = await send('admin_A', ids.campA, csv('n,p\nأحمد,01011111111'));
      expect((await cols('admin_A', ids.campA, r.body.rawToken, {})).body.message).toContain('عمود الرقم');
      expect((await cols('admin_A', ids.campA, r.body.rawToken, { phone: 'nope' })).status).toBe(400);
      expect((await cols('admin_A', ids.campA, r.body.rawToken, { phone: 'p', serviceId: ids.svcOff })).status).toBe(400);
      expect((await cols('admin_A', ids.campA, 'deadbeef', { phone: 'p' })).body.code).toBe('UPLOAD_EXPIRED');
      expect((await cols('owner_B', ids.campB, r.body.rawToken, { phone: 'p' })).status).toBe(404); // another company's token
    });
    it('cleans, counts duplicates and invalids, and warns when no rep is linked; confirm needs force then', async () => {
      await fx.mkLead(ids.A, ids.campA, 'موجود', { phone: '01022222222' });
      const body = ['الاسم,الرقم,احتياطي,واتس', 'سارة 12,01033333333,,01044444444', 'علي,01033333333,,', 'موجود,01022222222,,', ',abc,01055555555,', 'بلا رقم,,,', 'هدى,01066666666,,xyz'].join('\n');
      const up = await send('admin_A', ids.campA, csv(body));
      const c = await cols('admin_A', ids.campA, up.body.rawToken, { phone: 'الرقم', name: 'الاسم', phoneBackup: 'احتياطي', whatsapp: 'واتس', serviceId: ids.svc });
      expect(c.status).toBe(200);
      expect(c.body).toMatchObject({ totalRows: 6, validCount: 3, duplicateCount: 2, invalidCount: 1, linkedRepCount: 0, noLinkedReps: true });
      expect(c.body.warning).toContain('لا يوجد موظف مرتبط');
      expect(c.body.rejected.map((r: any) => r.reason).sort()).toEqual(['رقم غير صحيح', 'مكرر', 'مكرر']);
      const noForce = await confirm('admin_A', ids.campA, c.body.batchToken);
      expect(noForce.status).toBe(409);
      expect(noForce.body.code).toBe('NO_LINKED_REPS');
      const ok = await confirm('admin_A', ids.campA, c.body.batchToken, { force: true });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ ok: true, validCount: 3, staleDuplicateCount: 0 });
      const leads = await h.db.getRepository(Lead).find({ where: { company_id: ids.A, upload_id: ok.body.uploadId }, order: { id: 'ASC' } });
      expect(leads.map((l) => l.phone)).toEqual(['01033333333', '01055555555', '01066666666']);
      expect(leads[0]).toMatchObject({ name: 'سارة', whatsapp_phone: '01044444444', status: 'new', owner_user_id: null, source: 'upload', campaign_id: ids.campA, service_id: ids.svc });
      expect(leads[1].name).toBe('بدون اسم'); // name cell empty and no backup
      expect(leads[2].whatsapp_phone).toBeNull(); // a bad whatsapp never rejects the lead
      const keys = await h.db.getRepository(LeadPhone).find({ where: { company_id: ids.A, lead_id: leads[0].id } });
      expect(keys.map((k) => k.kind).sort()).toEqual(['phone', 'whatsapp']);
      const up2 = await h.db.getRepository(Upload).findOneByOrFail({ id: ok.body.uploadId });
      expect(up2).toMatchObject({ filename: 'leads.csv', total_rows: 6, valid_count: 3, duplicate_count: 2, invalid_count: 1, uploaded_by: ids.admin_A });
      ids.up1 = ok.body.uploadId;
      expect((await confirm('admin_A', ids.campA, c.body.batchToken, { force: true })).body.code).toBe('UPLOAD_EXPIRED'); // a second tap saves nothing
    });
    it('does not warn once a rep is linked to the doctor; the same numbers are duplicates afterwards', async () => {
      await fx.link(ids.A, ids.sales_A, ids.docA, 'primary');
      const up = await send('admin_A', ids.campA, csv('p\n01033333333\n01077777777'));
      const c = await cols('admin_A', ids.campA, up.body.rawToken, { phone: 'p' });
      expect(c.body).toMatchObject({ validCount: 1, duplicateCount: 1, linkedRepCount: 1, noLinkedReps: false, warning: null });
      expect((await confirm('admin_A', ids.campA, c.body.batchToken)).status).toBe(200);
    });
    it('re-checks duplicates at confirm when another upload landed in between', async () => {
      const a = await send('admin_A', ids.campA, csv('p\n01088888888'));
      const ca = await cols('admin_A', ids.campA, a.body.rawToken, { phone: 'p' });
      const b = await send('admin_A', ids.campA, csv('p\n01088888888'));
      const cb = await cols('admin_A', ids.campA, b.body.rawToken, { phone: 'p' });
      expect((await confirm('admin_A', ids.campA, ca.body.batchToken)).body.validCount).toBe(1);
      const late = await confirm('admin_A', ids.campA, cb.body.batchToken);
      expect(late.body).toMatchObject({ validCount: 0, staleDuplicateCount: 1 });
      expect(await h.db.getRepository(Lead).count({ where: { company_id: ids.A, phone: '01088888888' } })).toBe(1);
    });
    it('drops a whatsapp number another lead owns instead of rejecting the new lead', async () => {
      const up = await send('admin_A', ids.campA, csv('p,w\n01099999991,01077777777'));
      const c = await cols('admin_A', ids.campA, up.body.rawToken, { phone: 'p', whatsapp: 'w' });
      const ok = await confirm('admin_A', ids.campA, c.body.batchToken);
      expect(ok.body.validCount).toBe(1);
      const lead = await h.db.getRepository(Lead).findOneByOrFail({ company_id: ids.A, phone: '01099999991' });
      expect(lead.whatsapp_phone).toBeNull();
    });
    it('the same number may be uploaded in another company', async () => {
      const up = await send('owner_B', ids.campB, csv('p\n01033333333'));
      const c = await cols('owner_B', ids.campB, up.body.rawToken, { phone: 'p' });
      expect(c.body.validCount).toBe(1);
    });
    it('cancel forgets a pending upload', async () => {
      const up = await send('admin_A', ids.campA, csv('p\n01011223344'));
      expect((await h.del('admin_A', `/campaigns/${ids.campA}/upload/${up.body.rawToken}`)).status).toBe(200);
      expect((await cols('admin_A', ids.campA, up.body.rawToken, { phone: 'p' })).body.code).toBe('UPLOAD_EXPIRED');
    });
  });

  describe('listing and undoing an upload', () => {
    it('lists uploads newest first with remaining and contacted counts', async () => {
      const res = await h.get('admin_A', `/campaigns/${ids.campA}/uploads`);
      expect(res.status).toBe(200);
      expect(res.body[0].id).toBeGreaterThan(res.body[res.body.length - 1].id);
      const mine = res.body.find((u: any) => u.id === ids.up1);
      expect(mine).toMatchObject({ filename: 'leads.csv', totalRows: 6, validCount: 3, duplicateCount: 2, invalidCount: 1, remainingLeadCount: 3, contactedCount: 0 });
    });
    it('undo archives untouched leads (never deletes them), keeps worked ones, and frees their numbers', async () => {
      const leads = await h.db.getRepository(Lead).find({ where: { company_id: ids.A, upload_id: ids.up1 }, order: { id: 'ASC' } });
      await fx.mkResult(ids.A, leads[0].id, ids.sales_A, 'interested', new Date());
      expect((await h.del('sales_A', `/campaigns/${ids.campA}/uploads/${ids.up1}`)).status).toBe(403);
      expect((await h.del('owner_B', `/campaigns/${ids.campA}/uploads/${ids.up1}`)).status).toBe(404);
      const res = await h.del('admin_A', `/campaigns/${ids.campA}/uploads/${ids.up1}`);
      expect(res.body).toEqual({ ok: true, deletedCount: 2, archived: true, skippedCount: 1 });
      expect(await h.db.getRepository(Lead).count({ where: { company_id: ids.A, upload_id: ids.up1 } })).toBe(3);
      expect(await h.db.getRepository(Lead).count({ where: { company_id: ids.A, upload_id: ids.up1, status: 'archived' } })).toBe(2);
      expect(await h.db.getRepository(LeadPhone).count({ where: { company_id: ids.A, phone_key: leads[1].phone } })).toBe(0);
      // the numbers are free again
      const up = await send('admin_A', ids.campA, csv('p\n' + leads[1].phone));
      expect((await cols('admin_A', ids.campA, up.body.rawToken, { phone: 'p' })).body.validCount).toBe(1);
      expect((await h.del('admin_A', `/campaigns/${ids.campA}/uploads/999999`)).status).toBe(404);
    });
  });
});
