import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  clearVisualDiffCache,
  computeVisualDiff,
  diffCanvases,
} from './visual-diff.js';

const mocks = vi.hoisted(() => ({
  capturePreviewUrlToCanvas: vi.fn(),
  canvasToSnapshotBlob: vi.fn(),
}));

vi.mock('./capture-iframe.js', () => ({
  capturePreviewUrlToCanvas: mocks.capturePreviewUrlToCanvas,
  canvasToSnapshotBlob: mocks.canvasToSnapshotBlob,
}));

interface MockImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * Creates a fake HTMLCanvasElement backed by an RGBA pixel buffer so
 * `diffCanvases` can run scanline alignment and module diffing inside jsdom.
 */
function createPixelCanvas(
  width: number,
  height: number,
  fillRgba: [number, number, number, number] = [255, 255, 255, 255]
): HTMLCanvasElement & {
  pixels: Uint8ClampedArray;
  paintRect: (
    x: number,
    y: number,
    w: number,
    h: number,
    rgba: [number, number, number, number]
  ) => void;
} {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 4] = fillRgba[0];
    pixels[i * 4 + 1] = fillRgba[1];
    pixels[i * 4 + 2] = fillRgba[2];
    pixels[i * 4 + 3] = fillRgba[3];
  }

  const paintRect = (
    x: number,
    y: number,
    w: number,
    h: number,
    rgba: [number, number, number, number]
  ) => {
    for (let py = Math.max(0, y); py < y + h && py < height; py++) {
      for (let px = Math.max(0, x); px < x + w && px < width; px++) {
        const idx = (py * width + px) * 4;
        pixels[idx] = rgba[0];
        pixels[idx + 1] = rgba[1];
        pixels[idx + 2] = rgba[2];
        pixels[idx + 3] = rgba[3];
      }
    }
  };

  const canvas = {
    width,
    height,
    pixels,
    paintRect,
    getContext: () => ({
      fillStyle: '#ffffff',
      fillRect: (x: number, y: number, w: number, h: number) => {
        for (let py = y; py < y + h && py < canvas.height; py++) {
          for (let px = x; px < x + w && px < canvas.width; px++) {
            const idx = (py * canvas.width + px) * 4;
            pixels[idx] = 255;
            pixels[idx + 1] = 255;
            pixels[idx + 2] = 255;
            pixels[idx + 3] = 255;
          }
        }
      },
      drawImage: (src: any, dx: number, dy: number) => {
        if (!src?.pixels) return;
        for (let sy = 0; sy < src.height; sy++) {
          for (let sx = 0; sx < src.width; sx++) {
            const tx = dx + sx;
            const ty = dy + sy;
            if (tx >= canvas.width || ty >= canvas.height) continue;
            const srcIdx = (sy * src.width + sx) * 4;
            const dstIdx = (ty * canvas.width + tx) * 4;
            pixels[dstIdx] = src.pixels[srcIdx];
            pixels[dstIdx + 1] = src.pixels[srcIdx + 1];
            pixels[dstIdx + 2] = src.pixels[srcIdx + 2];
            pixels[dstIdx + 3] = src.pixels[srcIdx + 3];
          }
        }
      },
      getImageData: (
        x: number,
        y: number,
        w: number,
        h: number
      ): MockImageData => {
        const out = new Uint8ClampedArray(w * h * 4);
        for (let row = 0; row < h; row++) {
          for (let col = 0; col < w; col++) {
            const srcIdx = ((y + row) * canvas.width + (x + col)) * 4;
            const dstIdx = (row * w + col) * 4;
            out[dstIdx] = pixels[srcIdx];
            out[dstIdx + 1] = pixels[srcIdx + 1];
            out[dstIdx + 2] = pixels[srcIdx + 2];
            out[dstIdx + 3] = pixels[srcIdx + 3];
          }
        }
        return {data: out, width: w, height: h};
      },
    }),
  };

  return canvas as unknown as HTMLCanvasElement & {
    pixels: Uint8ClampedArray;
    paintRect: typeof paintRect;
  };
}

describe('visual-diff', () => {
  const originalCreateElement = document.createElement.bind(document);
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
    clearVisualDiffCache();
    vi.spyOn(document, 'createElement').mockImplementation(
      (tagName: string) => {
        if (tagName.toLowerCase() === 'canvas') {
          const backing = createPixelCanvas(1, 1);
          let currentW = 1;
          let currentH = 1;
          let currentPixels = backing.pixels;
          const dynamicCanvas: any = {
            get width() {
              return currentW;
            },
            set width(w: number) {
              currentW = w;
              currentPixels = createPixelCanvas(currentW, currentH).pixels;
              dynamicCanvas.pixels = currentPixels;
            },
            get height() {
              return currentH;
            },
            set height(h: number) {
              currentH = h;
              currentPixels = createPixelCanvas(currentW, currentH).pixels;
              dynamicCanvas.pixels = currentPixels;
            },
            pixels: currentPixels,
            getContext: () => {
              const proxy = createPixelCanvas(currentW, currentH);
              proxy.pixels.set(currentPixels);
              const ctx = proxy.getContext('2d')!;
              const origFillRect = ctx.fillRect.bind(ctx);
              const origDrawImage = ctx.drawImage.bind(ctx);
              return {
                ...ctx,
                fillRect: (x: number, y: number, w: number, h: number) => {
                  origFillRect(x, y, w, h);
                  currentPixels.set(proxy.pixels);
                },
                drawImage: (src: any, dx: number, dy: number) => {
                  origDrawImage(src, dx, dy);
                  currentPixels.set(proxy.pixels);
                },
                getImageData: (x: number, y: number, w: number, h: number) => {
                  proxy.pixels.set(currentPixels);
                  return ctx.getImageData(x, y, w, h);
                },
              };
            },
          };
          return dynamicCanvas;
        }
        return originalCreateElement(tagName);
      }
    );
  });

  afterEach(() => {
    clearVisualDiffCache();
    vi.restoreAllMocks();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('ignores vertically shifted modules below a taller edited module and highlights only the changed module', async () => {
    const left = createPixelCanvas(40, 80, [255, 255, 255, 255]);
    const right = createPixelCanvas(40, 92, [255, 255, 255, 255]);

    // Module 1 (Hero): grows from 20px tall to 32px tall (+12px vertical shift!).
    left.paintRect(4, 4, 32, 16, [37, 99, 235, 255]);
    right.paintRect(4, 4, 32, 28, [220, 38, 38, 255]);

    // Module 2 (Features) & Module 3 (Footer): identical patterned content,
    // shifted down by +12px in `right`.
    for (let row = 0; row < 16; row++) {
      const color: [number, number, number, number] = [
        20 + row * 10,
        140,
        60 + row * 5,
        255,
      ];
      left.paintRect(6, 30 + row, 28, 1, color);
      right.paintRect(6, 42 + row, 28, 1, color);
    }
    for (let row = 0; row < 10; row++) {
      const color: [number, number, number, number] = [
        40,
        50 + row * 12,
        180 - row * 8,
        255,
      ];
      left.paintRect(2, 56 + row, 36, 1, color);
      right.paintRect(2, 68 + row, 36, 1, color);
    }

    const leftModules = [
      {label: 'Hero', x: 0, y: 0, width: 40, height: 24},
      {label: 'Features', x: 0, y: 28, width: 40, height: 22},
      {label: 'Footer', x: 0, y: 54, width: 40, height: 16},
    ];
    const rightModules = [
      {label: 'Hero', x: 0, y: 0, width: 40, height: 36},
      {label: 'Features', x: 0, y: 40, width: 40, height: 22},
      {label: 'Footer', x: 0, y: 66, width: 40, height: 16},
    ];

    const result = await diffCanvases(left, right, {
      leftModules,
      rightModules,
    });

    expect(result.maxHeight).toBe(92);
    expect(result.regions).toHaveLength(1);
    expect(result.regions[0].label).toBe('Hero');
    expect(result.regions[0].kind).toBe('modified');
    expect(result.regions[0].box).toEqual({x: 0, y: 0, width: 40, height: 36});
  });

  it('returns zero regions and zero changed pixels for identical canvases', async () => {
    const left = createPixelCanvas(16, 16, [255, 255, 255, 255]);
    const right = createPixelCanvas(16, 16, [255, 255, 255, 255]);
    left.paintRect(2, 2, 12, 8, [80, 100, 120, 255]);
    right.paintRect(2, 2, 12, 8, [80, 100, 120, 255]);

    const result = await diffCanvases(left, right);
    expect(result.regions).toEqual([]);
    expect(result.changedPixels).toBe(0);
    expect(result.changedPercent).toBe(0);
  });

  it('caches visual diff results across calls and re-captures when forceRefresh is true', async () => {
    const makePair = (rightColor: [number, number, number, number]) => {
      const left = createPixelCanvas(8, 8, [255, 255, 255, 255]);
      const right = createPixelCanvas(8, 8, [255, 255, 255, 255]);
      right.paintRect(1, 1, 6, 6, rightColor);
      return {left, right};
    };

    const firstPair = makePair([20, 20, 20, 255]);
    const secondPair = makePair([200, 30, 30, 255]);

    mocks.capturePreviewUrlToCanvas
      .mockResolvedValueOnce({
        canvas: firstPair.left,
        width: 8,
        height: 8,
        modules: [],
        hasPreviewModeHeader: true,
      })
      .mockResolvedValueOnce({
        canvas: firstPair.right,
        width: 8,
        height: 8,
        modules: [{label: 'Promo', x: 0, y: 0, width: 8, height: 8}],
        hasPreviewModeHeader: false,
      })
      .mockResolvedValueOnce({
        canvas: secondPair.left,
        width: 8,
        height: 8,
        modules: [],
        hasPreviewModeHeader: true,
      })
      .mockResolvedValueOnce({
        canvas: secondPair.right,
        width: 8,
        height: 8,
        modules: [{label: 'Promo', x: 0, y: 0, width: 8, height: 8}],
        hasPreviewModeHeader: true,
      });
    mocks.canvasToSnapshotBlob.mockImplementation(
      async () => new Blob(['img'], {type: 'image/webp'})
    );

    let urlSeq = 0;
    const createObjectURL = vi.fn(() => `blob:mock-${++urlSeq}`);
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    const first = await computeVisualDiff({
      leftUrl: '/page?preview=true&mode=published',
      rightUrl: '/page?preview=true',
      viewport: 'desktop',
    });

    expect(first.beforeUrl).toBe('blob:mock-1');
    expect(first.afterUrl).toBe('blob:mock-2');
    expect(first.regions).toHaveLength(1);
    expect(first.regions[0].label).toBe('Promo');
    expect(first.previewModeSupported).toBe(false);
    expect(mocks.capturePreviewUrlToCanvas).toHaveBeenCalledTimes(2);

    // Second call with identical URLs and viewport hits cache without re-capturing.
    const cached = await computeVisualDiff({
      leftUrl: '/page?preview=true&mode=published',
      rightUrl: '/page?preview=true',
      viewport: 'desktop',
    });
    expect(cached).toBe(first);
    expect(mocks.capturePreviewUrlToCanvas).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    // Force-refresh re-captures and revokes the replaced entry's object URLs.
    const refreshed = await computeVisualDiff({
      leftUrl: '/page?preview=true&mode=published',
      rightUrl: '/page?preview=true',
      viewport: 'desktop',
      forceRefresh: true,
    });
    expect(refreshed.beforeUrl).toBe('blob:mock-3');
    expect(refreshed.afterUrl).toBe('blob:mock-4');
    expect(refreshed.previewModeSupported).toBe(true);
    expect(mocks.capturePreviewUrlToCanvas).toHaveBeenCalledTimes(4);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-2');
  });
});
