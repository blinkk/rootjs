import {Timestamp} from 'firebase/firestore';
import {useEffect, useMemo, useState} from 'preact/hooks';
import {CMSDoc, getDraftDocs, testIsArchived} from '../documents/doc.js';
import {Release, isPendingRelease, listReleases} from './release.js';

/** Metadata for a direct scheduled publish on a single doc. */
export interface DocScheduleInfo {
  /** Timestamp when the doc is scheduled to publish. */
  scheduledAt: Timestamp;
  /** Email of the user who scheduled the doc, if available. */
  scheduledBy?: string;
}

/** Metadata for a pending scheduled release that includes a doc. */
export interface ReleaseScheduleInfo {
  /** ID of the scheduled release. */
  releaseId: string;
  /** Timestamp when the release is scheduled to publish. */
  scheduledAt: Timestamp;
  /** Email of the user who scheduled the release, if available. */
  scheduledBy?: string;
}

/** Existing schedule(s) found for a single doc. */
export interface DocScheduleConflict {
  /** Full doc ID (e.g. `Pages/home`). */
  docId: string;
  /** Present when the doc itself has a pending scheduled publish. */
  docSchedule?: DocScheduleInfo;
  /** Pending scheduled releases that include this doc. */
  releases: ReleaseScheduleInfo[];
}

/** Options for computing or fetching schedule conflicts. */
export interface FindScheduleConflictsOptions {
  /** Release ID to ignore (e.g. the release currently being scheduled). */
  excludeReleaseId?: string;
}

/** Extracts epoch millis from a Firestore Timestamp-like value, or 0. */
function getTimestampMillis(value: unknown): number {
  if (!value) {
    return 0;
  }
  if (typeof value === 'number') {
    return value;
  }
  if (typeof (value as Timestamp).toMillis === 'function') {
    return (value as Timestamp).toMillis();
  }
  return 0;
}

/**
 * Pure helper that computes existing schedule conflicts for `docIds` given
 * their draft docs and the project's releases.
 */
export function computeDocScheduleConflicts(
  docIds: string[],
  drafts: Record<string, CMSDoc | undefined>,
  releases: Release[],
  options?: FindScheduleConflictsOptions
): DocScheduleConflict[] {
  const uniqueDocIds = Array.from(new Set(docIds));
  if (uniqueDocIds.length === 0) {
    return [];
  }

  // Index pending scheduled releases by doc ID.
  const scheduledReleasesByDocId = new Map<string, ReleaseScheduleInfo[]>();
  for (const release of releases) {
    if (options?.excludeReleaseId && release.id === options.excludeReleaseId) {
      continue;
    }
    if (
      !isPendingRelease(release) ||
      !getTimestampMillis(release.scheduledAt)
    ) {
      continue;
    }
    for (const docId of release.docIds || []) {
      let list = scheduledReleasesByDocId.get(docId);
      if (!list) {
        list = [];
        scheduledReleasesByDocId.set(docId, list);
      }
      list.push({
        releaseId: release.id,
        scheduledAt: release.scheduledAt!,
        scheduledBy: release.scheduledBy,
      });
    }
  }

  const conflicts: DocScheduleConflict[] = [];
  for (const docId of uniqueDocIds) {
    const draft = drafts[docId];
    const hasDocSchedule =
      Boolean(draft) &&
      !testIsArchived(draft!) &&
      getTimestampMillis(draft!.sys?.scheduledAt) > 0;
    const conflictingReleases = scheduledReleasesByDocId.get(docId) || [];

    if (hasDocSchedule || conflictingReleases.length > 0) {
      const conflict: DocScheduleConflict = {
        docId,
        releases: conflictingReleases,
      };
      if (hasDocSchedule && draft?.sys?.scheduledAt) {
        conflict.docSchedule = {
          scheduledAt: draft.sys.scheduledAt,
          scheduledBy: draft.sys.scheduledBy,
        };
      }
      conflicts.push(conflict);
    }
  }

  return conflicts;
}

/**
 * Fetches the draft docs and project releases from Firestore and returns any
 * existing schedule conflicts for `docIds`.
 */
export async function findDocScheduleConflicts(
  docIds: string[],
  options?: FindScheduleConflictsOptions
): Promise<DocScheduleConflict[]> {
  if (docIds.length === 0) {
    return [];
  }
  const [drafts, releases] = await Promise.all([
    getDraftDocs(docIds),
    listReleases(),
  ]);
  return computeDocScheduleConflicts(
    docIds,
    drafts || {},
    releases || [],
    options
  );
}

/** Options for the `useScheduleConflicts` hook. */
export interface UseScheduleConflictsOptions extends FindScheduleConflictsOptions {
  /** Doc IDs to check for existing schedules. */
  docIds: string[];
  /** Whether to run the check. Defaults to true. */
  enabled?: boolean;
}

/** Result returned by `useScheduleConflicts`. */
export interface UseScheduleConflictsResult {
  /** Conflicting schedules found for the requested docs. */
  conflicts: DocScheduleConflict[];
  /** True while conflicts are being loaded from Firestore. */
  loading: boolean;
  /** Error message if checking for conflicts failed. */
  error: string | null;
}

/**
 * Hook that checks whether any of `docIds` already have an active schedule
 * (either directly on the doc or via a pending scheduled release).
 */
export function useScheduleConflicts(
  options: UseScheduleConflictsOptions
): UseScheduleConflictsResult {
  const enabled = options.enabled ?? true;
  const excludeReleaseId = options.excludeReleaseId;
  const docIdsKey = useMemo(
    () => Array.from(new Set(options.docIds)).sort().join('\0'),
    [options.docIds.join('\0')]
  );
  const [conflicts, setConflicts] = useState<DocScheduleConflict[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !docIdsKey) {
      setConflicts([]);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    const docIds = docIdsKey.split('\0');
    setLoading(true);
    setError(null);

    findDocScheduleConflicts(docIds, {excludeReleaseId})
      .then((result) => {
        if (!cancelled) {
          setConflicts(result);
        }
      })
      .catch((err) => {
        console.error('Failed to check schedule conflicts:', err);
        if (!cancelled) {
          setConflicts([]);
          setError('Could not verify existing schedules.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, docIdsKey, excludeReleaseId]);

  return {conflicts, loading, error};
}
