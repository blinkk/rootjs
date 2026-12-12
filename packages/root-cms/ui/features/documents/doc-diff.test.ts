import {describe, expect, it} from 'vitest';
import {buildCompareUrl, computeDocDiff, diffDocLocales} from './doc-diff.js';
import type {CMSDoc} from './doc.js';

function doc(locales?: string[]) {
  return {sys: {locales}};
}

function cmsDoc(fields: Record<string, unknown>, locales?: string[]): CMSDoc {
  return {
    id: 'Pages/home',
    collection: 'Pages',
    slug: 'home',
    fields,
    sys: {locales} as CMSDoc['sys'],
  };
}

describe('diffDocLocales', () => {
  it('returns null when locales are the same', () => {
    expect(diffDocLocales(doc(['en', 'es']), doc(['en', 'es']))).toBeNull();
  });

  it('ignores locale order', () => {
    expect(diffDocLocales(doc(['en', 'es']), doc(['es', 'en']))).toBeNull();
  });

  it('treats missing locales as the default', () => {
    expect(diffDocLocales(doc(), doc(['en']))).toBeNull();
    expect(diffDocLocales(doc(), doc(['en', 'fr']))).toEqual({
      added: ['fr'],
      removed: [],
      unchanged: ['en'],
    });
  });

  it('returns added, removed, and unchanged locales', () => {
    expect(
      diffDocLocales(doc(['en', 'de', 'es']), doc(['fr', 'es', 'en']))
    ).toEqual({
      added: ['fr'],
      removed: ['de'],
      unchanged: ['en', 'es'],
    });
  });

  it('treats a missing doc as having no locales', () => {
    expect(diffDocLocales(null, doc(['en', 'es']))).toEqual({
      added: ['en', 'es'],
      removed: [],
      unchanged: [],
    });
    expect(diffDocLocales(null, null)).toBeNull();
  });
});

describe('computeDocDiff', () => {
  it('detects added, removed, missing, unchanged, and modified states', () => {
    expect(computeDocDiff('Pages/home', null, null, null).status).toBe(
      'missing'
    );

    const added = computeDocDiff(
      'Pages/home',
      null,
      cmsDoc({title: 'Hello'}, ['en', 'es']),
      null
    );
    expect(added.status).toBe('added');
    // Missing `before` doc should not report a spurious locale diff.
    expect(added.locales).toBeNull();
    expect(added.changes).toHaveLength(1);

    expect(
      computeDocDiff('Pages/home', cmsDoc({title: 'Hello'}), null, null).status
    ).toBe('removed');

    const same = computeDocDiff(
      'Pages/home',
      cmsDoc({title: 'Hello'}, ['en']),
      cmsDoc({title: 'Hello'}, ['en']),
      null
    );
    expect(same.status).toBe('unchanged');
    expect(same.fieldsChanged).toBe(false);
    expect(same.changes).toEqual([]);

    const modified = computeDocDiff(
      'Pages/home',
      cmsDoc({title: 'Hello'}, ['en']),
      cmsDoc({title: 'Updated'}, ['en', 'de']),
      null
    );
    expect(modified.status).toBe('modified');
    expect(modified.fieldsChanged).toBe(true);
    expect(modified.changes).toHaveLength(1);
    expect(modified.locales).toEqual({
      added: ['de'],
      removed: [],
      unchanged: ['en'],
    });
  });
});

describe('buildCompareUrl', () => {
  it('builds single-doc and multi-doc compare URLs', () => {
    expect(
      buildCompareUrl({
        docIds: ['Pages/home'],
        view: 'visual',
      })
    ).toBe(
      '/cms/compare?left=Pages/home@published&right=Pages/home@draft&view=visual'
    );

    expect(
      buildCompareUrl({
        docIds: ['Pages/home', 'Pages/about'],
        view: 'changes',
      })
    ).toBe('/cms/compare?docs=Pages/home,Pages/about&view=changes');

    expect(
      buildCompareUrl({
        docIds: ['Pages/home', 'Pages/about'],
      })
    ).toBe('/cms/compare?docs=Pages/home,Pages/about');
  });
});
