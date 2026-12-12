/**
 * Captures a lightweight, serializable DOM layout snapshot from a live
 * same-origin preview iframe right before rasterization.
 *
 * The snapshot records top-level flow sections (for shift-aligned phantom
 * spacers), structural card/block containers (for collapsing all-added or
 * all-removed subtrees into a single crisp box), visual leaves (text blocks and
 * media), and per-word bounding rects (for word-level red/green highlights).
 */

/** Page-relative rectangle in CSS pixels matching the captured canvas. */
export interface DomRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Single word token with its page-relative bounding box. */
export interface DomWordToken {
  text: string;
  rect: DomRect;
}

export type DomLeafKind = 'text' | 'media';

/** Atomic visual unit (text block or media element) extracted from a page. */
export interface DomLeafNode {
  id: number;
  kind: DomLeafKind;
  tag: string;
  rect: DomRect;
  /** Normalized visible text (or alt/aria-label for media). */
  text: string;
  /** Stable fingerprint for media elements (`img`, `svg`, `video`, `canvas`). */
  mediaSig?: string;
  /** Compact computed visual style signature. */
  styleSig: string;
  /** Per-word bounding boxes for fine-grained inline text diffs. */
  words: DomWordToken[];
  /** Ancestor container IDs ordered from closest to farthest. */
  containerIds: number[];
  /** Index of the enclosing flow section, or `-1` if none. */
  sectionIndex: number;
}

/** Structural container element used to collapse added/removed subtrees. */
export interface DomContainerNode {
  id: number;
  tag: string;
  rect: DomRect;
  textSig: string;
  leafIds: number[];
  sectionIndex: number;
}

/** Top-level vertical flow section used for band alignment and shift detection. */
export interface DomSectionNode {
  index: number;
  tag: string;
  rect: DomRect;
  textSig: string;
  mediaSigs: string[];
  styleSig: string;
}

/** Full layout and content snapshot for one captured preview page. */
export interface DomLayoutSnapshot {
  width: number;
  height: number;
  sections: DomSectionNode[];
  containers: DomContainerNode[];
  leaves: DomLeafNode[];
  /**
   * True when `sections` form a clean, non-overlapping vertical stack where
   * horizontal phantom spacers can be inserted without tearing side-by-side
   * columns.
   */
  canSliceBands: boolean;
}

const SKIP_TAGS = new Set([
  'HEAD',
  'LINK',
  'META',
  'NOSCRIPT',
  'SCRIPT',
  'STYLE',
  'TEMPLATE',
  'TITLE',
]);

const MEDIA_TAGS = new Set(['IMG', 'SVG', 'VIDEO', 'CANVAS', 'IFRAME']);

const ATOMIC_TEXT_TAGS = new Set([
  'A',
  'BLOCKQUOTE',
  'BUTTON',
  'CODE',
  'DD',
  'DT',
  'FIGCAPTION',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'LABEL',
  'LEGEND',
  'P',
  'PRE',
  'SUMMARY',
  'TD',
  'TH',
]);

const INLINE_TAGS = new Set([
  'A',
  'ABBR',
  'B',
  'BDI',
  'BDO',
  'BR',
  'CITE',
  'CODE',
  'DATA',
  'DEL',
  'DFN',
  'EM',
  'I',
  'INS',
  'KBD',
  'MARK',
  'Q',
  'S',
  'SAMP',
  'SMALL',
  'SPAN',
  'STRONG',
  'SUB',
  'SUP',
  'TIME',
  'U',
  'VAR',
  'WBR',
]);

const CONTAINER_TAGS = new Set([
  'ARTICLE',
  'ASIDE',
  'DIV',
  'FIGURE',
  'FOOTER',
  'FORM',
  'HEADER',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'SECTION',
  'TABLE',
  'TR',
  'UL',
]);

const MAX_WORD_LEAF_CHARS = 1200;
const MAX_WORD_TOKENS_PER_PAGE = 4000;
const MAX_TEXT_SIG_CHARS = 600;
const MIN_ELEMENT_SIZE = 2;

function normalizeText(raw: string | null | undefined): string {
  return (raw || '').replace(/\s+/g, ' ').trim();
}

function clampRect(
  rect: DOMRect,
  scrollX: number,
  scrollY: number,
  pageWidth: number,
  pageHeight: number
): DomRect | null {
  const rawX = rect.left + scrollX;
  const rawY = rect.top + scrollY;
  const rawRight = rect.right + scrollX;
  const rawBottom = rect.bottom + scrollY;

  const x = Math.max(0, Math.min(pageWidth, rawX));
  const y = Math.max(0, Math.min(pageHeight, rawY));
  const right = Math.max(0, Math.min(pageWidth, rawRight));
  const bottom = Math.max(0, Math.min(pageHeight, rawBottom));
  const width = right - x;
  const height = bottom - y;

  if (width < MIN_ELEMENT_SIZE || height < MIN_ELEMENT_SIZE) {
    return null;
  }
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function isElementVisible(
  el: Element,
  win: Window
): {visible: boolean; style: CSSStyleDeclaration | null} {
  if (SKIP_TAGS.has(el.tagName.toUpperCase())) {
    return {visible: false, style: null};
  }
  if (el.getAttribute('aria-hidden') === 'true') {
    return {visible: false, style: null};
  }
  const style = win.getComputedStyle(el);
  if (
    style.display === 'none' ||
    style.visibility === 'hidden' ||
    style.visibility === 'collapse' ||
    parseFloat(style.opacity || '1') <= 0.01
  ) {
    return {visible: false, style};
  }
  return {visible: true, style};
}

function buildStyleSignature(style: CSSStyleDeclaration | null): string {
  if (!style) {
    return '';
  }
  return [
    style.color,
    style.backgroundColor,
    style.fontSize,
    style.fontWeight,
    style.borderTopColor,
    style.borderTopWidth,
    style.borderRadius,
    style.textDecorationLine,
  ].join('|');
}

function hashString(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function normalizeUrlForSignature(raw: string): string {
  if (!raw) {
    return '';
  }
  try {
    const u = new URL(raw, 'http://localhost');
    // Strip transient preview query params that don't affect image identity.
    u.searchParams.delete('preview');
    u.searchParams.delete('version');
    u.searchParams.delete('mode');
    return `${u.pathname}${u.search}`;
  } catch {
    return raw.slice(0, 200);
  }
}

function getMediaSignature(el: Element): string {
  const tag = el.tagName.toUpperCase();
  if (tag === 'IMG') {
    const img = el as HTMLImageElement;
    const src = normalizeUrlForSignature(
      img.currentSrc || img.getAttribute('src') || ''
    );
    const dims =
      img.naturalWidth && img.naturalHeight
        ? `${img.naturalWidth}x${img.naturalHeight}`
        : '';
    return `img:${src}:${dims}`;
  }
  if (tag === 'SVG') {
    const markup = el.innerHTML.replace(/\s+/g, ' ').trim();
    return `svg:${hashString(markup)}`;
  }
  if (tag === 'VIDEO') {
    const video = el as HTMLVideoElement;
    const src = normalizeUrlForSignature(
      video.poster || video.currentSrc || video.getAttribute('src') || ''
    );
    return `video:${src}`;
  }
  if (tag === 'CANVAS') {
    const canvas = el as HTMLCanvasElement;
    return `canvas:${canvas.width}x${canvas.height}`;
  }
  return `${tag.toLowerCase()}:${normalizeUrlForSignature(
    el.getAttribute('src') || ''
  )}`;
}

function hasDirectNonWhitespaceText(el: Element): boolean {
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === 3 && /\S/.test(child.nodeValue || '')) {
      return true;
    }
  }
  return false;
}

function hasOnlyInlineChildren(el: Element): boolean {
  let hasMedia = false;
  for (let i = 0; i < el.children.length; i++) {
    const childTag = el.children[i].tagName.toUpperCase();
    if (SKIP_TAGS.has(childTag)) {
      continue;
    }
    if (MEDIA_TAGS.has(childTag)) {
      hasMedia = true;
      continue;
    }
    if (!INLINE_TAGS.has(childTag)) {
      return false;
    }
    if (!hasOnlyInlineChildren(el.children[i])) {
      return false;
    }
  }
  // If an inline wrapper contains a large image/svg, keep descending so the
  // media element is captured as its own leaf.
  return !hasMedia;
}

function isAtomicTextLeaf(el: Element): boolean {
  const tag = el.tagName.toUpperCase();
  if (MEDIA_TAGS.has(tag) || SKIP_TAGS.has(tag)) {
    return false;
  }
  const text = normalizeText(el.textContent);
  if (!text) {
    return false;
  }
  if (ATOMIC_TEXT_TAGS.has(tag)) {
    // Allow descending if e.g. a `<button>` or `<a>` wraps a complex card with
    // headings/paragraphs/images inside it.
    if (tag === 'A' || tag === 'BUTTON') {
      return hasOnlyInlineChildren(el);
    }
    return hasOnlyInlineChildren(el);
  }
  if (el.children.length === 0) {
    return true;
  }
  if (hasDirectNonWhitespaceText(el) && hasOnlyInlineChildren(el)) {
    return true;
  }
  return false;
}

function extractWordTokens(
  el: Element,
  doc: Document,
  range: Range,
  scrollX: number,
  scrollY: number,
  pageWidth: number,
  pageHeight: number,
  budget: {remaining: number}
): DomWordToken[] {
  if (budget.remaining <= 0) {
    return [];
  }
  const fullText = normalizeText(el.textContent);
  if (!fullText || fullText.length > MAX_WORD_LEAF_CHARS) {
    return [];
  }
  if (el.tagName.toUpperCase() === 'PRE') {
    return [];
  }

  const tokens: DomWordToken[] = [];
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  let node = walker.nextNode();
  while (node && budget.remaining > 0) {
    const value = node.nodeValue || '';
    const wordRe = /\S+/g;
    let match = wordRe.exec(value);
    while (match && budget.remaining > 0) {
      const word = match[0];
      try {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + word.length);
        const rects = range.getClientRects();
        if (rects.length > 0) {
          // Merge client rects for a single word (normally 1 rect).
          let minX = Infinity;
          let minY = Infinity;
          let maxR = -Infinity;
          let maxB = -Infinity;
          for (let i = 0; i < rects.length; i++) {
            const r = rects[i];
            if (r.width <= 0 || r.height <= 0) {
              continue;
            }
            if (r.left < minX) minX = r.left;
            if (r.top < minY) minY = r.top;
            if (r.right > maxR) maxR = r.right;
            if (r.bottom > maxB) maxB = r.bottom;
          }
          if (minX < maxR && minY < maxB) {
            const clamped = clampRect(
              {
                left: minX,
                top: minY,
                right: maxR,
                bottom: maxB,
                width: maxR - minX,
                height: maxB - minY,
                x: minX,
                y: minY,
                toJSON: () => ({}),
              } as DOMRect,
              scrollX,
              scrollY,
              pageWidth,
              pageHeight
            );
            if (clamped) {
              tokens.push({text: word, rect: clamped});
              budget.remaining -= 1;
            }
          }
        }
      } catch {
        // Ignore range measurement failures on detached or exotic text nodes.
      }
      match = wordRe.exec(value);
    }
    node = walker.nextNode();
  }
  return tokens;
}

interface CandidateFlowBlock {
  el: Element;
  rect: DomRect;
  style: CSSStyleDeclaration | null;
}

function getVisibleFlowChildren(
  parent: Element,
  win: Window,
  scrollX: number,
  scrollY: number,
  pageWidth: number,
  pageHeight: number
): CandidateFlowBlock[] {
  const result: CandidateFlowBlock[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    const {visible, style} = isElementVisible(child, win);
    if (!visible || !style) {
      continue;
    }
    if (style.position === 'fixed' || style.position === 'absolute') {
      continue;
    }
    const rect = clampRect(
      child.getBoundingClientRect(),
      scrollX,
      scrollY,
      pageWidth,
      pageHeight
    );
    if (!rect || rect.height < 8) {
      continue;
    }
    result.push({el: child, rect, style});
  }
  return result;
}

/**
 * Checks whether a list of flow children stack cleanly top-to-bottom without
 * side-by-side horizontal columns overlapping vertically.
 */
function isVerticalStack(blocks: CandidateFlowBlock[]): boolean {
  if (blocks.length < 2) {
    return false;
  }
  const sorted = [...blocks].sort((a, b) => a.rect.y - b.rect.y);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].rect;
    const curr = sorted[i].rect;
    // Allow minor negative-margin overlap (up to 8px), reject true side-by-side
    // columns whose vertical ranges overlap heavily.
    const overlapY = prev.y + prev.height - curr.y;
    if (overlapY > 12) {
      return false;
    }
  }
  return true;
}

/**
 * Discovers top-level vertically stacked flow sections (e.g. header, banner,
 * hero, features, pricing, footer) so the diff engine can align shifted bands.
 */
function discoverFlowSections(
  doc: Document,
  win: Window,
  scrollX: number,
  scrollY: number,
  pageWidth: number,
  pageHeight: number
): {sections: DomSectionNode[]; canSliceBands: boolean} {
  const body = doc.body;
  if (!body) {
    return {sections: [], canSliceBands: false};
  }

  // Descend through single-child app root wrappers (`#root`, `.Layout`, etc.).
  let root: Element = body;
  for (let depth = 0; depth < 4; depth++) {
    const children = getVisibleFlowChildren(
      root,
      win,
      scrollX,
      scrollY,
      pageWidth,
      pageHeight
    );
    if (children.length === 1) {
      root = children[0].el;
    } else {
      break;
    }
  }

  let rawBlocks = getVisibleFlowChildren(
    root,
    win,
    scrollX,
    scrollY,
    pageWidth,
    pageHeight
  );

  // Expand a dominant `<main>` or content wrapper child (e.g. `<header>`,
  // `<main>`, `<footer>`) into its inner vertical sections when those inner
  // sections also form a clean vertical stack.
  const expanded: CandidateFlowBlock[] = [];
  for (const block of rawBlocks) {
    const tag = block.el.tagName.toUpperCase();
    const isDominantWrapper =
      tag === 'MAIN' ||
      (tag === 'DIV' && block.rect.height > pageHeight * 0.55);
    if (isDominantWrapper) {
      let innerRoot = block.el;
      let innerChildren = getVisibleFlowChildren(
        innerRoot,
        win,
        scrollX,
        scrollY,
        pageWidth,
        pageHeight
      );
      for (let d = 0; d < 2 && innerChildren.length === 1; d++) {
        innerRoot = innerChildren[0].el;
        innerChildren = getVisibleFlowChildren(
          innerRoot,
          win,
          scrollX,
          scrollY,
          pageWidth,
          pageHeight
        );
      }
      if (innerChildren.length >= 2 && isVerticalStack(innerChildren)) {
        expanded.push(...innerChildren);
        continue;
      }
    }
    expanded.push(block);
  }
  rawBlocks = expanded;

  const cleanVerticalStack = isVerticalStack(rawBlocks);
  const sorted = [...rawBlocks].sort((a, b) => a.rect.y - b.rect.y);

  const sections: DomSectionNode[] = sorted.map((block, index) => {
    const mediaSigs: string[] = [];
    const mediaEls = block.el.querySelectorAll('img, svg, video');
    for (let i = 0; i < Math.min(mediaEls.length, 20); i++) {
      mediaSigs.push(getMediaSignature(mediaEls[i]));
    }
    return {
      index,
      tag: block.el.tagName.toLowerCase(),
      rect: block.rect,
      textSig: normalizeText(block.el.textContent).slice(0, MAX_TEXT_SIG_CHARS),
      mediaSigs,
      styleSig: buildStyleSignature(block.style),
    };
  });

  // Require at least 2 cleanly stacked sections that cover a reasonable width
  // before enabling canvas band slicing.
  const allReasonablyWide =
    sections.length >= 2 &&
    sections.every((s) => s.rect.width >= pageWidth * 0.5);

  return {
    sections,
    canSliceBands: cleanVerticalStack && allReasonablyWide,
  };
}

function findEnclosingSectionIndex(
  rect: DomRect,
  sections: DomSectionNode[]
): number {
  const centerY = rect.y + rect.height / 2;
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i].rect;
    if (centerY >= s.y - 2 && centerY <= s.y + s.height + 2) {
      return i;
    }
  }
  return -1;
}

/**
 * Extracts sections, containers, leaves, and word rects from a live document.
 * Must be called while the preview iframe is mounted and laid out.
 */
export function extractDomLayoutSnapshot(
  doc: Document,
  pageWidth: number,
  pageHeight: number
): DomLayoutSnapshot {
  const win = doc.defaultView || window;
  const scrollX = win.scrollX || 0;
  const scrollY = win.scrollY || 0;

  const {sections, canSliceBands} = discoverFlowSections(
    doc,
    win,
    scrollX,
    scrollY,
    pageWidth,
    pageHeight
  );

  const containers: DomContainerNode[] = [];
  const containerById = new Map<number, DomContainerNode>();
  const leaves: DomLeafNode[] = [];
  const wordBudget = {remaining: MAX_WORD_TOKENS_PER_PAGE};
  const range = doc.createRange();

  let nextContainerId = 1;
  let nextLeafId = 1;

  function walk(el: Element, ancestorContainerIds: number[]) {
    const {visible, style} = isElementVisible(el, win);
    if (!visible) {
      return;
    }
    const tag = el.tagName.toUpperCase();
    const rect = clampRect(
      el.getBoundingClientRect(),
      scrollX,
      scrollY,
      pageWidth,
      pageHeight
    );
    if (!rect) {
      return;
    }

    // 1. Media leaf (`<img>`, `<svg>`, `<video>`, `<canvas>`).
    if (MEDIA_TAGS.has(tag)) {
      const sectionIndex = findEnclosingSectionIndex(rect, sections);
      const leafId = nextLeafId++;
      const label = normalizeText(
        el.getAttribute('alt') || el.getAttribute('aria-label') || ''
      );
      leaves.push({
        id: leafId,
        kind: 'media',
        tag: tag.toLowerCase(),
        rect,
        text: label,
        mediaSig: getMediaSignature(el),
        styleSig: buildStyleSignature(style),
        words: [],
        containerIds: [...ancestorContainerIds],
        sectionIndex,
      });
      for (const cid of ancestorContainerIds) {
        containerById.get(cid)?.leafIds.push(leafId);
      }
      return;
    }

    // 2. Atomic text leaf.
    if (isAtomicTextLeaf(el)) {
      const sectionIndex = findEnclosingSectionIndex(rect, sections);
      const leafId = nextLeafId++;
      const text = normalizeText(el.textContent);
      const words = extractWordTokens(
        el,
        doc,
        range,
        scrollX,
        scrollY,
        pageWidth,
        pageHeight,
        wordBudget
      );
      leaves.push({
        id: leafId,
        kind: 'text',
        tag: tag.toLowerCase(),
        rect,
        text,
        styleSig: buildStyleSignature(style),
        words,
        containerIds: [...ancestorContainerIds],
        sectionIndex,
      });
      for (const cid of ancestorContainerIds) {
        containerById.get(cid)?.leafIds.push(leafId);
      }
      return;
    }

    // 3. Structural container — track non-trivial containers so all-added or
    // all-removed subtrees can collapse into one clean bounding box.
    let nextAncestors = ancestorContainerIds;
    const isWholePage =
      rect.width >= pageWidth * 0.98 && rect.height >= pageHeight * 0.92;
    if (
      CONTAINER_TAGS.has(tag) &&
      !isWholePage &&
      rect.width >= 24 &&
      rect.height >= 16
    ) {
      const containerId = nextContainerId++;
      const containerNode: DomContainerNode = {
        id: containerId,
        tag: tag.toLowerCase(),
        rect,
        textSig: normalizeText(el.textContent).slice(0, MAX_TEXT_SIG_CHARS),
        leafIds: [],
        sectionIndex: findEnclosingSectionIndex(rect, sections),
      };
      containers.push(containerNode);
      containerById.set(containerId, containerNode);
      nextAncestors = [containerId, ...ancestorContainerIds];
    }

    for (let i = 0; i < el.children.length; i++) {
      walk(el.children[i], nextAncestors);
    }
  }

  if (doc.body) {
    walk(doc.body, []);
  }

  return {
    width: pageWidth,
    height: pageHeight,
    sections,
    containers: containers.filter((c) => c.leafIds.length > 0),
    leaves,
    canSliceBands,
  };
}
