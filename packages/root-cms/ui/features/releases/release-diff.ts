/**
 * Release diffs.
 *
 * Computes the content changes made by the docs in a release. For a release
 * that hasn't been published yet, each doc's published version is compared to
 * its draft (i.e. what publishing the release would change). For a published
 * release, each doc's pre-release state (from the release's rollback
 * snapshots) is compared to its current published version (i.e. what the
 * release changed).
 */

import {getReleaseRollbackSnapshotKey} from '../../../shared/release-rollback.js';
import {isObject} from '../../utils/objects.js';
import {
  type DocChange,
  richTextToPlainText,
  testTimestamp,
  toMillis,
} from '../documents/doc-changes.js';
import {
  type ComputedDocDiff,
  type DocDiffStatus,
  computeDocDiff,
  loadDocCollectionSchemas,
} from '../documents/doc-diff.js';
import {
  type CMSDoc,
  getDraftDocs,
  getPublishedDocs,
  unmarshalData,
} from '../documents/doc.js';
import {listReleaseRollbackSnapshots} from './release-rollback.js';
import type {Release} from './release.js';

/**
 * `pending` compares the published docs to the drafts. `released` compares
 * the pre-release snapshots to the published docs.
 */
export type ReleaseDiffMode = 'pending' | 'released';

export type ReleaseDocDiffStatus = DocDiffStatus;

/** The changes to a single doc in a release. */
export type ReleaseDocDiff = ComputedDocDiff;

/** The changes to every doc in a release. */
export interface ReleaseDiff {
  releaseId: string;
  mode: ReleaseDiffMode;
  docs: ReleaseDocDiff[];
}

/** Returns the diff mode used for a release. */
export function getReleaseDiffMode(release: Release): ReleaseDiffMode {
  return release.publishedAt ? 'released' : 'pending';
}

/** Returns labels for the before and after versions of a release diff. */
export function getReleaseDiffLabels(mode: ReleaseDiffMode): {
  before: string;
  after: string;
} {
  if (mode === 'released') {
    return {before: 'before release', after: 'published'};
  }
  return {before: 'published', after: 'draft'};
}

/**
 * Loads the before and after versions of every doc in a release and diffs
 * them.
 *
 * ```ts
 * const diff = await getReleaseDiff(release);
 * diff.docs.filter((doc) => doc.status !== 'unchanged');
 * ```
 */
export async function getReleaseDiff(release: Release): Promise<ReleaseDiff> {
  const docIds = release.docIds || [];
  const mode = getReleaseDiffMode(release);
  const [versions, collections] = await Promise.all([
    loadDocVersions(release, mode, docIds),
    loadDocCollectionSchemas(docIds),
  ]);
  const docs = docIds.map((docId) => {
    const {before, after} = versions[docId];
    const collectionId = docId.split('/')[0];
    return computeDocDiff(
      docId,
      before,
      after,
      collections[collectionId] || null
    );
  });
  return {releaseId: release.id, mode, docs};
}

async function loadDocVersions(
  release: Release,
  mode: ReleaseDiffMode,
  docIds: string[]
): Promise<Record<string, {before: CMSDoc | null; after: CMSDoc | null}>> {
  const versions: Record<
    string,
    {before: CMSDoc | null; after: CMSDoc | null}
  > = {};
  if (docIds.length === 0) {
    return versions;
  }
  if (mode === 'released') {
    const [snapshots, publishedDocs] = await Promise.all([
      listReleaseRollbackSnapshots(release.id),
      getPublishedDocs(docIds),
    ]);
    for (const docId of docIds) {
      const snapshot = snapshots[getReleaseRollbackSnapshotKey('doc', docId)];
      const after = publishedDocs[docId] || null;
      // Without a snapshot (e.g. the release was published before rollbacks
      // were supported), the pre-release state is unknown, so the doc is
      // compared to itself.
      const before = snapshot ? (snapshot.previous as CMSDoc | null) : after;
      versions[docId] = {before, after};
    }
    return versions;
  }
  const [publishedDocs, draftDocs] = await Promise.all([
    getPublishedDocs(docIds),
    getDraftDocs(docIds),
  ]);
  for (const docId of docIds) {
    versions[docId] = {
      before: publishedDocs[docId] || null,
      after: draftDocs[docId] || null,
    };
  }
  return versions;
}

/** Max length of a string value sent to the AI model. */
const MAX_MODEL_STRING_LENGTH = 2000;

/**
 * Shapes a release diff for the Root AI model: values are converted to plain
 * JSON (rich text to plain text, timestamps to ISO strings) and long values
 * are truncated.
 */
export function serializeReleaseDiffForModel(diff: ReleaseDiff) {
  const labels = getReleaseDiffLabels(diff.mode);
  return {
    releaseId: diff.releaseId,
    comparison: `${labels.before} -> ${labels.after}`,
    docs: diff.docs.map((doc) => ({
      docId: doc.docId,
      status: doc.status,
      before: serializeSys(doc.before),
      after: serializeSys(doc.after),
      localesAdded: doc.locales?.added,
      localesRemoved: doc.locales?.removed,
      changes: doc.changes.map(serializeChange),
      hiddenDataChanged:
        doc.fieldsChanged && doc.changes.length === 0 ? true : undefined,
    })),
  };
}

function serializeSys(doc: CMSDoc | null) {
  const sys: any = doc?.sys;
  if (!sys) {
    return null;
  }
  return {
    modifiedAt: toIsoString(sys.modifiedAt),
    modifiedBy: sys.modifiedBy,
    publishedAt: toIsoString(sys.publishedAt),
    publishedBy: sys.publishedBy,
  };
}

function serializeChange(change: DocChange): Record<string, any> {
  const result: Record<string, any> = {
    type: change.type,
    path: change.path.join(' > ') || change.deepKey,
  };
  if (change.before !== undefined) {
    result.before = toModelValue(change.before);
  }
  if (change.after !== undefined) {
    result.after = toModelValue(change.after);
  }
  if (change.children && change.children.length > 0) {
    result.children = change.children.map(serializeChange);
  }
  return result;
}

function toModelValue(value: any): any {
  if (testTimestamp(value)) {
    return toIsoString(value);
  }
  if (isObject(value) && Array.isArray(value.blocks)) {
    return truncate(richTextToPlainText(value));
  }
  if (typeof value === 'string') {
    return truncate(value);
  }
  if (Array.isArray(value)) {
    return value.map(toModelValue);
  }
  if (isObject(value)) {
    const data = unmarshalData(value, {removeArrayKey: true});
    const json = JSON.stringify(data);
    return json.length > MAX_MODEL_STRING_LENGTH ? truncate(json) : data;
  }
  return value;
}

function toIsoString(value: any): string | undefined {
  if (!value || !testTimestamp(value)) {
    return undefined;
  }
  return new Date(toMillis(value)).toISOString();
}

function truncate(str: string): string {
  if (str.length <= MAX_MODEL_STRING_LENGTH) {
    return str;
  }
  return `${str.slice(0, MAX_MODEL_STRING_LENGTH)}… [truncated]`;
}
