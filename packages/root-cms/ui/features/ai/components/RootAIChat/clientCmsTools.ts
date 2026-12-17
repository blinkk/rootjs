/**
 * Browser-side backend for the Root AI read tools.
 *
 * The `/cms/ai` chat now runs `streamText` directly in the browser, so the
 * read tools' `execute` blocks run client-side too. This module implements the
 * `CmsToolReadBackend` interface from `core/ai-tools.ts` using the Firebase web
 * SDK (reusing the read helpers in `ui/utils/doc.ts`) and reads collection
 * metadata/schemas from the CMS UI context.
 *
 * Write tools stay schema-only — they surface to `useChat`'s `onToolCall`
 * handler so the user can approve diffs before they're applied (see
 * `cmsToolHandlers.ts`).
 */
import type {ToolSet} from 'ai';
import {
  collection as fbCollection,
  getDocs,
  limit as fbLimit,
  query,
} from 'firebase/firestore';
import {
  createCmsTools,
  createReadOnlyCmsTools,
  getReleaseStatus,
  simplifySchema,
  type CmsToolDoc,
  type CmsToolReadBackend,
  type CmsToolRelease,
} from '../../../../../core/ai-tools.js';
import {fetchCollectionSchema} from '../../../collections/collection.js';
import {
  CMSDoc,
  cmsListVersions,
  cmsReadDocVersion,
  parseDocId,
  unmarshalData,
} from '../../../documents/doc.js';
import {
  getReleaseDiff,
  serializeReleaseDiffForModel,
} from '../../../releases/release-diff.js';
import {
  Release,
  getRelease as cmsGetRelease,
  listReleases as cmsListReleases,
} from '../../../releases/release.js';

/** Options for {@link createClientCmsToolBackend}. */
export interface ClientCmsToolBackendOptions {
  /**
   * Strips `@<field>` per-locale translation metadata maps from `doc_get` so
   * UX prototyping turns on multi-locale sites only send default-locale copy.
   */
  stripLocalizedMetadata?: boolean;
}

/** Recursively strips `@<field>` localization metadata keys from unmarshalled data. */
function stripAtMetadataKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripAtMetadataKeys(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.startsWith('@')) {
        continue;
      }
      out[k] = stripAtMetadataKeys(v);
    }
    return out;
  }
  return value;
}

/** Shapes a raw Firestore CMS doc into the model-ready tool doc. */
function shapeDoc(
  docId: string,
  raw: CMSDoc,
  options?: ClientCmsToolBackendOptions
): CmsToolDoc {
  const {collection, slug} = parseDocId(docId);
  const unmarshalledFields = unmarshalData((raw as any).fields || {});
  return {
    id: (raw as any).id || docId,
    collection: (raw as any).collection || collection,
    slug: (raw as any).slug || slug,
    sys: unmarshalData((raw as any).sys || {}),
    fields: options?.stripLocalizedMetadata
      ? (stripAtMetadataKeys(unmarshalledFields) as Record<string, unknown>)
      : unmarshalledFields,
  };
}

/** Converts a Firestore Timestamp-ish value to epoch millis, if present. */
function toMillis(value: any): number | undefined {
  if (value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return undefined;
}

/** Shapes a raw Firestore release into the model-ready tool release. */
export function shapeRelease(release: Release): CmsToolRelease {
  return {
    id: release.id,
    description: release.description || undefined,
    docIds: release.docIds || [],
    dataSourceIds: release.dataSourceIds || [],
    status: getReleaseStatus(release),
    createdAt: toMillis(release.createdAt),
    createdBy: release.createdBy || undefined,
    scheduledAt: toMillis(release.scheduledAt),
    scheduledBy: release.scheduledBy || undefined,
    publishedAt: toMillis(release.publishedAt),
    publishedBy: release.publishedBy || undefined,
    archivedAt: toMillis(release.archivedAt),
    archivedBy: release.archivedBy || undefined,
  };
}

/**
 * Builds a `CmsToolReadBackend` backed by the Firebase web SDK and the CMS UI
 * context (`window.__ROOT_CTX`).
 */
export function createClientCmsToolBackend(
  options?: ClientCmsToolBackendOptions
): CmsToolReadBackend {
  return {
    async listCollections() {
      const collections = window.__ROOT_CTX.collections || {};
      return Object.entries(collections).map(([id, meta]: [string, any]) => ({
        id,
        name: meta?.name,
        description: meta?.description,
      }));
    },

    async listDocs(collectionId, {mode, limit}) {
      const db = window.firebase.db;
      const projectId = window.__ROOT_CTX.rootConfig.projectId;
      const modeCollection = mode === 'published' ? 'Published' : 'Drafts';
      const colRef = fbCollection(
        db,
        'Projects',
        projectId,
        'Collections',
        collectionId,
        modeCollection
      );
      const snap = await getDocs(query(colRef, fbLimit(limit)));
      return snap.docs.map((d) => {
        const data = d.data() as any;
        return {
          id: `${collectionId}/${d.id}`,
          slug: d.id,
          sys: unmarshalData(data.sys || {}),
        };
      });
    },

    async getDoc(docId, {mode}) {
      const raw = await cmsReadDocVersion(docId, mode);
      return raw ? shapeDoc(docId, raw, options) : null;
    },

    async getDocVersion(docId, versionId) {
      const raw = await cmsReadDocVersion(docId, versionId);
      return raw ? shapeDoc(docId, raw, options) : null;
    },

    async listVersions(docId, {limit}) {
      const {versions} = await cmsListVersions(docId, {limit});
      return versions.map((v: any) => ({
        versionId: v._versionId,
        sys: unmarshalData(v.sys || {}),
        tags: v.tags || [],
        publishMessage: v.publishMessage,
      }));
    },

    async getSchemaFields(collectionId) {
      try {
        return simplifySchema(await fetchCollectionSchema(collectionId));
      } catch (err) {
        console.error(`failed to load schema for ${collectionId}:`, err);
        return null;
      }
    },

    async listReleases({limit}) {
      const releases = await cmsListReleases();
      return releases.slice(0, limit).map(shapeRelease);
    },

    async getRelease(releaseId) {
      const release = await cmsGetRelease(releaseId);
      return release ? shapeRelease(release) : null;
    },

    async getReleaseDiff(releaseId) {
      const release = await cmsGetRelease(releaseId);
      if (!release) {
        return null;
      }
      return serializeReleaseDiffForModel(await getReleaseDiff(release));
    },
  };
}

/** Full CMS tool set (read tools run client-side; write tools schema-only). */
export function createClientCmsTools(): ToolSet {
  return createCmsTools(createClientCmsToolBackend());
}

/** Read-only CMS tool set (used by the "Edit with AI" diff-viewer and prototype flows). */
export function createReadOnlyClientCmsTools(
  options?: ClientCmsToolBackendOptions
): ToolSet {
  return createReadOnlyCmsTools(createClientCmsToolBackend(options));
}
