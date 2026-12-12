import type {SnapshotViewport} from '../../../shared/snapshots.js';
import {
  canvasToSnapshotBlob,
  capturePreviewUrlToCanvas,
} from './capture-iframe.js';
import {
  type AlignedBand,
  type SpacerRegion,
  type VisualChangeItem,
  type VisualHighlightRect,
  computeStructuralDiff,
  mapHighlightsToAligned,
} from './structural-diff.js';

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
  /** Shift-aligned before image URL (with phantom spacers when shifts exist). */
  alignedBeforeUrl: string;
  /** Shift-aligned after image URL (with phantom spacers when shifts exist). */
  alignedAfterUrl: string;
  /** Normalized image width in pixels. */
  width: number;
  /** Original captured height of the before (left) page. */
  beforeHeight: number;
  /** Original captured height of the after (right) page. */
  afterHeight: number;
  /** Normalized height of the unaligned comparison images. */
  maxHeight: number;
  /** Height of the shift-aligned comparison images. */
  alignedHeight: number;
  /** Whether both preview responses included the `x-root-cms-preview` header. */
  previewModeSupported: boolean;
  /** Navigable list of detected visual changes in reading order. */
  changes: VisualChangeItem[];
  /** Highlight boxes in raw `before` coordinates. */
  beforeHighlights: VisualHighlightRect[];
  /** Highlight boxes in raw `after` coordinates. */
  afterHighlights: VisualHighlightRect[];
  /** Highlight boxes mapped into shift-aligned `before` coordinates. */
  alignedBeforeHighlights: VisualHighlightRect[];
  /** Highlight boxes mapped into shift-aligned `after` coordinates. */
  alignedAfterHighlights: VisualHighlightRect[];
  /** Phantom spacer regions inserted when aligning shifted bands. */
  spacers: SpacerRegion[];
  /** Whether section-level vertical shifts were aligned with phantom spacers. */
  hasShifts: boolean;
  /** Summary counts of detected changes. */
  counts: {
    added: number;
    removed: number;
    modified: number;
  };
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
  cacheVersion?: string;
}): string {
  return `${options.leftUrl}\0${options.rightUrl}\0${options.viewport}\0${options.cacheVersion || ''}`;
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
 * Draws a subtle diagonal hatched pattern into a phantom spacer region so
 * aligned gaps read clearly like GitHub's split diff spacers.
 */
function paintPhantomSpacer(
  ctx: CanvasRenderingContext2D,
  width: number,
  y: number,
  height: number
) {
  if (height <= 0) {
    return;
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, y, width, height);
  ctx.clip();

  ctx.fillStyle = '#f4f4f5';
  ctx.fillRect(0, y, width, height);

  ctx.strokeStyle = 'rgba(113, 113, 122, 0.16)';
  ctx.lineWidth = 1;
  const step = 14;
  ctx.beginPath();
  for (let startX = -height; startX < width + height; startX += step) {
    ctx.moveTo(startX, y + height);
    ctx.lineTo(startX + height, y);
  }
  ctx.stroke();

  // Subtle dashed border along the top and bottom edges of the spacer.
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = 'rgba(113, 113, 122, 0.35)';
  ctx.beginPath();
  ctx.moveTo(0, y + 0.5);
  ctx.lineTo(width, y + 0.5);
  ctx.moveTo(0, y + height - 0.5);
  ctx.lineTo(width, y + height - 0.5);
  ctx.stroke();

  ctx.restore();
}

/**
 * Composes a shift-aligned canvas by copying each source band into its aligned
 * Y slot and painting hatched phantom spacers in the empty gaps.
 */
function composeAlignedCanvas(
  source: HTMLCanvasElement,
  bands: AlignedBand[],
  side: 'before' | 'after',
  width: number,
  alignedHeight: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = alignedHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2d context for aligned canvas');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, alignedHeight);

  for (const band of bands) {
    const srcY = side === 'before' ? band.beforeSrcY : band.afterSrcY;
    const srcH = side === 'before' ? band.beforeSrcHeight : band.afterSrcHeight;

    if (srcH > 0 && source.width > 0 && source.height > 0) {
      const clampedSrcY = Math.max(0, Math.min(source.height, srcY));
      const clampedSrcH = Math.min(srcH, source.height - clampedSrcY);
      const drawW = Math.min(width, source.width);
      if (clampedSrcH > 0 && drawW > 0) {
        ctx.drawImage(
          source,
          0,
          clampedSrcY,
          drawW,
          clampedSrcH,
          0,
          band.alignedY,
          drawW,
          clampedSrcH
        );
      }
      if (band.alignedHeight > clampedSrcH) {
        paintPhantomSpacer(
          ctx,
          width,
          band.alignedY + clampedSrcH,
          band.alignedHeight - clampedSrcH
        );
      }
    } else if (band.alignedHeight > 0) {
      paintPhantomSpacer(ctx, width, band.alignedY, band.alignedHeight);
    }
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
 * Captures both `leftUrl` and `rightUrl` at the requested viewport, computes
 * shift-tolerant DOM highlights and band alignment, and encodes both raw and
 * aligned before/after images. Results are cached in a bounded LRU map.
 */
export async function computeVisualDiff(options: {
  leftUrl: string;
  rightUrl: string;
  viewport: SnapshotViewport;
  /** Revision token (e.g. doc `modifiedAt` timestamps) to invalidate stale cache entries after edits. */
  cacheVersion?: string;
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
      extractDom: true,
    });
    const right = await capturePreviewUrlToCanvas({
      url: options.rightUrl,
      viewport: options.viewport,
      extractDom: true,
    });

    const structural =
      left.domSnapshot && right.domSnapshot
        ? computeStructuralDiff(left.domSnapshot, right.domSnapshot, {
            leftCanvas: left.canvas,
            rightCanvas: right.canvas,
          })
        : null;

    const diff = await diffCanvases(left.canvas, right.canvas);

    let alignedLeftCanvas: HTMLCanvasElement | null = null;
    let alignedRightCanvas: HTMLCanvasElement | null = null;
    if (structural?.hasShifts) {
      alignedLeftCanvas = composeAlignedCanvas(
        left.canvas,
        structural.alignedBands,
        'before',
        diff.width,
        structural.alignedHeight
      );
      alignedRightCanvas = composeAlignedCanvas(
        right.canvas,
        structural.alignedBands,
        'after',
        diff.width,
        structural.alignedHeight
      );
    }

    left.canvas.width = 0;
    left.canvas.height = 0;
    right.canvas.width = 0;
    right.canvas.height = 0;

    const blobTasks: Array<Promise<Blob>> = [
      canvasToSnapshotBlob(diff.leftNormalized),
      canvasToSnapshotBlob(diff.rightNormalized),
    ];
    if (alignedLeftCanvas && alignedRightCanvas) {
      blobTasks.push(
        canvasToSnapshotBlob(alignedLeftCanvas),
        canvasToSnapshotBlob(alignedRightCanvas)
      );
    }

    const blobs = await Promise.all(blobTasks);
    diff.leftNormalized.width = 0;
    diff.leftNormalized.height = 0;
    diff.rightNormalized.width = 0;
    diff.rightNormalized.height = 0;
    if (alignedLeftCanvas && alignedRightCanvas) {
      alignedLeftCanvas.width = 0;
      alignedLeftCanvas.height = 0;
      alignedRightCanvas.width = 0;
      alignedRightCanvas.height = 0;
    }

    const beforeUrl = URL.createObjectURL(blobs[0]);
    const afterUrl = URL.createObjectURL(blobs[1]);
    const hasDistinctAligned = Boolean(blobs[2] && blobs[3]);
    const alignedBeforeUrl = hasDistinctAligned
      ? URL.createObjectURL(blobs[2])
      : beforeUrl;
    const alignedAfterUrl = hasDistinctAligned
      ? URL.createObjectURL(blobs[3])
      : afterUrl;

    let revoked = false;
    const revokeUrls = () => {
      if (revoked) {
        return;
      }
      revoked = true;
      URL.revokeObjectURL(beforeUrl);
      URL.revokeObjectURL(afterUrl);
      if (hasDistinctAligned) {
        URL.revokeObjectURL(alignedBeforeUrl);
        URL.revokeObjectURL(alignedAfterUrl);
      }
    };

    const beforeHighlights = structural?.beforeHighlights ?? [];
    const afterHighlights = structural?.afterHighlights ?? [];
    const alignedBeforeHighlights = structural?.hasShifts
      ? mapHighlightsToAligned(
          beforeHighlights,
          structural.alignedBands,
          'before'
        )
      : beforeHighlights;
    const alignedAfterHighlights = structural?.hasShifts
      ? mapHighlightsToAligned(
          afterHighlights,
          structural.alignedBands,
          'after'
        )
      : afterHighlights;

    const result: VisualDiffResult = {
      beforeUrl,
      afterUrl,
      alignedBeforeUrl,
      alignedAfterUrl,
      width: diff.width,
      beforeHeight: diff.beforeHeight,
      afterHeight: diff.afterHeight,
      maxHeight: diff.maxHeight,
      alignedHeight: structural?.hasShifts
        ? structural.alignedHeight
        : diff.maxHeight,
      previewModeSupported:
        left.hasPreviewModeHeader && right.hasPreviewModeHeader,
      changes: structural?.changes ?? [],
      beforeHighlights,
      afterHighlights,
      alignedBeforeHighlights,
      alignedAfterHighlights,
      spacers: structural?.spacers ?? [],
      hasShifts: Boolean(structural?.hasShifts),
      counts: structural?.counts ?? {added: 0, removed: 0, modified: 0},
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
