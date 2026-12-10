import crypto from 'node:crypto';
import {type App} from 'firebase-admin/app';
import {
  MAX_SNAPSHOT_UPLOAD_BYTES,
  isValidSnapshotKey,
} from '../shared/snapshots.js';
import {normalizeGcsBucketName} from './gcs-permissions.js';
import {TtlCache} from './ttl-cache.js';

/** How long a verified private snapshots bucket check is cached (1 hour). */
export const SNAPSHOT_BUCKET_VERIFY_TTL_MS = 60 * 60 * 1000;

const PRIVACY_PROBE_TIMEOUT_MS = 5000;
const PRIVACY_PROBE_SENTINEL_OBJECT = '__root_cms_privacy_probe__';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RIFF_MAGIC = Buffer.from('RIFF', 'ascii');
const WEBP_MAGIC = Buffer.from('WEBP', 'ascii');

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

/** Thrown when the configured snapshots GCS bucket is not verifiably private. */
export class SnapshotBucketPublicError extends Error {
  constructor(bucketName: string, detail?: string) {
    const reason = detail ? ` (${detail})` : '';
    super(
      `Snapshots bucket "${bucketName}" must block all public access${reason}. ` +
        `Enforce public access prevention on the bucket (gcloud storage buckets update gs://${bucketName} --public-access-prevention) ` +
        'or via an organization policy, and ensure allUsers / allAuthenticatedUsers have no IAM bindings.'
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

function createVerifiedBucketsCache() {
  return new TtlCache<true>({
    ttlMs: SNAPSHOT_BUCKET_VERIFY_TTL_MS,
    maxEntries: 64,
  });
}

let verifiedSnapshotsBuckets = createVerifiedBucketsCache();

/** Clears the in-memory TTL cache of verified snapshots buckets (for testing). */
export function clearVerifiedSnapshotsBucketsForTest(): void {
  verifiedSnapshotsBuckets = createVerifiedBucketsCache();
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
 * Verifies via unauthenticated GCS JSON API probes that anonymous callers can
 * neither list objects (`storage.objects.list`) nor fetch individual objects
 * (`storage.objects.get`, e.g. via `roles/storage.legacyObjectReader`).
 *
 * Used when `bucket.getMetadata()` reports `publicAccessPrevention: 'inherited'`
 * (which may or may not be enforced by an org policy) or fails with 403
 * (e.g. when the runtime `rootCmsServer` role lacks `storage.buckets.get`).
 */
async function probeSnapshotsBucketBlocksAnonymousHttp(
  bucketName: string,
  fetchFn: typeof fetch = globalThis.fetch
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PRIVACY_PROBE_TIMEOUT_MS);
  timer.unref?.();

  const encodedBucket = encodeURIComponent(bucketName);
  const listUrl = `https://storage.googleapis.com/storage/v1/b/${encodedBucket}/o?maxResults=1&fields=kind`;
  const getUrl = `https://storage.googleapis.com/storage/v1/b/${encodedBucket}/o/${PRIVACY_PROBE_SENTINEL_OBJECT}?fields=name`;

  let listRes: Response;
  let getRes: Response;
  try {
    [listRes, getRes] = await Promise.all([
      fetchFn(listUrl, {method: 'GET', signal: controller.signal}),
      fetchFn(getUrl, {method: 'GET', signal: controller.signal}),
    ]);
  } catch (err: any) {
    throw new SnapshotBucketPublicError(
      bucketName,
      `failed to probe anonymous access: ${err?.message || String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }

  if (listRes.status === 200) {
    throw new SnapshotBucketPublicError(
      bucketName,
      'anonymous object listing is enabled'
    );
  }
  // On GCS, an anonymous GET on a nonexistent object returns 401/403 when
  // `allUsers` lacks `storage.objects.get`, and 404 (or 200 if present) when
  // `allUsers` has `storage.objects.get` (such as `legacyObjectReader`).
  if (getRes.status === 200 || getRes.status === 404) {
    throw new SnapshotBucketPublicError(
      bucketName,
      'anonymous object read access is enabled'
    );
  }
  const listBlocked = listRes.status === 401 || listRes.status === 403;
  const getBlocked = getRes.status === 401 || getRes.status === 403;
  if (!listBlocked || !getBlocked) {
    throw new SnapshotBucketPublicError(
      bucketName,
      `unexpected probe status (list=${listRes.status}, get=${getRes.status})`
    );
  }
}

/**
 * Verifies that `bucketName` blocks all anonymous access, caching successful
 * checks for {@link SNAPSHOT_BUCKET_VERIFY_TTL_MS} (1 hour).
 *
 * Accepts `iamConfiguration.publicAccessPrevention === 'enforced'` directly,
 * and falls back to unauthenticated GCS HTTP probes when public access
 * prevention is `'inherited'` (e.g. enforced by org policy) or when the service
 * account lacks `storage.buckets.get` (403 on `getMetadata()`).
 */
export async function assertSnapshotsBucketPrivate(
  bucket: SnapshotsBucket,
  bucketName: string,
  options?: {fetchFn?: typeof fetch}
): Promise<void> {
  await verifiedSnapshotsBuckets.get(bucketName, async () => {
    try {
      const [metadata] = await bucket.getMetadata();
      const pap = metadata?.iamConfiguration?.publicAccessPrevention;
      if (pap === 'enforced') {
        return true;
      }
      if (pap !== 'inherited') {
        throw new SnapshotBucketPublicError(bucketName);
      }
    } catch (err: any) {
      if (err instanceof SnapshotBucketPublicError) {
        throw err;
      }
      if (err?.code !== 403 && err?.status !== 403) {
        throw err;
      }
    }

    await probeSnapshotsBucketBlocksAnonymousHttp(bucketName, options?.fetchFn);
    return true;
  });
}

/**
 * Returns true if `bytes` starts with valid PNG or WebP magic bytes matching
 * `contentType`.
 */
export function hasValidSnapshotMagicBytes(
  bytes: Buffer,
  contentType: 'image/webp' | 'image/png'
): boolean {
  if (contentType === 'image/png') {
    return (
      bytes.length >= PNG_MAGIC.length &&
      bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)
    );
  }
  return (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).equals(RIFF_MAGIC) &&
    bytes.subarray(8, 12).equals(WEBP_MAGIC)
  );
}

function validateCommonOptions(bucketNameRaw: string, siteIdRaw: string) {
  const bucketName = normalizeGcsBucketName(bucketNameRaw);
  if (!bucketName) {
    throw new SnapshotValidationError('Snapshots bucket name is required.');
  }
  const siteId = siteIdRaw?.trim();
  if (!siteId || siteId.includes('/') || siteId.includes('..')) {
    throw new SnapshotValidationError('Invalid siteId for snapshot storage.');
  }
  return {bucketName, siteId};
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
  /** Optional `fetch` override for anonymous HTTP privacy probes in tests. */
  fetchFn?: typeof fetch;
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
 * enforcing bucket privacy, PNG/WebP magic-byte validation, and SHA-256
 * content-addressed deduplication.
 */
export async function uploadSnapshotImage(
  options: UploadSnapshotImageOptions
): Promise<UploadSnapshotImageResult> {
  const {bucketName, siteId} = validateCommonOptions(
    options.bucketName,
    options.siteId
  );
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
  if (!hasValidSnapshotMagicBytes(options.bytes, normalizedContentType)) {
    throw new SnapshotValidationError(
      `Snapshot payload does not contain valid ${normalizedContentType} magic bytes.`
    );
  }

  const bucket = options.getBucket
    ? await options.getBucket(bucketName)
    : await getStorageBucket(options.app, bucketName);
  await assertSnapshotsBucketPrivate(bucket, bucketName, {
    fetchFn: options.fetchFn,
  });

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
      metadata: {cacheControl: 'private, no-cache'},
    });
  }

  return {
    key,
    byteSize: options.bytes.length,
  };
}

/** Options for `readSnapshotImage()` and `checkSnapshotImageExists()`. */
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
  /** Optional `fetch` override for anonymous HTTP privacy probes in tests. */
  fetchFn?: typeof fetch;
}

/** Result returned by `readSnapshotImage()`. */
export interface ReadSnapshotImageResult {
  /** Raw snapshot image bytes. */
  bytes: Buffer;
  /** Image MIME type inferred from the key extension. */
  contentType: 'image/webp' | 'image/png';
}

/**
 * Checks whether a persisted visual snapshot image exists under
 * `${siteId}/snapshots/${key}` (used for authenticated `If-None-Match` 304
 * revalidation without downloading the full image payload).
 */
export async function checkSnapshotImageExists(
  options: ReadSnapshotImageOptions
): Promise<boolean> {
  const {bucketName, siteId} = validateCommonOptions(
    options.bucketName,
    options.siteId
  );
  if (!isValidSnapshotKey(options.key)) {
    throw new SnapshotValidationError(`Invalid snapshot key: ${options.key}`);
  }
  const bucket = options.getBucket
    ? await options.getBucket(bucketName)
    : await getStorageBucket(options.app, bucketName);
  await assertSnapshotsBucketPrivate(bucket, bucketName, {
    fetchFn: options.fetchFn,
  });

  const [exists] = await bucket
    .file(`${siteId}/snapshots/${options.key}`)
    .exists();
  return Boolean(exists);
}

/**
 * Reads a persisted visual snapshot image from `${siteId}/snapshots/${key}`,
 * returning `null` if the object does not exist.
 */
export async function readSnapshotImage(
  options: ReadSnapshotImageOptions
): Promise<ReadSnapshotImageResult | null> {
  const {bucketName, siteId} = validateCommonOptions(
    options.bucketName,
    options.siteId
  );
  if (!isValidSnapshotKey(options.key)) {
    throw new SnapshotValidationError(`Invalid snapshot key: ${options.key}`);
  }

  const bucket = options.getBucket
    ? await options.getBucket(bucketName)
    : await getStorageBucket(options.app, bucketName);
  await assertSnapshotsBucketPrivate(bucket, bucketName, {
    fetchFn: options.fetchFn,
  });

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
