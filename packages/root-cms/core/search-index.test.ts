/**
 * Smoke tests for SearchIndexService building blocks. Heavy Firestore-backed
 * integration is exercised at runtime via the cron job and the manual rebuild
 * button — the in-memory MiniSearch portion is what's covered here.
 */

import {Timestamp} from 'firebase-admin/firestore';
import MiniSearch from 'minisearch';
import {describe, it, expect, vi} from 'vitest';
import * as schema from './schema.js';
import {extractDocRecords} from './search-extract.js';
import {
  SearchIndexService,
  chunkByUtf8Bytes,
  isCollectionIndexable,
  isDocIndexable,
  isTitleyDeepKey,
  resolveSearchIndexFilters,
  withWeight,
} from './search-index.js';

describe('search index filters', () => {
  it('treats unset/empty config as "index everything"', () => {
    const filters = resolveSearchIndexFilters(undefined);
    expect(isCollectionIndexable(filters, 'Pages')).toBe(true);
    expect(isCollectionIndexable(filters, 'Posts')).toBe(true);
    expect(isDocIndexable(filters, 'Pages/home')).toBe(true);
  });

  it('treats empty arrays as unset (does not exclude everything)', () => {
    const filters = resolveSearchIndexFilters({
      includeCollections: [],
      includeDocIds: [],
    });
    expect(isCollectionIndexable(filters, 'Pages')).toBe(true);
    expect(isDocIndexable(filters, 'Pages/home')).toBe(true);
  });

  it('respects includeCollections allowlist', () => {
    const filters = resolveSearchIndexFilters({
      includeCollections: ['Pages'],
    });
    expect(isCollectionIndexable(filters, 'Pages')).toBe(true);
    expect(isCollectionIndexable(filters, 'Posts')).toBe(false);
    expect(isDocIndexable(filters, 'Pages/home')).toBe(true);
    expect(isDocIndexable(filters, 'Posts/hello')).toBe(false);
  });

  it('applies excludeCollections after includeCollections', () => {
    const filters = resolveSearchIndexFilters({
      includeCollections: ['Pages', 'Posts'],
      excludeCollections: ['Posts'],
    });
    expect(isCollectionIndexable(filters, 'Pages')).toBe(true);
    expect(isCollectionIndexable(filters, 'Posts')).toBe(false);
    expect(isCollectionIndexable(filters, 'Other')).toBe(false);
  });

  it('respects includeDocIds allowlist', () => {
    const filters = resolveSearchIndexFilters({
      includeDocIds: ['Pages/home', 'Pages/about'],
    });
    expect(isDocIndexable(filters, 'Pages/home')).toBe(true);
    expect(isDocIndexable(filters, 'Pages/about')).toBe(true);
    expect(isDocIndexable(filters, 'Pages/contact')).toBe(false);
    // Collections are still indexable; only the doc-level filter narrows.
    expect(isCollectionIndexable(filters, 'Pages')).toBe(true);
  });

  it('combines collection and doc-id filters', () => {
    const filters = resolveSearchIndexFilters({
      includeCollections: ['Pages'],
      excludeDocIds: ['Pages/secret'],
    });
    expect(isDocIndexable(filters, 'Pages/home')).toBe(true);
    expect(isDocIndexable(filters, 'Pages/secret')).toBe(false);
    expect(isDocIndexable(filters, 'Posts/hello')).toBe(false);
  });
});

describe('isTitleyDeepKey', () => {
  it('matches title-like terminal segments case-insensitively', () => {
    expect(isTitleyDeepKey('fields.title')).toBe(true);
    expect(isTitleyDeepKey('fields.meta.Title')).toBe(true);
    expect(isTitleyDeepKey('fields.list.k1.name')).toBe(true);
    expect(isTitleyDeepKey('fields.headline')).toBe(true);
    expect(isTitleyDeepKey('fields.slug')).toBe(true);
    expect(isTitleyDeepKey('fields.label')).toBe(true);
  });

  it('returns false for non-title fields', () => {
    expect(isTitleyDeepKey('fields.body')).toBe(false);
    expect(isTitleyDeepKey('fields.description')).toBe(false);
    expect(isTitleyDeepKey('fields.list.k1.body')).toBe(false);
  });
});

describe('MiniSearch round-trip with extracted records', () => {
  const PageSchema = schema.define({
    name: 'Page',
    fields: [
      schema.string({id: 'title', label: 'Title'}),
      schema.richtext({id: 'body', label: 'Body'}),
    ],
  });

  function buildIndex() {
    const opts = SearchIndexService.getMiniSearchOptions();
    const index = new MiniSearch(opts);
    const docs = [
      extractDocRecords(PageSchema, {
        collection: 'Pages',
        slug: 'home',
        fields: {
          title: 'Welcome home',
          body: {
            blocks: [{type: 'paragraph', data: {text: 'The quick brown fox'}}],
          },
        },
      }),
      extractDocRecords(PageSchema, {
        collection: 'Pages',
        slug: 'about',
        fields: {
          title: 'About us',
          body: {
            blocks: [
              {type: 'paragraph', data: {text: 'A page about our team'}},
            ],
          },
        },
      }),
    ].flat();
    index.addAll(docs.map(withWeight));
    return {index, docs};
  }

  it('indexes records and returns the expected hits', () => {
    const {index} = buildIndex();
    const hits = index.search('welcome');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatchObject({
      docId: 'Pages/home',
      collection: 'Pages',
      slug: 'home',
    });
  });

  it('boosts title-like fields above body matches', () => {
    const {index} = buildIndex();
    const all = index.search('about');
    expect(all.length).toBeGreaterThan(0);
    const top = all[0];
    expect(top.deepKey).toBe('fields.title');
  });

  it('disables autoVacuum so discard and add mutations do not race with vacuum()', async () => {
    const opts = SearchIndexService.getMiniSearchOptions();
    expect(opts.autoVacuum).toBe(false);

    const initial = new MiniSearch(opts);
    // Unsplit root key 'zebra1234' sits at index 0 of root.keys() (visited last).
    initial.add({id: 'doc-0', text: 'zebra1234', fieldLabel: 'Title'});
    // >1000 terms so performVacuuming() would yield at batchSize=1000 before
    // reaching 'zebra1234'.
    for (let i = 1; i < 1500; i++) {
      initial.add({id: `doc-${i}`, text: `word${i}`, fieldLabel: 'Title'});
    }

    // Round-trip through JSON as incrementalRebuild() does.
    const index = MiniSearch.loadJSON(JSON.stringify(initial.toJSON()), opts);

    // Cross MiniSearch's default autoVacuum threshold (minDirtCount=20,
    // minDirtFactor=0.1).
    const idsToDiscard = Array.from({length: 199}, (_, i) => `doc-${i + 1}`);
    index.discardAll(idsToDiscard);
    expect(index.isVacuuming).toBe(false);

    // Split 'zebra1234' in the radix tree while a background auto-vacuum would
    // have been paused, then run the explicit vacuum().
    index.addAll([{id: 'doc-new', text: 'zebra9999', fieldLabel: 'Title'}]);
    await expect(index.vacuum()).resolves.toBeUndefined();
    expect(index.dirtCount).toBe(0);
    expect(index.search('zebra9999')).toHaveLength(1);
  });
});

describe('chunkByUtf8Bytes', () => {
  const byteLength = (text: string) => Buffer.byteLength(text);

  it('keeps every chunk within the byte limit for multi-byte text', () => {
    const text = 'aé日😀'.repeat(1000);
    const chunks = chunkByUtf8Bytes(text, 100);
    expect(chunks.join('')).toBe(text);
    for (const chunk of chunks) {
      expect(byteLength(chunk)).toBeLessThanOrEqual(100);
    }
  });

  it('does not split surrogate pairs', () => {
    const chunks = chunkByUtf8Bytes('😀😀😀', 5);
    expect(chunks).toEqual(['😀', '😀', '😀']);
  });

  it('returns no chunks for an empty string', () => {
    expect(chunkByUtf8Bytes('', 10)).toEqual([]);
  });
});

describe('SearchIndexService incremental vacuum recovery', () => {
  it('falls back to a full rebuild when MiniSearch.vacuum() throws', async () => {
    const PageSchema = schema.define({
      name: 'Page',
      fields: [schema.string({id: 'title', label: 'Title'})],
    });
    const service = Object.create(SearchIndexService.prototype) as any;
    const initialIndex = new MiniSearch(
      SearchIndexService.getMiniSearchOptions()
    );
    const initialRecords = extractDocRecords(PageSchema, {
      collection: 'Pages',
      slug: 'home',
      fields: {title: 'Initial title'},
    }).map(withWeight);
    initialIndex.addAll(initialRecords);

    const existingMeta = {
      lastRun: Timestamp.fromMillis(1000),
      generation: 'g1000_abc',
      shardCount: 1,
      docMapShardCount: 1,
      docCount: 1,
      fieldCount: initialRecords.length,
      runsSinceVacuum: 24,
    };

    const fullRebuildResult = {docCount: 1, fieldCount: 1, shardCount: 1};
    const fullRebuildSpy = vi.fn().mockResolvedValue(fullRebuildResult);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const vacuumSpy = vi
      .spyOn(MiniSearch.prototype, 'vacuum')
      .mockRejectedValueOnce(
        new TypeError("Cannot read properties of undefined (reading 'keys')")
      );

    Object.assign(service, {
      projectId: 'test-project',
      listCollectionIds: vi.fn().mockResolvedValue(['Pages']),
      readMeta: vi.fn().mockResolvedValue(existingMeta),
      readShards: vi
        .fn()
        .mockResolvedValue(JSON.stringify(initialIndex.toJSON())),
      readDocMap: vi
        .fn()
        .mockResolvedValue({'Pages/home': initialRecords.map((r) => r.id)}),
      listChangedDocs: vi.fn().mockResolvedValue([
        {
          id: 'Pages/home',
          collection: 'Pages',
          slug: 'home',
          fields: {title: 'Updated title'},
        },
      ]),
      loadSchema: vi.fn().mockResolvedValue(PageSchema),
      isDocIndexable: () => true,
      db: {
        collection: () => ({
          select: () => ({
            get: async () => [{id: 'home'}],
          }),
        }),
      },
      fullRebuild: fullRebuildSpy,
    });

    try {
      const result = await service.rebuildIndex({force: false});
      expect(vacuumSpy).toHaveBeenCalledTimes(1);
      expect(fullRebuildSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('vacuum() failed')
      );
      expect(result).toMatchObject({
        forced: false,
        skipped: false,
        docCount: 1,
        fieldCount: 1,
        shardCount: 1,
      });
    } finally {
      vacuumSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });
});
