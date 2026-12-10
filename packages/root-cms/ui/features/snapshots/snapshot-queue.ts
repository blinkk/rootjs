import type {
  SnapshotUploadResponse,
  VersionSnapshots,
} from '../../../shared/snapshots.js';
import {cmsSaveVersionSnapshots} from '../documents/doc.js';
import {
  buildVersionPreviewUrl,
  splitDocId,
  testPersistedSnapshotsEnabled,
} from './snapshots-utils.js';

export interface PublishSnapshotJob {
  docId: string;
  versionId: string;
}

const pendingJobs: PublishSnapshotJob[] = [];
let workerActive = false;

function handleBeforeUnload(e: BeforeUnloadEvent) {
  e.preventDefault();
}

async function uploadSnapshotBlob(blob: Blob): Promise<string> {
  const res = await fetch('/cms/api/snapshots.upload', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': blob.type || 'image/webp',
    },
    body: blob,
  });
  let data: SnapshotUploadResponse;
  try {
    data = (await res.json()) as SnapshotUploadResponse;
  } catch {
    throw new Error(`Snapshot upload failed with status ${res.status}`);
  }
  if (!res.ok || !data.success || !data.key) {
    throw new Error(
      data.error || `Snapshot upload failed with status ${res.status}`
    );
  }
  return data.key;
}

async function processNextBatch() {
  if (workerActive) {
    return;
  }
  workerActive = true;
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', handleBeforeUnload);
  }

  try {
    const {
      canvasToSnapshotBlob,
      capturePreviewUrlToCanvas,
      createThumbnailCanvas,
    } = await import('./capture-iframe.js');

    while (pendingJobs.length > 0) {
      const job = pendingJobs.shift()!;
      try {
        const {collectionId, slug} = splitDocId(job.docId);
        if (!collectionId || !slug) {
          continue;
        }
        const locale =
          window.__ROOT_CTX?.rootConfig?.i18n?.defaultLocale || 'en';
        const url = buildVersionPreviewUrl({
          collectionId,
          slug,
          versionId: job.versionId,
        });
        if (!url) {
          continue;
        }

        const desktopCapture = await capturePreviewUrlToCanvas({
          url,
          viewport: 'desktop',
        });
        const thumbCanvas = await createThumbnailCanvas(desktopCapture.canvas);
        const thumbWidth = thumbCanvas.width;
        const thumbHeight = thumbCanvas.height;
        const [desktopBlob, thumbBlob] = await Promise.all([
          canvasToSnapshotBlob(desktopCapture.canvas),
          canvasToSnapshotBlob(thumbCanvas),
        ]);
        desktopCapture.canvas.width = 0;
        desktopCapture.canvas.height = 0;
        thumbCanvas.width = 0;
        thumbCanvas.height = 0;

        const mobileCapture = await capturePreviewUrlToCanvas({
          url,
          viewport: 'mobile',
        });
        const mobileBlob = await canvasToSnapshotBlob(mobileCapture.canvas);
        mobileCapture.canvas.width = 0;
        mobileCapture.canvas.height = 0;

        const [thumbKey, desktopKey, mobileKey] = await Promise.all([
          uploadSnapshotBlob(thumbBlob),
          uploadSnapshotBlob(desktopBlob),
          uploadSnapshotBlob(mobileBlob),
        ]);

        const snapshots: VersionSnapshots = {
          locale,
          capturedAt: Date.now(),
          thumbnail: {
            key: thumbKey,
            width: thumbWidth,
            height: thumbHeight,
          },
          desktop: {
            key: desktopKey,
            width: desktopCapture.width,
            height: desktopCapture.height,
          },
          mobile: {
            key: mobileKey,
            width: mobileCapture.width,
            height: mobileCapture.height,
          },
        };

        await cmsSaveVersionSnapshots(job.docId, job.versionId, snapshots);
      } catch (err) {
        console.warn(
          `Failed to capture publish snapshots for ${job.docId}@${job.versionId}:`,
          err
        );
      }
    }
  } finally {
    workerActive = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    }
  }
}

/**
 * Enqueues background visual snapshot capture and upload for newly published
 * document versions. Runs sequentially at concurrency 1 and warns the user if
 * they try to close the tab while captures are in progress.
 */
export function enqueuePublishSnapshots(
  entries: Array<{docId: string; versionId: string}>
): void {
  const validEntries = entries.filter((entry) => {
    if (!entry.docId || !entry.versionId) {
      return false;
    }
    const {collectionId, slug} = splitDocId(entry.docId);
    if (!collectionId || !slug) {
      return false;
    }
    return testPersistedSnapshotsEnabled(collectionId);
  });

  if (validEntries.length === 0) {
    return;
  }

  pendingJobs.push(...validEntries);
  void processNextBatch();
}
