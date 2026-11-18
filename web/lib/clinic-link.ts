/**
 * The address of a doctor's clinic page. The page is served by this web app (/clinic/:slug), not by the API, so the link is
 * built on the site the dashboard is open on: a setting on the API that names another host can never send a doctor to a 404.
 */
export function clinicLink(slug: string): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  return `${origin}/clinic/${slug}`;
}
