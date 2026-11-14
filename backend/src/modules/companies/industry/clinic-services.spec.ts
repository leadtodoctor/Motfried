import { CLINIC_SERVICES } from './clinic-services';
import { CLINIC_SPECIALTY_KEYS } from './clinic-specialties';

describe('clinic service templates', () => {
  it('has a non-empty list for every clinic type and none for an unknown one', () => {
    expect(Object.keys(CLINIC_SERVICES).sort()).toEqual([...CLINIC_SPECIALTY_KEYS].sort());
    for (const names of Object.values(CLINIC_SERVICES)) expect(names.length).toBeGreaterThan(0);
  });

  it('has unique names that fit the services.name column', () => {
    for (const names of Object.values(CLINIC_SERVICES)) {
      expect(new Set(names).size).toBe(names.length);
      for (const n of names) expect(n.length).toBeLessThanOrEqual(255);
    }
  });
});
