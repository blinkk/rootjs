import type {SnapshotViewport} from '../../../shared/snapshots.js';
import {
  type CapturedDomModule,
  canvasToSnapshotBlob,
  capturePreviewUrlToCanvas,
} from './capture-iframe.js';

export type VisualDiffRegionKind = 'modified' | 'added' | 'removed';

export interface VisualDiffBox {
  /** Left offset in normalized image pixels. */
  x: number;
  /** Top offset in normalized image pixels. */
  y: number;
  /** Box width in normalized image pixels. */
  width: number;
  /** Box height in normalized image pixels. */
  height: number;
}

export interface VisualDiffRegion {
  /** Stable identifier (`region-1`, `region-2`, ...). */
  id: string;
  /** Whether this module/section was modified, added, or removed. */
  kind: VisualDiffRegionKind;
  /** Human-readable module or section label. */
  label: string;
  /** Outer module or region bounding box in `After` image coordinates. */
  box: VisualDiffBox;
  /** Tighter sub-boxes within `box` pinpointing changed elements inside a module. */
  hotspots: VisualDiffBox[];
  /** Number of changed pixels attributed to this region. */
  changedPixels: number;
}

export interface DiffCanvasesOptions {
  /** DOM modules extracted from the left (before) preview document. */
  leftModules?: CapturedDomModule[];
  /** DOM modules extracted from the right (after) preview document. */
  rightModules?: CapturedDomModule[];
}

export interface DiffCanvasesResult {
  /** Left canvas padded onto the shared `width x maxHeight` dimensions. */
  leftNormalized: HTMLCanvasElement;
  /** Right canvas padded onto the shared `width x maxHeight` dimensions. */
  rightNormalized: HTMLCanvasElement;
  /** Highlighted module/section diff regions sorted top-to-bottom. */
  regions: VisualDiffRegion[];
  /** Number of shift-aligned mismatched pixels. */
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
  /** Highlighted module/section diff regions sorted top-to-bottom. */
  regions: VisualDiffRegion[];
  /** Normalized image width in pixels. */
  width: number;
  /** Original captured height of the before (left) page. */
  beforeHeight: number;
  /** Original captured height of the after (right) page. */
  afterHeight: number;
  /** Normalized height of the comparison images. */
  maxHeight: number;
  /** Total shift-aligned mismatched pixels. */
  changedPixels: number;
  /** Percentage of mismatched pixels (0-100, rounded to 2 decimals). */
  changedPercent: number;
  /** Whether both preview responses included the `x-root-cms-preview` header. */
  previewModeSupported: boolean;
  /** Releases resources when uncached (no-op for LRU-cached entries). */
  dispose: () => void;
}

/** Per-channel delta (0-255) required to count a pixel as visually different. */
const PIXEL_COLOR_THRESHOLD = 24;
/** Maximum occurrences of a non-uniform row hash to qualify as a Patience LCS anchor. */
const MAX_ANCHOR_ROW_FREQUENCY = 12;
/** Vertical gap (in px) within which changed row spans merge into one hotspot. */
const HOTSPOT_MERGE_GAP_PX = 20;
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

interface ScanlineSignatures {
  hashes: Uint32Array;
  uniform: Uint8Array;
}

/**
 * Computes quantized 32-bit FNV-1a row hashes and uniformity flags for each
 * horizontal scanline (`0..height-1`) so unchanged content rows can be aligned
 * across vertical shifts of any pixel amount (even 1-3px).
 */
function computeScanlineSignatures(
  data: Uint8ClampedArray,
  width: number,
  height: number
): ScanlineSignatures {
  const hashes = new Uint32Array(height);
  const uniform = new Uint8Array(height);
  const xStep = width <= 256 ? 1 : 2;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    let hash = 0x811c9dc5;
    const firstPacked =
      ((data[rowOffset] >> 3) << 10) |
      ((data[rowOffset + 1] >> 3) << 5) |
      (data[rowOffset + 2] >> 3);
    let isUniform = 1;

    for (let x = 0; x < width; x += xStep) {
      const idx = rowOffset + x * 4;
      const packed =
        ((data[idx] >> 3) << 10) |
        ((data[idx + 1] >> 3) << 5) |
        (data[idx + 2] >> 3);
      if (packed !== firstPacked) {
        isUniform = 0;
      }
      hash ^= packed;
      hash = Math.imul(hash, 0x01000193);
    }

    hashes[y] = hash >>> 0;
    uniform[y] = isUniform;
  }

  return {hashes, uniform};
}

interface ScanlineAlignment {
  /** For each `After` row `yR`, the aligned `Before` row `yL` or `-1` if inserted. */
  rightToLeft: Int32Array;
  /** For each `Before` row `yL`, the aligned `After` row `yR` or `-1` if removed. */
  leftToRight: Int32Array;
}

function rowsVisuallyMatch(
  leftData: Uint8ClampedArray,
  yL: number,
  rightData: Uint8ClampedArray,
  yR: number,
  width: number
): boolean {
  const step = width <= 256 ? 1 : 2;
  const maxMismatches = Math.max(0, Math.floor((width / step) * 0.015));
  let mismatches = 0;
  for (let x = 0; x < width; x += step) {
    if (!pixelsMatchAt(leftData, x, yL, rightData, x, yR, width)) {
      mismatches++;
      if (mismatches > maxMismatches) {
        return false;
      }
    }
  }
  return true;
}

/**
 * Aligns horizontal scanlines between `Before` and `After` using Patience-style
 * rare-row LIS anchoring plus gap trimming so vertical module shifts do not
 * cascade into false-positive diffs down the rest of the page.
 */
function alignScanlines(
  leftData: Uint8ClampedArray,
  leftSig: ScanlineSignatures,
  beforeHeight: number,
  rightData: Uint8ClampedArray,
  rightSig: ScanlineSignatures,
  afterHeight: number,
  width: number
): ScanlineAlignment {
  const leftToRight = new Int32Array(beforeHeight).fill(-1);
  const rightToLeft = new Int32Array(afterHeight).fill(-1);

  const pairRow = (yL: number, yR: number) => {
    leftToRight[yL] = yR;
    rightToLeft[yR] = yL;
  };

  let prefix = 0;
  const minHeight = Math.min(beforeHeight, afterHeight);
  while (
    prefix < minHeight &&
    leftSig.hashes[prefix] === rightSig.hashes[prefix]
  ) {
    pairRow(prefix, prefix);
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minHeight - prefix &&
    leftSig.hashes[beforeHeight - 1 - suffix] ===
      rightSig.hashes[afterHeight - 1 - suffix]
  ) {
    pairRow(beforeHeight - 1 - suffix, afterHeight - 1 - suffix);
    suffix++;
  }

  const bStart = prefix;
  const bEnd = beforeHeight - suffix;
  const aStart = prefix;
  const aEnd = afterHeight - suffix;

  if (bStart >= bEnd || aStart >= aEnd) {
    return {rightToLeft, leftToRight};
  }

  // Collect low-frequency non-uniform scanlines as synchronization anchors.
  const leftPositions = new Map<number, number[]>();
  for (let y = bStart; y < bEnd; y++) {
    if (leftSig.uniform[y]) {
      continue;
    }
    const h = leftSig.hashes[y];
    let list = leftPositions.get(h);
    if (!list) {
      list = [];
      leftPositions.set(h, list);
    }
    if (list.length <= MAX_ANCHOR_ROW_FREQUENCY) {
      list.push(y);
    }
  }

  const rightPositions = new Map<number, number[]>();
  for (let y = aStart; y < aEnd; y++) {
    if (rightSig.uniform[y]) {
      continue;
    }
    const h = rightSig.hashes[y];
    if (!leftPositions.has(h)) {
      continue;
    }
    let list = rightPositions.get(h);
    if (!list) {
      list = [];
      rightPositions.set(h, list);
    }
    if (list.length <= MAX_ANCHOR_ROW_FREQUENCY) {
      list.push(y);
    }
  }

  // Build candidate `(yL, yR)` pairs ordered by `yL` asc, `yR` desc for ties.
  const pairL: number[] = [];
  const pairR: number[] = [];
  for (let yL = bStart; yL < bEnd; yL++) {
    if (leftSig.uniform[yL]) {
      continue;
    }
    const h = leftSig.hashes[yL];
    const lList = leftPositions.get(h);
    const rList = rightPositions.get(h);
    if (
      !lList ||
      !rList ||
      lList.length > MAX_ANCHOR_ROW_FREQUENCY ||
      rList.length > MAX_ANCHOR_ROW_FREQUENCY
    ) {
      continue;
    }
    for (let i = rList.length - 1; i >= 0; i--) {
      pairL.push(yL);
      pairR.push(rList[i]);
    }
  }

  // Find Longest Increasing Subsequence on `pairR` in O(K log K).
  const anchors: Array<[number, number]> = [];
  if (pairR.length > 0) {
    const tailsIdx = new Int32Array(pairR.length);
    const prevIdx = new Int32Array(pairR.length).fill(-1);
    let lisLen = 0;

    for (let i = 0; i < pairR.length; i++) {
      const val = pairR[i];
      let lo = 0;
      let hi = lisLen;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (pairR[tailsIdx[mid]] < val) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      if (lo > 0) {
        prevIdx[i] = tailsIdx[lo - 1];
      }
      tailsIdx[lo] = i;
      if (lo === lisLen) {
        lisLen++;
      }
    }

    let cur = tailsIdx[lisLen - 1];
    while (cur !== -1) {
      anchors.push([pairL[cur], pairR[cur]]);
      cur = prevIdx[cur];
    }
    anchors.reverse();
  }

  // Pair anchors and reconcile every gap between consecutive anchors.
  let prevL = bStart - 1;
  let prevR = aStart - 1;
  anchors.push([bEnd, aEnd]);

  for (const [anchL, anchR] of anchors) {
    if (anchL < bEnd && anchR < aEnd) {
      pairRow(anchL, anchR);
    }

    let gL0 = prevL + 1;
    let gL1 = anchL;
    let gR0 = prevR + 1;
    let gR1 = anchR;

    // Trim matching rows (including uniform spacers and rows with minor
    // quantization boundary crossings) from both ends of the gap.
    while (
      gL0 < gL1 &&
      gR0 < gR1 &&
      (leftSig.hashes[gL0] === rightSig.hashes[gR0] ||
        rowsVisuallyMatch(leftData, gL0, rightData, gR0, width))
    ) {
      pairRow(gL0, gR0);
      gL0++;
      gR0++;
    }
    while (
      gL0 < gL1 &&
      gR0 < gR1 &&
      (leftSig.hashes[gL1 - 1] === rightSig.hashes[gR1 - 1] ||
        rowsVisuallyMatch(leftData, gL1 - 1, rightData, gR1 - 1, width))
    ) {
      gL1--;
      gR1--;
      pairRow(gL1, gR1);
    }

    // Pair overlapping edited rows 1-to-1 so horizontal edits within a modified
    // block compare directly, while excess inserted/deleted height stays `-1`.
    const overlap = Math.min(gL1 - gL0, gR1 - gR0);
    for (let k = 0; k < overlap; k++) {
      pairRow(gL0 + k, gR0 + k);
    }

    prevL = anchL;
    prevR = anchR;
  }

  return {rightToLeft, leftToRight};
}

function pixelsMatchAt(
  leftData: Uint8ClampedArray,
  xL: number,
  yL: number,
  rightData: Uint8ClampedArray,
  xR: number,
  yR: number,
  width: number
): boolean {
  const lIdx = (yL * width + xL) * 4;
  const rIdx = (yR * width + xR) * 4;
  return (
    Math.abs(leftData[lIdx] - rightData[rIdx]) <= PIXEL_COLOR_THRESHOLD &&
    Math.abs(leftData[lIdx + 1] - rightData[rIdx + 1]) <=
      PIXEL_COLOR_THRESHOLD &&
    Math.abs(leftData[lIdx + 2] - rightData[rIdx + 2]) <=
      PIXEL_COLOR_THRESHOLD &&
    Math.abs(leftData[lIdx + 3] - rightData[rIdx + 3]) <= PIXEL_COLOR_THRESHOLD
  );
}

/**
 * Checks whether a pixel in `rightData` matches `leftData` at `(x, yL)` or an
 * immediate 1px neighbor (when `useSubpixelTolerance` is enabled for full-width
 * page renders) to ignore minor font/rasterization antialiasing jitter.
 */
function pixelMatchesWithTolerance(
  leftData: Uint8ClampedArray,
  beforeHeight: number,
  yL: number,
  rightData: Uint8ClampedArray,
  yR: number,
  x: number,
  width: number,
  useSubpixelTolerance: boolean
): boolean {
  if (pixelsMatchAt(leftData, x, yL, rightData, x, yR, width)) {
    return true;
  }
  if (!useSubpixelTolerance) {
    return false;
  }
  if (yL > 0 && pixelsMatchAt(leftData, x, yL - 1, rightData, x, yR, width)) {
    return true;
  }
  if (
    yL + 1 < beforeHeight &&
    pixelsMatchAt(leftData, x, yL + 1, rightData, x, yR, width)
  ) {
    return true;
  }
  if (x > 0 && pixelsMatchAt(leftData, x - 1, yL, rightData, x, yR, width)) {
    return true;
  }
  if (
    x + 1 < width &&
    pixelsMatchAt(leftData, x + 1, yL, rightData, x, yR, width)
  ) {
    return true;
  }
  return false;
}

interface RawHotspot {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  changedPixels: number;
  insertedRows: number;
  totalRows: number;
}

function findRowNonBackdropSpan(
  data: Uint8ClampedArray,
  y: number,
  width: number
): {minX: number; maxX: number; count: number} | null {
  const rowOffset = y * width * 4;
  // Detect non-white content pixels (`< 248` on any RGB channel) on inserted/deleted rows.
  let minX = width;
  let maxX = -1;
  let count = 0;
  for (let x = 0; x < width; x++) {
    const idx = rowOffset + x * 4;
    if (
      data[idx + 3] > 10 &&
      (data[idx] < 248 || data[idx + 1] < 248 || data[idx + 2] < 248)
    ) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      count++;
    }
  }
  if (count === 0) {
    return null;
  }
  return {minX, maxX, count};
}

function boxOverlapArea(a: VisualDiffBox, b: VisualDiffBox): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  if (x1 <= x0 || y1 <= y0) {
    return 0;
  }
  return (x1 - x0) * (y1 - y0);
}

function clampBox(
  box: VisualDiffBox,
  maxWidth: number,
  maxHeight: number,
  pad = 0
): VisualDiffBox {
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const right = Math.min(maxWidth, box.x + box.width + pad);
  const bottom = Math.min(maxHeight, box.y + box.height + pad);
  return {
    x,
    y,
    width: Math.max(1, right - x),
    height: Math.max(1, bottom - y),
  };
}

/**
 * Normalizes two canvases, aligns horizontal scanlines so vertical shifts do
 * not create false-positive noise, and maps visual diffs onto DOM modules.
 */
export async function diffCanvases(
  leftCanvas: HTMLCanvasElement,
  rightCanvas: HTMLCanvasElement,
  options?: DiffCanvasesOptions
): Promise<DiffCanvasesResult> {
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

  const leftData = leftCtx.getImageData(0, 0, width, maxHeight).data;
  const rightData = rightCtx.getImageData(0, 0, width, maxHeight).data;

  const leftSig = computeScanlineSignatures(
    leftData,
    width,
    Math.max(beforeHeight, 1)
  );
  const rightSig = computeScanlineSignatures(
    rightData,
    width,
    Math.max(afterHeight, 1)
  );
  const {rightToLeft, leftToRight} = alignScanlines(
    leftData,
    leftSig,
    beforeHeight,
    rightData,
    rightSig,
    afterHeight,
    width
  );

  const useSubpixelTolerance = width >= 64 && maxHeight >= 64;
  const minClusterPixels = useSubpixelTolerance ? 16 : 1;

  const rawHotspots: RawHotspot[] = [];
  let currentHotspot: RawHotspot | null = null;
  let totalChangedPixels = 0;

  for (let yR = 0; yR < afterHeight; yR++) {
    const yL = rightToLeft[yR];
    let rowMinX = width;
    let rowMaxX = -1;
    let rowChanged = 0;
    const isInserted = yL === -1;

    if (!isInserted) {
      for (let x = 0; x < width; x++) {
        if (
          !pixelMatchesWithTolerance(
            leftData,
            beforeHeight,
            yL,
            rightData,
            yR,
            x,
            width,
            useSubpixelTolerance
          )
        ) {
          if (x < rowMinX) rowMinX = x;
          if (x > rowMaxX) rowMaxX = x;
          rowChanged++;
        }
      }
    } else {
      const span = findRowNonBackdropSpan(rightData, yR, width);
      if (span) {
        rowMinX = span.minX;
        rowMaxX = span.maxX;
        rowChanged = span.count;
      }
    }

    if (rowChanged > 0) {
      if (currentHotspot && yR <= currentHotspot.maxY + HOTSPOT_MERGE_GAP_PX) {
        currentHotspot.minX = Math.min(currentHotspot.minX, rowMinX);
        currentHotspot.maxX = Math.max(currentHotspot.maxX, rowMaxX);
        currentHotspot.maxY = yR;
        currentHotspot.changedPixels += rowChanged;
        currentHotspot.totalRows += 1;
        if (isInserted) {
          currentHotspot.insertedRows += 1;
        }
      } else {
        currentHotspot = {
          minX: rowMinX,
          minY: yR,
          maxX: rowMaxX,
          maxY: yR,
          changedPixels: rowChanged,
          insertedRows: isInserted ? 1 : 0,
          totalRows: 1,
        };
        rawHotspots.push(currentHotspot);
      }
    }
  }

  const significantHotspots = rawHotspots.filter(
    (h) => h.changedPixels >= minClusterPixels
  );
  for (const h of significantHotspots) {
    totalChangedPixels += h.changedPixels;
  }

  const rightModules = options?.rightModules || [];
  const leftModules = options?.leftModules || [];

  interface PendingRegion {
    kind: VisualDiffRegionKind;
    label: string;
    box: VisualDiffBox;
    hotspots: VisualDiffBox[];
    changedPixels: number;
  }

  const moduleRegionMap = new Map<number, PendingRegion>();
  const standaloneRegions: PendingRegion[] = [];

  for (const h of significantHotspots) {
    const hBox = clampBox(
      {
        x: h.minX,
        y: h.minY,
        width: h.maxX - h.minX + 1,
        height: h.maxY - h.minY + 1,
      },
      width,
      maxHeight,
      useSubpixelTolerance ? 6 : 0
    );
    const hotspotArea = Math.max(1, hBox.width * hBox.height);

    let bestModuleIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < rightModules.length; i++) {
      const mod = rightModules[i];
      const overlap = boxOverlapArea(hBox, mod);
      if (overlap <= 0) {
        continue;
      }
      const fraction = overlap / hotspotArea;
      // Tie-break toward tighter modules when nested/adjacent.
      const score = fraction - mod.height * 1e-7;
      if (fraction >= 0.25 && score > bestScore) {
        bestScore = score;
        bestModuleIdx = i;
      }
    }

    if (bestModuleIdx >= 0) {
      const mod = rightModules[bestModuleIdx];
      let entry = moduleRegionMap.get(bestModuleIdx);
      if (!entry) {
        const modBox: VisualDiffBox = {
          x: mod.x,
          y: mod.y,
          width: mod.width,
          height: mod.height,
        };
        const insertedCoverage =
          (h.maxY - h.minY + 1) / Math.max(1, mod.height);
        const kind: VisualDiffRegionKind =
          h.insertedRows / Math.max(1, h.totalRows) >= 0.75 &&
          insertedCoverage >= 0.5
            ? 'added'
            : 'modified';
        entry = {
          kind,
          label: mod.label,
          box: modBox,
          hotspots: [],
          changedPixels: 0,
        };
        moduleRegionMap.set(bestModuleIdx, entry);
      }
      entry.hotspots.push(hBox);
      entry.changedPixels += h.changedPixels;
    } else {
      const kind: VisualDiffRegionKind =
        h.insertedRows / Math.max(1, h.totalRows) >= 0.75
          ? 'added'
          : 'modified';
      standaloneRegions.push({
        kind,
        label: '',
        box: hBox,
        hotspots: [],
        changedPixels: h.changedPixels,
      });
    }
  }

  // Detect pure deletions in `Before` (`leftToRight[yL] === -1`) that do not
  // fall inside an already-flagged `After` region.
  let delStart = -1;
  let delEnd = -1;
  let delContentPixels = 0;
  let delMinX = width;
  let delMaxX = -1;

  const flushDeletedSpan = () => {
    if (delStart < 0 || delContentPixels < minClusterPixels) {
      delStart = -1;
      delContentPixels = 0;
      delMinX = width;
      delMaxX = -1;
      return;
    }
    totalChangedPixels += delContentPixels;

    // Project deleted `Before` y-range onto `After` using nearest preceding anchor.
    let projectedY = 0;
    for (let y = delStart - 1; y >= 0; y--) {
      if (leftToRight[y] >= 0) {
        projectedY = Math.min(maxHeight - 1, leftToRight[y] + 1);
        break;
      }
    }

    const alreadyCovered = [
      ...moduleRegionMap.values(),
      ...standaloneRegions,
    ].some(
      (reg) =>
        projectedY >= reg.box.y - 16 &&
        projectedY <= reg.box.y + reg.box.height + 16
    );

    if (!alreadyCovered) {
      const delBoxBefore: VisualDiffBox = {
        x: Math.max(0, delMinX),
        y: delStart,
        width: Math.max(1, delMaxX - delMinX + 1),
        height: Math.max(1, delEnd - delStart + 1),
      };
      let removedLabel = 'Removed section';
      let markerX = delBoxBefore.x;
      let markerW = delBoxBefore.width;
      for (const lMod of leftModules) {
        if (
          boxOverlapArea(delBoxBefore, lMod) /
            Math.max(1, delBoxBefore.width * delBoxBefore.height) >=
          0.4
        ) {
          removedLabel = lMod.label;
          markerX = lMod.x;
          markerW = lMod.width;
          break;
        }
      }
      const markerHeight = Math.min(12, maxHeight);
      const markerY = Math.max(
        0,
        Math.min(maxHeight - markerHeight, projectedY - 4)
      );
      standaloneRegions.push({
        kind: 'removed',
        label: removedLabel,
        box: {
          x: markerX,
          y: markerY,
          width: markerW,
          height: Math.max(1, markerHeight),
        },
        hotspots: [],
        changedPixels: delContentPixels,
      });
    }

    delStart = -1;
    delContentPixels = 0;
    delMinX = width;
    delMaxX = -1;
  };

  for (let yL = 0; yL < beforeHeight; yL++) {
    if (leftToRight[yL] === -1) {
      const span = findRowNonBackdropSpan(leftData, yL, width);
      if (span) {
        if (delStart < 0) {
          delStart = yL;
        }
        delEnd = yL;
        delContentPixels += span.count;
        delMinX = Math.min(delMinX, span.minX);
        delMaxX = Math.max(delMaxX, span.maxX);
      }
    } else if (delStart >= 0) {
      flushDeletedSpan();
    }
  }
  flushDeletedSpan();

  const combined = [...moduleRegionMap.values(), ...standaloneRegions].sort(
    (a, b) => a.box.y - b.box.y || a.box.x - b.box.x
  );

  const regions: VisualDiffRegion[] = combined.map((item, idx) => ({
    id: `region-${idx + 1}`,
    kind: item.kind,
    label: item.label || `Section ${idx + 1}`,
    box: item.box,
    hotspots: item.hotspots,
    changedPixels: item.changedPixels,
  }));

  const changedPercent = Number(
    Math.min(100, (totalChangedPixels / (width * maxHeight)) * 100).toFixed(2)
  );

  return {
    leftNormalized,
    rightNormalized,
    regions,
    changedPixels: totalChangedPixels,
    changedPercent,
    width,
    beforeHeight,
    afterHeight,
    maxHeight,
  };
}

/**
 * Captures both `leftUrl` and `rightUrl` at the requested viewport and computes
 * their shift-tolerant module visual diff. Results are cached in a bounded LRU
 * map so switching tabs, modes, or viewports reuses existing captures instantly
 * unless `forceRefresh` is true.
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
      // Promote to most-recently-used.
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

    const diff = await diffCanvases(left.canvas, right.canvas, {
      leftModules: left.modules,
      rightModules: right.modules,
    });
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
      regions: diff.regions,
      width: diff.width,
      beforeHeight: diff.beforeHeight,
      afterHeight: diff.afterHeight,
      maxHeight: diff.maxHeight,
      changedPixels: diff.changedPixels,
      changedPercent: diff.changedPercent,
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
