/**
 * Unit tests for the custom release scripts (`node --test scripts/release/release.test.ts`).
 */

import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {formatChangeFile, slugify} from './change.ts';
import {
  CHANGELOG_MARKER,
  extractReleaseNotes,
  insertChangelogSection,
  parseChangeFile,
  parsePrNumber,
  renderChangelogSection,
  renderReleaseNotes,
} from './changelog.ts';
import {bumpVersion, isPrerelease, maxBump, parseVersion} from './config.ts';
import {hasSyncedPackageChanges, resolveReleaseMode} from './detect.ts';
import {computeNextPrereleaseVersion} from './prerelease.ts';
import {computeTargetVersion} from './version.ts';

describe('semver helpers', () => {
  it('parses stable and prerelease versions', () => {
    assert.deepEqual(parseVersion('4.5.2'), {major: 4, minor: 5, patch: 2});
    assert.deepEqual(parseVersion('5.0.0-alpha.3'), {
      major: 5,
      minor: 0,
      patch: 0,
      preid: 'alpha',
      prenum: 3,
    });
    assert.equal(isPrerelease('4.5.2'), false);
    assert.equal(isPrerelease('5.0.0-beta.0'), true);
    assert.throws(() => parseVersion('4.5'), /Invalid version/);
  });

  it('bumps patch, minor (x.y.0), major (x.0.0), and graduates prereleases', () => {
    assert.equal(bumpVersion('4.5.2', 'patch'), '4.5.3');
    assert.equal(bumpVersion('4.5.2', 'minor'), '4.6.0');
    assert.equal(bumpVersion('4.5.2', 'major'), '5.0.0');
    assert.equal(bumpVersion('5.0.0-beta.4', 'patch'), '5.0.0');
  });

  it('computes max bump severity', () => {
    assert.equal(maxBump([]), 'patch');
    assert.equal(maxBump(['patch', 'minor', 'patch']), 'minor');
    assert.equal(maxBump(['minor', 'major', 'patch']), 'major');
  });
});

describe('changelog parsing and rendering', () => {
  it('parses plain markdown without frontmatter as patch', () => {
    const entry = parseChangeFile(
      'Fix dev server 404 handling.\n',
      'fix-404.md'
    );
    assert.equal(entry.bump, 'patch');
    assert.deepEqual(entry.packages, []);
    assert.equal(entry.summary, 'Fix dev server 404 handling.');
    assert.equal(entry.body, '');
  });

  it('parses frontmatter with bump, inline packages, and multi-line body', () => {
    const entry = parseChangeFile(
      [
        '---',
        'bump: minor',
        'packages: ["@blinkk/root", root-cms]',
        '---',
        '',
        'Add dark theme to CMS',
        '',
        'Supports automatic system preference detection.',
      ].join('\n'),
      'dark-theme.md'
    );
    assert.equal(entry.bump, 'minor');
    assert.deepEqual(entry.packages, ['root', 'root-cms']);
    assert.equal(entry.summary, 'Add dark theme to CMS');
    assert.equal(entry.body, 'Supports automatic system preference detection.');
  });

  it('parses block-style YAML packages list', () => {
    const entry = parseChangeFile(
      [
        '---',
        'packages:',
        '  - @blinkk/root',
        '  - @blinkk/create-root',
        '---',
        '',
        'Streamline starter templates',
      ].join('\n'),
      'starter.md'
    );
    assert.deepEqual(entry.packages, ['root', 'create-root']);
    assert.equal(entry.bump, 'patch');
  });

  it('parses PR references from frontmatter, URLs, and trailing summary refs', () => {
    assert.equal(parsePrNumber('1674'), 1674);
    assert.equal(parsePrNumber('#1674'), 1674);
    assert.equal(
      parsePrNumber('https://github.com/blinkk/rootjs/pull/1674'),
      1674
    );
    assert.throws(() => parsePrNumber('abc'), /Invalid pr/);

    const fromFrontmatter = parseChangeFile(
      '---\npackages: [root-cms]\npr: #1674\n---\n\nadd tooltip\n',
      'pr-fm.md'
    );
    assert.equal(fromFrontmatter.pr, 1674);
    assert.equal(fromFrontmatter.summary, 'add tooltip');

    const fromTrailing = parseChangeFile(
      '---\npackages: [root-cms]\n---\n\nadd tooltip (#1674)\n',
      'pr-inline.md'
    );
    assert.equal(fromTrailing.pr, 1674);
    assert.equal(fromTrailing.summary, 'add tooltip');

    const deduplicated = parseChangeFile(
      '---\npr: 1674\n---\n\nadd tooltip (#1674)\n',
      'pr-dup.md'
    );
    assert.equal(deduplicated.pr, 1674);
    assert.equal(deduplicated.summary, 'add tooltip');

    assert.equal(
      renderReleaseNotes([fromFrontmatter], 'https://github.com/blinkk/rootjs'),
      '- **root-cms**: add tooltip ([#1674](https://github.com/blinkk/rootjs/pull/1674))'
    );
  });

  it('rejects invalid bump values and empty descriptions', () => {
    assert.throws(
      () => parseChangeFile('---\nbump: huge\n---\n\nOops\n', 'bad.md'),
      /Invalid bump/
    );
    assert.throws(
      () => parseChangeFile('---\nbump: minor\n---\n\n', 'empty.md'),
      /has no description/
    );
  });

  it('renders flat bullets for patch-only releases and grouped headings when mixed', () => {
    const patchOnly = [
      parseChangeFile(
        '---\npackages: [root]\n---\n\nFix cold start\n\nLazy-loads build deps.\n',
        'a.md'
      ),
      parseChangeFile('Update CLI help text\n', 'b.md'),
    ];
    assert.equal(
      renderReleaseNotes(patchOnly),
      [
        '- **root**: Fix cold start',
        '',
        '  Lazy-loads build deps.',
        '- Update CLI help text',
      ].join('\n')
    );

    const mixed = [
      parseChangeFile(
        '---\nbump: major\npackages: [root]\n---\n\nRequire Node 24\n',
        'a.md'
      ),
      parseChangeFile(
        '---\nbump: minor\npackages: [root-cms]\n---\n\nAdd dark mode\n',
        'b.md'
      ),
      parseChangeFile('Fix typo\n', 'c.md'),
    ];
    assert.equal(
      renderReleaseNotes(mixed),
      [
        '### Breaking Changes',
        '',
        '- **root**: Require Node 24',
        '',
        '### Minor Changes',
        '',
        '- **root-cms**: Add dark mode',
        '',
        '### Patch Changes',
        '',
        '- Fix typo',
      ].join('\n')
    );
  });

  it('inserts new sections under the marker and extracts notes by version', () => {
    const base = `# Changelog\n\n${CHANGELOG_MARKER}\n\n## Earlier Releases\n\nSee legacy files.\n`;
    const section1 = renderChangelogSection(
      '4.5.3',
      [parseChangeFile('Fix cache invalidation\n', 'a.md')],
      '2026-12-01'
    );
    const after1 = insertChangelogSection(base, section1);
    const section2 = renderChangelogSection(
      '4.6.0',
      [
        parseChangeFile(
          '---\nbump: minor\n---\n\nAdd release script\n',
          'b.md'
        ),
      ],
      '2026-12-02'
    );
    const after2 = insertChangelogSection(after1, section2);

    assert.ok(after2.indexOf('## 4.6.0') < after2.indexOf('## 4.5.3'));
    assert.ok(
      after2.indexOf('## 4.5.3') < after2.indexOf('## Earlier Releases')
    );
    assert.equal(extractReleaseNotes(after2, '4.6.0'), '- Add release script');
    assert.equal(
      extractReleaseNotes(after2, '4.5.3'),
      '- Fix cache invalidation'
    );
    assert.equal(extractReleaseNotes(after2, '9.9.9'), null);
  });
});

describe('version calculation and prereleases', () => {
  const packages = ['@blinkk/root', '@blinkk/root-cms'];

  it('computes patch, minor, major, and explicit version overrides', () => {
    const patchEntry = parseChangeFile('Fix bug\n', 'a.md');
    const minorEntry = parseChangeFile(
      '---\nbump: minor\n---\n\nAdd feature\n',
      'b.md'
    );

    assert.equal(
      computeTargetVersion({
        config: {packages, bump: 'patch'},
        currentVersion: '4.5.2',
        entries: [patchEntry],
        currentVersionPublished: true,
      }),
      '4.5.3'
    );

    assert.equal(
      computeTargetVersion({
        config: {packages, bump: 'patch'},
        currentVersion: '4.5.2',
        entries: [patchEntry, minorEntry],
        currentVersionPublished: true,
      }),
      '4.6.0'
    );

    assert.equal(
      computeTargetVersion({
        config: {packages, bump: 'major'},
        currentVersion: '4.5.2',
        entries: [patchEntry],
        currentVersionPublished: true,
      }),
      '5.0.0'
    );

    assert.equal(
      computeTargetVersion({
        config: {packages, bump: 'patch', version: '5.0.0'},
        currentVersion: '5.0.0-beta.0',
        entries: [patchEntry],
        currentVersionPublished: false,
      }),
      '5.0.0'
    );

    assert.equal(
      computeTargetVersion({
        config: {packages, bump: 'patch'},
        currentVersion: '4.5.3',
        entries: [patchEntry],
        currentVersionPublished: false,
      }),
      '4.5.3'
    );
  });

  it('computes next prerelease version from npm history', () => {
    const empty = new Map([
      ['@blinkk/root', ['4.5.2']],
      ['@blinkk/root-cms', ['4.5.2']],
    ]);
    assert.deepEqual(computeNextPrereleaseVersion('5.0.0-alpha.0', empty), {
      version: '5.0.0-alpha.0',
      preid: 'alpha',
      baseVersion: '5.0.0',
    });

    const withAlphas = new Map([
      ['@blinkk/root', ['4.5.2', '5.0.0-alpha.0', '5.0.0-alpha.2']],
      ['@blinkk/root-cms', ['4.5.2', '5.0.0-alpha.1']],
    ]);
    assert.deepEqual(
      computeNextPrereleaseVersion('5.0.0-alpha.0', withAlphas),
      {
        version: '5.0.0-alpha.3',
        preid: 'alpha',
        baseVersion: '5.0.0',
      }
    );

    // Switching from alpha to beta starts at beta.0.
    assert.deepEqual(computeNextPrereleaseVersion('5.0.0-beta.0', withAlphas), {
      version: '5.0.0-beta.0',
      preid: 'beta',
      baseVersion: '5.0.0',
    });

    // Rejects prerelease when base version is already published.
    assert.throws(
      () => computeNextPrereleaseVersion('4.5.2-alpha.0', withAlphas),
      /is already published/
    );
  });
});

describe('release mode detection', () => {
  const config = {packages: ['@blinkk/root', '@blinkk/root-cms']};

  it('detects prerelease, prerelease-skip, graduation, version, publish, and noop', async () => {
    assert.equal(
      (
        await resolveReleaseMode({
          config,
          currentVersion: '5.0.0-alpha.0',
          pendingEntryCount: 2,
          syncedPackagesChanged: true,
          isCurrentVersionPublished: async () => false,
        })
      ).mode,
      'prerelease'
    );

    assert.equal(
      (
        await resolveReleaseMode({
          config,
          currentVersion: '5.0.0-alpha.0',
          pendingEntryCount: 2,
          syncedPackagesChanged: false,
          isCurrentVersionPublished: async () => false,
        })
      ).mode,
      'prerelease-skip'
    );

    assert.equal(
      (
        await resolveReleaseMode({
          config: {...config, version: '5.0.0'},
          currentVersion: '5.0.0-beta.0',
          pendingEntryCount: 3,
          syncedPackagesChanged: false,
          isCurrentVersionPublished: async () => false,
        })
      ).mode,
      'version'
    );

    assert.equal(
      (
        await resolveReleaseMode({
          config,
          currentVersion: '4.5.2',
          pendingEntryCount: 1,
          syncedPackagesChanged: true,
          isCurrentVersionPublished: async () => true,
        })
      ).mode,
      'version'
    );

    assert.equal(
      (
        await resolveReleaseMode({
          config,
          currentVersion: '4.5.3',
          pendingEntryCount: 0,
          syncedPackagesChanged: true,
          isCurrentVersionPublished: async () => false,
        })
      ).mode,
      'publish'
    );

    assert.equal(
      (
        await resolveReleaseMode({
          config,
          currentVersion: '4.5.3',
          pendingEntryCount: 0,
          syncedPackagesChanged: false,
          isCurrentVersionPublished: async () => true,
        })
      ).mode,
      'noop'
    );
  });

  it('filters changed files to synced package directories only', () => {
    const dirs = ['packages/root', 'packages/root-cms'];
    assert.equal(
      hasSyncedPackageChanges(
        ['docs/README.md', 'packages/eslint-config-root/index.js'],
        dirs
      ),
      false
    );
    assert.equal(
      hasSyncedPackageChanges(['packages/root-cms/ui/main.tsx'], dirs),
      true
    );
  });
});

describe('change file generator', () => {
  it('slugifies summaries and formats frontmatter cleanly', () => {
    assert.equal(
      slugify('Add `dark` mode & update UI!'),
      'add-dark-mode-update-ui'
    );
    assert.equal(formatChangeFile({summary: 'Fix typo'}), 'Fix typo\n');
    assert.equal(
      formatChangeFile({
        summary: 'add dark mode',
        bump: 'minor',
        packages: ['@blinkk/root-cms'],
        pr: 1677,
      }),
      '---\nbump: minor\npackages: [root-cms]\npr: 1677\n---\n\nadd dark mode\n'
    );
  });
});
