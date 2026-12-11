// @vitest-environment node
import crypto from 'node:crypto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {MAX_SNAPSHOT_UPLOAD_BYTES} from '../shared/snapshots.js';
import {
  SNAPSHOT_BUCKET_VERIFY_TTL_MS,
  SnapshotBucketPublicError,
  SnapshotValidationError,
  type SnapshotsBucket,
  checkSnapshotImageExists,
  clearVerifiedSnapshotsBucketsForTest,
  readSnapshotImage,
  uploadSnapshotImage,
} from './snapshots.js';

function makePngBytes(suffix = 'payload'): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(suffix),
  ]);
}

function makeWebpBytes(suffix = 'payload'): Buffer {
  return Buffer.concat([
    Buffer.from('RIFF', 'ascii'),
    Buffer.from([0x10, 0x00, 0x00, 0x00]),
    Buffer.from('WEBP', 'ascii'),
    Buffer.from(suffix),
  ]);
}

interface MockBucketOptions {
  publicAccessPrevention?: string;
  metadataError?: any;
  exists?: boolean;
  downloadBytes?: Buffer;
  downloadError?: any;
}

function createMockBucket(options: MockBucketOptions = {}) {
  const files = new Map<string, Buffer>();
  const getMetadata = vi.fn(async () => {
    if (options.metadataError) {
      throw options.metadataError;
    }
    return [
      options.publicAccessPrevention === undefined
        ? {}
        : {
            iamConfiguration: {
              publicAccessPrevention: options.publicAccessPrevention,
            },
          },
    ];
  });
  const exists = vi.fn(async (): Promise<[boolean]> => [
    options.exists ?? false,
  ]);
  const save = vi.fn(async (data: Buffer) => {
    files.set('saved', data);
  });
  const download = vi.fn(async (): Promise<[Buffer]> => {
    if (options.downloadError) {
      throw options.downloadError;
    }
    return [options.downloadBytes ?? makeWebpBytes()];
  });
  const file = vi.fn((objectPath: string) => ({
    objectPath,
    exists,
    save,
    download,
  }));
  const bucket: SnapshotsBucket = {
    getMetadata,
    file,
  };
  return {bucket, getMetadata, file, exists, save, download};
}

function createProbeFetch(listStatus: number, getStatus: number) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const status = url.includes('__root_cms_privacy_probe__')
      ? getStatus
      : listStatus;
    return {status} as Response;
  }) as unknown as typeof fetch;
}

const dummyApp = {} as any;

describe('snapshots storage service', () => {
  beforeEach(() => {
    clearVerifiedSnapshotsBucketsForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('accepts enforced PAP and verifies inherited or 403 buckets via anonymous HTTP probes', async () => {
    // 1. `inherited` bucket where org policy blocks anonymous list & get (401/403).
    const inheritedPrivate = createMockBucket({
      publicAccessPrevention: 'inherited',
    });
    const privateProbe = createProbeFetch(401, 403);
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'org-policy-bucket',
        siteId: 'my-site',
        bytes: makeWebpBytes('org-private'),
        contentType: 'image/webp',
        getBucket: () => inheritedPrivate.bucket,
        fetchFn: privateProbe,
      })
    ).resolves.toMatchObject({byteSize: makeWebpBytes('org-private').length});
    expect(privateProbe).toHaveBeenCalledTimes(2);

    // 2. `inherited` bucket with `allUsers: legacyObjectReader` (list=403, get=404) -> rejected!
    const inheritedPublicRead = createMockBucket({
      publicAccessPrevention: 'inherited',
    });
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'legacy-reader-bucket',
        siteId: 'my-site',
        bytes: makeWebpBytes(),
        contentType: 'image/webp',
        getBucket: () => inheritedPublicRead.bucket,
        fetchFn: createProbeFetch(403, 404),
      })
    ).rejects.toThrow(SnapshotBucketPublicError);

    // 3. `inherited` bucket with `allUsers: objectViewer` (list=200, get=404) -> rejected!
    const inheritedPublicList = createMockBucket({
      publicAccessPrevention: 'inherited',
    });
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'public-list-bucket',
        siteId: 'my-site',
        bytes: makeWebpBytes(),
        contentType: 'image/webp',
        getBucket: () => inheritedPublicList.bucket,
        fetchFn: createProbeFetch(200, 404),
      })
    ).rejects.toThrow(/anonymous object listing/);

    // 4. `getMetadata()` 403 (`rootCmsServer` without `storage.buckets.get`) falls back to probes.
    const noBucketGetPerm = createMockBucket({
      metadataError: Object.assign(new Error('Forbidden'), {code: 403}),
    });
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'server-role-private-bucket',
        siteId: 'my-site',
        bytes: makePngBytes(),
        contentType: 'image/png',
        getBucket: () => noBucketGetPerm.bucket,
        fetchFn: createProbeFetch(403, 403),
      })
    ).resolves.toBeDefined();

    // 5. Missing `iamConfiguration` on a readable metadata response -> rejected.
    const missing = createMockBucket({publicAccessPrevention: undefined});
    await expect(
      readSnapshotImage({
        app: dummyApp,
        bucketName: 'my-other-bucket',
        siteId: 'my-site',
        key: `${'a'.repeat(64)}.webp`,
        getBucket: () => missing.bucket,
      })
    ).rejects.toThrow(/--public-access-prevention/);
  });

  it('caches bucket privacy checks with a 1-hour TTL and re-verifies after expiry', async () => {
    vi.useFakeTimers();
    let pap = 'enforced';
    const getMetadata = vi.fn(async () => [
      {iamConfiguration: {publicAccessPrevention: pap}},
    ]);
    const bucket: SnapshotsBucket = {
      getMetadata,
      file: () => ({
        exists: async () => [false],
        save: async () => {},
        download: async () => [makeWebpBytes()],
      }),
    };

    await uploadSnapshotImage({
      app: dummyApp,
      bucketName: 'ttl-bucket',
      siteId: 'site-1',
      bytes: makeWebpBytes('1'),
      contentType: 'image/webp',
      getBucket: () => bucket,
    });
    await uploadSnapshotImage({
      app: dummyApp,
      bucketName: 'ttl-bucket',
      siteId: 'site-1',
      bytes: makePngBytes('2'),
      contentType: 'image/png',
      getBucket: () => bucket,
    });
    expect(getMetadata).toHaveBeenCalledTimes(1);

    // After the 1-hour TTL passes, if PAP was disabled and public read enabled,
    // the next operation re-checks and rejects the bucket.
    pap = 'inherited';
    vi.advanceTimersByTime(SNAPSHOT_BUCKET_VERIFY_TTL_MS + 1);
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'ttl-bucket',
        siteId: 'site-1',
        bytes: makeWebpBytes('3'),
        contentType: 'image/webp',
        getBucket: () => bucket,
        fetchFn: createProbeFetch(403, 404),
      })
    ).rejects.toThrow(SnapshotBucketPublicError);
    expect(getMetadata).toHaveBeenCalledTimes(2);
  });

  it('uploads content-addressed images and deduplicates existing objects', async () => {
    const bytes = makePngBytes('image-payload');
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');

    const first = createMockBucket({
      publicAccessPrevention: 'enforced',
      exists: false,
    });
    const res1 = await uploadSnapshotImage({
      app: dummyApp,
      bucketName: 'gs://snapshots-bucket/',
      siteId: 'docs',
      bytes,
      contentType: 'image/png; charset=utf-8',
      getBucket: () => first.bucket,
    });
    expect(res1).toEqual({key: `${hash}.png`, byteSize: bytes.length});
    expect(first.file).toHaveBeenCalledWith(`docs/snapshots/${hash}.png`);
    expect(first.save).toHaveBeenCalledWith(bytes, {
      resumable: false,
      contentType: 'image/png',
      metadata: {cacheControl: 'private, no-cache'},
    });

    const second = createMockBucket({
      publicAccessPrevention: 'enforced',
      exists: true,
    });
    const res2 = await uploadSnapshotImage({
      app: dummyApp,
      bucketName: 'snapshots-bucket',
      siteId: 'docs',
      bytes,
      contentType: 'image/png',
      getBucket: () => second.bucket,
    });
    expect(res2).toEqual({key: `${hash}.png`, byteSize: bytes.length});
    expect(second.save).not.toHaveBeenCalled();
  });

  it('validates content type, magic bytes, payload size, and snapshot keys', async () => {
    const mock = createMockBucket({publicAccessPrevention: 'enforced'});
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        bytes: makePngBytes(),
        contentType: 'image/jpeg',
        getBucket: () => mock.bucket,
      })
    ).rejects.toThrow(SnapshotValidationError);

    // Arbitrary non-image bytes declared as image/webp -> rejected by magic-byte check.
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        bytes: Buffer.from('<html>not an image</html>'),
        contentType: 'image/webp',
        getBucket: () => mock.bucket,
      })
    ).rejects.toThrow(/magic bytes/);

    // PNG magic bytes declared as image/webp -> rejected.
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        bytes: makePngBytes(),
        contentType: 'image/webp',
        getBucket: () => mock.bucket,
      })
    ).rejects.toThrow(/magic bytes/);

    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        bytes: Buffer.alloc(0),
        contentType: 'image/webp',
        getBucket: () => mock.bucket,
      })
    ).rejects.toThrow(SnapshotValidationError);

    const oversized = Buffer.concat([
      makeWebpBytes(),
      Buffer.alloc(MAX_SNAPSHOT_UPLOAD_BYTES),
    ]);
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        bytes: oversized,
        contentType: 'image/webp',
        getBucket: () => mock.bucket,
      })
    ).rejects.toThrow(SnapshotValidationError);

    await expect(
      readSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        key: '../secret.png',
        getBucket: () => mock.bucket,
      })
    ).rejects.toThrow(SnapshotValidationError);
  });

  it('reads snapshot images, checks existence, and returns null on 404', async () => {
    const key = `${'b'.repeat(64)}.webp`;
    const bytes = makeWebpBytes('stored');
    const found = createMockBucket({
      publicAccessPrevention: 'enforced',
      exists: true,
      downloadBytes: bytes,
    });
    await expect(
      checkSnapshotImageExists({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        key,
        getBucket: () => found.bucket,
      })
    ).resolves.toBe(true);

    const image = await readSnapshotImage({
      app: dummyApp,
      bucketName: 'snapshots-bucket',
      siteId: 'docs',
      key,
      getBucket: () => found.bucket,
    });
    expect(found.file).toHaveBeenCalledWith(`docs/snapshots/${key}`);
    expect(image).toEqual({bytes, contentType: 'image/webp'});

    const missing = createMockBucket({
      publicAccessPrevention: 'enforced',
      exists: false,
      downloadError: Object.assign(new Error('No such object'), {code: 404}),
    });
    await expect(
      checkSnapshotImageExists({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        key,
        getBucket: () => missing.bucket,
      })
    ).resolves.toBe(false);
    const missingRes = await readSnapshotImage({
      app: dummyApp,
      bucketName: 'snapshots-bucket',
      siteId: 'docs',
      key,
      getBucket: () => missing.bucket,
    });
    expect(missingRes).toBeNull();
  });
});
