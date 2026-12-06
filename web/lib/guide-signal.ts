/**
 * Tells the guided setup (components/shell/GuidedSetup) that the person just did something it is waiting for: an
 * account was created, the app was sent, a campaign's sheet was linked… Pages call it after the action succeeds; it
 * does nothing when no guide is running.
 */
export const GUIDE_SIGNAL_EVENT = 'motfried:guide-signal';

export type GuideSignal = 'setter-created' | 'app-sent' | 'unit-created' | 'service-created' | 'sheet-linked' | 'portal-created' | 'form-created' | 'campaign-saved';

export function guideSignal(name: GuideSignal) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(GUIDE_SIGNAL_EVENT, { detail: name }));
}
