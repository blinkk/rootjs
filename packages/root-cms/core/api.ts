import {promises as fs} from 'node:fs';
import path from 'node:path';
import {Server, Request, Response} from '@blinkk/root';
import {multipartMiddleware} from '@blinkk/root/middleware';
import {getAuth} from 'firebase-admin/auth';
import {SEARCH_INDEX_REBUILD_JOB} from '../shared/cron-status.js';
import {MAX_CSV_IMPORT_BYTES} from '../shared/csv.js';
import {
  normalizePublishChecks,
  type PublishCheckLevel,
  type PublishCheckResult,
} from '../shared/publish-checks.js';
import {isValidSnapshotKey} from '../shared/snapshots.js';
import {toTranslationLanguages} from '../shared/translation-languages.js';
import {
  AiToolCallError,
  callAiTool,
  getAiExtensions,
  serializeAiSkills,
  serializeAiSkillSummaries,
  serializeAiTools,
} from './ai-extensions.js';
import {
  buildChatSystemPrompt,
  buildEditSystemPrompt,
  editImage,
  findModel,
  generateAltText,
  generateImage,
  generatePublishMessage,
  getAiConfig,
  normalizeExecutionMode,
  prepareClientModel,
  serializeAiConfig,
  summarizeDiff,
  transformTranslations,
  translateString,
} from './ai.js';
import {
  reconcileUserRoleClaims,
  resolveRoleFromAcl,
  syncUserRoleClaimsByEmail,
} from './auth-claims.js';
import {type CMSCheck} from './checks.js';
import {RootCMSClient, UserRole, parseDocId, unmarshalData} from './client.js';
import {CronStatusService} from './cron-status.js';
import {runCronJobs} from './cron.js';
import {arrayToCsv, csvToArray} from './csv.js';
import {
  DependencyGraphService,
  DependencyGraphRebuildResult,
} from './dependency-graph.js';
import {normalizeErrorReport, resolveStack} from './error-logs.js';
import {normalizeGcsBucketName} from './gcs-permissions.js';
import * as schema from './schema.js';
import {SearchIndexService} from './search-index.js';
import {
  applySecurityRules,
  getSecurityRulesStatus,
  SecurityRulesMergeError,
  stampSecurityRulesVersion,
} from './security.js';
import {CMS_VERSION} from './server-version.js';
import {
  SnapshotBucketPublicError,
  SnapshotValidationError,
  checkSnapshotImageExists,
  readSnapshotImage,
  uploadSnapshotImage,
} from './snapshots.js';
import {type CMSTranslationService} from './translations.js';
import {assertPublicHttpUrl, UnsafeUrlError} from './url-safety.js';

type AppModule = typeof import('./app.js');

/**
 * Maximum number of docs a single `checks.run` request may cover. Releases can
 * contain an unbounded number of docs; this bounds the work a single request
 * can queue up.
 */
const MAX_CHECKS_RUN_DOCS = 500;

/** Number of checks to run in parallel within a `checks.run` request. */
const CHECKS_RUN_CONCURRENCY = 5;

/** Runs `fn` over `items` with at most `concurrency` in flight. */
async function runPool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  const queue = [...items];
  const workers: Promise<void>[] = [];
  const numWorkers = Math.max(1, Math.min(concurrency, queue.length));
  for (let i = 0; i < numWorkers; i++) {
    workers.push(
      (async () => {
        while (queue.length > 0) {
          const item = queue.shift()!;
          await fn(item);
        }
      })()
    );
  }
  await Promise.all(workers);
}

function testValidCollectionId(id: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(id);
}

/**
 * Download hosts the asset sync relay (`assets.sync_proxy`) is allowed to
 * fetch from. Only known sync-provider download hosts belong here -- the
 * relay must never become a general-purpose proxy.
 */
const SYNC_PROXY_ALLOWED_HOSTS: RegExp[] = [
  // Figma image render/export buckets, e.g.
  // `figma-alpha-api.s3.us-west-2.amazonaws.com`.
  /^figma-[a-z0-9-]+\.s3([.-][a-z0-9-]+)*\.amazonaws\.com$/,
  // Figma-owned download hosts, e.g. `s3-alpha.figma.com`.
  /(^|\.)figma\.com$/,
];

/** Max response size the asset sync relay will forward (100MB). */
const SYNC_PROXY_MAX_BYTES = 100 * 1024 * 1024;

/** The only sign-in provider the CMS uses. */
const GOOGLE_PROVIDER_ID = 'google.com';

/** Max identifiers accepted by a single `auth.getUsers()` call. */
const GET_USERS_BATCH_SIZE = 100;

/** Max emails `users.sign_in_status` will look up in one request. */
const MAX_SIGN_IN_STATUS_EMAILS = 500;

/** Whether an email has a Google sign-in link that could be reset. */
interface SignInStatus {
  /** True if a Firebase Auth account exists for the email. */
  exists: boolean;
  /** True if that account has a Google provider linked to it. */
  hasGoogleLink: boolean;
}

/**
 * Normalizes an email from a request body. Returns null when the value isn't a
 * usable address, including the `*@example.com` wildcards used to share a
 * project with a whole domain -- those map to no account at all.
 */
function normalizeUserEmail(value: unknown): string | null {
  const email = String(value || '')
    .trim()
    .toLowerCase();
  if (!email || !email.includes('@') || email.startsWith('*@')) {
    return null;
  }
  return email;
}

/**
 * Verifies that the request comes from a signed-in project ADMIN, responding
 * with the appropriate status when it doesn't. Returns the admin's email when
 * the caller may proceed, or null when a response has already been sent.
 */
async function verifyAdminRequest(
  req: Request,
  res: Response,
  cmsClient: RootCMSClient
): Promise<string | null> {
  const email = req.user?.email;
  if (!email) {
    res.status(401).json({success: false, error: 'UNAUTHORIZED'});
    return null;
  }
  try {
    const role = await cmsClient.getUserRole(email);
    if (role !== 'ADMIN') {
      res.status(403).json({success: false, error: 'FORBIDDEN'});
      return null;
    }
  } catch (err) {
    console.error(err.stack || err);
    res.status(500).json({success: false, error: 'UNKNOWN'});
    return null;
  }
  return email;
}

type DocVersion = 'draft' | 'published';

interface BuildDocDiffOptions {
  beforeVersion: DocVersion;
  afterVersion: DocVersion;
}

interface DocDiffPayload {
  before: Record<string, any> | null;
  after: Record<string, any> | null;
}

async function buildDocDiffPayload(
  cmsClient: RootCMSClient,
  docId: string,
  options: BuildDocDiffOptions
): Promise<DocDiffPayload> {
  const [before, after] = await Promise.all([
    readDocVersionFields(cmsClient, docId, options.beforeVersion),
    readDocVersionFields(cmsClient, docId, options.afterVersion),
  ]);
  return {before, after};
}

async function readDocVersionFields(
  cmsClient: RootCMSClient,
  docId: string,
  version: DocVersion
): Promise<Record<string, any> | null> {
  const {collection, slug} = parseDocId(docId);
  const doc = await cmsClient.getRawDoc(collection, slug, {mode: version});
  if (!doc) {
    return null;
  }
  const fields = unmarshalData(doc.fields || {});
  return removeArrayKeys(fields);
}

function removeArrayKeys(data: any): any {
  if (Array.isArray(data)) {
    return data.map((item) => removeArrayKeys(item));
  }
  if (isRecord(data)) {
    const result: Record<string, any> = {};
    for (const [key, value] of Object.entries(data)) {
      if (key === '_arrayKey') {
        continue;
      }
      result[key] = removeArrayKeys(value);
    }
    return result;
  }
  return data;
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null;
}

function isDocVersion(value: unknown): value is DocVersion {
  return value === 'draft' || value === 'published';
}

export interface ApiOptions {
  getRenderer: (req: Request) => Promise<AppModule>;
  /**
   * Dir containing the CMS UI bundle and its source maps, used to resolve the
   * stack traces in UI error reports.
   */
  staticDir: string;
  /** Checks registered via the CMS plugin config. */
  checks?: CMSCheck[];
  /**
   * Translation services registered via the CMS plugin config.
   *
   * NOTE: The translations feature is considered a "beta" feature, its interface
   * may change from version to version as we add new features.
   */
  translations?: CMSTranslationService[];
}

/**
 * Registers API middleware handlers.
 */
export function api(server: Server, options: ApiOptions) {
  /**
   * Reads the collection's schema defined in `/collections/<id>.schema.ts`.
   */
  async function getCollectionSchema(req: Request, collectionId: string) {
    // On dev, read the collection's `schema.ts` file directly.
    if (req.viteServer) {
      const app = await options.getRenderer(req);
      return await app.getCollection(collectionId);
    }
    // On prod, read the collection's schema from
    // `dist/collections/<id>.schema.json`. This file is emitted during the
    // `root build` server bundle step in `plugin.ts`.
    try {
      const schemaPath = path.join(
        req.rootConfig!.rootDir,
        'dist',
        'collections',
        `${collectionId}.schema.json`
      );
      const contents = await fs.readFile(schemaPath, 'utf8');
      return JSON.parse(contents);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return null;
      }
      throw err;
    }
  }

  /**
   * Returns the schema for a collection.
   *
   * Example:
   *
   * ```
   * POST /cms/api/collection.get
   * {"name": "BlogPosts"}
   * ```
   *
   * =>
   *
   * ```
   * {
   *   "success": true,
   *   "data": {"name": "BlogPosts", "description": "...", "fields": [...]}
   * }
   * ```
   */
  server.use('/cms/api/collection.get', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }

    const reqBody = req.body || {};
    const collectionId = String(reqBody.collectionId || '');
    if (!collectionId) {
      res.status(400).json({success: false, error: 'MISSING_COLLECTION_ID'});
      return;
    }
    if (!testValidCollectionId(collectionId)) {
      res.status(400).json({success: false, error: 'INVALID_COLLECTION_ID'});
      return;
    }

    try {
      const collection = await getCollectionSchema(req, collectionId);
      if (!collection) {
        res.status(404).json({success: false, error: 'NOT_FOUND'});
        return;
      }
      res.status(200).json({success: true, data: collection});
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
    }
  });

  /**
   * Runs CMS cron jobs.
   */
  server.use('/cms/api/cron.run', async (req: Request, res: Response) => {
    try {
      await runCronJobs(req.rootConfig!, {
        loadSchema: (collectionId) => getCollectionSchema(req, collectionId),
      });
      res.status(200).json({success: true});
    } catch (err) {
      console.error(err);
      res.status(500).json({success: false});
    }
  });

  /**
   * Lists the background jobs that are currently failing. ADMIN-only.
   */
  server.use('/cms/api/cron.status', async (req: Request, res: Response) => {
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }
    try {
      const cmsClient = new RootCMSClient(req.rootConfig!);
      const role = await cmsClient.getUserRole(req.user.email);
      if (role !== 'ADMIN') {
        res.status(403).json({success: false, error: 'FORBIDDEN'});
        return;
      }
      const failures = await new CronStatusService(
        req.rootConfig!
      ).listFailures();
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({success: true, failures});
    } catch (err) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
    }
  });

  /**
   * Acknowledges a failing background job, which hides the alert for it until
   * it fails in a new way. ADMIN-only.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/cron.acknowledge
   * {"job": "incrementalSearchIndex"}
   * ```
   */
  server.use(
    '/cms/api/cron.acknowledge',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const job = req.body?.job;
      if (typeof job !== 'string' || !/^\w+$/.test(job)) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      try {
        const cmsClient = new RootCMSClient(req.rootConfig!);
        const role = await cmsClient.getUserRole(req.user.email);
        if (role !== 'ADMIN') {
          res.status(403).json({success: false, error: 'FORBIDDEN'});
          return;
        }
        await new CronStatusService(req.rootConfig!).acknowledge(
          job,
          req.user.email
        );
        res.status(200).json({success: true});
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  // Tracks in-flight search index rebuilds, keyed by projectId. Only one
  // rebuild per project may run at a time.
  const searchRebuildJobs = new Map<string, Promise<void>>();

  /**
   * Runs a full-text search query against the persisted index.
   *
   * Authentication: any signed-in CMS user (any role) — `loginRequired`
   * already gates `/cms/...` paths in plugin.ts.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/search.query
   * {"q": "homepage hero", "limit": 25}
   * ```
   */
  server.use('/cms/api/search.query', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }
    const body = req.body || {};
    const q = typeof body.q === 'string' ? body.q : '';
    const limit = typeof body.limit === 'number' ? body.limit : 25;
    try {
      const service = new SearchIndexService(req.rootConfig!);
      const result = await service.search(q, {limit});
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({success: true, ...result});
    } catch (err) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
    }
  });

  /**
   * Returns the search index's current status (last run, doc count, etc).
   * Authentication: any signed-in CMS user. Details of a failing rebuild are
   * only included for admins.
   */
  server.use('/cms/api/search.status', async (req: Request, res: Response) => {
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }
    try {
      const cmsClient = new RootCMSClient(req.rootConfig!);
      const service = new SearchIndexService(req.rootConfig!);
      const status = await service.getStatus();
      const running = searchRebuildJobs.has(cmsClient.projectId);
      const role = await cmsClient.getUserRole(req.user.email);
      const failure =
        role === 'ADMIN'
          ? await new CronStatusService(req.rootConfig!).getSearchIndexFailure()
          : null;
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({success: true, status, running, failure});
    } catch (err) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
    }
  });

  /**
   * Triggers a rebuild of the search index. ADMIN-only.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/search.rebuild
   * {"force": true}
   * ```
   */
  server.use('/cms/api/search.rebuild', async (req: Request, res: Response) => {
    if (req.method !== 'POST') {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }
    const cmsClient = new RootCMSClient(req.rootConfig!);
    try {
      const role = await cmsClient.getUserRole(req.user.email);
      if (role !== 'ADMIN') {
        res.status(403).json({success: false, error: 'FORBIDDEN'});
        return;
      }
    } catch (err) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
      return;
    }

    const body = req.body || {};
    const force = !!body.force;
    const projectId = cmsClient.projectId;
    if (searchRebuildJobs.has(projectId)) {
      res.status(202).json({success: true, alreadyRunning: true});
      return;
    }
    // Delegate schema loading to the same path used by `/cms/api/collection.get`
    // so that dev (Vite SSR) and prod (dist JSON) both work transparently.
    const service = new SearchIndexService(req.rootConfig!, (collectionId) =>
      getCollectionSchema(req, collectionId)
    );
    // The response is sent before the rebuild finishes, so the outcome is
    // reported through `CronStatusService` (see `/cms/api/search.status`).
    const cronStatus = new CronStatusService(req.rootConfig!);
    const job = service
      .rebuildIndex({force})
      .then(() => cronStatus.clearFailure(SEARCH_INDEX_REBUILD_JOB))
      .catch(async (err) => {
        console.error('search.rebuild failed:', err.stack || err);
        await cronStatus.recordFailure(SEARCH_INDEX_REBUILD_JOB, err);
      })
      .finally(() => {
        searchRebuildJobs.delete(projectId);
      });
    searchRebuildJobs.set(projectId, job);
    res.status(202).json({success: true, started: true, force});
  });

  // Tracks in-flight dependency graph rebuilds, keyed by projectId. Only one
  // rebuild per project may run at a time.
  const dependencyGraphRebuildJobs = new Map<
    string,
    Promise<DependencyGraphRebuildResult>
  >();

  /**
   * Queries the dependency graph for the docs referenced by one or more docs.
   * Requires the `dependencyGraph` cmsPlugin option to be enabled.
   *
   * Authentication: any signed-in CMS user.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/dependency_graph.query
   * {"docIds": ["Pages/index"], "mode": "draft", "transitive": true}
   * ```
   */
  server.use(
    '/cms/api/dependency_graph.query',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const body = req.body || {};
      const docIds = Array.isArray(body.docIds)
        ? body.docIds.filter((id: any) => typeof id === 'string')
        : [];
      if (docIds.length === 0) {
        res.status(400).json({
          success: false,
          error: 'MISSING_REQUIRED_FIELD',
          field: 'docIds',
        });
        return;
      }
      const mode = body.mode === 'published' ? 'published' : 'draft';
      const transitive = body.transitive !== false;
      try {
        const service = new DependencyGraphService(req.rootConfig!);
        if (!service.isEnabled()) {
          res.status(404).json({success: false, error: 'NOT_ENABLED'});
          return;
        }
        const graph = await service.getGraph(mode, {metaCacheTtlMs: 0});
        const deps = graph.getDependencies(docIds, {transitive});
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({
          success: true,
          mode,
          deps,
          lastRun: graph.lastRun,
        });
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Returns the dependency graph's current status (last run, ref counts).
   * Authentication: any signed-in CMS user.
   */
  server.use(
    '/cms/api/dependency_graph.status',
    async (req: Request, res: Response) => {
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      try {
        const cmsClient = new RootCMSClient(req.rootConfig!);
        const service = new DependencyGraphService(req.rootConfig!);
        const status = await service.getStatus();
        const running = dependencyGraphRebuildJobs.has(cmsClient.projectId);
        res.setHeader('Cache-Control', 'no-store');
        res.status(200).json({success: true, status, running});
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Triggers a rebuild of the dependency graph. ADMIN-only.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/dependency_graph.rebuild
   * {"force": true}
   * ```
   */
  server.use(
    '/cms/api/dependency_graph.rebuild',
    async (req: Request, res: Response) => {
      if (req.method !== 'POST') {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const cmsClient = new RootCMSClient(req.rootConfig!);
      try {
        const role = await cmsClient.getUserRole(req.user.email);
        if (role !== 'ADMIN') {
          res.status(403).json({success: false, error: 'FORBIDDEN'});
          return;
        }
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
        return;
      }

      const service = new DependencyGraphService(req.rootConfig!);
      if (!service.isEnabled()) {
        res.status(404).json({success: false, error: 'NOT_ENABLED'});
        return;
      }
      const body = req.body || {};
      const force = !!body.force;
      const projectId = cmsClient.projectId;
      if (dependencyGraphRebuildJobs.has(projectId)) {
        res.status(202).json({success: true, alreadyRunning: true});
        return;
      }
      const job = service
        .rebuildGraph({force})
        .catch((err) => {
          console.error('dependency_graph.rebuild failed:', err.stack || err);
          throw err;
        })
        .finally(() => {
          dependencyGraphRebuildJobs.delete(projectId);
        });
      dependencyGraphRebuildJobs.set(projectId, job);
      res.status(202).json({success: true, started: true, force});
    }
  );

  /**
   * Syncs the published-mode dependency graph edges for specific docs by
   * re-reading them from the `Published` collection (missing docs have their
   * edges removed). The CMS UI calls this after publishing, unpublishing, or
   * deleting docs client-side, so the graph reflects new references
   * immediately instead of waiting for the next cron tick. Idempotent — the
   * graph is synced to whatever is currently in the database.
   *
   * Authentication: any signed-in CMS user.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/dependency_graph.sync_published
   * {"docIds": ["Pages/index"]}
   * ```
   */
  server.use(
    '/cms/api/dependency_graph.sync_published',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const body = req.body || {};
      const docIds = Array.isArray(body.docIds)
        ? body.docIds.filter((id: any) => typeof id === 'string')
        : [];
      if (docIds.length === 0) {
        res.status(400).json({
          success: false,
          error: 'MISSING_REQUIRED_FIELD',
          field: 'docIds',
        });
        return;
      }
      if (docIds.length > 1000) {
        res.status(400).json({success: false, error: 'TOO_MANY_DOC_IDS'});
        return;
      }
      try {
        const service = new DependencyGraphService(req.rootConfig!);
        if (!service.isEnabled()) {
          res.status(404).json({success: false, error: 'NOT_ENABLED'});
          return;
        }
        const result = await service.syncPublishedDocs(docIds);
        res.status(200).json({success: true, ...result});
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Accepts a JSON object containing {headers: [...], rows: [...]} and sends
   * an HTTP response with a corresponding CSV file as an attachment.
   *
   * Sample request:
   *
   * ```json
   * {
   *   "headers": ["foo"],
   *   "rows": [
   *     {"foo": "bar"},
   *     {"foo": "baz"},
   *   ]
   * }
   * ```
   */
  server.use('/cms/api/csv.download', (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }

    try {
      const body = req.body || {};
      const headers = body.headers || [];
      const rows = body.rows || [];
      const csv = arrayToCsv({headers, rows});
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename="data.csv"');
      res.status(200).end(csv);
    } catch (err) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
    }
  });

  /**
   * Imports a CSV file and returns a JSON array of objects representing the
   * CSV.
   *
   * Accepts the CSV as a raw `text/plain` body or as a `multipart/form-data`
   * upload with a `file` field. The CMS UI sends `text/plain` since some
   * deployments sit behind WAFs that block multipart requests; multipart is
   * kept for backwards compatibility.
   *
   * Sample response:
   *
   * ```json
   * {
   *   "success": true,
   *   "data": [
   *     {"foo": "bar"},
   *     {"foo": "baz"},
   *   ]
   * }
   * ```
   */
  server.use(
    '/cms/api/csv.import',
    multipartMiddleware({maxFileSize: MAX_CSV_IMPORT_BYTES}),
    (req: Request, res: Response) => {
      if (req.method !== 'POST') {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }

      try {
        let csvString: string;
        if (req.files?.file) {
          // The original `multipart/form-data` upload, still supported for
          // backwards compatibility with existing API consumers.
          csvString = req.files.file.buffer.toString('utf8');
        } else if (typeof req.body === 'string' && req.body) {
          // The `text/plain` body sent by the CMS UI.
          csvString = req.body;
        } else {
          res.status(400).json({success: false, error: 'BAD_REQUEST'});
          return;
        }
        const rows = csvToArray(csvString);
        res.status(200).json({success: true, data: rows});
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Runs a data source sync.
   */
  server.use('/cms/api/data.sync', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }

    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const reqBody = req.body || {};
    const dataSourceId = reqBody.id;
    if (!dataSourceId) {
      res.status(400).json({success: false, error: 'MISSING_ID'});
      return;
    }
    const cmsClient = new RootCMSClient(req.rootConfig!);
    try {
      await cmsClient.syncDataSource(dataSourceId, {syncedBy: req.user.email});
      res.status(200).json({success: true, id: dataSourceId});
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(500).json({
        success: false,
        error: err?.message || 'UNKNOWN',
      });
    }
  });

  /**
   * Relays an asset download for the asset sync feature (see
   * `ui/features/assets/asset-sync/`), used as a fallback when the browser can't
   * fetch a provider's (pre-signed, unauthenticated) download URL directly
   * due to CORS. The relay is deliberately dumb: it only allows known
   * provider download hosts (no user-controlled hosts, preventing SSRF),
   * forwards no client headers, follows no redirects, and caps the
   * response size.
   *
   * ```
   * POST /cms/api/assets.sync_proxy
   * {"url": "https://figma-alpha-api.s3.us-west-2.amazonaws.com/images/..."}
   * ```
   */
  server.use(
    '/cms/api/assets.sync_proxy',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const url = req.body?.url;
      if (!url || typeof url !== 'string') {
        res.status(400).json({success: false, error: 'MISSING_URL'});
        return;
      }
      try {
        const parsed = await assertPublicHttpUrl(url);
        const hostname = parsed.hostname.toLowerCase();
        const allowed = SYNC_PROXY_ALLOWED_HOSTS.some((re) =>
          re.test(hostname)
        );
        if (!allowed) {
          res.status(400).json({success: false, error: 'HOST_NOT_ALLOWED'});
          return;
        }
        const upstream = await fetch(url, {redirect: 'error'});
        if (!upstream.ok) {
          res.status(502).json({
            success: false,
            error: 'UPSTREAM_ERROR',
            status: upstream.status,
          });
          return;
        }
        const contentLength = Number(
          upstream.headers.get('content-length') || 0
        );
        if (contentLength > SYNC_PROXY_MAX_BYTES) {
          res.status(413).json({success: false, error: 'FILE_TOO_LARGE'});
          return;
        }
        const buffer = Buffer.from(await upstream.arrayBuffer());
        if (buffer.length > SYNC_PROXY_MAX_BYTES) {
          res.status(413).json({success: false, error: 'FILE_TOO_LARGE'});
          return;
        }
        res.setHeader(
          'Content-Type',
          upstream.headers.get('content-type') || 'application/octet-stream'
        );
        res.status(200).end(buffer);
      } catch (err) {
        if (err instanceof UnsafeUrlError) {
          res.status(400).json({success: false, error: 'UNSAFE_URL'});
          return;
        }
        console.error(err.stack || err);
        res.status(502).json({success: false, error: 'DOWNLOAD_FAILED'});
      }
    }
  );

  /**
   * Logs an action.
   */
  server.use('/cms/api/actions.log', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }

    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const reqBody = req.body || {};
    const action = reqBody.action;
    if (!action) {
      res.status(400).json({
        success: false,
        error: 'MISSING_REQUIRED_FIELD',
        field: 'action',
      });
      return;
    }
    const metadata = reqBody.metadata || {};

    const cmsClient = new RootCMSClient(req.rootConfig!);
    try {
      await cmsClient.logAction(action, {
        by: req.user.email,
        label: typeof reqBody.label === 'string' ? reqBody.label : undefined,
        metadata: metadata,
        links: reqBody.links,
      });
      res.status(200).json({success: true});
    } catch (err) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
    }
  });

  /**
   * Logs an error thrown by the CMS UI. Frames in the stack trace that point
   * at the minified UI bundle are resolved to the original source using the
   * bundle's source maps, so the stored report is readable by a developer.
   */
  server.use('/cms/api/errors.log', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }

    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const report = normalizeErrorReport(req.body);
    if (!report) {
      res.status(400).json({success: false, error: 'INVALID_ERROR_REPORT'});
      return;
    }
    report.by = req.user.email;
    report.cmsVersion = CMS_VERSION;
    // Use the server's clock so reports from clients with a skewed clock are
    // still listed in the right order.
    report.timestamp = Date.now();
    if (report.stack) {
      try {
        const resolved = resolveStack(report.stack, options.staticDir);
        if (resolved !== report.stack) {
          report.rawStack = report.stack;
          report.stack = resolved;
        }
      } catch (err) {
        console.error('failed to resolve error stack:', err);
      }
    }

    const cmsClient = new RootCMSClient(req.rootConfig!);
    try {
      await cmsClient.logError(report);
      res.status(200).json({success: true, data: {stack: report.stack}});
    } catch (err) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
    }
  });

  /**
   * Unlinks the Google provider from a user's Firebase Auth record so their
   * next sign-in re-links it. ADMIN-only.
   *
   * Identity Platform attaches a federated identity to the account that
   * already exists for an email address, and rejects the attach with
   * `auth/provider-already-linked` when that account carries a `google.com`
   * provider with a different federated id. The address alone still resolves
   * to the same person — the CMS keys access off the email, not the Firebase
   * uid — so dropping the stale provider lets the user back in without
   * touching their role or any of their content. Nothing else on the account
   * record is modified, and the account is left untouched when it has no
   * Google provider to drop.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/users.reset_sign_in
   * {"email": "grogu@example.com"}
   * ```
   */
  server.use(
    '/cms/api/users.reset_sign_in',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      const cmsClient = new RootCMSClient(req.rootConfig!);
      const adminEmail = await verifyAdminRequest(req, res, cmsClient);
      if (!adminEmail) {
        return;
      }
      const email = normalizeUserEmail(req.body?.email);
      if (!email) {
        res.status(400).json({
          success: false,
          error: 'INVALID_EMAIL',
        });
        return;
      }

      try {
        const auth = getAuth(cmsClient.app);
        const user = await auth.getUserByEmail(email).catch((err) => {
          if (err?.code === 'auth/user-not-found') {
            return null;
          }
          throw err;
        });
        const hasGoogleProvider = !!user?.providerData?.some(
          (provider) => provider.providerId === GOOGLE_PROVIDER_ID
        );
        if (!user || !hasGoogleProvider) {
          // Nothing to reset. The next sign-in creates or links the record.
          res.status(200).json({success: true, reset: false});
          return;
        }
        await auth.updateUser(user.uid, {
          providersToUnlink: [GOOGLE_PROVIDER_ID],
        });
        await cmsClient.logAction('user.reset_sign_in', {
          by: adminEmail,
          metadata: {email: email},
        });
        res.status(200).json({success: true, reset: true});
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Syncs the `rootCmsRoles` Firebase Auth custom claim against the site's
   * current Firestore ACL. Called after an admin updates project sharing
   * settings so Storage upload permissions reflect the change without waiting
   * for a fresh sign-in. ADMIN-only.
   *
   * `emails` lists the ACL entries that changed. Exact emails are synced
   * directly. When it contains a `*@domain` wildcard entry (or `reconcile` is
   * true), every existing claim for the site is also reconciled against the
   * ACL, since the users behind a wildcard can't be enumerated from it.
   * Responds with `success: false` when any user's claim could not be synced.
   */
  server.use(
    '/cms/api/users.sync_claims',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }

      const cmsClient = new RootCMSClient(req.rootConfig!);
      const adminEmail = await verifyAdminRequest(req, res, cmsClient);
      if (!adminEmail) {
        return;
      }

      const rawEmails = Array.isArray(req.body?.emails) ? req.body.emails : [];
      const emails: string[] = rawEmails.filter(
        (e: unknown): e is string => typeof e === 'string'
      );
      const reconcile =
        req.body?.reconcile === true ||
        emails.some((email) => email.trim().startsWith('*@'));
      if (emails.length === 0 && !reconcile) {
        res.status(200).json({success: true, updated: 0});
        return;
      }

      try {
        const snapshot = await cmsClient.db
          .doc(`Projects/${cmsClient.projectId}`)
          .get();
        const acl: Record<string, string> = snapshot.data()?.roles || {};
        const auth = getAuth(cmsClient.app);
        const result = await syncUserRoleClaimsByEmail(
          auth,
          emails,
          cmsClient.projectId,
          (email) => resolveRoleFromAcl(acl, email)
        );
        if (reconcile) {
          const reconciled = await reconcileUserRoleClaims(
            auth,
            cmsClient.projectId,
            acl
          );
          result.updated += reconciled.updated;
          result.failed += reconciled.failed;
        }
        if (result.failed > 0) {
          res.status(500).json({
            success: false,
            error: 'SYNC_INCOMPLETE',
            updated: result.updated,
            failed: result.failed,
          });
          return;
        }
        res.status(200).json({success: true, updated: result.updated});
      } catch (err: any) {
        console.error('failed to sync user claims:', err?.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Returns whether the project's deployed Firestore security rules are up to
   * date with this version of Root.js CMS. Cached in server memory for 1 hour
   * unless `?refresh=1` is passed. ADMIN-only.
   */
  server.use(
    '/cms/api/security.rules_status',
    async (req: Request, res: Response) => {
      if (req.method !== 'GET') {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      const cmsClient = new RootCMSClient(req.rootConfig!);
      const adminEmail = await verifyAdminRequest(req, res, cmsClient);
      if (!adminEmail) {
        return;
      }
      const firebaseConfig = cmsClient.cmsPlugin.getConfig().firebaseConfig;
      const gcpProjectId = firebaseConfig?.projectId;
      if (!gcpProjectId) {
        res.status(400).json({success: false, error: 'MISSING_PROJECT_ID'});
        return;
      }
      const forceRefresh = req.query?.refresh === '1';
      try {
        const data = await getSecurityRulesStatus({
          gcpProjectId,
          databaseId: firebaseConfig?.databaseId,
          db: cmsClient.db,
          rootProjectId: cmsClient.projectId,
          forceRefresh,
        });
        res.status(200).json({success: true, data});
      } catch (err: any) {
        console.error(err?.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Updates the project's Firestore security rules to the latest Root.js CMS
   * managed block while preserving custom rules outside the BEGIN/END markers.
   * ADMIN-only.
   */
  server.use(
    '/cms/api/security.rules_apply',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      const cmsClient = new RootCMSClient(req.rootConfig!);
      const adminEmail = await verifyAdminRequest(req, res, cmsClient);
      if (!adminEmail) {
        return;
      }
      const firebaseConfig = cmsClient.cmsPlugin.getConfig().firebaseConfig;
      const gcpProjectId = firebaseConfig?.projectId;
      if (!gcpProjectId) {
        res.status(400).json({success: false, error: 'MISSING_PROJECT_ID'});
        return;
      }
      try {
        const result = await applySecurityRules(gcpProjectId, {
          databaseId: firebaseConfig?.databaseId,
        });
        await stampSecurityRulesVersion(cmsClient.db, cmsClient.projectId, {
          firestore: result.version,
        });
        await cmsClient.logAction('security_rules.update', {
          by: adminEmail,
          metadata: {
            version: result.version,
            previousVersion: result.previousVersion,
            preservedCustomRules: result.preservedCustomRules,
            databaseId: result.databaseId,
          },
        });
        res.status(200).json({success: true, data: result});
      } catch (err: any) {
        if (err instanceof SecurityRulesMergeError) {
          res.status(409).json({
            success: false,
            error: err.code,
            message: err.message,
          });
          return;
        }
        const message = err?.message || 'Failed to update security rules.';
        const isPermission =
          String(err?.code || '').includes('permission') ||
          /permission|403|forbidden/i.test(message);
        console.error(err?.stack || err);
        res.status(isPermission ? 403 : 500).json({
          success: false,
          error: isPermission ? 'PERMISSION_DENIED' : 'UNKNOWN',
          message,
        });
      }
    }
  );

  /**
   * Reports whether the given emails have a Google sign-in link that could be
   * reset by `users.reset_sign_in`. ADMIN-only.
   *
   * Used to keep the "reset sign-in" action out of the way for users it can't
   * do anything for, e.g. someone who was granted access but has never signed
   * in. Whether an existing link is stale can't be known here -- that only
   * surfaces when the user tries to sign in.
   *
   * Sample request:
   *
   * ```
   * POST /cms/api/users.sign_in_status
   * {"emails": ["grogu@example.com"]}
   * ```
   *
   * =>
   *
   * ```
   * {
   *   "success": true,
   *   "users": {"grogu@example.com": {"exists": true, "hasGoogleLink": true}}
   * }
   * ```
   */
  server.use(
    '/cms/api/users.sign_in_status',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      const cmsClient = new RootCMSClient(req.rootConfig!);
      if (!(await verifyAdminRequest(req, res, cmsClient))) {
        return;
      }
      const requested: string[] = Array.isArray(req.body?.emails)
        ? req.body.emails
        : [];
      const emails = Array.from(
        new Set(
          requested
            .map((email) => normalizeUserEmail(email))
            .filter((email): email is string => !!email)
        )
      ).slice(0, MAX_SIGN_IN_STATUS_EMAILS);
      if (emails.length === 0) {
        res.status(200).json({success: true, users: {}});
        return;
      }

      try {
        const auth = getAuth(cmsClient.app);
        const users: Record<string, SignInStatus> = {};
        emails.forEach((email) => {
          users[email] = {exists: false, hasGoogleLink: false};
        });
        // `getUsers()` accepts at most 100 identifiers per call.
        for (let i = 0; i < emails.length; i += GET_USERS_BATCH_SIZE) {
          const batch = emails.slice(i, i + GET_USERS_BATCH_SIZE);
          const result = await auth.getUsers(
            batch.map((email) => ({email: email}))
          );
          result.users.forEach((user) => {
            const email = String(user.email || '').toLowerCase();
            if (!(email in users)) {
              return;
            }
            users[email] = {
              exists: true,
              hasGoogleLink: user.providerData.some(
                (provider) => provider.providerId === GOOGLE_PROVIDER_ID
              ),
            };
          });
        }
        res.status(200).json({success: true, users: users});
      } catch (err) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  // ===========================================================================
  // One-shot AI tasks. These wrap the Vercel AI SDK helpers in `ai.ts`
  // and use the `ai` config registered on the cmsPlugin.
  // ===========================================================================

  /**
   * Summarizes the changes between two doc versions.
   *
   * ```
   * POST /cms/api/ai.diff
   * {"docId": "Pages/index", "beforeVersion": "published", "afterVersion": "draft"}
   * ```
   */
  server.use('/cms/api/ai.diff', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const reqBody = req.body || {};
    const docId = typeof reqBody.docId === 'string' ? reqBody.docId.trim() : '';
    if (!docId) {
      res.status(400).json({
        success: false,
        error: 'MISSING_REQUIRED_FIELD',
        field: 'docId',
      });
      return;
    }

    try {
      const cmsClient = new RootCMSClient(req.rootConfig!);
      const beforeVersion: DocVersion = isDocVersion(reqBody.beforeVersion)
        ? reqBody.beforeVersion
        : 'published';
      const afterVersion: DocVersion = isDocVersion(reqBody.afterVersion)
        ? reqBody.afterVersion
        : 'draft';
      const diffPayload = await buildDocDiffPayload(cmsClient, docId, {
        beforeVersion,
        afterVersion,
      });
      if (!diffPayload.before && !diffPayload.after) {
        res.status(200).json({success: true, summary: ''});
        return;
      }
      const summary = await summarizeDiff(req.rootConfig!, {
        before: diffPayload.before,
        after: diffPayload.after,
      });
      res.status(200).json({success: true, summary});
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
    }
  });

  /**
   * Generates an image from a text prompt using the configured image model.
   *
   * ```
   * POST /cms/api/ai.generate_image
   * {"prompt": "A red apple", "aspectRatio": "16:9"}
   * ```
   */
  server.use(
    '/cms/api/ai.generate_image',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const reqBody = req.body || {};
      const prompt = reqBody.prompt;
      const aspectRatio = reqBody.aspectRatio;

      if (!prompt || !aspectRatio) {
        res.status(400).json({success: false, error: 'MISSING_REQUIRED_FIELD'});
        return;
      }

      try {
        const result = await generateImage(req.rootConfig!, {
          prompt,
          aspectRatio,
        });
        res.status(200).json({success: true, image: result.imageUrl});
      } catch (err: any) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
      }
    }
  );

  /**
   * Edits an existing image from a natural language instruction using the
   * configured image model. The image returned here can be sent back as
   * `imageUrl` to iterate on a previous result.
   *
   * ```
   * POST /cms/api/ai.edit_image
   * {"imageUrl": "https://...", "prompt": "Make the sky purple"}
   * ```
   */
  server.use('/cms/api/ai.edit_image', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const reqBody = req.body || {};
    const imageUrl =
      typeof reqBody.imageUrl === 'string' ? reqBody.imageUrl.trim() : '';
    const prompt =
      typeof reqBody.prompt === 'string' ? reqBody.prompt.trim() : '';
    if (!imageUrl || !prompt) {
      res.status(400).json({
        success: false,
        error: 'MISSING_REQUIRED_FIELD',
        field: imageUrl ? 'prompt' : 'imageUrl',
      });
      return;
    }

    // Validate against SSRF: the source image is fetched server-side before
    // it's forwarded to the provider, so an attacker-supplied URL pointed at a
    // private/metadata address would be fetched from the CMS host's network.
    // Data URLs carry their own bytes and need no network access.
    if (!imageUrl.startsWith('data:')) {
      try {
        await assertPublicHttpUrl(imageUrl);
      } catch (err) {
        if (err instanceof UnsafeUrlError) {
          res.status(400).json({success: false, error: 'INVALID_IMAGE_URL'});
          return;
        }
        throw err;
      }
    }

    try {
      const result = await editImage(req.rootConfig!, {
        imageUrl,
        prompt,
        modelId:
          typeof reqBody.modelId === 'string' ? reqBody.modelId : undefined,
        aspectRatio:
          typeof reqBody.aspectRatio === 'string'
            ? reqBody.aspectRatio
            : undefined,
      });
      res.status(200).json({success: true, image: result.imageUrl});
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
    }
  });

  /**
   * Generates a concise publish message describing changes since the last
   * publish.
   *
   * ```
   * POST /cms/api/ai.publish_message
   * {"docId": "Pages/index"}
   * ```
   */
  server.use(
    '/cms/api/ai.publish_message',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }

      const reqBody = req.body || {};
      const docId =
        typeof reqBody.docId === 'string' ? reqBody.docId.trim() : '';
      if (!docId) {
        res.status(400).json({
          success: false,
          error: 'MISSING_REQUIRED_FIELD',
          field: 'docId',
        });
        return;
      }

      try {
        const cmsClient = new RootCMSClient(req.rootConfig!);
        const diffPayload = await buildDocDiffPayload(cmsClient, docId, {
          beforeVersion: 'published',
          afterVersion: 'draft',
        });
        if (!diffPayload.before && !diffPayload.after) {
          res.status(200).json({success: true, message: 'Initial version'});
          return;
        }
        const message = await generatePublishMessage(req.rootConfig!, {
          before: diffPayload.before,
          after: diffPayload.after,
        });
        res.status(200).json({success: true, message});
      } catch (err: any) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
      }
    }
  );

  /**
   * Generates alt text for an image given its URL.
   *
   * ```
   * POST /cms/api/ai.generate_alt_text
   * {"imageUrl": "https://..."}
   * ```
   */
  server.use(
    '/cms/api/ai.generate_alt_text',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const reqBody = req.body || {};
      const imageUrl =
        typeof reqBody.imageUrl === 'string' ? reqBody.imageUrl.trim() : '';
      if (!imageUrl) {
        res.status(400).json({
          success: false,
          error: 'MISSING_REQUIRED_FIELD',
          field: 'imageUrl',
        });
        return;
      }
      // Validate against SSRF: the Vercel AI SDK may fetch URL-typed images
      // server-side before forwarding to the provider, so an attacker-supplied
      // URL pointed at a private/metadata address would be fetched from the
      // CMS host's network.
      try {
        await assertPublicHttpUrl(imageUrl);
      } catch (err) {
        if (err instanceof UnsafeUrlError) {
          res.status(400).json({success: false, error: 'INVALID_IMAGE_URL'});
          return;
        }
        throw err;
      }
      try {
        const altText = await generateAltText(req.rootConfig!, {imageUrl});
        res.status(200).json({success: true, altText});
      } catch (err: any) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
      }
    }
  );

  // ===========================================================================
  // /cms/api/ai.* — Vercel AI SDK powered chat for /cms/ai.
  // ===========================================================================

  /**
   * Returns the available models (without API keys) for the model picker,
   * plus the signed-in user's role so the UI can gate the auto-apply mode.
   */
  server.use('/cms/api/ai.config', async (req: Request, res: Response) => {
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }
    const aiConfig = getAiConfig(req.rootConfig!);
    if (!aiConfig) {
      res.status(200).json({success: true, enabled: false});
      return;
    }
    const cmsClient = new RootCMSClient(req.rootConfig!);
    const role = await cmsClient.getUserRole(req.user.email).catch(() => null);
    const {skills} = getAiExtensions(req.rootConfig!);
    res.status(200).json({
      success: true,
      enabled: true,
      ...serializeAiConfig(aiConfig),
      skills: serializeAiSkillSummaries(skills),
      role: role || null,
      canAutoApply:
        role === 'ADMIN' || role === 'EDITOR' || role === 'CONTRIBUTOR',
    });
  });

  /**
   * Prepares a client-side chat turn. The browser streams the model response
   * directly from the provider (SSE proxying did not work on App Engine /
   * Firebase Hosting), so this non-streaming endpoint just hands back what the
   * client needs: the assembled system prompt (including `ROOT.md`), the
   * selected model's connection config (WITH the API key — direct
   * browser-to-provider calls require it), and tool-loop limits.
   *
   * Chat history is created and persisted to Firestore directly from the
   * browser, so this endpoint is stateless.
   */
  server.use(
    '/cms/api/ai.chat.prepare',
    async (req: Request, res: Response) => {
      if (req.method !== 'POST') {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const aiConfig = getAiConfig(req.rootConfig!);
      if (!aiConfig) {
        res.status(404).json({success: false, error: 'AI_NOT_CONFIGURED'});
        return;
      }

      const body = req.body || {};
      const model = findModel(aiConfig, body.modelId);
      if (!model) {
        res.status(400).json({success: false, error: 'UNKNOWN_MODEL'});
        return;
      }
      const requestedMode = normalizeExecutionMode(body.executionMode);
      const activeDocId =
        typeof body.docId === 'string' && body.docId.trim()
          ? body.docId.trim()
          : undefined;
      const activeReleaseId =
        typeof body.releaseId === 'string' && body.releaseId.trim()
          ? body.releaseId.trim()
          : undefined;

      // Require the user to have an assigned role on this project. Write tools
      // dispatched by the model are gated by Firestore rules, but we still deny
      // AI access to ACL'd users with no role and restrict auto-apply to
      // publishers. Auto requested by a non-publisher is downgraded to "approve"
      // so the system prompt and the client approval flow stay in sync.
      let canAutoApply: boolean;
      let role: UserRole;
      try {
        const cmsClient = new RootCMSClient(req.rootConfig!);
        const userRole = await cmsClient.getUserRole(req.user.email);
        if (!userRole) {
          res.status(403).json({success: false, error: 'FORBIDDEN'});
          return;
        }
        role = userRole;
        canAutoApply =
          role === 'ADMIN' || role === 'EDITOR' || role === 'CONTRIBUTOR';
      } catch (err) {
        console.error('failed to resolve user role:', err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
        return;
      }
      const executionMode =
        requestedMode === 'auto' && !canAutoApply ? 'approve' : requestedMode;

      try {
        const system = await buildChatSystemPrompt({
          rootConfig: req.rootConfig!,
          config: aiConfig,
          executionMode,
          activeDocId,
          activeReleaseId,
        });
        const extensions = getAiExtensions(req.rootConfig!);
        res.status(200).json({
          success: true,
          model: await prepareClientModel(req.rootConfig!, model),
          system,
          executionMode,
          canAutoApply,
          maxSteps: aiConfig.maxSteps ?? 10,
          tools: await serializeAiTools(extensions.tools, {
            role,
            readOnly: executionMode === 'read',
          }),
          skills: serializeAiSkills(extensions.skills),
        });
      } catch (err: any) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
      }
    }
  );

  /**
   * Runs a custom AI tool registered via `cmsPlugin({ai: {tools}})` or a
   * plugin's `rootAi` config. The chat streams from the browser, so the
   * browser calls this endpoint whenever the model calls one of these tools.
   *
   * ```
   * POST /cms/api/ai.tools.call
   * {"name": "inventory_lookup", "input": {"sku": "abc-123"}}
   * ```
   */
  server.use('/cms/api/ai.tools.call', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }
    if (!getAiConfig(req.rootConfig!)) {
      res.status(404).json({success: false, error: 'AI_NOT_CONFIGURED'});
      return;
    }
    const body = req.body || {};
    const name = typeof body.name === 'string' ? body.name : '';
    if (!name) {
      res.status(400).json({
        success: false,
        error: 'MISSING_REQUIRED_FIELD',
        field: 'name',
      });
      return;
    }

    const cmsClient = new RootCMSClient(req.rootConfig!);
    let role: UserRole | null;
    try {
      role = await cmsClient.getUserRole(req.user.email);
    } catch (err) {
      console.error('failed to resolve user role:', err);
      res.status(500).json({success: false, error: 'UNKNOWN'});
      return;
    }
    if (!role) {
      res.status(403).json({success: false, error: 'FORBIDDEN'});
      return;
    }

    try {
      const {tools} = getAiExtensions(req.rootConfig!);
      const output = await callAiTool(tools, name, body.input, {
        req,
        rootConfig: req.rootConfig!,
        user: {email: req.user.email},
        role,
        cmsClient,
      });
      res.status(200).json({success: true, output: output ?? null});
    } catch (err: any) {
      if (err instanceof AiToolCallError) {
        res
          .status(err.status)
          .json({success: false, error: err.code, message: err.message});
        return;
      }
      console.error(`ai tool "${name}" failed:`, err?.stack || err);
      res.status(500).json({
        success: false,
        error: 'TOOL_ERROR',
        message: err?.message || String(err),
      });
    }
  });

  /**
   * Prepares a client-side "Edit with AI" turn (array-item diff-viewer flow).
   * Like `ai.chat.prepare`, the browser streams directly from the provider.
   * Returns the read-only edit system prompt (with the project's
   * `root-cms.d.ts` types and the JSON being edited injected as untrusted
   * data) plus the selected model's connection config.
   */
  server.use(
    '/cms/api/ai.edit.prepare',
    async (req: Request, res: Response) => {
      if (req.method !== 'POST') {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const aiConfig = getAiConfig(req.rootConfig!);
      if (!aiConfig) {
        res.status(404).json({success: false, error: 'AI_NOT_CONFIGURED'});
        return;
      }

      const body = req.body || {};
      const model = findModel(aiConfig, body.modelId);
      if (!model) {
        res.status(400).json({success: false, error: 'UNKNOWN_MODEL'});
        return;
      }

      try {
        const cmsClient = new RootCMSClient(req.rootConfig!);
        const role = await cmsClient.getUserRole(req.user.email);
        if (!role) {
          res.status(403).json({success: false, error: 'FORBIDDEN'});
          return;
        }
      } catch (err) {
        console.error('failed to resolve user role:', err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
        return;
      }

      try {
        const system = await buildEditSystemPrompt({
          rootConfig: req.rootConfig!,
          editData: body.editData,
        });
        res.status(200).json({
          success: true,
          model: await prepareClientModel(req.rootConfig!, model),
          system,
          maxSteps: aiConfig.maxSteps ?? 10,
        });
      } catch (err: any) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
      }
    }
  );

  server.use('/cms/api/ai.translate', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }
    const reqBody = req.body || {};
    const sourceText = reqBody.sourceText;
    const targetLocales = reqBody.targetLocales;
    const description = reqBody.description;
    const existingTranslations = reqBody.existingTranslations || {};

    if (!sourceText || !targetLocales || !Array.isArray(targetLocales)) {
      res.status(400).json({success: false, error: 'MISSING_REQUIRED_FIELD'});
      return;
    }

    try {
      const translations = await translateString(req.rootConfig!, {
        sourceText,
        targetLocales,
        description,
        existingTranslations,
      });
      res.status(200).json({success: true, translations});
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
    }
  });

  /**
   * Transforms existing translations according to a prompt.
   *
   * ```
   * POST /cms/api/ai.transform_translations
   * {
   *   "prompt": "Change the year to 2026",
   *   "translations": {"de": "© 2025 Google LLC."},
   *   "oldSource": "© 2025 Google LLC.",
   *   "newSource": "© 2026 Google LLC."
   * }
   * ```
   */
  server.use(
    '/cms/api/ai.transform_translations',
    async (req: Request, res: Response) => {
      if (
        req.method !== 'POST' ||
        !String(req.get('content-type')).startsWith('application/json')
      ) {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }
      const reqBody = req.body || {};
      const prompt =
        typeof reqBody.prompt === 'string' ? reqBody.prompt.trim() : '';
      if (!prompt) {
        res.status(400).json({
          success: false,
          error: 'MISSING_REQUIRED_FIELD',
          field: 'prompt',
        });
        return;
      }
      const translations: Record<string, string> = {};
      if (reqBody.translations && typeof reqBody.translations === 'object') {
        Object.entries(reqBody.translations).forEach(([locale, value]) => {
          if (typeof value === 'string' && value) {
            translations[locale] = value;
          }
        });
      }
      if (Object.keys(translations).length === 0) {
        res.status(400).json({
          success: false,
          error: 'MISSING_REQUIRED_FIELD',
          field: 'translations',
        });
        return;
      }
      try {
        const transformed = await transformTranslations(req.rootConfig!, {
          prompt,
          translations,
          oldSource:
            typeof reqBody.oldSource === 'string'
              ? reqBody.oldSource
              : undefined,
          newSource:
            typeof reqBody.newSource === 'string'
              ? reqBody.newSource
              : undefined,
        });
        res.status(200).json({success: true, translations: transformed});
      } catch (err: any) {
        console.error(err.stack || err);
        res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
      }
    }
  );

  /**
   * Runs a registered check against a document.
   *
   * ```
   * POST /cms/api/check.test
   * {"check": "check-id", "docId": "Pages/index"}
   * ```
   */
  server.use('/cms/api/check.test', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const reqBody = req.body || {};
    const checkId = String(reqBody.check || '');
    const docId = String(reqBody.docId || '');
    if (!checkId || !docId) {
      res.status(400).json({success: false, error: 'MISSING_REQUIRED_FIELD'});
      return;
    }

    const checks = options.checks || [];
    const check = checks.find((c) => c.id === checkId);
    if (!check) {
      res.status(404).json({success: false, error: 'CHECK_NOT_FOUND'});
      return;
    }

    const {collection: collectionId, slug} = parseDocId(docId);

    // Enforce collection restriction if configured.
    if (check.collections && !check.collections.includes(collectionId)) {
      res.status(400).json({
        success: false,
        error: 'CHECK_NOT_APPLICABLE',
      });
      return;
    }
    const cmsClient = new RootCMSClient(req.rootConfig!);

    let collectionSchema = null;
    try {
      collectionSchema = await getCollectionSchema(req, collectionId);
    } catch {
      // Schema may not be available, continue with null.
    }

    try {
      const result = await check.run({
        rootConfig: req.rootConfig!,
        cmsClient,
        docId,
        collectionId,
        slug,
        collectionSchema,
      });
      res.status(200).json({success: true, data: result});
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
    }
  });

  /**
   * Runs the publishing checks configured on each doc's collection.
   *
   * Used to gate the publish and schedule flows in the CMS UI. Checks are
   * opted into per collection via the `publishing.checks` schema config; docs
   * in collections without any configured checks are skipped.
   *
   * ```
   * POST /cms/api/checks.run
   * {"docIds": ["Pages/index", "Pages/about"]}
   * ```
   */
  server.use('/cms/api/checks.run', async (req: Request, res: Response) => {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const reqBody = req.body || {};
    const docIds: string[] = Array.isArray(reqBody.docIds)
      ? Array.from(
          new Set(
            reqBody.docIds
              .map((docId: any) => String(docId || '').trim())
              .filter(Boolean)
          )
        )
      : [];
    if (docIds.length === 0) {
      res.status(400).json({success: false, error: 'MISSING_REQUIRED_FIELD'});
      return;
    }
    if (docIds.length > MAX_CHECKS_RUN_DOCS) {
      res.status(400).json({
        success: false,
        error: 'TOO_MANY_DOCS',
        maxDocs: MAX_CHECKS_RUN_DOCS,
      });
      return;
    }

    const registeredChecks = options.checks || [];
    const cmsClient = new RootCMSClient(req.rootConfig!);

    // Collection schemas are shared by every doc in a collection, so resolve
    // each one at most once per request.
    const collectionSchemas = new Map<
      string,
      Promise<schema.Collection | null>
    >();
    function loadCollectionSchema(collectionId: string) {
      let promise = collectionSchemas.get(collectionId);
      if (!promise) {
        promise = getCollectionSchema(req, collectionId).catch(() => null);
        collectionSchemas.set(collectionId, promise);
      }
      return promise;
    }

    // Expand the requested docs into the individual check runs configured on
    // each doc's collection.
    const runs: Array<{
      docId: string;
      collectionId: string;
      slug: string;
      collectionSchema: schema.Collection | null;
      check: CMSCheck;
      level: PublishCheckLevel;
    }> = [];
    for (const docId of docIds) {
      let collectionId: string;
      let slug: string;
      try {
        ({collection: collectionId, slug} = parseDocId(docId));
      } catch {
        // Ignore malformed doc ids; there are no checks to run for them.
        continue;
      }
      const collectionSchema = await loadCollectionSchema(collectionId);
      const configuredChecks = normalizePublishChecks(
        collectionSchema?.publishing?.checks
      );
      for (const configuredCheck of configuredChecks) {
        const check = registeredChecks.find((c) => c.id === configuredCheck.id);
        // Skip checks that aren't registered or that are restricted to other
        // collections. A collection referencing an unknown check shouldn't
        // block publishing, since that would make a config typo unrecoverable
        // for non-admins.
        if (!check) {
          console.warn(
            `check not registered: "${configuredCheck.id}" (configured on collection "${collectionId}")`
          );
          continue;
        }
        if (check.collections && !check.collections.includes(collectionId)) {
          continue;
        }
        runs.push({
          docId,
          collectionId,
          slug,
          collectionSchema,
          check,
          level: configuredCheck.level,
        });
      }
    }

    const results: PublishCheckResult[] = [];
    await runPool(runs, CHECKS_RUN_CONCURRENCY, async (run) => {
      const base = {
        docId: run.docId,
        checkId: run.check.id,
        label: run.check.label,
        level: run.level,
      };
      try {
        const result = await run.check.run({
          rootConfig: req.rootConfig!,
          cmsClient,
          docId: run.docId,
          collectionId: run.collectionId,
          slug: run.slug,
          collectionSchema: run.collectionSchema,
        });
        results.push({
          ...base,
          status: result.status,
          message: result.message,
          metadata: result.metadata,
        });
      } catch (err: any) {
        // A check that throws is reported as an `error` result rather than
        // failing the whole request, so one broken check doesn't hide the
        // results of the others.
        console.error(err.stack || err);
        results.push({
          ...base,
          status: 'error',
          message: `Check failed to run: ${err.message || 'UNKNOWN'}`,
        });
      }
    });

    // Sort for a stable presentation order in the UI, since results are
    // pushed in completion order.
    results.sort(
      (a, b) =>
        a.docId.localeCompare(b.docId) || a.checkId.localeCompare(b.checkId)
    );
    res.status(200).json({success: true, data: {results}});
  });

  /**
   * Imports translations from a registered translation service.
   *
   * ```
   * POST /cms/api/translations.import
   * {"serviceId": "crowdin", "docId": "Pages/index", "data": [...]}
   * ```
   */
  server.use(
    '/cms/api/translations.import',
    async (req: Request, res: Response) => {
      await handleTranslationServiceRequest(req, res, 'import');
    }
  );

  /**
   * Exports translations to a registered translation service.
   *
   * ```
   * POST /cms/api/translations.export
   * {"serviceId": "crowdin", "docId": "Pages/index", "data": [...]}
   * ```
   */
  server.use(
    '/cms/api/translations.export',
    async (req: Request, res: Response) => {
      await handleTranslationServiceRequest(req, res, 'export');
    }
  );

  /** Shared handler for translation service import/export endpoints. */
  async function handleTranslationServiceRequest(
    req: Request,
    res: Response,
    action: 'import' | 'export'
  ) {
    if (
      req.method !== 'POST' ||
      !String(req.get('content-type')).startsWith('application/json')
    ) {
      res.status(400).json({success: false, error: 'BAD_REQUEST'});
      return;
    }
    if (!req.user?.email) {
      res.status(401).json({success: false, error: 'UNAUTHORIZED'});
      return;
    }

    const reqBody = req.body || {};
    const serviceId = String(reqBody.serviceId || '').trim();
    const docId = String(reqBody.docId || '').trim();
    const data = Array.isArray(reqBody.data) ? reqBody.data : [];

    // Validate data rows have expected shape.
    for (const row of data) {
      if (
        typeof row?.source !== 'string' ||
        typeof row?.translations !== 'object' ||
        row.translations === null ||
        Array.isArray(row.translations)
      ) {
        res.status(400).json({success: false, error: 'INVALID_DATA_FORMAT'});
        return;
      }
      for (const value of Object.values(row.translations)) {
        if (typeof value !== 'string') {
          res.status(400).json({success: false, error: 'INVALID_DATA_FORMAT'});
          return;
        }
      }
      if (
        row.description !== undefined &&
        typeof row.description !== 'string'
      ) {
        res.status(400).json({success: false, error: 'INVALID_DATA_FORMAT'});
        return;
      }
    }

    if (!serviceId || !docId) {
      res.status(400).json({success: false, error: 'MISSING_REQUIRED_FIELD'});
      return;
    }

    const services = options.translations || [];
    const service = services.find((s) => s.id === serviceId);
    if (!service) {
      res.status(404).json({success: false, error: 'SERVICE_NOT_FOUND'});
      return;
    }

    const handler = action === 'import' ? service.onImport : service.onExport;
    if (!handler) {
      res.status(400).json({
        success: false,
        error: `SERVICE_DOES_NOT_SUPPORT_${action.toUpperCase()}`,
      });
      return;
    }

    let collectionId: string;
    let slug: string;
    try {
      const parsed = parseDocId(docId);
      collectionId = parsed.collection;
      slug = parsed.slug;
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(400).json({success: false, error: 'INVALID_DOC_ID'});
      return;
    }

    try {
      const cmsClient = new RootCMSClient(req.rootConfig!);
      const i18nConfig = req.rootConfig?.i18n || {};
      const locales = i18nConfig.locales || [];
      const translationLanguages = toTranslationLanguages(i18nConfig, locales);

      const result = await handler(
        {
          rootConfig: req.rootConfig!,
          cmsClient,
          docId,
          collectionId,
          slug,
          locales,
          translationLanguages,
          user: {email: req.user!.email},
        },
        data
      );
      res.status(200).json({success: true, data: result});
    } catch (err: any) {
      console.error(err.stack || err);
      res.status(500).json({success: false, error: err.message || 'UNKNOWN'});
    }
  }

  function testMatchesEtag(
    ifNoneMatchHeader: string | string[] | undefined,
    etag: string
  ): boolean {
    if (!ifNoneMatchHeader) {
      return false;
    }
    const raw = Array.isArray(ifNoneMatchHeader)
      ? ifNoneMatchHeader.join(',')
      : ifNoneMatchHeader;
    return raw
      .split(',')
      .map((part) => part.trim().replace(/^W\//, ''))
      .some((candidate) => candidate === '*' || candidate === etag);
  }

  function testIsSameAsUploadsBucket(
    snapshotsBucket: string,
    uploadsBucket?: string
  ): boolean {
    const normalizedSnapshots = normalizeGcsBucketName(snapshotsBucket);
    const normalizedUploads = normalizeGcsBucketName(uploadsBucket);
    return Boolean(
      normalizedSnapshots &&
      normalizedUploads &&
      normalizedSnapshots === normalizedUploads
    );
  }

  /**
   * Uploads a visual snapshot image (`image/webp` or `image/png`) to the
   * configured private GCS bucket. Requires `ADMIN` or `EDITOR` role.
   */
  server.use(
    '/cms/api/snapshots.upload',
    async (req: Request, res: Response) => {
      if (req.method !== 'POST') {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }

      const cmsClient = new RootCMSClient(req.rootConfig!);
      const cmsConfig = cmsClient.cmsPlugin.getConfig();
      const snapshotsBucket = cmsConfig.snapshots?.bucket?.trim();
      if (!snapshotsBucket) {
        res.status(400).json({
          success: false,
          error: 'Snapshots bucket is not configured',
        });
        return;
      }
      if (
        testIsSameAsUploadsBucket(
          snapshotsBucket,
          cmsConfig.firebaseConfig?.storageBucket
        )
      ) {
        res.status(400).json({
          success: false,
          error:
            'Snapshots bucket must be a dedicated private GCS bucket, not firebaseConfig.storageBucket.',
        });
        return;
      }

      try {
        const role = await cmsClient.getUserRole(req.user.email);
        if (role !== 'ADMIN' && role !== 'EDITOR') {
          res.status(403).json({success: false, error: 'FORBIDDEN'});
          return;
        }

        const rawContentType = String(req.headers['content-type'] || '');
        const contentType = rawContentType.split(';')[0].trim().toLowerCase();
        if (contentType !== 'image/webp' && contentType !== 'image/png') {
          res.status(400).json({success: false, error: 'INVALID_CONTENT_TYPE'});
          return;
        }
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({success: false, error: 'EMPTY_BODY'});
          return;
        }

        const result = await uploadSnapshotImage({
          app: cmsClient.app,
          bucketName: snapshotsBucket,
          siteId: cmsClient.projectId,
          bytes: req.body,
          contentType,
        });
        res.status(200).json({
          success: true,
          key: result.key,
          byteSize: result.byteSize,
        });
      } catch (err: any) {
        if (
          err instanceof SnapshotBucketPublicError ||
          err instanceof SnapshotValidationError
        ) {
          res.status(400).json({success: false, error: err.message});
          return;
        }
        console.error(err?.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );

  /**
   * Streams a persisted visual snapshot image from the private GCS bucket.
   * Requires any signed-in CMS project role (`VIEWER` or above).
   *
   * NOTE: Snapshot keys are content-addressed per site (`{siteId}/snapshots/`)
   * rather than bound to an individual collection or document, matching the
   * current project-wide read model where `VIEWER`+ can read all drafts and
   * versions in the site. Revisit if per-collection read ACLs are added.
   */
  server.use(
    '/cms/api/snapshots.image',
    async (req: Request, res: Response) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(400).json({success: false, error: 'BAD_REQUEST'});
        return;
      }
      if (!req.user?.email) {
        res.status(401).json({success: false, error: 'UNAUTHORIZED'});
        return;
      }

      const cmsClient = new RootCMSClient(req.rootConfig!);
      const cmsConfig = cmsClient.cmsPlugin.getConfig();
      const snapshotsBucket = cmsConfig.snapshots?.bucket?.trim();
      if (
        !snapshotsBucket ||
        testIsSameAsUploadsBucket(
          snapshotsBucket,
          cmsConfig.firebaseConfig?.storageBucket
        )
      ) {
        res.status(404).json({success: false, error: 'NOT_FOUND'});
        return;
      }

      try {
        const role = await cmsClient.getUserRole(req.user.email);
        if (
          role !== 'ADMIN' &&
          role !== 'EDITOR' &&
          role !== 'CONTRIBUTOR' &&
          role !== 'VIEWER'
        ) {
          res.status(403).json({success: false, error: 'FORBIDDEN'});
          return;
        }

        const key = String(req.query.key || '');
        if (!isValidSnapshotKey(key)) {
          res.status(400).json({success: false, error: 'INVALID_KEY'});
          return;
        }

        const etag = `"${key.split('.')[0]}"`;
        const contentType = key.endsWith('.webp') ? 'image/webp' : 'image/png';
        const setSnapshotHeaders = () => {
          res.setHeader('Cache-Control', 'private, no-cache');
          res.setHeader('ETag', etag);
          res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
          res.setHeader('X-Content-Type-Options', 'nosniff');
        };

        if (testMatchesEtag(req.headers['if-none-match'], etag)) {
          const exists = await checkSnapshotImageExists({
            app: cmsClient.app,
            bucketName: snapshotsBucket,
            siteId: cmsClient.projectId,
            key,
          });
          if (!exists) {
            res.status(404).json({success: false, error: 'NOT_FOUND'});
            return;
          }
          setSnapshotHeaders();
          res.status(304).end();
          return;
        }

        const image = await readSnapshotImage({
          app: cmsClient.app,
          bucketName: snapshotsBucket,
          siteId: cmsClient.projectId,
          key,
        });
        if (!image) {
          res.status(404).json({success: false, error: 'NOT_FOUND'});
          return;
        }

        res.setHeader('Content-Type', contentType);
        setSnapshotHeaders();
        if (req.method === 'HEAD') {
          res.status(200).end();
          return;
        }
        res.status(200).end(image.bytes);
      } catch (err: any) {
        if (
          err instanceof SnapshotBucketPublicError ||
          err instanceof SnapshotValidationError
        ) {
          res.status(400).json({success: false, error: err.message});
          return;
        }
        console.error(err?.stack || err);
        res.status(500).json({success: false, error: 'UNKNOWN'});
      }
    }
  );
}
