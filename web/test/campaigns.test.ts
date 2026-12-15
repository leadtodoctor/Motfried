import { describe, expect, it } from 'vitest';
import { campaignsQuery } from '../lib/campaigns';

describe('campaigns page query', () => {
  it('leaves out blanks, «all», page 1 and the default size of 50', () => {
    expect(campaignsQuery({ q: '  ', doctor: '', tab: 'all', page: 1, limit: 50 })).toBe('');
  });
  it('sends the trimmed words, the doctor, the tab, a later page and another size', () => {
    expect(campaignsQuery({ q: ' زراعة ', doctor: '4', tab: 'noSheet', page: 3, limit: 100 })).toBe(
      '?q=%D8%B2%D8%B1%D8%A7%D8%B9%D8%A9&doctor_id=4&tab=noSheet&page=3&limit=100',
    );
  });
});
