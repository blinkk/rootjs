import type {StartupTaskResult} from '@blinkk/root';

/** Startup task id for checking GCS bucket public object listing permissions. */
export const GCS_BUCKET_PERMISSIONS_STARTUP_TASK_ID =
  'root-cms:gcs-bucket-permissions';

/** Cache format version for the GCS bucket permissions startup check. */
export const GCS_BUCKET_PERMISSIONS_CACHE_VERSION = 1;

const GCS_CHECK_TIMEOUT_MS = 5000;

/** Result of probing a single GCS bucket for public object listing. */
export interface GcsBucketListingStatus {
  /** Normalized GCS bucket name. */
  bucket: string;
  /**
   * - `'ok'`: anonymous callers cannot list objects in the bucket.
   * - `'public_list_enabled'`: anonymous callers can list objects in the bucket.
   * - `'unknown'`: could not determine status (bucket missing, network error, etc.).
   */
  status: 'ok' | 'public_list_enabled' | 'unknown';
  /** Diagnostic message when `status === 'unknown'`. */
  error?: string;
}

/**
 * Normalizes a GCS bucket name (stripping optional `gs://` prefix and trailing
 * slashes) and returns `null` for empty, invalid, or starter placeholder values.
 */
export function normalizeGcsBucketName(bucket?: string | null): string | null {
  if (typeof bucket !== 'string') {
    return null;
  }
  const trimmed = bucket
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('/') || trimmed.startsWith('YOUR_')) {
    return null;
  }
  return trimmed;
}

/**
 * Normalizes, deduplicates, and sorts a list of GCS bucket names.
 */
export function normalizeGcsBucketNames(
  buckets: Array<string | null | undefined>
): string[] {
  const unique = new Set<string>();
  for (const raw of buckets) {
    const normalized = normalizeGcsBucketName(raw);
    if (normalized) {
      unique.add(normalized);
    }
  }
  return Array.from(unique).sort();
}

/**
 * Computes the project startup cache `versionKey` for a set of GCS buckets.
 * Returns `null` when no valid buckets are configured.
 */
export function getGcsBucketPermissionsVersionKey(
  buckets: Array<string | null | undefined>
): string | null {
  const normalized = normalizeGcsBucketNames(buckets);
  if (normalized.length === 0) {
    return null;
  }
  return `${normalized.join(',')}:v${GCS_BUCKET_PERMISSIONS_CACHE_VERSION}`;
}

/**
 * Checks whether anonymous callers (`allUsers`) can list objects in a GCS
 * bucket by sending an unauthenticated list request (`maxResults=1`) to the
 * GCS JSON API.
 *
 * A bucket granted `roles/storage.objectViewer` to `allUsers` responds with
 * HTTP 200 (`{"kind": "storage#objects"}`), whereas a bucket using
 * `roles/storage.legacyObjectReader` (or private) rejects the list call with
 * HTTP 401 or 403 while still serving individual objects by URL.
 */
export async function checkGcsBucketPublicListing(
  bucket: string,
  options: {signal?: AbortSignal; timeoutMs?: number} = {}
): Promise<GcsBucketListingStatus> {
  const normalized = normalizeGcsBucketName(bucket);
  if (!normalized) {
    return {
      bucket: String(bucket || ''),
      status: 'unknown',
      error: 'invalid bucket name',
    };
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? GCS_CHECK_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(normalized)}/o?maxResults=1&fields=kind`;
    const signal = options.signal
      ? AbortSignal.any([controller.signal, options.signal])
      : controller.signal;
    const res = await fetch(url, {method: 'GET', signal});
    if (res.status === 200) {
      const body = (await res.json().catch(() => null)) as {
        kind?: string;
      } | null;
      if (body?.kind === 'storage#objects') {
        return {bucket: normalized, status: 'public_list_enabled'};
      }
      return {
        bucket: normalized,
        status: 'unknown',
        error: 'unexpected response from storage.googleapis.com',
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {bucket: normalized, status: 'ok'};
    }
    if (res.status === 404) {
      return {
        bucket: normalized,
        status: 'unknown',
        error: `bucket gs://${normalized} was not found`,
      };
    }
    return {
      bucket: normalized,
      status: 'unknown',
      error: `HTTP ${res.status}`,
    };
  } catch (err: any) {
    return {
      bucket: normalized,
      status: 'unknown',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Checks all configured GCS buckets and returns a {@link StartupTaskResult}
 * warning if any bucket permits anonymous object listing and suggesting a
 * switch to `roles/storage.legacyObjectReader`.
 */
export async function checkGcsBucketsPermissions(
  buckets: Array<string | null | undefined>,
  options: {signal?: AbortSignal; timeoutMs?: number} = {}
): Promise<StartupTaskResult> {
  const normalized = normalizeGcsBucketNames(buckets);
  if (normalized.length === 0) {
    return {status: 'skipped', message: 'no GCS buckets configured'};
  }

  const results = await Promise.all(
    normalized.map((bucket) => checkGcsBucketPublicListing(bucket, options))
  );

  const publicListable = results.filter(
    (r) => r.status === 'public_list_enabled'
  );
  if (publicListable.length > 0) {
    const bucketList = publicListable.map((r) => `gs://${r.bucket}`).join(', ');
    const message =
      publicListable.length === 1
        ? `GCS bucket ${bucketList} allows public object listing.`
        : `GCS buckets allow public object listing: ${bucketList}.`;
    const details = [
      'Switch public bucket access from roles/storage.objectViewer to roles/storage.legacyObjectReader to prevent anyone from listing all objects in the bucket:',
      ...publicListable.flatMap((r) => [
        `  gcloud storage buckets add-iam-policy-binding gs://${r.bucket} --member=allUsers --role=roles/storage.legacyObjectReader`,
        `  gcloud storage buckets remove-iam-policy-binding gs://${r.bucket} --member=allUsers --role=roles/storage.objectViewer`,
      ]),
    ];
    return {
      status: 'warn',
      message,
      details,
      fixCommand: 'npx root-cms setup',
    };
  }

  const unknown = results.filter((r) => r.status === 'unknown');
  if (unknown.length > 0) {
    const first = unknown[0];
    return {
      status: 'skipped',
      message: first.error
        ? `could not verify GCS bucket gs://${first.bucket} (${first.error})`
        : `could not verify GCS bucket gs://${first.bucket}`,
    };
  }

  return {
    status: 'ok',
    message:
      normalized.length === 1
        ? `GCS bucket gs://${normalized[0]} does not allow public object listing`
        : `GCS buckets (${normalized.map((b) => `gs://${b}`).join(', ')}) do not allow public object listing`,
  };
}

/**
 * Stamps the project startup cache
 * (`node_modules/.cache/root/startup-tasks.json`) for the given GCS buckets so
 * subsequent startups skip probing them until the bucket configuration changes.
 */
export async function writeCachedGcsBucketPermissions(
  rootDir: string,
  buckets: Array<string | null | undefined>
): Promise<void> {
  const versionKey = getGcsBucketPermissionsVersionKey(buckets);
  if (!versionKey) {
    return;
  }
  try {
    const {writeStartupProjectCache} = await import('@blinkk/root/node');
    await writeStartupProjectCache(
      rootDir,
      GCS_BUCKET_PERMISSIONS_STARTUP_TASK_ID,
      {versionKey}
    );
  } catch {
    // Non-fatal if cache cannot be written.
  }
}
