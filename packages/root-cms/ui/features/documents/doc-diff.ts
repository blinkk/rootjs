import type * as schema from '../../../core/schema.js';
import {stableJsonStringify} from '../../utils/objects.js';
import {fetchCollectionSchema} from '../collections/collection.js';
import {type DocChange, diffDocFields} from './doc-changes.js';
import {
  type CMSDoc,
  cmsReadDocVersion,
  getDraftDocs,
  getPublishedDocs,
  unmarshalData,
} from './doc.js';

/** Locales assumed for a doc without `sys.locales`, matching the server. */
const DEFAULT_LOCALES = ['en'];

/**
 * How a document diff is displayed: schema-labeled field changes, side-by-side
 * visual screenshots, or raw JSON.
 */
export type DocDiffView = 'changes' | 'visual' | 'json';

/** Identifies a specific version of a document for comparison. */
export interface DocVersionId {
  /** Doc id, e.g. `Pages/foo`. */
  docId: string;
  /** Version to compare, e.g. `"1234"`, `"draft"`, or `"published"`. */
  versionId: string | 'draft' | 'published';
}

/** High-level change status for a compared document pair. */
export type DocDiffStatus =
  'added' | 'removed' | 'modified' | 'unchanged' | 'missing';

/** Human-readable status labels for document diffs. */
export const DOC_DIFF_STATUS_LABELS: Record<DocDiffStatus, string> = {
  added: 'New',
  removed: 'Deleted',
  modified: 'Modified',
  unchanged: 'No changes',
  missing: 'Not found',
};

/** Set-style diff of the `sys.locales` of two doc versions. */
export interface LocalesDiff {
  /** Locales present only in the right (newer) version. */
  added: string[];
  /** Locales present only in the left (older) version. */
  removed: string[];
  /** Locales present in both versions. */
  unchanged: string[];
}

/** Computed field, JSON, and locale differences for a single document pair. */
export interface ComputedDocDiff {
  docId: string;
  /** Optional right-hand doc ID when comparing two different documents. */
  rightDocId?: string;
  /**
   * `added` if the doc didn't exist before, `removed` if it doesn't exist
   * after, `unchanged` if the versions are identical, and `missing` if the doc
   * doesn't exist in either version.
   */
  status: DocDiffStatus;
  before: CMSDoc | null;
  after: CMSDoc | null;
  /** Canonical serialized JSON of `before.fields` for raw JSON diffing. */
  beforeJson: string;
  /** Canonical serialized JSON of `after.fields` for raw JSON diffing. */
  afterJson: string;
  /** Field changes labeled using the collection schema. */
  changes: DocChange[];
  /** Locales added or removed, or `null` if unchanged. */
  locales: LocalesDiff | null;
  /**
   * Whether the fields differ. A doc can have field differences but no
   * `changes` when only hidden data changed (e.g. editor metadata).
   */
  fieldsChanged: boolean;
}

interface DocWithSys {
  sys?: {locales?: string[]};
}

/**
 * Diffs the `sys.locales` of two doc versions, ignoring order. Returns `null`
 * when the locales are the same. A missing doc is treated as having no
 * locales.
 */
export function diffDocLocales(
  left: DocWithSys | null,
  right: DocWithSys | null
): LocalesDiff | null {
  const leftLocales = new Set(getLocales(left));
  const rightLocales = new Set(getLocales(right));
  const added = [...rightLocales].filter((l) => !leftLocales.has(l)).sort();
  const removed = [...leftLocales].filter((l) => !rightLocales.has(l)).sort();
  if (added.length === 0 && removed.length === 0) {
    return null;
  }
  const unchanged = [...leftLocales].filter((l) => rightLocales.has(l)).sort();
  return {added, removed, unchanged};
}

function getLocales(doc: DocWithSys | null): string[] {
  if (!doc) {
    return [];
  }
  return doc.sys?.locales || DEFAULT_LOCALES;
}

function cleanDocFields(doc: CMSDoc | null) {
  return unmarshalData(doc?.fields || {}, {removeArrayKey: true});
}

/**
 * Computes the status, field changes, JSON strings, and locale diff between
 * two versions of a document.
 */
export function computeDocDiff(
  docId: string,
  before: CMSDoc | null,
  after: CMSDoc | null,
  collection: schema.Collection | null,
  options?: {rightDocId?: string}
): ComputedDocDiff {
  const beforeJson = stableJsonStringify(cleanDocFields(before));
  const afterJson = stableJsonStringify(cleanDocFields(after));
  const fieldsChanged = beforeJson !== afterJson;
  const locales = before && after ? diffDocLocales(before, after) : null;
  const changes = fieldsChanged
    ? diffDocFields(collection, before?.fields, after?.fields)
    : [];

  let status: DocDiffStatus;
  if (!before && !after) {
    status = 'missing';
  } else if (!before) {
    status = 'added';
  } else if (!after) {
    status = 'removed';
  } else if (fieldsChanged || locales) {
    status = 'modified';
  } else {
    status = 'unchanged';
  }

  return {
    docId,
    rightDocId:
      options?.rightDocId && options.rightDocId !== docId
        ? options.rightDocId
        : undefined,
    status,
    before,
    after,
    beforeJson,
    afterJson,
    changes,
    locales,
    fieldsChanged,
  };
}

/**
 * Fetches and deduplicates collection schemas for a list of doc IDs. Without a
 * schema, diffs still succeed and label fields by their raw keys.
 */
export async function loadDocCollectionSchemas(
  docIds: string[]
): Promise<Record<string, schema.Collection>> {
  const collectionIds = Array.from(
    new Set(docIds.map((docId) => docId.split('/')[0]).filter(Boolean))
  );
  const collections: Record<string, schema.Collection> = {};
  await Promise.all(
    collectionIds.map(async (collectionId) => {
      try {
        collections[collectionId] = await fetchCollectionSchema(collectionId);
      } catch (err) {
        console.warn(`failed to load schema for ${collectionId}`, err);
      }
    })
  );
  return collections;
}

/**
 * Loads two document versions (or uses preloaded docs) and computes their diff.
 */
export async function loadDocPairDiff(
  left: DocVersionId,
  right: DocVersionId,
  preloadedDocs?: {left: CMSDoc | null; right: CMSDoc | null}
): Promise<ComputedDocDiff> {
  const leftCollectionId = left.docId.split('/')[0];
  const rightCollectionId = right.docId.split('/')[0];
  const sameCollection =
    Boolean(leftCollectionId) && leftCollectionId === rightCollectionId;

  const [[leftDoc, rightDoc], collections] = await Promise.all([
    preloadedDocs
      ? Promise.resolve([preloadedDocs.left, preloadedDocs.right] as const)
      : Promise.all([
          cmsReadDocVersion(left.docId, left.versionId),
          cmsReadDocVersion(right.docId, right.versionId),
        ]),
    sameCollection
      ? loadDocCollectionSchemas([right.docId])
      : Promise.resolve({} as Record<string, schema.Collection>),
  ]);

  const collection = sameCollection
    ? collections[rightCollectionId] || null
    : null;

  return computeDocDiff(left.docId, leftDoc, rightDoc, collection, {
    rightDocId: right.docId,
  });
}

/**
 * Loads the published and draft versions of one or more documents in parallel
 * and computes each document's diff.
 */
export async function loadPublishedToDraftDiffs(
  docIds: string[]
): Promise<ComputedDocDiff[]> {
  const uniqueDocIds = Array.from(
    new Set(docIds.map((id) => id.trim()).filter(Boolean))
  );
  if (uniqueDocIds.length === 0) {
    return [];
  }
  const [publishedDocs, draftDocs, collections] = await Promise.all([
    getPublishedDocs(uniqueDocIds),
    getDraftDocs(uniqueDocIds),
    loadDocCollectionSchemas(uniqueDocIds),
  ]);
  return uniqueDocIds.map((docId) => {
    const collectionId = docId.split('/')[0];
    return computeDocDiff(
      docId,
      publishedDocs[docId] || null,
      draftDocs[docId] || null,
      collections[collectionId] || null
    );
  });
}

/** Formats a `docId@versionId` query parameter while keeping `/` and `@` readable. */
export function toCompareUrlParam(
  docId: string,
  versionId: string | 'draft' | 'published'
): string {
  return encodeURIComponent(`${docId}@${versionId}`)
    .replaceAll('%2F', '/')
    .replaceAll('%40', '@');
}

/**
 * Builds a `/cms/compare` URL for either a single `(left, right)` version pair
 * or one or more published-to-draft `docIds`.
 */
export function buildCompareUrl(
  options: (
    | {left: DocVersionId; right: DocVersionId; docIds?: undefined}
    | {docIds: string[]; left?: undefined; right?: undefined}
  ) & {view?: DocDiffView}
): string {
  const viewSuffix = options.view ? `&view=${options.view}` : '';
  if (options.docIds) {
    const ids = Array.from(
      new Set(options.docIds.map((id) => id.trim()).filter(Boolean))
    );
    if (ids.length === 1) {
      const docId = ids[0];
      return `/cms/compare?left=${toCompareUrlParam(
        docId,
        'published'
      )}&right=${toCompareUrlParam(docId, 'draft')}${viewSuffix}`;
    }
    const docsParam = ids
      .map((id) => encodeURIComponent(id).replaceAll('%2F', '/'))
      .join(',');
    return `/cms/compare?docs=${docsParam}${viewSuffix}`;
  }
  return `/cms/compare?left=${toCompareUrlParam(
    options.left.docId,
    options.left.versionId
  )}&right=${toCompareUrlParam(
    options.right.docId,
    options.right.versionId
  )}${viewSuffix}`;
}
