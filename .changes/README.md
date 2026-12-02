# Changelog Entries

Add a Markdown file in this directory for any user-facing change to the core
Root.js packages (`@blinkk/root`, `@blinkk/root-cms`, `@blinkk/create-root`,
`@blinkk/root-password-protect`). All four packages are versioned and released
together in sync.

## Creating an entry

Run the helper script:

```sh
pnpm change
```

Or create `.changes/<short-slug>.md` by hand:

```markdown
---
packages: [root-cms]
---

add dark theme to the CMS
```

Frontmatter is optional:

- **`packages`**: optional package label(s) to display in `CHANGELOG.md`
  (`root`, `root-cms`, `create-root`, `root-password-protect`).
- **`bump`**: optional bump level (`patch` by default, or `minor` / `major`).
  If omitted, the release defaults to a `patch` bump.

## Bumping to `minor` or `major`

Set `bump: minor` or `bump: major` in any `.changes/*.md` file's frontmatter,
or update `"bump"` in `.changes/release.json`. The release script takes the
highest requested bump across all pending entries and `release.json`, and resets
`release.json` back to `"patch"` once the Release PR is prepared.

See [RELEASING.md](../RELEASING.md) for the full release and alpha/beta
prerelease workflow.
