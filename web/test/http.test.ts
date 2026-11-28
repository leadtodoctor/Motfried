import { describe, expect, it } from 'vitest';
import { errorMessage } from '../lib/http';

describe('errorMessage: what a failed request tells the user', () => {
  it('keeps the API\'s own Arabic wording', () => {
    expect(errorMessage(409, { message: 'هذا الرابط مستخدم عند عيادة أخرى - اختر اسم آخر', code: 'SLUG_TAKEN' })).toBe(
      'هذا الرابط مستخدم عند عيادة أخرى - اختر اسم آخر',
    );
  });

  it('states the entitlement codes in plain words', () => {
    expect(errorMessage(402, { code: 'SUBSCRIPTION_EXPIRED', message: 'Subscription expired' })).toMatch(/انتهى الاشتراك/);
    expect(errorMessage(403, { code: 'COMPANY_SUSPENDED' })).toMatch(/موقوف/);
  });

  it('translates the English messages a dashboard user can cause', () => {
    expect(errorMessage(409, { message: 'Email already exists' })).toBe('هذا البريد الإلكتروني مسجّل لحساب آخر');
    expect(errorMessage(409, { message: 'Phone number is already used by another active user' })).toBe('رقم الهاتف هذا مستخدم لحساب آخر');
    expect(errorMessage(403, { message: 'Not allowed to change: phone' })).toBe('غير مسموح لك بتنفيذ هذا الإجراء');
    expect(errorMessage(400, { message: ['email must be an email'] })).toBe('البريد الإلكتروني غير صحيح');
  });

  it('falls back by status, never showing raw English', () => {
    expect(errorMessage(0, null)).toBe('لا يوجد اتصال بالخادم، حاول مرة أخرى');
    expect(errorMessage(401, {})).toMatch(/سجّل الدخول/);
    expect(errorMessage(403, { message: 'Forbidden resource' })).toBe('غير مسموح لك بتنفيذ هذا الإجراء');
    expect(errorMessage(400, { message: ['name should not be empty'] })).toBe('هذه البيانات غير صحيحة، راجعها وحاول مرة أخرى');
    expect(errorMessage(500, 'oops')).toBe('حدثت مشكلة، حاول مرة أخرى');
  });
});
