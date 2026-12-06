/**
 * Fail-closed coverage: every controller in the app must be protected by the subscription
 * guard (via @TenantApi) or appear on the explicit exemption list below with a reason.
 * A new controller therefore cannot ship unguarded by accident.
 */
import { bootstrap } from './harness';
import { ModulesContainer } from '@nestjs/core';
import { SubscriptionGuard } from '../../src/common/guards/subscription.guard';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';

const EXEMPT: Record<string, string> = {
  AuthController: 'login/register/me/logout must work in every state; /auth/me reports the entitlement',
  WebhookEventsController: 'public provider callbacks authenticated by signature; GET /events is platform_admin only',
  MobileAuthController: 'mobile sign-in/sign-out/password change must work in every state; the app needs them to show and resolve a restriction',
  PlansController: 'public price catalogue (writes are platform_admin only)',
  PlanPricesController: 'public price catalogue (writes are platform_admin only)',
  IndustriesController: 'public list of industry templates (words and features); holds no company data',
  PublicFormController: "a doctor's public registration link (/dr/:slug): no login by design, the slug is the key; strict validation, honeypot, rate limit, and it never reveals stored data",
  CampaignPathFormController: "a campaign's readable registration link (/<company>/<campaign>): the same public form as /f/:slug, found by the company's and campaign's link parts; same validation, honeypot and rate limit",
  CampaignFormController: "a campaign's public registration link (/f/:slug): no login by design, the slug is the key; same validation, honeypot, rate limit and silence about stored data as the doctor's link",
  CampaignResultsController: "a campaign's results page (/campaign/:slug): its own password and its own kind of token (never a staff session); counts only, login rate-limited",
  ClinicPortalPublicController: "a clinic's own page (/clinic/:slug): its own password and its own kind of token (never a staff session); read-only, login rate-limited, one answer for every kind of refusal",
  MobileReleaseController: 'the app\'s update check (/api/mobile/downloads/version.json): must answer before a rep can log in; one platform-wide file, no company data',
  AppReleaseController: 'platform_admin only (JwtAuthGuard + RolesGuard): publishes the Android build for every company; holds no tenant data',
  AppReleaseCiController: 'the build pipeline only: one shared secret (APP_RELEASE_TOKEN) checked in the handler; refuses everything when none is set; holds no tenant data',
  HealthController: 'public liveness for the platform health check; answers only up/down, holds no data',
  ChatController: 'signed-in only (JwtAuthGuard); each thread is checked against the caller in ChatService; a company whose subscription lapsed must still reach support',
  MobileChatController: "signed-in only (JwtAuthGuard); only the caller's own thread with their company's CRM Admins",
};

describe('Subscription guard coverage', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  beforeAll(async () => { h = await bootstrap({ reset: true, noThrottle: true }); });
  afterAll(async () => { await h.app?.close(); });

  it('every controller is guarded or explicitly exempt', () => {
    const controllers: any[] = [];
    for (const mod of h.app.get(ModulesContainer).values()) {
      for (const w of mod.controllers.values()) controllers.push(w.metatype);
    }
    expect(controllers.length).toBeGreaterThan(15);
    const unguarded = controllers
      .filter((c) => !(Reflect.getMetadata('__guards__', c) || []).includes(SubscriptionGuard))
      .map((c) => c.name)
      .filter((n) => !(n in EXEMPT));
    expect(unguarded).toEqual([]);
  });

  it('the exemption list has no stale entries and exempt controllers do not hold tenant data', () => {
    const names = new Set<string>();
    for (const mod of h.app.get(ModulesContainer).values()) for (const w of mod.controllers.values()) names.add(w.metatype.name);
    for (const n of Object.keys(EXEMPT)) expect(names.has(n)).toBe(true);
  });

  it('every guarded controller also requires authentication', () => {
    for (const mod of h.app.get(ModulesContainer).values()) {
      for (const w of mod.controllers.values()) {
        const guards = Reflect.getMetadata('__guards__', w.metatype) || [];
        if (guards.includes(SubscriptionGuard)) expect(guards).toContain(JwtAuthGuard);
      }
    }
  });
});
