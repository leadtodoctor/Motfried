import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { extractPhone } from '../../common/phone/phone';
import { ColumnMap, ParsedSheet, parseLeadSheet } from '../../common/sheet/lead-sheet';
import { DoctorSheet } from '../../domain/core/doctor-sheet.entity';
import { SheetCell, SheetWriter } from './sheet-writer';
import { SheetSource } from './sheet-source';

/** What the status column says for each state of a lead pulled from the sheet. */
export const SHEET_STATUS_LABELS: Record<string, string> = {
  new: 'اتسحب',
  no_answer: 'مردّش',
  interested: 'مهتم',
  very_interested: 'مهتم جداً',
  follow_up: 'متابعة',
  booked: 'محجوز',
  examined: 'اتكشف',
  no_show: 'مجاش',
  not_interested: 'مش مهتم',
  unreachable: 'مش بيرد',
};
/** Marks on rows the system read and did not take. */
export const MARK_DUPLICATE = 'مكرر';
export const MARK_INVALID = 'رقم غلط';

export const labelOf = (status: string) => SHEET_STATUS_LABELS[status] ?? status;

const BATCH = 500;

/**
 * Writes each lead's state back into the Google Sheet it came from, in a status column of the sheet's own, and marks the
 * rows the system read but did not take. A row with a mark is never pulled again. The row a lead was read from is only a
 * hint: before writing, the number in that row is compared with the lead's, and if people inserted or deleted rows the
 * lead is looked up by its number instead.
 */
@Injectable()
export class SheetWriteBackService {
  private readonly log = new Logger('SheetWriteBack');

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly writer: SheetWriter,
    private readonly source: SheetSource,
  ) {}

  /** Where the status column is in the sheet as it is now, and whether its header still has to be written. */
  statusColumn(sheet: DoctorSheet, parsed: ParsedSheet) {
    const at = parsed.columnIndexes[sheet.status_column];
    return at !== undefined ? { index: at, headerCell: null as SheetCell | null } : { index: parsed.width, headerCell: { column: parsed.width, row: parsed.headerRow, value: sheet.status_column } };
  }

  /** The rows (1-based) each phone number is in, over the phone columns of the mapping. */
  private async rowsByPhone(sheet: DoctorSheet, parsed: ParsedSheet, map: ColumnMap) {
    const out = new Map<string, number[]>();
    for (const header of [map.phone, map.phoneBackup]) {
      const col = header ? parsed.columnIndexes[header] : undefined;
      if (col === undefined) continue;
      const values = await this.writer.readColumn(sheet.sheet_url, col, parsed.headerRow + 1);
      values.forEach((v, i) => {
        const key = extractPhone(v);
        if (key) out.set(key, [...(out.get(key) ?? []), parsed.headerRow + 1 + i]);
      });
    }
    return out;
  }

  /**
   * Turning write-back on: makes sure the status column exists, which is also the proof that the platform's account can edit
   * the sheet. Throws (with the address to share the sheet with) when it cannot.
   */
  async prepare(sheet: DoctorSheet) {
    const parsed = await parseLeadSheet(await this.source.fetch(sheet.sheet_url));
    const status = this.statusColumn(sheet, parsed);
    if (status.headerCell) await this.writer.writeCells(sheet.sheet_url, [status.headerCell]);
    else await this.writer.readColumn(sheet.sheet_url, status.index, parsed.headerRow); // at least reachable
  }

  /** Writes the status of every lead of the sheet whose state in the sheet is out of date. Returns how many rows were written. */
  async syncSheet(sheet: DoctorSheet, maxBatches = 5): Promise<{ written: number; detached: number }> {
    if (!sheet.write_back || !this.writer.configured()) return { written: 0, detached: 0 };
    const repo = this.ds.getRepository(DoctorSheet);
    let written = 0;
    let detached = 0;
    try {
      const map = JSON.parse(sheet.columns_json) as ColumnMap;
      for (let batch = 0; batch < maxBatches; batch++) {
        const leads: any[] = await this.ds.query(
          `SELECT id, phone, alt_phone AS altPhone, status, source_sheet_row AS rowNo FROM leads
           WHERE company_id = ? AND source_sheet_id = ? AND (sheet_synced_status IS NULL OR sheet_synced_status <> status) ORDER BY id LIMIT ?`,
          [sheet.company_id, sheet.id, BATCH],
        );
        if (!leads.length) break;
        const parsed = await parseLeadSheet(await this.source.fetch(sheet.sheet_url));
        const status = this.statusColumn(sheet, parsed);
        const rows = await this.rowsByPhone(sheet, parsed, map);
        const cells: SheetCell[] = status.headerCell ? [status.headerCell] : [];
        const done: { id: number; status: string; row: number }[] = [];
        for (const l of leads) {
          const found = rows.get(String(l.phone)) ?? [];
          const row = l.rowNo && found.includes(Number(l.rowNo)) ? Number(l.rowNo) : found[0];
          if (!row) {
            // the row is gone from the sheet: the lead stays in the system, without a sheet to write to
            await this.ds.query('UPDATE leads SET source_sheet_id = NULL, source_sheet_row = NULL, sheet_synced_status = NULL WHERE company_id = ? AND id = ?', [sheet.company_id, l.id]);
            detached++;
            continue;
          }
          cells.push({ column: status.index, row, value: labelOf(l.status) });
          done.push({ id: Number(l.id), status: l.status, row });
        }
        await this.writer.writeCells(sheet.sheet_url, cells);
        for (const d of done) {
          await this.ds.query('UPDATE leads SET sheet_synced_status = ?, source_sheet_row = ? WHERE company_id = ? AND id = ?', [d.status, d.row, sheet.company_id, d.id]);
        }
        written += done.length;
        if (leads.length < BATCH) break;
      }
      await repo.update({ id: sheet.id }, { write_error: null, ...(written ? { last_written_at: new Date() } : {}) });
    } catch (e: any) {
      await repo.update({ id: sheet.id }, { write_error: String(e?.response?.message ?? e?.message ?? 'خطأ').slice(0, 500) });
      this.log.warn(`sheet ${sheet.id}: ${e?.message ?? e}`);
    }
    return { written, detached };
  }

  /** Marks rows the system read and did not take ("مكرر", "رقم غلط"), so they are not looked at again. */
  async markRows(sheet: DoctorSheet, parsed: ParsedSheet, marks: { row: number; value: string }[]) {
    if (!sheet.write_back || !this.writer.configured()) return;
    try {
      const status = this.statusColumn(sheet, parsed);
      const cells: SheetCell[] = [...(status.headerCell ? [status.headerCell] : []), ...marks.map((m) => ({ column: status.index, row: m.row, value: m.value }))];
      if (marks.length || status.headerCell) await this.writer.writeCells(sheet.sheet_url, cells);
    } catch (e: any) {
      await this.ds.getRepository(DoctorSheet).update({ id: sheet.id }, { write_error: String(e?.response?.message ?? e?.message ?? 'خطأ').slice(0, 500) });
    }
  }

  /** The sheets with leads whose state the sheet does not show yet. */
  async syncDue(limit = 20) {
    if (!this.writer.configured()) return 0;
    const due = await this.ds
      .getRepository(DoctorSheet)
      .createQueryBuilder('s')
      .where('s.write_back = 1 AND s.enabled = 1')
      .andWhere('EXISTS (SELECT 1 FROM leads l WHERE l.company_id = s.company_id AND l.source_sheet_id = s.id AND (l.sheet_synced_status IS NULL OR l.sheet_synced_status <> l.status))')
      .limit(limit)
      .getMany();
    for (const s of due) await this.syncSheet(s);
    return due.length;
  }
}
