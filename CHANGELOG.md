# Changelog

All notable changes to the core Root.js packages (`@blinkk/root`,
`@blinkk/root-cms`, `@blinkk/create-root`, and `@blinkk/root-password-protect`)
are documented in this file.

<!-- releases -->

## 4.10.0 (2026-12-28)

- **root, root-cms**: update major dependencies and fix security advisories ([#1724](https://github.com/blinkk/rootjs/pull/1724))

  **Sass 2.0 upgrade note (`sass-embedded` 1.x → 2.3.0):** Dart Sass 2.0 removes several deprecated SCSS features—some of which produce invalid CSS silently instead of failing the build:

  - **`/` is no longer division** (`$a / 2` now emits a slash-separated list). Switch to `math.div()` or `calc()`, or run `npx sass-migrator division "**/*.scss"`.
  - **Legacy color functions were removed** (`darken()`, `lighten()`, `saturate()`, `desaturate()`, `transparentize()`, `fade-in()`, `fade-out()`, `red()`, `green()`, `blue()`, `hue()`, `saturation()`, `lightness()`, `alpha()`, `opacity()`, etc.). Switch to `color.adjust()` / `color.scale()` / `color.channel()`, or run `npx sass-migrator color-space "**/*.scss"`.
  - **The current working directory is no longer an implicit load path.** Use relative `@use`/`@import` paths or set `vite.css.preprocessorOptions.scss.loadPaths: ['.']` in `root.config.ts`.
  - **Stricter syntax:** `@elseif` (use `@else if`), adjacent compound selectors without whitespace (`[class]a`), ambiguous `$a -$b` spacing, and bogus combinators (`.foo + ~ a`) are now compile errors.

  See the [Dart Sass 2.0 breaking changes](https://sass-lang.com/documentation/breaking-changes/) for full migration details.

## 4.9.3 (2026-12-28)

- **root-cms**: make CMS UI error logs idempotent and single-line ([#1722](https://github.com/blinkk/rootjs/pull/1722))
- **root-cms**: improve prototype AI status updates, surgical edits, and rate-limit handling ([#1721](https://github.com/blinkk/rootjs/pull/1721))

## 4.9.2 (2026-12-16)

- **root-cms**: add AI harnesses guide, developer docs, and permissions skill ([#1716](https://github.com/blinkk/rootjs/pull/1716))
- **root-cms**: delete orphan object keys during _array auto-repair ([#1720](https://github.com/blinkk/rootjs/pull/1720))
- **root-cms**: use autokey for prototype page ids ([#1719](https://github.com/blinkk/rootjs/pull/1719))
- **root-cms**: omit default ?page= param on initial prototype board load ([#1718](https://github.com/blinkk/rootjs/pull/1718))

## 4.9.1 (2026-12-14)

- **root-cms**: fix visual diff hang on pages with unloaded video elements ([#1708](https://github.com/blinkk/rootjs/pull/1708))

## 4.9.0 (2026-12-14)

### Minor Changes

- **root, root-cms**: add unified startup checks and migrations framework ([#1699](https://github.com/blinkk/rootjs/pull/1699))
- **root-cms**: add visual snapshots and visual diffs to CMS ([#1701](https://github.com/blinkk/rootjs/pull/1701))

### Patch Changes

- **root-cms**: add custom thumbnail support for CMS design prototypes ([#1703](https://github.com/blinkk/rootjs/pull/1703))
- **root**: fix getStaticPaths for optional catch-all segments ([#1695](https://github.com/blinkk/rootjs/pull/1695))
- **root-cms**: use storage.legacyObjectReader for public GCS bucket access in root-cms setup ([#1697](https://github.com/blinkk/rootjs/pull/1697))
- **root-cms**: add startup check for GCS bucket public object listing permissions ([#1700](https://github.com/blinkk/rootjs/pull/1700))
- **root-cms**: open publish diffs in full-page compare view and unify diff viewer ([#1705](https://github.com/blinkk/rootjs/pull/1705))
- **root-cms**: add rich text and markdown formatting to create task composer ([#1698](https://github.com/blinkk/rootjs/pull/1698))
- **root-cms**: tag collection id when porting and saving v1 translations ([#1702](https://github.com/blinkk/rootjs/pull/1702))
- **root-cms**: validate and auto-repair _array object formatting ([#1704](https://github.com/blinkk/rootjs/pull/1704))
- **root-cms**: add shift-tolerant red/green highlights and spacer alignment to visual diff ([#1706](https://github.com/blinkk/rootjs/pull/1706))

## 4.8.0 (2026-12-07)

- **root, root-cms, create-root, root-password-protect**: upgrade degit and other dependencies to fix security advisories ([#1687](https://github.com/blinkk/rootjs/pull/1687))
- **root, root-cms**: remove unused and replaceable third-party dependencies ([#1688](https://github.com/blinkk/rootjs/pull/1688))
- **root-cms**: update google-auth-library to v11 and drop the unused firestore pin ([#1692](https://github.com/blinkk/rootjs/pull/1692))

## 4.7.1 (2026-12-04)

- **root-cms**: disable MiniSearch autoVacuum in SearchIndexService ([#1684](https://github.com/blinkk/rootjs/pull/1684))
- **root-cms**: surface scheduled doc and release publish failures in CMS UI ([#1686](https://github.com/blinkk/rootjs/pull/1686))

## 4.7.0 (2026-12-04)

### Minor Changes

- **root-cms**: allow contributors to edit assets, data sources, releases, and translations ([#1677](https://github.com/blinkk/rootjs/pull/1677))
- **root-cms**: publish current draft for scheduled docs and warn on schedule conflicts ([#1671](https://github.com/blinkk/rootjs/pull/1671))
- **root-cms**: use Firebase Auth custom claims for self-contained Storage security rules ([#1676](https://github.com/blinkk/rootjs/pull/1676))

### Patch Changes

- **root-cms**: add preserve-filename tooltip and move background job warnings to a butterbar ([#1674](https://github.com/blinkk/rootjs/pull/1674))
- **root-cms**: add per-document chat history and persistence to Root AI panel ([#1679](https://github.com/blinkk/rootjs/pull/1679))
- **root-cms**: split large publish batches by Firestore limits and recover from search index vacuum errors ([#1673](https://github.com/blinkk/rootjs/pull/1673))
- **root-cms**: revoke storage role claims when wildcard share entries are removed or downgraded ([#1681](https://github.com/blinkk/rootjs/pull/1681))
- **root-cms**: guard the storage rules upgrade when the server can't set auth claims ([#1680](https://github.com/blinkk/rootjs/pull/1680))

## Earlier Releases

For releases up through `4.6.2`, see the historical per-package changelogs:

- [`@blinkk/root`](packages/root/CHANGELOG.md)
- [`@blinkk/root-cms`](packages/root-cms/CHANGELOG.md)
- [`@blinkk/create-root`](packages/create-root/CHANGELOG.md)
- [`@blinkk/root-password-protect`](packages/root-password-protect/CHANGELOG.md)
