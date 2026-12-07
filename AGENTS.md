## Project Structure

- `packages/root` (**@blinkk/root**) — the core framework.
- `packages/root-cms` (**@blinkk/root-cms**) — the CMS integration. Most changes
  land here, and mostly in `ui/`.
- Also in `packages/`: `create-root` (scaffolding CLI), `root-password-protect`,
  and `eslint-config-root` (deprecated, internal-only, not published).
- `docs/` — powers `rootjs.dev`. It's a real Root.js project (`@private/docs`)
  and the local playground for testing framework/CMS changes.
  Its product screenshots are rendered from code; see
  `docs/screenshots/README.md` to update them.
  Docs pages live in the site's CMS, not in Markdown; see
  `.claude/skills/rootjs-docs/SKILL.md` to add or edit them.
- `examples/` — example projects. `apps/` — internal, unpublished.

## Development

`pnpm` + `turbo` + `eslint`. Node 24 (`.node-version`); packages declare
`engines.node >= 24`.

### Building

Packages bundle with esbuild via `scripts/build-esbuild.ts` plus a per-package
`esbuild.config.json`. `dist/` is generated output — never edit it by hand.
`pnpm build` at the root only builds `--filter="@blinkk/*"`.

### Scripts

Standalone scripts (`scripts/`, `docs/scripts/`, etc.) are `.ts` files run
directly with `node` via Node's built-in type stripping, with no build step. Use
only erasable TypeScript syntax (no `enum`, `namespace`, or parameter
properties), use `import type` for type-only imports, and use `.ts` extensions
for relative imports.

### Testing

Tests use `vitest`. `pnpm test` builds first, then runs `turbo run test`.

- **root-cms unit tests run inside the Firestore emulator**
  (`firebase emulators:exec`, port 4107) and require a build first. Running bare
  `vitest` in that package fails confusingly. `firebase-tools` is not a
  workspace dependency: install it globally (`npm install -g firebase-tools`).
  The emulator needs a JDK, and `firebase-tools` >= 15 requires **Java 21 or
  above**.
- **Visual tests are a separate suite**: files named `*.visual.test.tsx`, run
  with `pnpm test:visual` (Playwright/Chromium). Goldens live in a colocated
  `__screenshots__/` (gitignored, local only); regenerate with
  `pnpm test:visual --update`.

#### What to test

Tests are a maintenance cost, so only add them for significant or core logic:
routing, rendering, schema/validation, security and permissions, data
marshaling, publishing, translations, and other non-trivial algorithms where a
regression would be costly or hard to notice.

- **Don't** add tests by default for every change, bug fix, or new component.
- **Don't** test trivial helpers, simple formatters, thin wrappers, constants,
  type shapes, or code whose behavior is obvious from reading it.
- **Don't** write tests that mostly assert on mocks, re-test third-party
  libraries (Preact, Mantine, Lexical, Firestore), or snapshot incidental UI.
- **Don't** add a new test file for a one-off edge case; extend an existing
  suite or skip it.
- Prefer a few tests covering real behavior over many tests enumerating every
  input permutation.

## Architecture Notes

### root-cms layers

- `core/` — node/server code (Firestore, plugin, API)
- `ui/` — the browser SPA (Preact). Most work happens here.
- `shared/` — isomorphic code safe for both.
- `browser-client/`, `cli/`, `signin/` — separate entry points.

Never import node-only `core/` code into `ui/`; put shared logic in `shared/`.

### root-cms `ui/` layout

- `main.tsx` — entry point (bundled as `dist/ui/ui.js`).
- `app/` — app shell: layout, route loading/errors, global error handling.
- `features/<name>/` — one folder per product area (`documents`, `releases`,
  `translations`, `assets`, …). Each holds its UI (`pages/`, `components/`,
  or flat when small) next to its hooks and data modules (e.g.
  `features/releases/release.ts`). Features may import from each other.
- `components/` — generic components shared across features.
- `hooks/`, `utils/` — cross-feature hooks and pure helpers only.
- `integrations/` — Google auth, GCS, Drive, Sheets.
- `styles/` — global CSS and the theme contract (`theme.css`).
- `types/` — ambient `.d.ts` shims.

### Virtual modules

`virtual:root/routes`, `virtual:root/schemas`, and `virtual:root/translations`
are generated at build time, marked `external` in the esbuild configs, and must
be stubbed in vitest (see `packages/root-cms/vitest.config.ts`).

### Firestore data model

```
Projects/{projectId}
  /Collections/{collectionId}/{Drafts|Published|Scheduled}/{slug}
  /Collections/{collectionId}/Drafts/{slug}/Versions/{timestamp}
  /Releases  /DataSources  /Translations  /Emails
```

Roles on the project doc: `ADMIN`, `EDITOR`, `CONTRIBUTOR`, `VIEWER` (see
`packages/root-cms/shared/security-rules.ts` and `packages/root-cms/core/security.ts`).

#### Firestore security rules

- `packages/root-cms/shared/security-rules.ts` is the source of truth for
  `FIRESTORE_RULES` and `FIRESTORE_RULES_VERSION`.
- The default catch-all `Projects/{project}/{collection}/{document=**}` allows
  reads for all project members (`userCanRead()`) and writes only for `ADMIN`
  and `EDITOR` (`userCanPublish()`).
- Before adding any new **client-side Firestore write** in `ui/`:
  1. Account for every role (`ADMIN`, `EDITOR`, `CONTRIBUTOR`, `VIEWER`) that
     can trigger it — including automatic/background writes (sign-in, presence,
     preferences).
  2. For `writeBatch()` and transactions, Firestore evaluates security rules on
     **every** operation in the batch, even deletes of non-existent docs.
  3. If `CONTRIBUTOR` or `VIEWER` can trigger the write, add an explicit `match`
     rule in `FIRESTORE_RULES` (or gate the UI on `testCanPublish` /
     `testIsAdmin`).
- When changing `FIRESTORE_RULES` permissions, bump `FIRESTORE_RULES_VERSION`,
  add emulator tests in `packages/root-cms/core/security.test.ts`, and update
  `packages/root-cms/README.md` and `docs/`.

### Root project layout

Applies to `docs/` and `examples/*`: `routes/` (file-based routing),
`collections/*.schema.ts`, `elements/<tag-name>/` (auto-registered),
`templates/<Name>/` (`.tsx` + `.schema.ts` + `.module.scss`), `bundles/`,
`plugins/`, `root.config.ts`. Schema APIs (`defineSchema`, `defineCollection`,
and field builders) come from `packages/root-cms/core/schema.ts`.

## Best Practices for Agents

### UI Development

- Avoid manually importing custom element definitions (these are collected by Root.js during the build process).
- The CMS UI is Preact + Tailwind, built from the primitives in
  `ui/primitives/`; `react`/`react-dom` alias to `@preact/compat`. **Read
  `packages/root-cms/ui/README.md` before changing the UI.** It covers tokens,
  class naming (utilities plus BEM hooks), mobile and accessibility rules.
- Mantine has been removed from the CMS UI; don't add it back. Build on the
  primitives instead.
- Components live at `<Name>/<Name>.tsx` (under `ui/components/`,
  `ui/primitives/`, or a feature's folder).
- Keep the startup bundle small: everything `ui/main.tsx` statically imports
  loads on every page, and `pnpm build:ui` fails if heavy packages reach it. Load
  heavy code with `lazyComponent()` (`ui/app/lazy-component.tsx`). Register
  context modals in `ui/app/app-modals.ts`, and import a modal's `useXModal`
  hook rather than the file with its component.
- Use `cn`/`joinClassNames` from `ui/utils/classes.js`, icons from
  `@tabler/icons-preact`, and notifications via `ui/utils/notifications.js`.

### Version Control & Contributions

- **Commit Messages**: Write clear, concise lowercase git summaries in the imperative mood (e.g. `add dark theme to CMS`, `fix contributor Firestore security rules`). Do not use conventional commit prefixes (`feat:`, `fix:`, `chore:`, etc.). Keep the first line in sync with the PR title and `.changelog/` entry.
- **Changelog Entries**: Create the PR first so it has a PR number, then add a file under `.changelog/` (via `pnpm change -- "<summary>" --packages <pkg> --pr <number>` or by creating `.changelog/<short-slug>.md` directly) referencing `pr: <number>` in frontmatter, and push it to the PR branch. Skip trivial cleanups, style tweaks, and docs-only changes. Use a single-line lowercase summary matching the first line of the commit message and PR title (with optional `packages: [root, root-cms]` frontmatter). Releases default to `patch`; only set `bump: minor` or `bump: major` when requested or warranted. See `RELEASING.md` for details.
- **Linting**: Run `pnpm lint` and ensure it passes.

### Code Conventions

- **Comments**: All comments (block and inline) MUST end in punctuation. Use block comments to describe interfaces and their fields, and to briefly describe new classes, hooks, and components. For very complex functionality, include a usage example. Avoid superfluous comments.
- **Imports**: Everything is ESM. Relative imports MUST use the `.js`
  extension, even from `.ts`/`.tsx` files. Import order is alphabetized and
  enforced by `import-x/order`.

### PR Instructions

- **Title**: Use the first line of the commit message.
