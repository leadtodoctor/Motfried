import { describe, expect, it } from 'vitest';
import { campaignsQuery, uploadServiceWarning } from '../lib/campaigns';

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

describe('upload page: a service other than the campaign\'s', () => {
  const ortho = { serviceId: 62, serviceName: 'تقويم' };
  it('says nothing when they agree, when the campaign has no service, or before a campaign is picked', () => {
    expect(uploadServiceWarning(ortho, { id: 62, name: 'تقويم' })).toBeNull();
    expect(uploadServiceWarning({ serviceId: null, serviceName: null }, { id: 63, name: 'زراعة' })).toBeNull();
    expect(uploadServiceWarning(undefined, { id: 63, name: 'زراعة' })).toBeNull();
  });
  it('names both services when another is picked, and the campaign\'s when none is', () => {
    const other = uploadServiceWarning(ortho, { id: 63, name: 'زراعة' });
    expect(other).toContain('«تقويم»');
    expect(other).toContain('«زراعة»');
    expect(uploadServiceWarning(ortho, undefined)).toContain('«تقويم»');
  });
});
