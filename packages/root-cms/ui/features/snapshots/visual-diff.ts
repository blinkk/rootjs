import type {SnapshotViewport} from '../../../shared/snapshots.js';
import {
  canvasToSnapshotBlob,
  capturePreviewUrlToCanvas,
} from './capture-iframe.js';

export interface DiffCanvasesResult {
  /** Left canvas padded onto the shared `width x maxHeight` dimensions. */
  leftNormalized: HTMLCanvasElement;
  /** Right canvas padded onto the shared `width x maxHeight` dimensions. */
  rightNormalized: HTMLCanvasElement;
  /** Normalized width in pixels. */
  width: number;
  /** Original height of the left canvas. */
  beforeHeight: number;
  /** Original height of the right canvas. */
  afterHeight: number;
  /** Normalized comparison height (`max(beforeHeight, afterHeight, 1)`). */
  maxHeight: number;
}

export interface VisualDiffResult {
  /** Object URL for the normalized before (left) image. */
  beforeUrl: string;
  /** Object URL for the normalized after (right) image. */
  afterUrl: string;
  /** Normalized image width in pixels. */
  width: number;
  /** Original captured height of the before (left) page. */
  beforeHeight: number;
  /** Original captured height of the after (right) page. */
  afterHeight: number;
  /** Normalized height of the comparison images. */
  maxHeight: number;
  /** Whether both preview responses included the `x-root-cms-preview` header. */
  previewModeSupported: boolean;
  /** Releases resources when uncached (no-op for LRU-cached entries). */
  dispose: () => void;
}

/** Maximum cached visual diff entries kept in memory across tab/viewport switches. */
const MAX_DIFF_CACHE_ENTRIES = 6;

interface CachedDiffEntry {
  result: VisualDiffResult;
  revokeUrls: () => void;
}

const diffResultCache = new Map<string, CachedDiffEntry>();
const inflightDiffs = new Map<string, Promise<VisualDiffResult>>();

/**
 * Clears all cached visual diff results and revokes their object URLs.
 */
export function clearVisualDiffCache(): void {
  for (const entry of diffResultCache.values()) {
    entry.revokeUrls();
  }
  diffResultCache.clear();
  inflightDiffs.clear();
}

function buildDiffCacheKey(options: {
  leftUrl: string;
  rightUrl: string;
  viewport: SnapshotViewport;
}): string {
  return `${options.leftUrl}\0${options.rightUrl}\0${options.viewport}`;
}

function storeCachedDiff(key: string, entry: CachedDiffEntry) {
  const existing = diffResultCache.get(key);
  if (existing && existing !== entry) {
    existing.revokeUrls();
  }
  diffResultCache.delete(key);
  diffResultCache.set(key, entry);

  while (diffResultCache.size > MAX_DIFF_CACHE_ENTRIES) {
    const oldestKey = diffResultCache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    const evicted = diffResultCache.get(oldestKey);
    diffResultCache.delete(oldestKey);
    evicted?.revokeUrls();
  }
}

function createNormalizedCanvas(
  source: HTMLCanvasElement,
  width: number,
  height: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2d context for normalized canvas');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  if (source.width > 0 && source.height > 0) {
    ctx.drawImage(source, 0, 0);
  }
  return canvas;
}

/**
 * Normalizes two captured preview canvases onto shared `width x maxHeight`
 * dimensions so Side-by-side and Swipe views align without vertical stretching.
 */
export async function diffCanvases(
  leftCanvas: HTMLCanvasElement,
  rightCanvas: HTMLCanvasElement
): Promise<DiffCanvasesResult> {
  const width = Math.max(leftCanvas.width, rightCanvas.width, 1);
  const beforeHeight = leftCanvas.height;
  const afterHeight = rightCanvas.height;
  const maxHeight = Math.max(beforeHeight, afterHeight, 1);

  const leftNormalized = createNormalizedCanvas(leftCanvas, width, maxHeight);
  const rightNormalized = createNormalizedCanvas(rightCanvas, width, maxHeight);

  return {
    leftNormalized,
    rightNormalized,
    width,
    beforeHeight,
    afterHeight,
    maxHeight,
  };
}

/**
 * Captures both `leftUrl` and `rightUrl` at the requested viewport and encodes
 * normalized before/after images. Results are cached in a bounded LRU map so
 * switching tabs, modes, or viewports reuses existing captures instantly unless
 * `forceRefresh` is true.
 */
export async function computeVisualDiff(options: {
  leftUrl: string;
  rightUrl: string;
  viewport: SnapshotViewport;
  forceRefresh?: boolean;
}): Promise<VisualDiffResult> {
  const cacheKey = buildDiffCacheKey(options);
  if (!options.forceRefresh) {
    const cached = diffResultCache.get(cacheKey);
    if (cached) {
      diffResultCache.delete(cacheKey);
      diffResultCache.set(cacheKey, cached);
      return cached.result;
    }
    const inflight = inflightDiffs.get(cacheKey);
    if (inflight) {
      return inflight;
    }
  }

  const task = (async (): Promise<VisualDiffResult> => {
    const left = await capturePreviewUrlToCanvas({
      url: options.leftUrl,
      viewport: options.viewport,
    });
    const right = await capturePreviewUrlToCanvas({
      url: options.rightUrl,
      viewport: options.viewport,
    });

    const diff = await diffCanvases(left.canvas, right.canvas);
    left.canvas.width = 0;
    left.canvas.height = 0;
    right.canvas.width = 0;
    right.canvas.height = 0;

    const [beforeBlob, afterBlob] = await Promise.all([
      canvasToSnapshotBlob(diff.leftNormalized),
      canvasToSnapshotBlob(diff.rightNormalized),
    ]);
    diff.leftNormalized.width = 0;
    diff.leftNormalized.height = 0;
    diff.rightNormalized.width = 0;
    diff.rightNormalized.height = 0;

    const beforeUrl = URL.createObjectURL(beforeBlob);
    const afterUrl = URL.createObjectURL(afterBlob);

    let revoked = false;
    const revokeUrls = () => {
      if (revoked) {
        return;
      }
      revoked = true;
      URL.revokeObjectURL(beforeUrl);
      URL.revokeObjectURL(afterUrl);
    };

    const result: VisualDiffResult = {
      beforeUrl,
      afterUrl,
      width: diff.width,
      beforeHeight: diff.beforeHeight,
      afterHeight: diff.afterHeight,
      maxHeight: diff.maxHeight,
      previewModeSupported:
        left.hasPreviewModeHeader && right.hasPreviewModeHeader,
      // Cached results remain valid across tab/modal unmounts; URL lifetime is
      // managed by the bounded LRU cache and `clearVisualDiffCache()`.
      dispose: () => {},
    };

    storeCachedDiff(cacheKey, {result, revokeUrls});
    return result;
  })();

  inflightDiffs.set(cacheKey, task);
  try {
    return await task;
  } finally {
    if (inflightDiffs.get(cacheKey) === task) {
      inflightDiffs.delete(cacheKey);
    }
  }
}
