/**
 * The CRM Admin's notes on recorded calls (delivered to the Setter in the app) and the alerts for answered lead calls
 * whose recording never reached the server. Company-scoped; the Setter sees only notes on their own calls.
 */
import { bootstrap } from './harness';
import { Lead } from '../../src/domain/core/lead.entity';
import { Campaign } from '../../src/domain/core/campaign.entity';
import { RecordingAlertsJob, ALERT_GRACE_MS } from '../../src/features/recordings/recording-alerts.job';

describe('Recording feedback and missing-recording alerts', () => {
  let h: Awaited<ReturnType<typeof bootstrap>>;
  const ids: Record<string, any> = {};
  const now = Date.now();
  const callAt = now - ALERT_GRACE_MS - 10 * 60_000; // ended well past the grace period

  const mkLead = async (company: string, name: string, phone: string) => {
    const campaign = (await h.db.getRepository(Campaign).insert({ company_id: company, name: 'حملة التسجيلات' } as any)).identifiers[0].id;
    return (await h.db.getRepository(Lead).insert({ company_id: company, name, phone, campaign_id: campaign } as any)).identifiers[0].id as number;
  };
  const logCall = async (company: string, user: string, lead: number, at: number, duration: number, deviceId: number) =>
    (await h.db.query(
      'INSERT INTO call_log_entries (company_id, user_id, phone_number, lead_id, direction, duration_seconds, occurred_at, device_call_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [company, user, '01000000001', lead, 'outbound', duration, at, deviceId],
    )).insertId as number;
  const record = async (company: string, user: string, lead: number, at: number) =>
    Number((await h.db.query(
      'INSERT INTO call_recordings (company_id, user_id, device_call_id, phone_number, lead_id, direction, duration_seconds, occurred_at, file_key, mime, size_bytes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [company, user, at, '01000000001', lead, 'outbound', 60, at, `recordings/x/${at}.m4a`, 'audio/mp4', 1000],
    )).insertId);

  beforeAll(async () => {
    h = await bootstrap({ reset: true, noThrottle: true });
    const A = await h.mkCompany('Rec A');
    const B = await h.mkCompany('Rec B');
    await h.subscribe(A.id);
    await h.subscribe(B.id);
    Object.assign(ids, { A: A.id, B: B.id });
    ids.owner = (await h.mkUser('Owner A', 'own-a@rf.test', A.id, 'owner')).id;
    ids.rep = (await h.mkUser('Setter A', 'rep-a@rf.test', A.id, 'sales', undefined, { phone: '+201001119001', recording_consent_at: new Date(now - 86400_000) })).id;
    ids.rep2 = (await h.mkUser('Setter A2', 'rep2-a@rf.test', A.id, 'sales', undefined, { phone: '+201001119002', recording_consent_at: new Date(now - 86400_000) })).id;
    ids.ownerB = (await h.mkUser('Owner B', 'own-b@rf.test', B.id, 'owner')).id;
    for (const k of ['owner', 'rep', 'rep2', 'ownerB']) h.tokenFor(k, ids[k]);
    ids.lead = await mkLead(A.id, 'منى', '01000000001');
  });
  afterAll(async () => { await h.app?.close(); });

  describe('feedback on a recording', () => {
    beforeAll(async () => { ids.rec = await record(ids.A, ids.rep, ids.lead, now - 3600_000); });

    it('the admin sees who recorded, with which lead, and writes a note', async () => {
      const list = await h.get('owner', '/recordings');
      expect(list.status).toBe(200);
      expect(list.body.items[0]).toMatchObject({ id: ids.rec, rep_name: 'Setter A', lead_id: ids.lead, lead_name: 'منى', feedback_count: 0 });
      expect((await h.post('owner', `/recordings/${ids.rec}/feedback`, { body: '  ' })).status).toBe(400);
      const ok = await h.post('owner', `/recordings/${ids.rec}/feedback`, { body: 'قدّمي نفسك في أول المكالمة' });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ body: 'قدّمي نفسك في أول المكالمة', author_name: 'Owner A', read_at: null });
      expect((await h.get('owner', '/recordings')).body.items[0].feedback_count).toBe(1);
    });

    it('the Setter gets it in the app with the call and the lead, and marks it read', async () => {
      const mine = await h.get('rep', '/mobile/my/feedback');
      expect(mine.status).toBe(200);
      expect(mine.body.unread).toBe(1);
      expect(mine.body.items[0]).toMatchObject({ body: 'قدّمي نفسك في أول المكالمة', authorName: 'Owner A', read: false, lead: { id: ids.lead, name: 'منى' }, call: { recordingId: ids.rec } });
      expect((await h.post('rep', '/mobile/my/feedback/read', {})).status).toBe(200);
      expect((await h.get('rep', '/mobile/my/feedback')).body.unread).toBe(0);
    });

    it('another Setter sees nothing; a Setter cannot write notes; another company cannot reach the recording', async () => {
      expect((await h.get('rep2', '/mobile/my/feedback')).body.items).toEqual([]);
      expect((await h.post('rep', `/recordings/${ids.rec}/feedback`, { body: 'x' })).status).toBe(403);
      expect((await h.post('ownerB', `/recordings/${ids.rec}/feedback`, { body: 'x' })).status).toBe(404);
      expect((await h.get('ownerB', `/recordings/${ids.rec}/feedback`)).body).toEqual([]);
    });
  });

  describe('alerts for answered lead calls with no recording', () => {
    it('an answered call past the grace period with no recording opens one alert, once', async () => {
      ids.call = await logCall(ids.A, ids.rep2, ids.lead, callAt, 95, callAt);
      await logCall(ids.A, ids.rep2, ids.lead, callAt + 60_000, 0, callAt + 60_000); // not answered: no alert
      await logCall(ids.A, ids.rep2, ids.lead, now - 60_000, 40, now - 60_000); // still within the grace period
      const job = h.app.get(RecordingAlertsJob);
      expect((await job.scan(now)).opened).toBe(1);
      expect((await job.scan(now)).opened).toBe(0);
      const list = await h.get('owner', '/recordings/alerts');
      expect(list.status).toBe(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ rep_name: 'Setter A2', lead_id: ids.lead, lead_name: 'منى', duration_seconds: 95, occurred_at: callAt });
      expect((await h.get('owner', '/recordings/alerts/count')).body).toMatchObject({ count: 1, latest: { id: list.body[0].id, rep_name: 'Setter A2', lead_name: 'منى' } });
      expect((await h.get('ownerB', '/recordings/alerts')).body).toEqual([]);
      expect((await h.get('rep2', '/recordings/alerts')).status).toBe(403);
      ids.alert = list.body[0].id;
    });

    it('a recording that arrives later is shown on the alert but does not close it', async () => {
      await record(ids.A, ids.rep2, ids.lead, callAt);
      expect((await h.app.get(RecordingAlertsJob).scan(now)).closed).toBe(1);
      expect((await h.get('owner', '/recordings/alerts/count')).body.count).toBe(1);
      const [a] = (await h.get('owner', '/recordings/alerts')).body;
      expect(a.id).toBe(ids.alert);
      expect(a.recording_arrived_at).toEqual(expect.any(Number));
    });

    it('the admin writes a note on the alert; the Setter gets it in the app like any other note', async () => {
      expect((await h.post('owner', `/recordings/alerts/${ids.alert}/feedback`, { body: ' ' })).status).toBe(400);
      expect((await h.post('ownerB', `/recordings/alerts/${ids.alert}/feedback`, { body: 'x' })).status).toBe(404);
      expect((await h.post('rep2', `/recordings/alerts/${ids.alert}/feedback`, { body: 'x' })).status).toBe(403);
      const ok = await h.post('owner', `/recordings/alerts/${ids.alert}/feedback`, { body: 'المكالمة لم تُسجَّل، فعّلي التسجيل التلقائي' });
      expect(ok.status).toBe(201);
      expect(ok.body).toMatchObject({ author_name: 'Owner A', read_at: null });
      expect((await h.get('owner', `/recordings/alerts/${ids.alert}/feedback`)).body).toHaveLength(1);
      expect((await h.get('owner', '/recordings/alerts')).body[0].feedback_count).toBe(1);
      const mine = await h.get('rep2', '/mobile/my/feedback');
      expect(mine.body.unread).toBe(1);
      expect(mine.body.items[0]).toMatchObject({
        kind: 'missing_recording',
        body: 'المكالمة لم تُسجَّل، فعّلي التسجيل التلقائي',
        lead: { id: ids.lead, name: 'منى' },
        call: { recordingId: null, durationSeconds: 95, occurredAt: callAt, direction: 'outbound' },
      });
    });

    it('only the CRM Admin closes it, and only by writing «تم الاطلاع»', async () => {
      expect((await h.post('rep2', `/recordings/alerts/${ids.alert}/seen`, { note: 'تم الاطلاع' })).status).toBe(403);
      expect((await h.post('ownerB', `/recordings/alerts/${ids.alert}/seen`, { note: 'تم الاطلاع' })).status).toBe(404);
      expect((await h.post('owner', `/recordings/alerts/${ids.alert}/seen`)).status).toBe(400);
      expect((await h.post('owner', `/recordings/alerts/${ids.alert}/seen`, { note: 'حسنًا' })).status).toBe(400);
      expect((await h.get('owner', '/recordings/alerts/count')).body.count).toBe(1);
      expect((await h.post('owner', `/recordings/alerts/${ids.alert}/seen`, { note: 'تم الإطلاع، وتحدثت معها' })).status).toBe(200);
      expect((await h.get('owner', '/recordings/alerts')).body).toEqual([]);
      expect((await h.get('owner', '/recordings/alerts/count')).body).toEqual({ count: 0, latest: null });
      const [row] = await h.db.query('SELECT seen_by, seen_note FROM recording_alerts WHERE id = ?', [ids.alert]);
      expect(row).toMatchObject({ seen_by: ids.owner, seen_note: 'تم الإطلاع، وتحدثت معها' });
    });

    it('a Setter who never accepted the recording notice raises no alerts', async () => {
      const quiet = (await h.mkUser('No Consent', 'nc-a@rf.test', ids.A, 'sales', undefined, { phone: '+201001119003' })).id;
      await logCall(ids.A, quiet, ids.lead, callAt - 120_000, 50, callAt - 120_000);
      expect((await h.app.get(RecordingAlertsJob).scan(now)).opened).toBe(0);
    });

    it('a company that switched «تسجيل المكالمات» off raises no alerts and shows none; switched on again they return', async () => {
      await logCall(ids.A, ids.rep2, ids.lead, callAt - 300_000, 70, callAt - 300_000);
      expect((await h.patch('owner', '/company-profile', { features: { call_recording: false } })).status).toBe(200);
      expect((await h.app.get(RecordingAlertsJob).scan(now)).opened).toBe(0);
      expect((await h.get('owner', '/recordings/alerts')).body).toEqual([]);
      expect((await h.get('owner', '/recordings/alerts/count')).body).toEqual({ count: 0, latest: null });
      expect((await h.get('rep2', '/mobile/my/terms')).body.callRecording).toBe(false);
      expect((await h.patch('owner', '/company-profile', { features: { call_recording: null } })).status).toBe(200);
      expect((await h.get('rep2', '/mobile/my/terms')).body.callRecording).toBe(true);
      expect((await h.app.get(RecordingAlertsJob).scan(now)).opened).toBe(1);
    });
  });
});
