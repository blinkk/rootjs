import {
  PREVIEW_MODE_HEADER,
  SNAPSHOT_MAX_CAPTURE_HEIGHT,
  SNAPSHOT_THUMBNAIL_DIMENSIONS,
  SNAPSHOT_VIEWPORT_DIMENSIONS,
  type SnapshotViewport,
} from '../../../shared/snapshots.js';

export interface CaptureIframeOptions {
  /** Preview URL to load inside an offscreen iframe. */
  url: string;
  /** Target device viewport dimensions. */
  viewport: SnapshotViewport;
  /** Timeout waiting for iframe load in ms. Defaults to 12000. */
  timeoutMs?: number;
}

export interface CapturedDomModule {
  /** Human-readable module/section label inferred from headings or landmarks. */
  label: string;
  /** Left offset in captured canvas pixels. */
  x: number;
  /** Top offset in captured canvas pixels. */
  y: number;
  /** Width in captured canvas pixels. */
  width: number;
  /** Height in captured canvas pixels. */
  height: number;
}

export interface CapturedPageCanvas {
  /** Rendered full-page (capped) canvas owned by the parent document. */
  canvas: HTMLCanvasElement;
  /** Captured image width in pixels. */
  width: number;
  /** Captured image height in pixels. */
  height: number;
  /** Top-level visual DOM modules/sections extracted before iframe teardown. */
  modules: CapturedDomModule[];
  /** Whether the preview response included the `x-root-cms-preview` header matching expectations. */
  hasPreviewModeHeader: boolean;
}

const DEFAULT_LOAD_TIMEOUT_MS = 12000;
const ASSET_SETTLE_TIMEOUT_MS = 2000;
const ASSET_FETCH_TIMEOUT_MS = 8000;
const SVG_DECODE_TIMEOUT_MS = 10000;
const MAX_SCROLL_STEPS = 10;

const VALID_XML_LOCAL_NAME_RE = /^[A-Za-z_][A-Za-z0-9._-]*$/;
const INVALID_XML_CHARS_RE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\v\f\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu;
const EXCLUDED_CAPTURE_TAGS = new Set(['HEAD', 'LINK', 'NOSCRIPT', 'SCRIPT']);
const IGNORED_MODULE_TAGS = new Set([
  'BR',
  'LINK',
  'META',
  'NOSCRIPT',
  'SCRIPT',
  'STYLE',
  'TEMPLATE',
  'WBR',
]);
const LEAF_CONTENT_TAGS = new Set([
  'A',
  'BLOCKQUOTE',
  'BUTTON',
  'CODE',
  'FIGURE',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'IMG',
  'OL',
  'P',
  'PICTURE',
  'PRE',
  'SPAN',
  'SVG',
  'TABLE',
  'UL',
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function nextAnimationFrame(win: Window): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    // Fall back to a timer if the browser throttles rAF inside an offscreen iframe.
    const fallback = window.setTimeout(finish, 32);
    const raf = win.requestAnimationFrame || window.requestAnimationFrame;
    if (typeof raf === 'function') {
      raf(() => {
        window.clearTimeout(fallback);
        finish();
      });
    }
  });
}

/**
 * Checks whether an HTML/SVG attribute name is safe for strict XML
 * serialization inside `image/svg+xml`.
 */
function isValidXmlAttributeName(name: string): boolean {
  if (!name.includes(':')) {
    return VALID_XML_LOCAL_NAME_RE.test(name);
  }
  const parts = name.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [prefix, local] = parts;
  if (!VALID_XML_LOCAL_NAME_RE.test(local)) {
    return false;
  }
  return prefix === 'xmlns' || prefix === 'xml' || prefix === 'xlink';
}

/**
 * Strips attributes with names or undeclared namespace prefixes that are valid
 * in HTML5 (`text/html`) but fatal in XML (`image/svg+xml`).
 */
function sanitizeClonedNodeForXml(node: Node) {
  if (node.nodeType !== 1) {
    return;
  }
  const el = node as Element;
  if (typeof el.getAttributeNames !== 'function') {
    return;
  }
  for (const attrName of el.getAttributeNames()) {
    if (!isValidXmlAttributeName(attrName)) {
      el.removeAttribute(attrName);
    }
  }
}

/**
 * Checks whether the preview endpoint stamps `x-root-cms-preview` on responses.
 * Non-fatal: returns `false` on network or CORS errors.
 */
async function checkPreviewModeHeader(url: string): Promise<boolean> {
  try {
    let res = await fetch(url, {
      method: 'HEAD',
      credentials: 'same-origin',
    });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, {
        method: 'GET',
        credentials: 'same-origin',
      });
      // Cancel body download when falling back to GET.
      res.body?.cancel().catch(() => {});
    }
    return Boolean(res.headers.get(PREVIEW_MODE_HEADER));
  } catch {
    return false;
  }
}

/**
 * Injects CSS into the preview document to disable animations/transitions and
 * hide text carets so snapshots render resting states deterministically.
 */
function freezeAnimations(doc: Document) {
  const existing = doc.querySelector('style[data-root-snapshot-freeze]');
  if (existing) {
    return;
  }
  const style = doc.createElement('style');
  style.setAttribute('data-root-snapshot-freeze', 'true');
  style.textContent =
    '*, *::before, *::after { ' +
    'animation: none !important; ' +
    'transition: none !important; ' +
    'caret-color: transparent !important; ' +
    '}';
  (doc.head || doc.documentElement).appendChild(style);
}

/**
 * Forces lazy images to eager loading and scrolls through the page so
 * `IntersectionObserver`-gated sections and images trigger before capture.
 */
async function revealPageSections(
  doc: Document,
  win: Window,
  viewportHeight: number
) {
  const lazyImages = doc.querySelectorAll('img[loading="lazy"]');
  lazyImages.forEach((img) => {
    img.setAttribute('loading', 'eager');
  });

  const scrollHeight = Math.min(
    doc.documentElement.scrollHeight || viewportHeight,
    SNAPSHOT_MAX_CAPTURE_HEIGHT
  );
  const stepSize = Math.max(
    viewportHeight,
    Math.ceil(scrollHeight / MAX_SCROLL_STEPS)
  );
  for (let y = stepSize; y < scrollHeight; y += stepSize) {
    win.scrollTo(0, y);
    await nextAnimationFrame(win);
    await sleep(25);
  }
  win.scrollTo(0, 0);
  await nextAnimationFrame(win);
}

/**
 * Waits for web fonts and images to settle, capped at 2 seconds so stalled
 * third-party resources never block capture indefinitely.
 */
async function waitForAssetsToSettle(doc: Document) {
  const tasks: Promise<unknown>[] = [];
  if (doc.fonts?.ready) {
    tasks.push(doc.fonts.ready.catch(() => {}));
  }
  const images = Array.from(doc.querySelectorAll('img'));
  for (const img of images) {
    if (!img.complete) {
      tasks.push(
        new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), {once: true});
          img.addEventListener('error', () => resolve(), {once: true});
        })
      );
    } else if (typeof img.decode === 'function') {
      tasks.push(img.decode().catch(() => {}));
    }
  }
  if (tasks.length === 0) {
    return;
  }
  await Promise.race([Promise.all(tasks), sleep(ASSET_SETTLE_TIMEOUT_MS)]);
}

function truncateLabel(raw: string, maxLen = 48): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) {
    return cleaned;
  }
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function inferModuleLabel(el: Element, index: number): string {
  const tag = el.tagName.toUpperCase();
  if (
    tag === 'HEADER' ||
    tag === 'ROOT-HEADER' ||
    el.getAttribute('role') === 'banner'
  ) {
    return 'Header';
  }
  if (tag === 'FOOTER' || el.getAttribute('role') === 'contentinfo') {
    return 'Footer';
  }
  if (tag === 'NAV' || el.getAttribute('role') === 'navigation') {
    const navLabel = el.getAttribute('aria-label');
    return navLabel ? truncateLabel(navLabel) : 'Navigation';
  }
  if (el.getAttribute('role') === 'separator' || tag === 'HR') {
    return 'Divider';
  }
  const heading = el.querySelector('h1, h2, h3, h4');
  const headingText =
    (heading as HTMLElement | null)?.innerText || heading?.textContent;
  if (headingText) {
    const text = truncateLabel(headingText);
    if (text) {
      return text;
    }
  }
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel?.trim()) {
    return truncateLabel(ariaLabel);
  }
  if (el.id) {
    return truncateLabel(`#${el.id}`);
  }
  return `Section ${index + 1}`;
}

interface ElementWithBox {
  el: Element;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Extracts top-level visual page modules/sections and their page-coordinate
 * bounding boxes so visual diffs can highlight meaningful modules rather than
 * raw pixel noise.
 */
function extractPageModules(
  doc: Document,
  win: Window,
  viewportWidth: number,
  viewportHeight: number,
  captureHeight: number
): CapturedDomModule[] {
  if (!doc.body) {
    return [];
  }
  const scrollX = win.scrollX || 0;
  const scrollY = win.scrollY || 0;

  const measureElement = (el: Element): ElementWithBox | null => {
    const rect = el.getBoundingClientRect();
    const rawLeft = rect.left + scrollX;
    const rawTop = rect.top + scrollY;
    const left = Math.max(0, Math.round(rawLeft));
    const top = Math.max(0, Math.round(rawTop));
    const right = Math.min(viewportWidth, Math.round(rawLeft + rect.width));
    const bottom = Math.min(captureHeight, Math.round(rawTop + rect.height));
    const width = right - left;
    const height = bottom - top;
    if (width < 16 || height < 6) {
      return null;
    }
    return {el, x: left, y: top, width, height};
  };

  const getVisibleChildren = (parent: Element): ElementWithBox[] => {
    const out: ElementWithBox[] = [];
    for (const child of Array.from(parent.children)) {
      const tag = child.tagName.toUpperCase();
      if (IGNORED_MODULE_TAGS.has(tag)) {
        continue;
      }
      const style = win.getComputedStyle(child);
      if (
        style.display === 'none' ||
        style.visibility === 'hidden' ||
        Number.parseFloat(style.opacity || '1') === 0
      ) {
        continue;
      }
      if (style.display === 'contents') {
        out.push(...getVisibleChildren(child));
        continue;
      }
      if (style.position === 'fixed') {
        const isLandmark =
          tag === 'HEADER' ||
          tag === 'ROOT-HEADER' ||
          tag === 'NAV' ||
          child.getAttribute('role') === 'banner';
        if (!isLandmark) {
          const rect = child.getBoundingClientRect();
          if (
            style.pointerEvents === 'none' ||
            rect.height >= viewportHeight * 0.6
          ) {
            continue;
          }
        }
      }
      const measured = measureElement(child);
      if (measured) {
        out.push(measured);
      }
    }
    return out;
  };

  const collected: ElementWithBox[] = [];

  const visit = (item: ElementWithBox, depth: number) => {
    const tag = item.el.tagName.toUpperCase();
    const role = item.el.getAttribute('role');
    const children = depth < 6 ? getVisibleChildren(item.el) : [];

    if (children.length > 0) {
      const isMainOrBody = tag === 'BODY' || tag === 'MAIN' || role === 'main';
      const isSingleWrapper =
        children.length === 1 &&
        (depth <= 1 || tag === 'ROOT-NODE') &&
        children[0].height >= item.height * 0.85;
      const isStackedSectionGroup =
        tag === 'SECTION' &&
        children.length >= 2 &&
        item.height > 900 &&
        children.every(
          (c) => !LEAF_CONTENT_TAGS.has(c.el.tagName.toUpperCase())
        ) &&
        children.every(
          (c, idx) =>
            idx === 0 ||
            c.y >= children[idx - 1].y + children[idx - 1].height - 16
        );

      if (isMainOrBody || isSingleWrapper || isStackedSectionGroup) {
        for (const child of children) {
          visit(child, depth + 1);
        }
        return;
      }
    }

    collected.push(item);
  };

  const bodyChildren = getVisibleChildren(doc.body);
  if (
    bodyChildren.length === 1 &&
    bodyChildren[0].height >= Math.min(captureHeight, viewportHeight) * 0.5
  ) {
    for (const child of getVisibleChildren(bodyChildren[0].el)) {
      visit(child, 1);
    }
  } else {
    for (const child of bodyChildren) {
      visit(child, 1);
    }
  }

  return collected.map((item, idx) => ({
    label: inferModuleLabel(item.el, idx),
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
  }));
}

/**
 * Serializes a `<svg><foreignObject>` tree to a `data:image/svg+xml` URL and
 * rasterizes it onto a `<canvas>` owned by the **parent** `document`.
 *
 * Creating the `<img>` and `<canvas>` in the parent `document` (rather than
 * `iframe.contentDocument`, as `modern-screenshot`'s `domToCanvas` does) is
 * critical: removing the offscreen `<iframe>` destroys the iframe's execution
 * context and wipes any GPU-backed `<canvas>` owned by `iframe.contentDocument`.
 */
async function rasterizeForeignObjectSvgToParentCanvas(
  svg: SVGElement,
  width: number,
  height: number
): Promise<HTMLCanvasElement> {
  if (!svg.getAttribute('xmlns:xlink')) {
    svg.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  }
  const serialized = new XMLSerializer()
    .serializeToString(svg)
    .replace(INVALID_XML_CHARS_RE, '');
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    serialized
  )}`;

  const img = new window.Image();
  img.decoding = 'sync';
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out decoding captured preview SVG.'));
      }
    }, SVG_DECODE_TIMEOUT_MS);

    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve();
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        let detail = '';
        try {
          const parsed = new DOMParser().parseFromString(
            serialized,
            'image/svg+xml'
          );
          const parserErr = parsed
            .querySelector('parsererror')
            ?.textContent?.trim();
          if (parserErr) {
            detail = `: ${parserErr.slice(0, 200)}`;
          }
        } catch {
          // Ignore secondary diagnostic parse failures.
        }
        reject(new Error(`Failed to decode captured preview SVG${detail}`));
      }
    };
    img.src = svgDataUrl;
  });

  if (typeof img.decode === 'function') {
    await img.decode().catch(() => {});
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2d context for snapshot canvas');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

/**
 * Loads `options.url` in an offscreen viewport-sized iframe and rasterizes the
 * page into a parent-document `<canvas>` using `modern-screenshot`.
 */
export async function capturePreviewUrlToCanvas(
  options: CaptureIframeOptions
): Promise<CapturedPageCanvas> {
  const {domToForeignObjectSvg} = await import('modern-screenshot');
  const vp = SNAPSHOT_VIEWPORT_DIMENSIONS[options.viewport];
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;

  const headerPromise = checkPreviewModeHeader(options.url);

  const wrapper = document.createElement('div');
  wrapper.setAttribute('data-root-snapshot-wrapper', 'true');
  wrapper.style.cssText =
    'position: fixed; left: -10000px; top: 0; ' +
    `width: ${vp.width}px; height: ${vp.height}px; ` +
    'overflow: hidden; opacity: 0; pointer-events: none; z-index: -1;';

  const iframe = document.createElement('iframe');
  iframe.style.cssText = `width: ${vp.width}px; height: ${vp.height}px; border: 0;`;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.tabIndex = -1;

  wrapper.appendChild(iframe);

  try {
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          iframe.removeEventListener('load', onLoad);
          reject(new Error(`Timed out loading preview: ${options.url}`));
        }
      }, timeoutMs);

      const onLoad = () => {
        try {
          if (iframe.contentWindow?.location?.href === 'about:blank') {
            return;
          }
        } catch {
          // Cross-origin frame finished loading; let the caller handle it.
        }
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          iframe.removeEventListener('load', onLoad);
          resolve();
        }
      };
      iframe.addEventListener('load', onLoad);
      iframe.addEventListener(
        'error',
        () => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            iframe.removeEventListener('load', onLoad);
            reject(new Error(`Failed to load preview: ${options.url}`));
          }
        },
        {once: true}
      );

      iframe.src = options.url;
      document.body.appendChild(wrapper);
    });

    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win || !doc.documentElement) {
      throw new Error(
        `Preview document is inaccessible (cross-origin or empty): ${options.url}`
      );
    }

    freezeAnimations(doc);
    await revealPageSections(doc, win, vp.height);
    await waitForAssetsToSettle(doc);

    const docEl = doc.documentElement;
    const captureHeight = Math.max(
      vp.height,
      Math.min(docEl.scrollHeight || vp.height, SNAPSHOT_MAX_CAPTURE_HEIGHT)
    );
    const modules = extractPageModules(
      doc,
      win,
      vp.width,
      vp.height,
      captureHeight
    );

    const svg = await domToForeignObjectSvg(docEl, {
      width: vp.width,
      height: captureHeight,
      scale: 1,
      timeout: ASSET_FETCH_TIMEOUT_MS,
      // Revalidate asset fetches so cross-origin CDN images previously loaded
      // via non-CORS `<img>` tags receive CORS headers instead of reusing an
      // opaque cache entry under modern-screenshot's default `force-cache`.
      fetch: {
        requestInit: {
          cache: 'no-cache',
        },
      },
      style: {
        width: `${vp.width}px`,
        height: `${captureHeight}px`,
        inlineSize: `${vp.width}px`,
        blockSize: `${captureHeight}px`,
        overflow: 'visible',
      },
      onCloneEachNode: sanitizeClonedNodeForXml,
      filter: (node) => {
        if (node.nodeType === 1) {
          const el = node as Element;
          const tag = el.tagName?.toUpperCase();
          if (EXCLUDED_CAPTURE_TAGS.has(tag)) {
            return false;
          }
          // Strip `<source>` inside `<picture>` so the cloned `<picture>` uses
          // the Base64-inlined `<img>` (`image.currentSrc`) rather than an
          // external `srcset` URL that is blocked inside isolated SVG images.
          if (
            tag === 'SOURCE' &&
            el.parentElement?.tagName?.toUpperCase() === 'PICTURE'
          ) {
            return false;
          }
          if (tag === 'IFRAME') {
            try {
              return Boolean((el as HTMLIFrameElement).contentDocument);
            } catch {
              return false;
            }
          }
        }
        return true;
      },
    });

    const canvas = await rasterizeForeignObjectSvgToParentCanvas(
      svg,
      vp.width,
      captureHeight
    );

    const hasPreviewModeHeader = await headerPromise;
    return {
      canvas,
      width: canvas.width || vp.width,
      height: canvas.height || captureHeight,
      modules,
      hasPreviewModeHeader,
    };
  } finally {
    wrapper.remove();
  }
}

function canvasToBlobWithType(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Encodes a captured canvas as WebP (with PNG fallback if WebP encoding is not
 * supported by the browser).
 */
export async function canvasToSnapshotBlob(
  canvas: HTMLCanvasElement,
  quality = 0.82
): Promise<Blob> {
  const webp = await canvasToBlobWithType(canvas, 'image/webp', quality);
  if (webp && webp.type === 'image/webp') {
    return webp;
  }
  const png = await canvasToBlobWithType(canvas, 'image/png');
  if (png) {
    return png;
  }
  if (webp) {
    return webp;
  }
  throw new Error('Failed to encode snapshot canvas to Blob');
}

/**
 * Crops the top portion of `sourceCanvas` from `(0, 0)` and scales it to the
 * 320x220 Version History thumbnail size.
 */
export async function createThumbnailCanvas(
  sourceCanvas: HTMLCanvasElement
): Promise<HTMLCanvasElement> {
  const {width, height} = SNAPSHOT_THUMBNAIL_DIMENSIONS;
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = width;
  thumbCanvas.height = height;

  const ctx = thumbCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2d context for thumbnail canvas');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const sourceWidth = Math.max(1, sourceCanvas.width);
  const targetSourceHeight = Math.round(sourceWidth * (height / width));
  const sourceHeight = Math.max(
    1,
    Math.min(sourceCanvas.height, targetSourceHeight)
  );
  const destHeight = Math.min(
    height,
    Math.round((sourceHeight / sourceWidth) * width)
  );

  if (sourceCanvas.width > 0 && sourceCanvas.height > 0) {
    ctx.drawImage(
      sourceCanvas,
      0,
      0,
      sourceWidth,
      sourceHeight,
      0,
      0,
      width,
      destHeight
    );
  }
  return thumbCanvas;
}
