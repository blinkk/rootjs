import {
  PREVIEW_MODE_HEADER,
  SNAPSHOT_MAX_CAPTURE_HEIGHT,
  SNAPSHOT_THUMBNAIL_DIMENSIONS,
  SNAPSHOT_VIEWPORT_DIMENSIONS,
  type SnapshotViewport,
} from '../../../shared/snapshots.js';
import {
  type DomLayoutSnapshot,
  extractDomLayoutSnapshot,
} from './dom-diff-snapshot.js';

export interface CaptureIframeOptions {
  /** Preview URL to load inside an offscreen iframe. */
  url: string;
  /** Target device viewport dimensions. */
  viewport: SnapshotViewport;
  /** Timeout waiting for iframe load in ms. Defaults to 12000. */
  timeoutMs?: number;
  /** When true, also extracts a DOM layout snapshot before rasterizing. */
  extractDom?: boolean;
}

export interface CapturedPageCanvas {
  /** Rendered full-page (capped) canvas owned by the parent document. */
  canvas: HTMLCanvasElement;
  /** Captured image width in pixels. */
  width: number;
  /** Captured image height in pixels. */
  height: number;
  /** Whether the preview response included the `x-root-cms-preview` header matching expectations. */
  hasPreviewModeHeader: boolean;
  /** Extracted DOM layout snapshot when `extractDom` is enabled. */
  domSnapshot?: DomLayoutSnapshot;
}

const DEFAULT_LOAD_TIMEOUT_MS = 12000;
const ASSET_SETTLE_TIMEOUT_MS = 2500;
const STYLESHEET_SETTLE_TIMEOUT_MS = 2000;
const DEV_RELOAD_SETTLE_MS = 260;
const ASSET_FETCH_TIMEOUT_MS = 8000;
const DOM_CAPTURE_TIMEOUT_MS = 20000;
const SVG_DECODE_TIMEOUT_MS = 10000;
const HEADER_CHECK_TIMEOUT_MS = 3000;
const MAX_SCROLL_STEPS = 10;
const MAX_VIDEO_SNAPSHOT_DIM = 1440;

const VALID_XML_LOCAL_NAME_RE = /^[A-Za-z_][A-Za-z0-9._-]*$/;
const INVALID_XML_CHARS_RE =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\v\f\u000E-\u001F\uD800-\uDFFF\uFFFE\uFFFF]/gu;
// Exclude `VIDEO` so `modern-screenshot`'s `cloneVideo()` is never invoked
// (it calls `loadMedia` without a timeout and waits indefinitely on `seeked`
// for unloaded or `currentTime === 0` videos). Visible videos are replaced
// with frame/poster `<img>` or layout placeholders before cloning.
const EXCLUDED_CAPTURE_TAGS = new Set([
  'HEAD',
  'LINK',
  'NOSCRIPT',
  'SCRIPT',
  'VIDEO',
]);

/** Computed CSS properties copied from a `<video>` onto its static replacement. */
const VIDEO_LAYOUT_STYLE_PROPS = [
  'align-self',
  'aspect-ratio',
  'background',
  'border',
  'border-radius',
  'bottom',
  'box-sizing',
  'display',
  'flex',
  'grid-area',
  'height',
  'justify-self',
  'left',
  'margin',
  'max-height',
  'max-width',
  'min-height',
  'min-width',
  'object-fit',
  'object-position',
  'opacity',
  'overflow',
  'padding',
  'position',
  'right',
  'top',
  'transform',
  'visibility',
  'width',
  'z-index',
] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Races `promise` against a timer so a stalled browser operation rejects
 * cleanly instead of hanging indefinitely.
 */
function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(message));
      }
    }, timeoutMs);

    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(value);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          reject(err);
        }
      }
    );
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
 * Waits for `<link rel="stylesheet">` tags and Vite dev-injected CSS modules
 * (`<style data-vite-dev-id>`) to finish applying so snapshots don't capture
 * unstyled HTML (e.g. giant unstyled SVG icons) on first load.
 */
async function waitForStylesheets(doc: Document): Promise<void> {
  const pendingLinks: Promise<unknown>[] = [];
  const links = Array.from(doc.querySelectorAll('link[rel="stylesheet"]'));
  for (const link of links) {
    const linkEl = link as HTMLLinkElement;
    if (!linkEl.sheet) {
      pendingLinks.push(
        new Promise<void>((resolve) => {
          linkEl.addEventListener('load', () => resolve(), {once: true});
          linkEl.addEventListener('error', () => resolve(), {once: true});
        })
      );
    }
  }
  if (pendingLinks.length > 0) {
    await Promise.race([
      Promise.all(pendingLinks),
      sleep(STYLESHEET_SETTLE_TIMEOUT_MS),
    ]);
  }

  // In Vite dev mode (`root dev`), SCSS/CSS imports are injected dynamically by
  // `<script type="module">` after `load`. Wait briefly until Vite styles mount
  // (or until at least one stylesheet is present).
  const hasViteClient = Boolean(
    doc.querySelector('script[src*="/@vite/client"]')
  );
  if (hasViteClient) {
    const deadline = Date.now() + STYLESHEET_SETTLE_TIMEOUT_MS;
    let lastCount = doc.querySelectorAll('style[data-vite-dev-id]').length;
    while (lastCount === 0 && Date.now() < deadline) {
      await sleep(40);
      lastCount = doc.querySelectorAll('style[data-vite-dev-id]').length;
    }
    // Give concurrent Vite CSS modules one brief settle tick after the first
    // style mounts so all module styles are applied before measuring rects.
    if (lastCount > 0) {
      await sleep(80);
    }
  } else if (doc.styleSheets.length === 0) {
    const deadline = Date.now() + 400;
    while (doc.styleSheets.length === 0 && Date.now() < deadline) {
      await sleep(40);
    }
  }
}

/**
 * Waits until the iframe document stops triggering immediate reloads (such as
 * Vite's "optimized dependencies changed. reloading" on cold first load).
 */
async function waitForStableDocument(
  iframe: HTMLIFrameElement,
  timeoutMs: number
): Promise<{doc: Document; win: Window}> {
  const deadline = Date.now() + timeoutMs;

  for (let attempt = 0; attempt < 3; attempt++) {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win || !doc.documentElement) {
      throw new Error(
        'Preview document is inaccessible (cross-origin or empty).'
      );
    }

    const isViteDev = Boolean(
      doc.querySelector('script[src*="/@vite/client"]')
    );
    const settleMs = isViteDev ? DEV_RELOAD_SETTLE_MS : 60;

    let reloaded = false;
    await new Promise<void>((resolve) => {
      let finished = false;
      const done = () => {
        if (!finished) {
          finished = true;
          win.removeEventListener('beforeunload', onBeforeUnload);
          iframe.removeEventListener('load', onReload);
          resolve();
        }
      };

      let timer = window.setTimeout(done, settleMs);

      const onReload = () => {
        reloaded = true;
        window.clearTimeout(timer);
        done();
      };

      const onBeforeUnload = () => {
        reloaded = true;
        window.clearTimeout(timer);
        const remaining = Math.max(500, deadline - Date.now());
        timer = window.setTimeout(done, remaining);
      };

      win.addEventListener('beforeunload', onBeforeUnload, {once: true});
      iframe.addEventListener('load', onReload, {once: true});
    });

    if (!reloaded && iframe.contentDocument === doc) {
      await waitForStylesheets(doc);
      if (iframe.contentDocument === doc) {
        return {doc, win};
      }
    }
  }

  const finalDoc = iframe.contentDocument;
  const finalWin = iframe.contentWindow;
  if (!finalDoc || !finalWin || !finalDoc.documentElement) {
    throw new Error('Preview document is inaccessible after reload.');
  }
  await waitForStylesheets(finalDoc);
  return {doc: finalDoc, win: finalWin};
}

/**
 * Waits for web fonts and images to settle, capped so stalled third-party
 * resources never block capture indefinitely.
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

/**
 * Collects all `<video>` elements in `doc` and any open shadow roots.
 */
function collectVideoElements(doc: Document): HTMLVideoElement[] {
  const videos: HTMLVideoElement[] = [];
  const queue: Array<Document | ShadowRoot> = [doc];
  while (queue.length > 0) {
    const root = queue.shift()!;
    videos.push(...Array.from(root.querySelectorAll('video')));
    for (const el of Array.from(root.querySelectorAll('*'))) {
      if (el.shadowRoot) {
        queue.push(el.shadowRoot);
      }
    }
  }
  return videos;
}

/**
 * Draws the current frame of a loaded `<video>` (`readyState >= 2`) onto a
 * parent-document canvas and encodes it as a PNG data URL. Returns `null` if
 * the video has no decoded frame or is cross-origin tainted.
 */
function captureVideoFrameDataUrl(video: HTMLVideoElement): string | null {
  if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
    return null;
  }
  try {
    const scale = Math.min(
      1,
      MAX_VIDEO_SNAPSHOT_DIM / Math.max(video.videoWidth, video.videoHeight)
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return null;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl && dataUrl !== 'data:,' ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * Copies class names and computed layout styles from a `<video>` onto its
 * static replacement so rules targeting `video` tag selectors preserve box
 * dimensions, positioning, and `object-fit`.
 */
function copyVideoLayoutStyles(
  video: HTMLVideoElement,
  target: HTMLElement,
  computed: CSSStyleDeclaration
) {
  const className = video.getAttribute('class');
  if (className) {
    target.setAttribute('class', className);
  }
  for (const prop of VIDEO_LAYOUT_STYLE_PROPS) {
    const value = computed.getPropertyValue(prop);
    if (value) {
      target.style.setProperty(prop, value);
    }
  }
  if (computed.display === 'inline') {
    target.style.display = 'inline-block';
  }
}

/**
 * Replaces `<video>` elements in the frozen throwaway iframe DOM before
 * `modern-screenshot` runs. This avoids `modern-screenshot`'s `waitUntilLoad()`
 * stalling on unloaded videos and prevents `cloneVideo()` from hanging forever
 * on `seeked` for `HAVE_NOTHING` (`readyState === 0`) or `currentTime === 0`
 * videos, while preserving rendered frames, posters, and layout geometry.
 */
function replaceVideosForCapture(
  doc: Document,
  win: Window,
  captureHeight: number
) {
  const videos = collectVideoElements(doc);
  for (const video of videos) {
    if (!video.parentNode) {
      continue;
    }
    const computed = win.getComputedStyle(video);
    const rect = video.getBoundingClientRect();
    const isVisibleInCapture =
      computed.display !== 'none' &&
      computed.visibility !== 'hidden' &&
      parseFloat(computed.opacity || '1') > 0 &&
      rect.width > 0 &&
      rect.height > 0 &&
      rect.top < captureHeight &&
      rect.bottom > 0;

    let imageSrc: string | null = null;
    if (isVisibleInCapture) {
      imageSrc = captureVideoFrameDataUrl(video);
      if (!imageSrc) {
        const posterAttr = video.getAttribute('poster')?.trim();
        if (posterAttr && video.poster) {
          imageSrc = video.poster;
        }
      }
    }

    if (imageSrc) {
      const img = doc.createElement('img');
      img.src = imageSrc;
      img.alt = '';
      img.loading = 'eager';
      img.decoding = 'sync';
      copyVideoLayoutStyles(video, img, computed);
      video.replaceWith(img);
    } else {
      const placeholder = doc.createElement('div');
      placeholder.setAttribute('data-root-snapshot-video-placeholder', 'true');
      copyVideoLayoutStyles(video, placeholder, computed);
      video.replaceWith(placeholder);
    }
  }
}

/**
 * Filter predicate passed to `modern-screenshot`'s `domToForeignObjectSvg()`.
 * Excludes non-visual tags, `<video>` elements, `<picture><source>` children,
 * and blank/inaccessible nested `<iframe>` elements.
 */
function shouldCaptureNode(node: Node): boolean {
  if (node.nodeType !== 1) {
    return true;
  }
  const el = node as Element;
  const tag = el.tagName?.toUpperCase();
  if (EXCLUDED_CAPTURE_TAGS.has(tag)) {
    return false;
  }
  // Strip `<source>` inside `<picture>` so the cloned `<picture>` uses the
  // Base64-inlined `<img>` (`image.currentSrc`) rather than an external
  // `srcset` URL that is blocked inside isolated SVG images.
  if (
    tag === 'SOURCE' &&
    el.parentElement?.tagName?.toUpperCase() === 'PICTURE'
  ) {
    return false;
  }
  if (tag === 'IFRAME') {
    const frameEl = el as HTMLIFrameElement;
    // Skip `modern-screenshot`'s internal sandbox iframe if encountered.
    if (frameEl.id?.startsWith('__SANDBOX__')) {
      return false;
    }
    // Skip empty/blank nested iframes (`!src && !srcdoc`) to avoid recursively
    // cloning accessible `about:blank` documents on heavy pages.
    const srcAttr = frameEl.getAttribute('src')?.trim() || '';
    const srcdocAttr = frameEl.getAttribute('srcdoc')?.trim() || '';
    if ((!srcAttr || srcAttr === 'about:blank') && !srcdocAttr) {
      return false;
    }
    try {
      return Boolean(frameEl.contentDocument);
    } catch {
      return false;
    }
  }
  return true;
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

    const {doc, win} = await waitForStableDocument(iframe, timeoutMs);

    freezeAnimations(doc);
    await revealPageSections(doc, win, vp.height);
    await waitForStylesheets(doc);
    await waitForAssetsToSettle(doc);
    await nextAnimationFrame(win);

    const docEl = doc.documentElement;
    const captureHeight = Math.max(
      vp.height,
      Math.min(docEl.scrollHeight || vp.height, SNAPSHOT_MAX_CAPTURE_HEIGHT)
    );

    const domSnapshot = options.extractDom
      ? extractDomLayoutSnapshot(doc, vp.width, captureHeight)
      : undefined;

    // Replace `<video>` elements after DOM extraction and before invoking
    // `modern-screenshot` so neither `waitUntilLoad()` nor `cloneVideo()` can
    // hang on lazy/unloaded or `currentTime === 0` videos.
    replaceVideosForCapture(doc, win, captureHeight);

    const captureTimeoutMs = Math.max(DOM_CAPTURE_TIMEOUT_MS, timeoutMs);
    const svg = await withTimeout(
      domToForeignObjectSvg(docEl, {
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
        filter: shouldCaptureNode,
      }),
      captureTimeoutMs,
      `Timed out capturing preview DOM: ${options.url}`
    );

    const canvas = await rasterizeForeignObjectSvgToParentCanvas(
      svg,
      vp.width,
      captureHeight
    );

    const hasPreviewModeHeader = await Promise.race([
      headerPromise,
      sleep(HEADER_CHECK_TIMEOUT_MS).then(() => false),
    ]);
    return {
      canvas,
      width: canvas.width || vp.width,
      height: canvas.height || captureHeight,
      hasPreviewModeHeader,
      domSnapshot,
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
