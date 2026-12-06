import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { read } from './legacy';
import { CLINIC_TERMS } from '../lib/terms';
import { GROUPS, groupPermissions, permissionLabel, roleKeyFor, roleName } from '../lib/roles';

const catalogue = read(path.resolve(__dirname, '../../backend/src/modules/rbac/permissions.catalogue.ts'));
const backendKeys = [...catalogue.matchAll(/\{ key: '([a-z_.]+)', group: '([a-z]+)'/g)].map((m) => ({ key: m[1], group: m[2] }));

describe('roles and permissions in Arabic', () => {
  it('every permission the backend defines has an Arabic name, and every group a title', () => {
    expect(backendKeys.length).toBeGreaterThan(15);
    for (const { key, group } of backendKeys) {
      expect(permissionLabel(key, CLINIC_TERMS), key).not.toBe(key);
      expect(permissionLabel(key, CLINIC_TERMS), key).toMatch(/[؀-ۿ]/);
      expect(GROUPS.map((g) => g.key), group).toContain(group);
    }
  });

  it('groups keep the editor order and never drop an unknown permission', () => {
    const g = groupPermissions([
      { key: 'billing.view', group: 'billing', description: '' },
      { key: 'leads.work', group: 'leads', description: '' },
      { key: 'x.y', group: 'mystery', description: '' },
    ]);
    expect(g.map((x) => x.key)).toEqual(['leads', 'billing', 'other']);
  });

  it('system roles have Arabic names in the company\'s words; own roles keep theirs', () => {
    const t = { ...CLINIC_TERMS, rep: 'مندوب' };
    expect(roleName({ key: 'sales', name: 'Sales', is_system: true }, t)).toBe('Call Center');
    expect(roleName({ key: 'owner', name: 'Owner', is_system: true }, t)).toBe('CRM Admin');
    expect(roleName({ key: 'media_buyer', name: 'Media buyer', is_system: true }, t)).toBe('Media Buyer');
    expect(roleName({ key: 'role_x', name: 'مشرف الحجوزات', is_system: false }, t)).toBe('مشرف الحجوزات');
  });

  it('a new role gets a valid API key without anyone typing Latin', () => {
    const pattern = /^[a-z][a-z0-9_]{1,39}$/; // ROLE_KEY_PATTERN in the backend
    expect(catalogue).toContain('/^[a-z][a-z0-9_]{1,39}$/');
    const now = 1_800_000_000_000;
    for (const name of ['مشرف الحجوزات', 'Booking Supervisor', '2nd shift', 'x', '']) expect(roleKeyFor(name, [], now)).toMatch(pattern);
    expect(roleKeyFor('Booking Supervisor', [], now)).toBe('booking_supervisor');
    expect(roleKeyFor('Booking Supervisor', ['booking_supervisor'], now)).not.toBe('booking_supervisor');
    expect(roleKeyFor('Booking Supervisor', ['booking_supervisor'], now)).toMatch(pattern);
  });
});
