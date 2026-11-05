import { Injectable } from '@nestjs/common';
import { fetchSheetCsv } from '../../common/sheet/google-sheet';

/** Where sheet bytes come from. A class of its own so tests can stand in for Google. */
@Injectable()
export class SheetSource {
  fetch(url: string): Promise<Buffer> {
    return fetchSheetCsv(url);
  }
}
