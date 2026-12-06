import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCampaignFormPath, isLeadFormPath, TOP_LEVEL } from '../lib/form-path';
import { isPublicPath } from '../lib/redirect';
import { isDashboardPage } from '../lib/view';

/** Every top-level page folder of the app, route groups opened. */
function topFolders(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (!statSync(full).isDirectory() || name.startsWith('[')) return [];
    return name.startsWith('(') ? topFolders(full) : [name];
  });
}

describe('readable campaign links /<company>/<campaign>', () => {
  it('knows every top-level page of the site, so none is ever read as a company', () => {
    const app = join(__dirname, '..', 'app');
    for (const name of topFolders(app)) expect(TOP_LEVEL, name).toContain(name);
  });

  it('is a two-part address whose first part is no page of the site', () => {
    expect(isCampaignFormPath('/lead-to-doctor/%D8%AD%D9%85%D9%84%D8%A9')).toBe(true);
    expect(isCampaignFormPath('/عيادات-الطارق/حملة-تقويم')).toBe(true);
    expect(isCampaignFormPath('/doctors/12')).toBe(false);
    expect(isCampaignFormPath('/campaigns/new')).toBe(false);
    expect(isCampaignFormPath('/settings/company')).toBe(false);
    expect(isCampaignFormPath('/leads')).toBe(false);
    expect(isCampaignFormPath('/a/b/c')).toBe(false);
  });

  it('is open without a session, outside the dashboard, and shows no loading curtain', () => {
    expect(isPublicPath('/lead-to-doctor/taqweem')).toBe(true);
    expect(isPublicPath('/doctors/12')).toBe(false);
    expect(isDashboardPage('/lead-to-doctor/taqweem')).toBe(false);
    expect(isLeadFormPath('/f/AbC123xyz')).toBe(true);
    expect(isLeadFormPath('/lead-to-doctor/taqweem')).toBe(true);
    expect(isLeadFormPath('/leads')).toBe(false);
  });
});
