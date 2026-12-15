import { describe, expect, it } from 'vitest';
import { fold, worksheetMatches, worksheetQuery, type WorksheetRow } from '../lib/worksheet';

const row = (over: Partial<WorksheetRow> = {}): WorksheetRow => ({
  leadId: 1, name: 'أسماء علي', whatsappPhone: '01001234567', phone: '01001234567', altName: '', altPhone: '', notes: 'مردش الصبح',
  source: 'فيسبوك', doctor: 'د. سارة', service: 'تقويم', bookingNotes: '', caseName: '', called: 'نعم', answered: 'لا',
  attempts: ['9:00 ص', '', '', ''], whatsappContacted: '', lastContact: '2026-11-03', lastCallDirection: 'صادرة', lastCallDuration: '0ث',
  interest: 'لا يرد', booked: 'لا', appointmentDate: '', appointmentTime: '', statusKey: 'call_again', status: 'يحتاج مكالمة أخرى',
  calledBy: 'Rep', rep: 'Rep', ...over,
});

describe('worksheet search', () => {
  it('matches any text column, ignoring Arabic spelling variants', () => {
    expect(worksheetMatches(row(), 'اسماء')).toBe(true);
    expect(worksheetMatches(row(), 'تقويم')).toBe(true);
    expect(worksheetMatches(row(), 'مردش')).toBe(true);
    expect(worksheetMatches(row(), 'مكالمه اخري')).toBe(true);
    expect(worksheetMatches(row(), 'تبييض')).toBe(false);
    expect(worksheetMatches(row(), '  ')).toBe(true);
  });

  it('finds a number however it was pasted', () => {
    for (const q of ['+20 100 123 4567', '0100-123-4567', '1234567', '٠١٠٠١٢٣٤٥٦٧']) expect(worksheetMatches(row(), q), q).toBe(true);
    expect(worksheetMatches(row({ phone: '01111111111', whatsappPhone: '01111111111', altPhone: '01009998888' }), '9998888')).toBe(true);
    expect(worksheetMatches(row(), '7654321')).toBe(false);
  });

  it('folds the way the backend does', () => {
    expect(fold('إسلام ومَيّة')).toBe('اسلام وميه');
  });

  it('sends only the filters that are set', () => {
    expect(worksheetQuery({ doctor_id: '', campaign_id: '', owner: '' })).toBe('');
    expect(worksheetQuery({ doctor_id: '3', campaign_id: '9', owner: 'none' })).toBe('?doctor_id=3&campaign_id=9&owner=none');
  });

  it('adds the search words and a later page, never page 1 or blank words', () => {
    expect(worksheetQuery({ doctor_id: '', campaign_id: '', owner: '' }, { q: '  ', page: 1 })).toBe('');
    expect(worksheetQuery({ doctor_id: '3', campaign_id: '', owner: '' }, { q: ' سارة ', page: 2 })).toBe(`?doctor_id=3&q=${encodeURIComponent('سارة')}&page=2`);
  });
});
