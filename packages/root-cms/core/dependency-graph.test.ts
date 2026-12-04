/**
 * Tests for the dependency graph: pure extraction/traversal units, plus
 * Firestore emulator-backed integration tests for DependencyGraphService
 * (see translations-manager.test.ts for details on the emulator setup).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {getApps, initializeApp} from 'firebase-admin/app';
import {Timestamp, getFirestore} from 'firebase-admin/firestore';
import {beforeEach, describe, expect, it} from 'vitest';
import {RootCMSClient, marshalData} from './client.js';
import {
  DependencyGraph,
  DependencyGraphService,
  extractRefDocIds,
  getReferenceDocId,
  isCollectionTracked,
  resolveDependencyGraphFilters,
} from './dependency-graph.js';

describe('dependency graph filters', () => {
  it('treats unset/empty config as "track everything"', () => {
    const filters = resolveDependencyGraphFilters(undefined);
    expect(isCollectionTracked(filters, 'Pages')).toBe(true);
    const emptyFilters = resolveDependencyGraphFilters({
      includeCollections: [],
    });
    expect(isCollectionTracked(emptyFilters, 'Pages')).toBe(true);
  });

  it('respects includeCollections and excludeCollections', () => {
    const filters = resolveDependencyGraphFilters({
      includeCollections: ['Pages', 'Posts'],
      excludeCollections: ['Posts'],
    });
    expect(isCollectionTracked(filters, 'Pages')).toBe(true);
    expect(isCollectionTracked(filters, 'Posts')).toBe(false);
    expect(isCollectionTracked(filters, 'Other')).toBe(false);
  });
});

describe('getReferenceDocId', () => {
  it('matches values saved by reference fields', () => {
    expect(
      getReferenceDocId({id: 'Pages/foo', collection: 'Pages', slug: 'foo'})
    ).toBe('Pages/foo');
  });

  it('normalizes slugs with slashes', () => {
    expect(
      getReferenceDocId({
        id: 'Pages/foo/bar',
        collection: 'Pages',
        slug: 'foo/bar',
      })
    ).toBe('Pages/foo--bar');
    expect(
      getReferenceDocId({
        id: 'Pages/foo--bar',
        collection: 'Pages',
        slug: 'foo--bar',
      })
    ).toBe('Pages/foo--bar');
  });

  it('rejects values with an inconsistent id', () => {
    expect(
      getReferenceDocId({id: 'Other/foo', collection: 'Pages', slug: 'foo'})
    ).toBe(null);
    expect(
      getReferenceDocId({id: 'Pages/other', collection: 'Pages', slug: 'foo'})
    ).toBe(null);
  });

  it('rejects values without the reference shape', () => {
    expect(getReferenceDocId(null)).toBe(null);
    expect(getReferenceDocId('Pages/foo')).toBe(null);
    expect(getReferenceDocId(['Pages/foo'])).toBe(null);
    expect(getReferenceDocId({id: 'Pages/foo'})).toBe(null);
    expect(getReferenceDocId({id: 'Pages/foo', collection: 'Pages'})).toBe(
      null
    );
    expect(getReferenceDocId({id: 'foo', collection: '', slug: 'foo'})).toBe(
      null
    );
    expect(getReferenceDocId({id: 123, collection: 'Pages', slug: 'foo'})).toBe(
      null
    );
  });
});

describe('extractRefDocIds', () => {
  it('extracts a top-level reference field', () => {
    const fields = {
      author: {id: 'Authors/alice', collection: 'Authors', slug: 'alice'},
    };
    expect(extractRefDocIds(fields)).toEqual(['Authors/alice']);
  });

  it('extracts refs from plain arrays (references field)', () => {
    const fields = {
      related: [
        {id: 'Posts/a', collection: 'Posts', slug: 'a'},
        {id: 'Posts/b', collection: 'Posts', slug: 'b'},
      ],
    };
    expect(extractRefDocIds(fields)).toEqual(['Posts/a', 'Posts/b']);
  });

  it('extracts refs from marshaled data (_array objects)', () => {
    const fields = marshalData({
      blocks: [
        {
          _type: 'RelatedPosts',
          posts: [
            {id: 'Posts/a', collection: 'Posts', slug: 'a'},
            {id: 'Posts/b', collection: 'Posts', slug: 'b'},
          ],
        },
        {
          _type: 'Hero',
          cta: {
            link: {id: 'Pages/about', collection: 'Pages', slug: 'about'},
          },
        },
      ],
    });
    expect(extractRefDocIds(fields)).toEqual([
      'Pages/about',
      'Posts/a',
      'Posts/b',
    ]);
  });

  it('dedupes and sorts extracted ids', () => {
    const ref = {id: 'Posts/a', collection: 'Posts', slug: 'a'};
    const fields = {
      one: {...ref},
      two: {...ref},
      zed: {id: 'Authors/z', collection: 'Authors', slug: 'z'},
    };
    expect(extractRefDocIds(fields)).toEqual(['Authors/z', 'Posts/a']);
  });

  it('ignores non-reference data', () => {
    const fields = {
      title: 'Hello',
      count: 3,
      enabled: true,
      empty: null,
      meta: {description: 'World'},
      richtext: {
        time: 123,
        version: '2.28.2',
        blocks: [{type: 'paragraph', data: {text: 'hi'}}],
      },
      // Same keys as a reference but inconsistent id.
      notARef: {id: 'foo', collection: 'Pages', slug: 'bar'},
    };
    expect(extractRefDocIds(fields)).toEqual([]);
    expect(extractRefDocIds(null)).toEqual([]);
    expect(extractRefDocIds(undefined)).toEqual([]);
    expect(extractRefDocIds('string')).toEqual([]);
  });

  it('guards against pathological nesting depth', () => {
    let node: any = {
      ref: {id: 'Posts/deep', collection: 'Posts', slug: 'deep'},
    };
    for (let i = 0; i < 150; i++) {
      node = {child: node};
    }
    // The deeply-buried ref is beyond the depth cap and ignored; the walk
    // terminates without a stack overflow.
    expect(extractRefDocIds(node)).toEqual([]);
  });
});

describe('DependencyGraph', () => {
  const edges = {
    'Pages/index': ['Posts/a', 'Posts/b'],
    'Posts/a': ['Authors/alice'],
    'Posts/b': ['Authors/alice', 'Authors/bob'],
    'Authors/alice': [],
    'Cycles/a': ['Cycles/b'],
    'Cycles/b': ['Cycles/a'],
  };

  function createGraph() {
    return new DependencyGraph('draft', edges, 123);
  }

  it('resolves direct dependencies with transitive: false', () => {
    const graph = createGraph();
    expect(graph.getDependencies('Pages/index', {transitive: false})).toEqual([
      'Posts/a',
      'Posts/b',
    ]);
  });

  it('resolves transitive dependencies by default', () => {
    const graph = createGraph();
    expect(graph.getDependencies('Pages/index')).toEqual([
      'Authors/alice',
      'Authors/bob',
      'Posts/a',
      'Posts/b',
    ]);
  });

  it('accepts multiple input docs and excludes them from the result', () => {
    const graph = createGraph();
    expect(graph.getDependencies(['Pages/index', 'Posts/a'])).toEqual([
      'Authors/alice',
      'Authors/bob',
      'Posts/b',
    ]);
  });

  it('handles reference cycles', () => {
    const graph = createGraph();
    expect(graph.getDependencies('Cycles/a')).toEqual(['Cycles/b']);
    expect(graph.getDependencies(['Cycles/a', 'Cycles/b'])).toEqual([]);
  });

  it('normalizes input doc ids', () => {
    const graph = new DependencyGraph(
      'draft',
      {'Pages/foo--bar': ['Posts/a']},
      123
    );
    expect(graph.getDependencies('Pages/foo/bar')).toEqual(['Posts/a']);
  });

  it('resolves direct dependents', () => {
    const graph = createGraph();
    expect(graph.getDependents('Authors/alice', {transitive: false})).toEqual([
      'Posts/a',
      'Posts/b',
    ]);
  });

  it('resolves transitive dependents by default', () => {
    const graph = createGraph();
    expect(graph.getDependents('Authors/alice')).toEqual([
      'Pages/index',
      'Posts/a',
      'Posts/b',
    ]);
  });
});

const FIREBASE_PROJECT_ID = 'rootjs-cms-admin-tests';

function getTestApp() {
  const existing = getApps().find((app) => app.name === 'dependency-test');
  if (existing) {
    return existing;
  }
  return initializeApp({projectId: FIREBASE_PROJECT_ID}, 'dependency-test');
}

let projectCounter = 0;

interface TestProject {
  rootConfig: any;
  cmsClient: RootCMSClient;
  /** Creates a service using the project's plugin config. */
  createService: () => DependencyGraphService;
}

/**
 * Creates an isolated test project backed by the Firestore emulator, with a
 * temp rootDir containing empty schema files for the given collections.
 */
function createTestProject(options?: {
  collections?: string[];
  dependencyGraph?: any;
}): TestProject {
  const app = getTestApp();
  const db = getFirestore(app);
  const projectId = `dep-test-${Date.now()}-${projectCounter++}`;
  const collections = options?.collections ?? ['Pages', 'Posts', 'Authors'];
  // Default to enabled, unless the caller explicitly sets the option
  // (including an explicit `undefined`, which tests the unset config path,
  // also enabled).
  const dependencyGraph =
    options && 'dependencyGraph' in options ? options.dependencyGraph : true;
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'root-cms-dep-test-'));
  fs.mkdirSync(path.join(rootDir, 'collections'));
  for (const collectionId of collections) {
    fs.writeFileSync(
      path.join(rootDir, 'collections', `${collectionId}.schema.ts`),
      ''
    );
  }
  const plugin = {
    name: 'root-cms',
    getConfig: () => ({
      id: projectId,
      firebaseConfig: {
        apiKey: 'test',
        authDomain: 'test',
        projectId: FIREBASE_PROJECT_ID,
        storageBucket: 'test',
      },
      dependencyGraph,
    }),
    getFirebaseApp: () => app,
    getFirestore: () => db,
  };
  const rootConfig: any = {
    rootDir,
    i18n: {locales: ['en']},
    plugins: [plugin],
  };
  return {
    rootConfig,
    cmsClient: new RootCMSClient(rootConfig),
    createService: () => new DependencyGraphService(rootConfig),
  };
}

async function seedDoc(
  cmsClient: RootCMSClient,
  docId: string,
  fields: any,
  options?: {mode?: 'draft' | 'published'; modifiedAt?: Timestamp}
) {
  const mode = options?.mode ?? 'draft';
  const modeCollection = mode === 'draft' ? 'Drafts' : 'Published';
  const [collection, slug] = docId.split('/');
  const now = options?.modifiedAt ?? Timestamp.now();
  const sys: any = {
    createdAt: now,
    createdBy: 'test',
    modifiedAt: now,
    modifiedBy: 'test',
    locales: ['en'],
  };
  if (mode === 'published') {
    sys.publishedAt = now;
    sys.publishedBy = 'test';
  }
  await cmsClient.db
    .doc(
      `Projects/${cmsClient.projectId}/Collections/${collection}/${modeCollection}/${slug}`
    )
    .set({
      id: docId,
      collection,
      slug,
      sys,
      fields: marshalData(fields),
    });
}

function ref(docId: string) {
  const [collection, slug] = docId.split('/');
  return {id: docId, collection, slug};
}

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'DependencyGraphService',
  () => {
    let project: TestProject;

    beforeEach(() => {
      project = createTestProject();
    });

    it('is disabled when the dependencyGraph option is false', async () => {
      const disabled = createTestProject({dependencyGraph: false});
      const service = disabled.createService();
      expect(service.isEnabled()).toBe(false);
      expect(await service.runCronUpdate()).toBe(null);
      await expect(service.getGraph('draft')).rejects.toThrow(/disabled/);
      const status = await service.getStatus();
      expect(status.enabled).toBe(false);
      expect(status.lastRun).toBe(null);
    });

    it('builds the graph from draft and published docs', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {
        blocks: [{_type: 'Featured', posts: [ref('Posts/a'), ref('Posts/b')]}],
      });
      await seedDoc(cmsClient, 'Posts/a', {author: ref('Authors/alice')});
      await seedDoc(cmsClient, 'Posts/b', {title: 'No refs'});
      await seedDoc(
        cmsClient,
        'Pages/index',
        {blocks: [{_type: 'Featured', posts: [ref('Posts/a')]}]},
        {mode: 'published'}
      );

      const service = createService();
      const result = await service.rebuildGraph();
      expect(result.skipped).toBe(false);
      expect(result.refDocCounts).toEqual({draft: 2, published: 1});
      expect(result.refCounts).toEqual({draft: 3, published: 1});

      const draftGraph = await service.getGraph('draft');
      expect(draftGraph.edges).toEqual({
        'Pages/index': ['Posts/a', 'Posts/b'],
        'Posts/a': ['Authors/alice'],
      });
      expect(draftGraph.getDependencies('Pages/index')).toEqual([
        'Authors/alice',
        'Posts/a',
        'Posts/b',
      ]);

      const publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({
        'Pages/index': ['Posts/a'],
      });
    });

    it('resolves dependencies via the cms client', async () => {
      const {cmsClient} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      await project.createService().rebuildGraph();

      const graph = await cmsClient.getDependencyGraph({mode: 'draft'});
      expect(graph.getDependencies('Pages/index')).toEqual(['Authors/alice']);
      expect(
        await cmsClient.getDocDependencies(['Pages/index'], {mode: 'draft'})
      ).toEqual(['Authors/alice']);
    });

    it('returns an empty graph when the graph has never been built', async () => {
      const service = project.createService();
      const graph = await service.getGraph('draft');
      expect(graph.edges).toEqual({});
      expect(graph.lastRun).toBe(null);
    });

    it('incrementally updates changed docs via runCronUpdate', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();

      // No changes — the update is skipped.
      expect(await service.runCronUpdate()).toBe(null);

      // Re-seed the doc with different refs (bumps sys.modifiedAt).
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/bob')});
      const result = await service.runCronUpdate();
      expect(result).not.toBe(null);
      expect(result!.skipped).toBe(false);

      const graph = await service.getGraph('draft');
      expect(graph.edges).toEqual({'Pages/index': ['Authors/bob']});
    });

    it('respects the min interval throttle', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();

      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/bob')});
      // lastRun was moments ago, so a large min interval skips the update.
      expect(await service.runCronUpdate({minIntervalMs: 60 * 60 * 1000})).toBe(
        null
      );
      expect(await service.runCronUpdate()).not.toBe(null);
    });

    it('removes edges when docs are deleted', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      await seedDoc(cmsClient, 'Posts/a', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();

      await cmsClient.db
        .doc(`Projects/${cmsClient.projectId}/Collections/Posts/Drafts/a`)
        .delete();

      // The deletion is detected (via count aggregation) and reconciled.
      const result = await service.runCronUpdate();
      expect(result).not.toBe(null);
      const graph = await service.getGraph('draft');
      expect(graph.edges).toEqual({'Pages/index': ['Authors/alice']});
    });

    it('removes edges when a doc no longer has refs', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();

      await seedDoc(cmsClient, 'Pages/index', {title: 'No more refs'});
      await service.runCronUpdate();
      const graph = await service.getGraph('draft');
      expect(graph.edges).toEqual({});
    });

    it('updates published edges when docs are published', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();

      let publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({});

      // Publishing copies the draft to Published and stamps sys.publishedAt.
      await cmsClient.publishDocs(['Pages/index'], {publishedBy: 'test'});
      const result = await service.runCronUpdate();
      expect(result).not.toBe(null);
      publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({
        'Pages/index': ['Authors/alice'],
      });
    });

    it('updates published edges in the publish batch (no cron)', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();
      const statusBefore = await service.getStatus();

      // Load (and cache) the published graph before publishing.
      let publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({});

      // Change the draft's refs, then publish — without running the cron.
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/bob')});
      await cmsClient.publishDocs(['Pages/index'], {publishedBy: 'test'});

      publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({'Pages/index': ['Authors/bob']});

      // The fast-path bumps the cache stamp without moving the cron's
      // incremental watermark.
      const statusAfter = await service.getStatus();
      expect(statusAfter.lastRun).toBe(statusBefore.lastRun);
    });

    it('does not poison cache when getGraph runs during publishDocs commit', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();
      expect((await service.getGraph('published')).edges).toEqual({});

      // Update draft refs, then publish while a concurrent reader calls
      // getGraph('published') right before batch.commit() lands in Firestore.
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/bob')});
      const origBatch = cmsClient.db.batch.bind(cmsClient.db);
      let concurrentRead: Promise<DependencyGraph> | null = null;
      (cmsClient.db as any).batch = () => {
        const batch = origBatch();
        const origCommit = batch.commit.bind(batch);
        batch.commit = async () => {
          // Simulate a concurrent reader arriving after buildPublishBatchOps
          // returned but before the commit is visible in Firestore.
          concurrentRead = service.getGraph('published');
          await concurrentRead;
          return origCommit();
        };
        return batch;
      };
      try {
        await cmsClient.publishDocs(['Pages/index'], {publishedBy: 'test'});
      } finally {
        (cmsClient.db as any).batch = origBatch;
      }

      expect(concurrentRead).not.toBe(null);
      const afterCommit = await service.getGraph('published');
      expect(afterCommit.edges).toEqual({'Pages/index': ['Authors/bob']});
    });

    it('invalidates cache if a later chunk fails after dep graph ops committed', async () => {
      const multi = createTestProject({
        collections: ['Col1', 'Col2', 'Col3', 'Col4'],
      });
      const {cmsClient, createService} = multi;
      // Seed 4 docs across 4 collections, each referencing enough docs to
      // exceed the per-batch index-entry budget across 3 edge ops so the
      // dedicated dep-graph commit splits across 2 chunks.
      const manyRefs = Array.from({length: 3500}, (_, i) =>
        ref(`Authors/author-${i}`)
      );
      const docIds = ['Col1/item', 'Col2/item', 'Col3/item', 'Col4/item'];
      await Promise.all(
        docIds.map((id) => seedDoc(cmsClient, id, {authors: manyRefs}))
      );

      const service = createService();
      await service.rebuildGraph();
      expect((await service.getGraph('published')).edges).toEqual({});

      // Intercept batch commits: verify dep-graph ops never share a batch with
      // doc publish writes, allow dep-graph chunk 1 to commit, then fail
      // dep-graph chunk 2.
      const origBatch = cmsClient.db.batch.bind(cmsClient.db);
      let depGraphCommitCount = 0;
      let mixedBatchSeen = false;
      (cmsClient.db as any).batch = () => {
        const batch = origBatch();
        let hasDocWrite = false;
        let hasDepGraphWrite = false;
        const origSet = batch.set.bind(batch);
        batch.set = ((docRef: any, ...rest: any[]) => {
          if (String(docRef?.path || '').includes('/DependencyGraph/')) {
            hasDepGraphWrite = true;
          } else {
            hasDocWrite = true;
          }
          return (origSet as any)(docRef, ...rest);
        }) as typeof batch.set;
        const origCommit = batch.commit.bind(batch);
        batch.commit = async () => {
          if (hasDocWrite && hasDepGraphWrite) {
            mixedBatchSeen = true;
          }
          if (hasDepGraphWrite) {
            depGraphCommitCount += 1;
            if (depGraphCommitCount === 2) {
              throw new Error('simulated chunk 2 commit failure');
            }
          }
          return origCommit();
        };
        return batch;
      };
      try {
        await expect(
          cmsClient.publishDocs(docIds, {publishedBy: 'test'})
        ).rejects.toThrow('simulated chunk 2 commit failure');
      } finally {
        (cmsClient.db as any).batch = origBatch;
      }

      expect(mixedBatchSeen).toBe(false);
      expect(depGraphCommitCount).toBe(2);
      // Even though chunk 2 threw, chunk 1's edge writes committed, so the
      // local cache must have been invalidated and reload the committed edges.
      const afterPartialCommit = await service.getGraph('published');
      expect(Object.keys(afterPartialCommit.edges).sort()).toEqual([
        'Col1/item',
        'Col2/item',
      ]);
      expect(afterPartialCommit.edges['Col1/item']).toHaveLength(3500);
      expect(afterPartialCommit.edges['Col2/item']).toHaveLength(3500);
    });

    it('removes published edges in the unpublish batch (no cron)', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();
      await cmsClient.publishDocs(['Pages/index'], {publishedBy: 'test'});
      let publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({'Pages/index': ['Authors/alice']});

      await cmsClient.unpublishDocs(['Pages/index'], {unpublishedBy: 'test'});
      publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({});
    });

    it('updates published edges when scheduled docs are published', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();

      // Update the draft and seed a scheduled record whose scheduledAt is in
      // the past (scheduled docs publish the current draft directly).
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/bob')});
      await cmsClient.db
        .doc(
          `Projects/${cmsClient.projectId}/Collections/Pages/Scheduled/index`
        )
        .set({
          id: 'Pages/index',
          collection: 'Pages',
          slug: 'index',
          sys: {
            scheduledAt: Timestamp.fromMillis(Date.now() - 60 * 1000),
            scheduledBy: 'test',
          },
        });
      await cmsClient.publishScheduledDocs();

      const publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({'Pages/index': ['Authors/bob']});
    });

    it('skips the publish fast-path until the graph is built', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      await cmsClient.publishDocs(['Pages/index'], {publishedBy: 'test'});

      const service = createService();
      const status = await service.getStatus();
      expect(status.lastRun).toBe(null);
      const graphDocs = await cmsClient.db
        .collection(`Projects/${cmsClient.projectId}/DependencyGraph`)
        .get();
      expect(graphDocs.empty).toBe(true);
    });

    it('does not write graph docs when the feature is disabled', async () => {
      const disabled = createTestProject({dependencyGraph: false});
      await seedDoc(disabled.cmsClient, 'Pages/index', {
        author: ref('Authors/alice'),
      });
      await disabled.cmsClient.publishDocs(['Pages/index'], {
        publishedBy: 'test',
      });
      const graphDocs = await disabled.cmsClient.db
        .collection(`Projects/${disabled.cmsClient.projectId}/DependencyGraph`)
        .get();
      expect(graphDocs.empty).toBe(true);
    });

    it('syncs published docs on demand (UI publish path)', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {title: 'No refs yet'});
      const service = createService();
      await service.rebuildGraph();

      // Simulate a client-side (CMS UI) publish by writing the published doc
      // directly, then sync.
      await seedDoc(
        cmsClient,
        'Pages/index',
        {author: ref('Authors/alice')},
        {mode: 'published'}
      );
      let result = await service.syncPublishedDocs(['Pages/index']);
      expect(result.synced).toBe(1);
      let publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({'Pages/index': ['Authors/alice']});

      // Simulate a client-side unpublish/delete — the published doc is gone,
      // so its edges are removed on the next sync.
      await cmsClient.db
        .doc(
          `Projects/${cmsClient.projectId}/Collections/Pages/Published/index`
        )
        .delete();
      result = await service.syncPublishedDocs(['Pages/index']);
      expect(result.synced).toBe(1);
      publishedGraph = await service.getGraph('published');
      expect(publishedGraph.edges).toEqual({});
    });

    it('ignores invalid and untracked doc ids in syncPublishedDocs', async () => {
      const scoped = createTestProject({
        dependencyGraph: {includeCollections: ['Pages']},
      });
      const service = scoped.createService();
      await service.rebuildGraph();
      const result = await service.syncPublishedDocs([
        'no-slash',
        'Posts/untracked',
      ]);
      expect(result.synced).toBe(0);
    });

    it('picks up collections added after the initial build', async () => {
      const {cmsClient, rootConfig, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {author: ref('Authors/alice')});
      const service = createService();
      await service.rebuildGraph();

      // Seed docs in a collection that has no schema file yet, then add the
      // schema file. The doc's modifiedAt pre-dates lastRun (so the changed
      // probe misses it), but the new collection is detected via the doc
      // count and fully scanned on the next incremental update.
      await seedDoc(
        cmsClient,
        'Events/launch',
        {page: ref('Pages/index')},
        {modifiedAt: Timestamp.fromMillis(Date.now() - 60 * 60 * 1000)}
      );
      fs.writeFileSync(
        path.join(rootConfig.rootDir, 'collections', 'Events.schema.ts'),
        ''
      );
      const result = await createService().runCronUpdate();
      expect(result).not.toBe(null);
      const graph = await createService().getGraph('draft');
      expect(graph.edges).toEqual({
        'Pages/index': ['Authors/alice'],
        'Events/launch': ['Pages/index'],
      });
    });

    it('scopes the graph to included collections', async () => {
      const scoped = createTestProject({
        dependencyGraph: {includeCollections: ['Pages']},
      });
      await seedDoc(scoped.cmsClient, 'Pages/index', {
        author: ref('Authors/alice'),
      });
      await seedDoc(scoped.cmsClient, 'Posts/a', {
        author: ref('Authors/alice'),
      });
      const service = scoped.createService();
      await service.rebuildGraph();
      const graph = await service.getGraph('draft');
      // Posts is not scanned for outgoing refs, but referenced ids in Pages
      // docs are recorded as-is.
      expect(graph.edges).toEqual({'Pages/index': ['Authors/alice']});
    });

    it('reports status counts', async () => {
      const {cmsClient, createService} = project;
      await seedDoc(cmsClient, 'Pages/index', {
        related: [ref('Posts/a'), ref('Posts/b')],
      });
      const service = createService();
      await service.rebuildGraph();
      const status = await service.getStatus();
      expect(status.enabled).toBe(true);
      expect(status.lastRun).not.toBe(null);
      expect(status.draft).toEqual({docsWithRefs: 1, refs: 2});
      expect(status.published).toEqual({docsWithRefs: 0, refs: 0});
    });
  }
);

describe('DependencyGraphService caching and coalescing', () => {
  function createMockProject(options?: {
    projectId?: string;
    delayMs?: number;
    metaCacheTtlMs?: number;
    initialPublishedRefs?: Record<string, string[]>;
  }) {
    const projectId =
      options?.projectId ?? `mock-dep-cache-${Date.now()}-${projectCounter++}`;
    let metaReads = 0;
    let edgeQueries = 0;
    let lastRunMillis = 1_700_000_000_000;
    let publishedRefs: Record<string, string[]> =
      options?.initialPublishedRefs ?? {
        index: ['Authors/alice'],
      };
    const draftRefs: Record<string, string[]> = {
      index: ['Authors/alice', 'Authors/bob'],
    };
    const delayMs = options?.delayMs ?? 0;
    const wait = () =>
      delayMs > 0 ? new Promise((r) => setTimeout(r, delayMs)) : null;

    const db: any = {
      doc(docPath: string) {
        return {
          async get() {
            if (docPath.endsWith('/DependencyGraph/_meta')) {
              metaReads++;
              await wait();
              return {
                exists: true,
                data: () => ({
                  lastRun: Timestamp.fromMillis(lastRunMillis),
                  docCounts: {},
                  refDocCounts: {draft: 1, published: 1},
                  refCounts: {draft: 2, published: 1},
                }),
              };
            }
            throw new Error(`Unexpected doc.get(${docPath})`);
          },
        };
      },
      collection(colPath: string) {
        return {
          where(_field: string, _op: string, mode: string) {
            return {
              async get() {
                if (colPath.endsWith('/DependencyGraph')) {
                  edgeQueries++;
                  await wait();
                  const refs = mode === 'draft' ? draftRefs : publishedRefs;
                  const docs = [
                    {
                      id: `${mode}--Pages`,
                      data: () => ({mode, collection: 'Pages', refs}),
                    },
                  ];
                  return {
                    forEach(fn: (doc: any) => void) {
                      docs.forEach(fn);
                    },
                  };
                }
                throw new Error(`Unexpected collection.where.get(${colPath})`);
              },
            };
          },
        };
      },
    };

    const rootConfig: any = {
      rootDir: os.tmpdir(),
      i18n: {locales: ['en']},
      plugins: [
        {
          name: 'root-cms',
          getConfig: () => ({
            id: projectId,
            firebaseConfig: {projectId: 'mock'},
            dependencyGraph: true,
          }),
          getFirestore: () => db,
        },
      ],
    };

    return {
      createService: (serviceOptions?: {metaCacheTtlMs?: number}) =>
        new DependencyGraphService(
          rootConfig,
          undefined,
          serviceOptions ??
            (options?.metaCacheTtlMs !== undefined
              ? {metaCacheTtlMs: options.metaCacheTtlMs}
              : undefined)
        ),
      setRemoteUpdate: (
        nextLastRunMillis: number,
        nextPublishedRefs: Record<string, string[]>
      ) => {
        lastRunMillis = nextLastRunMillis;
        publishedRefs = nextPublishedRefs;
      },
      getCounts: () => ({metaReads, edgeQueries}),
    };
  }

  it('caches _meta reads within TTL and supports explicit invalidation', async () => {
    const mock = createMockProject({metaCacheTtlMs: 5_000});
    const service = mock.createService();

    const first = await service.getGraph('published');
    expect(first.edges).toEqual({'Pages/index': ['Authors/alice']});
    expect(mock.getCounts()).toEqual({metaReads: 1, edgeQueries: 1});

    // Repeated calls within TTL reuse the cached graph with zero Firestore
    // reads, even across new DependencyGraphService instances.
    for (let i = 0; i < 10; i++) {
      const next = await mock.createService().getGraph('published');
      expect(next).toBe(first);
    }
    expect(mock.getCounts()).toEqual({metaReads: 1, edgeQueries: 1});

    // Update remote data and verify metaCacheTtlMs: 0 bypasses the _meta cache.
    mock.setRemoteUpdate(1_700_000_005_000, {index: ['Authors/carol']});
    const fresh = await service.getGraph('published', {metaCacheTtlMs: 0});
    expect(fresh.edges).toEqual({'Pages/index': ['Authors/carol']});
    expect(mock.getCounts()).toEqual({metaReads: 2, edgeQueries: 2});

    // Explicit invalidateCache() forces a fresh read on the next call.
    mock.setRemoteUpdate(1_700_000_010_000, {index: ['Authors/dave']});
    service.invalidateCache();
    const afterInvalidate = await service.getGraph('published');
    expect(afterInvalidate.edges).toEqual({'Pages/index': ['Authors/dave']});
    expect(mock.getCounts()).toEqual({metaReads: 3, edgeQueries: 3});
  });

  it('coalesces concurrent cold getGraph() calls onto a single Firestore load', async () => {
    const mock = createMockProject({delayMs: 15, metaCacheTtlMs: 5_000});

    // Fire 20 concurrent published loads and 10 concurrent draft loads while
    // cold: should issue 1 _meta read and 1 edge query per mode.
    const [publishedGraphs, draftGraphs] = await Promise.all([
      Promise.all(
        Array.from({length: 20}, () =>
          mock.createService().getGraph('published')
        )
      ),
      Promise.all(
        Array.from({length: 10}, () => mock.createService().getGraph('draft'))
      ),
    ]);

    expect(mock.getCounts()).toEqual({metaReads: 1, edgeQueries: 2});
    for (const graph of publishedGraphs) {
      expect(graph).toBe(publishedGraphs[0]);
      expect(graph.edges).toEqual({'Pages/index': ['Authors/alice']});
    }
    for (const graph of draftGraphs) {
      expect(graph).toBe(draftGraphs[0]);
      expect(graph.edges).toEqual({
        'Pages/index': ['Authors/alice', 'Authors/bob'],
      });
    }
  });

  it('does not repopulate cache with stale data if invalidated mid-flight', async () => {
    const mock = createMockProject({delayMs: 20, metaCacheTtlMs: 5_000});
    const service = mock.createService();

    const inFlight = service.getGraph('published');
    // Invalidate and update remote state while the first load is in flight.
    mock.setRemoteUpdate(1_700_000_005_000, {index: ['Authors/updated']});
    service.invalidateCache();

    await inFlight;
    // The next call must read the updated state instead of stale cached data.
    const next = await service.getGraph('published');
    expect(next.edges).toEqual({'Pages/index': ['Authors/updated']});
  });

  it('keeps metaCache consistent and bypasses cached-meta loads when metaCacheTtlMs is 0', async () => {
    const mock = createMockProject({delayMs: 15, metaCacheTtlMs: 5_000});
    const service = mock.createService();

    // Warm the _meta cache (T1) and published graph cache.
    const first = await service.getGraph('published');
    expect(first.edges).toEqual({'Pages/index': ['Authors/alice']});
    expect(mock.getCounts()).toEqual({metaReads: 1, edgeQueries: 1});

    // Update remote state to T2, then start a cached-meta load for 'draft'
    // (which reuses cached T1 _meta and queries draft edges) concurrently with
    // a forced fresh read (metaCacheTtlMs: 0) for 'published'.
    mock.setRemoteUpdate(1_700_000_005_000, {index: ['Authors/carol']});
    const freshPublished = await service.getGraph('published', {
      metaCacheTtlMs: 0,
    });
    expect(freshPublished.edges).toEqual({'Pages/index': ['Authors/carol']});
    expect(mock.getCounts()).toEqual({metaReads: 2, edgeQueries: 2});

    // Subsequent default-TTL call must hit the updated cache without
    // regressing to T1 or re-querying Firestore.
    const subsequent = await service.getGraph('published');
    expect(subsequent).toBe(freshPublished);
    expect(subsequent.edges).toEqual({'Pages/index': ['Authors/carol']});
    expect(mock.getCounts()).toEqual({metaReads: 2, edgeQueries: 2});

    // Start an in-flight load with default TTL (freshMeta: false) while
    // updating remote state to T3; a concurrent metaCacheTtlMs: 0 call must
    // NOT coalesce onto the cached-meta load.
    service.invalidateCache();
    const cachedLoad = service.getGraph('published');
    mock.setRemoteUpdate(1_700_000_010_000, {index: ['Authors/dave']});
    const forcedLoad = service.getGraph('published', {metaCacheTtlMs: 0});
    const [, forcedGraph] = await Promise.all([cachedLoad, forcedLoad]);
    expect(forcedGraph.edges).toEqual({'Pages/index': ['Authors/dave']});
  });

  it('caches a reloaded graph when the _meta stamp moves backwards', async () => {
    // A cron rebuild rewrites `_meta` without `updatedAt`, so the stamp can
    // regress after a publish fast-path update.
    const mock = createMockProject({metaCacheTtlMs: 30});
    const service = mock.createService();
    await service.getGraph('published');
    expect(mock.getCounts()).toEqual({metaReads: 1, edgeQueries: 1});
    mock.setRemoteUpdate(1_699_999_999_000, {index: ['Authors/carol']});
    await new Promise((r) => setTimeout(r, 40));
    for (let i = 0; i < 5; i++) {
      const g = await service.getGraph('published');
      expect(g.edges).toEqual({'Pages/index': ['Authors/carol']});
    }
    expect(mock.getCounts()).toEqual({metaReads: 2, edgeQueries: 2});
  });

  it('isolates caches across distinct Firestore instances with the same projectId', async () => {
    const dbOne = createMockProject({
      projectId: 'default',
      metaCacheTtlMs: 5_000,
      initialPublishedRefs: {index: ['Authors/from-db-one']},
    });
    const dbTwo = createMockProject({
      projectId: 'default',
      metaCacheTtlMs: 5_000,
      initialPublishedRefs: {index: ['Authors/from-db-two']},
    });

    const graphOne = await dbOne.createService().getGraph('published');
    const graphTwo = await dbTwo.createService().getGraph('published');

    expect(graphOne.edges).toEqual({'Pages/index': ['Authors/from-db-one']});
    expect(graphTwo.edges).toEqual({'Pages/index': ['Authors/from-db-two']});
    expect(dbOne.getCounts()).toEqual({metaReads: 1, edgeQueries: 1});
    expect(dbTwo.getCounts()).toEqual({metaReads: 1, edgeQueries: 1});
  });
});
