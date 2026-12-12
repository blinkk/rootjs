import {diffArrays} from 'diff';
import type {
  DomContainerNode,
  DomLayoutSnapshot,
  DomLeafNode,
  DomRect,
  DomSectionNode,
} from './dom-diff-snapshot.js';

export type VisualChangeKind = 'added' | 'removed' | 'modified';

/** A single visual highlight box in raw page coordinates. */
export interface VisualHighlightRect {
  x: number;
  y: number;
  width: number;
  height: number;
  kind: VisualChangeKind;
  /** `'block'` gets a badge/card border; `'inline'` is a tight word highlight. */
  granularity: 'block' | 'inline';
  /** Short human-readable badge/tooltip label. */
  label: string;
  /** Groups related Before/After rects into one navigable change item. */
  changeId: string;
}

/** One logical visual change navigable via the `↑ / ↓` stepper. */
export interface VisualChangeItem {
  id: string;
  kind: VisualChangeKind;
  label: string;
  /** Bounding box on Before (if removed or modified). */
  beforeRect?: DomRect;
  /** Bounding box on After (if added or modified). */
  afterRect?: DomRect;
  /** Y position in aligned coordinates used for top-to-bottom sorting. */
  alignedY: number;
}

/** Horizontal band mapping slices of Before and After canvases to aligned Y. */
export interface AlignedBand {
  kind: 'matched' | 'added' | 'removed';
  beforeSrcY: number;
  beforeSrcHeight: number;
  afterSrcY: number;
  afterSrcHeight: number;
  alignedY: number;
  alignedHeight: number;
}

/** Phantom spacer gap drawn on the opposite side of an insertion or removal. */
export interface SpacerRegion {
  side: 'before' | 'after';
  y: number;
  height: number;
  label: string;
}

/** Full result of comparing two captured DOM layout snapshots. */
export interface StructuralDiffResult {
  changes: VisualChangeItem[];
  beforeHighlights: VisualHighlightRect[];
  afterHighlights: VisualHighlightRect[];
  alignedBands: AlignedBand[];
  spacers: SpacerRegion[];
  alignedHeight: number;
  hasShifts: boolean;
  counts: {
    added: number;
    removed: number;
    modified: number;
  };
}

export interface ComputeStructuralDiffOptions {
  /** Optional captured canvases for shifted-rect visual/pixel fallback checks. */
  leftCanvas?: HTMLCanvasElement;
  rightCanvas?: HTMLCanvasElement;
}

const MIN_SPACER_HEIGHT = 16;
const SECTION_MATCH_THRESHOLD = 0.35;
const PIXEL_SAMPLE_GRID = 10;
const PIXEL_COLOR_THRESHOLD = 28;
const PIXEL_DIFF_RATIO_THRESHOLD = 0.05;

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/i)
    .filter(Boolean);
}

function diceSimilarity(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 && bTokens.length === 0) {
    return 1;
  }
  if (aTokens.length === 0 || bTokens.length === 0) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const t of aTokens) {
    counts.set(t, (counts.get(t) || 0) + 1);
  }
  let overlap = 0;
  for (const t of bTokens) {
    const remaining = counts.get(t) || 0;
    if (remaining > 0) {
      overlap += 1;
      counts.set(t, remaining - 1);
    }
  }
  return (2 * overlap) / (aTokens.length + bTokens.length);
}

function horizontalOverlapRatio(a: DomRect, b: DomRect): number {
  const left = Math.max(a.x, b.x);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const overlap = Math.max(0, right - left);
  const denom = Math.max(1, Math.min(a.width, b.width));
  return overlap / denom;
}

function sectionSimilarity(a: DomSectionNode, b: DomSectionNode): number {
  const sameTag = a.tag === b.tag ? 1 : 0;
  if (a.textSig && a.textSig === b.textSig) {
    const mediaSim =
      a.mediaSigs.length === 0 && b.mediaSigs.length === 0
        ? 1
        : diceSimilarity(a.mediaSigs, b.mediaSigs);
    return 0.85 + 0.15 * mediaSim;
  }
  const textSim = diceSimilarity(
    tokenizeWords(a.textSig),
    tokenizeWords(b.textSig)
  );
  const mediaSim =
    a.mediaSigs.length === 0 && b.mediaSigs.length === 0
      ? textSim
      : diceSimilarity(a.mediaSigs, b.mediaSigs);
  return 0.72 * textSim + 0.18 * mediaSim + 0.1 * sameTag;
}

/**
 * Weighted LCS alignment of top-level flow sections.
 */
function alignSections(
  beforeSections: DomSectionNode[],
  afterSections: DomSectionNode[]
): Array<{beforeIndex: number; afterIndex: number}> {
  const n = beforeSections.length;
  const m = afterSections.length;
  if (n === 0 || m === 0) {
    return [];
  }

  const dp: number[][] = Array.from({length: n + 1}, () =>
    new Array<number>(m + 1).fill(0)
  );
  const simMatrix: number[][] = Array.from({length: n}, () =>
    new Array<number>(m).fill(0)
  );

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const sim = sectionSimilarity(beforeSections[i], afterSections[j]);
      simMatrix[i][j] = sim;
    }
  }

  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      let best = Math.max(dp[i + 1][j], dp[i][j + 1]);
      const sim = simMatrix[i][j];
      if (sim >= SECTION_MATCH_THRESHOLD) {
        // Favor exact text matches strongly so shifted identical sections lock.
        const weight = sim >= 0.95 ? sim + 0.6 : sim;
        const candidate = weight + dp[i + 1][j + 1];
        if (candidate > best) {
          best = candidate;
        }
      }
      dp[i][j] = best;
    }
  }

  const matches: Array<{beforeIndex: number; afterIndex: number}> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    const sim = simMatrix[i][j];
    const weight = sim >= 0.95 ? sim + 0.6 : sim;
    if (
      sim >= SECTION_MATCH_THRESHOLD &&
      Math.abs(dp[i][j] - (weight + dp[i + 1][j + 1])) < 1e-6
    ) {
      matches.push({beforeIndex: i, afterIndex: j});
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return matches;
}

/**
 * Builds horizontal slice bands and phantom spacer regions from matched flow
 * sections so identical sections align horizontally across the split.
 */
function buildAlignedBands(
  before: DomLayoutSnapshot,
  after: DomLayoutSnapshot,
  matches: Array<{beforeIndex: number; afterIndex: number}>
): {bands: AlignedBand[]; spacers: SpacerRegion[]; alignedHeight: number} {
  const maxRawHeight = Math.max(before.height, after.height, 1);
  if (!before.canSliceBands || !after.canSliceBands || matches.length === 0) {
    return {
      bands: [
        {
          kind: 'matched',
          beforeSrcY: 0,
          beforeSrcHeight: before.height,
          afterSrcY: 0,
          afterSrcHeight: after.height,
          alignedY: 0,
          alignedHeight: maxRawHeight,
        },
      ],
      spacers: [],
      alignedHeight: maxRawHeight,
    };
  }

  const bands: AlignedBand[] = [];
  const spacers: SpacerRegion[] = [];
  let cursorA = 0;
  let cursorB = 0;
  let alignedY = 0;

  function emitGap(targetA: number, targetB: number) {
    const gapA = Math.max(0, targetA - cursorA);
    const gapB = Math.max(0, targetB - cursorB);
    if (gapA === 0 && gapB === 0) {
      return;
    }
    if (gapA === 0 && gapB > 0) {
      bands.push({
        kind: 'added',
        beforeSrcY: cursorA,
        beforeSrcHeight: 0,
        afterSrcY: cursorB,
        afterSrcHeight: gapB,
        alignedY,
        alignedHeight: gapB,
      });
      if (gapB >= MIN_SPACER_HEIGHT) {
        spacers.push({
          side: 'before',
          y: alignedY,
          height: gapB,
          label: `Added on right (+${Math.round(gapB)}px)`,
        });
      }
      alignedY += gapB;
      cursorB = targetB;
      return;
    }
    if (gapB === 0 && gapA > 0) {
      bands.push({
        kind: 'removed',
        beforeSrcY: cursorA,
        beforeSrcHeight: gapA,
        afterSrcY: cursorB,
        afterSrcHeight: 0,
        alignedY,
        alignedHeight: gapA,
      });
      if (gapA >= MIN_SPACER_HEIGHT) {
        spacers.push({
          side: 'after',
          y: alignedY,
          height: gapA,
          label: `Removed on right (−${Math.round(gapA)}px)`,
        });
      }
      alignedY += gapA;
      cursorA = targetA;
      return;
    }

    const alignedHeight = Math.max(gapA, gapB);
    bands.push({
      kind: 'matched',
      beforeSrcY: cursorA,
      beforeSrcHeight: gapA,
      afterSrcY: cursorB,
      afterSrcHeight: gapB,
      alignedY,
      alignedHeight,
    });
    if (gapB - gapA >= MIN_SPACER_HEIGHT) {
      spacers.push({
        side: 'before',
        y: alignedY + gapA,
        height: gapB - gapA,
        label: `+${Math.round(gapB - gapA)}px taller on right`,
      });
    } else if (gapA - gapB >= MIN_SPACER_HEIGHT) {
      spacers.push({
        side: 'after',
        y: alignedY + gapB,
        height: gapA - gapB,
        label: `−${Math.round(gapA - gapB)}px shorter on right`,
      });
    }
    alignedY += alignedHeight;
    cursorA = targetA;
    cursorB = targetB;
  }

  for (const match of matches) {
    const secA = before.sections[match.beforeIndex];
    const secB = after.sections[match.afterIndex];
    const startA = Math.max(cursorA, secA.rect.y);
    const startB = Math.max(cursorB, secB.rect.y);

    // Emit any inserted/removed sections preceding this matched pair.
    emitGap(startA, startB);

    const endA = Math.min(
      before.height,
      Math.max(startA, secA.rect.y + secA.rect.height)
    );
    const endB = Math.min(
      after.height,
      Math.max(startB, secB.rect.y + secB.rect.height)
    );
    const hA = endA - cursorA;
    const hB = endB - cursorB;
    const alignedHeight = Math.max(hA, hB);

    if (alignedHeight > 0) {
      bands.push({
        kind: 'matched',
        beforeSrcY: cursorA,
        beforeSrcHeight: hA,
        afterSrcY: cursorB,
        afterSrcHeight: hB,
        alignedY,
        alignedHeight,
      });
      if (hB - hA >= MIN_SPACER_HEIGHT) {
        spacers.push({
          side: 'before',
          y: alignedY + hA,
          height: hB - hA,
          label: `+${Math.round(hB - hA)}px taller on right`,
        });
      } else if (hA - hB >= MIN_SPACER_HEIGHT) {
        spacers.push({
          side: 'after',
          y: alignedY + hB,
          height: hA - hB,
          label: `−${Math.round(hA - hB)}px shorter on right`,
        });
      }
      alignedY += alignedHeight;
      cursorA = endA;
      cursorB = endB;
    }
  }

  // Emit remaining tail below the final matched section.
  emitGap(before.height, after.height);

  return {
    bands,
    spacers,
    alignedHeight: Math.max(alignedY, 1),
  };
}

/**
 * Maps a raw Y coordinate from the `before` or `after` page into the aligned
 * band coordinate system.
 */
export function mapYThroughBands(
  y: number,
  bands: AlignedBand[],
  side: 'before' | 'after'
): number {
  for (const band of bands) {
    const srcY = side === 'before' ? band.beforeSrcY : band.afterSrcY;
    const srcH = side === 'before' ? band.beforeSrcHeight : band.afterSrcHeight;
    if (srcH <= 0) {
      continue;
    }
    if (y >= srcY && y < srcY + srcH) {
      return band.alignedY + (y - srcY);
    }
  }
  // Fallback: map relative to the closest preceding band with content.
  for (let i = bands.length - 1; i >= 0; i--) {
    const band = bands[i];
    const srcY = side === 'before' ? band.beforeSrcY : band.afterSrcY;
    const srcH = side === 'before' ? band.beforeSrcHeight : band.afterSrcHeight;
    if (srcH > 0 && y >= srcY) {
      return band.alignedY + (y - srcY);
    }
  }
  return y;
}

/**
 * Maps a list of raw page highlight rectangles into aligned canvas coordinates.
 */
export function mapHighlightsToAligned(
  highlights: VisualHighlightRect[],
  bands: AlignedBand[],
  side: 'before' | 'after'
): VisualHighlightRect[] {
  return highlights.map((h) => ({
    ...h,
    y: mapYThroughBands(h.y, bands, side),
  }));
}

/**
 * Samples a lightweight grid of pixels across two matched element rectangles
 * (compensated for their shifted coordinates) to detect pure CSS/color/image
 * visual edits when DOM text and URLs are unchanged.
 */
export function checkRectPixelDifference(
  leftCanvas: HTMLCanvasElement,
  rightCanvas: HTMLCanvasElement,
  rectA: DomRect,
  rectB: DomRect
): boolean {
  if (
    rectA.width < 4 ||
    rectA.height < 4 ||
    rectB.width < 4 ||
    rectB.height < 4
  ) {
    return false;
  }
  const leftCtx = leftCanvas.getContext('2d', {willReadFrequently: true});
  const rightCtx = rightCanvas.getContext('2d', {willReadFrequently: true});
  if (!leftCtx || !rightCtx) {
    return false;
  }

  const sampleW = Math.min(rectA.width, rectB.width);
  const sampleH = Math.min(rectA.height, rectB.height);
  if (
    rectA.x + sampleW > leftCanvas.width ||
    rectA.y + sampleH > leftCanvas.height ||
    rectB.x + sampleW > rightCanvas.width ||
    rectB.y + sampleH > rightCanvas.height
  ) {
    return false;
  }

  let dataA: Uint8ClampedArray;
  let dataB: Uint8ClampedArray;
  try {
    dataA = leftCtx.getImageData(rectA.x, rectA.y, sampleW, sampleH).data;
    dataB = rightCtx.getImageData(rectB.x, rectB.y, sampleW, sampleH).data;
  } catch {
    return false;
  }

  const stepX = Math.max(1, Math.floor(sampleW / PIXEL_SAMPLE_GRID));
  const stepY = Math.max(1, Math.floor(sampleH / PIXEL_SAMPLE_GRID));
  let total = 0;
  let changed = 0;
  for (let y = 0; y < sampleH; y += stepY) {
    for (let x = 0; x < sampleW; x += stepX) {
      const idx = (y * sampleW + x) * 4;
      const dr = Math.abs(dataA[idx] - dataB[idx]);
      const dg = Math.abs(dataA[idx + 1] - dataB[idx + 1]);
      const db = Math.abs(dataA[idx + 2] - dataB[idx + 2]);
      total += 1;
      if (
        dr > PIXEL_COLOR_THRESHOLD ||
        dg > PIXEL_COLOR_THRESHOLD ||
        db > PIXEL_COLOR_THRESHOLD
      ) {
        changed += 1;
      }
    }
  }
  return total > 0 && changed / total >= PIXEL_DIFF_RATIO_THRESHOLD;
}

function exactLeafKey(leaf: DomLeafNode): string {
  if (leaf.kind === 'media') {
    return `media:${leaf.mediaSig || leaf.tag}`;
  }
  return `text:${leaf.tag}:${leaf.text}`;
}

interface MatchedLeafPair {
  before: DomLeafNode;
  after: DomLeafNode;
}

/**
 * Matches two ordered lists of leaves via exact-key diff anchors followed by
 * fuzzy edit pairing within unmatched gaps.
 */
function matchLeafLists(
  beforeLeaves: DomLeafNode[],
  afterLeaves: DomLeafNode[],
  beforeContainerMatchedSet: Set<number>,
  afterContainerMatchedSet: Set<number>
): {
  matched: MatchedLeafPair[];
  removed: DomLeafNode[];
  added: DomLeafNode[];
} {
  const keysA = beforeLeaves.map(exactLeafKey);
  const keysB = afterLeaves.map(exactLeafKey);
  const chunks = diffArrays(keysA, keysB);

  const matched: MatchedLeafPair[] = [];
  const removed: DomLeafNode[] = [];
  const added: DomLeafNode[] = [];

  // First pass: collect exact matches and identify containers that have at
  // least one matched leaf (so we know which containers survived vs were
  // wholesale added/removed).
  interface GapChunk {
    removedLeaves: DomLeafNode[];
    addedLeaves: DomLeafNode[];
  }
  const gaps: GapChunk[] = [];
  let idxA = 0;
  let idxB = 0;
  let pendingRemoved: DomLeafNode[] = [];
  let pendingAdded: DomLeafNode[] = [];

  const flushGap = () => {
    if (pendingRemoved.length > 0 || pendingAdded.length > 0) {
      gaps.push({
        removedLeaves: pendingRemoved,
        addedLeaves: pendingAdded,
      });
      pendingRemoved = [];
      pendingAdded = [];
    }
  };

  for (const part of chunks) {
    const count = part.value.length;
    if (part.removed) {
      for (let k = 0; k < count; k++) {
        pendingRemoved.push(beforeLeaves[idxA++]);
      }
    } else if (part.added) {
      for (let k = 0; k < count; k++) {
        pendingAdded.push(afterLeaves[idxB++]);
      }
    } else {
      flushGap();
      for (let k = 0; k < count; k++) {
        const a = beforeLeaves[idxA++];
        const b = afterLeaves[idxB++];
        matched.push({before: a, after: b});
        for (const cid of a.containerIds) {
          beforeContainerMatchedSet.add(cid);
        }
        for (const cid of b.containerIds) {
          afterContainerMatchedSet.add(cid);
        }
      }
    }
  }
  flushGap();

  // Second pass: pair edited leaves within each unmatched gap.
  for (const gap of gaps) {
    const usedAfter = new Set<number>();
    const gapRemoved = gap.removedLeaves;
    const gapAdded = gap.addedLeaves;

    for (const a of gapRemoved) {
      let bestIdx = -1;
      let bestScore = 0;

      const aDirectContainerMatched =
        a.containerIds.length === 0 ||
        beforeContainerMatchedSet.has(a.containerIds[0]);
      const aWords = tokenizeWords(a.text);

      for (let j = 0; j < gapAdded.length; j++) {
        if (usedAfter.has(j)) {
          continue;
        }
        const b = gapAdded[j];
        if (a.kind !== b.kind) {
          continue;
        }

        const xOverlap = horizontalOverlapRatio(a.rect, b.rect);
        const bDirectContainerMatched =
          b.containerIds.length === 0 ||
          afterContainerMatchedSet.has(b.containerIds[0]);

        if (a.kind === 'media') {
          if (
            a.tag === b.tag &&
            xOverlap >= 0.5 &&
            (aDirectContainerMatched ||
              bDirectContainerMatched ||
              gapRemoved.length === 1)
          ) {
            const score = 0.6 + 0.4 * xOverlap;
            if (score > bestScore) {
              bestScore = score;
              bestIdx = j;
            }
          }
          continue;
        }

        const bWords = tokenizeWords(b.text);
        const wordSim = diceSimilarity(aWords, bWords);
        const sameTag = a.tag === b.tag;

        // Pair when meaningful words overlap, OR when a short inline slot
        // (e.g. a price "$54" -> "$49" or CTA button) changed inside a
        // surviving immediate container at the same horizontal column.
        const isShortSlotEdit =
          sameTag &&
          xOverlap >= 0.5 &&
          aWords.length <= 5 &&
          bWords.length <= 5 &&
          aDirectContainerMatched &&
          bDirectContainerMatched;

        if (wordSim >= 0.25 || isShortSlotEdit) {
          const score = wordSim * 0.7 + (sameTag ? 0.15 : 0) + xOverlap * 0.15;
          if (score > bestScore) {
            bestScore = score;
            bestIdx = j;
          }
        }
      }

      if (bestIdx >= 0) {
        const b = gapAdded[bestIdx];
        usedAfter.add(bestIdx);
        matched.push({before: a, after: b});
        for (const cid of a.containerIds) {
          beforeContainerMatchedSet.add(cid);
        }
        for (const cid of b.containerIds) {
          afterContainerMatchedSet.add(cid);
        }
      } else {
        removed.push(a);
      }
    }

    for (let j = 0; j < gapAdded.length; j++) {
      if (!usedAfter.has(j)) {
        added.push(gapAdded[j]);
      }
    }
  }

  return {matched, removed, added};
}

/**
 * Merges horizontally adjacent word rectangles on the same line into crisp
 * phrase highlights so inline text diffs read cleanly.
 */
function mergeInlineWordRects(rects: DomRect[]): DomRect[] {
  if (rects.length <= 1) {
    return rects;
  }
  const sorted = [...rects].sort((a, b) =>
    Math.abs(a.y - b.y) <= 6 ? a.x - b.x : a.y - b.y
  );
  const merged: DomRect[] = [{...sorted[0]}];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    const sameLine =
      Math.abs(prev.y - curr.y) <= Math.max(6, prev.height * 0.5);
    const horizontalGap = curr.x - (prev.x + prev.width);
    if (sameLine && horizontalGap >= -4 && horizontalGap <= 20) {
      const right = Math.max(prev.x + prev.width, curr.x + curr.width);
      const top = Math.min(prev.y, curr.y);
      const bottom = Math.max(prev.y + prev.height, curr.y + curr.height);
      prev.y = top;
      prev.width = right - prev.x;
      prev.height = bottom - top;
    } else {
      merged.push({...curr});
    }
  }
  return merged;
}

/**
 * Produces word-level red/green highlight boxes for a modified text leaf pair.
 */
function diffTextLeafHighlights(
  beforeLeaf: DomLeafNode,
  afterLeaf: DomLeafNode,
  changeId: string
): {
  beforeRects: VisualHighlightRect[];
  afterRects: VisualHighlightRect[];
} {
  if (beforeLeaf.words.length === 0 || afterLeaf.words.length === 0) {
    return {
      beforeRects: [
        {
          ...beforeLeaf.rect,
          kind: 'modified',
          granularity: 'inline',
          label: 'Text edited',
          changeId,
        },
      ],
      afterRects: [
        {
          ...afterLeaf.rect,
          kind: 'modified',
          granularity: 'inline',
          label: 'Text edited',
          changeId,
        },
      ],
    };
  }

  const wordChunks = diffArrays(
    beforeLeaf.words.map((w) => w.text),
    afterLeaf.words.map((w) => w.text)
  );

  const removedWordRects: DomRect[] = [];
  const addedWordRects: DomRect[] = [];
  let idxA = 0;
  let idxB = 0;

  for (const part of wordChunks) {
    const count = part.value.length;
    if (part.removed) {
      for (let k = 0; k < count; k++) {
        removedWordRects.push(beforeLeaf.words[idxA++].rect);
      }
    } else if (part.added) {
      for (let k = 0; k < count; k++) {
        addedWordRects.push(afterLeaf.words[idxB++].rect);
      }
    } else {
      idxA += count;
      idxB += count;
    }
  }

  // If almost the entire block was rewritten, highlight the clean element rect
  // instead of noisy per-line fragments.
  const removedRatio = removedWordRects.length / beforeLeaf.words.length;
  const addedRatio = addedWordRects.length / afterLeaf.words.length;
  if (removedRatio > 0.85 && addedRatio > 0.85) {
    return {
      beforeRects: [
        {
          ...beforeLeaf.rect,
          kind: 'modified',
          granularity: 'inline',
          label: 'Text edited',
          changeId,
        },
      ],
      afterRects: [
        {
          ...afterLeaf.rect,
          kind: 'modified',
          granularity: 'inline',
          label: 'Text edited',
          changeId,
        },
      ],
    };
  }

  const mergedBefore = mergeInlineWordRects(removedWordRects);
  const mergedAfter = mergeInlineWordRects(addedWordRects);

  return {
    beforeRects:
      mergedBefore.length > 0
        ? mergedBefore.map((r) => ({
            ...r,
            kind: 'modified' as const,
            granularity: 'inline' as const,
            label: 'Text removed',
            changeId,
          }))
        : [
            {
              ...beforeLeaf.rect,
              kind: 'modified',
              granularity: 'inline',
              label: 'Text edited',
              changeId,
            },
          ],
    afterRects:
      mergedAfter.length > 0
        ? mergedAfter.map((r) => ({
            ...r,
            kind: 'modified' as const,
            granularity: 'inline' as const,
            label: 'Text added',
            changeId,
          }))
        : [
            {
              ...afterLeaf.rect,
              kind: 'modified',
              granularity: 'inline',
              label: 'Text edited',
              changeId,
            },
          ],
  };
}

/**
 * Collapses unmatched (all-added or all-removed) leaves into their highest
 * common unmatched container so e.g. a new card or banner gets ONE crisp box
 * rather than separate boxes on each child heading/paragraph/link.
 */
function collapseUnmatchedLeaves(
  unmatchedLeaves: DomLeafNode[],
  containers: DomContainerNode[]
): Array<{rect: DomRect; label: string; granularity: 'block' | 'inline'}> {
  if (unmatchedLeaves.length === 0) {
    return [];
  }
  const unmatchedIds = new Set(unmatchedLeaves.map((l) => l.id));
  const containerById = new Map(containers.map((c) => [c.id, c]));

  const claimedLeafIds = new Set<number>();
  const results: Array<{
    rect: DomRect;
    label: string;
    granularity: 'block' | 'inline';
  }> = [];

  for (const leaf of unmatchedLeaves) {
    if (claimedLeafIds.has(leaf.id)) {
      continue;
    }
    // Walk from outermost ancestor container inward to find the largest
    // container whose visible leaves are 100% unmatched.
    let bestContainer: DomContainerNode | null = null;
    for (let i = leaf.containerIds.length - 1; i >= 0; i--) {
      const container = containerById.get(leaf.containerIds[i]);
      if (!container || container.leafIds.length === 0) {
        continue;
      }
      const allUnmatched = container.leafIds.every((lid) =>
        unmatchedIds.has(lid)
      );
      if (allUnmatched && container.leafIds.length >= 2) {
        bestContainer = container;
        break;
      }
    }

    if (bestContainer) {
      for (const lid of bestContainer.leafIds) {
        claimedLeafIds.add(lid);
      }
      results.push({
        rect: bestContainer.rect,
        label: bestContainer.tag === 'section' ? 'Section' : 'Block',
        granularity: 'block',
      });
    } else {
      claimedLeafIds.add(leaf.id);
      results.push({
        rect: leaf.rect,
        label: leaf.kind === 'media' ? 'Media' : 'Element',
        granularity: leaf.rect.height >= 40 ? 'block' : 'inline',
      });
    }
  }
  return results;
}

/**
 * Computes shift-tolerant visual changes, red/green highlight rectangles, and
 * band-alignment phantom spacers between two DOM layout snapshots.
 */
export function computeStructuralDiff(
  before: DomLayoutSnapshot,
  after: DomLayoutSnapshot,
  options?: ComputeStructuralDiffOptions
): StructuralDiffResult {
  const sectionMatches = alignSections(before.sections, after.sections);
  const {bands, spacers, alignedHeight} = buildAlignedBands(
    before,
    after,
    sectionMatches
  );

  const matchedBeforeSections = new Set(
    sectionMatches.map((m) => m.beforeIndex)
  );
  const matchedAfterSections = new Set(sectionMatches.map((m) => m.afterIndex));

  const changes: VisualChangeItem[] = [];
  const beforeHighlights: VisualHighlightRect[] = [];
  const afterHighlights: VisualHighlightRect[] = [];
  let nextChangeNum = 1;

  const canUseSectionBuckets =
    before.canSliceBands && after.canSliceBands && sectionMatches.length > 0;

  // 1. Emit whole-section additions and removals cleanly when sections align.
  if (canUseSectionBuckets) {
    for (const sec of before.sections) {
      if (!matchedBeforeSections.has(sec.index)) {
        const id = `change-${nextChangeNum++}`;
        changes.push({
          id,
          kind: 'removed',
          label: 'Removed section',
          beforeRect: sec.rect,
          alignedY: mapYThroughBands(sec.rect.y, bands, 'before'),
        });
        beforeHighlights.push({
          ...sec.rect,
          kind: 'removed',
          granularity: 'block',
          label: 'Removed',
          changeId: id,
        });
      }
    }
    for (const sec of after.sections) {
      if (!matchedAfterSections.has(sec.index)) {
        const id = `change-${nextChangeNum++}`;
        changes.push({
          id,
          kind: 'added',
          label: 'Added section',
          afterRect: sec.rect,
          alignedY: mapYThroughBands(sec.rect.y, bands, 'after'),
        });
        afterHighlights.push({
          ...sec.rect,
          kind: 'added',
          granularity: 'block',
          label: 'Added',
          changeId: id,
        });
      }
    }
  }

  // 2. Diff leaves inside matched sections (or across the whole page on
  // multi-column layouts where sections aren't horizontally sliceable).
  const beforeMatchedContainers = new Set<number>();
  const afterMatchedContainers = new Set<number>();
  const allMatchedPairs: MatchedLeafPair[] = [];
  const allRemovedLeaves: DomLeafNode[] = [];
  const allAddedLeaves: DomLeafNode[] = [];

  if (canUseSectionBuckets) {
    for (const match of sectionMatches) {
      const leavesA = before.leaves.filter(
        (l) => l.sectionIndex === match.beforeIndex
      );
      const leavesB = after.leaves.filter(
        (l) => l.sectionIndex === match.afterIndex
      );
      const res = matchLeafLists(
        leavesA,
        leavesB,
        beforeMatchedContainers,
        afterMatchedContainers
      );
      allMatchedPairs.push(...res.matched);
      allRemovedLeaves.push(...res.removed);
      allAddedLeaves.push(...res.added);
    }
    // Also diff any leaves outside flow sections (e.g. fixed/floating bars).
    const orphanA = before.leaves.filter((l) => l.sectionIndex === -1);
    const orphanB = after.leaves.filter((l) => l.sectionIndex === -1);
    if (orphanA.length > 0 || orphanB.length > 0) {
      const res = matchLeafLists(
        orphanA,
        orphanB,
        beforeMatchedContainers,
        afterMatchedContainers
      );
      allMatchedPairs.push(...res.matched);
      allRemovedLeaves.push(...res.removed);
      allAddedLeaves.push(...res.added);
    }
  } else {
    const res = matchLeafLists(
      before.leaves,
      after.leaves,
      beforeMatchedContainers,
      afterMatchedContainers
    );
    allMatchedPairs.push(...res.matched);
    allRemovedLeaves.push(...res.removed);
    allAddedLeaves.push(...res.added);
  }

  // 3. Emit highlights for modified matched leaf pairs.
  for (const pair of allMatchedPairs) {
    const {before: leafA, after: leafB} = pair;
    if (leafA.kind === 'text') {
      if (leafA.text !== leafB.text) {
        const id = `change-${nextChangeNum++}`;
        // If visual styling (e.g. button background/color) also changed along
        // with the text, outline the full element instead of only inner words.
        const styleAlsoChanged = leafA.styleSig !== leafB.styleSig;
        const {beforeRects, afterRects} = styleAlsoChanged
          ? {
              beforeRects: [
                {
                  ...leafA.rect,
                  kind: 'modified' as const,
                  granularity: 'inline' as const,
                  label: 'Text & style edited',
                  changeId: id,
                },
              ],
              afterRects: [
                {
                  ...leafB.rect,
                  kind: 'modified' as const,
                  granularity: 'inline' as const,
                  label: 'Text & style edited',
                  changeId: id,
                },
              ],
            }
          : diffTextLeafHighlights(leafA, leafB, id);
        beforeHighlights.push(...beforeRects);
        afterHighlights.push(...afterRects);
        changes.push({
          id,
          kind: 'modified',
          label: styleAlsoChanged ? 'Text & style edited' : 'Text edited',
          beforeRect: leafA.rect,
          afterRect: leafB.rect,
          alignedY: mapYThroughBands(leafB.rect.y, bands, 'after'),
        });
      } else if (leafA.styleSig !== leafB.styleSig) {
        const id = `change-${nextChangeNum++}`;
        beforeHighlights.push({
          ...leafA.rect,
          kind: 'modified',
          granularity: 'inline',
          label: 'Style changed',
          changeId: id,
        });
        afterHighlights.push({
          ...leafB.rect,
          kind: 'modified',
          granularity: 'inline',
          label: 'Style changed',
          changeId: id,
        });
        changes.push({
          id,
          kind: 'modified',
          label: 'Style changed',
          beforeRect: leafA.rect,
          afterRect: leafB.rect,
          alignedY: mapYThroughBands(leafB.rect.y, bands, 'after'),
        });
      }
    } else if (leafA.kind === 'media') {
      const sigChanged = leafA.mediaSig !== leafB.mediaSig;
      const pixelsChanged =
        !sigChanged &&
        options?.leftCanvas &&
        options?.rightCanvas &&
        checkRectPixelDifference(
          options.leftCanvas,
          options.rightCanvas,
          leafA.rect,
          leafB.rect
        );
      if (sigChanged || pixelsChanged) {
        const id = `change-${nextChangeNum++}`;
        beforeHighlights.push({
          ...leafA.rect,
          kind: 'modified',
          granularity: 'block',
          label: 'Media changed',
          changeId: id,
        });
        afterHighlights.push({
          ...leafB.rect,
          kind: 'modified',
          granularity: 'block',
          label: 'Media changed',
          changeId: id,
        });
        changes.push({
          id,
          kind: 'modified',
          label: 'Media changed',
          beforeRect: leafA.rect,
          afterRect: leafB.rect,
          alignedY: mapYThroughBands(leafB.rect.y, bands, 'after'),
        });
      }
    }
  }

  // 4. Collapse unmatched leaves into clean container-level added/removed boxes.
  const collapsedRemoved = collapseUnmatchedLeaves(
    allRemovedLeaves,
    before.containers
  );
  for (const item of collapsedRemoved) {
    const id = `change-${nextChangeNum++}`;
    beforeHighlights.push({
      ...item.rect,
      kind: 'removed',
      granularity: item.granularity,
      label: 'Removed',
      changeId: id,
    });
    changes.push({
      id,
      kind: 'removed',
      label: `Removed ${item.label.toLowerCase()}`,
      beforeRect: item.rect,
      alignedY: mapYThroughBands(item.rect.y, bands, 'before'),
    });
  }

  const collapsedAdded = collapseUnmatchedLeaves(
    allAddedLeaves,
    after.containers
  );
  for (const item of collapsedAdded) {
    const id = `change-${nextChangeNum++}`;
    afterHighlights.push({
      ...item.rect,
      kind: 'added',
      granularity: item.granularity,
      label: 'Added',
      changeId: id,
    });
    changes.push({
      id,
      kind: 'added',
      label: `Added ${item.label.toLowerCase()}`,
      afterRect: item.rect,
      alignedY: mapYThroughBands(item.rect.y, bands, 'after'),
    });
  }

  changes.sort((a, b) => a.alignedY - b.alignedY);

  let added = 0;
  let removed = 0;
  let modified = 0;
  for (const c of changes) {
    if (c.kind === 'added') added += 1;
    else if (c.kind === 'removed') removed += 1;
    else modified += 1;
  }

  return {
    changes,
    beforeHighlights,
    afterHighlights,
    alignedBands: bands,
    spacers,
    alignedHeight,
    hasShifts: spacers.length > 0,
    counts: {added, removed, modified},
  };
}
