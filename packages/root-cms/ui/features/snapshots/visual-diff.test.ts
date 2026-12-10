import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {computeVisualDiff, diffCanvases} from './visual-diff.js';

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
 * `diffCanvases` can run real `pixelmatch` comparisons inside jsdom.
 */
function createPixelCanvas(
  width: number,
  height: number,
  fillRgba: [number, number, number, number] = [255, 255, 255, 255]
): HTMLCanvasElement & {pixels: Uint8ClampedArray} {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    pixels[i * 4] = fillRgba[0];
    pixels[i * 4 + 1] = fillRgba[1];
    pixels[i * 4 + 2] = fillRgba[2];
    pixels[i * 4 + 3] = fillRgba[3];
  }

  const canvas = {
    width,
    height,
    pixels,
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
      createImageData: (w: number, h: number): MockImageData => ({
        data: new Uint8ClampedArray(w * h * 4),
        width: w,
        height: h,
      }),
      putImageData: (img: MockImageData) => {
        pixels.set(img.data.subarray(0, pixels.length));
      },
    }),
  };

  return canvas as unknown as HTMLCanvasElement & {pixels: Uint8ClampedArray};
}

describe('visual-diff', () => {
  const originalCreateElement = document.createElement.bind(document);
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    vi.clearAllMocks();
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
              const origPutImageData = ctx.putImageData.bind(ctx);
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
                putImageData: (img: any, dx: number, dy: number) => {
                  origPutImageData(img, dx, dy);
                  currentPixels.set(proxy.pixels);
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
    vi.restoreAllMocks();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('normalizes differing heights and computes changed pixels and rounded percentage', async () => {
    const left = createPixelCanvas(10, 4, [255, 255, 255, 255]);
    const right = createPixelCanvas(10, 6, [255, 255, 255, 255]);
    // Paint a single contrasting pixel at (0, 5) in the taller right canvas.
    const idx = (5 * 10 + 0) * 4;
    right.pixels[idx] = 0;
    right.pixels[idx + 1] = 0;
    right.pixels[idx + 2] = 0;

    const result = await diffCanvases(left, right);
    expect(result.width).toBe(10);
    expect(result.beforeHeight).toBe(4);
    expect(result.afterHeight).toBe(6);
    expect(result.maxHeight).toBe(6);
    expect(result.leftNormalized.height).toBe(6);
    expect(result.rightNormalized.height).toBe(6);
    expect(result.diffCanvas.height).toBe(6);
    expect(result.changedPixels).toBe(1);
    // 1 / 60 * 100 = 1.6666... -> 1.67
    expect(result.changedPercent).toBe(1.67);
  });

  it('returns zero changed pixels for identical canvases', async () => {
    const left = createPixelCanvas(8, 8, [120, 140, 160, 255]);
    const right = createPixelCanvas(8, 8, [120, 140, 160, 255]);

    const result = await diffCanvases(left, right);
    expect(result.changedPixels).toBe(0);
    expect(result.changedPercent).toBe(0);
  });

  it('computes visual diff object URLs and revokes all 3 on dispose()', async () => {
    const left = createPixelCanvas(4, 4, [255, 255, 255, 255]);
    const right = createPixelCanvas(4, 4, [0, 0, 0, 255]);

    mocks.capturePreviewUrlToCanvas
      .mockResolvedValueOnce({
        canvas: left,
        width: 4,
        height: 4,
        hasPreviewModeHeader: true,
      })
      .mockResolvedValueOnce({
        canvas: right,
        width: 4,
        height: 4,
        hasPreviewModeHeader: false,
      });
    mocks.canvasToSnapshotBlob.mockImplementation(
      async () => new Blob(['img'], {type: 'image/webp'})
    );

    let urlSeq = 0;
    const createObjectURL = vi.fn(() => `blob:mock-${++urlSeq}`);
    const revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    const diff = await computeVisualDiff({
      leftUrl: '/page?preview=true&mode=published',
      rightUrl: '/page?preview=true',
      viewport: 'desktop',
    });

    expect(diff.beforeUrl).toBe('blob:mock-1');
    expect(diff.afterUrl).toBe('blob:mock-2');
    expect(diff.diffUrl).toBe('blob:mock-3');
    expect(diff.changedPixels).toBe(16);
    expect(diff.changedPercent).toBe(100);
    expect(diff.previewModeSupported).toBe(false);

    diff.dispose();
    diff.dispose();
    expect(revokeObjectURL).toHaveBeenCalledTimes(3);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-1');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-2');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-3');
  });
});
