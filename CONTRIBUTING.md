# Root.js Contributing Guide

## Repo Setup

The package manager used to install and link dependencies must be [pnpm](https://pnpm.io/).

To get started:

1. Run `pnpm i` in the main workspace folder.
1. Run `pnpm build` in the main workspace folder.
1. Run `pnpm dev` in any examples folder to start a dev server.
1. If you are developing a root package, you can go into the package's folder and run `pnpm dev` to automatically rebuild whenever you change its code.

## Running Tests

The `@blinkk/root-cms` tests run inside the Firestore emulator, which is started
with the [Firebase CLI](https://firebase.google.com/docs/cli). The CLI is not a
dependency of this repo, so install it globally before running `pnpm test`:

```sh
npm install -g firebase-tools
```

The emulator also needs a JDK (Java 21 or above). The same global `firebase`
command is used to deploy the docs site (`pnpm deploy` in `docs/`).

## Pull Request Guidelines

- Write a clear, concise lowercase PR title and commit summary in the imperative mood (e.g. `add dark theme to CMS`, `fix dev server 404 handling`). No conventional commit prefixes (`feat:`, `fix:`, etc.). Keep the first line of the commit message, PR title, and `.changelog/` summary in sync.
- Any user-facing change that should appear in `CHANGELOG.md` should include a changelog entry in `.changelog/` referencing the PR number (see "Adding a Changelog Entry" below).

## Adding a Changelog Entry

1. Open your PR first so it has a PR number.
1. Run `pnpm change` and follow the prompts (or pass flags directly: `pnpm change -- "add dark theme to CMS" --packages root-cms --pr 1234`).
1. Or create `.changelog/<short-slug>.md` directly:

   ```markdown
   ---
   packages: [root-cms]
   pr: 1234
   ---

   add dark theme to CMS
   ```

   Frontmatter is optional. By default, releases perform a `patch` bump. Add `bump: minor` or `bump: major` to the frontmatter if the change requires a minor or major release.
1. Commit and push the new `.changelog/<short-slug>.md` file to your PR branch.

## Releases and Branching

See [RELEASING.md](./RELEASING.md) for how releases, changelog compilation, minor/major bumps, alpha/beta prereleases, and maintenance branches work.
