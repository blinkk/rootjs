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

export interface CapturedPageCanvas {
  /** Rendered full-page (capped) canvas. */
  canvas: HTMLCanvasElement;
  /** Captured image width in pixels. */
  width: number;
  /** Captured image height in pixels. */
  height: number;
  /** Whether the preview response included the `x-root-cms-preview` header matching expectations. */
  hasPreviewModeHeader: boolean;
}

const DEFAULT_LOAD_TIMEOUT_MS = 12000;
const ASSET_SETTLE_TIMEOUT_MS = 2000;
const MAX_SCROLL_STEPS = 10;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function nextAnimationFrame(win: Window): Promise<void> {
  return new Promise((resolve) => {
    const raf = win.requestAnimationFrame || window.requestAnimationFrame;
    if (typeof raf === 'function') {
      raf(() => resolve());
    } else {
      window.setTimeout(resolve, 16);
    }
  });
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
 * Injects CSS into the preview document to pause animations and hide text
 * carets so snapshots are deterministic.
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
    'animation-delay: 0s !important; ' +
    'animation-duration: 0s !important; ' +
    'animation-play-state: paused !important; ' +
    'transition-duration: 0s !important; ' +
    'transition-delay: 0s !important; ' +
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

/**
 * Loads `options.url` in an offscreen viewport-sized iframe and rasterizes the
 * page into a `<canvas>` using `modern-screenshot`.
 */
export async function capturePreviewUrlToCanvas(
  options: CaptureIframeOptions
): Promise<CapturedPageCanvas> {
  const {domToCanvas} = await import('modern-screenshot');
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
          reject(new Error(`Timed out loading preview: ${options.url}`));
        }
      }, timeoutMs);

      iframe.addEventListener(
        'load',
        () => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve();
          }
        },
        {once: true}
      );
      iframe.addEventListener(
        'error',
        () => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            reject(new Error(`Failed to load preview: ${options.url}`));
          }
        },
        {once: true}
      );

      document.body.appendChild(wrapper);
      iframe.src = options.url;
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

    const canvas = await domToCanvas(docEl, {
      width: vp.width,
      height: captureHeight,
      scale: 1,
      filter: (node) => {
        if (
          node.nodeType === 1 &&
          (node as Element).tagName?.toUpperCase() === 'IFRAME'
        ) {
          try {
            return Boolean((node as HTMLIFrameElement).contentDocument);
          } catch {
            return false;
          }
        }
        return true;
      },
    });

    const hasPreviewModeHeader = await headerPromise;
    return {
      canvas,
      width: canvas.width || vp.width,
      height: canvas.height || captureHeight,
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
