# Changelog Entries

Add a Markdown file in this directory for any user-facing change to the core
Root.js packages (`@blinkk/root`, `@blinkk/root-cms`, `@blinkk/create-root`,
`@blinkk/root-password-protect`). All four packages are versioned and released
together in sync.

## Creating an entry

Open your PR first so it has a PR number, then add the changelog entry
referencing that PR number and push it to the PR branch.

Run the helper script:

```sh
pnpm change -- "add dark theme to the CMS" --packages root-cms --pr 1234
```

Or create `.changelog/<short-slug>.md` by hand:

```markdown
---
packages: [root-cms]
pr: 1234
---

add dark theme to the CMS
```

Frontmatter is optional:

- **`packages`**: optional package label(s) to display in `CHANGELOG.md`
  (`root`, `root-cms`, `create-root`, `root-password-protect`).
- **`pr`**: optional PR number (e.g. `1234`, `#1234`, or full PR URL). Rendered
  as a link at the end of the changelog entry.
- **`bump`**: optional bump level (`patch` by default, or `minor` / `major`).
  If omitted, the release defaults to a `patch` bump.

## Bumping to `minor` or `major`

Set `bump: minor` or `bump: major` in any `.changelog/*.md` file's frontmatter,
or update `"bump"` in `.changelog/release.json`. The release script takes the
highest requested bump across all pending entries and `release.json`, and resets
`release.json` back to `"patch"` once the Release PR is prepared.

See [RELEASING.md](../RELEASING.md) for the full release and alpha/beta
prerelease workflow.
