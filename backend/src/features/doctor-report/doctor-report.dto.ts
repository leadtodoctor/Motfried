import { IsString, MaxLength } from 'class-validator';

export class ReportNoteDto {
  /** Empty clears the note. */
  @IsString() @MaxLength(10000, { message: 'الملاحظات أطول من المسموح (10000 حرف)' })
  note: string;
}
