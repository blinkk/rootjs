import {Timestamp} from 'firebase/firestore';
import {describe, expect, it} from 'vitest';
import type {CMSDoc} from '../documents/doc.js';
import type {Release} from './release.js';
import {computeDocScheduleConflicts} from './schedule-conflicts.js';

function makeTimestamp(ms: number): Timestamp {
  return {toMillis: () => ms} as unknown as Timestamp;
}

function makeDraft(docId: string, sys?: Partial<CMSDoc['sys']>): CMSDoc {
  const [collection, slug] = docId.split('/');
  return {
    id: docId,
    collection,
    slug,
    sys: {
      createdAt: makeTimestamp(1_000),
      createdBy: 'author@example.com',
      modifiedAt: makeTimestamp(2_000),
      modifiedBy: 'author@example.com',
      ...sys,
    },
    fields: {},
  };
}

describe('computeDocScheduleConflicts', () => {
  const t1 = makeTimestamp(1_800_000_000_000);
  const t2 = makeTimestamp(1_800_003_600_000);

  it('returns empty when no docs or releases are scheduled', () => {
    const drafts = {
      'Pages/home': makeDraft('Pages/home'),
    };
    const releases: Release[] = [
      {id: 'unscheduled', docIds: ['Pages/home']},
      {
        id: 'published-rel',
        docIds: ['Pages/home'],
        publishedAt: t1,
        scheduledAt: t1,
      },
      {
        id: 'archived-rel',
        docIds: ['Pages/home'],
        archivedAt: t1,
        scheduledAt: t1,
      },
    ];

    expect(
      computeDocScheduleConflicts(['Pages/home'], drafts, releases)
    ).toEqual([]);
  });

  it('detects direct doc schedules and ignores archived drafts', () => {
    const drafts = {
      'Pages/home': makeDraft('Pages/home', {
        scheduledAt: t1,
        scheduledBy: 'alice@example.com',
      }),
      'Pages/archived': makeDraft('Pages/archived', {
        scheduledAt: t1,
        scheduledBy: 'alice@example.com',
        archivedAt: t1,
      }),
    };

    const conflicts = computeDocScheduleConflicts(
      ['Pages/home', 'Pages/archived'],
      drafts,
      []
    );
    expect(conflicts).toEqual([
      {
        docId: 'Pages/home',
        docSchedule: {
          scheduledAt: t1,
          scheduledBy: 'alice@example.com',
        },
        releases: [],
      },
    ]);
  });

  it('detects conflicts across both direct schedules and scheduled releases', () => {
    const drafts = {
      'Pages/home': makeDraft('Pages/home', {
        scheduledAt: t1,
        scheduledBy: 'alice@example.com',
      }),
      'Pages/about': makeDraft('Pages/about'),
    };
    const releases: Release[] = [
      {
        id: 'launch-a',
        docIds: ['Pages/home', 'Pages/about'],
        scheduledAt: t2,
        scheduledBy: 'bob@example.com',
      },
      {
        id: 'launch-b',
        docIds: ['Pages/about'],
        scheduledAt: t1,
        scheduledBy: 'carol@example.com',
      },
    ];

    const conflicts = computeDocScheduleConflicts(
      ['Pages/home', 'Pages/about', 'Pages/home'],
      drafts,
      releases,
      {excludeReleaseId: 'launch-b'}
    );
    expect(conflicts).toEqual([
      {
        docId: 'Pages/home',
        docSchedule: {
          scheduledAt: t1,
          scheduledBy: 'alice@example.com',
        },
        releases: [
          {
            releaseId: 'launch-a',
            scheduledAt: t2,
            scheduledBy: 'bob@example.com',
          },
        ],
      },
      {
        docId: 'Pages/about',
        releases: [
          {
            releaseId: 'launch-a',
            scheduledAt: t2,
            scheduledBy: 'bob@example.com',
          },
        ],
      },
    ]);
  });
});
