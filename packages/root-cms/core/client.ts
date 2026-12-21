import {execFile} from 'node:child_process';
import crypto from 'node:crypto';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {type Plugin, type RootConfig} from '@blinkk/root';
import {App} from 'firebase-admin/app';
import {
  DocumentReference,
  FieldValue,
  Firestore,
  Query,
  Timestamp,
  WriteBatch,
} from 'firebase-admin/firestore';
import {GoogleAuth} from 'google-auth-library';
import {
  extractAssetIds,
  type AssetSyncResult,
  type UploadedFile,
} from '../shared/assets.js';
import {
  GsheetDataFormat,
  marshalDataSourceData,
  unmarshalDataSourceData,
} from '../shared/data-source.js';
import {type ErrorReport} from '../shared/error-reports.js';
import {resolveLocaleFallbacks} from '../shared/locale-fallbacks.js';
import {
  generateArrayKey,
  isArrayObject,
  repairStoredArrayObject,
  repairStoredArrayObjectsDeep,
  repairStoredFields,
  testValidArrayKey,
} from '../shared/marshal.js';
import {verifyPassword, type PasswordHash} from '../shared/password.js';

export type {
  AssetFieldValue,
  AssetSyncResult,
  UploadedFile,
} from '../shared/assets.js';
export {
  resolveLocaleFallbacks,
  type LocaleFallbacksI18nConfig,
} from '../shared/locale-fallbacks.js';
export {
  hashPassword,
  isPasswordHash,
  verifyPassword,
  type HashPasswordOptions,
  type PasswordHash,
  type PasswordHashAlgorithm,
} from '../shared/password.js';
export {
  clearReadCaches,
  ReadCache,
  type ReadCacheOptions,
  type ReadCacheReadOptions,
  type ReadCacheStore,
  type ReadCacheStoreEntry,
  type ReadCacheTtl,
  type ReadCacheType,
} from './read-cache.js';
export {
  FileSystemReadCacheStore,
  type FileSystemReadCacheStoreOptions,
} from './read-cache-fs-store.js';
import {toDocEditOperations, type Proposal} from '../shared/proposal.js';
import {normalizeSlug} from '../shared/slug.js';
import {isValidVersionId} from '../shared/snapshots.js';
import {hashStr} from '../shared/strings.js';
import {AssetLibrary} from './assets.js';
import {AdminBatchTarget, AdminBatchWriter} from './batch.js';
import {isCronDue} from './cron-schedule.js';
import type {
  DependencyGraph,
  DependencyGraphBatchOp,
  DependencyGraphService,
} from './dependency-graph.js';
import {applyDocEdits, type DocEditOperation} from './doc-edits.js';
import {
  marshalFieldsForStorage,
  prepareFieldsForWrite,
} from './doc-normalize.js';
import {
  formatErrorLogLine,
  isAlreadyExistsError,
  toErrorReport,
} from './error-logs.js';
import {CMSPlugin} from './plugin.js';
import {
  clearReadCaches,
  type ReadCache,
  type ReadCacheType,
} from './read-cache.js';
import {ReleaseRollbackRecorder} from './release-rollback.js';
import {Collection} from './schema.js';
import {
  TranslationsLocaleDoc,
  TranslationsLocaleDocWithRef,
  TranslationsManager,
  buildTranslationsDbPath,
  buildTranslationsLocaleDocDbPath,
  chunkArray,
} from './translations-manager.js';
import {setValueAtPath} from './values.js';

/**
 * Maximum number of bytes allowed in a Firestore document id. Slugs are used
 * as document ids, so a slug exceeding this limit cannot exist in the database.
 * See https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields
 */
const FIRESTORE_DOC_ID_MAX_BYTES = 1500;

/**
 * Base URL of the default hosted Root.js services backend
 * (`apps/root-services`), which provides the email service used by
 * `sendEmail()`.
 */
const DEFAULT_EMAIL_SERVICE_URL = 'https://services.rootjs.dev';

/** Max time to wait for the email service to process the email queue. */
const EMAIL_SERVICE_TIMEOUT_MS = 60 * 1000;

/** OAuth scope required to read Google Sheets via the Sheets API v4. */
const GSHEETS_READONLY_SCOPE =
  'https://www.googleapis.com/auth/spreadsheets.readonly';

/** OAuth scope required for Google Cloud Platform APIs. */
const CLOUD_PLATFORM_SCOPE = 'https://www.googleapis.com/auth/cloud-platform';

/**
 * Recommended `gcloud` command for authenticating local Application Default
 * Credentials with both Google Cloud and Google Sheets read access.
 */
export const GCLOUD_GSHEET_LOGIN_COMMAND =
  'gcloud auth application-default login --scopes="https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/spreadsheets.readonly"';

/** Timeout in milliseconds when invoking the `gcloud` CLI for auth fallback. */
const GCLOUD_CLI_TIMEOUT_MS = 10 * 1000;

/** Resolved Google Cloud credentials used to fetch a Google Sheet. */
export interface GsheetAuthInfo {
  /** OAuth2 access token. */
  accessToken: string;
  /** Email of the authenticated gcloud user or service account, if known. */
  accountEmail?: string;
  /** Primary GCP project id for the `x-goog-user-project` quota header. */
  quotaProjectId?: string;
  /** Fallback GCP project id if the primary quota project is rejected. */
  fallbackQuotaProjectId?: string;
  /** Whether the credential belongs to an end user rather than a service account. */
  isUserCredential: boolean;
  /** Where the credential was obtained from. */
  source: 'adc' | 'gcloud' | 'app-credential';
}

/** Error recorded when a scheduled publish fails for a doc or release. */
export interface ScheduledPublishError {
  /** Human-readable reason why the scheduled publish failed. */
  message: string;
  /** Timestamp of when the failure was recorded. */
  failedAt: Timestamp;
}

export interface Doc<Fields = any> {
  /** The id of the doc, e.g. "Pages/foo-bar". */
  id: string;
  /** The collection id of the doc, e.g. "Pages". */
  collection: string;
  /** The slug of the doc, e.g. "foo-bar". */
  slug: string;
  sys: {
    createdAt: number;
    createdBy: string;
    modifiedAt: number;
    modifiedBy: string;
    firstPublishedAt?: number;
    firstPublishedBy?: string;
    publishedAt?: number;
    publishedBy?: string;
    publishingLocked: {
      lockedAt: string;
      lockedBy: string;
      reason: string;
      until?: Timestamp;
    };
    locales?: string[];
    /**
     * Reverse index of asset library ids embedded in the doc's fields,
     * (re)computed whenever the doc draft is saved in the CMS UI or written
     * through the client (see `setRawDoc()`).
     */
    assets?: string[];
    /**
     * Fractional-index string defining the doc's custom order within the
     * collection. See the `customSorting` collection option.
     */
    sortKey?: string;
    /** Set when the doc is scheduled to be published in the future. */
    scheduledAt?: Timestamp;
    scheduledBy?: string;
    /** Set when a scheduled publish attempt for this doc fails. */
    scheduledPublishError?: ScheduledPublishError;
    /** Set when the doc is archived. Archived docs can't be published. */
    archivedAt?: Timestamp;
    archivedBy?: string;
  };
  fields: Fields;
}

export type DocMode = 'draft' | 'published';

export type UserRole = 'ADMIN' | 'EDITOR' | 'CONTRIBUTOR' | 'VIEWER';

export type HttpMethod = 'GET' | 'POST';

export type CronUnit = 'minutes' | 'hours' | 'days';

/**
 * Data source sync schedule type.
 *
 * - `interval`: sync every N minutes/hours/days (uses `interval` + `unit`).
 * - `daily` / `weekly` / `custom`: sync on a specific cron schedule (uses
 *   `expression` + `timezone`). `daily` and `weekly` are UI presets that are
 *   stored as standard cron expressions; `custom` allows an arbitrary
 *   expression.
 */
export type CronScheduleType = 'interval' | 'daily' | 'weekly' | 'custom';

export interface DataSourceCron {
  enabled: boolean;
  /**
   * Scheduling mode. Defaults to `interval` when unset (for backwards
   * compatibility with data sources created before specific schedules were
   * supported).
   */
  schedule?: CronScheduleType;
  /** Interval value, used when `schedule` is `interval`. */
  interval?: number;
  /** Interval unit, used when `schedule` is `interval`. */
  unit?: CronUnit;
  /**
   * Standard 5-field cron expression, used when `schedule` is `daily`,
   * `weekly`, or `custom`, e.g. `0 19 * * *` for "every day at 7pm".
   */
  expression?: string;
  /**
   * IANA timezone used to evaluate `expression`, e.g. `America/New_York`.
   * Defaults to UTC when unset.
   */
  timezone?: string;
  autoPublish?: boolean;
}

export type {
  DataSourceGridRow,
  GsheetDataFormat,
} from '../shared/data-source.js';

export interface DataSource {
  id: string;
  description?: string;
  type: 'http' | 'gsheet';
  url: string;
  /**
   * Currently only used by gsheet. `map` returns the sheet as an array of
   * objects keyed by the header row, `grid` returns the sheet as an array of
   * arrays of strings (including the header row).
   */
  dataFormat?: GsheetDataFormat;
  /**
   * Options for HTTP requests.
   */
  httpOptions?: {
    method: HttpMethod;
    headers?: Record<string, string>;
    body?: string;
  };
  cron?: DataSourceCron;
  createdAt: Timestamp;
  createdBy: string;
  syncedAt?: Timestamp;
  syncedBy?: string;
  publishedAt?: Timestamp;
  publishedBy?: string;
  archivedAt?: Timestamp;
  archivedBy?: string;
}

export interface DataSourceData<T = any> {
  dataSource: DataSource;
  data: T;
  /** Optional list of column headers (for gsheet sources). */
  headers?: string[];
}

export type DataSourceMode = 'draft' | 'published';

export interface GetDocOptions {
  /** Mode, either "draft" or "published". */
  mode: DocMode;
}

export interface SetDocOptions {
  /** Mode, either "draft" or "published". */
  mode: DocMode;
  /**
   * Whether to auto-repair malformed array fields (e.g. plain arrays or
   * `_array` objects with non-autogenerated or mismatched keys). Defaults to
   * `true`.
   */
  repairArrays?: boolean;
}

export interface SaveDraftOptions {
  /**
   * Locales to enable.
   */
  locales?: string[];

  /**
   * Email of user modifying the doc. If blank, defaults to the client's `user`.
   */
  modifiedBy?: string;

  /**
   * Whether to normalize `fieldsData` and validate it against the collection
   * schema before saving, using the same checks as Root AI and proposals.
   * Repairable values are converted to their stored shape (e.g. a numeric
   * datetime to a `Timestamp`), and an error listing the problems is thrown if
   * the data is invalid. Problems the current draft already has don't count.
   *
   * Defaults to `true`. By default a collection without an available schema is
   * saved with a warning, while passing `true` explicitly throws an error. Set
   * to `false` to save the data as-is.
   */
  validate?: boolean;
}

export interface UpdateDraftOptions {
  /**
   * Email of user modifying the doc. If blank, defaults to the client's `user`.
   */
  modifiedBy?: string;

  /**
   * Whether to normalize and validate the doc. Defaults to `true`. See
   * `SaveDraftOptions.validate`.
   */
  validate?: boolean;
}

export interface ListDocsOptions {
  mode: DocMode;
  offset?: number;
  limit?: number;
  /**
   * DB field path to order results by, e.g. `sys.createdAt`. Defaults to
   * `slug`. The default is skipped when a `query` fn is provided, since the
   * query fn may supply its own ordering.
   */
  orderBy?: string;
  orderByDirection?: 'asc' | 'desc';
  query?: (query: Query) => Query;
  /**
   * Whether to fetch the "raw" version of the doc (for use in conjunction with
   * `setRawDoc()`).
   */
  raw?: boolean;
}

/** Options for `RootCMSClient.listDocSlugs()`. */
export interface ListDocSlugsOptions {
  /** Mode, either "draft" or "published". */
  mode: DocMode;
}

export interface GetCountOptions {
  mode: DocMode;
  query?: (query: Query) => Query;
}

export interface Translation {
  [locale: string]: string;
  source: string;
}

export interface TranslationsMap {
  [hash: string]: Translation;
}

export interface LocaleTranslations {
  [source: string]: string;
}

export interface LoadTranslationsOptions {
  tags?: string[];
}

export interface Release {
  id: string;
  description?: string;
  docIds?: string[];
  dataSourceIds?: string[];
  createdAt?: Timestamp;
  createdBy?: string;
  scheduledAt?: Timestamp;
  scheduledBy?: string;
  /** Set when a scheduled publish attempt for this release fails. */
  scheduledPublishError?: ScheduledPublishError;
  publishedAt?: Timestamp;
  publishedBy?: string;
  /**
   * Set when a published release is rolled back. A rolled back release is no
   * longer published, so it can be edited and re-published.
   */
  rolledBackAt?: Timestamp;
  rolledBackBy?: string;
  archivedAt?: Timestamp;
  archivedBy?: string;
}

export interface Action<T = any> {
  /**
   * The name of the action.
   */
  action: string;
  /**
   * Describes the action in the CMS's recent actions. See `logAction()`.
   */
  label?: string;
  /**
   * The user's email that performed the action (or "system").
   */
  by?: string;
  /**
   * Timestamp when the action occurred.
   */
  timestamp: Timestamp;
  /**
   * Metadata for the action.
   */
  metadata?: T;
  /**
   * Optional list of quick links to display in the UI.
   */
  links?: {label: string; url: string; target?: string}[];
}

export interface ListActionsOptions {
  /**
   * Filter by a specific action. Defaults to all actions.
   */
  action?: string;
  /**
   * Filter by a specific user. Defaults to all users.
   */
  by?: string;
  /**
   * Max number of actions to return. Defaults to 100.
   */
  limit?: number;
}

/**
 * Options for `RootCMSClient.sendEmail()`.
 *
 * Emails are queued in the `Projects/${projectId}/Emails` collection in
 * firestore and delivered by the Root.js email service (`apps/root-services`),
 * which sends pending emails using the App Engine Mail API.
 */
export interface SendEmailOptions {
  /** Recipient email address(es). */
  to: string | string[];
  /**
   * Sender email address. The sender must be authorized to send email via the
   * App Engine Mail API, e.g. `noreply@<gcp-project-id>.appspotmail.com`.
   * Defaults to `noreply@<gcp-project-id>.appspotmail.com`.
   */
  from?: string;
  /** Subject line. */
  subject: string;
  /**
   * Plain-text body. When omitted, a plain-text body is derived from
   * `htmlBody`.
   */
  body?: string;
  /** Optional HTML body. */
  htmlBody?: string;
  /**
   * Optional expiration date. If the email is still unsent when the email
   * service processes the queue after this date (e.g. the service was down),
   * the email is marked as expired and skipped instead of being delivered
   * late.
   */
  expiresAt?: Date;
  /**
   * Email service used to trigger delivery immediately after the email is
   * queued. Setting this to `true` uses the default hosted service at
   * https://services.rootjs.dev. Set to a base URL to use a self-hosted
   * deployment of the service (`apps/root-services`). When unset, the email
   * remains queued until the email service's cron next processes the queue.
   */
  emailService?: string | boolean;
}

/**
 * An entry in the CMS asset library, stored at
 * `Projects/${projectId}/Assets/${assetId}`. Files and folders live in the
 * same collection and are organized by their `parent` folder path.
 */
export interface Asset {
  /** Unique id of the asset within the project. */
  id: string;
  type: 'file' | 'folder';
  /** Parent folder path, e.g. `''` (root) or `'marketing/q1'`. */
  parent: string;
  /** Display name, e.g. `hero.png` for files or `q1` for folders. */
  name: string;
  /** The uploaded file data (same shape stored in image/file fields). */
  file?: UploadedFile;
  /**
   * For folders, whether uploaded files keep their original filename in the
   * GCS object path (`{hash}/{filename}.{ext}` instead of `{hash}.{ext}`).
   */
  preserveFilename?: boolean;
  createdAt: Timestamp;
  createdBy: string;
  modifiedAt: Timestamp;
  modifiedBy: string;
}

/** Options for `RootCMSClient.uploadAsset()`. */
export interface UploadAssetOptions {
  /**
   * Asset library folder to upload into, e.g. `marketing/q1`. Missing folders
   * are created. Defaults to the root folder. Ignored when `assetId` is set.
   */
  folder?: string;
  /**
   * Asset display name. Defaults to the filename. If the folder already
   * contains a file with this name, that asset's file is replaced.
   */
  name?: string;
  /**
   * The uploaded file's name, e.g. `hero.png`. Defaults to the basename of
   * the file path. Required when uploading raw bytes.
   */
  filename?: string;
  /**
   * Id of an existing asset whose file should be replaced, regardless of its
   * name or folder.
   */
  assetId?: string;
  /**
   * Alt text for the file. When replacing a file and this is omitted, the
   * asset's existing alt text is kept.
   */
  alt?: string;
  /**
   * GCS object naming strategy. Defaults to `hash` (`{hash}.{ext}`), or
   * `hash-path` (`{hash}/{filename}`) when the destination folder has the
   * "preserve filename" setting enabled. `clean` keeps the original filename
   * and can overwrite existing files.
   */
  namingMode?: 'hash' | 'hash-path' | 'clean';
  /** Cache-Control header for the GCS object. Defaults to 365 days. */
  cacheControl?: string;
  /** Skips registering images with the Google Cloud Image service. */
  disableGci?: boolean;
  /**
   * Whether to fan out a replaced file to the draft docs that use the asset.
   * Defaults to `true`.
   */
  syncDocs?: boolean;
  /** Email of the user making the change. Defaults to the client's `user`. */
  modifiedBy?: string;
}

/** Result of `RootCMSClient.uploadAsset()`. */
export interface UploadAssetResult {
  /** The created or updated asset. */
  asset: Asset;
  /** Whether a new asset was created or an existing asset's file was replaced. */
  status: 'created' | 'replaced';
  /** Docs updated with the new file, when an existing asset was replaced. */
  sync?: AssetSyncResult;
}

/** Options for `RootCMSClient.syncAssetToDocs()`. */
export interface SyncAssetToDocsOptions {
  /**
   * The asset's file data before the change. Used to detect doc-level alt
   * text and canvas bg color customizations, which are preserved.
   */
  previousFile?: UploadedFile;
  /** Email of the user making the change. Defaults to the client's `user`. */
  modifiedBy?: string;
}

/** Options for constructing a `RootCMSClient`. */
export interface RootCMSClientOptions {
  /**
   * An unapplied change proposal to overlay on top of every read. Use this to
   * preview proposed content on a running site before accepting it.
   */
  proposal?: Proposal;
  /**
   * Email (or other identifier) that writes are attributed to when a method is
   * not passed one explicitly, e.g. `sys.modifiedBy` and action log entries.
   * Defaults to `root-cms-client`.
   */
  user?: string;
  /**
   * Whether doc writes (`saveDraftData()`, `updateDraftData()`, `setRawDoc()`,
   * `publishDocs()` and `unpublishDocs()`) record an entry in the project's
   * action logs, the same way edits made from the CMS UI do. Defaults to
   * `true`. Set to `false` to skip logging, e.g. for a one-off bulk migration.
   */
  logActions?: boolean;
  /**
   * Caches published reads in memory (see `ReadCache`). Covers `getDoc()`,
   * `listDocs()` (unless a `query` fn is used), `loadTranslations()` and
   * batch requests. Draft reads are never cached, but `loadTranslations()`
   * has no mode, so don't use a cached client to serve previews.
   *
   * When using `createRoute()`, omitting `cache` uses the shared cross-worker
   * build cache during `root build` (unless `{cache: false}` or
   * `ROOT_DISABLE_BUILD_CACHE=1` is set), whereas passing a custom `ReadCache`
   * instance remains per-worker in-memory unless configured with a shared
   * `ReadCacheStore`.
   */
  cache?: ReadCache;
}

/** Default identity used to attribute writes made through the client. */
const DEFAULT_CLIENT_USER = 'root-cms-client';

/**
 * Indexes a change proposal so it can be applied cheaply to docs and
 * translations as they are read.
 *
 * Only the change kinds that affect rendering are handled: doc edits, doc
 * creation, and translations. Release changes affect publishing rather than
 * content, so they are ignored here and only take effect when the proposal is
 * applied.
 */
export class ProposalOverlay {
  readonly proposal: Proposal;
  /** Edit ops keyed by doc id, in proposal order. */
  private readonly docOps = new Map<string, DocEditOperation[]>();
  /** Fields for docs the proposal creates outright, keyed by doc id. */
  private readonly newDocs = new Map<string, Record<string, any>>();
  /** Doc ids the proposal duplicates, keyed by the new doc id. */
  private readonly duplicates = new Map<string, string>();
  /** Proposed translations keyed by translations id, then source, then locale. */
  private readonly translations = new Map<
    string,
    Record<string, Record<string, string>>
  >();

  constructor(proposal: Proposal) {
    this.proposal = proposal;
    for (const change of proposal.changes) {
      switch (change.kind) {
        case 'doc.edit': {
          const ops = this.docOps.get(change.docId) || [];
          ops.push(...(toDocEditOperations(change.ops) as DocEditOperation[]));
          this.docOps.set(change.docId, ops);
          break;
        }
        case 'doc.create':
          this.newDocs.set(change.docId, change.after);
          break;
        case 'doc.duplicate':
          this.duplicates.set(change.toDocId, change.fromDocId);
          break;
        case 'translations': {
          const bySource = this.translations.get(change.translationsId) || {};
          for (const entry of change.entries) {
            bySource[entry.source] ??= {};
            for (const [locale, value] of Object.entries(entry.locales)) {
              bySource[entry.source][locale] = value.after;
            }
          }
          this.translations.set(change.translationsId, bySource);
          break;
        }
      }
    }
  }

  /** Applies any edit ops for `doc.id` to an unmarshaled doc. */
  applyToDoc(doc: Doc): Doc {
    const docId = doc?.id;
    if (!docId) {
      return doc;
    }
    const ops = this.docOps.get(docId);
    if (!ops || ops.length === 0) {
      return doc;
    }
    const applied = applyDocEdits(doc.fields || {}, ops);
    if (!applied.ok) {
      console.warn(
        `proposal overlay skipped for ${docId}: ${applied.error.message}`
      );
      return doc;
    }
    return {...doc, fields: applied.fields};
  }

  /** True if the proposal creates any doc in `collectionId`. */
  hasNewDocsInCollection(collectionId: string): boolean {
    return this.countNewDocsInCollection(collectionId) > 0;
  }

  /** Number of docs the proposal creates in `collectionId`. */
  countNewDocsInCollection(collectionId: string): number {
    return this.newDocIds().filter((docId) =>
      docId.startsWith(`${collectionId}/`)
    ).length;
  }

  /**
   * Builds `Doc` objects for the docs the proposal creates in `collectionId`,
   * skipping any that already exist in the db.
   */
  newDocsInCollection(collectionId: string, existingIds: Set<string>): Doc[] {
    const docs: Doc[] = [];
    for (const docId of this.newDocIds()) {
      if (!docId.startsWith(`${collectionId}/`) || existingIds.has(docId)) {
        continue;
      }
      const doc = this.buildNewDoc(docId);
      if (doc) {
        docs.push(doc);
      }
    }
    return docs;
  }

  /**
   * Synthesizes a `Doc` for a doc id the proposal creates, or null if the
   * proposal does not create it. Duplicated docs are not resolved here (the
   * source doc is not available synchronously), so they come back with empty
   * fields.
   */
  buildNewDoc(docId: string): Doc | null {
    const fields =
      this.newDocs.get(docId) ?? (this.duplicates.has(docId) ? {} : null);
    if (fields === null) {
      return null;
    }
    const slashIndex = docId.indexOf('/');
    const now = Date.now();
    return {
      id: docId,
      collection: docId.slice(0, slashIndex),
      slug: docId.slice(slashIndex + 1),
      sys: {
        createdAt: now,
        createdBy: 'root-cms-proposal',
        modifiedAt: now,
        modifiedBy: 'root-cms-proposal',
      } as Doc['sys'],
      fields,
    };
  }

  /** Every doc id the proposal creates, in proposal order. */
  newDocIds(): string[] {
    return [...this.newDocs.keys(), ...this.duplicates.keys()];
  }

  /** All proposed translations, flattened to `{source: {locale: string}}`. */
  allTranslations(): Record<string, Record<string, string>> | null {
    if (this.translations.size === 0) {
      return null;
    }
    const out: Record<string, Record<string, string>> = {};
    for (const bySource of this.translations.values()) {
      for (const [source, locales] of Object.entries(bySource)) {
        out[source] = {...(out[source] || {}), ...locales};
      }
    }
    return out;
  }

  /**
   * Returns proposed strings for one translations id and locale, shaped like
   * the `strings` hash map stored on a translations locale doc, or null when
   * the proposal has nothing for it.
   */
  localeDocStrings(
    translationsId: string,
    locale: string
  ): Record<string, {source: string; translation: string}> | null {
    const bySource = this.translations.get(translationsId);
    if (!bySource) {
      return null;
    }
    const out: Record<string, {source: string; translation: string}> = {};
    for (const [source, locales] of Object.entries(bySource)) {
      const translation = locales[locale];
      if (translation !== undefined) {
        out[hashStr(source)] = {source, translation};
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  }
}

/**
 * Sorts docs in place by a dotted field path, matching the ordering a
 * Firestore `orderBy` would have produced.
 */
function sortDocsBy(
  docs: any[],
  fieldPath: string,
  direction?: 'asc' | 'desc'
) {
  const sign = direction === 'desc' ? -1 : 1;
  docs.sort((a, b) => {
    const aVal = readFieldPath(a, fieldPath);
    const bVal = readFieldPath(b, fieldPath);
    if (aVal === bVal) return 0;
    if (aVal === undefined || aVal === null) return 1;
    if (bVal === undefined || bVal === null) return -1;
    return (aVal < bVal ? -1 : 1) * sign;
  });
}

/** Reads a dotted field path out of a doc. */
function readFieldPath(data: any, fieldPath: string): any {
  let cursor = data;
  for (const segment of fieldPath.split('.')) {
    if (cursor === null || cursor === undefined) {
      return undefined;
    }
    cursor = cursor[segment];
  }
  return cursor;
}

/**
 * Internal state of a `RootCMSClient`.
 */
interface ClientInternals {
  /** In-memory cache for published reads. */
  cache?: ReadCache;
  assetLibrary?: AssetLibrary;
}

/**
 * Internal state for each `RootCMSClient`, stored outside of the instance so
 * that a subclass field (e.g. `cache`) can't accidentally shadow it, and so
 * that clients created without the constructor (e.g. test mocks) still work.
 */
const clientInternals = new WeakMap<RootCMSClient, ClientInternals>();

function getClientInternals(client: RootCMSClient): ClientInternals {
  let internals = clientInternals.get(client);
  if (!internals) {
    internals = {};
    clientInternals.set(client, internals);
  }
  return internals;
}

export class RootCMSClient {
  readonly rootConfig: RootConfig;
  /** See `loadProjectThroughVite()`. */
  private viteProject?: Promise<typeof import('./project.js') | null>;
  readonly cmsPlugin: CMSPlugin;
  readonly projectId: string;
  readonly app: App;
  readonly db: Firestore;
  /**
   * An unapplied change proposal overlaid on top of everything this client
   * reads. Lets a developer preview proposed content against a running site
   * before accepting it. Reads only — writes never fold the proposal in.
   */
  readonly proposal?: ProposalOverlay;
  /** Identity that writes are attributed to by default. */
  readonly user: string;
  /** Whether doc writes are recorded in the action logs. */
  readonly logActions: boolean;

  constructor(rootConfig: RootConfig, options?: RootCMSClientOptions) {
    this.rootConfig = rootConfig;
    this.cmsPlugin = getCmsPlugin(this.rootConfig);

    const cmsPluginOptions = this.cmsPlugin.getConfig();
    this.projectId = cmsPluginOptions.id || 'default';
    this.app = this.cmsPlugin.getFirebaseApp();
    this.db = this.cmsPlugin.getFirestore();
    if (options?.proposal) {
      this.proposal = new ProposalOverlay(options.proposal);
    }
    this.user = options?.user || DEFAULT_CLIENT_USER;
    this.logActions = options?.logActions ?? true;
    getClientInternals(this).cache = options?.cache;
  }

  /**
   * Returns `[gcpProjectId, databaseId]` to scope cache keys so clients
   * targeting different Firebase projects or Firestore databases with the same
   * Root project `id` never collide in a shared `ReadCache`.
   */
  private getCacheKeyScope(): [string, string] {
    const gcpProjectId = this.app?.options?.projectId || '';
    const databaseId =
      (this.db as {databaseId?: string})?.databaseId || '(default)';
    return [gcpProjectId, databaseId];
  }

  /**
   * Reads data through the client's `cache`, if any. Pass a `null` key for
   * reads that shouldn't be cached (e.g. draft reads).
   */
  private cachedRead<T>(
    key: unknown[] | null,
    fetch: () => Promise<T>,
    type: ReadCacheType
  ) {
    const cache = getClientInternals(this).cache;
    if (!cache || !key) {
      return fetch();
    }
    const [gcpProjectId, databaseId] = this.getCacheKeyScope();
    const scopedKey = [key[0], gcpProjectId, databaseId, ...key.slice(1)];
    return cache.get(JSON.stringify(scopedKey), fetch, {type});
  }

  /**
   * Fetches the data for a list of doc refs, in order, with `undefined` for
   * docs that don't exist. Published reads are cached per doc when the client
   * has a `cache`, and the uncached docs are fetched in a single `getAll()`.
   */
  async getAllData(
    refs: DocumentReference[],
    options: {mode: DocMode; cacheType?: ReadCacheType}
  ): Promise<any[]> {
    if (refs.length === 0) {
      return [];
    }
    const cache =
      options.mode === 'published' ? getClientInternals(this).cache : undefined;
    if (!cache) {
      const snapshots = await this.db.getAll(...refs);
      return snapshots.map((snapshot) => snapshot.data());
    }
    const [gcpProjectId, databaseId] = this.getCacheKeyScope();
    const refsByKey = new Map<string, DocumentReference>();
    const keys = refs.map((ref) => {
      const key = JSON.stringify(['doc', gcpProjectId, databaseId, ref.path]);
      refsByKey.set(key, ref);
      return key;
    });
    const data = await cache.getMany(
      keys,
      async (uncachedKeys) => {
        const snapshots = await this.db.getAll(
          ...uncachedKeys.map((key) => refsByKey.get(key)!)
        );
        return snapshots.map((snapshot) => snapshot.data() ?? null);
      },
      {type: options.cacheType || 'doc'}
    );
    return data.map((item) => item ?? undefined);
  }

  /**
   * Runs a Firestore query and returns the data of each result. Published
   * reads are cached when the client has a `cache` and a `cacheKey` is
   * provided, i.e. the query is fully described by the key.
   */
  async getQueryData(
    query: Query,
    options: {
      mode: DocMode;
      cacheKey?: unknown[] | null;
      cacheType?: ReadCacheType;
    }
  ): Promise<any[]> {
    const cacheKey =
      options.mode === 'published' && options.cacheKey
        ? ['query', ...options.cacheKey]
        : null;
    return this.cachedRead(
      cacheKey,
      async () => {
        const results = await query.get();
        const data: any[] = [];
        results.forEach((result) => {
          data.push(result.data());
        });
        return data;
      },
      options.cacheType || 'query'
    );
  }

  /**
   * Applies the proposal overlay (if any) to an unmarshaled doc.
   *
   * Called from every non-raw read path. `getRawDoc()` and
   * `listDocs({raw: true})` deliberately skip this: those exist to feed
   * `setRawDoc()`, and folding proposed content into them would leak it into a
   * write.
   */
  overlayDoc<T = any>(doc: T): T {
    if (!this.proposal || !doc) {
      return doc;
    }
    return this.proposal.applyToDoc(doc as any) as T;
  }

  /**
   * Returns docs the proposal creates in a collection that do not exist in the
   * database yet, so list and count reads can include them.
   */
  proposedDocsInCollection(collectionId: string, existingIds: Set<string>) {
    if (!this.proposal) {
      return [];
    }
    return this.proposal.newDocsInCollection(collectionId, existingIds);
  }

  /**
   * Converts a doc mode to the Firestore collection name.
   */
  private getModeCollection(mode: DocMode): string {
    return mode === 'draft' ? 'Drafts' : 'Published';
  }

  /**
   * Retrieves doc data from Root.js CMS.
   */
  async getDoc<Fields = any>(
    collectionId: string,
    slug: string,
    options: GetDocOptions
  ): Promise<Doc<Fields> | null> {
    const rawData = await this.getRawDoc(collectionId, slug, options);
    if (rawData) {
      return this.overlayDoc(unmarshalData(rawData)) as Doc<Fields>;
    }
    // The proposal may create a doc that does not exist in the db yet.
    const proposed = this.proposal?.buildNewDoc(
      `${collectionId}/${normalizeSlug(slug)}`
    );
    if (proposed) {
      return proposed as Doc<Fields>;
    }
    return null;
  }

  /**
   * Retrieves a specific version of a doc (`'draft'`, `'published'`, or a
   * Firestore version document ID under `Drafts/<slug>/Versions/<versionId>`).
   *
   * NOTE: Performs no user authentication or role check itself. Any HTTP
   * handler exposing version reads must sit behind `cmsPlugin()`'s
   * `?preview=true` login middleware or `requireCmsLogin()`.
   */
  async getDocVersion<T = Doc>(
    collectionId: string,
    slug: string,
    versionId: string
  ): Promise<(T & {tags?: string[]; publishMessage?: string}) | null> {
    if (!isValidVersionId(versionId)) {
      return null;
    }
    if (versionId === 'draft') {
      return (await this.getDoc(collectionId, slug, {mode: 'draft'})) as
        (T & {tags?: string[]; publishMessage?: string}) | null;
    }
    if (versionId === 'published') {
      return (await this.getDoc(collectionId, slug, {mode: 'published'})) as
        (T & {tags?: string[]; publishMessage?: string}) | null;
    }
    if (!collectionId) {
      throw new Error('collectionId is required');
    }
    if (!slug) {
      throw new Error('slug is required');
    }

    const normalizedSlug = normalizeSlug(slug);
    if (
      !normalizedSlug ||
      Buffer.byteLength(normalizedSlug, 'utf8') > FIRESTORE_DOC_ID_MAX_BYTES
    ) {
      return null;
    }

    const dbPath = `Projects/${this.projectId}/Collections/${collectionId}/Drafts/${normalizedSlug}/Versions/${versionId}`;
    const docSnapshot = await this.db.doc(dbPath).get();
    if (!docSnapshot.exists) {
      return null;
    }
    return unmarshalData(docSnapshot.data()) as T & {
      tags?: string[];
      publishMessage?: string;
    };
  }

  /**
   * Retrieves raw doc data as stored in the database. Only use this if you know
   * what you are doing.
   */
  async getRawDoc(
    collectionId: string,
    slug: string,
    options: GetDocOptions
  ): Promise<any | null> {
    if (!collectionId) {
      throw new Error('collectionId is required');
    }
    if (!slug) {
      throw new Error('slug is required');
    }

    const modeCollection = this.getModeCollection(options.mode);
    // Slugs with slashes are encoded as `--` in the DB.
    slug = normalizeSlug(slug);
    // Firestore limits document ids (the slug) to 1500 bytes. A slug that
    // exceeds this limit can never have been written, so short-circuit and
    // return null instead of issuing a request that would throw.
    if (Buffer.byteLength(slug, 'utf8') > FIRESTORE_DOC_ID_MAX_BYTES) {
      return null;
    }
    const dbPath = `Projects/${this.projectId}/Collections/${collectionId}/${modeCollection}/${slug}`;
    const cacheKey = options.mode === 'published' ? ['doc', dbPath] : null;
    return this.cachedRead(
      cacheKey,
      async () => {
        const doc = await this.db.doc(dbPath).get();
        return doc.exists ? doc.data() : null;
      },
      'doc'
    );
  }

  /**
   * Firestore path for a collection.
   */
  dbCollectionDocsPath(
    collectionId: string,
    options: {mode: 'draft' | 'published'}
  ) {
    let modeCollection: string;
    if (options.mode === 'draft') {
      modeCollection = 'Drafts';
    } else if (options.mode === 'published') {
      modeCollection = 'Published';
    } else {
      throw new Error(`unknown mode: ${options.mode}`);
    }
    return `Projects/${this.projectId}/Collections/${collectionId}/${modeCollection}`;
  }

  /**
   * Firestore path for a content doc.
   */
  dbDocPath(
    collectionId: string,
    slug: string,
    options: {mode: 'draft' | 'published'}
  ) {
    const collectionDocsPath = this.dbCollectionDocsPath(collectionId, options);
    // Slugs with slashes are encoded as `--` in the DB.
    const normalizedSlug = normalizeSlug(slug);
    return `${collectionDocsPath}/${normalizedSlug}`;
  }

  /**
   * Firestore doc ref for a content doc.
   */
  dbDocRef(
    collectionId: string,
    slug: string,
    options: {mode: 'draft' | 'published'}
  ) {
    const docPath = this.dbDocPath(collectionId, slug, options);
    return this.db.doc(docPath);
  }

  /**
   * Returns a collection's schema definition as defined in
   * `/collections/<id>.schema.ts`.
   */
  async getCollection(collectionId: string): Promise<Collection | null> {
    // Lazy load the project module to minimize the amount of code loaded
    // when the client is initialized (the project module loads all schema files).
    const project = await import('./project.js');
    const collection = await project.getCollectionSchema(collectionId);
    return collection ?? (await this.loadCollectionOutsideVite(collectionId));
  }

  /**
   * Finds a collection's schema when the project module has none, because it
   * can only read them when it's loaded through vite. That's the case for
   * scripts and the `root-cms` CLI.
   *
   * Reads the schema file through vite when there's one, or otherwise the JSON
   * written during the `root build` server bundle step (see `plugin.ts`). In
   * production only the JSON is used, since a deployed site shouldn't be
   * starting vite.
   */
  private async loadCollectionOutsideVite(
    collectionId: string
  ): Promise<Collection | null> {
    const rootDir = this.rootConfig?.rootDir;
    if (!rootDir) {
      return null;
    }
    if (process.env.NODE_ENV !== 'production') {
      const schemaPath = path.join(
        rootDir,
        'collections',
        `${collectionId}.schema.ts`
      );
      const hasSchemaFile = await fs.access(schemaPath).then(
        () => true,
        () => false
      );
      if (hasSchemaFile) {
        const project = await this.loadProjectThroughVite();
        const collection = project?.getCollectionSchema(collectionId);
        if (collection) {
          return collection;
        }
      }
    }
    try {
      const jsonPath = path.join(
        rootDir,
        'dist',
        'collections',
        `${collectionId}.schema.json`
      );
      return JSON.parse(await fs.readFile(jsonPath, 'utf8'));
    } catch {
      return null;
    }
  }

  /** Loads the project module through vite, which takes a moment, only once. */
  private loadProjectThroughVite() {
    if (!this.viteProject) {
      this.viteProject = (async () => {
        try {
          const {viteSsrLoadModule} = await import('@blinkk/root/node');
          const modulePath = fileURLToPath(
            new URL('./project.js', import.meta.url)
          );
          return await viteSsrLoadModule<typeof import('./project.js')>(
            this.rootConfig,
            modulePath
          );
        } catch (err) {
          console.warn('[root-cms] failed to load schemas through vite:', err);
          return null;
        }
      })();
    }
    return this.viteProject;
  }

  /**
   * Normalizes and validates draft fields, returning the stored fields. Returns
   * `null` when the fields should be saved without either. See
   * `SaveDraftOptions.validate`.
   */
  private async prepareDraftFields(
    docId: string,
    fieldsData: any,
    currentFields: any,
    validate?: boolean
  ): Promise<Record<string, any> | null> {
    if (validate === false) {
      return null;
    }
    const {collection} = parseDocId(docId);
    const schema = await this.getCollection(collection);
    if (!schema) {
      if (validate) {
        throw new Error(
          `Collection schema not found for: ${collection}. Unable to validate.`
        );
      }
      console.warn(
        `[root-cms] saving ${docId} without validation: no schema found for collection "${collection}".`
      );
      return null;
    }
    const prepared = prepareFieldsForWrite(fieldsData || {}, {
      schema,
      before: currentFields ? unmarshalData(currentFields) : null,
      strict: false,
      toTimestamp: (millis) => Timestamp.fromMillis(millis),
    });
    if (prepared.errors.length > 0) {
      const errorMessages = prepared.errors
        .map((err) => `  - ${err.path}: ${err.message}`)
        .join('\n');
      throw new Error(`Validation failed for ${docId}:\n${errorMessages}`);
    }
    for (const repair of prepared.repairs) {
      console.warn(
        `[root-cms] ${docId}: corrected ${repair.path}: ${repair.message}`
      );
    }
    return marshalFieldsForStorage(prepared.fields, schema, {
      isTimestamp: (value) => typeof value?.toMillis === 'function',
    });
  }

  /**
   * Saves draft data to a doc.
   *
   * Note: this saves data to the "fields" attr of the draft doc. If you need to
   * modify the sys-level attributes of the doc, use `setRawDoc()`.
   */
  async saveDraftData(
    docId: string,
    fieldsData: any,
    options?: SaveDraftOptions
  ) {
    const {collection, slug} = parseDocId(docId);

    const draftDoc =
      (await this.getRawDoc(collection, slug, {mode: 'draft'})) || {};
    const fields =
      (await this.prepareDraftFields(
        docId,
        fieldsData,
        draftDoc.fields,
        options?.validate
      )) ?? marshalData(fieldsData || {});
    const draftSys = draftDoc.sys || {};
    const modifiedBy = options?.modifiedBy || this.user;
    const data = {
      id: docId,
      collection,
      slug,
      sys: {
        ...draftSys,
        createdAt: draftSys.createdAt ?? Timestamp.now(),
        createdBy: draftSys.createdBy ?? modifiedBy,
        modifiedAt: Timestamp.now(),
        modifiedBy,
        locales: options?.locales ?? draftSys.locales ?? ['en'],
      },
      fields,
    };
    await this.setRawDoc(collection, slug, data, {
      mode: 'draft',
      repairArrays: false,
    });
  }

  /**
   * Updates a specific field path in a draft doc.
   *
   * This allows partial updates to nested fields without replacing the entire document.
   * For example: `updateDraftData('Pages/home', 'hero.title', 'New Title')`
   *
   * @param docId - The document ID (e.g., 'Pages/home')
   * @param path - JSON path to the field (e.g., 'hero.title' or 'content.0.text')
   * @param fieldValue - The value to set at the specified path
   * @param options - Update options including validation
   */
  async updateDraftData(
    docId: string,
    path: string,
    fieldValue: any,
    options?: UpdateDraftOptions
  ) {
    const {collection, slug} = parseDocId(docId);

    // Get current draft doc.
    const draftDoc =
      (await this.getRawDoc(collection, slug, {mode: 'draft'})) || {};
    const fieldsData = unmarshalData(draftDoc.fields || {});

    // Set the value at the specified path.
    setValueAtPath(fieldsData, path, fieldValue);

    // Save the updated document using saveDraftData.
    await this.saveDraftData(docId, fieldsData, {
      modifiedBy: options?.modifiedBy,
      validate: options?.validate,
    });
  }

  /**
   * Sets the raw document data directly in Firestore.
   *
   * CAUTION Prefer using `saveDraftData('Pages/foo', data)` in most cases.
   * Only use this method if you need to manipulate system-level (sys) fields
   * directly or if you're implementing low-level data operations.
   *
   * ## Validation & Normalization
   *
   * This method automatically validates and normalizes `sys` fields to prevent
   * data integrity issues that can cause runtime errors like
   * "e.toMillis is not a function".
   *
   * ### Timestamp Fields (auto-converted)
   * The following fields accept multiple formats and are automatically converted
   * to Firestore Timestamp objects:
   * - `sys.createdAt`
   * - `sys.modifiedAt`
   * - `sys.publishedAt`
   * - `sys.firstPublishedAt`
   *
   * Accepted formats:
   * - Firestore `Timestamp` object (unchanged)
   * - `number` - Interpreted as milliseconds since epoch, converted to Timestamp
   * - `Date` object - Converted to Timestamp
   *
   * ### Required Fields (auto-populated with defaults if missing)
   * - `sys.createdAt` - Defaults to current time if not provided
   * - `sys.modifiedAt` - Defaults to current time if not provided
   * - `sys.createdBy` - Defaults to the client's `user` if not provided
   * - `sys.modifiedBy` - Defaults to the client's `user` if not provided
   * - `sys.locales` - Defaults to ['en'] if not provided
   *
   * ### Optional Fields (validated if present)
   * - `sys.publishedBy` - String identifier
   * - `sys.firstPublishedBy` - String identifier
   * - `sys.publishingLocked` - Object with optional `until` Timestamp
   *
   * ### Computed Fields
   * - `sys.assets` - Recomputed from the asset library ids embedded in
   *   `fields`, so that asset updates fan out to the doc
   *
   * ### Document Identity
   * The `id`, `collection`, and `slug` fields are always set to match the
   * provided parameters, overwriting any existing values to prevent data
   * inconsistencies.
   *
   * @param collectionId - The collection ID (e.g., 'Pages')
   * @param slug - The document slug (e.g., 'home')
   * @param data - The complete document data including sys and fields
   * @param options - Options specifying mode ('draft' or 'published')
   *
   * @throws {Error} If sys fields are invalid or missing required fields
   * @throws {Error} If timestamp fields have invalid types
   *
   * @example
   * ```typescript
   * // Minimal example - sys fields use defaults
   * await client.setRawDoc('Pages', 'home', {
   *   sys: {},  // All sys fields will be auto-populated with defaults
   *   fields: {
   *     title: 'Home Page'
   *   }
   * }, { mode: 'draft' });
   *
   * // Full example - with number timestamps (auto-converted)
   * await client.setRawDoc('Pages', 'home', {
   *   id: 'Pages/home',
   *   collection: 'Pages',
   *   slug: 'home',
   *   sys: {
   *     createdAt: Date.now(),  // Auto-converted to Timestamp.
   *     createdBy: 'user@example.com',
   *     modifiedAt: Date.now(),  // Auto-converted to Timestamp.
   *     modifiedBy: 'user@example.com',
   *     locales: ['en', 'es']
   *   },
   *   fields: {
   *     title: 'Home Page'
   *   }
   * }, { mode: 'draft' });
   * ```
   */
  async setRawDoc(
    collectionId: string,
    slug: string,
    data: any,
    options: SetDocOptions
  ) {
    if (!collectionId) {
      throw new Error('collectionId is required');
    }
    if (!slug) {
      throw new Error('slug is required');
    }

    // Slugs with slashes are encoded as `--` in the DB.
    slug = normalizeSlug(slug);

    // Ensure id, collection, and slug fields match the parameters to prevent data inconsistencies.
    const expectedId = `${collectionId}/${slug}`;
    data.id = expectedId;
    data.collection = collectionId;
    data.slug = slug;

    // Validate and normalize sys fields to prevent data integrity issues.
    data.sys = validateSysFields(data.sys || {}, this.user);

    // Auto-repair malformed array fields (e.g. plain arrays passed instead of
    // `_array` objects, non-autogenerated keys, or keys mismatched with
    // `_array`).
    if (
      options.repairArrays !== false &&
      data.fields &&
      typeof data.fields === 'object'
    ) {
      let schema: Collection | null = null;
      try {
        schema = await this.getCollection(collectionId);
      } catch {
        // Fall back to schema-less `_array` repair below.
      }
      if (schema) {
        const repaired = repairStoredFields(data.fields, schema);
        data.fields = repaired.fields;
        for (const repair of repaired.repairs) {
          console.warn(
            `[root-cms] ${expectedId}: repaired ${repair.path}: ${repair.message}`
          );
        }
      } else {
        const repaired = repairStoredArrayObjectsDeep(data.fields);
        if (repaired.repaired) {
          data.fields = repaired.value;
          console.warn(
            `[root-cms] ${expectedId}: repaired malformed _array object(s).`
          );
        }
      }
    }

    // Keep the asset library's reverse index (`sys.assets`) in sync with the
    // fields, e.g. when a doc is copied or its fields are rewritten, so that
    // asset updates fan out to this doc.
    if (data.fields && typeof data.fields === 'object') {
      const assetIds = extractAssetIds(data.fields);
      if (assetIds.length > 0) {
        data.sys.assets = assetIds;
      } else {
        delete data.sys.assets;
      }
    }

    const modeCollection = this.getModeCollection(options.mode);
    const dbPath = `Projects/${this.projectId}/Collections/${collectionId}/${modeCollection}/${slug}`;
    const docRef = this.db.doc(dbPath);
    await docRef.set(data);

    const metadata: Record<string, string> = {docId: expectedId};
    if (options.mode !== 'draft') {
      metadata.mode = options.mode;
    }
    await this.logDocAction('doc.save', data.sys.modifiedBy, metadata);
  }

  /**
   * Lists docs from a Root.js CMS collection.
   */
  async listDocs<T>(
    collectionId: string,
    options: ListDocsOptions
  ): Promise<{docs: T[]}> {
    if (!collectionId) {
      throw new Error('collectionId is required');
    }

    const modeCollection = this.getModeCollection(options.mode);
    const dbPath = `Projects/${this.projectId}/Collections/${collectionId}/${modeCollection}`;
    let query: Query = this.db.collection(dbPath);
    // A Firestore query cannot see docs the proposal has not written yet, so
    // when the overlay adds docs to this collection the paging is skipped here
    // and redone in memory over the merged set below.
    const mergeProposedDocs = Boolean(
      this.proposal?.hasNewDocsInCollection(collectionId) && !options.raw
    );
    if (!mergeProposedDocs) {
      if (options.limit) {
        query = query.limit(options.limit);
      }
      if (options.offset) {
        query = query.offset(options.offset);
      }
    }
    // Default to ordering by slug. The default is skipped when a `query` fn is
    // provided, since the fn is applied after this orderBy (which would take
    // precedence over any ordering the fn adds) and since adding an orderBy to
    // a filtered query may require a composite index.
    //
    // NOTE: don't default to `sys.sortKey` for collections using the
    // `customSorting` option. A firestore `orderBy('sys.sortKey')` query
    // silently excludes docs that don't have a sort key yet (e.g. docs created
    // before the option was enabled). Callers that want the custom order should
    // pass `orderBy: 'sys.sortKey'` explicitly.
    const orderBy = options.orderBy || (options.query ? '' : 'slug');
    if (orderBy) {
      query = query.orderBy(orderBy, options.orderByDirection);
    }
    if (options.query) {
      query = options.query(query);
    }
    // Queries with a `query` fn can't be keyed, so they're never cached.
    const cacheKey = options.query
      ? null
      : [
          dbPath,
          mergeProposedDocs ? null : options.limit,
          mergeProposedDocs ? null : options.offset,
          orderBy,
          options.orderByDirection,
        ];
    const results = await this.getQueryData(query, {
      mode: options.mode,
      cacheKey,
    });
    const docs: T[] = [];
    results.forEach((data) => {
      if (options.raw) {
        // For callers that wish to modify the raw doc via `setRawDoc()`,
        // return the unmodified doc as returned from firestore.
        docs.push(data as T);
      } else {
        const doc = this.overlayDoc(unmarshalData(data)) as T;
        docs.push(doc);
      }
    });
    if (!mergeProposedDocs) {
      return {docs};
    }
    const existingIds = new Set(
      docs.map((doc) => (doc as any)?.id).filter(Boolean)
    );
    const merged = [
      ...docs,
      ...(this.proposedDocsInCollection(collectionId, existingIds) as T[]),
    ];
    sortDocsBy(merged, orderBy || 'slug', options.orderByDirection);
    const start = options.offset || 0;
    const end = options.limit ? start + options.limit : undefined;
    return {docs: merged.slice(start, end)};
  }

  /**
   * Lists doc slugs in a Root.js CMS collection using an empty Firestore field
   * mask projection (`.select()`) so only document IDs are transferred without
   * fetching or unmarshaling doc field payloads.
   */
  async listDocSlugs(
    collectionId: string,
    options: ListDocSlugsOptions
  ): Promise<string[]> {
    if (!collectionId) {
      throw new Error('collectionId is required');
    }

    const modeCollection = this.getModeCollection(options.mode);
    const dbPath = `Projects/${this.projectId}/Collections/${collectionId}/${modeCollection}`;
    const cacheKey = options.mode === 'published' ? ['docSlugs', dbPath] : null;
    const slugs = await this.cachedRead(
      cacheKey,
      async () => {
        const snapshot = await this.db.collection(dbPath).select().get();
        return snapshot.docs.map((doc) => doc.id);
      },
      'query'
    );
    if (!this.proposal?.hasNewDocsInCollection(collectionId)) {
      return slugs;
    }
    const existingIds = new Set(slugs.map((slug) => `${collectionId}/${slug}`));
    const proposedSlugs = this.proposedDocsInCollection(
      collectionId,
      existingIds
    ).map((doc) => doc.slug);
    if (proposedSlugs.length === 0) {
      return slugs;
    }
    return [...slugs, ...proposedSlugs].sort();
  }

  /**
   * Returns the number of docs in a Root.js CMS collection.
   */
  async getDocsCount(collectionId: string, options: GetCountOptions) {
    if (!collectionId) {
      throw new Error('collectionId is required');
    }

    const modeCollection = this.getModeCollection(options.mode);
    const dbPath = `Projects/${this.projectId}/Collections/${collectionId}/${modeCollection}`;
    let query: Query = this.db.collection(dbPath);
    if (options.query) {
      query = options.query(query);
    }
    const results = await query.count().get();
    const count = results.data().count;
    return count + (this.proposal?.countNewDocsInCollection(collectionId) ?? 0);
  }

  /**
   * Batch publishes a set of docs by id.
   */
  async publishDocs(
    docIds: string[],
    options?: {
      publishedBy: string;
      batch?: WriteBatch;
      releaseId?: string;
      /**
       * Records each doc's pre-release state so the release can be rolled
       * back. See `release-rollback.ts`.
       */
      rollbackRecorder?: ReleaseRollbackRecorder;
    }
  ) {
    const projectCollectionsPath = `Projects/${this.projectId}/Collections`;
    const publishedBy = options?.publishedBy || this.user;

    // Fetch the current draft data for each doc.
    const docRefs = docIds.map((docId) => {
      const [collection, slug] = docId.split('/');
      if (!collection || !slug) {
        throw new Error(`invalid doc id: ${docId}`);
      }
      const docRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Drafts/${slug}`
      );
      return docRef;
    });
    const docSnapshots = await this.db.getAll(...docRefs);
    const docs = docSnapshots
      // Retrieve snapshot data for each doc.
      .map((snapshot) => snapshot.data() as Doc)
      // Remove docs that don't exist.
      .filter((d) => !!d);

    if (docs.length === 0) {
      console.log('no docs to publish');
      return [];
    }

    // Verify there are no publishing locks on any docs and that none of the
    // docs are archived.
    for (const doc of docs) {
      if (this.testPublishingLocked(doc)) {
        const reason = doc.sys?.publishingLocked?.reason;
        throw new Error(
          reason
            ? `publishing is locked for doc: ${doc.id} (${reason})`
            : `publishing is locked for doc: ${doc.id}`
        );
      }
      if (doc.sys?.archivedAt) {
        throw new Error(`cannot publish archived doc: ${doc.id}`);
      }
    }

    // If the v2 translations manager is enabled, prefetch the draft
    // translations locale docs for each doc so that the doc's translations
    // are published in the same batch as the doc itself.
    let tm: TranslationsManager | null = null;
    let translationsByDocId: Record<string, TranslationsLocaleDocWithRef[]> =
      {};
    if (this.isV2TranslationsEnabled()) {
      tm = this.getTranslationsManager();
      translationsByDocId = await tm.getTranslationsLocaleDocs(
        docs.map((doc) => doc.id),
        'draft'
      );
    }

    // If the dependency graph is enabled, build the published-mode edge updates
    // to commit after the doc publish batches so new references are queryable
    // immediately (without waiting for the next cron tick) and graph writes
    // never push a doc-publish batch over Firestore's transaction limits.
    const depGraphOps = await this.buildDependencyGraphPublishOps(
      docs.map((doc) => ({
        collection: doc.collection,
        slug: doc.slug,
        fields: doc.fields,
      }))
    );

    // Firestore enforces per-batch limits on write count (500), index entries
    // (20,000), and total transaction size (10 MiB). `AdminBatchWriter` splits
    // commits automatically before exceeding any limit while keeping each
    // doc's core publish writes atomic.
    // https://firebase.google.com/docs/firestore/manage-data/transactions
    const batchWriter = new AdminBatchWriter(this.db, {
      initialBatch: options?.batch,
    });
    const versionTags = ['published'];
    if (options?.releaseId) {
      versionTags.push(`release:${options.releaseId}`);
    }
    const publishedDocs: any[] = [];
    for (const doc of docs) {
      const {id, collection, slug, sys, fields} = doc;
      const publishedSys = {...(sys || {})};
      delete publishedSys.scheduledAt;
      delete publishedSys.scheduledBy;
      delete publishedSys.scheduledPublishError;
      const draftRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Drafts/${slug}`
      );
      const scheduledRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Scheduled/${slug}`
      );
      const publishedRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Published/${slug}`
      );

      // Only update `firstPublished` if it doesn't already exist.
      const firstPublishedAt =
        publishedSys.firstPublishedAt ?? FieldValue.serverTimestamp();
      const firstPublishedBy = publishedSys.firstPublishedBy ?? publishedBy;

      const publishedData = {
        id,
        collection,
        slug,
        fields: fields || {},
        sys: {
          ...publishedSys,
          firstPublishedAt: firstPublishedAt,
          firstPublishedBy: firstPublishedBy,
          publishedAt: FieldValue.serverTimestamp(),
          publishedBy: publishedBy,
        },
      };

      const versionRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Drafts/${slug}/Versions/${Date.now()}`
      );
      const versionData: any = {
        id,
        collection,
        slug,
        fields: fields || {},
        sys: {
          ...publishedSys,
          firstPublishedAt: firstPublishedAt,
          firstPublishedBy: firstPublishedBy,
          publishedAt: FieldValue.serverTimestamp(),
          publishedBy: publishedBy,
        },
      };
      if (versionTags.length) {
        versionData.tags = versionTags;
      }

      const recorder = options?.rollbackRecorder;
      const groups: Array<(batch: AdminBatchTarget) => void> = [
        (batch) => {
          // Save published doc.
          batch.set(publishedRef, publishedData);
          // Remove scheduled doc, if any.
          batch.delete(scheduledRef);
          // Update the draft doc to remove `scheduledAt`, `scheduledBy`, and
          // `scheduledPublishError` fields and update the `publishedAt` and
          // `publishedBy` fields.
          batch.update(draftRef, {
            'sys.scheduledAt': FieldValue.delete(),
            'sys.scheduledBy': FieldValue.delete(),
            'sys.scheduledPublishError': FieldValue.delete(),
            'sys.firstPublishedAt': firstPublishedAt,
            'sys.firstPublishedBy': firstPublishedBy,
            'sys.publishedAt': FieldValue.serverTimestamp(),
            'sys.publishedBy': publishedBy,
          });
          // Save the doc's pre-release state for rollbacks in the same batch
          // as the publish so both share the server timestamp.
          if (recorder) {
            recorder.recordDoc(batch, id);
          }
        },
        (batch) => {
          // Save a version snapshot of the published doc.
          batch.set(versionRef, versionData);
        },
      ];

      // Publish the doc's translations along with the doc (in the same batch
      // when they fit, or atomically per locale doc for very large docs).
      if (tm) {
        const localeDocs = translationsByDocId[id] || [];
        const publishedAt = Timestamp.now();
        for (const localeDoc of localeDocs) {
          groups.push((batch) => {
            tm.addPublishTranslationsOps([localeDoc], batch, {
              publishedBy,
              publishedAt,
            });
            if (recorder) {
              recorder.recordTranslations(batch, localeDoc.data, publishedAt);
            }
          });
        }
      }

      await batchWriter.addAtomicGroups(groups);
      publishedDocs.push(doc);
    }

    await batchWriter.flush();
    await this.commitDependencyGraphOps(depGraphOps);
    await clearReadCaches();
    console.log(`published ${publishedDocs.length} docs!`);
    for (const doc of publishedDocs) {
      const metadata: Record<string, string> = {docId: doc.id};
      if (options?.releaseId) {
        metadata.releaseId = options.releaseId;
      }
      await this.logDocAction('doc.publish', publishedBy, metadata);
    }
    return publishedDocs;
  }

  /**
   * Batch unpublishes a set of docs by id.
   */
  async unpublishDocs(
    docIds: string[],
    options?: {unpublishedBy?: string; batch?: WriteBatch}
  ) {
    const projectCollectionsPath = `Projects/${this.projectId}/Collections`;
    const unpublishedBy = options?.unpublishedBy || this.user;

    // Fetch the current draft data for each doc.
    const docRefs = docIds.map((docId) => {
      const [collection, slug] = docId.split('/');
      if (!collection || !slug) {
        throw new Error(`invalid doc id: ${docId}`);
      }
      const docRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Drafts/${slug}`
      );
      return docRef;
    });
    const docSnapshots = await this.db.getAll(...docRefs);
    const docs = docSnapshots
      // Retrieve snapshot data for each doc.
      .map((snapshot) => snapshot.data() as Doc)
      // Remove docs that don't exist.
      .filter((d) => !!d);

    if (docs.length === 0) {
      console.log('no docs to unpublish');
      return [];
    }

    // If the v2 translations manager is enabled, unpublish each doc's
    // translations along with the doc.
    let draftTranslationsByDocId: Record<
      string,
      TranslationsLocaleDocWithRef[]
    > = {};
    let publishedTranslationsByDocId: Record<
      string,
      TranslationsLocaleDocWithRef[]
    > = {};
    const v2TranslationsEnabled = this.isV2TranslationsEnabled();
    if (v2TranslationsEnabled) {
      const tm = this.getTranslationsManager();
      const docIdsToUnpublish = docs.map((doc) => doc.id);
      [draftTranslationsByDocId, publishedTranslationsByDocId] =
        await Promise.all([
          tm.getTranslationsLocaleDocs(docIdsToUnpublish, 'draft'),
          tm.getTranslationsLocaleDocs(docIdsToUnpublish, 'published'),
        ]);
    }

    // If the dependency graph is enabled, build the published-mode edge
    // removals to commit after the doc unpublish batches.
    const depGraphOps = await this.buildDependencyGraphUnpublishOps(
      docs.map((doc) => ({collection: doc.collection, slug: doc.slug}))
    );

    const batchWriter = new AdminBatchWriter(this.db, {
      initialBatch: options?.batch,
    });
    const unpublishedDocs: any[] = [];

    for (const doc of docs) {
      const {collection, slug} = doc;
      const draftRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Drafts/${slug}`
      );
      const scheduledRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Scheduled/${slug}`
      );
      const publishedRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Published/${slug}`
      );

      const groups: Array<(batch: AdminBatchTarget) => void> = [
        (batch) => {
          // Update the draft doc to remove published fields. Unpublishing also
          // cancels any pending scheduled publish, so remove the scheduled
          // fields along with the scheduled doc below.
          batch.update(draftRef, {
            'sys.modifiedAt': FieldValue.serverTimestamp(),
            'sys.modifiedBy': unpublishedBy,
            'sys.publishedAt': FieldValue.delete(),
            'sys.publishedBy': FieldValue.delete(),
            'sys.firstPublishedAt': FieldValue.delete(),
            'sys.firstPublishedBy': FieldValue.delete(),
            'sys.scheduledAt': FieldValue.delete(),
            'sys.scheduledBy': FieldValue.delete(),
            'sys.scheduledPublishError': FieldValue.delete(),
          });
          // Delete the scheduled doc, if any.
          batch.delete(scheduledRef);
          // Delete the published doc (use the draft payload as a size proxy
          // for the index entries Firestore removes on delete).
          batch.delete(publishedRef, doc);
        },
      ];

      // Unpublish the doc's translations: delete the published locale docs
      // and clear the published metadata from the draft locale docs.
      if (v2TranslationsEnabled) {
        for (const localeDoc of publishedTranslationsByDocId[doc.id] || []) {
          groups.push((batch) => {
            batch.delete(localeDoc.ref, localeDoc.data);
          });
        }
        for (const localeDoc of draftTranslationsByDocId[doc.id] || []) {
          groups.push((batch) => {
            batch.update(localeDoc.ref, {
              'sys.publishedAt': FieldValue.delete(),
              'sys.publishedBy': FieldValue.delete(),
            });
          });
        }
      }

      await batchWriter.addAtomicGroups(groups);
      unpublishedDocs.push(doc);
    }

    await batchWriter.flush();
    await this.commitDependencyGraphOps(depGraphOps);
    await clearReadCaches();
    console.log(`unpublished ${unpublishedDocs.length} docs!`);
    for (const doc of unpublishedDocs) {
      await this.logDocAction('doc.unpublish', unpublishedBy, {docId: doc.id});
    }
    return unpublishedDocs;
  }

  /**
   * Publishes scheduled docs using each doc's current draft.
   */
  async publishScheduledDocs() {
    const projectCollectionsPath = `Projects/${this.projectId}/Collections`;
    const now = Math.ceil(new Date().getTime());

    const snapshot = await this.db.collectionGroup('Scheduled').get();
    const dueDocs = snapshot.docs
      .filter((d) => {
        // Filter docs by project.
        if (!d.ref.path.startsWith(projectCollectionsPath)) {
          return false;
        }
        // Filter docs where scheduledAt is in the past.
        // NOTE(stevenle): the filtering is done manually instead of using a query
        // to avoid having to create an index in firestore.
        const data = d.data() || {};
        const scheduledAt: Timestamp | undefined = data.sys?.scheduledAt;
        return (
          scheduledAt && scheduledAt.toMillis && scheduledAt.toMillis() <= now
        );
      })
      .map((d) => {
        const dbPath = d.ref.path;
        const segments = dbPath.split('/');
        const slug = segments.at(-1);
        const collection = segments.at(-3);
        const id = `${collection}/${slug}`;
        return {
          data: d.data(),
          id,
          collection,
          slug,
        };
      });

    if (dueDocs.length === 0) {
      console.log('no docs to schedule');
      return [];
    }

    // Fetch the current draft for each scheduled doc. Scheduled docs publish
    // the current draft directly (matching scheduled releases), and respect
    // publishing locks and archiving on the draft.
    const draftSnapshots = await this.db.getAll(
      ...dueDocs.map((doc) =>
        this.db.doc(
          `${projectCollectionsPath}/${doc.collection}/Drafts/${doc.slug}`
        )
      )
    );
    const docs: Array<(typeof dueDocs)[number] & {draft: Doc}> = [];
    for (let i = 0; i < dueDocs.length; i++) {
      const doc = dueDocs[i];
      const draft = draftSnapshots[i].data() as Doc | undefined;
      if (!draft) {
        console.warn(`skipping scheduled doc ${doc.id}: draft does not exist`);
        continue;
      }
      const draftRef = this.db.doc(
        `${projectCollectionsPath}/${doc.collection}/Drafts/${doc.slug}`
      );
      if (draft.sys?.archivedAt) {
        console.warn(`skipping scheduled doc ${doc.id}: doc is archived`);
        await this.recordDocScheduledPublishError(
          draftRef,
          doc.id,
          draft.sys.scheduledPublishError?.message,
          'Cannot publish archived doc.'
        );
        continue;
      }
      // Locked docs remain scheduled and are published on a later run, once
      // the lock is removed or expires.
      if (this.testPublishingLocked(draft)) {
        console.warn(`skipping scheduled doc ${doc.id}: publishing is locked`);
        await this.recordDocScheduledPublishError(
          draftRef,
          doc.id,
          draft.sys.scheduledPublishError?.message,
          formatPublishingLockError(draft)
        );
        continue;
      }
      docs.push({...doc, draft});
    }

    if (docs.length === 0) {
      console.log('no docs to schedule');
      return [];
    }

    // If the v2 translations manager is enabled, prefetch the draft
    // translations locale docs for each doc so that the doc's translations
    // are published in the same batch as the doc itself.
    let tm: TranslationsManager | null = null;
    let translationsByDocId: Record<string, TranslationsLocaleDocWithRef[]> =
      {};
    if (this.isV2TranslationsEnabled()) {
      tm = this.getTranslationsManager();
      translationsByDocId = await tm.getTranslationsLocaleDocs(
        docs.map((doc) => doc.id),
        'draft'
      );
    }

    const versionTags = ['published'];
    const publishedDocs: Array<(typeof docs)[number]> = [];
    const errors: Array<{id: string; message: string}> = [];
    // Publish each due doc independently so one failing doc doesn't block
    // other scheduled docs from going live.
    for (const doc of docs) {
      const {id, collection, slug, data, draft} = doc;
      const draftRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Drafts/${slug}`
      );
      const scheduledRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Scheduled/${slug}`
      );
      const publishedRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Published/${slug}`
      );
      const scheduledBy =
        data.sys?.scheduledBy || draft.sys?.scheduledBy || 'root-cms-client';
      const sys = {...(draft.sys || {})};
      delete sys.scheduledAt;
      delete sys.scheduledBy;
      delete sys.scheduledPublishError;

      // Only update `firstPublished` if it doesn't already exist.
      const firstPublishedAt =
        sys.firstPublishedAt ?? FieldValue.serverTimestamp();
      const firstPublishedBy = sys.firstPublishedBy ?? scheduledBy;

      const publishedData = {
        id,
        collection,
        slug,
        fields: draft.fields || {},
        sys: {
          ...sys,
          firstPublishedAt: firstPublishedAt,
          firstPublishedBy: firstPublishedBy,
          publishedAt: FieldValue.serverTimestamp(),
          publishedBy: scheduledBy,
        },
      };

      const versionRef = this.db.doc(
        `${projectCollectionsPath}/${collection}/Drafts/${slug}/Versions/${Date.now()}`
      );
      const versionData: any = {
        id,
        collection,
        slug,
        fields: draft.fields || {},
        sys: {
          ...sys,
          firstPublishedAt: firstPublishedAt,
          firstPublishedBy: firstPublishedBy,
          publishedAt: FieldValue.serverTimestamp(),
          publishedBy: scheduledBy,
        },
        tags: versionTags,
      };
      if (data.scheduledPublishMessage) {
        versionData.publishMessage = data.scheduledPublishMessage;
      }

      const groups: Array<(batch: AdminBatchTarget) => void> = [
        (batch) => {
          // Save published doc from the current draft.
          batch.set(publishedRef, publishedData);
          // Remove the schedule record.
          batch.delete(scheduledRef);
          // Update the draft doc to remove `scheduledAt`, `scheduledBy`, and
          // `scheduledPublishError` fields and update the `publishedAt` and
          // `publishedBy` fields.
          batch.update(draftRef, {
            'sys.scheduledAt': FieldValue.delete(),
            'sys.scheduledBy': FieldValue.delete(),
            'sys.scheduledPublishError': FieldValue.delete(),
            'sys.firstPublishedAt': firstPublishedAt,
            'sys.firstPublishedBy': firstPublishedBy,
            'sys.publishedAt': FieldValue.serverTimestamp(),
            'sys.publishedBy': scheduledBy,
          });
        },
        (batch) => {
          // Save a version snapshot of the published doc.
          batch.set(versionRef, versionData);
        },
      ];

      // Publish the doc's translations along with the doc (in the same batch
      // when they fit, or atomically per locale doc for very large docs).
      if (tm) {
        const localeDocs = translationsByDocId[id] || [];
        for (const localeDoc of localeDocs) {
          groups.push((batch) => {
            tm.addPublishTranslationsOps([localeDoc], batch, {
              publishedBy: scheduledBy,
            });
          });
        }
      }

      try {
        const batchWriter = new AdminBatchWriter(this.db);
        await batchWriter.addAtomicGroups(groups);
        await batchWriter.flush();
        publishedDocs.push(doc);
      } catch (err) {
        const message = formatScheduledPublishError(err);
        console.error(`failed to publish scheduled doc ${id}:`, String(err));
        await this.recordDocScheduledPublishError(
          draftRef,
          id,
          draft.sys?.scheduledPublishError?.message,
          message
        );
        errors.push({id, message});
      }
    }

    if (publishedDocs.length > 0) {
      // If the dependency graph is enabled, build and commit the
      // published-mode edge updates for the docs that published.
      const depGraphOps = await this.buildDependencyGraphPublishOps(
        publishedDocs.map((doc) => ({
          collection: doc.collection || '',
          slug: doc.slug || '',
          fields: doc.draft.fields,
        }))
      );
      await this.commitDependencyGraphOps(depGraphOps);
      await clearReadCaches();
      console.log(`published ${publishedDocs.length} docs!`);

      // Log an action for each published doc.
      for (const doc of publishedDocs) {
        const scheduledBy = doc.data?.sys?.scheduledBy || 'system';
        await this.logAction('doc.scheduled_publish', {
          by: scheduledBy,
          metadata: {docId: doc.id},
        });
      }
    }

    if (errors.length > 0) {
      throw new Error(
        `failed to publish ${errors.length} scheduled doc(s): ${formatBatchErrorSummary(errors)}`
      );
    }

    return publishedDocs;
  }

  /**
   * Records a scheduled publish failure on a draft doc so users see why it
   * failed in the CMS UI. Best-effort and deduplicated by message so repeated
   * cron ticks don't rewrite the doc or spam the action log.
   */
  private async recordDocScheduledPublishError(
    draftRef: DocumentReference,
    docId: string,
    previousMessage: string | undefined,
    message: string
  ) {
    if (previousMessage === message) {
      return;
    }
    try {
      await draftRef.update({
        'sys.scheduledPublishError': {
          message,
          failedAt: Timestamp.now(),
        },
      });
      await this.logAction('doc.scheduled_publish_failed', {
        by: 'cron',
        metadata: {docId, error: message},
      });
    } catch (recordErr) {
      console.error(
        `failed to record scheduled publish error for doc ${docId}:`,
        recordErr
      );
    }
  }

  private getAssetLibrary(): AssetLibrary {
    const internals = getClientInternals(this);
    internals.assetLibrary ??= new AssetLibrary(this);
    return internals.assetLibrary;
  }

  /**
   * Uploads a file to the asset library, from a local file path or raw bytes
   * (which require `options.filename`). The file is uploaded to the project's
   * GCS bucket and, for images when `gci` is enabled, registered with the
   * Google Cloud Image service. If the destination folder already contains a
   * file with the same name (or `options.assetId` is set), the existing
   * asset's file is replaced and the change is fanned out to every draft doc
   * that uses the asset.
   *
   * Example:
   * `uploadAsset('./hero.png', {folder: 'marketing', alt: 'Hero image'})`
   */
  async uploadAsset(
    file: string | Uint8Array,
    options?: UploadAssetOptions
  ): Promise<UploadAssetResult> {
    return this.getAssetLibrary().uploadAsset(file, options);
  }

  /**
   * Retrieves an asset library file or folder by id, or null if it does not
   * exist.
   */
  async getAsset(assetId: string): Promise<Asset | null> {
    return this.getAssetLibrary().getAsset(assetId);
  }

  /**
   * Lists the assets (folders first, then files) directly within an asset
   * library folder, e.g. `marketing/q1`. Defaults to the root folder.
   */
  async listAssets(folder?: string): Promise<Asset[]> {
    return this.getAssetLibrary().listAssets(folder);
  }

  /**
   * Returns the ids of the draft docs that embed an asset library file (e.g.
   * `["Pages/home"]`), found via each doc's `sys.assets` index.
   */
  async findDocsUsingAsset(assetId: string): Promise<string[]> {
    return this.getAssetLibrary().findDocsUsingAsset(assetId);
  }

  /**
   * Updates the embedded copies of an asset's file data in every draft doc
   * that uses the asset. Called automatically by `uploadAsset()` when a file
   * is replaced; call it directly to retry docs that failed to update.
   */
  async syncAssetToDocs(
    assetId: string,
    options?: SyncAssetToDocsOptions
  ): Promise<AssetSyncResult> {
    return this.getAssetLibrary().syncAssetToDocs(assetId, options);
  }

  /**
   * Returns the Firestore path for a release doc.
   */
  dbReleasePath(releaseId: string): string {
    return `Projects/${this.projectId}/Releases/${releaseId}`;
  }

  /**
   * Retrieves a release by id, or null if it does not exist.
   */
  async getRelease(releaseId: string): Promise<Release | null> {
    if (!releaseId) {
      throw new Error('releaseId is required');
    }
    const snapshot = await this.db.doc(this.dbReleasePath(releaseId)).get();
    if (!snapshot.exists) {
      return null;
    }
    return snapshot.data() as Release;
  }

  /**
   * Lists all releases, most recently created first.
   */
  async listReleases(): Promise<Release[]> {
    const releasesPath = `Projects/${this.projectId}/Releases`;
    const querySnapshot = await this.db
      .collection(releasesPath)
      .orderBy('createdAt', 'desc')
      .get();
    return querySnapshot.docs.map((doc) => doc.data() as Release);
  }

  /**
   * Creates or updates a release.
   *
   * Only the fields describing the release's contents are written
   * (`description`, `docIds`, `dataSourceIds`); scheduling and publishing
   * state is left untouched, so this can never publish or schedule a release
   * as a side effect.
   */
  async setRelease(
    releaseId: string,
    release: Partial<Release>,
    options?: {modifiedBy?: string}
  ) {
    if (!releaseId) {
      throw new Error('releaseId is required');
    }
    const docRef = this.db.doc(this.dbReleasePath(releaseId));
    const snapshot = await docRef.get();
    const modifiedBy = options?.modifiedBy || this.user;
    const data: Record<string, any> = {id: releaseId};
    for (const key of ['description', 'docIds', 'dataSourceIds'] as const) {
      if (release[key] !== undefined) {
        data[key] = release[key];
      }
    }
    if (!snapshot.exists) {
      data.createdAt = Timestamp.now();
      data.createdBy = modifiedBy;
    }
    await docRef.set(data, {merge: true});
  }

  /**
   * Publishes docs in scheduled releases.
   */
  async publishScheduledReleases() {
    const releasesPath = `Projects/${this.projectId}/Releases`;
    const now = Math.ceil(new Date().getTime());
    const query: Query = this.db
      .collection(releasesPath)
      .where('scheduledAt', '<=', Timestamp.fromMillis(now));
    const querySnapshot = await query.get();

    const errors: Array<{id: string; message: string}> = [];
    for (const snapshot of querySnapshot.docs) {
      const release = snapshot.data() as Release;
      if (release.archivedAt) {
        console.warn(`skipping scheduled release ${release.id}: archived`);
        await this.recordReleaseScheduledPublishError(
          snapshot.ref,
          release.id,
          release.scheduledPublishError?.message,
          'Cannot publish archived release.'
        );
        continue;
      }
      // Publish each release independently so that one failing release (e.g.
      // one containing a locked doc) doesn't block the others.
      try {
        await this.publishScheduledRelease(snapshot.ref, release);
      } catch (err) {
        const message = formatScheduledPublishError(err);
        console.error(
          `failed to publish scheduled release ${release.id}:`,
          String(err)
        );
        await this.recordReleaseScheduledPublishError(
          snapshot.ref,
          release.id,
          release.scheduledPublishError?.message,
          message
        );
        errors.push({id: release.id, message});
      }
    }
    if (errors.length > 0) {
      throw new Error(
        `failed to publish ${errors.length} scheduled release(s): ${formatBatchErrorSummary(errors)}`
      );
    }
  }

  /**
   * Records a scheduled publish failure on a release doc so users see why it
   * failed in the CMS UI. Best-effort and deduplicated by message so repeated
   * cron ticks don't rewrite the release or spam the action log.
   */
  private async recordReleaseScheduledPublishError(
    releaseRef: DocumentReference,
    releaseId: string,
    previousMessage: string | undefined,
    message: string
  ) {
    if (previousMessage === message) {
      return;
    }
    try {
      await releaseRef.update({
        scheduledPublishError: {
          message,
          failedAt: Timestamp.now(),
        },
      });
      await this.logAction('release.scheduled_publish_failed', {
        by: 'cron',
        metadata: {releaseId, error: message},
      });
    } catch (recordErr) {
      console.error(
        `failed to record scheduled publish error for release ${releaseId}:`,
        recordErr
      );
    }
  }

  private async publishScheduledRelease(
    releaseRef: DocumentReference,
    release: Release
  ) {
    const publishedBy = release.scheduledBy || 'root-cms-client';
    const dataSourceIds = release.dataSourceIds || [];
    const docIds = release.docIds || [];
    // Fetch the current published state of the release's items, which is
    // saved alongside each item's publish so the release can be rolled back.
    const rollbackRecorder = await ReleaseRollbackRecorder.load(
      this,
      release.id,
      {docIds, dataSourceIds}
    );
    if (dataSourceIds.length > 0) {
      await this.publishDataSources(dataSourceIds, {
        publishedBy,
        rollbackRecorder,
      });
    }
    if (docIds.length > 0) {
      await this.publishDocs(docIds, {
        publishedBy,
        releaseId: release.id,
        rollbackRecorder,
      });
    }

    // Mark the release as published only after the doc and data source
    // writes above have been committed. If any of those writes fails, the
    // release remains scheduled and publishing is retried on the next run.
    await releaseRef.update({
      publishedAt: Timestamp.now(),
      publishedBy: publishedBy,
      scheduledAt: FieldValue.delete(),
      scheduledBy: FieldValue.delete(),
      scheduledPublishError: FieldValue.delete(),
      rolledBackAt: FieldValue.delete(),
      rolledBackBy: FieldValue.delete(),
    });

    // Log an action for the published release.
    await this.logAction('release.scheduled_publish', {
      by: publishedBy,
      metadata: {
        releaseId: release.id,
        docIds: release.docIds || [],
        dataSourceIds: release.dataSourceIds || [],
      },
    });
  }

  /**
   * Syncs data sources that have cron scheduling enabled and are due for sync.
   */
  async syncScheduledDataSources() {
    const dataSourcesPath = `Projects/${this.projectId}/DataSources`;
    const query: Query = this.db
      .collection(dataSourcesPath)
      .where('cron.enabled', '==', true);
    const querySnapshot = await query.get();
    const now = Date.now();

    for (const snapshot of querySnapshot.docs) {
      const dataSource = snapshot.data() as DataSource;
      const cron = dataSource.cron;
      if (!cron || !cron.enabled) {
        continue;
      }

      const lastSyncMs = dataSource.syncedAt
        ? dataSource.syncedAt.toMillis()
        : 0;

      // Determine whether the data source is due for sync based on its
      // schedule. `interval` (the default for legacy sources) syncs every N
      // units of time; the other modes use a cron expression.
      const schedule = cron.schedule || 'interval';
      let due: boolean;
      if (schedule === 'interval') {
        due = isIntervalDue(cron, lastSyncMs, now);
      } else {
        const expression = (cron.expression || '').trim();
        if (!expression) {
          continue;
        }
        try {
          due = isCronDue({
            expression: expression,
            timezone: cron.timezone,
            lastSyncMs: lastSyncMs,
            now: now,
          });
        } catch (err) {
          console.error(
            `cron: invalid cron expression for data source ${dataSource.id}: ` +
              `"${expression}":`,
            String(err)
          );
          continue;
        }
      }
      if (!due) {
        continue;
      }

      try {
        console.log(`cron: syncing data source: ${dataSource.id}`);
        await this.syncDataSource(dataSource.id, {syncedBy: 'cron'});

        if (cron.autoPublish) {
          console.log(`cron: auto-publishing data source: ${dataSource.id}`);
          await this.publishDataSource(dataSource.id, {
            publishedBy: 'cron',
          });
        }

        await this.logAction('datasource.cron_sync', {
          by: 'cron',
          metadata: {
            datasourceId: dataSource.id,
            autoPublish: cron.autoPublish || false,
          },
        });
      } catch (err) {
        console.error(
          `cron: failed to sync data source ${dataSource.id}:`,
          String(err)
        );
      }
    }
  }

  /**
   * Checks if a doc is currently "locked" for publishing.
   */
  testPublishingLocked(doc: Doc) {
    if (doc.sys?.publishingLocked) {
      if (doc.sys.publishingLocked.until) {
        const now = Timestamp.now().toMillis();
        const until = doc.sys.publishingLocked.until.toMillis();
        return now < until;
      }
      return true;
    }
    return false;
  }

  /**
   * Returns a `TranslationsManager` object for managing translations.
   *
   * To get translations:
   * ```
   * await tm.loadTranslations({
   *   ids: ['Global/strings', 'Pages/index'],
   *   locales: ['es'],
   * });
   * ```
   *
   * NOTE: The `TranslationsManager` is a v2 feature that will eventually
   * replace the v1 translations system.
   */
  getTranslationsManager(): TranslationsManager {
    if (!this.isV2TranslationsEnabled()) {
      throw new Error(
        '`v2TranslationsManager` is not enabled. update root.config.ts and add: `{experiments: {v2TranslationsManager: true}}`'
      );
    }
    return new TranslationsManager(this);
  }

  /**
   * Returns true if the v2 `TranslationsManager` is enabled via the
   * `experiments.v2TranslationsManager` plugin config flag.
   */
  isV2TranslationsEnabled(): boolean {
    const cmsPluginOptions = this.cmsPlugin.getConfig();
    return Boolean(cmsPluginOptions.experiments?.v2TranslationsManager);
  }

  /**
   * Loads translations saved in the translations collection, optionally
   * filtered by tag.
   *
   * Returns a map like:
   * ```
   * {
   *   "<hash>": {"source": "Hello", "es": "Hola", "fr": "Bonjour"},
   * }
   * ```
   */
  async loadTranslations(
    options?: LoadTranslationsOptions
  ): Promise<TranslationsMap> {
    const dbPath = `Projects/${this.projectId}/Translations`;
    let query: Query = this.db.collection(dbPath);
    if (options?.tags) {
      query = query.where('tags', 'array-contains-any', options.tags);
    }

    const cacheKey = ['translations', dbPath, options?.tags || null];
    const translationsMap: TranslationsMap = await this.cachedRead(
      cacheKey,
      async () => {
        const querySnapshot = await query.get();
        const results: TranslationsMap = {};
        querySnapshot.forEach((doc) => {
          results[doc.id] = doc.data() as Translation;
        });
        return results;
      },
      'translations'
    );
    // Overlay proposed translations, keyed by the same sha1 hash the db uses.
    const proposed = this.proposal?.allTranslations();
    if (proposed) {
      for (const [source, locales] of Object.entries(proposed)) {
        const hash = this.getTranslationKey(source);
        translationsMap[hash] = {
          ...(translationsMap[hash] || {}),
          ...locales,
          source: this.normalizeString(source),
        };
      }
    }
    return translationsMap;
  }

  /**
   * Saves a map of translations, e.g.:
   * ```
   * await client.saveTranslations({
   *   "Hello": {"es": "Hola", "fr": "Bonjour"},
   * });
   * ```
   */
  async saveTranslations(
    translations: {
      [source: string]: {[locale: string]: string};
    },
    tags?: string[]
  ) {
    const translationsPath = `Projects/${this.projectId}/Translations`;
    const batch = this.db.batch();
    let batchCount = 0;
    Object.entries(translations).forEach(([source, sourceTranslations]) => {
      const hash = this.getTranslationKey(source);
      const translationRef = this.db.doc(`${translationsPath}/${hash}`);
      const data: any = {
        ...sourceTranslations,
        source: this.normalizeString(source),
      };
      if (tags) {
        // Use arrayUnion() to append tags to any existing values.
        data.tags = FieldValue.arrayUnion(...tags);
      }
      batch.set(translationRef, data, {merge: true});
      batchCount += 1;
    });
    if (batchCount > 500) {
      throw new Error('up to 500 translations can be saved at a time.');
    }
    await batch.commit();
  }

  /**
   * Verifies a candidate password against the hashed value stored by a
   * `password` field. Returns `false` when the field is empty or malformed.
   *
   * ```ts
   * const doc = await cmsClient.getDoc('Members', 'alice', {mode: 'published'});
   * const ok = await cmsClient.verifyPassword(doc?.fields.password, input);
   * ```
   */
  async verifyPassword(
    stored: PasswordHash | null | undefined,
    password: string
  ): Promise<boolean> {
    return verifyPassword(stored, password);
  }

  /**
   * Returns the "key" used for a translation as stored in the db. Translations
   * are stored under `Projects/<project id>/Translations/<sha1 hash>`.
   */
  getTranslationKey(source: string) {
    const sha1 = crypto
      .createHash('sha1')
      .update(this.normalizeString(source))
      .digest('hex');
    return sha1;
  }

  /**
   * Cleans a string that's used for translations. Performs the following:
   * - Removes any leading/trailing whitespace
   * - Removes spaces at the end of any line
   */
  normalizeString(str: string) {
    const lines = String(str)
      .trim()
      .split('\n')
      .map((line) => line.trimEnd());
    return lines.join('\n');
  }

  /**
   * Loads translations for a particular locale.
   *
   * The locale is expanded through the fallback chain configured in
   * `i18n.fallbacks` (ending with `i18n.defaultLocale`), so a string missing
   * a translation for the locale falls through to its fallbacks before the
   * source string is used.
   *
   * Returns a map like:
   * ```
   * {
   *   "Hello": "Bonjour",
   * }
   * ```
   */
  async loadTranslationsForLocale(
    locale: string,
    options?: LoadTranslationsOptions
  ): Promise<LocaleTranslations> {
    const translationsMap = await this.loadTranslations(options);
    const fallbackLocales = resolveLocaleFallbacks(
      this.rootConfig.i18n,
      locale
    );
    return translationsForLocale(translationsMap, fallbackLocales);
  }

  /**
   * Lists all data sources configured in the project.
   */
  async listDataSources(): Promise<DataSource[]> {
    const dbPath = `Projects/${this.projectId}/DataSources`;
    const querySnapshot = await this.db.collection(dbPath).get();
    const res: DataSource[] = [];
    querySnapshot.forEach((doc) => {
      res.push(doc.data() as DataSource);
    });
    return res;
  }

  /**
   * Returns a data source configuration object.
   */
  async getDataSource(dataSourceId: string) {
    const dbPath = `Projects/${this.projectId}/DataSources/${dataSourceId}`;
    const docRef = this.db.doc(dbPath);
    const doc = await docRef.get();
    if (doc.exists) {
      const dataSource = doc.data() as DataSource;
      if (dataSource.archivedAt) {
        console.warn(
          `warning: data source "${dataSourceId}" is archived` +
            (dataSource.archivedBy
              ? ` (archived by ${dataSource.archivedBy})`
              : '')
        );
      }
      return dataSource;
    }
    return null;
  }

  /**
   * Archives a data source. Archived data sources cannot be synced or published.
   */
  async archiveDataSource(
    dataSourceId: string,
    options?: {archivedBy?: string}
  ) {
    const dbPath = `Projects/${this.projectId}/DataSources/${dataSourceId}`;
    const docRef = this.db.doc(dbPath);
    const archivedBy = options?.archivedBy || this.user;
    await docRef.update({
      archivedAt: Timestamp.now(),
      archivedBy: archivedBy,
    });
    console.log(`archived data source: ${dataSourceId}`);
  }

  /**
   * Unarchives a data source.
   */
  async unarchiveDataSource(dataSourceId: string) {
    const dbPath = `Projects/${this.projectId}/DataSources/${dataSourceId}`;
    const docRef = this.db.doc(dbPath);
    await docRef.update({
      archivedAt: FieldValue.delete(),
      archivedBy: FieldValue.delete(),
    });
    console.log(`unarchived data source: ${dataSourceId}`);
  }

  /**
   * Syncs a data source (`http` or `gsheet`) from its external source into
   * draft state.
   *
   * For Google Sheets (`gsheet`) data sources, credentials are resolved from
   * Application Default Credentials (including a logged-in `gcloud` user
   * locally or the runtime service account in production), falling back to the
   * `gcloud` CLI session.
   *
   * Local `gcloud` setup for Google Sheets:
   * 1. Enable the Google Sheets API on your GCP project:
   *    `gcloud services enable sheets.googleapis.com --project=<PROJECT_ID>`
   * 2. Authenticate Application Default Credentials with the Sheets scope:
   *    `gcloud auth application-default login --scopes="https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/spreadsheets.readonly"`
   * 3. Ensure the Google Sheet is shared (at least "Viewer") with your
   *    logged-in `gcloud` email (or the service account email in production).
   */
  async syncDataSource(dataSourceId: string, options?: {syncedBy?: string}) {
    const dataSource = await this.getDataSource(dataSourceId);
    if (!dataSource) {
      throw new Error(`data source not found: ${dataSourceId}`);
    }
    if (dataSource.archivedAt) {
      throw new Error(`data source is archived: ${dataSourceId}`);
    }

    const result = await this.fetchData(dataSource);

    const dataSourceDocRef = this.db.doc(
      `Projects/${this.projectId}/DataSources/${dataSourceId}`
    );
    const dataDocRef = this.db.doc(
      `Projects/${this.projectId}/DataSources/${dataSourceId}/Data/draft`
    );
    const syncedBy =
      options?.syncedBy ||
      (this.user && this.user !== DEFAULT_CLIENT_USER
        ? this.user
        : result.syncedBy || this.user || DEFAULT_CLIENT_USER);

    const updatedDataSource: DataSource = {
      ...dataSource,
      syncedAt: Timestamp.now(),
      syncedBy: syncedBy,
    };

    const batch = this.db.batch();
    batch.set(dataDocRef, {
      dataSource: updatedDataSource,
      data: marshalDataSourceData(dataSource.dataFormat, result.data),
      ...(result.headers ? {headers: result.headers} : {}),
    });
    batch.update(dataSourceDocRef, {
      syncedAt: Timestamp.now(),
      syncedBy: syncedBy,
    });
    await batch.commit();

    console.log(`synced data source: ${dataSourceId}`);
    console.log(`synced by: ${syncedBy}`);
  }

  /**
   * Publishes previously synced draft data for a data source to published state.
   */
  async publishDataSource(
    dataSourceId: string,
    options?: {publishedBy?: string}
  ) {
    const dataSource = await this.getDataSource(dataSourceId);
    if (!dataSource) {
      throw new Error(`data source not found: ${dataSourceId}`);
    }
    if (dataSource.archivedAt) {
      throw new Error(`data source is archived: ${dataSourceId}`);
    }

    const dataSourceDocRef = this.db.doc(
      `Projects/${this.projectId}/DataSources/${dataSourceId}`
    );
    const dataDocRefDraft = this.dbDataSourceDataRef(dataSourceId, {
      mode: 'draft',
    });
    const dataDocRefPublished = this.dbDataSourceDataRef(dataSourceId, {
      mode: 'published',
    });

    const dataRes = await this.getFromDataSource(dataSourceId, {mode: 'draft'});

    const publishedBy = options?.publishedBy || this.user;

    const updatedDataSource: DataSource = {
      ...dataSource,
      publishedAt: Timestamp.now(),
      publishedBy: publishedBy,
    };

    const batch = this.db.batch();
    batch.set(dataDocRefPublished, {
      dataSource: updatedDataSource,
      data: marshalDataSourceData(dataSource.dataFormat, dataRes?.data ?? null),
      ...(dataRes?.headers ? {headers: dataRes.headers} : {}),
    });
    batch.update(dataDocRefDraft, {
      dataSource: updatedDataSource,
    });
    batch.update(dataSourceDocRef, {
      publishedAt: Timestamp.now(),
      publishedBy: publishedBy,
    });
    await batch.commit();

    console.log(`published data ${dataSourceId}`);
    console.log(`published by: ${publishedBy}`);
  }

  /**
   * Unpublishes a data source. Removes the `publishedAt`/`publishedBy`
   * metadata from the DataSource doc and deletes the `Data/published` doc.
   */
  async unpublishDataSource(dataSourceId: string) {
    const dataSource = await this.getDataSource(dataSourceId);
    if (!dataSource) {
      throw new Error(`data source not found: ${dataSourceId}`);
    }

    const dataSourceDocRef = this.db.doc(
      `Projects/${this.projectId}/DataSources/${dataSourceId}`
    );
    const dataDocRefDraft = this.db.doc(
      `Projects/${this.projectId}/DataSources/${dataSourceId}/Data/draft`
    );
    const dataDocRefPublished = this.db.doc(
      `Projects/${this.projectId}/DataSources/${dataSourceId}/Data/published`
    );

    const batch = this.db.batch();
    batch.update(dataSourceDocRef, {
      publishedAt: FieldValue.delete(),
      publishedBy: FieldValue.delete(),
    });
    // Also remove the embedded `publishedAt`/`publishedBy` from the draft data
    // doc so it stays in sync.
    const draftSnapshot = await dataDocRefDraft.get();
    if (draftSnapshot.exists) {
      batch.update(dataDocRefDraft, {
        'dataSource.publishedAt': FieldValue.delete(),
        'dataSource.publishedBy': FieldValue.delete(),
      });
    }
    batch.delete(dataDocRefPublished);
    await batch.commit();

    console.log(`unpublished data source: ${dataSourceId}`);
  }

  async publishDataSources(
    dataSourceIds: string[],
    options?: {
      publishedBy: string;
      batch?: WriteBatch;
      commitBatch?: boolean;
      /**
       * Records each data source's pre-release state so the release can be
       * rolled back. See `release-rollback.ts`.
       */
      rollbackRecorder?: ReleaseRollbackRecorder;
    }
  ) {
    const publishedBy = options?.publishedBy || this.user;
    const commitsBatch = !options?.batch || options?.commitBatch;
    const batchWriter = commitsBatch
      ? new AdminBatchWriter(this.db, {initialBatch: options?.batch})
      : null;
    for (const id of dataSourceIds) {
      const dataSource = await this.getDataSource(id);
      if (!dataSource) {
        throw new Error(`data source not found: ${id}`);
      }
      if (dataSource.archivedAt) {
        throw new Error(`data source is archived: ${id}`);
      }
      const dataSourceDocRef = this.db.doc(
        `Projects/${this.projectId}/DataSources/${id}`
      );
      const dataDocRefDraft = this.dbDataSourceDataRef(id, {mode: 'draft'});
      const dataDocRefPublished = this.dbDataSourceDataRef(id, {
        mode: 'published',
      });
      const dataRes = await this.getFromDataSource(id, {mode: 'draft'});
      const updatedDataSource = {
        ...dataSource,
        publishedAt: FieldValue.serverTimestamp(),
        publishedBy,
      };
      const addOps = (batch: AdminBatchTarget) => {
        batch.set(dataDocRefPublished, {
          dataSource: updatedDataSource,
          data: marshalDataSourceData(
            dataSource.dataFormat,
            dataRes?.data ?? null
          ),
          ...(dataRes?.headers ? {headers: dataRes.headers} : {}),
        });
        batch.update(dataDocRefDraft, {dataSource: updatedDataSource});
        batch.update(dataSourceDocRef, {
          publishedAt: FieldValue.serverTimestamp(),
          publishedBy,
        });
        options?.rollbackRecorder?.recordDataSource(batch, id);
      };
      if (batchWriter) {
        await batchWriter.addGroup(addOps);
      } else {
        addOps(options!.batch!);
      }
    }
    if (batchWriter) {
      await batchWriter.flush();
    }
  }

  private async fetchData(
    dataSource: DataSource
  ): Promise<{data: any; headers?: string[]; syncedBy?: string}> {
    if (dataSource.type === 'http') {
      return {data: await this.fetchHttpData(dataSource)};
    }
    if (dataSource.type === 'gsheet') {
      return await this.fetchGsheetData(dataSource);
    }
    throw new Error(`unsupported data source: ${dataSource.type}`);
  }

  private async fetchHttpData(dataSource: DataSource) {
    const url = dataSource.url || '';
    if (!url.startsWith('https://')) {
      const msg =
        `Failed to sync HTTP data source "${dataSource.id}": url not supported: ${url}. ` +
        'Only "https://" URLs are supported.';
      console.error(msg);
      throw new Error(msg);
    }

    let res: Response;
    try {
      res = await fetch(url, {
        method: dataSource.httpOptions?.method || 'GET',
        headers: dataSource.httpOptions?.headers || [],
        body: dataSource.httpOptions?.body || undefined,
      });
    } catch (err: any) {
      const reason = err?.message || String(err);
      const msg = `Failed to sync HTTP data source "${dataSource.id}" (${url}): network request failed: ${reason}`;
      console.error(msg);
      throw new Error(msg, {cause: err});
    }

    if (res.status !== 200) {
      const err = await res.text();
      const msg = `Failed to sync HTTP data source "${dataSource.id}" (${url}): req failed (HTTP ${res.status}): ${err}`;
      console.error(msg);
      throw new Error(msg);
    }

    const contentType = String(res.headers.get('content-type'));
    if (contentType.includes('application/json')) {
      return await res.json();
    }
    return res.text();
  }

  /**
   * Returns the configured GCP project id from the CMS plugin or Firebase app,
   * if available.
   */
  private getGcpProjectId(): string | undefined {
    return (
      this.cmsPlugin?.getConfig()?.firebaseConfig?.projectId ||
      this.app?.options?.projectId ||
      undefined
    );
  }

  /**
   * Resolves Google Cloud credentials for reading a Google Sheet.
   *
   * Prefers Application Default Credentials (`GoogleAuth` with the
   * `spreadsheets.readonly` scope, which works for both a logged-in `gcloud`
   * user via `gcloud auth application-default login --scopes=...` and a
   * service account in production). Falls back to the active `gcloud` CLI
   * session (`gcloud auth print-access-token`) or a custom credential on the
   * Firebase Admin app.
   */
  private async resolveGsheetAuth(
    dataSourceId: string,
    options?: {preferGcloudCli?: boolean}
  ): Promise<GsheetAuthInfo> {
    const configuredProjectId = this.getGcpProjectId();

    // Support custom non-ADC credentials passed explicitly to `initializeApp`
    // (e.g. `cert(...)` or test stubs).
    const appCredential = this.app?.options?.credential;
    if (
      appCredential &&
      appCredential.constructor?.name !== 'ApplicationDefaultCredential' &&
      !options?.preferGcloudCli
    ) {
      const tokenRes = await appCredential.getAccessToken();
      if (tokenRes?.access_token) {
        return {
          accessToken: tokenRes.access_token,
          quotaProjectId: configuredProjectId,
          isUserCredential: false,
          source: 'app-credential',
        };
      }
    }

    let adcError: unknown;
    if (!options?.preferGcloudCli) {
      try {
        const auth = new GoogleAuth({
          scopes: [GSHEETS_READONLY_SCOPE, CLOUD_PLATFORM_SCOPE],
        });
        const client = await auth.getClient();
        const {token} = await client.getAccessToken();
        if (!token) {
          throw new Error('no access token returned from ADC');
        }
        const clientEmail =
          typeof (client as any).email === 'string'
            ? ((client as any).email as string)
            : undefined;
        const isServiceAccount =
          Boolean(clientEmail?.endsWith('.gserviceaccount.com')) ||
          client.constructor?.name === 'Compute' ||
          client.constructor?.name === 'JWT';
        const adcQuotaProjectId =
          typeof (client as any).quotaProjectId === 'string' &&
          (client as any).quotaProjectId
            ? ((client as any).quotaProjectId as string)
            : undefined;
        const idToken = (client as any).credentials?.id_token as
          string | undefined;
        const accountEmail =
          clientEmail ||
          decodeEmailFromIdToken(idToken) ||
          (await getGcloudCliConfigValue('account'));

        let quotaProjectId: string | undefined;
        let fallbackQuotaProjectId: string | undefined;
        if (isServiceAccount) {
          quotaProjectId = adcQuotaProjectId;
        } else {
          quotaProjectId =
            configuredProjectId ||
            adcQuotaProjectId ||
            (await getGcloudCliConfigValue('project'));
          if (adcQuotaProjectId && adcQuotaProjectId !== quotaProjectId) {
            fallbackQuotaProjectId = adcQuotaProjectId;
          }
        }

        return {
          accessToken: token,
          accountEmail,
          quotaProjectId,
          fallbackQuotaProjectId,
          isUserCredential: !isServiceAccount,
          source: 'adc',
        };
      } catch (err) {
        adcError = err;
      }
    }

    // Fall back to the logged-in `gcloud` CLI session.
    const gcloudToken = await getGcloudCliAccessToken();
    if (gcloudToken) {
      const [accountEmail, gcloudProjectId] = await Promise.all([
        getGcloudCliConfigValue('account'),
        getGcloudCliConfigValue('project'),
      ]);
      const quotaProjectId = configuredProjectId || gcloudProjectId;
      const fallbackQuotaProjectId =
        gcloudProjectId && gcloudProjectId !== quotaProjectId
          ? gcloudProjectId
          : undefined;
      return {
        accessToken: gcloudToken,
        accountEmail,
        quotaProjectId,
        fallbackQuotaProjectId,
        isUserCredential: true,
        source: 'gcloud',
      };
    }

    const reason =
      adcError instanceof Error
        ? adcError.message
        : adcError
          ? String(adcError)
          : 'no credentials found';
    const msg = [
      `Failed to sync Google Sheet data source "${dataSourceId}": could not obtain Google Cloud credentials (${reason}).`,
      '',
      'To authenticate locally with your gcloud user account and grant Google Sheets read access, run:',
      `  ${GCLOUD_GSHEET_LOGIN_COMMAND}`,
      '',
      'For production or CI environments, ensure the runtime service account is configured or set GOOGLE_APPLICATION_CREDENTIALS to a service account key file.',
    ].join('\n');
    console.error(msg);
    throw new Error(msg);
  }

  /**
   * Executes a Google Sheets API GET request with automatic credential / quota
   * project fallback and user-friendly error formatting.
   */
  private async fetchGsheetApi(
    url: string,
    dataSource: DataSource,
    spreadsheetId: string,
    auth: GsheetAuthInfo
  ): Promise<{res: Response; auth: GsheetAuthInfo}> {
    const doFetch = async (currentAuth: GsheetAuthInfo) => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${currentAuth.accessToken}`,
      };
      if (currentAuth.quotaProjectId) {
        headers['x-goog-user-project'] = currentAuth.quotaProjectId;
      }
      return await fetch(url, {headers});
    };

    let currentAuth = auth;
    let res: Response;
    try {
      res = await doFetch(currentAuth);
    } catch (err: any) {
      const reason = err?.message || String(err);
      const msg = `Failed to sync Google Sheet data source "${dataSource.id}": network request to Google Sheets API failed: ${reason}`;
      console.error(msg);
      throw new Error(msg, {cause: err});
    }

    if (res.status === 200) {
      return {res, auth: currentAuth};
    }

    let errText = await res.text();
    let errJson = parseJsonSafe(errText);

    // If ADC failed due to an expired token or missing Sheets scope, try the
    // `gcloud` CLI session (in case the user ran `gcloud auth login
    // --enable-gdrive-access` without updating ADC).
    if (
      currentAuth.source === 'adc' &&
      (res.status === 401 ||
        isInsufficientScopeError(res.status, errJson, errText))
    ) {
      const gcloudAuth = await this.resolveGsheetAuth(dataSource.id, {
        preferGcloudCli: true,
      }).catch(() => null);
      if (gcloudAuth && gcloudAuth.accessToken !== currentAuth.accessToken) {
        const retryRes = await doFetch(gcloudAuth);
        if (retryRes.status === 200) {
          return {res: retryRes, auth: gcloudAuth};
        }
      }
    }

    // If the request failed because the primary quota project does not have the
    // Sheets API enabled or denies quota usage, retry with the fallback quota
    // project from ADC / gcloud config if different.
    if (
      res.status === 403 &&
      currentAuth.fallbackQuotaProjectId &&
      isQuotaOrServiceDisabledError(errJson, errText)
    ) {
      const fallbackAuth: GsheetAuthInfo = {
        ...currentAuth,
        quotaProjectId: currentAuth.fallbackQuotaProjectId,
        fallbackQuotaProjectId: undefined,
      };
      const retryRes = await doFetch(fallbackAuth);
      if (retryRes.status === 200) {
        return {res: retryRes, auth: fallbackAuth};
      }
      res = retryRes;
      errText = await res.text();
      errJson = parseJsonSafe(errText);
      currentAuth = fallbackAuth;
    }

    const msg = formatGsheetApiError({
      status: res.status,
      errJson,
      errText,
      dataSource,
      spreadsheetId,
      auth: currentAuth,
      configuredProjectId: this.getGcpProjectId(),
    });
    console.error(msg);
    throw new Error(msg);
  }

  /**
   * Fetches data from a Google Sheet using the Google Sheets API v4.
   *
   * ## Setup
   *
   * ### Local development (logged-in `gcloud` user)
   *
   * 1. **Enable the Google Sheets API** on your Google Cloud project:
   *    ```bash
   *    gcloud services enable sheets.googleapis.com --project=<PROJECT_ID>
   *    ```
   *    Or enable it in the Cloud Console:
   *    https://console.cloud.google.com/apis/library/sheets.googleapis.com
   *
   * 2. **Authenticate Application Default Credentials with the Sheets scope**:
   *    ```bash
   *    gcloud auth application-default login --scopes="https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/spreadsheets.readonly"
   *    ```
   *
   * 3. **Share the Google Sheet** with your Google account (at least Viewer
   *    access).
   *
   * ### Production / Server-side service account
   *
   * 1. **Enable the Google Sheets API** in the Google Cloud Console for the
   *    project associated with the service account.
   *
   * 2. **Share the Google Sheet** with the service account's email address
   *    (e.g. `my-service-account@my-project.iam.gserviceaccount.com`) as a
   *    Viewer:
   *    - **App Engine**: `<project-id>@appspot.gserviceaccount.com`
   *    - **Cloud Run**: the service account configured on the Cloud Run service
   *    - **Custom key**: the `client_email` in `GOOGLE_APPLICATION_CREDENTIALS`
   */
  private async fetchGsheetData(
    dataSource: DataSource
  ): Promise<{data: any; headers?: string[]; syncedBy?: string}> {
    const gsheetId = parseSpreadsheetUrl(dataSource.url);
    if (!gsheetId?.spreadsheetId) {
      const msg =
        `Failed to sync Google Sheet data source "${dataSource.id}": ` +
        `failed to parse google sheet url: ${dataSource.url}. ` +
        'Expected format: https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit#gid=<GID>';
      console.error(msg);
      throw new Error(msg);
    }

    let auth = await this.resolveGsheetAuth(dataSource.id);

    // Resolve the gid to a sheet title by fetching spreadsheet metadata.
    let sheetTitle = 'Sheet1';
    const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      gsheetId.spreadsheetId
    )}?fields=sheets.properties`;
    const metaFetch = await this.fetchGsheetApi(
      metaUrl,
      dataSource,
      gsheetId.spreadsheetId,
      auth
    );
    auth = metaFetch.auth;
    const meta = (await metaFetch.res.json()) as {
      sheets?: {properties?: {sheetId?: number; title?: string}}[];
    };
    const sheets = meta.sheets || [];
    if (gsheetId.gid !== undefined) {
      const sheet = sheets.find((s) => s.properties?.sheetId === gsheetId.gid);
      if (sheet?.properties?.title) {
        sheetTitle = sheet.properties.title;
      } else if (gsheetId.gid === 0 && sheets[0]?.properties?.title) {
        sheetTitle = sheets[0].properties.title;
      } else if (gsheetId.gid !== 0) {
        const availableTabs =
          sheets
            .map(
              (s) =>
                `"${s.properties?.title || 'Untitled'}" (gid=${s.properties?.sheetId ?? 0})`
            )
            .join(', ') || 'none';
        const msg =
          `Failed to sync Google Sheet data source "${dataSource.id}": ` +
          `sheet with gid ${gsheetId.gid} not found in spreadsheet "${gsheetId.spreadsheetId}". ` +
          `Available tabs: ${availableTabs}.`;
        console.error(msg);
        throw new Error(msg);
      }
    }

    // Fetch all values from the sheet.
    const range = encodeURIComponent(sheetTitle);
    const valuesUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      gsheetId.spreadsheetId
    )}/values/${range}`;
    const valuesFetch = await this.fetchGsheetApi(
      valuesUrl,
      dataSource,
      gsheetId.spreadsheetId,
      auth
    );
    const valuesData = (await valuesFetch.res.json()) as {values?: string[][]};
    const values: string[][] = valuesData.values || [];
    if (values.length === 0) {
      return {data: [], headers: [], syncedBy: auth.accountEmail};
    }

    const headers = values[0];
    const rows = values.slice(1);

    if (dataSource.dataFormat === 'grid') {
      // Grid data includes the header row so that the data mirrors the sheet.
      return {
        data: [headers, ...rows],
        headers,
        syncedBy: auth.accountEmail,
      };
    }

    // Convert rows to an array of objects keyed by column headers.
    const mapData = rows.map((row) => {
      const item: Record<string, string> = {};
      row.forEach((val, i) => {
        const key = headers[i];
        if (key) {
          item[key] = String(val || '');
        }
      });
      return item;
    });
    return {data: mapData, headers, syncedBy: auth.accountEmail};
  }

  /**
   * Fetches data from a data source.
   */
  async getFromDataSource<T = any>(
    dataSourceId: string,
    options?: {mode?: 'draft' | 'published'}
  ): Promise<DataSourceData<T> | null> {
    const mode = options?.mode || 'published';
    if (!(mode === 'draft' || mode === 'published')) {
      throw new Error(`invalid mode: ${mode}`);
    }
    if (!dataSourceId || dataSourceId.includes('/')) {
      throw new Error(`invalid data source id: ${dataSourceId}`);
    }

    const docRef = this.dbDataSourceDataRef(dataSourceId, {mode});
    const doc = await docRef.get();
    if (doc.exists) {
      const dataSourceData = doc.data() as DataSourceData<T>;
      if (dataSourceData.dataSource?.archivedAt) {
        const archivedBy = dataSourceData.dataSource.archivedBy;
        console.warn(
          `warning: data source "${dataSourceId}" is archived` +
            (archivedBy ? ` (archived by ${archivedBy})` : '')
        );
      }
      // `grid` data is stored as an array of `{cells}` maps since Firestore
      // doesn't allow nested arrays.
      return {
        ...dataSourceData,
        data: unmarshalDataSourceData(
          dataSourceData.dataSource?.dataFormat,
          dataSourceData.data
        ),
      };
    }
    return null;
  }

  /**
   * Firestore path for a datasource data.
   */
  dbDataSourceDataPath(
    dataSourceId: string,
    options: {mode: 'draft' | 'published'}
  ) {
    if (!dataSourceId || dataSourceId.includes('/')) {
      throw new Error(`invalid data source id: ${dataSourceId}`);
    }
    const mode = options.mode;
    if (!(mode === 'draft' || mode === 'published')) {
      throw new Error(`invalid mode: ${mode}`);
    }
    const dbPath = `Projects/${this.projectId}/DataSources/${dataSourceId}/Data/${mode}`;
    return dbPath;
  }

  /**
   * Firestore doc ref for a datasource data.
   */
  dbDataSourceDataRef(
    dataSourceId: string,
    options: {mode: 'draft' | 'published'}
  ) {
    const dbPath = this.dbDataSourceDataPath(dataSourceId, options);
    return this.db.doc(dbPath);
  }

  /**
   * Looks up the user's entry in the project's ACL with a single Firestore
   * read. `exists` is `true` if the user (or their domain's wildcard entry,
   * e.g. `*@example.com`) is in the ACL; `role` may be `null` for entries
   * without an assigned role.
   */
  async getUserAcl(
    email: string
  ): Promise<{exists: boolean; role: UserRole | null}> {
    if (!email) {
      return {exists: false, role: null};
    }
    const docRef = this.db.doc(`Projects/${this.projectId}`);
    const snapshot = await docRef.get();
    const data = snapshot.data() || {};
    const acl = data.roles || {};

    if (email in acl) {
      return {exists: true, role: acl[email] ?? null};
    }

    // Check wildcard domains, e.g. `*@example.com`.
    if (!email.includes('@')) {
      console.warn(`invalid email: ${email}`);
      return {exists: false, role: null};
    }
    const domain = email.split('@').at(-1);
    const wildcard = `*@${domain}`;
    if (domain && wildcard in acl) {
      return {exists: true, role: acl[wildcard] ?? null};
    }
    return {exists: false, role: null};
  }

  /**
   * Gets the user's role from the project's ACL.
   */
  async getUserRole(email: string): Promise<UserRole | null> {
    const acl = await this.getUserAcl(email);
    return acl.role;
  }

  /**
   * Verifies user exists in the ACL list.
   */
  async userExistsInAcl(email: string): Promise<boolean> {
    const acl = await this.getUserAcl(email);
    return acl.exists;
  }

  /**
   * Lists action logs from the database.
   */
  async listActions(options?: ListActionsOptions): Promise<Action[]> {
    const colPath = `Projects/${this.projectId}/ActionLogs`;
    let queryRef: Query = this.db
      .collection(colPath)
      .orderBy('timestamp', 'desc');

    if (options?.action) {
      queryRef = queryRef.where('action', '==', options.action);
    }
    if (options?.by) {
      queryRef = queryRef.where('by', '==', options.by);
    }

    const limit = options?.limit ?? 100;
    queryRef = queryRef.limit(limit);

    const snapshot = await queryRef.get();
    return snapshot.docs.map((doc) => doc.data() as Action);
  }

  /**
   * Saves an error report from the CMS UI to the database, so a developer can
   * look it up by the id shown to the user. A single-line summary is also
   * written to the server logs. Duplicate ids are ignored so retried requests
   * stay idempotent without overwriting the existing report.
   */
  async logError(report: ErrorReport) {
    const docRef = this.db.doc(
      `Projects/${this.projectId}/ErrorLogs/${report.id}`
    );
    // Use `create()` so a report can't overwrite an existing one.
    try {
      await docRef.create({
        ...report,
        timestamp: Timestamp.fromMillis(report.timestamp),
      });
    } catch (err) {
      if (isAlreadyExistsError(err)) {
        return;
      }
      throw err;
    }
    // Log a single-line summary to stdout rather than a raw multiline stack on
    // stderr, so browser errors are not reported as server crashes.
    console.log(formatErrorLogLine(report));
  }

  /**
   * Lists the most recent UI error reports, newest first.
   */
  async listErrorLogs(options?: {limit?: number}): Promise<ErrorReport[]> {
    const snapshot = await this.db
      .collection(`Projects/${this.projectId}/ErrorLogs`)
      .orderBy('timestamp', 'desc')
      .limit(options?.limit ?? 20)
      .get();
    return snapshot.docs.map((doc) => toErrorReport(doc.data()));
  }

  /**
   * Gets a UI error report by its id. Returns `null` if not found.
   */
  async getErrorLog(id: string): Promise<ErrorReport | null> {
    const snapshot = await this.db
      .doc(`Projects/${this.projectId}/ErrorLogs/${id}`)
      .get();
    return snapshot.exists ? toErrorReport(snapshot.data()) : null;
  }

  /**
   * Logs an action for a doc write, unless the client was created with
   * `logActions: false`. The write has already been committed at this point,
   * so a logging failure is reported but not thrown.
   */
  private async logDocAction(
    action: string,
    by: string,
    metadata: Record<string, string>
  ) {
    if (!this.logActions) {
      return;
    }
    try {
      await this.logAction(action, {by, metadata});
    } catch (err) {
      console.error(`failed to log action "${action}":`, err);
    }
  }

  /**
   * Logs an action to the CMS's action logs. Custom actions (e.g. from a
   * plugin) should pass a `label`, which reads as a sentence in the CMS's
   * recent actions: the user's name, the label, and then the value of the
   * first metadata key ending in "Id", if any. Without a label, the sentence
   * uses the action's name.
   *
   * Example:
   * ```ts
   * await cmsClient.logAction('acme.inventory_sync', {
   *   by: 'ada@example.com',
   *   // Shown as "Ada Lin synced inventory from warehouse-feed".
   *   label: 'synced inventory from',
   *   metadata: {feedId: 'warehouse-feed', skuCount: 1204},
   *   links: [{label: 'View run', url: 'https://example.com/runs/42'}],
   * });
   * ```
   */
  async logAction(
    action: string,
    options?: {
      by?: string;
      label?: string;
      metadata?: any;
      links?: {label: string; url: string; target?: string}[];
    }
  ) {
    if (!action) {
      throw new Error('missing required: "action"');
    }
    const data: Action = {
      action: action,
      timestamp: Timestamp.now(),
      by: options?.by || 'system',
      metadata: options?.metadata || {},
    };
    if (options?.label) {
      data.label = options.label;
    }
    if (options?.links) {
      data.links = options.links;
    }
    const colRef = this.db.collection(`Projects/${this.projectId}/ActionLogs`);
    await colRef.add(data);

    const metaStr = options?.metadata ? stringifyObj(options.metadata) : '';
    console.log(`[${data.timestamp.toMillis()}] action: ${action} ${metaStr}`);

    // Call the `onAction()` callback from cmsPlugin().
    const cmsPluginConfig = this.cmsPlugin.getConfig();
    if (cmsPluginConfig.onAction) {
      try {
        cmsPluginConfig.onAction(data);
      } catch (err) {
        console.error(err);
      }
    }

    // Dispatch to notification services' `onAction` hooks.
    const notifications = cmsPluginConfig.notifications;
    if (notifications && notifications.length > 0) {
      const ctx = {
        rootConfig: this.rootConfig,
        cmsClient: this,
        user: data.by ? {email: data.by} : undefined,
      };
      for (const service of notifications) {
        if (!service.onAction) {
          continue;
        }
        try {
          await service.onAction(ctx, data);
        } catch (err) {
          console.error(
            `notification service "${service.id}" onAction failed:`,
            err
          );
        }
      }
    }
  }

  /**
   * Queues an email in the `Projects/${projectId}/Emails` collection in
   * firestore, which is processed by the Root.js email service
   * (`apps/root-services`). Returns the id of the queued email doc.
   *
   * Delivery is asynchronous: the email service sends pending emails when its
   * `/_/send_emails` endpoint is called (typically via a cron). Pass the
   * `emailService` option to notify the service right away.
   */
  async sendEmail(options: SendEmailOptions): Promise<string> {
    const to = Array.isArray(options.to) ? options.to : [options.to];
    const recipients = to.map((email) => String(email).trim()).filter(Boolean);
    if (recipients.length === 0) {
      throw new Error('missing required: "to"');
    }
    if (!options.subject) {
      throw new Error('missing required: "subject"');
    }
    const gcpProjectId = this.cmsPlugin.getConfig().firebaseConfig.projectId;
    const email: Record<string, any> = {
      status: 'pending',
      createdAt: Timestamp.now(),
      from: options.from || `noreply@${gcpProjectId}.appspotmail.com`,
      to: recipients,
      subject: options.subject,
      // The email service always reads the `body` field, so fall back to a
      // plain-text version of the html body when no body is provided.
      body: options.body ?? htmlToPlainText(options.htmlBody || ''),
    };
    if (options.htmlBody) {
      email.htmlBody = options.htmlBody;
    }
    if (options.expiresAt) {
      email.expiredAt = Timestamp.fromDate(options.expiresAt);
    }
    const colRef = this.db.collection(`Projects/${this.projectId}/Emails`);
    const docRef = await colRef.add(email);
    if (options.emailService) {
      this.notifyEmailService(options.emailService);
    }
    return docRef.id;
  }

  /**
   * Notifies the email service that pending emails are ready for delivery.
   * Fire-and-forget: queued emails are eventually delivered when the email
   * service's cron next runs, even if this request fails.
   */
  private notifyEmailService(emailService: string | boolean) {
    const baseUrl =
      typeof emailService === 'string'
        ? emailService.replace(/\/+$/, '')
        : DEFAULT_EMAIL_SERVICE_URL;
    const params = new URLSearchParams({projectId: this.projectId});
    const url = `${baseUrl}/_/send_emails?${params.toString()}`;
    fetch(url, {signal: AbortSignal.timeout(EMAIL_SERVICE_TIMEOUT_MS)})
      .then(async (res) => {
        if (res.status !== 200) {
          const err = await res.text();
          console.error(`email service returned ${res.status}: ${err}`);
        }
      })
      .catch((err) => {
        console.error('failed to notify the email service:', err);
      });
  }

  /**
   * Returns the dependency graph for a given mode, which tracks reference
   * field usages between docs. Requires the `dependencyGraph` option to be
   * enabled on the cmsPlugin config (the graph is kept up to date by the CMS
   * cron job).
   *
   * Example:
   * ```ts
   * const graph = await cmsClient.getDependencyGraph({mode: 'published'});
   * const depIds = graph.getDependencies(['Pages/index']);
   * // => ['Authors/alice', 'BlogPosts/hello-world', ...]
   * ```
   */
  async getDependencyGraph(options: {mode: DocMode}): Promise<DependencyGraph> {
    // Lazy load the dependency graph module to minimize the amount of code
    // loaded when the client is initialized.
    const {DependencyGraphService} = await import('./dependency-graph.js');
    const service = new DependencyGraphService(this.rootConfig);
    return service.getGraph(options.mode);
  }

  /**
   * Returns the ids of the docs referenced by the given doc(s), i.e. the
   * additional docs that need to be fetched when fetching the given docs.
   * Dependencies are resolved transitively by default (pass
   * `transitive: false` for direct references only).
   *
   * Requires the `dependencyGraph` option to be enabled on the cmsPlugin
   * config.
   *
   * Example:
   * ```ts
   * const depIds = await cmsClient.getDocDependencies(['Pages/index'], {
   *   mode: 'published',
   * });
   * const req = cmsClient.createBatchRequest({mode: 'published'});
   * req.addDoc('Pages/index');
   * depIds.forEach((docId) => req.addDoc(docId));
   * const res = await req.fetch();
   * ```
   */
  async getDocDependencies(
    docIds: string | string[],
    options: {mode: DocMode; transitive?: boolean}
  ): Promise<string[]> {
    const graph = await this.getDependencyGraph({mode: options.mode});
    return graph.getDependencies(docIds, {transitive: options.transitive});
  }

  /**
   * Returns the dependency graph service when the feature is enabled, or
   * `null` otherwise.
   */
  private async getDependencyGraphService(): Promise<DependencyGraphService | null> {
    const {DependencyGraphService} = await import('./dependency-graph.js');
    const service = new DependencyGraphService(this.rootConfig);
    return service.isEnabled() ? service : null;
  }

  /**
   * Builds the dependency graph writes for a set of docs being published.
   * Returns an empty list when the feature is disabled or the graph is not in
   * use. Errors are logged and swallowed so a graph failure never blocks
   * publishing (the CMS cron reconciles the graph).
   */
  private async buildDependencyGraphPublishOps(
    docs: Array<{collection: string; slug: string; fields?: any}>
  ): Promise<DependencyGraphBatchOp[]> {
    try {
      const service = await this.getDependencyGraphService();
      if (!service) {
        return [];
      }
      return await service.buildPublishBatchOps(docs);
    } catch (err) {
      console.error('failed to build dependency graph updates:');
      console.error(String(err.stack || err));
      return [];
    }
  }

  /**
   * Builds the dependency graph writes for a set of docs being unpublished.
   * See `buildDependencyGraphPublishOps()`.
   */
  private async buildDependencyGraphUnpublishOps(
    docs: Array<{collection: string; slug: string}>
  ): Promise<DependencyGraphBatchOp[]> {
    try {
      const service = await this.getDependencyGraphService();
      if (!service) {
        return [];
      }
      return await service.buildUnpublishBatchOps(docs);
    } catch (err) {
      console.error('failed to build dependency graph updates:');
      console.error(String(err.stack || err));
      return [];
    }
  }

  /**
   * Commits dependency graph ops in dedicated write batch(es) so they never
   * push a doc publish/unpublish batch over Firestore's transaction limits,
   * and invalidates the in-process graph cache if any batch committed.
   */
  private async commitDependencyGraphOps(
    depGraphOps: DependencyGraphBatchOp[]
  ): Promise<void> {
    if (depGraphOps.length === 0) {
      return;
    }
    const depGraphWriter = new AdminBatchWriter(this.db);
    try {
      for (const op of depGraphOps) {
        await depGraphWriter.addGroup((batch) => {
          op(batch as unknown as WriteBatch);
        });
      }
      await depGraphWriter.flush();
    } finally {
      if (depGraphWriter.committedCount > 0) {
        await this.invalidateDependencyGraphCache();
      }
    }
  }

  /**
   * Invalidates the in-process dependency graph cache after publish or
   * unpublish batch commits complete.
   */
  private async invalidateDependencyGraphCache(): Promise<void> {
    try {
      const service = await this.getDependencyGraphService();
      service?.invalidateCache();
    } catch (err) {
      console.error('failed to invalidate dependency graph cache:');
      console.error(String(err.stack || err));
    }
  }

  /**
   * Creates a batch request that is capable of fetching one or more docs,
   * corresponding translations, and dataSources.
   */
  createBatchRequest(options: BatchRequestOptions): BatchRequest {
    return new BatchRequest(this, options);
  }
}

/**
 * Returns true if the `data` is a rich text data object.
 */
export function isRichTextData(data: any) {
  // The rich text data format (originally from editorjs) is
  // something like:
  //  {
  //   "time": 1721761211720,
  //   "version": "2.28.2",
  //   "blocks": [...]
  // }
  return Boolean(
    isObject(data) && Array.isArray(data.blocks) && data.time && data.version
  );
}

export function getCmsPlugin(rootConfig: RootConfig): CMSPlugin {
  const plugins: Plugin[] = rootConfig.plugins || [];
  const plugin = plugins.find((plugin) => plugin.name === 'root-cms');
  if (!plugin) {
    throw new Error('could not find root-cms plugin config in root.config.ts');
  }
  return plugin as CMSPlugin;
}

/**
 * Walks the data tree and converts any array of objects into "array objects"
 * for storage in firestore.
 */
export function marshalData(data: any): any {
  // Avoid changing the format of rich text data.
  if (isRichTextData(data)) {
    return data;
  }

  const result: any = {};
  for (const key in data) {
    const val = data[key];
    if (typeof val?.toMillis === 'function') {
      // Keep timestamps, like `unmarshalData()` they're detected by `toMillis`.
      result[key] = val;
    } else if (isArrayObject(val)) {
      const repaired = repairStoredArrayObject(val)!;
      const marshaled: ArrayObject = {_array: [...repaired.value._array]};
      for (const arrayKey of marshaled._array) {
        const item = repaired.value[arrayKey];
        marshaled[arrayKey] = isObject(item) ? marshalData(item) : item;
      }
      result[key] = marshaled;
    } else if (isObject(val)) {
      result[key] = marshalData(val);
    } else if (Array.isArray(val)) {
      if (val.length > 0 && val.some((item) => isObject(item))) {
        const items = val.map((item) => {
          if (isObject(item)) {
            return marshalData(item);
          }
          return item;
        });
        result[key] = toArrayObject(items);
      } else {
        result[key] = val;
      }
    } else {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Walks the data tree and converts any Timestamp objects to millis and any
 * _array maps to normal arrays.
 *
 * E.g.:
 *
 * normalizeData({
 *   sys: {modifiedAt: Timestamp(123)},
 *   fields: {
 *     _array: ['asdf'],
 *     asdf: {title: 'hello'}
 *   }
 * })
 * // => {sys: {modifiedAt: 123}, fields: {foo: [{title: 'hello'}]}}
 */
export function unmarshalData(data: any): any {
  const result: any = {};
  for (const key in data) {
    const val = data[key];
    if (isObject(val)) {
      if (val.toMillis) {
        result[key] = val.toMillis();
      } else if (Object.hasOwn(val, '_array') && Array.isArray(val._array)) {
        const arr = val._array.map((arrayKey: string) => {
          return {
            ...unmarshalData(val[arrayKey] || {}),
            _arrayKey: arrayKey,
          };
        });
        result[key] = arr;
      } else {
        result[key] = unmarshalData(val);
      }
    } else {
      result[key] = val;
    }
  }
  return result;
}

/**
 * Checks if a value is defined (not undefined and not null).
 *
 * @param value - The value to check
 * @returns True if the value is defined, false otherwise
 */
function isDef(value: any): boolean {
  return value !== undefined && value !== null;
}

/**
 * Converts a value to a Firestore Timestamp.
 *
 * @param value - The value to convert (Timestamp, number, or Date)
 * @param fieldName - The name of the field (for error messages)
 * @returns A Firestore Timestamp object
 * @throws Error if the value cannot be converted to a Timestamp
 */
function convertToTimestamp(value: any, fieldName: string): Timestamp {
  // If it's already a Timestamp, return it.
  if (
    value &&
    typeof value === 'object' &&
    typeof value.toMillis === 'function'
  ) {
    return value;
  }
  // If it's a number (milliseconds), convert to Timestamp.
  if (typeof value === 'number') {
    return Timestamp.fromMillis(value);
  }
  // If it's a Date, convert to Timestamp.
  if (value instanceof Date) {
    return Timestamp.fromDate(value);
  }
  // Otherwise, it's invalid.
  throw new Error(
    `Invalid timestamp for ${fieldName}: expected Timestamp, number, or Date, got ${typeof value}`
  );
}

/**
 * Validates and normalizes sys fields to ensure data integrity.
 * Converts timestamp numbers to Firestore Timestamp objects and sets defaults for missing fields.
 * @throws Error if sys fields are invalid.
 */
function validateSysFields(sys: any, defaultUser: string): any {
  if (!sys || typeof sys !== 'object') {
    throw new Error('sys must be an object');
  }

  const result: any = {...sys};

  // Set default values for required timestamp fields if not provided.
  const now = Timestamp.now();
  if (isDef(result.createdAt)) {
    result.createdAt = convertToTimestamp(result.createdAt, 'sys.createdAt');
  } else {
    result.createdAt = now;
  }

  if (isDef(result.modifiedAt)) {
    result.modifiedAt = convertToTimestamp(result.modifiedAt, 'sys.modifiedAt');
  } else {
    result.modifiedAt = now;
  }

  // Validate and normalize optional timestamp fields.
  const optionalTimestampFields = ['firstPublishedAt', 'publishedAt'];
  for (const field of optionalTimestampFields) {
    if (isDef(sys[field])) {
      result[field] = convertToTimestamp(sys[field], `sys.${field}`);
    }
  }

  // Set default values for required string fields if not provided.
  if (!result.createdBy || typeof result.createdBy !== 'string') {
    result.createdBy = defaultUser;
  }
  if (!result.modifiedBy || typeof result.modifiedBy !== 'string') {
    result.modifiedBy = defaultUser;
  }

  // Validate optional string fields.
  const optionalStringFields = ['firstPublishedBy', 'publishedBy'];
  for (const field of optionalStringFields) {
    if (isDef(sys[field])) {
      if (typeof sys[field] !== 'string') {
        throw new Error(
          `Invalid sys.${field}: expected string, got ${typeof sys[field]}`
        );
      }
    }
  }

  // Validate publishingLocked if present.
  if (isDef(sys.publishingLocked)) {
    if (typeof sys.publishingLocked !== 'object') {
      throw new Error('Invalid sys.publishingLocked: expected object or null');
    }
    if (isDef(sys.publishingLocked.until)) {
      result.publishingLocked = {
        ...sys.publishingLocked,
        until: convertToTimestamp(
          sys.publishingLocked.until,
          'sys.publishingLocked.until'
        ),
      };
    }
  }

  // Set default locales if not provided.
  if (isDef(result.locales)) {
    if (!Array.isArray(result.locales)) {
      throw new Error('Invalid sys.locales: expected array');
    }
    if (!result.locales.every((locale: any) => typeof locale === 'string')) {
      throw new Error('Invalid sys.locales: all items must be strings');
    }
  } else {
    result.locales = ['en'];
  }

  return result;
}

/** @deprecated Use `unmarshalData()` instead. */
export function normalizeData(data: any): any {
  return unmarshalData(data);
}

export interface ArrayObject {
  [key: string]: any;
  _array: string[];
}

/**
 * Serializes an array into an `ArrayObject`, e.g.:
 *
 * ```
 * marshalArray([1, 2, 3])
 * // => {a: 1, b: 2, c: 3, _array: ['a', 'b', 'c']}
 * ```
 *
 * This database storage method makes it easier to update a single field in a
 * deeply nested array object.
 */
export function toArrayObject(arr: any[]): ArrayObject {
  if (!Array.isArray(arr)) {
    return arr;
  }
  const arrObject: ArrayObject = {_array: []};
  const usedKeys = new Set<string>();
  for (const item of arr) {
    const itemKey = isObject(item) ? item._arrayKey : undefined;
    let key =
      testValidArrayKey(itemKey) && !usedKeys.has(itemKey)
        ? itemKey
        : generateArrayKey();
    while (usedKeys.has(key)) {
      key = generateArrayKey();
    }
    usedKeys.add(key);
    let cleaned = item;
    if (isObject(item) && '_arrayKey' in item) {
      cleaned = {...item};
      delete cleaned._arrayKey;
    }
    arrObject[key] = cleaned;
    arrObject._array.push(key);
  }
  return arrObject;
}

export const marshalArray = toArrayObject;

/**
 * Converts an `ArrayObject` to a normal array.
 */
export function unmarshalArray(arrObject: ArrayObject): any[] {
  if (!Array.isArray(arrObject?._array)) {
    return [];
  }
  const arr = arrObject._array.map((k: string) => arrObject[k]);
  return arr;
}

function isObject(data: any): boolean {
  return typeof data === 'object' && !Array.isArray(data) && data !== null;
}

/**
 * Returns true if an interval-scheduled data source is due for sync, i.e. at
 * least `interval` units of time have elapsed since the last sync.
 */
function isIntervalDue(
  cron: DataSourceCron,
  lastSyncMs: number,
  now: number
): boolean {
  // Normalize and validate the interval value.
  const interval = Number(cron.interval);
  if (
    !cron.unit ||
    !Number.isFinite(interval) ||
    interval <= 0 ||
    !Number.isInteger(interval)
  ) {
    return false;
  }

  // Calculate the interval in milliseconds.
  let intervalMs = interval;
  switch (cron.unit) {
    case 'minutes':
      intervalMs *= 60 * 1000;
      break;
    case 'hours':
      intervalMs *= 60 * 60 * 1000;
      break;
    case 'days':
      intervalMs *= 24 * 60 * 60 * 1000;
      break;
    default:
      return false;
  }

  // Guard against future syncedAt values (e.g., from skewed client clocks) so
  // that now - lastSyncMs does not become negative and block scheduling.
  const normalizedLastSyncMs = lastSyncMs > now ? now : lastSyncMs;
  return now - normalizedLastSyncMs >= intervalMs;
}

/**
 * Parses a Google Sheets URL and returns the spreadsheetId and gid.
 *
 * Expects a URL in the format:
 * `https://docs.google.com/spreadsheets/d/<spreadsheetId>/edit#gid=<gid>`
 */
export function parseSpreadsheetUrl(
  url: string
): {spreadsheetId: string; gid: number} | null {
  if (!url || !url.startsWith('https://docs.google.com/spreadsheets/d/')) {
    return null;
  }
  const parts = url.split('/');
  const dIndex = parts.indexOf('d');
  if (dIndex === -1 || dIndex + 1 >= parts.length) {
    return null;
  }
  const spreadsheetId = parts[dIndex + 1]?.split(/[?#]/)[0];
  if (!spreadsheetId) {
    return null;
  }
  let gid = 0;
  const gidMatch = url.match(/[#?&]gid=(\d+)/);
  if (gidMatch && gidMatch[1]) {
    gid = parseInt(gidMatch[1], 10);
  }
  return {spreadsheetId, gid};
}

/**
 * Decodes the `email` claim from a JWT `id_token` if present.
 */
function decodeEmailFromIdToken(
  idToken: string | undefined
): string | undefined {
  if (!idToken || typeof idToken !== 'string') {
    return undefined;
  }
  const parts = idToken.split('.');
  if (parts.length < 2) {
    return undefined;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], 'base64url').toString('utf8')
    );
    if (typeof payload?.email === 'string' && payload.email) {
      return payload.email;
    }
  } catch {
    // Ignore malformed JWT payloads.
  }
  return undefined;
}

/**
 * Runs a `gcloud` CLI command and returns trimmed stdout, or `undefined` if
 * `gcloud` is not installed or the command fails.
 */
function runGcloudCommand(args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      'gcloud',
      args,
      {timeout: GCLOUD_CLI_TIMEOUT_MS},
      (err, stdout) => {
        if (err) {
          resolve(undefined);
          return;
        }
        const trimmed = String(stdout || '').trim();
        resolve(trimmed || undefined);
      }
    );
  });
}

/**
 * Attempts to read an OAuth2 access token from the active `gcloud` CLI user
 * session (`gcloud auth print-access-token`).
 */
async function getGcloudCliAccessToken(): Promise<string | undefined> {
  return await runGcloudCommand(['auth', 'print-access-token', '--quiet']);
}

/**
 * Reads a `gcloud` configuration property (such as `account` or `project`).
 */
async function getGcloudCliConfigValue(
  key: 'account' | 'project'
): Promise<string | undefined> {
  const val = await runGcloudCommand(['config', 'get-value', key, '--quiet']);
  if (!val || val === '(unset)') {
    return undefined;
  }
  return val;
}

/** Parses a JSON string, returning `null` on failure. */
function parseJsonSafe(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Extracts structured error reasons and message from a Google API JSON error
 * response body.
 */
function extractGoogleApiErrorDetails(errJson: any): {
  message: string;
  status: string;
  reasons: string[];
} {
  const errObj = errJson?.error;
  if (!errObj || typeof errObj !== 'object') {
    return {message: '', status: '', reasons: []};
  }
  const message = typeof errObj.message === 'string' ? errObj.message : '';
  const status = typeof errObj.status === 'string' ? errObj.status : '';
  const reasons: string[] = [];
  if (Array.isArray(errObj.errors)) {
    for (const item of errObj.errors) {
      if (typeof item?.reason === 'string') {
        reasons.push(item.reason);
      }
    }
  }
  if (Array.isArray(errObj.details)) {
    for (const detail of errObj.details) {
      if (typeof detail?.reason === 'string') {
        reasons.push(detail.reason);
      }
    }
  }
  return {message, status, reasons};
}

/**
 * Returns true if the Google API response indicates the access token lacks the
 * required Google Sheets OAuth scope.
 */
function isInsufficientScopeError(
  httpStatus: number,
  errJson: any,
  errText: string
): boolean {
  if (httpStatus !== 403) {
    return false;
  }
  const {message, reasons} = extractGoogleApiErrorDetails(errJson);
  if (
    reasons.some(
      (r) =>
        r.toUpperCase() === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' ||
        r.toLowerCase() === 'insufficientpermissions'
    )
  ) {
    return true;
  }
  const combined = `${message} ${errText}`.toLowerCase();
  return combined.includes('insufficient authentication scopes');
}

/**
 * Returns true if a 403 response indicates the Google Sheets API is disabled on
 * the quota project or the quota project is missing / denied.
 */
function isQuotaOrServiceDisabledError(errJson: any, errText: string): boolean {
  const {message, reasons} = extractGoogleApiErrorDetails(errJson);
  const upperReasons = reasons.map((r) => r.toUpperCase());
  if (
    upperReasons.some(
      (r) =>
        r === 'SERVICE_DISABLED' ||
        r === 'ACCESSNOTCONFIGURED' ||
        r === 'USER_PROJECT_DENIED' ||
        r === 'BILLING_DISABLED'
    )
  ) {
    return true;
  }
  const lower = `${message} ${errText}`.toLowerCase();
  return (
    lower.includes('has not been used in project') ||
    lower.includes('sheets.googleapis.com') ||
    lower.includes('requires a quota project') ||
    lower.includes('authenticated using end user credentials')
  );
}

/**
 * Formats a user-friendly, actionable error message when a Google Sheets API
 * request fails.
 */
export function formatGsheetApiError(options: {
  status: number;
  errJson: any;
  errText: string;
  dataSource: DataSource;
  spreadsheetId: string;
  auth: GsheetAuthInfo;
  configuredProjectId?: string;
}): string {
  const {
    status,
    errJson,
    errText,
    dataSource,
    spreadsheetId,
    auth,
    configuredProjectId,
  } = options;
  const {message: apiMessage} = extractGoogleApiErrorDetails(errJson);

  if (isInsufficientScopeError(status, errJson, errText)) {
    return [
      `Failed to sync Google Sheet data source "${dataSource.id}": Google Cloud credentials are missing the Google Sheets scope.`,
      '',
      'Application Default Credentials do not include Google Sheets access by default.',
      'Re-authenticate with the Google Sheets read-only scope by running:',
      `  ${GCLOUD_GSHEET_LOGIN_COMMAND}`,
    ].join('\n');
  }

  if (status === 403 && isQuotaOrServiceDisabledError(errJson, errText)) {
    const projectHint =
      auth.quotaProjectId || configuredProjectId || '<YOUR_GCP_PROJECT_ID>';
    return [
      `Failed to sync Google Sheet data source "${dataSource.id}": the Google Sheets API is not enabled or a quota project is not configured for project "${projectHint}".`,
      ...(apiMessage ? [`Details: ${apiMessage}`] : []),
      '',
      'To fix this:',
      '1. Enable the Google Sheets API on your Google Cloud project:',
      `   gcloud services enable sheets.googleapis.com --project=${projectHint}`,
      `   (or https://console.cloud.google.com/apis/library/sheets.googleapis.com?project=${projectHint})`,
      '2. Ensure your Application Default Credentials have a quota project set:',
      `   gcloud auth application-default set-quota-project ${projectHint}`,
    ].join('\n');
  }

  if (status === 403) {
    const who = auth.accountEmail
      ? `your authenticated Google account (${auth.accountEmail})`
      : 'your authenticated gcloud user account or service account';
    return [
      `Failed to sync Google Sheet data source "${dataSource.id}": permission denied accessing spreadsheet "${spreadsheetId}" (${dataSource.url}).`,
      ...(apiMessage ? [`Details: ${apiMessage}`] : []),
      '',
      `Make sure the Google Sheet is shared (at least "Viewer" access) with ${who}.`,
    ].join('\n');
  }

  if (status === 401) {
    return [
      `Failed to sync Google Sheet data source "${dataSource.id}": Google Cloud access token is invalid or expired${apiMessage ? ` (${apiMessage})` : ''}.`,
      '',
      'Re-authenticate by running:',
      `  ${GCLOUD_GSHEET_LOGIN_COMMAND}`,
    ].join('\n');
  }

  if (status === 404) {
    return [
      `Failed to sync Google Sheet data source "${dataSource.id}": spreadsheet "${spreadsheetId}" was not found (${dataSource.url}).`,
      'Verify that the Google Sheet URL is correct and the spreadsheet has not been deleted.',
    ].join('\n');
  }

  if (status === 429) {
    return (
      `Failed to sync Google Sheet data source "${dataSource.id}": ` +
      `Google Sheets API rate limit exceeded${apiMessage ? ` (${apiMessage})` : ''}. ` +
      'Wait a moment and try again.'
    );
  }

  const detail = apiMessage || errText.trim() || `HTTP ${status}`;
  return `Failed to sync Google Sheet data source "${dataSource.id}" (HTTP ${status}): ${detail}`;
}

/**
 * Converts a translations map from `loadTranslations()` to a map of source to
 * translated string for a particular locale.
 *
 * The locale is either a single locale (e.g. `"fr"`), which falls back to
 * `en` and then the source string, or an ordered fallback chain (e.g.
 * `["en-CA", "en-GB", "en"]`) where the first locale with a translation wins
 * before falling back to the source string. Use `resolveLocaleFallbacks()`
 * to build the chain from the `i18n.fallbacks` config:
 *
 * ```ts
 * const fallbackLocales = resolveLocaleFallbacks(rootConfig.i18n, 'en-CA');
 * const translations = translationsForLocale(translationsMap, fallbackLocales);
 * ```
 *
 * Returns a map like:
 * ```
 * {
 *   "Hello": "Bonjour",
 * }
 * ```
 */
export function translationsForLocale(
  translationsMap: TranslationsMap,
  locale: string | string[]
): LocaleTranslations {
  const fallbackLocales = Array.isArray(locale) ? locale : [locale, 'en'];
  const localeTranslations: LocaleTranslations = {};
  Object.values(translationsMap).forEach((string) => {
    const source = string.source;
    let translation = source;
    for (const fallbackLocale of fallbackLocales) {
      if (string[fallbackLocale]) {
        translation = string[fallbackLocale];
        break;
      }
    }
    localeTranslations[source] = translation;
  });
  return localeTranslations;
}

/**
 * Converts an HTML string to a rough plain-text equivalent. Used as a
 * fallback for the plain-text body of emails that only provide an HTML body.
 */
function htmlToPlainText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|table|ul|ol|blockquote|pre)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** A pretty printer for JavaScript objects. */
function stringifyObj(obj: any) {
  function format(obj: any): string {
    if (obj === null) {
      return 'null';
    }
    if (typeof obj === 'undefined') {
      return 'undefined';
    }
    if (typeof obj === 'string') {
      return `"${obj.replaceAll('"', '\\"')}"`;
    }
    if (typeof obj !== 'object') {
      return String(obj);
    }
    if (Array.isArray(obj)) {
      return `[${obj.map(format).join(', ')}]`;
    }
    const entries: string[] = Object.entries(obj).map(([key, value]) => {
      return `${key}: ${format(value)}`;
    });
    return `{${entries.join(', ')}}`;
  }
  return format(obj);
}

/**
 * Parses a docId (e.g. `Pages/foo`) and returns the `collection` and `slug`.
 */
export function parseDocId(docId: string) {
  const sepIndex = docId.indexOf('/');
  if (sepIndex <= 0) {
    throw new Error(`invalid doc id: ${docId}`);
  }
  const collection = docId.slice(0, sepIndex);
  const slug = normalizeSlug(docId.slice(sepIndex + 1));
  if (!collection || !slug) {
    throw new Error(`invalid doc id: ${docId}`);
  }
  return {collection, slug};
}

/**
 * Normalizes a doc id's slug (e.g. "Pages/foo/bar" -> "Pages/foo--bar"), or
 * returns the id as-is if it isn't a valid doc id.
 */
function normalizeDocId(docId: string): string {
  try {
    const {collection, slug} = parseDocId(docId);
    return `${collection}/${slug}`;
  } catch {
    return docId;
  }
}

export interface BatchRequestOptions {
  mode: 'draft' | 'published';
  /**
   * Whether to automatically fetch translations for the docs retrieved in the
   * request (including docs returned by queries).
   */
  translate?: boolean;
  /**
   * Locales to fetch translations for. Each locale is expanded through its
   * fallback chain (per the `i18n.fallbacks` config). Defaults to the locales
   * configured in `i18n.locales`.
   */
  locales?: string[];
}

export interface BatchRequestQuery {
  queryId: string;
  collectionId: string;
  queryOptions?: BatchRequestQueryOptions;
}

export interface BatchRequestQueryOptions {
  offset?: number;
  limit?: number;
  orderBy?: string;
  orderByDirection?: 'asc' | 'desc';
  query?: (query: Query) => Query;
}

export class BatchRequest {
  cmsClient: RootCMSClient;
  private options: BatchRequestOptions;
  private db: Firestore;
  private docIds: string[] = [];
  private dataSourceIds: string[] = [];
  private queries: BatchRequestQuery[] = [];
  private translationsIds: string[] = [];
  /**
   * Translations ids auto-collected from query results when
   * `options.translate` is enabled. Kept separate from the explicitly-added
   * ids so that the merge order is deterministic (generic translations first,
   * doc-specific translations last).
   */
  private queryTranslationsIds: string[] = [];
  /** Translations ids auto-collected from `addDoc()` docs. */
  private docTranslationsIds: string[] = [];

  constructor(cmsClient: RootCMSClient, options: BatchRequestOptions) {
    this.cmsClient = cmsClient;
    this.db = cmsClient.db;
    this.options = options;
  }

  /**
   * Adds a doc to the batch request.
   */
  addDoc(docId: string) {
    this.docIds.push(docId);
  }

  /**
   * Adds a data source to the batch request.
   */
  addDataSource(dataSourceId: string) {
    this.dataSourceIds.push(dataSourceId);
  }

  /**
   * Adds a collection-based query to the batch request.
   */
  addQuery(
    queryId: string,
    collectionId: string,
    queryOptions?: BatchRequestQueryOptions
  ) {
    this.queries.push({
      queryId: queryId,
      collectionId: collectionId,
      queryOptions: queryOptions,
    });
  }

  /**
   * Adds a translations doc to the request.
   */
  addTranslations(translationsId: string) {
    this.translationsIds.push(translationsId);
  }

  /**
   * Fetches data from the DB.
   */
  async fetch(): Promise<BatchResponse> {
    const res = this.createResponse();

    const promises: Array<Promise<unknown>> = [
      this.fetchDocs(res),
      this.fetchQueries(res),
      this.fetchDataSources(res),
    ];
    // If `options.translate` is disabled, any explicitly-added translations
    // can be fetched in parallel with the other docs.
    if (!this.options.translate && this.translationsIds.length > 0) {
      promises.push(this.fetchTranslations(res));
    }

    await Promise.all(promises);

    // If `options.translate` is enabled, `fetchDocs()` and `fetchQueries()`
    // auto-collect each doc's translations id, so translations are fetched
    // after all the other docs are fetched.
    if (this.options.translate) {
      await this.fetchTranslations(res);
    }

    return res;
  }

  /**
   * Fetches the docs, queries and data sources in the request, but not the
   * translations. Use this with `fetchTranslations()` to defer loading
   * translations until the locale is known, e.g.:
   *
   * ```ts
   * const req = cmsClient.createBatchRequest({mode, translate: true});
   * req.addDoc('Pages/index');
   * req.addTranslations('common');
   * const res = await req.fetchContent();
   * const locale = pickLocale(res.getDoc('Pages/index'));
   * await req.fetchTranslations(res, {locales: [locale]});
   * const translations = res.getTranslations(locale);
   * ```
   */
  async fetchContent(): Promise<BatchResponse> {
    const res = this.createResponse();
    await Promise.all([
      this.fetchDocs(res),
      this.fetchQueries(res),
      this.fetchDataSources(res),
    ]);
    return res;
  }

  private createResponse(): BatchResponse {
    return new BatchResponse(this.cmsClient.rootConfig.i18n || {});
  }

  private async fetchDocs(res: BatchResponse) {
    if (this.docIds.length === 0) {
      return;
    }
    const docRefs = this.docIds.map((docId) => {
      // Use `parseDocId()` so slugs containing slashes are supported.
      const {collection, slug} = parseDocId(docId);
      return this.cmsClient.dbDocRef(collection, slug, {
        mode: this.options.mode,
      });
    });
    const docs = await this.cmsClient.getAllData(docRefs, {
      mode: this.options.mode,
    });
    this.docIds.forEach((docId, i) => {
      const data = docs[i];
      if (!data) {
        console.warn(`doc "${docId}" does not exist`);
        return;
      }
      const docData = this.cmsClient.overlayDoc(unmarshalData(data)) as Doc;
      res.docs[docId] = docData;

      if (this.options.translate) {
        this.docTranslationsIds.push(docId);
      }
    });
  }

  private async fetchQueries(res: BatchResponse) {
    if (this.queries.length === 0) {
      return;
    }
    const mode = this.options.mode;

    const handleQuery = async (queryItem: BatchRequestQuery) => {
      const docsPath = this.cmsClient.dbCollectionDocsPath(
        queryItem.collectionId,
        {mode}
      );
      const queryOptions = queryItem.queryOptions || {};
      let query: Query = this.db.collection(docsPath);
      if (queryOptions.limit) {
        query = query.limit(queryOptions.limit);
      }
      if (queryOptions.offset) {
        query = query.offset(queryOptions.offset);
      }
      if (queryOptions.orderBy) {
        query = query.orderBy(
          queryOptions.orderBy,
          queryOptions.orderByDirection
        );
      }
      if (queryOptions.query) {
        query = queryOptions.query(query);
      }
      // Queries with a `query` fn can't be keyed, so they're never cached.
      const cacheKey = queryOptions.query
        ? null
        : [
            docsPath,
            queryOptions.limit,
            queryOptions.offset,
            queryOptions.orderBy,
            queryOptions.orderByDirection,
          ];
      const results = await this.cmsClient.getQueryData(query, {
        mode,
        cacheKey,
      });
      const docs: Doc[] = [];
      results.forEach((data) => {
        const doc = this.cmsClient.overlayDoc(unmarshalData(data)) as Doc;
        docs.push(doc);
        // Based on the results of the query, fetch the corresponding
        // translations for each doc.
        if (this.options.translate && doc.id) {
          this.queryTranslationsIds.push(doc.id);
        }
      });
      res.queries[queryItem.queryId] = docs;
    };

    await Promise.all(this.queries.map((queryItem) => handleQuery(queryItem)));
  }

  private async fetchDataSources(res: BatchResponse) {
    if (this.dataSourceIds.length === 0) {
      return;
    }
    const docRefs = this.dataSourceIds.map((dataSourceId) => {
      return this.cmsClient.dbDataSourceDataRef(dataSourceId, {
        mode: this.options.mode,
      });
    });
    const docs = await this.cmsClient.getAllData(docRefs, {
      mode: this.options.mode,
      cacheType: 'dataSource',
    });
    this.dataSourceIds.forEach((dataSourceId, i) => {
      const data = docs[i];
      if (!data) {
        console.warn(`"data source "${dataSourceId}" does not exist`);
        return;
      }
      res.dataSources[dataSourceId] = data as DataSourceData;
    });
  }

  /**
   * Fetches translations into `res` for the explicitly-added translations ids
   * and, when `options.translate` is enabled, the docs fetched so far.
   *
   * `options.locales` overrides the locales set on the request. Each locale
   * is expanded through its fallback chain.
   */
  async fetchTranslations(
    res: BatchResponse,
    options?: {locales?: string[]}
  ): Promise<BatchResponse> {
    // Order the translations ids so that precedence is deterministic:
    // generic translations (e.g. "common") first, docs returned from queries
    // next, and specific docs (e.g. "Pages/index") last.
    const translationsIds = Array.from(
      new Set([
        ...this.translationsIds,
        ...this.queryTranslationsIds,
        ...this.docTranslationsIds,
      ])
    );
    if (translationsIds.length === 0) {
      return res;
    }
    const mode = this.options.mode;
    const project = this.cmsClient.projectId;
    const i18nConfig = this.cmsClient.rootConfig.i18n || {};

    const locales =
      options?.locales || this.options.locales || i18nConfig.locales;
    if (locales && locales.length > 0) {
      // When the locales are known, expand each locale through its fallback
      // chain and fetch the exact locale doc refs with `getAll()`.
      const localeSet = new Set<string>();
      for (const locale of locales) {
        for (const fallback of resolveLocaleFallbacks(i18nConfig, locale)) {
          localeSet.add(fallback);
        }
      }
      const localeDocRefs: Array<{
        translationsId: string;
        locale: string;
        ref: FirebaseFirestore.DocumentReference;
      }> = [];
      for (const translationsId of translationsIds) {
        for (const locale of localeSet) {
          const dbPath = buildTranslationsLocaleDocDbPath({
            project,
            mode,
            id: translationsId,
            locale,
          });
          localeDocRefs.push({
            translationsId,
            locale,
            ref: this.db.doc(dbPath),
          });
        }
      }
      // Fetch the refs in chunks. Missing locale docs are fine (e.g. a
      // translations doc may not have every locale).
      const chunks = chunkArray(localeDocRefs, 300);
      const dataChunks = await Promise.all(
        chunks.map((chunk) =>
          this.cmsClient.getAllData(
            chunk.map((item) => item.ref),
            {mode, cacheType: 'translations'}
          )
        )
      );
      const localeDocsData = dataChunks.flat();
      localeDocRefs.forEach((item, i) => {
        const data = localeDocsData[i];
        const proposed = this.cmsClient.proposal?.localeDocStrings(
          item.translationsId,
          item.locale
        );
        if (!data && !proposed) {
          return;
        }
        const localeDoc = (data || {
          id: item.translationsId,
          locale: item.locale,
          strings: {},
        }) as TranslationsLocaleDoc;
        res.translations[item.translationsId] ??= {};
        res.translations[item.translationsId][item.locale] = proposed
          ? {...localeDoc, strings: {...localeDoc.strings, ...proposed}}
          : localeDoc;
      });
    } else {
      // When the locales are unknown, query the translations locale docs by
      // translations id (chunked due to Firestore's `in` query limits).
      const dbPath = buildTranslationsDbPath({project, mode});
      const collectionRef = this.db.collection(dbPath);
      const results = await Promise.all(
        chunkArray(translationsIds, 10).map((chunk) =>
          this.cmsClient.getQueryData(collectionRef.where('id', 'in', chunk), {
            mode,
            cacheKey: [dbPath, 'id', chunk],
            cacheType: 'translations',
          })
        )
      );
      const localeDocsById: Record<string, TranslationsLocaleDoc[]> = {};
      results.forEach((localeDocs: TranslationsLocaleDoc[]) => {
        localeDocs.forEach((localeDoc) => {
          localeDocsById[localeDoc.id] ??= [];
          localeDocsById[localeDoc.id].push(localeDoc);
        });
      });
      // Store the results in insertion (precedence) order.
      for (const translationsId of translationsIds) {
        for (const localeDoc of localeDocsById[translationsId] || []) {
          const proposed = this.cmsClient.proposal?.localeDocStrings(
            translationsId,
            localeDoc.locale
          );
          res.translations[translationsId] ??= {};
          res.translations[translationsId][localeDoc.locale] = proposed
            ? {...localeDoc, strings: {...localeDoc.strings, ...proposed}}
            : localeDoc;
        }
      }
    }
    return res;
  }
}

export class BatchResponse {
  docs: Record<string, Doc> = {};
  queries: Record<string, Doc[]> = {};
  dataSources: Record<string, DataSourceData> = {};
  /**
   * Translations locale docs retrieved in the request, keyed by translations
   * id then by locale. The ids are in precedence order: generic translations
   * (e.g. "common") first, doc-specific translations last.
   */
  translations: Record<string, Record<string, TranslationsLocaleDoc>> = {};

  private i18nConfig: RootConfig['i18n'];

  constructor(i18nConfig?: RootConfig['i18n']) {
    this.i18nConfig = i18nConfig || {};
  }

  /**
   * Returns a doc added with `addDoc()`, or `null` if it doesn't exist. Slugs
   * with slashes match either form, e.g. "Pages/foo/bar" or "Pages/foo--bar".
   *
   * ```ts
   * const header = res.getDoc<GlobalFields>('Global/header');
   * ```
   */
  getDoc<Fields = any>(docId: string): Doc<Fields> | null {
    if (docId in this.docs) {
      return this.docs[docId];
    }
    const normalizedId = normalizeDocId(docId);
    for (const key in this.docs) {
      if (normalizeDocId(key) === normalizedId) {
        return this.docs[key];
      }
    }
    return null;
  }

  /**
   * Returns the docs for a query added with `addQuery()`, or an empty array if
   * the query has no results.
   *
   * ```ts
   * const posts = res.getQuery<BlogPostsFields>('posts');
   * ```
   */
  getQuery<Fields = any>(queryId: string): Array<Doc<Fields>> {
    return this.queries[queryId] || [];
  }

  /**
   * Returns a data source added with `addDataSource()`, or `null` if it
   * doesn't exist.
   *
   * ```ts
   * const pricing = res.getDataSource<PricingRow[]>('pricing');
   * ```
   */
  getDataSource<T = any>(dataSourceId: string): DataSourceData<T> | null {
    return this.dataSources[dataSourceId] || null;
  }

  /**
   * Returns a map of translations for a given locale or locale fallbacks.
   *
   * The input is either a single locale (e.g. "de"), which is expanded
   * through the fallback chain configured in `i18n.fallbacks`, or an array of
   * locales representing an explicit fallback chain, e.g.
   * `["en-CA", "en-GB", "en"]`.
   *
   * The returned value is a flat map of source string to translated string,
   * e.g.:
   * {"<source>": "<translation>"}
   */
  getTranslations(locale: string | string[]): LocaleTranslations {
    const fallbackLocales = Array.isArray(locale)
      ? locale
      : resolveLocaleFallbacks(this.i18nConfig, locale);

    const translationDocGroups = Object.values(this.translations);
    if (translationDocGroups.length === 0) {
      return {};
    }

    // Merge strings keyed by hash in first-seen doc order so legacy/imported
    // docs sharing a normalized hash preserve the first-seen source string and
    // key order. Tracking the best fallback rank per hash avoids allocating a
    // nested per-locale map for every string while preserving exact fallback
    // priority and later-doc override semantics.
    const byHash = new Map<
      string,
      {source: string; bestRank: number; translation: string}
    >();
    for (let g = 0; g < translationDocGroups.length; g++) {
      const localeDocs = translationDocGroups[g];
      for (const localeKey in localeDocs) {
        const localeDoc = localeDocs[localeKey];
        const strings = localeDoc?.strings;
        if (!strings) {
          continue;
        }
        const rank = fallbackLocales.indexOf(localeDoc.locale);
        for (const hash in strings) {
          const entry = strings[hash];
          const item = byHash.get(hash);
          if (!item) {
            const hasMatch = rank !== -1 && Boolean(entry.translation);
            byHash.set(hash, {
              source: entry.source,
              bestRank: hasMatch ? rank : Infinity,
              translation: hasMatch ? entry.translation : entry.source,
            });
          } else if (
            rank !== -1 &&
            entry.translation &&
            rank <= item.bestRank
          ) {
            item.bestRank = rank;
            item.translation = entry.translation;
          }
        }
      }
    }

    // Convert via a Map + `Object.fromEntries()` so keys like `__proto__`,
    // `constructor`, and `toString` are defined as own properties safely.
    const entries = new Map<string, string>();
    for (const item of byHash.values()) {
      entries.set(item.source, item.translation);
    }
    return Object.fromEntries(entries);
  }
}

const MAX_SCHEDULED_PUBLISH_ERROR_LENGTH = 2000;

/** Extracts a bounded error message from an unknown thrown value. */
function formatScheduledPublishError(err: unknown): string {
  const raw = String((err as Error)?.message || err || 'Unknown error').trim();
  return (raw || 'Unknown error').slice(0, MAX_SCHEDULED_PUBLISH_ERROR_LENGTH);
}

/** Formats a user-facing reason when a scheduled doc is blocked by a lock. */
function formatPublishingLockError(doc: Doc): string {
  const lock = doc.sys?.publishingLocked;
  if (!lock) {
    return 'Publishing is locked.';
  }
  const by = lock.lockedBy ? ` by ${lock.lockedBy}` : '';
  const reason = lock.reason ? `: ${lock.reason}` : '.';
  return `Publishing is locked${by}${reason}`.slice(
    0,
    MAX_SCHEDULED_PUBLISH_ERROR_LENGTH
  );
}

/** Formats per-item errors into a concise summary for cron error reporting. */
function formatBatchErrorSummary(
  errors: Array<{id: string; message: string}>
): string {
  return errors.map((e) => `${e.id} (${e.message})`).join('; ');
}
