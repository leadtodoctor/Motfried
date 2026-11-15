import { bucketConfig, presign } from './bucket';

const aws = { endpoint: 'https://s3.amazonaws.com', bucket: 'examplebucket', region: 'us-east-1', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', pathStyle: false };

describe('bucket presign (AWS Signature V4, query form)', () => {
  it('reproduces the signature in the AWS documentation example', () => {
    const url = presign(aws, 'GET', 'test.txt', { expires: 86400, now: new Date('2013-05-24T00:00:00Z') });
    expect(url).toContain('https://examplebucket.s3.amazonaws.com/test.txt?');
    expect(url.endsWith('X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404')).toBe(true);
  });

  it('addresses the bucket by path when asked, and the method is part of the signature', () => {
    const now = new Date('2026-01-01T00:00:00Z');
    const get = presign({ ...aws, pathStyle: true }, 'GET', 'a/b c.mp3', { now });
    const put = presign({ ...aws, pathStyle: true }, 'PUT', 'a/b c.mp3', { now });
    expect(get.startsWith('https://s3.amazonaws.com/examplebucket/a/b%20c.mp3?')).toBe(true);
    expect(get.split('X-Amz-Signature=')[1]).not.toEqual(put.split('X-Amz-Signature=')[1]);
  });

  it('signs extra query parameters (the list call) and keeps them sorted', () => {
    const url = presign(aws, 'GET', '', { now: new Date('2026-01-01T00:00:00Z'), query: { prefix: 'recordings/x/', 'list-type': '2' } });
    expect(url.startsWith('https://examplebucket.s3.amazonaws.com/?')).toBe(true);
    expect(url.indexOf('list-type=2')).toBeLessThan(url.indexOf('prefix='));
  });
});

describe('bucketConfig', () => {
  const env = { AWS_ENDPOINT_URL: 'https://t3.storageapi.dev/', AWS_S3_BUCKET_NAME: 'b', AWS_ACCESS_KEY_ID: 'k', AWS_SECRET_ACCESS_KEY: 's' } as NodeJS.ProcessEnv;
  it('reads Railway’s variable names, defaulting region to auto and virtual-hosted style', () => {
    expect(bucketConfig(env)).toEqual({ endpoint: 'https://t3.storageapi.dev', bucket: 'b', region: 'auto', accessKeyId: 'k', secretAccessKey: 's', pathStyle: false });
  });
  it('is null when anything is missing', () => {
    expect(bucketConfig({ ...env, AWS_SECRET_ACCESS_KEY: '' })).toBeNull();
  });
});
