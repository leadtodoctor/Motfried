import { describe, expect, it } from 'vitest';
import { callLength, splitStory, storyText, type StoryEvent } from '../lib/lead-story';
import { CLINIC_TERMS as t } from '../lib/terms';

const at = '2026-12-15T10:00:00.000Z';
const ev = (e: Partial<StoryEvent>) => ({ at, by: 'منى', ...e }) as StoryEvent;

describe('an examined client\'s story', () => {
  it('parts the follow-up calls, the notes and the rest, each thing once', () => {
    const plan = ev({ kind: 'plan_followup', outcome: 'undecided', label: 'لم يقرر بعد', note: 'يسأل عن السعر' });
    const planNote = ev({ kind: 'plan_followup', outcome: 'note', label: 'ملاحظة', note: 'اتصل مساءً' });
    const reminder = ev({ kind: 'call_result', call_kind: 'reminder', outcome: 'reminder_confirmed' });
    const booking = ev({ kind: 'booking', scheduled_for: at, status: 'examined', note: 'يفضل المساء' });
    const call = ev({ kind: 'call_result', call_kind: 'lead', outcome: 'interested' });
    const s = splitStory([plan, planNote, reminder, booking, call], ' قديم ', t);
    expect(s.calls).toEqual([plan, reminder]);
    expect(s.notes.map((n) => n.text)).toEqual(['قديم', 'اتصل مساءً', 'يفضل المساء']);
    expect(s.log).toEqual([booking, call]);
    expect(splitStory([], null, t)).toEqual({ calls: [], notes: [], log: [] });
  });

  it('says each line in plain Arabic, without who did it', () => {
    expect(storyText(ev({ kind: 'call_result', call_kind: 'lead', outcome: 'interested' }), t)).toBe('نتيجة مكالمة: مهتم');
    expect(storyText(ev({ kind: 'call_result', call_kind: 'lead', outcome: 'interested', version: 1 }), t)).toBe('v1: نتيجة مكالمة: مهتم');
    expect(storyText(ev({ kind: 'call_result', call_kind: 'reminder', outcome: 'reminder_confirmed' }), t)).toBe('تذكير بالموعد: أكّد الحضور');
    expect(storyText(ev({ kind: 'booking', scheduled_for: at, status: 'examined' }), t)).toMatch(/^حجز يوم .*\(تم الكشف\)$/);
    expect(storyText(ev({ kind: 'booking', scheduled_for: at, status: 'cancelled' }), t)).toContain('(أُلغي)');
    expect(storyText(ev({ kind: 'phone_call', direction: 'outbound', duration: 75 }), t)).toBe('اتصال بالعميل (1 د 15 ث)');
    expect(storyText(ev({ kind: 'phone_call', direction: 'outbound', duration: 0 }), t)).toBe('اتصال بالعميل دون رد');
    expect(storyText(ev({ kind: 'phone_call', direction: 'missed', duration: 0 }), t)).toBe('اتصل العميل ولم يُرد عليه');
    expect([callLength(0), callLength(60), callLength(9)]).toEqual(['0 ث', '1 د', '9 ث']);
  });
});
