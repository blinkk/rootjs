// @vitest-environment node
import crypto from 'node:crypto';
import {beforeEach, describe, expect, it, vi} from 'vitest';
import {MAX_SNAPSHOT_UPLOAD_BYTES} from '../shared/snapshots.js';
import {
  SnapshotBucketPublicError,
  SnapshotValidationError,
  type SnapshotsBucket,
  clearVerifiedSnapshotsBucketsForTest,
  readSnapshotImage,
  uploadSnapshotImage,
} from './snapshots.js';

interface MockBucketOptions {
  publicAccessPrevention?: string;
  exists?: boolean;
  downloadBytes?: Buffer;
  downloadError?: any;
}

function createMockBucket(options: MockBucketOptions = {}) {
  const files = new Map<string, Buffer>();
  const getMetadata = vi.fn(async () => [
    options.publicAccessPrevention === undefined
      ? {}
      : {
          iamConfiguration: {
            publicAccessPrevention: options.publicAccessPrevention,
          },
        },
  ]);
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
    return [options.downloadBytes ?? Buffer.from('webp-data')];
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

const dummyApp = {} as any;

describe('snapshots storage service', () => {
  beforeEach(() => {
    clearVerifiedSnapshotsBucketsForTest();
  });

  it('rejects buckets without enforced public access prevention', async () => {
    const inherited = createMockBucket({publicAccessPrevention: 'inherited'});
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'my-bucket',
        siteId: 'my-site',
        bytes: Buffer.from('hello'),
        contentType: 'image/webp',
        getBucket: () => inherited.bucket,
      })
    ).rejects.toThrow(SnapshotBucketPublicError);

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

  it('caches enforced publicAccessPrevention checks per bucket', async () => {
    const mock = createMockBucket({publicAccessPrevention: 'enforced'});
    const bytes = Buffer.from('snapshot-bytes');
    await uploadSnapshotImage({
      app: dummyApp,
      bucketName: 'enforced-bucket',
      siteId: 'site-1',
      bytes,
      contentType: 'image/webp',
      getBucket: () => mock.bucket,
    });
    await uploadSnapshotImage({
      app: dummyApp,
      bucketName: 'enforced-bucket',
      siteId: 'site-1',
      bytes: Buffer.from('snapshot-bytes-2'),
      contentType: 'image/png',
      getBucket: () => mock.bucket,
    });
    expect(mock.getMetadata).toHaveBeenCalledTimes(1);
  });

  it('uploads content-addressed images and deduplicates existing objects', async () => {
    const bytes = Buffer.from('png-image-payload');
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');

    const first = createMockBucket({
      publicAccessPrevention: 'enforced',
      exists: false,
    });
    const res1 = await uploadSnapshotImage({
      app: dummyApp,
      bucketName: 'snapshots-bucket',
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
      metadata: {cacheControl: 'private, max-age=31536000'},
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

  it('validates content type, payload size, and snapshot keys', async () => {
    const mock = createMockBucket({publicAccessPrevention: 'enforced'});
    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        bytes: Buffer.from('data'),
        contentType: 'image/jpeg',
        getBucket: () => mock.bucket,
      })
    ).rejects.toThrow(SnapshotValidationError);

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

    await expect(
      uploadSnapshotImage({
        app: dummyApp,
        bucketName: 'snapshots-bucket',
        siteId: 'docs',
        bytes: Buffer.alloc(MAX_SNAPSHOT_UPLOAD_BYTES + 1),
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

  it('reads snapshot images and returns null on 404', async () => {
    const key = `${'b'.repeat(64)}.webp`;
    const bytes = Buffer.from('webp-bytes');
    const found = createMockBucket({
      publicAccessPrevention: 'enforced',
      downloadBytes: bytes,
    });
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
      downloadError: Object.assign(new Error('No such object'), {code: 404}),
    });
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
