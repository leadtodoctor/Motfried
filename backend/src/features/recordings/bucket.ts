import { createHash, createHmac } from 'crypto';

/**
 * Railway Bucket (S3-compatible, private) access without an SDK: every call is a plain HTTPS request carrying an
 * AWS Signature V4 *query* signature, so the same function makes the links the phone uploads to and the browser plays
 * from, and the signed calls the server makes itself (look at one object, delete it, list a folder).
 *
 * Variables (the names Railway's bucket "Variables" tab gives; reference them from the backend service):
 *   AWS_ENDPOINT_URL, AWS_S3_BUCKET_NAME, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_DEFAULT_REGION (auto), AWS_S3_URL_STYLE (virtual)
 */
export interface BucketConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle: boolean;
}

export const bucketConfig = (env: NodeJS.ProcessEnv = process.env): BucketConfig | null => {
  const endpoint = env.AWS_ENDPOINT_URL?.trim();
  const bucket = env.AWS_S3_BUCKET_NAME?.trim();
  const accessKeyId = env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  return { endpoint: endpoint.replace(/\/+$/, ''), bucket, region: env.AWS_DEFAULT_REGION?.trim() || 'auto', accessKeyId, secretAccessKey, pathStyle: env.AWS_S3_URL_STYLE?.trim() === 'path' };
};

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const hmac = (key: Buffer | string, s: string) => createHmac('sha256', key).update(s).digest();
/** RFC 3986 percent-encoding, as SigV4 wants it (also for the characters encodeURIComponent leaves alone). */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const encPath = (key: string) => key.split('/').map(enc).join('/');

export interface PresignOptions {
  /** Seconds the link stays valid (S3 allows up to 7 days). */
  expires?: number;
  /** Extra query parameters, e.g. `response-content-type`, `list-type`, `prefix`. Signed along with the rest. */
  query?: Record<string, string>;
  now?: Date;
}

/** A signed URL for `method` on `key` ('' addresses the bucket itself, for listing). */
export function presign(cfg: BucketConfig, method: 'GET' | 'PUT' | 'HEAD' | 'DELETE', key: string, opts: PresignOptions = {}): string {
  const u = new URL(cfg.endpoint);
  const host = cfg.pathStyle ? u.host : `${cfg.bucket}.${u.host}`;
  const path = (cfg.pathStyle ? `/${enc(cfg.bucket)}/` : '/') + encPath(key);
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[-:]|\.\d{3}/g, ''); // 20130524T000000Z
  const date = stamp.slice(0, 8);
  const scope = `${date}/${cfg.region}/s3/aws4_request`;
  const params: Record<string, string> = {
    ...(opts.query ?? {}),
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${cfg.accessKeyId}/${scope}`,
    'X-Amz-Date': stamp,
    'X-Amz-Expires': String(opts.expires ?? 900),
    'X-Amz-SignedHeaders': 'host',
  };
  const query = Object.keys(params)
    .sort()
    .map((k) => `${enc(k)}=${enc(params[k])}`)
    .join('&');
  const canonical = [method, path, query, `host:${host}\n`, 'host', 'UNSIGNED-PAYLOAD'].join('\n');
  const toSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256(canonical)].join('\n');
  const signingKey = hmac(hmac(hmac(hmac('AWS4' + cfg.secretAccessKey, date), cfg.region), 's3'), 'aws4_request');
  const signature = createHmac('sha256', signingKey).update(toSign).digest('hex');
  return `${u.protocol}//${host}${path}?${query}&X-Amz-Signature=${signature}`;
}

/** What the bucket says about one object, or null when it is not there. */
export async function headObject(cfg: BucketConfig, key: string): Promise<{ size: number } | null> {
  const res = await fetch(presign(cfg, 'HEAD', key, { expires: 60 }), { method: 'HEAD' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Bucket HEAD failed (${res.status})`);
  return { size: Number(res.headers.get('content-length') ?? 0) };
}

/** The first `n` bytes of an object (to recognise the audio format). */
export async function readHead(cfg: BucketConfig, key: string, n = 32): Promise<Buffer> {
  const res = await fetch(presign(cfg, 'GET', key, { expires: 60 }), { headers: { Range: `bytes=0-${n - 1}` } });
  if (!res.ok) throw new Error(`Bucket GET failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer()).subarray(0, n);
}

/** Deletes one object; an already-missing one is fine. */
export async function deleteObject(cfg: BucketConfig, key: string): Promise<void> {
  const res = await fetch(presign(cfg, 'DELETE', key, { expires: 60 }), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`Bucket DELETE failed (${res.status})`);
}

/** Deletes everything under a prefix (a company's or a rep's folder), a page of 1000 keys at a time. */
export async function deletePrefix(cfg: BucketConfig, prefix: string): Promise<number> {
  let removed = 0;
  let token: string | undefined;
  do {
    const query: Record<string, string> = { 'list-type': '2', prefix };
    if (token) query['continuation-token'] = token;
    const res = await fetch(presign(cfg, 'GET', '', { expires: 60, query }));
    if (!res.ok) throw new Error(`Bucket LIST failed (${res.status})`);
    const xml = await res.text();
    const keys = [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"));
    for (let i = 0; i < keys.length; i += 10) await Promise.all(keys.slice(i, i + 10).map((k) => deleteObject(cfg, k)));
    removed += keys.length;
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] : undefined;
  } while (token);
  return removed;
}
