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
  /** Pixelmatch diff heatmap canvas at `width x maxHeight`. */
  diffCanvas: HTMLCanvasElement;
  /** Number of mismatched pixels reported by pixelmatch. */
  changedPixels: number;
  /** Percentage of changed pixels rounded to 2 decimal places. */
  changedPercent: number;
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
  /** Object URL for the diff heatmap image. */
  diffUrl: string;
  /** Normalized image width in pixels. */
  width: number;
  /** Original captured height of the before (left) page. */
  beforeHeight: number;
  /** Original captured height of the after (right) page. */
  afterHeight: number;
  /** Normalized height of all three diff images. */
  maxHeight: number;
  /** Total mismatched pixels. */
  changedPixels: number;
  /** Percentage of mismatched pixels (0-100, rounded to 2 decimals). */
  changedPercent: number;
  /** Whether both preview responses included the `x-root-cms-preview` header. */
  previewModeSupported: boolean;
  /** Revokes all created object URLs. */
  dispose: () => void;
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
 * Normalizes two canvases to matching dimensions and runs `pixelmatch` to
 * produce a pixel diff heatmap and change metrics.
 */
export async function diffCanvases(
  leftCanvas: HTMLCanvasElement,
  rightCanvas: HTMLCanvasElement
): Promise<DiffCanvasesResult> {
  const pixelmatchMod = await import('pixelmatch');
  const pixelmatch = pixelmatchMod.default || pixelmatchMod;

  const width = Math.max(leftCanvas.width, rightCanvas.width, 1);
  const beforeHeight = leftCanvas.height;
  const afterHeight = rightCanvas.height;
  const maxHeight = Math.max(beforeHeight, afterHeight, 1);

  const leftNormalized = createNormalizedCanvas(leftCanvas, width, maxHeight);
  const rightNormalized = createNormalizedCanvas(rightCanvas, width, maxHeight);

  const leftCtx = leftNormalized.getContext('2d');
  const rightCtx = rightNormalized.getContext('2d');
  if (!leftCtx || !rightCtx) {
    throw new Error('Failed to acquire 2d context for diff inputs');
  }

  const leftData = leftCtx.getImageData(0, 0, width, maxHeight);
  const rightData = rightCtx.getImageData(0, 0, width, maxHeight);

  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = width;
  diffCanvas.height = maxHeight;
  const diffCtx = diffCanvas.getContext('2d');
  if (!diffCtx) {
    throw new Error('Failed to acquire 2d context for diff output canvas');
  }

  const diffData = diffCtx.createImageData(width, maxHeight);
  const changedPixels = pixelmatch(
    leftData.data,
    rightData.data,
    diffData.data,
    width,
    maxHeight,
    {threshold: 0.1}
  );
  diffCtx.putImageData(diffData, 0, 0);

  const changedPercent = Number(
    ((changedPixels / (width * maxHeight)) * 100).toFixed(2)
  );

  return {
    leftNormalized,
    rightNormalized,
    diffCanvas,
    changedPixels,
    changedPercent,
    width,
    beforeHeight,
    afterHeight,
    maxHeight,
  };
}

/**
 * Captures both `leftUrl` and `rightUrl` at the requested viewport and computes
 * their visual diff, returning object URLs and a `dispose()` cleanup callback.
 */
export async function computeVisualDiff(options: {
  leftUrl: string;
  rightUrl: string;
  viewport: SnapshotViewport;
}): Promise<VisualDiffResult> {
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

  const [beforeBlob, afterBlob, diffBlob] = await Promise.all([
    canvasToSnapshotBlob(diff.leftNormalized),
    canvasToSnapshotBlob(diff.rightNormalized),
    canvasToSnapshotBlob(diff.diffCanvas),
  ]);
  diff.leftNormalized.width = 0;
  diff.leftNormalized.height = 0;
  diff.rightNormalized.width = 0;
  diff.rightNormalized.height = 0;
  diff.diffCanvas.width = 0;
  diff.diffCanvas.height = 0;

  const beforeUrl = URL.createObjectURL(beforeBlob);
  const afterUrl = URL.createObjectURL(afterBlob);
  const diffUrl = URL.createObjectURL(diffBlob);

  let disposed = false;
  return {
    beforeUrl,
    afterUrl,
    diffUrl,
    width: diff.width,
    beforeHeight: diff.beforeHeight,
    afterHeight: diff.afterHeight,
    maxHeight: diff.maxHeight,
    changedPixels: diff.changedPixels,
    changedPercent: diff.changedPercent,
    previewModeSupported:
      left.hasPreviewModeHeader && right.hasPreviewModeHeader,
    dispose: () => {
      if (disposed) {
        return;
      }
      disposed = true;
      URL.revokeObjectURL(beforeUrl);
      URL.revokeObjectURL(afterUrl);
      URL.revokeObjectURL(diffUrl);
    },
  };
}
