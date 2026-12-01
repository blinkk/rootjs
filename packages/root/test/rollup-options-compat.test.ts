import path from 'node:path';
import {beforeEach, test, expect, afterEach} from 'vitest';
import {listFilesRecursive} from '../src/utils/fsutils.js';
import {Fixture, loadFixture} from './testutils.js';

let fixture: Fixture;

beforeEach(async () => {
  fixture = await loadFixture('./fixtures/rollup-options-compat');
});

afterEach(async () => {
  if (fixture) {
    await fixture.cleanup();
  }
});

test('applies deprecated vite.build.rollupOptions', async () => {
  await fixture.build();
  const outputStaticDir = path.join(fixture.distDir, 'html/');
  const staticFiles = await listFilesRecursive(outputStaticDir);
  const relStaticFiles = staticFiles.map((f) =>
    f.slice(outputStaticDir.length)
  );
  expect(relStaticFiles.sort()).toEqual([
    'legacy/assets/main.min.js',
    'legacy/assets/page.css',
  ]);
});
