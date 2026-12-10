import crypto from 'node:crypto';
import {type App} from 'firebase-admin/app';
import {
  MAX_SNAPSHOT_UPLOAD_BYTES,
  isValidSnapshotKey,
} from '../shared/snapshots.js';

/** Minimal storage file interface used by the snapshots service. */
export interface SnapshotsBucketFile {
  exists: () => Promise<[boolean]>;
  save: (
    data: Buffer,
    options?: {
      resumable?: boolean;
      contentType?: string;
      metadata?: {cacheControl?: string};
    }
  ) => Promise<unknown>;
  download: () => Promise<[Buffer]>;
}

/** Minimal storage bucket interface used by the snapshots service. */
export interface SnapshotsBucket {
  getMetadata: () => Promise<[Record<string, any>, ...unknown[]]>;
  file: (objectPath: string) => SnapshotsBucketFile;
}

/** Thrown when the configured snapshots GCS bucket is not private. */
export class SnapshotBucketPublicError extends Error {
  constructor(bucketName: string) {
    super(
      `Snapshots bucket "${bucketName}" must enforce public access prevention. Run: gcloud storage buckets update gs://${bucketName} --public-access-prevention`
    );
    this.name = 'SnapshotBucketPublicError';
  }
}

/** Thrown when a snapshot upload or read request fails input validation. */
export class SnapshotValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotValidationError';
  }
}

/**
 * Bucket names whose `iamConfiguration.publicAccessPrevention` has already
 * been verified as `'enforced'` in this process.
 */
const verifiedSnapshotsBuckets = new Set<string>();

/** Clears the in-memory cache of verified snapshots buckets (for testing). */
export function clearVerifiedSnapshotsBucketsForTest(): void {
  verifiedSnapshotsBuckets.clear();
}

async function getStorageBucket(
  app: App,
  bucketName: string
): Promise<SnapshotsBucket> {
  let storageModule: typeof import('firebase-admin/storage');
  try {
    storageModule = await import('firebase-admin/storage');
  } catch (err) {
    throw new Error(
      'failed to load firebase-admin/storage. make sure the ' +
        '"@google-cloud/storage" package is installed.',
      {cause: err}
    );
  }
  return storageModule.getStorage(app).bucket(bucketName);
}

/**
 * Verifies that `bucketName` has `iamConfiguration.publicAccessPrevention`
 * set to `'enforced'`, caching successful checks per process.
 */
export async function assertSnapshotsBucketPrivate(
  bucket: SnapshotsBucket,
  bucketName: string
): Promise<void> {
  if (verifiedSnapshotsBuckets.has(bucketName)) {
    return;
  }
  const [metadata] = await bucket.getMetadata();
  if (metadata?.iamConfiguration?.publicAccessPrevention !== 'enforced') {
    throw new SnapshotBucketPublicError(bucketName);
  }
  verifiedSnapshotsBuckets.add(bucketName);
}

/** Options for `uploadSnapshotImage()`. */
export interface UploadSnapshotImageOptions {
  /** Firebase Admin app instance. */
  app: App;
  /** Dedicated private GCS bucket name configured for snapshots. */
  bucketName: string;
  /** CMS site / project ID (`Projects/<siteId>`). */
  siteId: string;
  /** Raw image bytes (`image/webp` or `image/png`). */
  bytes: Buffer;
  /** Content-Type of the uploaded image (`image/webp` or `image/png`). */
  contentType: string;
  /** Optional bucket resolver override for unit tests. */
  getBucket?: (
    bucketName: string
  ) => SnapshotsBucket | Promise<SnapshotsBucket>;
}

/** Result returned by `uploadSnapshotImage()`. */
export interface UploadSnapshotImageResult {
  /** Content-addressed filename key (`<sha256>.<ext>`). */
  key: string;
  /** Uploaded image byte size. */
  byteSize: number;
}

/**
 * Uploads a visual snapshot image to `${siteId}/snapshots/${hash}.${ext}`,
 * enforcing bucket privacy and SHA-256 content-addressed deduplication.
 */
export async function uploadSnapshotImage(
  options: UploadSnapshotImageOptions
): Promise<UploadSnapshotImageResult> {
  const bucketName = options.bucketName?.trim();
  if (!bucketName) {
    throw new SnapshotValidationError('Snapshots bucket name is required.');
  }
  const siteId = options.siteId?.trim();
  if (!siteId || siteId.includes('/') || siteId.includes('..')) {
    throw new SnapshotValidationError('Invalid siteId for snapshot upload.');
  }
  const normalizedContentType = String(options.contentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (
    normalizedContentType !== 'image/webp' &&
    normalizedContentType !== 'image/png'
  ) {
    throw new SnapshotValidationError(
      `Unsupported snapshot content type: ${options.contentType}`
    );
  }
  if (!Buffer.isBuffer(options.bytes) || options.bytes.length === 0) {
    throw new SnapshotValidationError('Snapshot image body cannot be empty.');
  }
  if (options.bytes.length > MAX_SNAPSHOT_UPLOAD_BYTES) {
    throw new SnapshotValidationError(
      `Snapshot image exceeds maximum size of ${MAX_SNAPSHOT_UPLOAD_BYTES} bytes.`
    );
  }

  const bucket = options.getBucket
    ? await options.getBucket(bucketName)
    : await getStorageBucket(options.app, bucketName);
  await assertSnapshotsBucketPrivate(bucket, bucketName);

  const hash = crypto.createHash('sha256').update(options.bytes).digest('hex');
  const ext = normalizedContentType === 'image/webp' ? 'webp' : 'png';
  const key = `${hash}.${ext}`;
  const objectPath = `${siteId}/snapshots/${key}`;
  const file = bucket.file(objectPath);

  const [exists] = await file.exists();
  if (!exists) {
    await file.save(options.bytes, {
      resumable: false,
      contentType: normalizedContentType,
      metadata: {cacheControl: 'private, max-age=31536000'},
    });
  }

  return {
    key,
    byteSize: options.bytes.length,
  };
}

/** Options for `readSnapshotImage()`. */
export interface ReadSnapshotImageOptions {
  /** Firebase Admin app instance. */
  app: App;
  /** Dedicated private GCS bucket name configured for snapshots. */
  bucketName: string;
  /** CMS site / project ID (`Projects/<siteId>`). */
  siteId: string;
  /** Content-addressed snapshot filename (`<sha256>.<ext>`). */
  key: string;
  /** Optional bucket resolver override for unit tests. */
  getBucket?: (
    bucketName: string
  ) => SnapshotsBucket | Promise<SnapshotsBucket>;
}

/** Result returned by `readSnapshotImage()`. */
export interface ReadSnapshotImageResult {
  /** Raw snapshot image bytes. */
  bytes: Buffer;
  /** Image MIME type inferred from the key extension. */
  contentType: 'image/webp' | 'image/png';
}

/**
 * Reads a persisted visual snapshot image from `${siteId}/snapshots/${key}`,
 * returning `null` if the object does not exist.
 */
export async function readSnapshotImage(
  options: ReadSnapshotImageOptions
): Promise<ReadSnapshotImageResult | null> {
  const bucketName = options.bucketName?.trim();
  if (!bucketName) {
    throw new SnapshotValidationError('Snapshots bucket name is required.');
  }
  const siteId = options.siteId?.trim();
  if (!siteId || siteId.includes('/') || siteId.includes('..')) {
    throw new SnapshotValidationError('Invalid siteId for snapshot read.');
  }
  if (!isValidSnapshotKey(options.key)) {
    throw new SnapshotValidationError(`Invalid snapshot key: ${options.key}`);
  }

  const bucket = options.getBucket
    ? await options.getBucket(bucketName)
    : await getStorageBucket(options.app, bucketName);
  await assertSnapshotsBucketPrivate(bucket, bucketName);

  const objectPath = `${siteId}/snapshots/${options.key}`;
  const file = bucket.file(objectPath);

  let bytes: Buffer;
  try {
    [bytes] = await file.download();
  } catch (err: any) {
    if (err?.code === 404 || err?.status === 404) {
      return null;
    }
    throw err;
  }

  const contentType = options.key.endsWith('.webp')
    ? 'image/webp'
    : 'image/png';
  return {bytes, contentType};
}
