import {getDocPreviewPath} from '../documents/doc-urls.js';

/**
 * Splits a CMS doc ID (`collectionId/slug`) into its collection ID and slug.
 */
export function splitDocId(docId: string): {
  collectionId: string;
  slug: string;
} {
  const slashIndex = docId.indexOf('/');
  if (slashIndex <= 0 || slashIndex >= docId.length - 1) {
    return {collectionId: '', slug: ''};
  }
  return {
    collectionId: docId.slice(0, slashIndex),
    slug: docId.slice(slashIndex + 1),
  };
}

/**
 * Returns whether the given collection supports visual snapshots and diffs.
 * Requires `url` or `previewUrl` and `preview.snapshots !== false`.
 */
export function testCollectionSupportsSnapshots(collectionId: string): boolean {
  if (!collectionId || typeof window === 'undefined') {
    return false;
  }
  const col = window.__ROOT_CTX?.collections?.[collectionId];
  return Boolean(
    col && (col.previewUrl || col.url) && col.preview?.snapshots !== false
  );
}

/**
 * Returns whether persisted publish-time snapshots are enabled globally and for
 * the given collection.
 */
export function testPersistedSnapshotsEnabled(collectionId: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  return (
    Boolean(window.__ROOT_CTX?.snapshotsEnabled) &&
    testCollectionSupportsSnapshots(collectionId)
  );
}

/**
 * Builds the preview URL for a specific document version (`draft`, `published`,
 * or a stored version ID) with `?preview=true`.
 */
export function buildVersionPreviewUrl(options: {
  collectionId: string;
  slug: string;
  versionId: string | 'draft' | 'published';
  locale?: string;
}): string {
  const basePath = getDocPreviewPath({
    collectionId: options.collectionId,
    slug: options.slug,
    locale: options.locale,
  });
  if (!basePath) {
    return '';
  }
  const separator = basePath.includes('?') ? '&' : '?';
  if (options.versionId === 'draft') {
    return `${basePath}${separator}preview=true`;
  }
  if (options.versionId === 'published') {
    return `${basePath}${separator}preview=true&mode=published`;
  }
  return `${basePath}${separator}preview=true&version=${encodeURIComponent(
    String(options.versionId)
  )}`;
}
