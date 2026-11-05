/** Sheets that are written back to: every lead remembers its row, the state goes into a status column, marked rows are never pulled again. */
import { bootstrap } from './harness';
import { mobileFixtures } from './mobile-fixtures';
import { DoctorSheet } from '../../src/domain/core/doctor-sheet.entity';
import { SheetSource } from '../../src/features/uploads/sheet-source';
import { SheetWriter, columnLetter } from '../../src/features/uploads/sheet-writer';
import { SheetWriteBackService } from '../../src/features/uploads/sheet-writeback.service';

const URL1 = 'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit#gid=0';

/** A stand-in for one Google Sheet that the system reads (as CSV) and writes (as cells). */
class FakeSheet {
  grid: string[][] = [];
  csv() { return this.grid.map((r) => r.join(',')).join('\n') + '\n'; }
  column(col: number, from: number) { return this.grid.slice(from - 1).map((r) => r[col] ?? ''); }
  write(cells: { column: number; row: number; value: string }[]) {
    for (const c of cells) {
      while (this.grid.length < c.row) this.grid.push([]);
      this.grid[c.row - 1][c.column] = c.value;
    }
  }
  rowOf(phone: string) { return this.grid.findIndex((r) => r.includes(phone)) + 1; }
  at(row: number, col = 2) { return this.grid[row - 1]?.[col]; }
}

describe('Sheet write-back', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  let fx: ReturnType<typeof mobileFixtures>;
  const ids: Record<string, any> = {};
  const sheet = new FakeSheet();
  let configured = true;
  let writes = 0;
  let failNext = false;
  let wb: SheetWriteBackService;
  const P1 = '01011110001', P2 = '01011110002', P3 = '01011110003', P4 = '01011110099';
  const leadRow = async (phone: string) => {
    const r = (await h.db.query('SELECT status, source_sheet_id AS sid, source_sheet_row AS rowNo, sheet_synced_status AS synced FROM leads WHERE company_id = ? AND phone = ?', [ids.A, phone]))[0];
    return r && { status: r.status, sid: r.sid === null ? null : Number(r.sid), row: r.rowNo, synced: r.synced };
  };
  const sheetRow = () => h.db.getRepository(DoctorSheet).findOneByOrFail({ id: ids.sheet });
  const poll = () => h.post('admin_A', `/sheets/${ids.sheet}/poll`, {});

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    fx = mobileFixtures(h);
    jest.spyOn(h.app.get(SheetSource, { strict: false }), 'fetch').mockImplementation(async () => Buffer.from(sheet.csv(), 'utf8'));
    const writer = h.app.get(SheetWriter, { strict: false });
    jest.spyOn(writer, 'configured').mockImplementation(() => configured);
    jest.spyOn(writer, 'email').mockImplementation(() => 'sa@test.iam.gserviceaccount.com');
    jest.spyOn(writer, 'readColumn').mockImplementation(async (_u, col, from) => sheet.column(col, from));
    jest.spyOn(writer, 'writeCells').mockImplementation(async (_u, cells) => {
      if (failNext) { failNext = false; throw new Error('boom'); }
      writes++;
      sheet.write(cells);
    });
    wb = h.app.get(SheetWriteBackService, { strict: false });
    const A = await h.mkCompany('WB A');
    const B = await h.mkCompany('WB B');
    await h.subscribe(A.id); await h.subscribe(B.id);
    ids.A = A.id;
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['admin', 'sales']) { ids[`${r}_${t}`] = (await h.mkUser(r, `${r}-${t}@wb.test`, co, r)).id; h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]); }
    }
    ids.doc = await fx.mkDoctor(A.id, 'د. شيت');
    sheet.grid = [['الاسم', 'الرقم'], ['أحمد', P1], ['منى', P2], ['', ''], ['سارة', P3]];
  });
  afterAll(async () => { await h.app?.close(); });

  it('column letters', () => {
    expect([0, 1, 25, 26, 27, 701, 702].map(columnLetter)).toEqual(['A', 'B', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
  });

  it('tells the screen whether the platform can write, and the address to share with', async () => {
    expect((await h.get('admin_A', '/sheets/writer')).body).toEqual({ configured: true, email: 'sa@test.iam.gserviceaccount.com' });
    expect((await h.get('sales_A', '/sheets/writer')).status).toBe(403);
  });

  it('a lead remembers the sheet and its real row (blank rows count), with nothing written while write-back is off', async () => {
    const res = await h.post('admin_A', `/doctors/${ids.doc}/sheets`, { label: 'شيت 1', sheetUrl: URL1, columns: { phone: 'الرقم', name: 'الاسم' } });
    expect(res.status).toBe(201);
    ids.sheet = res.body.id;
    expect(res.body).toMatchObject({ writeBack: false, statusColumn: 'حالة النظام', firstPoll: { added: 3 } });
    expect(await leadRow(P1)).toMatchObject({ sid: ids.sheet, row: 2, synced: null });
    expect(await leadRow(P2)).toMatchObject({ row: 3 });
    expect(await leadRow(P3)).toMatchObject({ row: 5 });
    expect(sheet.grid[0]).toEqual(['الاسم', 'الرقم']);
    expect(writes).toBe(0);
  });

  it('turning write-back on needs the platform account and a permitted caller; it adds the status column', async () => {
    configured = false;
    expect((await h.patch('admin_A', `/sheets/${ids.sheet}`, { writeBack: true })).status).toBe(400);
    configured = true;
    expect((await h.patch('sales_A', `/sheets/${ids.sheet}`, { writeBack: true })).status).toBe(403);
    expect((await h.patch('admin_B', `/sheets/${ids.sheet}`, { writeBack: true })).status).toBe(404);
    const on = await h.patch('admin_A', `/sheets/${ids.sheet}`, { writeBack: true });
    expect(on.body.writeBack).toBe(true);
    expect(sheet.grid[0]).toEqual(['الاسم', 'الرقم', 'حالة النظام']);
  });

  it('the sync writes "taken" beside every lead', async () => {
    expect(await wb.syncDue()).toBe(1);
    expect([2, 3, 5].map((r) => sheet.at(r))).toEqual(['اتسحب', 'اتسحب', 'اتسحب']);
    expect(await leadRow(P1)).toMatchObject({ synced: 'new' });
    expect(await wb.syncDue()).toBe(0); // nothing out of date
  });

  it('a change of state shows in the sheet', async () => {
    await h.db.query("UPDATE leads SET status = 'booked' WHERE company_id = ? AND phone = ?", [ids.A, P2]);
    expect(await wb.syncDue()).toBe(1);
    expect(sheet.at(3)).toBe('محجوز');
    expect(sheet.at(2)).toBe('اتسحب');
    expect((await sheetRow()).write_error).toBeNull();
  });

  it('marked rows are not pulled again, and a row people inserted does not make the system write on the wrong line', async () => {
    sheet.grid.splice(1, 0, ['جديد', P4]); // a new row at the top of the data: every row below moves down one
    await h.db.query("UPDATE leads SET status = 'examined' WHERE company_id = ? AND phone = ?", [ids.A, P3]);
    const r = await poll();
    expect(r.body).toMatchObject({ status: 'ok', added: 1 }); // only the unmarked row
    expect(sheet.rowOf(P4)).toBe(2);
    expect(await leadRow(P4)).toMatchObject({ row: 2, synced: 'new' });
    expect(sheet.at(2)).toBe('اتسحب');
    expect(sheet.rowOf(P3)).toBe(6);
    expect(sheet.at(6)).toBe('اتكشف');
    expect(await leadRow(P3)).toMatchObject({ row: 6, synced: 'examined' }); // found again by its number
    expect(sheet.at(4)).toBe('محجوز'); // منى moved from row 3 to row 4, and her state is still hers
  });

  it('marks what it read and did not take, once', async () => {
    sheet.grid.push(['مكرر', P1], ['غلط', 'abc']);
    expect((await poll()).body).toMatchObject({ added: 0 });
    const dupRow = sheet.grid.length - 1; // the 'مكرر' row was pushed before the 'غلط' one
    expect(sheet.at(dupRow)).toBe('مكرر');
    expect(sheet.at(dupRow + 1)).toBe('رقم غلط');
    const before = writes;
    expect((await poll()).body).toMatchObject({ added: 0 });
    expect(writes).toBe(before); // nothing left to mark
  });

  it('a lead deleted from the system is not pulled back from its marked row', async () => {
    const [{ id }] = await h.db.query('SELECT id FROM leads WHERE company_id = ? AND phone = ?', [ids.A, P3]);
    await h.db.query('DELETE FROM lead_phones WHERE company_id = ? AND lead_id = ?', [ids.A, id]);
    await h.db.query('DELETE FROM leads WHERE company_id = ? AND id = ?', [ids.A, id]);
    expect((await poll()).body).toMatchObject({ added: 0 });
    expect(await leadRow(P3)).toBeUndefined();
  });

  it('a row that is gone from the sheet leaves the lead in the system without a sheet', async () => {
    sheet.grid.splice(sheet.rowOf(P2) - 1, 1);
    await h.db.query("UPDATE leads SET status = 'not_interested' WHERE company_id = ? AND phone = ?", [ids.A, P2]);
    await wb.syncDue();
    expect(await leadRow(P2)).toMatchObject({ sid: null, row: null, status: 'not_interested' });
  });

  it('a failed write is recorded on the sheet and tried again', async () => {
    await h.db.query("UPDATE leads SET status = 'no_answer' WHERE company_id = ? AND phone = ?", [ids.A, P1]);
    failNext = true;
    await wb.syncDue();
    expect((await sheetRow()).write_error).toBe('boom');
    expect((await leadRow(P1)).synced).toBe('new'); // still out of date
    await wb.syncDue();
    expect(sheet.at(sheet.rowOf(P1))).toBe('مردّش');
    expect((await sheetRow()).write_error).toBeNull();
    expect((await sheetRow()).last_written_at).toBeTruthy();
  });

  it('a different status column name rewrites every lead under it', async () => {
    const r = await h.patch('admin_A', `/sheets/${ids.sheet}`, { statusColumn: 'System' });
    expect(r.body.statusColumn).toBe('System');
    expect(sheet.grid[0]).toEqual(['الاسم', 'الرقم', 'حالة النظام', 'System']);
    await wb.syncDue();
    expect(sheet.at(sheet.rowOf(P1), 3)).toBe('مردّش');
  });

  it('removing the sheet frees its leads from it', async () => {
    expect((await h.del('admin_A', `/sheets/${ids.sheet}`)).status).toBe(200);
    expect(await leadRow(P1)).toMatchObject({ sid: null, row: null, synced: null });
  });
});
