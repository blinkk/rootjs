// @vitest-environment node
/**
 * Integration tests for scheduled publishing (issue #1550).
 *
 * Scheduling state is stored in two places: `sys.scheduledAt` on the draft doc
 * (which drives the CMS UI) and the `Scheduled/<slug>` doc (which drives the
 * cron publisher). These tests verify the two stay in sync and that scheduled
 * publishing respects publishing locks and archiving.
 *
 * Requires the firestore emulator (run via `firebase emulators:exec`).
 */

import {App, deleteApp, initializeApp} from 'firebase-admin/app';
import {Firestore, Timestamp, getFirestore} from 'firebase-admin/firestore';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {RootCMSClient} from './client.js';

function createTestClient(db: Firestore, projectId: string): RootCMSClient {
  const client = Object.create(RootCMSClient.prototype);
  Object.assign(client, {
    projectId,
    db,
    user: 'root-cms-client',
    logActions: true,
    cmsPlugin: {
      getConfig: () => ({
        experiments: {v2TranslationsManager: false},
        dependencyGraph: false,
      }),
    },
  });
  return client as RootCMSClient;
}

/**
 * Seeds a draft doc and a matching `Scheduled` record, mirroring what
 * `cmsScheduleDoc()` writes in the CMS UI.
 */
async function seedScheduledDoc(
  db: Firestore,
  projectId: string,
  slug: string,
  options?: {
    scheduledAt?: Timestamp;
    draftSys?: Record<string, any>;
    draftFields?: Record<string, any>;
    scheduledFields?: Record<string, any>;
  }
) {
  const collectionPath = `Projects/${projectId}/Collections/pages`;
  const modifiedAt = Timestamp.fromMillis(Date.now() - 60000);
  const scheduledAt =
    options?.scheduledAt ?? Timestamp.fromMillis(Date.now() - 1000);
  const scheduledDoc: Record<string, any> = {
    id: `pages/${slug}`,
    collection: 'pages',
    slug,
    sys: {
      scheduledAt,
      scheduledBy: 'scheduler@example.com',
    },
  };
  if (options?.scheduledFields) {
    scheduledDoc.fields = options.scheduledFields;
  }
  await db.doc(`${collectionPath}/Scheduled/${slug}`).set(scheduledDoc);
  await db.doc(`${collectionPath}/Drafts/${slug}`).set({
    id: `pages/${slug}`,
    collection: 'pages',
    slug,
    sys: {
      createdAt: modifiedAt,
      createdBy: 'seed@example.com',
      modifiedAt,
      modifiedBy: 'seed@example.com',
      scheduledAt,
      scheduledBy: 'scheduler@example.com',
      ...options?.draftSys,
    },
    fields: options?.draftFields ?? {title: 'draft title'},
  });
}

describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)(
  'scheduled publishing (issue #1550)',
  () => {
    let app: App;
    let db: Firestore;

    beforeAll(() => {
      app = initializeApp({projectId: 'demo-issue-1550'}, 'issue-1550');
      db = getFirestore(app);
    });

    afterAll(async () => {
      await deleteApp(app);
    });

    it('unpublishDocs() clears the schedule from the draft', async () => {
      const projectId = 'unpublish-scheduled-test';
      const client = createTestClient(db, projectId);
      await seedScheduledDoc(db, projectId, 'foo', {
        scheduledAt: Timestamp.fromMillis(Date.now() + 60 * 60 * 1000),
      });

      await client.unpublishDocs(['pages/foo']);

      const collectionPath = `Projects/${projectId}/Collections/pages`;
      const draft = (await db.doc(`${collectionPath}/Drafts/foo`).get()).data();
      expect(draft?.sys?.scheduledAt).toBeUndefined();
      expect(draft?.sys?.scheduledBy).toBeUndefined();
      const scheduled = await db.doc(`${collectionPath}/Scheduled/foo`).get();
      expect(scheduled.exists).toBe(false);
    });

    it('publishScheduledDocs() publishes the current draft directly', async () => {
      const projectId = 'scheduled-current-draft-test';
      const client = createTestClient(db, projectId);
      // The draft was edited after the doc was scheduled, and even if a legacy
      // Scheduled doc still has an older fields snapshot, the current draft is
      // published instead.
      await seedScheduledDoc(db, projectId, 'edited', {
        draftSys: {modifiedAt: Timestamp.fromMillis(Date.now() - 30000)},
        draftFields: {title: 'updated draft title'},
        scheduledFields: {title: 'stale snapshot title'},
      });
      await seedScheduledDoc(db, projectId, 'unedited', {
        draftFields: {title: 'unedited title'},
      });

      const published = await client.publishScheduledDocs();
      expect(published.map((doc) => doc.id).sort()).toEqual([
        'pages/edited',
        'pages/unedited',
      ]);

      const collectionPath = `Projects/${projectId}/Collections/pages`;
      const editedPublished = (
        await db.doc(`${collectionPath}/Published/edited`).get()
      ).data()!;
      expect(editedPublished.fields).toEqual({title: 'updated draft title'});
      expect(editedPublished.sys.scheduledAt).toBeUndefined();
      expect(editedPublished.sys.scheduledBy).toBeUndefined();
      expect(editedPublished.sys.publishedBy).toBe('scheduler@example.com');

      const editedDraft = (
        await db.doc(`${collectionPath}/Drafts/edited`).get()
      ).data()!;
      expect(editedDraft.sys.scheduledAt).toBeUndefined();
      expect(editedDraft.sys.publishedAt.toMillis()).toBeGreaterThan(
        editedDraft.sys.modifiedAt.toMillis()
      );

      const uneditedPublished = (
        await db.doc(`${collectionPath}/Published/unedited`).get()
      ).data()!;
      expect(uneditedPublished.fields).toEqual({title: 'unedited title'});

      const uneditedDraft = (
        await db.doc(`${collectionPath}/Drafts/unedited`).get()
      ).data()!;
      expect(uneditedDraft.sys.scheduledAt).toBeUndefined();
      expect(uneditedDraft.sys.publishedAt.toMillis()).toBeGreaterThan(
        uneditedDraft.sys.modifiedAt.toMillis()
      );
    });

    it('publishDocs() clears scheduling metadata from Published and Drafts', async () => {
      const projectId = 'publish-clears-schedule-test';
      const client = createTestClient(db, projectId);
      await seedScheduledDoc(db, projectId, 'overlap', {
        scheduledAt: Timestamp.fromMillis(Date.now() + 60 * 60 * 1000),
        draftFields: {title: 'release title'},
      });

      await client.publishDocs(['pages/overlap'], {
        publishedBy: 'publisher@example.com',
      });

      const collectionPath = `Projects/${projectId}/Collections/pages`;
      const publishedDoc = (
        await db.doc(`${collectionPath}/Published/overlap`).get()
      ).data()!;
      expect(publishedDoc.fields).toEqual({title: 'release title'});
      expect(publishedDoc.sys.scheduledAt).toBeUndefined();
      expect(publishedDoc.sys.scheduledBy).toBeUndefined();

      const draftDoc = (
        await db.doc(`${collectionPath}/Drafts/overlap`).get()
      ).data()!;
      expect(draftDoc.sys.scheduledAt).toBeUndefined();
      expect(draftDoc.sys.scheduledBy).toBeUndefined();

      const scheduledDoc = await db
        .doc(`${collectionPath}/Scheduled/overlap`)
        .get();
      expect(scheduledDoc.exists).toBe(false);
    });

    it('publishScheduledDocs() skips locked and archived docs and records errors', async () => {
      const projectId = 'scheduled-locked-test';
      const client = createTestClient(db, projectId);
      await seedScheduledDoc(db, projectId, 'locked', {
        draftSys: {
          publishingLocked: {
            lockedAt: Timestamp.now(),
            lockedBy: 'locker@example.com',
            reason: 'embargo',
          },
        },
      });
      await seedScheduledDoc(db, projectId, 'archived', {
        draftSys: {
          archivedAt: Timestamp.now(),
          archivedBy: 'archiver@example.com',
        },
      });
      await seedScheduledDoc(db, projectId, 'ok');

      const published = await client.publishScheduledDocs();
      expect(published.map((doc) => doc.id)).toEqual(['pages/ok']);

      const collectionPath = `Projects/${projectId}/Collections/pages`;
      for (const slug of ['locked', 'archived']) {
        const publishedDoc = await db
          .doc(`${collectionPath}/Published/${slug}`)
          .get();
        expect(publishedDoc.exists).toBe(false);
      }
      // The locked doc remains scheduled and records why publishing failed.
      const lockedScheduled = await db
        .doc(`${collectionPath}/Scheduled/locked`)
        .get();
      expect(lockedScheduled.exists).toBe(true);
      const lockedDraft = (
        await db.doc(`${collectionPath}/Drafts/locked`).get()
      ).data()!;
      expect(lockedDraft.sys.scheduledPublishError?.message).toBe(
        'Publishing is locked by locker@example.com: embargo'
      );
      expect(lockedDraft.sys.scheduledPublishError?.failedAt).toBeDefined();
      const firstFailedAt =
        lockedDraft.sys.scheduledPublishError.failedAt.toMillis();

      const archivedDraft = (
        await db.doc(`${collectionPath}/Drafts/archived`).get()
      ).data()!;
      expect(archivedDraft.sys.scheduledPublishError?.message).toBe(
        'Cannot publish archived doc.'
      );

      // Re-running with the same error does not rewrite the error or spam the
      // action log.
      await client.publishScheduledDocs();
      const lockedDraftAfterRetry = (
        await db.doc(`${collectionPath}/Drafts/locked`).get()
      ).data()!;
      expect(
        lockedDraftAfterRetry.sys.scheduledPublishError.failedAt.toMillis()
      ).toBe(firstFailedAt);
      const failureActions = (
        await db
          .collection(`Projects/${projectId}/ActionLogs`)
          .where('action', '==', 'doc.scheduled_publish_failed')
          .get()
      ).docs.map((d) => d.data().metadata?.docId);
      expect(failureActions.sort()).toEqual(['pages/archived', 'pages/locked']);

      // Once the lock is removed, the doc publishes and clears the error.
      await db.doc(`${collectionPath}/Drafts/locked`).update({
        'sys.publishingLocked': null,
      });
      const publishedAfterUnlock = await client.publishScheduledDocs();
      expect(publishedAfterUnlock.map((doc) => doc.id)).toEqual([
        'pages/locked',
      ]);
      const unlockedDraft = (
        await db.doc(`${collectionPath}/Drafts/locked`).get()
      ).data()!;
      expect(unlockedDraft.sys.scheduledPublishError).toBeUndefined();
      const unlockedPublished = (
        await db.doc(`${collectionPath}/Published/locked`).get()
      ).data()!;
      expect(unlockedPublished.sys.scheduledPublishError).toBeUndefined();
    });

    it('publishScheduledReleases() skips archived releases, isolates failures, and records errors', async () => {
      const projectId = 'scheduled-releases-test';
      const client = createTestClient(db, projectId);
      const collectionPath = `Projects/${projectId}/Collections/pages`;
      for (const slug of ['a', 'b', 'c']) {
        await db.doc(`${collectionPath}/Drafts/${slug}`).set({
          id: `pages/${slug}`,
          collection: 'pages',
          slug,
          sys: {
            createdAt: Timestamp.now(),
            createdBy: 'seed@example.com',
            modifiedAt: Timestamp.now(),
            modifiedBy: 'seed@example.com',
            ...(slug === 'b'
              ? {
                  publishingLocked: {
                    lockedAt: Timestamp.now(),
                    lockedBy: 'locker@example.com',
                    reason: 'embargo',
                  },
                }
              : {}),
          },
          fields: {title: slug},
        });
      }
      const scheduledAt = Timestamp.fromMillis(Date.now() - 1000);
      const releases: Record<string, string[]> = {
        archived: ['pages/a'],
        locked: ['pages/b'],
        ok: ['pages/c'],
      };
      for (const [id, docIds] of Object.entries(releases)) {
        await db.doc(`Projects/${projectId}/Releases/${id}`).set({
          id,
          docIds,
          scheduledAt,
          scheduledBy: 'scheduler@example.com',
          ...(id === 'archived'
            ? {
                archivedAt: Timestamp.now(),
                archivedBy: 'archiver@example.com',
              }
            : {}),
        });
      }

      // The locked release fails with the specific release and doc reason,
      // while the other release is still published.
      await expect(client.publishScheduledReleases()).rejects.toThrow(
        'failed to publish 1 scheduled release(s): locked (publishing is locked for doc: pages/b (embargo))'
      );

      const exists = async (slug: string) =>
        (await db.doc(`${collectionPath}/Published/${slug}`).get()).exists;
      expect(await exists('a')).toBe(false);
      expect(await exists('b')).toBe(false);
      expect(await exists('c')).toBe(true);

      const lockedRelease = (
        await db.doc(`Projects/${projectId}/Releases/locked`).get()
      ).data()!;
      expect(lockedRelease.scheduledAt).toBeDefined();
      expect(lockedRelease.publishedAt).toBeUndefined();
      expect(lockedRelease.scheduledPublishError?.message).toBe(
        'publishing is locked for doc: pages/b (embargo)'
      );
      expect(lockedRelease.scheduledPublishError?.failedAt).toBeDefined();
      const firstFailedAt =
        lockedRelease.scheduledPublishError.failedAt.toMillis();

      // Re-running with the same error deduplicates the Firestore write and
      // action log.
      await expect(client.publishScheduledReleases()).rejects.toThrow(
        'failed to publish 1 scheduled release(s)'
      );
      const lockedReleaseAfterRetry = (
        await db.doc(`Projects/${projectId}/Releases/locked`).get()
      ).data()!;
      expect(
        lockedReleaseAfterRetry.scheduledPublishError.failedAt.toMillis()
      ).toBe(firstFailedAt);
      const releaseFailureActions = (
        await db
          .collection(`Projects/${projectId}/ActionLogs`)
          .where('action', '==', 'release.scheduled_publish_failed')
          .get()
      ).docs.map((d) => d.data().metadata?.releaseId);
      expect(releaseFailureActions.sort()).toEqual(['archived', 'locked']);

      // Once the blocking doc is unlocked, the release publishes and clears
      // its error.
      await db.doc(`${collectionPath}/Drafts/b`).update({
        'sys.publishingLocked': null,
      });
      await client.publishScheduledReleases();
      expect(await exists('b')).toBe(true);
      const publishedRelease = (
        await db.doc(`Projects/${projectId}/Releases/locked`).get()
      ).data()!;
      expect(publishedRelease.publishedAt).toBeDefined();
      expect(publishedRelease.scheduledAt).toBeUndefined();
      expect(publishedRelease.scheduledPublishError).toBeUndefined();
    });

    it('publishDocs() rejects archived docs', async () => {
      const projectId = 'publish-archived-test';
      const client = createTestClient(db, projectId);
      await db.doc(`Projects/${projectId}/Collections/pages/Drafts/foo`).set({
        id: 'pages/foo',
        collection: 'pages',
        slug: 'foo',
        sys: {
          createdAt: Timestamp.now(),
          createdBy: 'seed@example.com',
          modifiedAt: Timestamp.now(),
          modifiedBy: 'seed@example.com',
          archivedAt: Timestamp.now(),
          archivedBy: 'archiver@example.com',
        },
        fields: {},
      });
      await expect(client.publishDocs(['pages/foo'])).rejects.toThrow(
        'cannot publish archived doc: pages/foo'
      );
    });
  }
);
