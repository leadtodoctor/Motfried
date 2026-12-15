import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** A Cairo wall time as typed in the booking form, "2026-11-05 16:30" (a "T" is accepted too). */
export const WALL = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/;

/** The bookings page's filters (the original's /admin/bookings query), all optional. */
export class BookingListQuery {
  /** Name, case name, note or ≥ 3 digits of a number: searches every booking, the date filters step aside. */
  @IsOptional() @Transform(trim) @IsString() @MaxLength(60) q?: string;
  /** The worklist: visits whose day has come with no result recorded, whatever the dates say. */
  @IsOptional() @IsIn(['1', 'true']) needs_attendance?: string;
  /** Visit days, Cairo, inclusive. */
  @IsOptional() @Matches(DAY) from?: string;
  @IsOptional() @Matches(DAY) to?: string;
  /** The days the booking was made, Cairo, inclusive. */
  @IsOptional() @Matches(DAY) booked_from?: string;
  @IsOptional() @Matches(DAY) booked_to?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) doctor_id?: number;
  /** The rep who holds the lead (not today's reminder caller). */
  @IsOptional() @IsString() @MaxLength(40) owner?: string;
  /** Which page of the list, from 1; past the last one answers the last. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  /** Rows a page, 1000 at most (and by default). */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(1000) limit?: number;
}

export class AttendanceDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @IsInt({ each: true }) @Min(1, { each: true })
  booking_ids: number[];

  /** true: came and was seen; false: did not come; null: back to "needs recording". */
  @ValidateIf((_, v) => v !== null) @IsBoolean() attended: boolean | null;

  /** Re-record a booking that already has a result (a correction from its own row). */
  @IsOptional() @IsBoolean() force?: boolean;
}

export class UpdateBookingDto {
  @IsOptional() @Matches(WALL, { message: 'يجب أن يكون الموعد بصيغة YYYY-MM-DD HH:MM' }) scheduled_for?: string;
  @IsOptional() @Transform(trim) @IsString() @IsNotEmpty({ message: 'أدخل اسم الحالة' }) @MaxLength(200) case_name?: string;
}

export class ReminderOwnerDto {
  @IsString() @IsNotEmpty() @MaxLength(40) user_id: string;
}
