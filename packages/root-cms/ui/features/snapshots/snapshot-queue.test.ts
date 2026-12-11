import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {enqueuePublishSnapshots} from './snapshot-queue.js';

const mocks = vi.hoisted(() => ({
  capturePreviewUrlToCanvas: vi.fn(),
  canvasToSnapshotBlob: vi.fn(),
  createThumbnailCanvas: vi.fn(),
  cmsSaveVersionSnapshots: vi.fn(),
}));

vi.mock('./capture-iframe.js', () => ({
  capturePreviewUrlToCanvas: mocks.capturePreviewUrlToCanvas,
  canvasToSnapshotBlob: mocks.canvasToSnapshotBlob,
  createThumbnailCanvas: mocks.createThumbnailCanvas,
}));

vi.mock('../documents/doc.js', () => ({
  cmsSaveVersionSnapshots: mocks.cmsSaveVersionSnapshots,
}));

describe('snapshot-queue', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    window.__ROOT_CTX = {
      rootConfig: {
        projectId: 'test-project',
        projectName: 'Test Project',
        minimalBranding: false,
        domain: 'https://example.com',
        base: '/',
        gci: false,
        i18n: {
          defaultLocale: 'en-US',
        },
        server: {
          trailingSlash: false,
        },
      },
      collections: {
        Pages: {
          id: 'Pages',
          url: '/[slug]',
        },
        Disabled: {
          id: 'Disabled',
          url: '/[slug]',
          preview: {
            snapshots: false,
          },
        },
      },
      snapshotsEnabled: true,
    } as any;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('does nothing when snapshotsEnabled is false or no entries are eligible', async () => {
    window.__ROOT_CTX.snapshotsEnabled = false;
    enqueuePublishSnapshots([{docId: 'Pages/home', versionId: 'v1'}]);

    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.capturePreviewUrlToCanvas).not.toHaveBeenCalled();
    expect(mocks.cmsSaveVersionSnapshots).not.toHaveBeenCalled();

    window.__ROOT_CTX.snapshotsEnabled = true;
    enqueuePublishSnapshots([{docId: 'Disabled/home', versionId: 'v1'}]);
    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.capturePreviewUrlToCanvas).not.toHaveBeenCalled();
  });

  it('captures desktop/mobile/thumbnail sequentially, uploads blobs, saves metadata, and isolates errors', async () => {
    const order: string[] = [];
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const addListenerSpy = vi.spyOn(window, 'addEventListener');
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener');

    mocks.capturePreviewUrlToCanvas.mockImplementation(
      async ({url, viewport}) => {
        order.push(`capture:${viewport}:${url}`);
        if (url.includes('broken')) {
          throw new Error('boom');
        }
        return {
          canvas: {width: viewport === 'desktop' ? 1440 : 430, height: 1000},
          width: viewport === 'desktop' ? 1440 : 430,
          height: 1000,
          hasPreviewModeHeader: true,
        };
      }
    );
    mocks.createThumbnailCanvas.mockResolvedValue({width: 320, height: 220});
    mocks.canvasToSnapshotBlob.mockResolvedValue(
      new Blob(['bytes'], {type: 'image/webp'})
    );

    let uploadIndex = 0;
    const fetchMock = vi.fn(async () => {
      uploadIndex += 1;
      const hash = `${uploadIndex}`.padStart(64, 'a');
      return {
        ok: true,
        status: 200,
        json: async () => ({success: true, key: `${hash}.webp`}),
      } as Response;
    });
    globalThis.fetch = fetchMock as any;
    mocks.cmsSaveVersionSnapshots.mockImplementation(
      async (docId, versionId) => {
        order.push(`save:${docId}@${versionId}`);
      }
    );

    enqueuePublishSnapshots([
      {docId: 'Pages/broken', versionId: 'v1'},
      {docId: 'Pages/home', versionId: 'v2'},
    ]);

    await vi.waitFor(() => {
      expect(mocks.cmsSaveVersionSnapshots).toHaveBeenCalledTimes(1);
    });

    // Wait for the worker loop's finally block to run after saving.
    await vi.waitFor(() => {
      expect(removeListenerSpy).toHaveBeenCalledWith(
        'beforeunload',
        expect.any(Function)
      );
    });

    expect(addListenerSpy).toHaveBeenCalledWith(
      'beforeunload',
      expect.any(Function)
    );
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(order).toEqual([
      'capture:desktop:/broken?preview=true&version=v1',
      'capture:desktop:/home?preview=true&version=v2',
      'capture:mobile:/home?preview=true&version=v2',
      'save:Pages/home@v2',
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock).toHaveBeenCalledWith(
      '/cms/api/snapshots.upload',
      expect.objectContaining({
        method: 'POST',
        headers: {'content-type': 'image/webp'},
      })
    );
    expect(mocks.cmsSaveVersionSnapshots).toHaveBeenCalledWith(
      'Pages/home',
      'v2',
      expect.objectContaining({
        locale: 'en-US',
        capturedAt: expect.any(Number),
        thumbnail: {
          key: `${'1'.padStart(64, 'a')}.webp`,
          width: 320,
          height: 220,
        },
        desktop: {
          key: `${'2'.padStart(64, 'a')}.webp`,
          width: 1440,
          height: 1000,
        },
        mobile: {
          key: `${'3'.padStart(64, 'a')}.webp`,
          width: 430,
          height: 1000,
        },
      })
    );
  });
});
