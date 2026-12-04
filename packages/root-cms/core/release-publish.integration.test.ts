// @vitest-environment node
/**
 * Integration test for release publishing limits (issue #457).
 *
 * Publishing a release used to fail when it contained more than ~30 docs
 * (firestore `in` query limit) or more than 100 docs (write batch reuse after
 * commit). These tests run the real `RootCMSClient` publishing flow against
 * the firestore emulator with 120 docs to verify releases are not limited in
 * the number of docs they contain.
 *
 * Requires the firestore emulator (run via `firebase emulators:exec`).
 */

import {App, deleteApp, initializeApp} from 'firebase-admin/app';
import {Firestore, Timestamp, getFirestore} from 'firebase-admin/firestore';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {RootCMSClient} from './client.js';

const NUM_DOCS = 120;

/**
 * Creates a `RootCMSClient` bound to the emulator db without requiring a full
 * root config / CMS plugin setup. The publishing methods under test only use
 * `db`, `projectId` and the cms plugin config (via `logAction()`).
 */
function createTestClient(db: Firestore, projectId: string): RootCMSClient {
  const client = Object.create(RootCMSClient.prototype);
  Object.assign(client, {
    projectId,
    db,
    user: 'root-cms-client',
    logActions: true,
    // Use the v1 translations system and skip the dependency graph, neither
    // of which this test covers.
    cmsPlugin: {
      getConfig: () => ({
        experiments: {v2TranslationsManager: false},
        dependencyGraph: false,
      }),
    },
  });
  return client as RootCMSClient;
}

async function seedDraftDocs(
  db: Firestore,
  projectId: string,
  collectionId: string,
  slugs: string[]
) {
  const draftsPath = `Projects/${projectId}/Collections/${collectionId}/Drafts`;
  let batch = db.batch();
  let count = 0;
  for (const slug of slugs) {
    batch.set(db.doc(`${draftsPath}/${slug}`), {
      id: `${collectionId}/${slug}`,
      collection: collectionId,
      slug: slug,
      sys: {
        createdAt: Timestamp.now(),
        createdBy: 'seed@example.com',
        modifiedAt: Timestamp.now(),
        modifiedBy: 'seed@example.com',
      },
      fields: {title: `title for ${slug}`},
    });
    count += 1;
    if (count >= 400) {
      await batch.commit();
      batch = db.batch();
      count = 0;
    }
  }
  if (count > 0) {
    await batch.commit();
  }
}

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'release publishing (issue #457)',
  () => {
    let app: App;
    let db: Firestore;

    beforeAll(() => {
      app = initializeApp({projectId: 'demo-issue-457'}, 'issue-457');
      db = getFirestore(app);
    });

    afterAll(async () => {
      await deleteApp(app);
    });

    it(
      `publishDocs() publishes ${NUM_DOCS} docs at once`,
      {timeout: 60000},
      async () => {
        const projectId = 'publish-docs-test';
        const client = createTestClient(db, projectId);
        const slugs = Array.from({length: NUM_DOCS}, (_, i) => `page-${i}`);
        const docIds = slugs.map((slug) => `pages/${slug}`);
        await seedDraftDocs(db, projectId, 'pages', slugs);

        const publishedDocs = await client.publishDocs(docIds, {
          publishedBy: 'publisher@example.com',
        });
        expect(publishedDocs).toHaveLength(NUM_DOCS);

        // Verify all docs were copied to the "Published" collection.
        const publishedSnapshot = await db
          .collection(`Projects/${projectId}/Collections/pages/Published`)
          .get();
        expect(publishedSnapshot.size).toBe(NUM_DOCS);
        const published = await db
          .doc(`Projects/${projectId}/Collections/pages/Published/page-119`)
          .get();
        expect(published.exists).toBe(true);
        expect(published.data()?.fields?.title).toBe('title for page-119');
        expect(published.data()?.sys?.publishedBy).toBe(
          'publisher@example.com'
        );
      }
    );

    it(
      `publishScheduledReleases() publishes a release with ${NUM_DOCS} docs`,
      {timeout: 60000},
      async () => {
        const projectId = 'scheduled-release-test';
        const client = createTestClient(db, projectId);
        const releaseId = 'big-release';
        const slugs = Array.from({length: NUM_DOCS}, (_, i) => `page-${i}`);
        const docIds = slugs.map((slug) => `pages/${slug}`);
        await seedDraftDocs(db, projectId, 'pages', slugs);

        // Schedule a release containing all of the docs.
        const releaseRef = db.doc(
          `Projects/${projectId}/Releases/${releaseId}`
        );
        await releaseRef.set({
          id: releaseId,
          docIds: docIds,
          createdAt: Timestamp.now(),
          createdBy: 'scheduler@example.com',
          scheduledAt: Timestamp.fromMillis(Date.now() - 1000),
          scheduledBy: 'scheduler@example.com',
        });

        await client.publishScheduledReleases();

        // Verify all docs in the release were published.
        const publishedSnapshot = await db
          .collection(`Projects/${projectId}/Collections/pages/Published`)
          .get();
        expect(publishedSnapshot.size).toBe(NUM_DOCS);

        // Verify the version snapshot is tagged with the release id.
        const versionsSnapshot = await db
          .collection(
            `Projects/${projectId}/Collections/pages/Drafts/page-0/Versions`
          )
          .get();
        expect(versionsSnapshot.size).toBe(1);
        expect(versionsSnapshot.docs[0].data().tags).toContain(
          `release:${releaseId}`
        );

        // Verify the release was marked as published.
        const release = (await releaseRef.get()).data()!;
        expect(release.publishedAt).toBeDefined();
        expect(release.publishedBy).toBe('scheduler@example.com');
        expect(release.scheduledAt).toBeUndefined();
        expect(release.scheduledBy).toBeUndefined();
      }
    );

    it('logs publish and unpublish actions', async () => {
      const projectId = 'log-actions-test';
      const client = createTestClient(db, projectId);
      Object.assign(client, {user: 'cli@example.com'});
      await seedDraftDocs(db, projectId, 'pages', ['foo', 'bar']);

      await client.publishDocs(['pages/foo', 'pages/bar']);
      await client.unpublishDocs(['pages/foo']);

      const actions = (
        await db.collection(`Projects/${projectId}/ActionLogs`).get()
      ).docs.map((doc) => doc.data());
      const summary = actions
        .map((action) => `${action.action}:${action.metadata.docId}`)
        .sort();
      expect(summary).toEqual([
        'doc.publish:pages/bar',
        'doc.publish:pages/foo',
        'doc.unpublish:pages/foo',
      ]);
      for (const action of actions) {
        expect(action.by).toBe('cli@example.com');
      }

      // Publishing is attributed to the client user by default.
      const published = await db
        .doc(`Projects/${projectId}/Collections/pages/Published/bar`)
        .get();
      expect(published.data()?.sys?.publishedBy).toBe('cli@example.com');
    });

    it(
      'publishScheduledReleases() splits large nested docs across batches under Firestore index-entry limits (issue #1670)',
      {timeout: 60000},
      async () => {
        const projectId = 'large-docs-release-test';
        const client = createTestClient(db, projectId);
        const releaseId = 'large-docs-release';
        const numLargeDocs = 14;
        const slugs = Array.from(
          {length: numLargeDocs},
          (_, i) => `large-page-${i}`
        );
        const docIds = slugs.map((slug) => `pages/${slug}`);

        // Build deeply nested marshaled CMS fields (~1,600 leaf values =>
        // ~3,200 index entries per copy; across 14 docs x 3 copies that would
        // be ~134,000 index entries in a single batch).
        const makeLargeFields = (docIndex: number) => {
          const sections: Record<string, any> = {_array: [] as string[]};
          for (let s = 0; s < 40; s++) {
            const sectionKey = `sec_${s}`;
            sections._array.push(sectionKey);
            const items: Record<string, any> = {_array: [] as string[]};
            for (let k = 0; k < 8; k++) {
              const itemKey = `item_${k}`;
              items._array.push(itemKey);
              items[itemKey] = {
                title: `Doc ${docIndex} Section ${s} Item ${k}`,
                subtitle: `Subtitle ${docIndex}-${s}-${k}`,
                body: `Body text for doc ${docIndex}, section ${s}, item ${k}.`,
                ctaLabel: `Learn more ${k}`,
                ctaHref: `/docs/${docIndex}/${s}/${k}`,
              };
            }
            sections[sectionKey] = {
              _type: 'CardGrid',
              heading: `Section ${s}`,
              items,
            };
          }
          return {title: `Large Page ${docIndex}`, sections};
        };

        // Seed both Drafts and existing Published docs so the release creates
        // full-sized rollback snapshots alongside Published and Version writes.
        for (let i = 0; i < slugs.length; i++) {
          const slug = slugs[i];
          const fields = makeLargeFields(i);
          const now = Timestamp.now();
          await db
            .doc(`Projects/${projectId}/Collections/pages/Drafts/${slug}`)
            .set({
              id: `pages/${slug}`,
              collection: 'pages',
              slug,
              sys: {
                createdAt: now,
                createdBy: 'seed@example.com',
                modifiedAt: now,
                modifiedBy: 'seed@example.com',
              },
              fields,
            });
          await db
            .doc(`Projects/${projectId}/Collections/pages/Published/${slug}`)
            .set({
              id: `pages/${slug}`,
              collection: 'pages',
              slug,
              sys: {
                createdAt: now,
                createdBy: 'seed@example.com',
                modifiedAt: now,
                modifiedBy: 'seed@example.com',
                publishedAt: now,
                publishedBy: 'seed@example.com',
              },
              fields,
            });
        }

        const releaseRef = db.doc(
          `Projects/${projectId}/Releases/${releaseId}`
        );
        await releaseRef.set({
          id: releaseId,
          docIds,
          createdAt: Timestamp.now(),
          createdBy: 'scheduler@example.com',
          scheduledAt: Timestamp.fromMillis(Date.now() - 1000),
          scheduledBy: 'scheduler@example.com',
        });

        // Spy on `db.batch()` to count underlying WriteBatch commits.
        const origBatch = db.batch.bind(db);
        let commitCount = 0;
        const origBatchFn = db.batch;
        (db as any).batch = () => {
          const batch = origBatch();
          const origCommit = batch.commit.bind(batch);
          batch.commit = async () => {
            commitCount += 1;
            return origCommit();
          };
          return batch;
        };
        try {
          await client.publishScheduledReleases();
        } finally {
          (db as any).batch = origBatchFn;
        }

        // Must have split across many batches rather than attempting 1 commit.
        expect(commitCount).toBeGreaterThanOrEqual(numLargeDocs);

        // Verify all 14 docs were published and have matching rollback
        // snapshot timestamps (confirming Published + RollbackSnapshot stayed
        // atomic in the same WriteBatch).
        const publishedSnap = await db
          .collection(`Projects/${projectId}/Collections/pages/Published`)
          .get();
        expect(publishedSnap.size).toBe(numLargeDocs);

        const firstPublished = (
          await db
            .doc(
              `Projects/${projectId}/Collections/pages/Published/large-page-0`
            )
            .get()
        ).data()!;
        const firstSnapshot = (
          await db
            .doc(
              `Projects/${projectId}/Releases/${releaseId}/RollbackSnapshots/doc:pages--large-page-0`
            )
            .get()
        ).data()!;
        expect(firstPublished.sys.publishedBy).toBe('scheduler@example.com');
        expect(firstSnapshot._rollback.releasedAt.toMillis()).toBe(
          firstPublished.sys.publishedAt.toMillis()
        );

        const release = (await releaseRef.get()).data()!;
        expect(release.publishedAt).toBeDefined();
        expect(release.scheduledAt).toBeUndefined();
      }
    );
  }
);
