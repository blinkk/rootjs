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

function createMockCanvas(width: number, height: number): HTMLCanvasElement {
  return {
    width,
    height,
    getContext: () => ({
      fillStyle: '#ffffff',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    }),
  } as unknown as HTMLCanvasElement;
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
          return createMockCanvas(1, 1);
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

  it('normalizes differing canvas heights onto shared dimensions', async () => {
    const left = createMockCanvas(1440, 2400);
    const right = createMockCanvas(1440, 3200);

    const result = await diffCanvases(left, right);
    expect(result.width).toBe(1440);
    expect(result.beforeHeight).toBe(2400);
    expect(result.afterHeight).toBe(3200);
    expect(result.maxHeight).toBe(3200);
    expect(result.leftNormalized.width).toBe(1440);
    expect(result.leftNormalized.height).toBe(3200);
    expect(result.rightNormalized.height).toBe(3200);
  });

  it('caches visual diff results across calls and re-captures when forceRefresh is true', async () => {
    mocks.capturePreviewUrlToCanvas
      .mockResolvedValueOnce({
        canvas: createMockCanvas(1440, 1000),
        width: 1440,
        height: 1000,
        hasPreviewModeHeader: true,
      })
      .mockResolvedValueOnce({
        canvas: createMockCanvas(1440, 1200),
        width: 1440,
        height: 1200,
        hasPreviewModeHeader: false,
      })
      .mockResolvedValueOnce({
        canvas: createMockCanvas(1440, 1000),
        width: 1440,
        height: 1000,
        hasPreviewModeHeader: true,
      })
      .mockResolvedValueOnce({
        canvas: createMockCanvas(1440, 1200),
        width: 1440,
        height: 1200,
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
    expect(first.beforeHeight).toBe(1000);
    expect(first.afterHeight).toBe(1200);
    expect(first.maxHeight).toBe(1200);
    expect(first.previewModeSupported).toBe(false);
    expect(mocks.capturePreviewUrlToCanvas).toHaveBeenCalledTimes(2);

    const cached = await computeVisualDiff({
      leftUrl: '/page?preview=true&mode=published',
      rightUrl: '/page?preview=true',
      viewport: 'desktop',
    });
    expect(cached).toBe(first);
    expect(mocks.capturePreviewUrlToCanvas).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).not.toHaveBeenCalled();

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
