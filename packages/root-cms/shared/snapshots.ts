/**
 * Shared types, constants, and validation helpers for CMS visual snapshots and
 * visual diffs. Safe to import from both `core/` and `ui/`.
 */

/** Supported device viewports for visual snapshots and visual diffs. */
export type SnapshotViewport = 'desktop' | 'tablet' | 'mobile';

/** Standard viewport dimensions (width and `100vh` reference height) in CSS px. */
export const SNAPSHOT_VIEWPORT_DIMENSIONS: Record<
  SnapshotViewport,
  {width: number; height: number}
> = {
  desktop: {width: 1440, height: 800},
  tablet: {width: 768, height: 1024},
  mobile: {width: 430, height: 932},
};

/** Maximum page height captured to avoid exceeding browser `<canvas>` limits. */
export const SNAPSHOT_MAX_CAPTURE_HEIGHT = 8000;

/** Dimensions of the top-cropped thumbnail shown in Version History tables. */
export const SNAPSHOT_THUMBNAIL_DIMENSIONS = {
  width: 320,
  height: 220,
};

/** Maximum snapshot upload payload size accepted by the server (10 MB). */
export const MAX_SNAPSHOT_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Response header stamped by `createRoute()` and `getPreviewDoc()` to indicate
 * which document version/mode was actually rendered for a preview request.
 */
export const PREVIEW_MODE_HEADER = 'x-root-cms-preview';

/** Documentation URL explaining staging, preview query parameters, and visual diffs. */
export const SNAPSHOTS_DOCS_URL =
  'https://rootjs.dev/docs/cms/staging-and-previews';

/** Pattern matching a valid content-addressed snapshot object key. */
export const SNAPSHOT_KEY_REGEX = /^[a-f0-9]{64}\.(webp|png)$/;

/** Pattern matching a valid Firestore version document ID or mode alias. */
export const SNAPSHOT_VERSION_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

/** Metadata for a single persisted snapshot image in the private GCS bucket. */
export interface SnapshotImageMeta {
  /** Content-addressed key served via `/cms/api/snapshots.image?key=...`. */
  key: string;
  /** Image width in pixels. */
  width: number;
  /** Image height in pixels. */
  height: number;
}

/** Visual snapshots stored on a Firestore `Version` document. */
export interface VersionSnapshots {
  /** Locale captured, e.g. `"en"`. */
  locale: string;
  /** Epoch milliseconds when the snapshots were captured. */
  capturedAt: number;
  /** Compact 320x220 top-of-page crop for Version History table rows. */
  thumbnail?: SnapshotImageMeta;
  /** Full-page (up to 8,000px) 1440px-wide desktop capture. */
  desktop?: SnapshotImageMeta;
  /** Full-page (up to 8,000px) 430px-wide mobile capture. */
  mobile?: SnapshotImageMeta;
}

/** Response returned by `POST /cms/api/snapshots.upload`. */
export interface SnapshotUploadResponse {
  success: boolean;
  key?: string;
  byteSize?: number;
  error?: string;
}

/** Returns whether `key` is a valid content-addressed snapshot filename. */
export function isValidSnapshotKey(key: unknown): key is string {
  return typeof key === 'string' && SNAPSHOT_KEY_REGEX.test(key);
}

/** Returns whether `versionId` is a safe Firestore version document ID. */
export function isValidVersionId(versionId: unknown): versionId is string {
  return (
    typeof versionId === 'string' && SNAPSHOT_VERSION_ID_REGEX.test(versionId)
  );
}

/** Builds the authenticated CMS API URL for fetching a persisted snapshot image. */
export function getSnapshotImageUrl(key: string): string {
  return `/cms/api/snapshots.image?key=${encodeURIComponent(key)}`;
}

/** Builds the expected `x-root-cms-preview` header value for a version target. */
export function formatPreviewModeHeader(
  target: 'draft' | 'published' | {versionId: string}
): string {
  if (typeof target === 'string') {
    return target;
  }
  return `version:${target.versionId}`;
}
