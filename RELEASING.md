# Releasing Root.js

This document describes how Root.js versions, generates changelogs, publishes
stable and prerelease builds, and manages branches across major versions.

## Synced Core Packages

All four core Root.js packages are versioned and published together in sync,
defined in [`.changelog/release.json`](./.changelog/release.json):

- `@blinkk/root`
- `@blinkk/create-root`
- `@blinkk/root-cms`
- `@blinkk/root-password-protect`

Internal `peerDependencies` between these packages (such as `@blinkk/root` in
`@blinkk/root-cms`) are automatically updated to match the synced version.

> Note: `@blinkk/eslint-config-root` is deprecated and kept private for internal
> linting only; it is excluded from releases.

## Standard Release Flow (`main`)

1. **Add changelog entries in PRs.** Open the PR first so it has a PR number,
   then add a Markdown file under `.changelog/` referencing `pr: <number>` (via
   `pnpm change -- "<summary>" --packages <pkg> --pr <number>` or by creating
   `.changelog/<short-slug>.md` directly) and push it to the PR branch. See
   [`.changelog/README.md`](./.changelog/README.md).
2. **CI opens/updates the Release PR.** On every push to `main` with pending
   `.changelog/*.md` files, the `Release` workflow runs
   `node scripts/release/version.ts` and opens (or force-updates) a
   `release v<version>` PR from branch `release/main`:
   - Bumps `version` and internal `peerDependencies` across all four core
     packages (`patch` by default, e.g. `4.5.2` → `4.5.3`).
   - Compiles all `.changelog/*.md` files into a new section at the top of the
     root [`CHANGELOG.md`](./CHANGELOG.md), linking each entry's `pr` number.
   - Deletes the consumed `.changelog/*.md` files and resets
     `.changelog/release.json`.
3. **Merge the Release PR to publish.** Merging the Release PR pushes the
   bumped `package.json` versions with no remaining `.changelog/*.md` files to
   `main`. The `Release` workflow detects that the version is not yet published
   on npm, runs tests and builds, publishes all four packages via npm OIDC,
   pushes tag `v<version>`, and creates a GitHub Release with the notes from
   `CHANGELOG.md`.

## Bumping to `minor` or `major`

Releases default to `patch`. Because all four packages stay in sync, a `minor`
bump cleanly produces `x.y.0` (e.g. `4.5.2` → `4.6.0`) and a `major` bump
produces `x.0.0` (e.g. `4.5.2` → `5.0.0`).

To request a `minor` or `major` bump, do either of the following on `main`:

- Add `bump: minor` (or `bump: major`) to the frontmatter of any
  `.changelog/*.md` file:

  ```markdown
  ---
  bump: minor
  packages: [root-cms]
  pr: 1234
  ---

  add dark theme to the CMS
  ```

- Or set `"bump": "minor"` (or `"major"`) in `.changelog/release.json`.

The version script picks the highest requested bump (`patch` < `minor` <
`major`) and resets `"bump"` in `.changelog/release.json` back to `"patch"` in
the Release PR.

## Automatic Alpha / Beta Prereleases

Whether `main` is in prerelease mode is driven directly by the package versions
in `package.json`:

1. **Enter alpha (or beta):**

   ```sh
   pnpm release:version -- --set 5.0.0-alpha.0
   ```

   Commit and merge to `main`.

2. **Automatic prerelease publishing:** While package versions on `main` have a
   prerelease suffix (`X.Y.Z-<preid>.N`, e.g. `5.0.0-alpha.0` or
   `5.0.0-beta.0`), every push to `main` that modifies any of the four core
   package directories automatically:
   - Queries npm for the highest published `5.0.0-<preid>.N` across all synced
     packages and increments to `N + 1` (starting at the number in
     `package.json`, e.g. `0`).
   - Runs tests and builds, then publishes all four packages under
     `--tag <preid>` (`alpha`, `beta`, etc.) so `latest` is untouched.
   - Commits the bumped `package.json` files on a detached HEAD and pushes only
     the git tag (`v5.0.0-alpha.N`), leaving `main` clean at `5.0.0-alpha.0`.

   During alpha/beta, CI does **not** open a Release PR — any `.changelog/*.md`
   files added in PRs simply accumulate in `.changelog/` for the final stable
   changelog.

3. **Move from alpha to beta (or rc):**

   ```sh
   pnpm release:version -- --set 5.0.0-beta.0
   ```

   Commit and merge to `main`. Subsequent pushes to `main` touching core
   packages will publish `5.0.0-beta.0`, `5.0.0-beta.1`, etc. under
   `--tag beta`.

4. **Graduate to stable (`5.0.0`):** Set an explicit `"version"` target in
   `.changelog/release.json`:

   ```json
   {
     "packages": [
       "@blinkk/root",
       "@blinkk/create-root",
       "@blinkk/root-cms",
       "@blinkk/root-password-protect"
     ],
     "bump": "patch",
     "version": "5.0.0"
   }
   ```

   Commit and merge to `main`. CI exits prerelease mode and opens the
   `release v5.0.0` PR with all accumulated `.changelog/*.md` entries compiled
   into `CHANGELOG.md` and `"version"` removed from `.changelog/release.json`.
   Review/edit the changelog as needed, then merge to publish `5.0.0` to
   `latest`.

You can also trigger a one-off prerelease manually at any time via the
**Release** workflow's `workflow_dispatch` button in GitHub Actions (selecting
`alpha`, `beta`, or `rc`).

## Long-lived release branches per major version

Keep `main` as the bleeding edge — it tracks the next major version (e.g. v5
while v4 is the current stable). When a new major ships, cut a maintenance
branch named after the previous major (e.g. `v4.x`). That branch becomes the
home for all patch and minor releases of v4 going forward.

So at any given time the repo has:

- `main` — active development for the next major (breaking changes welcome).
- `v4.x` — maintenance for the previous major (bug fixes, security patches,
  occasional minor features).
- Older `v3.x`, etc. — kept around as long as they are supported.

### Bug fixes flow forward, never backward

Bug fixes flow *from old to new*, not the other way. When a bug is fixed in v4:

1. Branch off `v4.x`, fix the bug, PR back into `v4.x`, release a patch.
2. Cherry-pick (or merge) that commit forward into `main`.

`main` is almost never merged back into `v4.x` — that would drag breaking
changes into the stable line. Going forward-only means conflicts are localized
to the specific files the bug touched, and they're resolved once at
cherry-pick time. If the new major refactored that area heavily, reimplementing
the fix on `main` is fine.

When cherry-picking forward, use `git cherry-pick -x` so the new commit
message references the original.

### Practical tips

- **Tag every release** (`v4.5.3`, `v5.0.0-alpha.2`) — CI does this
  automatically so it's always possible to check out exactly what shipped.
- **Protect release branches** in GitHub — require PRs and passing CI on
  `main`, `v4.x`, etc.
- **Changelogs per branch.** Each maintenance branch maintains its own root
  `CHANGELOG.md` history.
- **Cut the maintenance branch at release time**, not before. The branch point
  should be the commit tagged as the final release of that major.
