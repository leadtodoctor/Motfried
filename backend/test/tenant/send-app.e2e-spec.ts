/**
 * «إرسال التطبيق» (POST /users/:id/send-app): the owner emails a Setter the app's download link from the accounts page.
 * The test server has no mail provider and no published build, so these prove who may ask and what is refused, in words.
 */
import { bootstrap } from './harness';

describe('Send the app to a Setter by email', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  const send = (who: string, id: string) => h.post(who, `/users/${id}/send-app`, {});

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Send A');
    const B = await h.mkCompany('Send B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    for (const [co, t] of [[A.id, 'A'], [B.id, 'B']] as const) {
      for (const r of ['owner', 'admin', 'sales']) {
        ids[`${r}_${t}`] = (await h.mkUser(r, `${r}-${t}@send.test`, co, r)).id;
        h.tokenFor(`${r}_${t}`, ids[`${r}_${t}`]);
      }
    }
  });
  afterAll(async () => { await h.app?.close(); });

  it('is the account managers\' button, inside their own company only', async () => {
    expect((await send('sales_A', ids.sales_A)).status).toBe(403);
    expect((await send('owner_A', ids.sales_B)).status).toBe(404);
  });

  it('goes to Setter accounts only', async () => {
    const res = await send('owner_A', ids.admin_A);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOT_A_SETTER');
  });

  it('says so when no build of the app is published yet', async () => {
    const res = await send('owner_A', ids.sales_A);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NO_RELEASE');
  });
});
