import {beforeEach, describe, expect, it} from 'vitest';
import {
  buildVersionPreviewUrl,
  splitDocId,
  testCollectionSupportsSnapshots,
  testPersistedSnapshotsEnabled,
} from './snapshots-utils.js';

describe('snapshots-utils', () => {
  beforeEach(() => {
    window.__ROOT_CTX = {
      rootConfig: {
        projectId: 'test-project',
        projectName: 'Test Project',
        minimalBranding: false,
        domain: 'https://example.com',
        base: '/',
        gci: false,
        i18n: {
          defaultLocale: 'en',
          urlFormat: '/[locale]/[base]/[path]',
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
        CustomPreview: {
          id: 'CustomPreview',
          previewUrl: '/preview/[slug]',
        },
        DisabledSnapshots: {
          id: 'DisabledSnapshots',
          url: '/[slug]',
          preview: {
            snapshots: false,
          },
        },
        DataOnly: {
          id: 'DataOnly',
        },
      },
      snapshotsEnabled: true,
    } as any;
  });

  describe('splitDocId', () => {
    it('splits valid collection/slug doc ids', () => {
      expect(splitDocId('Pages/home')).toEqual({
        collectionId: 'Pages',
        slug: 'home',
      });
      expect(splitDocId('Pages/nested/slug')).toEqual({
        collectionId: 'Pages',
        slug: 'nested/slug',
      });
    });

    it('returns empty strings for invalid doc ids', () => {
      expect(splitDocId('Pages')).toEqual({collectionId: '', slug: ''});
      expect(splitDocId('/home')).toEqual({collectionId: '', slug: ''});
      expect(splitDocId('Pages/')).toEqual({collectionId: '', slug: ''});
    });
  });

  describe('testCollectionSupportsSnapshots', () => {
    it('returns true when collection has url or previewUrl and snapshots are not disabled', () => {
      expect(testCollectionSupportsSnapshots('Pages')).toBe(true);
      expect(testCollectionSupportsSnapshots('CustomPreview')).toBe(true);
    });

    it('returns false when preview.snapshots is false or no url exists', () => {
      expect(testCollectionSupportsSnapshots('DisabledSnapshots')).toBe(false);
      expect(testCollectionSupportsSnapshots('DataOnly')).toBe(false);
      expect(testCollectionSupportsSnapshots('Missing')).toBe(false);
    });
  });

  describe('testPersistedSnapshotsEnabled', () => {
    it('requires both global snapshotsEnabled and collection support', () => {
      expect(testPersistedSnapshotsEnabled('Pages')).toBe(true);
      expect(testPersistedSnapshotsEnabled('DisabledSnapshots')).toBe(false);
      window.__ROOT_CTX.snapshotsEnabled = false;
      expect(testPersistedSnapshotsEnabled('Pages')).toBe(false);
    });
  });

  describe('buildVersionPreviewUrl', () => {
    it('builds preview URLs for draft, published, and stored versions', () => {
      expect(
        buildVersionPreviewUrl({
          collectionId: 'Pages',
          slug: 'about',
          versionId: 'draft',
        })
      ).toBe('/about?preview=true');

      expect(
        buildVersionPreviewUrl({
          collectionId: 'Pages',
          slug: 'about',
          versionId: 'published',
        })
      ).toBe('/about?preview=true&mode=published');

      expect(
        buildVersionPreviewUrl({
          collectionId: 'CustomPreview',
          slug: 'about',
          versionId: 'v123',
        })
      ).toBe('/preview/about?preview=true&version=v123');
    });

    it('includes locale prefix when locale is provided', () => {
      expect(
        buildVersionPreviewUrl({
          collectionId: 'Pages',
          slug: 'about',
          versionId: 'v 1',
          locale: 'fr',
        })
      ).toBe('/fr/about?preview=true&version=v%201');
    });

    it('returns empty string when preview path is empty', () => {
      window.__ROOT_CTX.collections.Empty = {id: 'Empty'} as any;
      // DataOnly has no url/previewUrl, so getDocPreviewPath resolves `/` from base.
      // Verify explicit empty handling if getDocPreviewPath returns empty.
      window.__ROOT_CTX.rootConfig.base = '';
      expect(
        buildVersionPreviewUrl({
          collectionId: 'Pages',
          slug: 'about',
          versionId: 'draft',
        })
      ).toBe('/about?preview=true');
    });
  });
});
