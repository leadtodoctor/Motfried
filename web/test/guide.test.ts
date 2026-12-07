import { describe, expect, it } from 'vitest';
import { briefSteps, goStepFor, guideStepsFor } from '../lib/guide';
import { CLINIC_TERMS } from '../lib/terms';

const ALL = ['overview', 'leads', 'accounts', 'services', 'doctors', 'campaigns', 'upload'];
const GROUPS = ['العمل اليومي', 'الفريق', 'البيانات', 'الإعدادات'];
const ids = (s: { id: string }[]) => s.map((x) => x.id);

describe('the guided setup', () => {
  const steps = guideStepsFor(CLINIC_TERMS, { name: 'منى أحمد', navIds: ALL, groups: GROUPS });

  it('goes in the order the owner asked for: accounts, the app, services, units, a campaign, leads, sections, chat', () => {
    const order = ['welcome', 'overview', 'accounts', 'new-account', 'account-form', 'send-app', 'services', 'units', 'new-unit', 'unit-form', 'unit-done', 'campaigns', 'new-campaign', 'cw-basics', 'cw-sheet-link', 'cw-columns', 'cw-form-link', 'cw-portal', 'cw-finish', 'manage', 'add-leads', 'upload', 'section-main', 'section-الإعدادات', 'chat', 'done'];
    const at = order.map((id) => ids(steps).indexOf(id));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('greets by first name and speaks the company\'s words', () => {
    expect(steps[0].title).toContain('منى');
    expect(steps.find((s) => s.id === 'new-unit')!.title).toBe('أضف دكتور جديد');
    const realEstate = guideStepsFor({ ...CLINIC_TERMS, unit: 'مشروع', units: 'المشاريع', service: 'وحدة', services: 'الوحدات' }, { navIds: ALL, groups: GROUPS });
    expect(realEstate.find((s) => s.id === 'units')!.title).toBe('المشاريع');
    expect(JSON.stringify(realEstate)).not.toMatch(/دكتور|الأطباء/);
  });

  it('explains the sheet sharing as exact steps, and keeps the sheet read-only', () => {
    const sheet = steps.find((s) => s.id === 'cw-sheet-link')!;
    expect(sheet.list?.length).toBeGreaterThanOrEqual(4);
    expect(sheet.list!.join(' ')).toContain('أي شخص لديه الرابط');
    expect(sheet.list!.join(' ')).toContain('عارض');
  });

  it('the action steps wait for the real action', () => {
    expect(steps.find((s) => s.id === 'account-form')!.wait).toEqual({ signal: 'setter-created' });
    expect(steps.find((s) => s.id === 'cw-basics')!.wait?.appear).toContain('doctors');
    expect(steps.find((s) => s.id === 'new-campaign')!.wait?.path).toBe('/campaigns/new');
    expect(steps.find((s) => s.id === 'cw-form-link')!.wait).toEqual({ signal: 'form-created' });
  });

  it('the link step lights the registration link and the results link separately', () => {
    expect(steps.find((s) => s.id === 'cw-form-link')!.target).toEqual(['[data-cw-step="link"] [data-guide="form-link"]']);
    expect(steps.find((s) => s.id === 'cw-portal')!.target).toEqual(['[data-cw-step="link"] [data-guide="portal-box"]']);
  });

  it('leaves out what the person cannot reach', () => {
    const limited = ids(guideStepsFor(CLINIC_TERMS, { navIds: ['overview', 'leads'], groups: ['العمل اليومي'] }));
    expect(limited).not.toContain('new-account');
    expect(limited).not.toContain('cw-basics');
    expect(limited).not.toContain('section-الإعدادات');
    expect(limited).toContain('section-العمل اليومي');
  });

  it('the short replay keeps only the action steps, one line each', () => {
    const brief = briefSteps(steps);
    expect(ids(brief)).not.toContain('welcome');
    expect(ids(brief)).not.toContain('section-main');
    expect(ids(brief)).toContain('cw-sheet-link');
    for (const s of brief) {
      expect(s.tip).toBeUndefined();
      expect(s.list).toBeUndefined();
    }
  });

  it('never moves the page itself: on the wrong page it points at where to press', () => {
    const units = steps.find((x) => x.id === 'units')!;
    expect(goStepFor(units, '/doctors', () => 'الأطباء')).toBeNull();
    const go = goStepFor(units, '/accounts', () => 'الأطباء')!;
    expect(go).toMatchObject({ go: true, target: ['#nav [data-tour="doctors"]'], wait: { path: '/doctors' } });
    expect(go.title).toContain('الأطباء');
    const wizard = steps.find((x) => x.id === 'cw-basics')!;
    expect(goStepFor(wizard, '/campaigns', () => null)!.target).toEqual(['[data-guide="new-campaign"]']);
    expect(goStepFor(wizard, '/leads', () => 'الحملات')!.target).toEqual(['#nav [data-tour="campaigns"]']);
  });
  it('passing over the sheet skips its columns, review and pull, and lands on the move to the links', () => {
    for (const list of [steps, briefSteps(steps)]) {
      const ids = list.map((x) => x.id);
      for (const id of ['cw-sheet-link', 'cw-pull']) {
        const step = list.find((x) => x.id === id);
        if (!step) continue;
        expect(step.skippable).toBe(true);
        expect(ids.indexOf(step.skipTo!)).toBeGreaterThan(ids.indexOf(id));
      }
    }
  });
});
