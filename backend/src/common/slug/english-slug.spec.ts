import { englishSlug, isEnglishSlug, localEnglishSlug } from './english-slug';

describe('English links from Arabic names', () => {
  it('translates campaign words and puts them in English order', () => {
    expect(localEnglishSlug('حملة تقويم الأسنان')).toBe('orthodontics-campaign');
    expect(localEnglishSlug('عرض تبييض الأسنان')).toBe('teeth-whitening-offer');
    expect(localEnglishSlug('حملة تقويم - ديسمبر')).toBe('orthodontics-campaign-december');
    expect(localEnglishSlug('حملة رمضان ٢٠٢٦')).toBe('ramadan-2026-campaign');
    expect(localEnglishSlug('كشف مجاني للأطفال')).toBe('free-checkup-kids');
    expect(localEnglishSlug('حملة ليزر وتجميل')).toBe('laser-and-cosmetic-campaign');
  });

  it('spells names the way Egyptians write them, with the title', () => {
    expect(localEnglishSlug('د. أحمد طه')).toBe('dr-ahmed-taha');
    expect(localEnglishSlug('عيادة د. كريم نعيم')).toBe('dr-karim-naim-clinic');
    expect(localEnglishSlug('الدكتورة شيماء عبدالعزيز')).toBe('dr-shaimaa-abdelaziz');
    expect(localEnglishSlug('عبد الرحمن السيد')).toBe('abdelrahman-sayed');
  });

  it('never leaves Arabic, and keeps to the length at a word edge', () => {
    for (const n of ['مركز الجبالي للتخاطب', 'ابتسامة هوليود بالتقسيط', 'حملة غريبة جدا جدا', 'Dr. Ahmed — Clinic']) expect(isEnglishSlug(localEnglishSlug(n))).toBe(true);
    const long = localEnglishSlug('حملة تقويم الأسنان وزراعة الأسنان وتبييض الأسنان في التجمع الخامس والشيخ زايد', 40);
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith('-')).toBe(false);
  });

  it('uses the dictionary when no key is set', async () => {
    const key = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    expect(await englishSlug('حملة تقويم الأسنان')).toBe('orthodontics-campaign');
    expect(await englishSlug('Lead to Doctor')).toBe('lead-to-doctor');
    if (key) process.env.ANTHROPIC_API_KEY = key;
  });
});
