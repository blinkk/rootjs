# @blinkk/root-cms

> **Archived:** Releases after `4.6.2` are documented in the root [CHANGELOG.md](../../CHANGELOG.md).

## 4.6.2

### Patch Changes

- d63ec26: fix: add a min width to data source table columns so they don't get squeezed when a sheet has many columns
- Updated dependencies [ae7d12d]
  - @blinkk/root@4.6.2

## 4.6.1

### Patch Changes

- 7b8266d: feat: cache dependency graph metadata reads and coalesce in-flight loads
- cc4763d: feat: optimize translation loading, normalizeString, and BatchResponse.getTranslations
- a3476c9: feat: optimize request middlewares and route trie matching
- 594822c: feat: fast-path RichText HTML sanitization and inline component rendering
- c8f95cd: feat: enable shared read cache by default during root build
- 37bc90a: feat: deduplicate getStaticPaths across locales and use slug-only Firestore projections
- 0c017e7: feat: optimize build bundling, sourcemaps, and schema emission
- Updated dependencies [b78fabb]
- Updated dependencies [6251c60]
- Updated dependencies [4427bb7]
- Updated dependencies [1be9dda]
- Updated dependencies [251b2b9]
- Updated dependencies [5f53f5d]
- Updated dependencies [cc4763d]
- Updated dependencies [a3476c9]
- Updated dependencies [dc8423e]
- Updated dependencies [8c7ada9]
- Updated dependencies [c8f95cd]
- Updated dependencies [37bc90a]
- Updated dependencies [0c017e7]
- Updated dependencies [5f374a0]
  - @blinkk/root@4.6.1

## 4.5.2

### Patch Changes

- deae3d6: feat: add frame deeplinks, group selection, and session persistence to prototypes
- beb599a: feat: support file attachments and update Root AI badge in NewPrototypeModal
- fab8f32: feat: add frame rename, undo/redo, page seeding, and preview controls to prototypes
  - @blinkk/root@4.5.2

## 4.5.1

### Patch Changes

- 4f7ab73: fix: update Firestore security rules and UI permissions for contributor role
- 2587c8a: feat: add update-firebase-security-rules CLI command and dev startup check
- 28af3d8: fix: only auto-replace unmodified legacy security rules and support named databases in storage rules
  - @blinkk/root@4.5.1

## 4.4.1

### Patch Changes

- 26a826f: fix: keep toast notifications on screen when a modal opens or closes
- fefb49b: feat: add AI-powered UX prototyping workspace
  - @blinkk/root@4.4.1

## 4.3.7

### Patch Changes

- 8519735: feat: support syncing gsheet data sources in RootCMSClient with gcloud user credentials
  - @blinkk/root@4.3.7

## 4.3.6

### Patch Changes

- 5fdadb4: feat: bulk edit docs from the collection list
- 9fbb66b: fix: use `timestampToMillis` before `getTimeAgo` in `DocStatusBadges` and `TranslationsManagerPage`
- 114284a: feat: rich text task descriptions
  - @blinkk/root@4.3.6

## 4.3.5

### Patch Changes

- 7e0fce4: feat: add a built-in dark theme to the CMS
  - @blinkk/root@4.3.5

## 4.3.4

### Patch Changes

- cac1e8b: feat: add an option to also delete the underlying GCS files when deleting assets from the asset library
- 031ab76: fix: only expose the firebase config needed to sign in (`apiKey` and `authDomain`) on the sign-in page
- fcf25b3: feat: add a "show closed" switch to the tasks page
- e0612f0: fix: add a slight bounce to the end of the toast slide-in, as in Mantine
- 76cc3b9: fix: extract translation strings from rich text stored in `_array` notation instead of crashing the translations manager with "forEach is not a function"
  - @blinkk/root@4.3.4

## 4.3.3

### Patch Changes

- febd484: fix: keep the release id and description when the docs list changes in the release form
- 69d4b0f: fix: wrap the docs list controls below the collection title on narrow windows instead of squeezing the title
- 12572f6: fix: let the data table on the data source page expand to the full page width
- 2d0afe4: fix: slide toasts straight in from the right instead of diagonally
  - @blinkk/root@4.3.3

## 4.3.2

### Patch Changes

- 6312fef: fix: keep the chosen user when replacing a task's assignee or cc
- dcc2aa6: feat: show what changed in the action log when sharing settings are saved
- 6273aed: chore: use a more muted color palette for avatars without a profile photo
  - @blinkk/root@4.3.2

## 4.3.1

### Patch Changes

- f10c638: feat: show a random animated beet on the cms loading screen
- 3b5dd0f: feat: show recent actions as readable sentences, with a `label` option on `logAction()` for custom actions
- a6be4e9: feat: harden root ai writes with deeper validation and automatic repair of model output
- 731daf3: feat: load cms ai provider sdks on demand
- a6be4e9: feat: validate and normalize RootCMSClient draft writes by default, with `validate: false` to opt out
- 353371e: fix: speed up the edit translations modal on large documents
- a3acde5: feat: reduce the cms initial load time by trimming the startup bundle
- bc24a52: feat: log task metadata changes as a single tasks.update_metadata action and use snake_case for all action ids
- 9b920b7: feat: rewrite the cms ui without mantine
- 4f98483: feat: redesign the create and edit data source pages
- a8c0ab0: feat: refresh the data source page with synced, published and changes views
- 815dfba: feat: show data sources as cards with a diff of unpublished changes
- d8cb42d: fix: removing array items (and paste, clear, undo) inside rich text block and inline component modals no longer throws "Cannot read properties of undefined (reading 'group')" (#1561)
- a0b6d5c: fix: skip deprecated fields when generating default values for new docs, oneOf types and rich text blocks (#1560)
- 5f59266: fix: stop stale rich text echoes from scrambling typed text
- c8f8ba9: feat: add a root-cms-email-setup agent skill for deploying the email notification service
- f425d0b: feat: add a root-cms-theme agent skill for generating cms themes
- ad1345f: fix: support large search indexes and show background job failures to admins
- 6f71d3a: feat: show names, last login and role help text in the cms share settings users and groups
  - @blinkk/root@4.3.1

## 4.2.2

### Patch Changes

- 696e8c8: fix: store release rollback snapshots without nesting the previous data, so releases with deeply nested docs no longer fail to publish with "Property previous contains an invalid nested entity"
  - @blinkk/root@4.2.2

## 4.2.1

### Patch Changes

- 4dea899: feat: add `maxItems` option to array fields
- d3badc3: fix: keep doc scheduling state in sync when unpublishing, discarding edits, archiving or locking a scheduled doc, require unscheduling before unpublishing, and show a hint when editing a scheduled doc (#1550)
- 92ecad4: fix: inline the cms "Loading..." screen styles so it's never unstyled when the stylesheet fails to load
- d4ace2e: feat: support localized field values in root ai
- d4ace2e: feat: add localized field values to the cms editor
- 1f1a3a0: feat: resolve localized field values in cms routes
- 31ed6f6: feat: add `resolveSite` option for serving multiple sites from one deployment
- 518035c: feat: port translations from the field translations modal
- 0b264d2: feat: add root ai and a changes view to the release page
- c708178: feat: add the ability to roll back a published release
- 79ecfe1: fix: log root ai doc edits to the action log
- 84d387e: feat: add custom tools and skills for root ai
- e58089b: feat: add a root-dev-setup agent skill for setting up a cloned project
- 496ec59: feat: default the tasks page to the board layout and cap board column width
- 183ae7f: feat: refresh the task details page, add anytime/asap target launches, and show user display names
- 228aec1: feat: add task sorting and drag/drop status changes to the tasks board
- 9f966a3: feat: refresh the tasks page with a grouped list and a new task composer
- d41aeeb: feat: add error ids, copyable error details and an error log for cms ui errors
  - @blinkk/root@4.2.1

## 4.1.2

### Patch Changes

- Updated dependencies [3521faa]
  - @blinkk/root@4.1.2

## 4.1.1

### Patch Changes

- 930386c: feat: add image cropping to the asset library
- ecd468e: feat: add a Markdown format for CMS change proposals
- fbf3994: feat: add an AI transform option to the port translations modal
- 1132ad2: feat: add `showWhen` to conditionally show fields based on a sibling field's value
- Updated dependencies [9a84939]
  - @blinkk/root@4.1.1

## 4.0.1

### Patch Changes

- a12a1b4: feat: show asset library file paths in the action logs
- b563767: feat: open the component picker when adding items to arrays of oneOf picker fields
- 6e589b8: feat: add getDoc(), getQuery() and getDataSource() getters to BatchResponse
- 0d40d44: feat: attribute root-cms cli edits to the gcloud user and record them in the action logs
- 19f9cee: feat: add asset library uploads to the cms client and cli
- 9e61168: feat: show an onboarding message on the cms home page for new projects
- fcf63b1: feat: remove "Root.js" suffix from cms page titles
- 1764aca: feat: load createRoute() data with a batch request and add a resolveLocale() option
- 745fbac: fix: stop createRoute() from always loading "common" translations
- 924434a: feat: add getMode, getSlug, resolveDoc, translate and other createRoute() options
- cf1ed61: feat: add an in-memory read cache and cacheControl option to createRoute()
- 4a2317b: feat: add a human-friendly changes view to the doc diff
- 06c5408: feat: show who is editing each field in the doc editor
- 4b1682a: feat: speed up the v1 -> v2 translations migration, prune unused strings, and resume failed runs
- ca66b38: fix: show rich text field history as readable text with highlighted changes
- 75cda59: feat: redesign the global search modal to match the rest of the cms
- 1764aca: fix: never cache redirects from createRoute() and trailing slash handling
- 83464de: feat: add a tool to port translations from another source string
- d411e52: feat: redesign the publish modal with an on-demand diff and ai summary
- 5dcc7c0: feat: add an empty state to the releases page
- c511469: feat: let Root AI read suggested edits and the suggested version of Google Docs
- 8dbc93c: feat: let Root AI edit Google Sheets, Docs and Slides, and add and reply to comments
- 330d9c0: feat: add a root-cms-setup agent skill for setting up a new site with the cms
- 13c955c: feat: add `root-cms setup` wizard for Google Cloud and offer it from create-root
- 1536a2f: feat: rebrand the CMS UI to Root.js
- b8d4112: feat: add a root-v4-upgrade agent skill and a `root-cms translations.migrate` command
- f6bb131: feat: show progress bars and summary tables in the v1 -> v2 translations migration
- 0ced41c: fix: ignore collection-level tags in the v1 -> v2 translations migration
- 82ec7ad: feat: make the v2 translations manager opt-in again
- Updated dependencies [924434a]
- Updated dependencies [1764aca]
  - @blinkk/root@4.0.1

## 3.5.3

### Patch Changes

- e75a1de: fix: preview docs created by a change proposal at nested slugs (e.g. `docs/api/foo`)
- 13a7c0d: fix: support editing translations for fields inside rich text block and inline components
- Updated dependencies [afd22ee]
  - @blinkk/root@3.5.3

## 3.5.2

### Patch Changes

- a494a1c: feat: add "open task" button to task manager action logs
- 0fbfd95: feat: show locale changes in the doc diff viewer
- f515c03: fix: drop support for retired imagen image models
- bfebd16: feat: flexible image cropping with aspect ratios and recommended aspect ratio warnings
- d35cacd: feat: pin field comment threads to a draggable floating window
- f515c03: feat: add a google slides tool to root ai and update ai sdk deps
- 837a7e8: chore: update third-party dependencies
- Updated dependencies [837a7e8]
  - @blinkk/root@3.5.2

## 3.5.1

### Patch Changes

- 0796524: feat: add a folder-level "preserve filenames" setting to the asset manager
- 281c4ef: feat: theme stylesheet hook (experimental)
- 901560a: fix: reset the document editor when navigating between documents
- 9df1c9a: feat: add field comments to the doc editor
- 5173af1: feat: password field
- fc7e30c: feat: let the preview pane switch the edited doc
  - @blinkk/root@3.5.1

## 3.4.11

### Patch Changes

- e7ed34e: feat: surface AI provider errors in Root AI chats and add a retry button
- 379dc94: fix: replace same-named files in place when uploading to the asset library
- 3b67346: fix: don't query firestore in useDocsList before a collection is selected
- fb3a754: feat: add filter chips, deep links, and scrolling to the global search
- 24ed0cd: feat: add google-vertex ai model provider
- 5ac3193: feat: honor i18n.fallbacks in v1 translations and export resolveLocaleFallbacks
- 47cde82: fix: clean up query params in the doc preview url
- a3056bb: feat: add a search filter to the rich text components dropdown
  - @blinkk/root@3.4.11

## 3.4.10

### Patch Changes

- 16c99a2: fix: keep the "open in new tab" checkbox checked when editing a link
- 8f67372: fix: scroll long components dropdown in the rich text toolbar
- de3627e: feat: move reset sign-in into the Site Admin settings section
  - @blinkk/root@3.4.10

## 3.4.9

### Patch Changes

- 9a3adf0: fix: flush rich text editors when draft edits are discarded
- 677cc68: fix: refresh release badges when releases are updated
- 26637b4: fix: respect the compact view options in the doc picker modal
- f78db94: feat: add CMS change proposals for reviewing AI content edits before applying
- aa4c3b8: feat: warn when content approaches Firestore's 20-level field nesting limit
- 68af507: feat: add user autocomplete to the task assignee and cc fields
- e75ac0a: fix: honor the `preserveFilename` option in the file field
- 75dc554: fix: keep tooltip targets from shifting when the tooltip opens
  - @blinkk/root@3.4.9

## 3.4.8

### Patch Changes

- 709e0b8: fix: default sys.locales when overwriting a doc without locales
- 42d56d3: feat: add required publishing checks configurable per collection
- 513a563: fix: index content nested inside oneOf fields in site-wide search
- 36be4af: feat: add paragraph size variants to the richtext editor
- e5f4687: fix: remove blank paragraphs when pasting into the rich text editor
- f73f972: feat: various polish features for CMS tasks
- 0e299f4: fix: remember the asset picker folder per tab session
- Updated dependencies [85ab684]
  - @blinkk/root@3.4.8

## 3.4.7

### Patch Changes

- 8a91744: fix: let admins reset a user's stale Google sign-in link
- 80e7979: fix: don't log rejected sign-in tokens as server errors
- 8b2a925: feat: warn and recursively delete non-empty asset folders
- debc101: fix: sort JSON metadata keys immediately after their parent key
- 1f67252: fix: send CSV imports as plain text instead of multipart/form-data
- Updated dependencies [6f26b68]
  - @blinkk/root@3.4.7

## 3.4.6

### Patch Changes

- ad22b0e: fix: show files uploaded into an asset library folder
- 0cf3c4b: fix: navigate to the new doc after "copy doc"
- 6a23fa8: feat: sort the asset library by name or modified date
- 2582577: feat: add a "Publish" action to the collection list
  - @blinkk/root@3.4.6

## 3.4.5

### Patch Changes

- 38e50ce: fix: update assets in place when a synced file is replaced at the source
- 813d75f: feat: sign users back in automatically instead of showing the sign-in screen
- 45497ad: feat: add AI tools for reading Google Docs and Sheets
  - @blinkk/root@3.4.5

## 3.4.4

### Patch Changes

- Updated dependencies [34f23d7]
  - @blinkk/root@3.4.4

## 3.4.3

### Patch Changes

- Updated dependencies [c3f5733]
  - @blinkk/root@3.4.3

## 3.4.2

### Patch Changes

- 4b48b99: fix: default `listDocs()` ordering to slug instead of `sys.sortKey`
- a344071: feat: add a preview image fit option to collections
- 9105a2f: fix: pass the editor context to lexical editor state reads
- 30a700b: fix: surface uncaught errors in the UI as notifications
  - @blinkk/root@3.4.2

## 3.4.1

### Patch Changes

- 8ef8320: fix: cache and bound schema pattern resolution to prevent dev server OOMs
- f50e276: feat: add "edit with ai" for image fields
- dde79be: feat: support folder uploads in the asset library
- 693e63e: feat: add `grid` data format for csv-style data source sync
- 8c85921: chore: update major third-party dependencies
- Updated dependencies [4166a8d]
- Updated dependencies [a74901c]
- Updated dependencies [8c85921]
  - @blinkk/root@3.4.1

## 3.3.1

### Patch Changes

- c4b8dce: chore: require node 24 and build for the node24 target
- 0eafb75: fix: memory leak in the dev schema watcher that regenerates root-cms.d.ts
- 2cc5ec0: fix: apply the cms doc editor deeplink on client-side url changes
- 18c25df: feat: sync page navigations across the cms preview panes when comparing viewports
- Updated dependencies [c4b8dce]
- Updated dependencies [b8a0d3a]
  - @blinkk/root@3.3.1

## 3.2.2

### Patch Changes

- 021e094: feat: add a progress bar and a richer summary to the asset library sync ui
- 2fe2d25: feat: show the server build timestamp in a tooltip on the cms version number
- 9e348bc: feat: add an expand/collapse toggle to the cms sidebar
  - @blinkk/root@3.2.2

## 3.2.1

### Patch Changes

- 6633d7a: fix: skip hidden and OS junk files (.DS_Store, Thumbs.db, etc) in asset library syncs
- 0f8c27b: fix: remove limit on the number of docs in a release
- 064a281: feat: add email notifications service for cms action logs
- 5f5786a: feat: v2 translations manager with fallback chains
- 8c7787d: feat: add tools to root ai for creating and editing releases
- 0133b2c: feat: add opt-in dependency graph api for tracking reference field usages between docs
- 93ebc02: fix: prevent undefined values from reaching firestore
- 6e57234: feat: undo/redo field edits in the doc editor
- 28b0d11: fix: update the dependency graph at publish time to avoid stale references
  - @blinkk/root@3.2.1

## 3.1.10

### Patch Changes

- 5788efa: feat: add custom document ordering to collections
  - @blinkk/root@3.1.10

## 3.1.9

### Patch Changes

- 7745afe: fix: add error handling and timeouts to all CMS loading indicators
- 479feb7: feat: ai-friendly root-cms client CLI commands and agent skill
  - @blinkk/root@3.1.9

## 3.1.8

### Patch Changes

- 34cfb5d: feat: add middleware for requiring cms login
- 6961b0c: fix: prevent the CMS loading screen from hanging indefinitely
- c889552: feat: sync exportable assets from Figma into asset library folders
- 7a7261a: feat: add google drive asset sync provider to asset library
  - @blinkk/root@3.1.8

## 3.1.7

### Patch Changes

- b71daa9: fix: remount sidebar tool iframe when switching tools
  - @blinkk/root@3.1.7

## 3.1.6

### Patch Changes

- eee7bc9: feat: add user role to auth object
- 45480ad: chore: switch to experimentalAutoDetectLongPolling
- e116632: feat: add support for tel: and sms: URL schemes in sanitizer
- 8db3f16: feat: sync sidebar tool location with cms url
- 282d013: feat: add cron expression support for data source scheduling
- Updated dependencies [eee7bc9]
  - @blinkk/root@3.1.6

## 3.1.5

### Patch Changes

- e1d769e: fix: short-circuit getDoc/getRawDoc for oversized slugs
- 375b75d: fix: ignore global cmd+k search hotkey in richtext fields
- cc6a95c: feat: add a compact document listing view to the CMS
- 30bea99: feat: add source/reference support for select fields
- Updated dependencies [1d17349]
- Updated dependencies [692b957]
  - @blinkk/root@3.1.5

## 3.1.4

### Patch Changes

- e1ab175: fix: stream ai chat directly from browser to provider
- a6106e2: feat: add compare viewports to cms preview
- Updated dependencies [dde0f27]
  - @blinkk/root@3.1.4

## 3.1.3

### Patch Changes

- 510d76f: fix: limit strings extracted in translations modal
- 1569910: feat: add pagination to asset library page
- Updated dependencies [c91caf0]
  - @blinkk/root@3.1.3

## 3.1.2

### Patch Changes

- 5028a70: fix: show AI alt text button when top-level ai config is set
- 3ff0727: feat: add `i18n.translationLanguages` config to map root locales to translation languages
- Updated dependencies [d931e51]
- Updated dependencies [edb7772]
- Updated dependencies [3ff0727]
  - @blinkk/root@3.1.2

## 3.1.1

### Patch Changes

- 0cac125: feat: asset manager for uploading and organizing project assets
- 108b2a6: feat: add `@blinkk/root-cms/browser-client` for embedding cms tools
- 8f65a3f: feat: add embeddable Root AI route for iframe/pop-up embedding
- c8a9f6d: feat: add headless doc editor mode for embedding via iframe/pop-up
- 3b92f15: fix: add route import failure recovery with automatic page reload
- Updated dependencies [2dbff86]
- Updated dependencies [cdc3aa4]
- Updated dependencies [005ee08]
  - @blinkk/root@3.1.1

## 3.0.6

### Patch Changes

- 5c0ebec: fix: prevent gzip buffering of AI chat streaming responses
- c17d6e4: feat: support markdown formatting in release descriptions
- 6a38a67: feat: add `excludeLocalesFromTranslations` config to exclude locales from translation import/export
- Updated dependencies [9b76e19]
- Updated dependencies [3761126]
  - @blinkk/root@3.0.6

## 3.0.5

### Patch Changes

- f27dbe2: fix: update the reload url used by the iframe preview
- f66000c: feat: add `autoSlug` option to auto-fill new doc slugs
- 863dec6: fix: separate global user roles from group-derived roles
- Updated dependencies [7474983]
  - @blinkk/root@3.0.5

## 3.0.4

### Patch Changes

- d9f8cd8: feat: add context menu to drawers
- Updated dependencies [611d858]
  - @blinkk/root@3.0.4

## 3.0.3

### Patch Changes

- 2ef4479: fix: fix array field rendering in rich text component modal
- f1c5eaf: feat: add doc_edit AI tool for batch draft edits
- acba131: fix: guard against non-array fields using \_array notation
- 5f6b4f1: fix: harden and clarify AI system prompts
- 8a54923: fix: hide archived data sources from release selection modal
- Updated dependencies [e3970a7]
- Updated dependencies [d68fb2c]
- Updated dependencies [1ad324c]
  - @blinkk/root@3.0.3

## 3.0.2

### Patch Changes

- Updated dependencies [19d81d51]
- Updated dependencies [ead5f31f]
  - @blinkk/root@3.0.2

## 3.0.1

### Patch Changes

- 7d492821: fix: fix cmd+f searchability of collapsed array items
- aef77ddd: chore: root ai style tweaks
- d9e013b0: feat: improve plan and excute flow in root ai
- f930a90c: feat: refactor root ai with streaming, logic/reasoning, and tool calling
- c9d988e1: feat: add mock OpenAI-compatible LLM server for local UI testing
- 2a7212c4: feat: expand cmd+k search to jump to cms objects and recent views
- a57eb0a8: fix: improve ai network payload issues via server-side calls
- f61fcd68: fix: improve array path handling in doc_updateField tool
- b0967de6: feat: add document editor search panel
- 12b1e2c6: feat: add picker variant + presets to schema.oneOf()
- 76fea4ec: feat: add task manager ui
- fd7c0c90: feat: add Root AI side panel to document page
- a4bad35a: feat: add permission groups for role-based access control to collections
- 0c8af595: feat: add user avatars and @mention autocomplete for task comments
- 3952727d: fix: improve doc editor rendering performance
- 9d316222: feat: add global search bar to top right of CMS UI
- 83871448: feat: upgrade to vite v8
- Updated dependencies [3b1db9e1]
- Updated dependencies [83871448]
  - @blinkk/root@3.0.1

## 3.0.1-beta.9

### Patch Changes

- aef77ddd: chore: root ai style tweaks
  - @blinkk/root@3.0.1-beta.9

## 3.0.1-beta.8

### Patch Changes

- 7d492821: fix: fix cmd+f searchability of collapsed array items
  - @blinkk/root@3.0.1-beta.8

## 3.0.1-beta.7

### Patch Changes

- 3952727d: fix: improve doc editor rendering performance
  - @blinkk/root@3.0.1-beta.7

## 3.0.1-beta.6

### Patch Changes

- fd7c0c90: feat: add Root AI side panel to document page
  - @blinkk/root@3.0.1-beta.6

## 3.0.1-beta.5

### Patch Changes

- c9d988e1: feat: add mock OpenAI-compatible LLM server for local UI testing
  - @blinkk/root@3.0.1-beta.5

## 3.0.1-beta.4

### Patch Changes

- a57eb0a8: fix: improve ai network payload issues via server-side calls
  - @blinkk/root@3.0.1-beta.4

## 3.0.1-beta.3

### Patch Changes

- d9e013b0: feat: improve plan and excute flow in root ai
- f61fcd68: fix: improve array path handling in doc_updateField tool
  - @blinkk/root@3.0.1-beta.3

## 3.0.1-beta.2

### Patch Changes

- f930a90c: feat: refactor root ai with streaming, logic/reasoning, and tool calling
- a4bad35a: feat: add permission groups for role-based access control to collections
  - @blinkk/root@3.0.1-beta.2

## 3.0.1-alpha.1

### Patch Changes

- 2a7212c4: feat: expand cmd+k search to jump to cms objects and recent views
- b0967de6: feat: add document editor search panel (#1083)
- 12b1e2c6: feat: add picker variant + presets to schema.oneOf() (#1084)
- 76fea4ec: feat: add task manager ui
- 0c8af595: feat: add user avatars and @mention autocomplete for task comments
- 9d316222: feat: add global search bar to top right of CMS UI
  - @blinkk/root@3.0.1-alpha.1

## 3.0.1-alpha.0

### Patch Changes

- 94a00f57: feat: allow translations plugins to customize import message and color
- f79b7c93: feat: add pagination to version history modal #1021
- 83871448: feat: upgrade to vite v8
- Updated dependencies [69dd792b]
- Updated dependencies [3b1db9e1]
- Updated dependencies [83871448]
  - @blinkk/root@3.0.1-alpha.0

## 2.5.17

### Patch Changes

- 86359bb9: feat: add defaultOpen option to ArrayField (#1061)
- 9d96d542: fix: propagate context to RichText inline components (#1060)
- 4bd42e1f: fix: refresh docs list when doc is copied
  - @blinkk/root@2.5.17

## 2.5.16

### Patch Changes

- 1633812a: feat: add ability to unpublish data sources
- 149f76ee: feat: make publishing lock badge clickable to edit or remove #1039
- 11ba4d07: fix: clone schemas before walking in convertOneOfTypes
  - @blinkk/root@2.5.16

## 2.5.15

### Patch Changes

- 257bea1c: feat: add ability to archive data sources #1033
- f55c2c09: fix: fix copy doc "overwrite" button
- e8f81185: feat: add ability to archive docs #1032
  - @blinkk/root@2.5.15

## 2.5.14

### Patch Changes

- 94a00f57: feat: allow translations plugins to customize import message and color
- f79b7c93: feat: add pagination to version history modal #1021
- Updated dependencies [69dd792b]
  - @blinkk/root@2.5.14

## 2.5.13

### Patch Changes

- f4e211f5: fix: fix iframe visibility timeout handling#1015
  - @blinkk/root@2.5.13

## 2.5.12

### Patch Changes

- 1e69e4ce: fix: optimize performance on document page#1014
- c1211c39: feat: add prune unused strings to translation tools#1012
  - @blinkk/root@2.5.12

## 2.5.11

### Patch Changes

- cba94588: fix: prevent infinite re-renders with useQueryParam
- 7a09ad76: fix: fix quick edit button error
  - @blinkk/root@2.5.11

## 2.5.10

### Patch Changes

- e524ecfc: feat: add variant: json support to string fields
- 21687214: feat: add cron support to data sources
- a86f9b09: feat: add custom translations providers with import/export
  - @blinkk/root@2.5.10

## 2.5.9

### Patch Changes

- 25a53b79: fix: minor bug fixes
  - @blinkk/root@2.5.9

## 2.5.8

### Patch Changes

- 9320bfed: feat: add checks for doc validations
- 15d6db04: fix: handle body-parser errors gracefully
- 62362819: fix: skip SSE connection on non-localhost environments
- 1e53094d: feat: add translation string field history viewer
- d8b4d261: feat: add history view to translations modal (#972)
- f7538738: feat: add release badges to doc status badges
- 61cf405f: fix: clean up links pasted from google docs
  - @blinkk/root@2.5.8

## 2.5.7

### Patch Changes

- bfa4e410: feat: add polish and features to localization modal
  - @blinkk/root@2.5.7

## 2.5.6

### Patch Changes

- 3a3beab3: feat: add usePageTitle hook and set page titles
- 42b88148: feat: show referenced docs with unpublished changes in publish modal
- ed26ccc9: fix: apply tags across documents simultaneously
  - @blinkk/root@2.5.6

## 2.5.5

### Patch Changes

- 745e2ce7: feat: add `itemDefault` for array fields
- 762db437: feat: add root-cms cli command to get/set docs to/from filesystem
- e756ccde: refactor: switch from `preact-router` to `preact-iso`
  - @blinkk/root@2.5.5

## 2.5.4

### Patch Changes

- 290d7f22: feat: add quick edit modal for reference fields
- 7155bdef: feat: add keyboard shortcut to redirect to dev server (#932)
- e039a74b: feat: enable paste for empty array fields
- 1fccd23a: feat: add release archiving and status filters
- Updated dependencies [1fbaa7a2]
- Updated dependencies [d6f8bc52]
  - @blinkk/root@2.5.4

## 2.5.3

### Patch Changes

- 79b9cabe: feat: add minimalBranding option for cms (#915)
  - @blinkk/root@2.5.3

## 2.5.2

### Patch Changes

- 6738d032: feat: add button for appending tag to a doc's string
  - @blinkk/root@2.5.2

## 2.5.1

### Patch Changes

- 37082a54: feat: add unpublishDocs to cms client
- c1054c29: feat: update file upload field on assets page
- b378fca6: feat: add clickable sheets icon to data sources table (#890)
- f6f66b8a: feat: add publish message support
- 8ad7d907: feat: add translation metadata and quick ai translations
- 3924e235: feat: implement glob for schema pattern resolution
  - @blinkk/root@2.5.1

## 2.4.10

### Patch Changes

- 2088ceff: feat: add contributor role
- 00968342: feat: add ability to paste google drive url
- 39751cdd: feat: add ability to bulk edit translation tags
- 7277c011: feat: add image editing functionality
  - @blinkk/root@2.4.10

## 2.4.9

### Patch Changes

- 04a78526: fix: add auth check to sse api endpoint
  - @blinkk/root@2.4.9

## 2.4.8

### Patch Changes

- ee179be9: fix: fix gemini-3-flash-preview model api calls
  - @blinkk/root@2.4.8

## 2.4.7

### Patch Changes

- f4fd45bd: feat: add gemini 3 models to root ai (#873)
- 98d8d7df: feat: add task manager db calls (#870)
  - @blinkk/root@2.4.7

## 2.4.6

### Patch Changes

- 831c2292: feat: add import/export cli
  - @blinkk/root@2.4.6

## 2.4.5

### Patch Changes

- 2a81c859: fix: lexical embedded blocks that use arrays
- ae8edd61: feat: add paste support for images in lexical editor
- fb58298f: feat: add ability to specify timezone on datetimefield
  - @blinkk/root@2.4.5

## 2.4.4

### Patch Changes

- 10cd114a: feat: improve doc picker modal
- 37654063: feat: add keyboard shortcuts for cut/copy/paste/delete in array field #846
- 33504bf9: feat: add support for "group" field on collections (#833)
- 19f95b76: feat: highlight special chars in StringField and RichTextField (#837)
- 31f074ed: feat: implement robust translations table
- 80eee7e3: feat: add sign out menu #843
- 75e967ee: feat: add ai-generated image placeholder feature
- 52a216ea: fix: remove preview pane for url-less collections (#829)
  - @blinkk/root@2.4.4

## 2.4.3

### Patch Changes

- 3462e94d: fix: fix lexical custom component modal stacking order (#822)
- 187c40a2: feat: add extra formatting options to lexical editor (#816)
- 0a991234: feat: add ability to customize quick links with action log (#819)
  - @blinkk/root@2.4.3

## 2.4.2

### Patch Changes

- 7f5736db: fix: fix lexical custom block components
  - @blinkk/root@2.4.2

## 2.4.1

### Patch Changes

- 039417cb: feat: update lexical editor to be the default rte (#803)
  - @blinkk/root@2.4.1

## 2.3.3

### Patch Changes

- febab770: feat: add stretch button
  - @blinkk/root@2.3.3

## 2.3.2

### Patch Changes

- 399ce96a: feat: support inline components in lexical editor (#791)
  - @blinkk/root@2.3.2

## 2.3.1

### Patch Changes

- Updated dependencies [d935637b]
  - @blinkk/root@2.3.1

## 2.2.13

### Patch Changes

- Updated dependencies [740c53d7]
  - @blinkk/root@2.2.13

## 2.2.12

### Patch Changes

- 16898aef: fix: fix array preview index placeholders (#792)
- 0da26dac: feat: add autosize option to richtext fields (#794)
  - @blinkk/root@2.2.12

## 2.2.11

### Patch Changes

- 4e14f101: fix: fix startup race condition with lexical editor
- bdc3f1a0: feat: support custom blocks in lexical editor (#787)
  - @blinkk/root@2.2.11

## 2.2.10

### Patch Changes

- 0f781131: fix: style issue obscuring buttons on doc editor
  - @blinkk/root@2.2.10

## 2.2.9

### Patch Changes

- Updated dependencies [e5781852]
  - @blinkk/root@2.2.9

## 2.2.8

### Patch Changes

- 0633f304: feat: add externalUrl option to sidebar tools (#778)
  - @blinkk/root@2.2.8

## 2.2.7

### Patch Changes

- 3e683e28: feat: allow hiding built-in sidebar tools (#776)
- cc1c51df: feat: support cms sidebar tool shortcuts (#775)
  - @blinkk/root@2.2.7

## 2.2.6

### Patch Changes

- 9b40048d: fix: fix "edit json" on doc fields (#771)
  - @blinkk/root@2.2.6

## 2.2.5

### Patch Changes

- 8479d8e7: fix: render markdown for ai summary (#765)
  - @blinkk/root@2.2.5

## 2.2.4

### Patch Changes

- 670a0189: fix: fix edit json with datetime fields (#764)
- 0b588898: fix: fetch doc diff data on server (#762)
  - @blinkk/root@2.2.4

## 2.2.3

### Patch Changes

- 9b0c57d2: feat: preserve doc preview locale with url param (#758)
- 33a262e7: feat: add createRoute() for creating cms-powered routes (#753)
- fd93f248: feat: support mp4s as doc preview image (#761)
  - @blinkk/root@2.2.3

## 2.2.2

### Patch Changes

- 4370cbe6: feat: allow filtering by locale in the translations page (#754)
- ce602764: feat: enable drag and drop reordering in references field (#752)
- e40d0380: feat: add ai summary to publish doc modal (#756)
- 26f92d95: feat: copy versions to new docs (#751)
  - @blinkk/root@2.2.2

## 2.2.1

### Patch Changes

- 27cf0921: chore: bump alpha version
- fe2ef212: chore: bump major version to 2.2.0
- 56ad0f50: fix: improve re-render perf with doc editor (#740)
- 257fdbd3: chore: reduce boilerplate in field state management (#744)
- a3b1cd1c: feat: add preview text for richtext data (#737)
- 04d8df7a: fix: support preview image fallback arrays (#734)
- eb7594dd: feat: add server-sent events for schema changes (#732)
- dcca9af4: fix: replace `undefined` with `deleteField()` (#745)
- 68f05250: fix: fix race conditions with lexical editor (#743)
- 38b93e21: chore: remove vite transformation from cms ui (#730)
- 830636e0: feat: add support for array values in preview text (#749)
- 6ea64f8e: chore: update core deps (vite, express, sass, etc.) (#728)
- 796870b3: fix: fix realtime array preview changes (#742)
- Updated dependencies [27cf0921]
- Updated dependencies [fe2ef212]
- Updated dependencies [b0c69084]
- Updated dependencies [6ea64f8e]
- Updated dependencies [bf3cbaf1]
  - @blinkk/root@2.2.1

## 2.2.1-alpha.7

### Patch Changes

- 55cf8c2: fix: replace `undefined` with `deleteField()` (#745)
  - @blinkk/root@2.2.1-alpha.7

## 2.2.1-alpha.6

### Patch Changes

- 6f70e5a: chore: reduce boilerplate in field state management (#744)
  - @blinkk/root@2.2.1-alpha.6

## 2.2.1-alpha.5

### Patch Changes

- 995623a: fix: fix race conditions with lexical editor (#743)
  - @blinkk/root@2.2.1-alpha.5

## 2.2.1-alpha.4

### Patch Changes

- fb91226: fix: fix realtime array preview changes (#742)
  - @blinkk/root@2.2.1-alpha.4

## 2.2.1-alpha.3

### Patch Changes

- 8db4242: fix: improve re-render perf with doc editor (#740)
- a3b1cd1: feat: add preview text for richtext data (#737)
- 04d8df7: fix: support preview image fallback arrays (#734)
  - @blinkk/root@2.2.1-alpha.3

## 2.2.1-alpha.2

### Patch Changes

- Updated dependencies [9c29b32]
  - @blinkk/root@2.2.1-alpha.2

## 2.2.1-alpha.1

### Patch Changes

- chore: bump alpha version
- Updated dependencies
  - @blinkk/root@2.2.1-alpha.1

## 2.2.1-alpha.0

### Patch Changes

- 4fed313: chore: bump major version to 2.2.0
- 606a848: feat: add server-sent events for schema changes (#732)
- c1cd14f: chore: remove vite transformation from cms ui (#730)
- e60fa2e: chore: update core deps (vite, express, sass, etc.) (#728)
- Updated dependencies [4fed313]
- Updated dependencies [e0b3ca1]
- Updated dependencies [e60fa2e]
  - @blinkk/root@2.2.1-alpha.0

## 2.1.1

### Patch Changes

- e0c32a50: fix: resize iframe preview when the split panel resizes
- 7e704f5d: fix: preserve alt text when new files are uploaded
- 83b27258: fix: fix ui status badges when locking/unlocking docs
- ae3b1c42: feat: add custom sort options to schema.collection()
- f091260a: feat: pre-render collection schemas for prod
- 6bd997b9: feat: flatten oneof types in collection schemas
- 8ca7c658: feat: add references field
- Updated dependencies [f091260a]
  - @blinkk/root@2.1.1

## 2.0.10

### Patch Changes

- c037a4d6: fix: remove duplicate db snapshot callbacks
  - @blinkk/root@2.0.10

## 2.0.9

### Patch Changes

- e70aa38: chore: auto-scroll to first diff when making a change
  - @blinkk/root@2.0.9

## 2.0.8

### Patch Changes

- 6d1602a: revert: saving richtext data from edit flows (#669)
- 1f6fd26: revert: use deepEqual instead of timeSaved for lexical changes (#674)
- a6c3f4a: fix: optimize lookup of array preview values (#687)
- d2e0068: feat: handle pasting svg text
- 26fcd17: refactor: use navigator clipboard instead of virtual clipboard object
- 85d9f8a: fix: stabilize scroll position when using details element
  - @blinkk/root@2.0.8

## 2.0.7

### Patch Changes

- b6d8264: fix: add useCallback() and useMemo() everywhere (#683)
  - @blinkk/root@2.0.7

## 2.0.6

### Patch Changes

- f700f76: fix: fix issue with textarea focus requiring 2 clicks
- 91849a9: feat: add flag for disabling schema-level array previews
- 25790c9: fix: add visibility timeout for db watcher (#679)
  - @blinkk/root@2.0.6

## 2.0.5

### Patch Changes

- e440869: fix: enable textarea autosize only on focus (#676)
- bdee3bd: feat: add ability to request deeplinks from the iframe
- 1777b4c: fix: resize iframe when window resizes
- 7077f9e: feat: add site settings and google drive root folder
- d62461b: feat: add ai alt text generation
- 4c86827: fix: select input text for oneof dropdown on focus (#675)
- 51ae3e9: fix: improve usability of ai diff flow
- 840e252: fix: fix perf issue with translate modal (#673)
- a7cfe57: fix: use arrayMove for relocating array items with drag and drop
  - @blinkk/root@2.0.5

## 2.0.4

### Patch Changes

- 5a7c257: fix: preserve alt text when replacing a file
- 176482e: fix: handle stalled gcs uploads
- 8bece22: fix: fix image non-empty state on load
- fbee89d: fix: enable dropping over the file upload button
- Updated dependencies [f137e61]
  - @blinkk/root@2.0.4

## 2.0.3

### Patch Changes

- 898cd14: chore: small style updates to file field
- 479316a: feat: add json diff viewer inside the ai editor
  - @blinkk/root@2.0.3

## 2.0.2

### Patch Changes

- aa567c9: fix: default localization modal to non-EN locale
- fef188b: feat: add "edit with ai" modal
- 3b5a0e7: feat: add experiment for enabling lexical editor
  - @blinkk/root@2.0.2

## 2.0.1

### Patch Changes

- 7532310: fix: remove race condition with alt text changes
  - @blinkk/root@2.0.1

## 2.0.0

### Minor Changes

- 6cb8708: feat: allow configuring custom CMS favicon

### Patch Changes

- d040a4b: fix: array header sizing
- d040a4b: fix: array header preview sizing
- 67ade33: fix: save file/image drafts immediately on change"
- 690c057: refactor: use new file upload field
- 0cd68df: fix: upgrade genkit to fix ai features
  - @blinkk/root@2.0.0

## 1.4.14

### Patch Changes

- 0aead2a: feat: make array headers sticky when scrolling
- 63f923e: feat: add Z-A sort option
- 1f5a4e9: feat: add support for schema-level previews (and images)
- 5e5f615: feat: add drag and drop for arrays
- 0af870f: fix: polish deeplink behavior
- 3decc30: feat: add expand/collapse for cms preview
  - @blinkk/root@1.4.14

## 1.4.13

### Patch Changes

- eb41e5c: feat: add date field to doc editor
- Updated dependencies [7c0ccde]
- Updated dependencies [1860e81]
- Updated dependencies [714357b]
  - @blinkk/root@1.4.13

## 1.4.12

### Patch Changes

- a9e7564: fix: fix virtual clipboard
- 236b1df: feat: tag version when publishing docs
- 0f6b9c5: feat: add data source publishing to releases
  - @blinkk/root@1.4.12

## 1.4.11

### Patch Changes

- 07038b1: revert: improve local hmr experience
  - @blinkk/root@1.4.11

## 1.4.10

### Patch Changes

- 8704000: feat: improve local hmr experience
- 70fea5d: chore: increase default cache-control max-age
- Updated dependencies [8704000]
  - @blinkk/root@1.4.10

## 1.4.9

### Patch Changes

- 7d95baf: chore: suppress deprecated fields that are empty
  - @blinkk/root@1.4.9

## 1.4.8

### Patch Changes

- 9b2f49a: feat: add option to disable alt text (#579)
- 0c05ca6: feat: add v2 BatchRequest to v1 branch (#577)
- Updated dependencies [2b66318]
  - @blinkk/root@1.4.8

## 1.4.7

### Patch Changes

- 4f8c519: fix: preserve column headers in data sources (#574)
  - @blinkk/root@1.4.7

## 1.4.6

### Patch Changes

- 62dfdb0: feat: open reference field preview cards in new tab
- Updated dependencies [01d33c6]
  - @blinkk/root@1.4.6

## 1.4.5

### Patch Changes

- 66886f4: feat: add TranslationsManager from `v2` branch (#541)
- 51c7269: feat: add slugRegex config option for collections (#538)
- 4d1caab: fix: resize sheet request
- 808857b: feat: add autolock on edit (#540)
- Updated dependencies [c877834]
- Updated dependencies [501ab72]
  - @blinkk/root@1.4.5

## 1.4.4

### Patch Changes

- c777571: fix: fix race condition in richtext editor (#529)
- a9cb97d: fix: preserve tags when saving translations (#526)
- d95163c: fix: fix richtext editor destroy error (#528)
  - @blinkk/root@1.4.4

## 1.4.3

### Patch Changes

- c7c2a2c: feat: add NumberField
  - @blinkk/root@1.4.3

## 1.4.2

### Patch Changes

- b932dbc: fix: fix new doc creation
- b8fb390: fix: add id to serialized collection data #514
  - @blinkk/root@1.4.2

## 1.4.1

### Patch Changes

- 4949ba4: refactor: de-dupe schema.define() types in root-cms.d.ts #504
- 7525e3d: refactor: remove schema fields from ROOT_CTX #509
- 20629af: feat: add alt text to video files
- 04e9b83: fix: restrict scheduling to the future
  - this wasn't working previously
  - tidy up use of datetime-local across cms views

- 9d2bdaa: chore: manually bump versions to 1.4.0
- Updated dependencies [5a0248c]
- Updated dependencies [9d2bdaa]
  - @blinkk/root@1.4.1

## 1.3.27

### Patch Changes

- 72aabac: fix: improve arb download feature
  - @blinkk/root@1.3.27

## 1.3.26

### Patch Changes

- 04d78b7: chore: update editorjs deps
- 19b6032: fix: disallow scheduling in the past
  - @blinkk/root@1.3.26

## 1.3.25

### Patch Changes

- e6de711: feat: add gif support
  - @blinkk/root@1.3.25

## 1.3.24

### Patch Changes

- 0ef8abc: fix: remove sourcemap from cms static files
  - @blinkk/root@1.3.24

## 1.3.23

### Patch Changes

- Updated dependencies [f68d307]
  - @blinkk/root@1.3.23

## 1.3.22

### Patch Changes

- 5563d26: fix: update handling of oneOf type defs
  - @blinkk/root@1.3.22

## 1.3.21

### Patch Changes

- ede0a94: fix: output correct types for oneOf field
- c8d8450: feat: add hotkey support to array items in doc editor
- ed1e402: feat: add preliminary virtual clipboard
- 9eec99e: feat: allow array copy/paste between content docs
  - @blinkk/root@1.3.21

## 1.3.20

### Patch Changes

- Updated dependencies [efb90a3]
  - @blinkk/root@1.3.20

## 1.3.19

### Patch Changes

- Updated dependencies [dcd8ac7]
  - @blinkk/root@1.3.19

## 1.3.18

### Patch Changes

- Updated dependencies [e56685c]
  - @blinkk/root@1.3.18

## 1.3.17

### Patch Changes

- Updated dependencies [e73c1cc]
  - @blinkk/root@1.3.17

## 1.3.16

### Patch Changes

- Updated dependencies [0ad25d9]
  - @blinkk/root@1.3.16

## 1.3.15

### Patch Changes

- Updated dependencies [24d25f6]
  - @blinkk/root@1.3.15

## 1.3.14

### Patch Changes

- Updated dependencies [3829c8d]
- Updated dependencies [3b0e340]
- Updated dependencies [6e75e30]
  - @blinkk/root@1.3.14

## 1.3.13

### Patch Changes

- Updated dependencies [8022259]
- Updated dependencies [8022259]
  - @blinkk/root@1.3.13

## 1.3.13-debug.3

### Patch Changes

- Updated dependencies [cf9b8c2]
  - @blinkk/root@1.3.13-debug.3

## 1.3.13-debug.2

### Patch Changes

- Updated dependencies [30adc8c]
  - @blinkk/root@1.3.13-debug.2

## 1.3.13-debug.1

### Patch Changes

- Updated dependencies [edada31]
  - @blinkk/root@1.3.13-debug.1

## 1.3.13-debug.0

### Patch Changes

- Updated dependencies [84ff15d]
  - @blinkk/root@1.3.13-debug.0

## 1.3.12

### Patch Changes

- e217aea: feat: add option for listing raw docs
- Updated dependencies [e12001c]
  - @blinkk/root@1.3.12

## 1.3.11

### Patch Changes

- 9fe5fb9: feat: add "watch" option to cms config
  - @blinkk/root@1.3.11

## 1.3.10

### Patch Changes

- Updated dependencies [ec66e26]
  - @blinkk/root@1.3.10

## 1.3.9

### Patch Changes

- 2b27a86: fix: fix reference field when doc is deleted
- Updated dependencies [f1293f1]
  - @blinkk/root@1.3.9

## 1.3.8

### Patch Changes

- 494fef6: fix: fix sys overwrite when copying files
  - @blinkk/root@1.3.8

## 1.3.7

### Patch Changes

- e56a367: fix: preserve sys when copying a doc
  - @blinkk/root@1.3.7

## 1.3.6

### Patch Changes

- 1843988: chore: remove trailing nbsp from rich text lines
- Updated dependencies [43d6f94]
- Updated dependencies [1843988]
  - @blinkk/root@1.3.6

## 1.3.5

### Patch Changes

- Updated dependencies [c04e1ac]
  - @blinkk/root@1.3.5

## 1.3.4

### Patch Changes

- Updated dependencies [eb03a32]
  - @blinkk/root@1.3.4

## 1.3.3

### Patch Changes

- ec00ba1: build: minify root cms static files
- Updated dependencies [dd78a18]
  - @blinkk/root@1.3.3

## 1.3.2

### Patch Changes

- 750bfce: fix: remove query params from url path check
  - @blinkk/root@1.3.2

## 1.3.1

### Patch Changes

- a5a6ae6: fix: prevent unauthorized users from accessing cms ui
- c29d741: fix: avoid marshalling rich text data
- afef97c: chore: bump root package versions
- Updated dependencies [afef97c]
  - @blinkk/root@1.3.1

## 1.2.8

### Patch Changes

- 955e35b: fix: avoid excessive logging, add logLevel config
- Updated dependencies [3c78136]
  - @blinkk/root@1.2.8

## 1.2.7

### Patch Changes

- 344e5a0: fix: normalize iframe preview urls
  - @blinkk/root@1.2.7

## 1.2.6

### Patch Changes

- df9bcdf: feat: add video width/height to uploaded files
- ab483bb: feat: add saveDraftData() to cms client
- 1fd83dd: fix: fix doc deletes
  - @blinkk/root@1.2.6

## 1.2.5

### Patch Changes

- 840fb57: feat: use country display name for `ALL_xx` locales
- a86624c: feat: disable sharebox for non-admin users
  - @blinkk/root@1.2.5

## 1.2.4

### Patch Changes

- Updated dependencies [372bc0e]
  - @blinkk/root@1.2.4

## 1.2.3

### Patch Changes

- cbd5c63: feat: add ai chat context awareness
- 4ec274e: feat: add getUserRole() to cms client
- cbd5c63: feat: root ai chat history
- 4c9a20f: feat: add allowedIframeOrigins to cms plugin options
  - @blinkk/root@1.2.3

## 1.2.2

### Patch Changes

- aa93beb: feat: add show translations icon to translateable fields
- ae179f0: feat: add per-doc translations editor
  - @blinkk/root@1.2.2

## 1.2.1

### Patch Changes

- c4db613: feat: add experimental ai framework (#357)
  - @blinkk/root@1.2.1

## 1.1.3

### Patch Changes

- 7544d93: fix: update drawer to details based component
- d5ad5ce: feat: add status badge for locked docs
- 39d3d57: feat: add cms field deeplinking
  - @blinkk/root@1.1.3

## 1.1.2

### Patch Changes

- f4099cf: feat: add "inline" option to object drawers
- defb389: chore: group sequential doc.save actions
  - @blinkk/root@1.1.2

## 1.1.1

### Patch Changes

- c94ad71: fix: remove non-alphanumeric chars from type gen
- 2cfea11: feat: add publishing lock
- 82a6373: feat: add "drawer" variant to object field
- d129560: feat: add diff viewer to publishing flow
- 4d2064a: feat: add "domain" to collection config
  - @blinkk/root@1.1.1

## 1.0.10

### Patch Changes

- Updated dependencies [4057024]
- Updated dependencies [376a118]
  - @blinkk/root@1.0.10

## 1.0.9

### Patch Changes

- c207662: fix: fix new translations uploads
  - @blinkk/root@1.0.9

## 1.0.8

### Patch Changes

- 7b10a32: feat: add action logs
  - @blinkk/root@1.0.8

## 1.0.7

### Patch Changes

- 0f1de84: feat: add "edit json" on full doc
- Updated dependencies [7820665]
- Updated dependencies [9d4c662]
  - @blinkk/root@1.0.7

## 1.0.6

### Patch Changes

- 9515de6: feat: add support for non-default firestore databases
- 53c3d41: fix: fix preview button on data sources page
- d779e87: feat: add custom cms sidebar tools (#326)
- c76e578: feat: add option to overwrite when copying doc (#327)
- Updated dependencies [b3411f2]
- Updated dependencies [41a3e50]
  - @blinkk/root@1.0.6

## 1.0.5

### Patch Changes

- 04abf4f: feat: add "preview" button to data sources
- 7f17523: feat: add cacheControl options to file and image fields
- 6aa2fc4: feat: add index0 and index1 placeholders to array fields
  - @blinkk/root@1.0.5

## 1.0.4

### Patch Changes

- Updated dependencies [4648ec3]
- Updated dependencies [e05026c]
  - @blinkk/root@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [2c66a10]
  - @blinkk/root@1.0.3

## 1.0.2

### Patch Changes

- 9434215: feat: auto generate .d.ts types when .schema.ts files change
- Updated dependencies [8496db8]
- Updated dependencies [9434215]
  - @blinkk/root@1.0.2

## 1.0.1

### Patch Changes

- debd50b: chore: bump version
- Updated dependencies [debd50b]
  - @blinkk/root@1.0.1

## 1.0.0

### Major Changes

- a5cb6b1: feat: first release of root.js cms

### Minor Changes

- 6119500: feat: auto reload iframe when db is saved
- f083fd9: feat: update cache-control for gcs uploads to 1yr
- e492dea: feat: add drag/drop to file field
- c39c39e: feat: update security rules so only admins can edit project settings
- 12f69ee: feat: automatically share gsheets with editors
- c67881c: feat: basic arb download ui
- 0523622: feat: use signed cookies for auth
- 34f7cdc: feat: add file upload field
- 8125496: feat: add buttonLabel config to array fields
- ff17522: feat: add icon to remove image
- 2145120: feat: add edit translations page
- 159f8b2: feat: add releases page
- 3e3a8f0: feat: add listDocs to root-cms and add example
- 35310eb: feat: add import csv translations
- da0e4ef: feat: add copy doc action menu
- 8549176: feat: add options for linking to existing google sheets
- b40576d: feat: display avatars viewing current doc
- afb0c01: feat: add RootCMSClient class
- ad27525: feat: add richtext component
- 1f06f4e: feat: add revert draft action
- ae7c4f3: feat: add gcs file uploader button
- 2455c96: build: upgrade to vite5 and update deps
- fff594b: feat: add orderByDirection to listDocs()
- c31304b: feat: save changes before preview reloads
- c39c39e: feat: add support for wildcard domain ACLS, e.g. `*@example.com`
- c39c39e: chore: validate ACL membership for every authenticated request
- f843250: feat: add version history cron job
- b01b3b4: feat: add ui for listing and restoring versions
- 8a21902: feat: add numDocs() method for getting collection count
- dc095e3: feat: add localization config modal
- 48153bc: feat: add publishDocs() to cms client
- c49b76c: feat: add preserveFilename option to file schema
- 356b357: feat: add data sources
- df4fc27: feat: update security rules so only ADMIN can change project settings
- 1783ab7: feat: import strings to Translations collection
- 9afd451: feat: add svg to accept image types
- 523cd85: feat: add timezone info to datetime field
- ab2f82d: feat: add scheduled publishing
- 20fadd1: feat: add underline and strikethrough to rich text editor
- 66d7e76: feat: add richtext schema field
- 3b1a6e8: feat: google sheets localization
- 3517454: feat: add image drag/drop
- 5fe279c: feat: add edit data source page
- 3ae64e3: feat: add multipartMiddlware
- 81be985: feat: add session cookie middleware
- 0a69a62: feat: add default value caching for object fields
- b0fed8a: feat: add reference field
- 7061ff6: feat: add http data sources
- 1f68372: feat: add DateTime field
- 93c49d7: feat: add saveTranslations method to cms client

### Patch Changes

- e6334a5: feat: add query() option to numDocs()
- 2366529: chore: preserve device state when navigating
- 8b56993: fix: remove vite dep from cms client
- 4365554: feat: add defaultImage to schema previews
- e026a45: feat: add project name to cms ui
- 4071fd1: feat: add basic image uploads and gci serving url
- b212258: fix: fix root-cms dist
- 83c9caf: fix: fix preview path
- de1f494: feat: add type def for date field
- 72491bb: fix: fix l10n modal locales checkbox
- 19e7bf2: fix: increase multer file size limit
- b36d4e0: fix: normalize nested arrays
- 70a1633: fix: use bundled config for gcf cron jobs
- 1ad4139: fix: update type gen for image and datetime
- ee240c9: build: fix root-cms packaging
- fb23c6a: feat: update root cms logo
- 556082f: chore: pin deps to exact versions
- 08d7cf4: fix: use singleton firebase app instance
- b9b8968: feat: add image alt text field
- 6347c59: build: remove richtext subpackage from root-cms
- 36d3ced: feat: add option for configuring gci
- ba53753: fix: add "en" as default locale
- 5975bf0: fix: fix split panel resizer
- 63cb83f: fix: fix collection page overflow
- a79aebc: fix: set cookie to secure=false on dev
- 4067634: fix: add experimental fix for large collections
- b0b8a3c: fix: minimal signin ui
- 46f2f59: fix: update session cookie name to match firebase
- 7f8d62f: fix: fix overflow issue
- 6e4332e: chore: better error messages for login failures
- 4960432: feat: allow docs with non-EN locale
- 9ad44fe: fix: fix initialization of richtext data
- fbadf96: feat: add collection list to home page
- cf34e66: feat: add custom queries for listing docs
- ae16f58: fix: fix reload of iframe url
- 883735f: fix: re-indent 4-space generated types to 2
- c4613da: fix: extract all locales to csv
- 2ca60f4: feat: add root-cms init-firebase cli command
- b0df82e: fix: fix deps
- 26f7846: feat: pass query params from cms to preview url
- cb99a12: fix: fix string normalization
- 073cdaa: chore: select a collection by default
- 243afcc: fix: sort translations by source string
- 38902f2: fix: add error message for login failures
- fed22ae: fix: add notification for image upload fail
- aa9cab4: fix: use memory storage for multer
- a6fddb8: chore: update ACL check until full-domain ACLs are supported
- ef5a450: fix: fix content overflow
- 729b313: feat: add locale toggle to preview window
- 9f85f7c: fix: rename header to root cms
- 4baddc5: re-load doc card when reference changes
- 28e8e64: chore: upgrade deps
- 596fd46: build: fix root-cms ci build
- 463f398: feat: add edit json modal
- d79782d: feat: start/stop db snapshots on visibility
- a36c2c6: feat: add server config to inject middleware
- f93eefa: fix: fix user sessions
- f475f90: feat: add `--admin=<email>` flag to `init-firebase` cli
- 0be0a8c: fix: disable auth check for cron jobs
- 5e579b3: chore: update node compatibility version
- 480d890: chore: update viewer disconnect logic and styles
- 2997a1a: fix: filter docs by scheduledAt time
- d5b28cb: feat: add unpublish doc action
- d8a207d: chore: add favicon to root cms
- 14e2ba1: fix: ignore schema dts from functions dir
- 8064122: fix: fix cms package.json version in create-root
- 0b1ae54: fix: add app name to firebase getApp
- 193269e: feat: add root-cms package and schema definitions
- 67cc4fc: refactor: move richtext into core folder
- 547ef5e: fix: fix sanitizer for underline and strikethrough
- 15ae86f: fix: fix jwt token exp check
- 854c67f: fix: preserve image "alt" text
- 30f8f37: feat: add img dimens to preview box
- 85c87d4: fix: update labels for discarding draft edits
- 4f14b3c: feat: inject context vars to dev server requests
- 2a7f2bf: fix: fix richtext reload issue
- 60c4bc1: fix: fix firstPublished for scheduled docs
- 5c55dc2: fix: set SameSite cookie attr
- c3b3f08: fix: fix localizedUrl for newTab button
- 34f1200: fix: fix login redirects
- 8eeeea3: feat: add boolean field to cms ui
- Updated dependencies [1884ecc]
- Updated dependencies [53b316e]
- Updated dependencies [b92cf04]
- Updated dependencies [95e98a6]
- Updated dependencies [d6e961c]
- Updated dependencies [6091bb6]
- Updated dependencies [46a35e2]
- Updated dependencies [e026a45]
- Updated dependencies [e1da510]
- Updated dependencies [6a77ba6]
- Updated dependencies [a904e40]
- Updated dependencies [c1d7940]
- Updated dependencies [dc095e3]
- Updated dependencies [b2f6ff8]
- Updated dependencies [b537ce9]
- Updated dependencies [b36d4e0]
- Updated dependencies [7828b62]
- Updated dependencies [5a3fd59]
- Updated dependencies [8a39d33]
- Updated dependencies [31723f2]
- Updated dependencies [c9bf955]
- Updated dependencies [915029b]
- Updated dependencies [4ce147d]
- Updated dependencies [ddcbe58]
- Updated dependencies [556082f]
- Updated dependencies [a8f4d6d]
- Updated dependencies [8b0bafb]
- Updated dependencies [1a60d4e]
- Updated dependencies [4f14b3c]
- Updated dependencies [fd20497]
- Updated dependencies [006df38]
- Updated dependencies [2219310]
- Updated dependencies [97d70b9]
- Updated dependencies [5169439]
- Updated dependencies [3e3a8f0]
- Updated dependencies [b3646b7]
- Updated dependencies [2709009]
- Updated dependencies [4f14b3c]
- Updated dependencies [98c4af7]
- Updated dependencies [bf9029f]
- Updated dependencies [79f8f13]
- Updated dependencies [38b6b6f]
- Updated dependencies [8476fb3]
- Updated dependencies [a5cb6b1]
- Updated dependencies [93f37a2]
- Updated dependencies [4f14b3c]
- Updated dependencies [f3e63b3]
- Updated dependencies [90465ff]
- Updated dependencies [042309b]
- Updated dependencies [2ca60f4]
- Updated dependencies [b0df82e]
- Updated dependencies [7b5530a]
- Updated dependencies [207577d]
- Updated dependencies [7f80435]
- Updated dependencies [4b0a586]
- Updated dependencies [c1dd173]
- Updated dependencies [29ca06c]
- Updated dependencies [894e2f3]
- Updated dependencies [f587c74]
- Updated dependencies [6799b64]
- Updated dependencies [fd0bf90]
- Updated dependencies [cfa193f]
- Updated dependencies [17b7e51]
- Updated dependencies [1b6024d]
- Updated dependencies [03d468e]
- Updated dependencies [2747d11]
- Updated dependencies [e8ba905]
- Updated dependencies [2455c96]
- Updated dependencies [c0245ca]
- Updated dependencies [0735d64]
- Updated dependencies [980ad39]
- Updated dependencies [fed22ae]
- Updated dependencies [90c5fc6]
- Updated dependencies [b6363a2]
- Updated dependencies [08c7b17]
- Updated dependencies [5369f0e]
- Updated dependencies [8d0191a]
- Updated dependencies [6c9cf6f]
- Updated dependencies [67c9731]
- Updated dependencies [298456f]
- Updated dependencies [28e8e64]
- Updated dependencies [2ef1d63]
- Updated dependencies [f80b585]
- Updated dependencies [d05691c]
- Updated dependencies [2d8800f]
- Updated dependencies [e0eb4d1]
- Updated dependencies [345dbb6]
- Updated dependencies [a36c2c6]
- Updated dependencies [3c9043f]
- Updated dependencies [cf20297]
- Updated dependencies [33869c5]
- Updated dependencies [81c367e]
- Updated dependencies [8417984]
- Updated dependencies [05a0e06]
- Updated dependencies [27520ed]
- Updated dependencies [5e579b3]
- Updated dependencies [210630d]
- Updated dependencies [7cbc507]
- Updated dependencies [da95b72]
- Updated dependencies [ea71e3f]
- Updated dependencies [3ed4621]
- Updated dependencies [3941e85]
- Updated dependencies [75dffaf]
- Updated dependencies [6adf9d1]
- Updated dependencies [e5ec123]
- Updated dependencies [9f1803b]
- Updated dependencies [03a1f46]
- Updated dependencies [6319234]
- Updated dependencies [8d3c8c2]
- Updated dependencies [66d7e76]
- Updated dependencies [8064122]
- Updated dependencies [f1bdaf6]
- Updated dependencies [c8a7250]
- Updated dependencies [ed1bcf8]
- Updated dependencies [63d6b6c]
- Updated dependencies [40d5693]
- Updated dependencies [63d8af3]
- Updated dependencies [f9e00d2]
- Updated dependencies [3ae64e3]
- Updated dependencies [6d4b8a7]
- Updated dependencies [81be985]
- Updated dependencies [e4eded3]
- Updated dependencies [40383ef]
- Updated dependencies [fe802b3]
- Updated dependencies [e696c9b]
- Updated dependencies [2fa06c3]
- Updated dependencies [ea71e3f]
- Updated dependencies [f264412]
- Updated dependencies [1aab112]
- Updated dependencies [5c55dc2]
- Updated dependencies [4f14b3c]
- Updated dependencies [8010ef8]
- Updated dependencies [dc4d11e]
- Updated dependencies [d602474]
- Updated dependencies [1f3ab3c]
- Updated dependencies [06fbcf9]
- Updated dependencies [b9838fd]
- Updated dependencies [dd0926d]
- Updated dependencies [dad8ddc]
- Updated dependencies [ea71e3f]
  - @blinkk/root@1.0.0

## 1.0.0-rc.43

### Patch Changes

- Updated dependencies [3941e85]
- Updated dependencies [1aab112]
  - @blinkk/root@1.0.0-rc.43

## 1.0.0-rc.42

### Patch Changes

- Updated dependencies [95e98a6]
  - @blinkk/root@1.0.0-rc.42

## 1.0.0-rc.41

### Patch Changes

- 2a7f2bf: fix: fix richtext reload issue
- Updated dependencies [2d8800f]
- Updated dependencies [8010ef8]
  - @blinkk/root@1.0.0-rc.41

## 1.0.0-rc.40

### Minor Changes

- 12f69ee: feat: automatically share gsheets with editors

### Patch Changes

- Updated dependencies [8d0191a]
  - @blinkk/root@1.0.0-rc.40

## 1.0.0-rc.39

### Patch Changes

- f475f90: feat: add `--admin=<email>` flag to `init-firebase` cli
- 480d890: chore: update viewer disconnect logic and styles
- Updated dependencies [6091bb6]
- Updated dependencies [cf20297]
  - @blinkk/root@1.0.0-rc.39

## 1.0.0-rc.38

### Patch Changes

- 70a1633: fix: use bundled config for gcf cron jobs
  - @blinkk/root@1.0.0-rc.38

## 1.0.0-rc.37

### Patch Changes

- Updated dependencies [f3e63b3]
  - @blinkk/root@1.0.0-rc.37

## 1.0.0-rc.36

### Minor Changes

- 8549176: feat: add options for linking to existing google sheets

### Patch Changes

- Updated dependencies [63d8af3]
  - @blinkk/root@1.0.0-rc.36

## 1.0.0-rc.35

### Patch Changes

- Updated dependencies [da95b72]
  - @blinkk/root@1.0.0-rc.35

## 1.0.0-rc.34

### Minor Changes

- 159f8b2: feat: add releases page

### Patch Changes

- Updated dependencies [4ce147d]
  - @blinkk/root@1.0.0-rc.34

## 1.0.0-rc.33

### Minor Changes

- c39c39e: feat: update security rules so only admins can edit project settings
- c39c39e: feat: add support for wildcard domain ACLS, e.g. `*@example.com`
- c39c39e: chore: validate ACL membership for every authenticated request
- df4fc27: feat: update security rules so only ADMIN can change project settings

### Patch Changes

- a6fddb8: chore: update ACL check until full-domain ACLs are supported
  - @blinkk/root@1.0.0-rc.33

## 1.0.0-rc.32

### Patch Changes

- 073cdaa: chore: select a collection by default
- 243afcc: fix: sort translations by source string
  - @blinkk/root@1.0.0-rc.32

## 1.0.0-rc.31

### Minor Changes

- c67881c: feat: basic arb download ui
- 2145120: feat: add edit translations page
- b40576d: feat: display avatars viewing current doc
- ae7c4f3: feat: add gcs file uploader button
- 356b357: feat: add data sources
- 5fe279c: feat: add edit data source page
- 7061ff6: feat: add http data sources

### Patch Changes

- 2366529: chore: preserve device state when navigating
- 6e4332e: chore: better error messages for login failures
- d8a207d: chore: add favicon to root cms
  - @blinkk/root@1.0.0-rc.31

## 1.0.0-rc.30

### Minor Changes

- 3b1a6e8: feat: google sheets localization

### Patch Changes

- @blinkk/root@1.0.0-rc.30

## 1.0.0-rc.29

### Minor Changes

- 48153bc: feat: add publishDocs() to cms client

### Patch Changes

- 4baddc5: re-load doc card when reference changes
- Updated dependencies [2709009]
  - @blinkk/root@1.0.0-rc.29

## 1.0.0-rc.28

### Patch Changes

- 556082f: chore: pin deps to exact versions
- Updated dependencies [556082f]
  - @blinkk/root@1.0.0-rc.28

## 1.0.0-rc.27

### Minor Changes

- 0a69a62: feat: add default value caching for object fields
- b0fed8a: feat: add reference field

### Patch Changes

- @blinkk/root@1.0.0-rc.27

## 1.0.0-rc.26

### Patch Changes

- Updated dependencies [a8f4d6d]
  - @blinkk/root@1.0.0-rc.26

## 1.0.0-rc.25

### Patch Changes

- fb23c6a: feat: update root cms logo
  - @blinkk/root@1.0.0-rc.25

## 1.0.0-rc.24

### Patch Changes

- 0be0a8c: fix: disable auth check for cron jobs
- Updated dependencies [b6363a2]
  - @blinkk/root@1.0.0-rc.24

## 1.0.0-rc.23

### Patch Changes

- 38902f2: fix: add error message for login failures
  - @blinkk/root@1.0.0-rc.23

## 1.0.0-rc.22

### Patch Changes

- Updated dependencies [dad8ddc]
  - @blinkk/root@1.0.0-rc.22

## 1.0.0-rc.21

### Patch Changes

- Updated dependencies [c9bf955]
  - @blinkk/root@1.0.0-rc.21

## 1.0.0-rc.20

### Patch Changes

- 4365554: feat: add defaultImage to schema previews
- 26f7846: feat: pass query params from cms to preview url
  - @blinkk/root@1.0.0-rc.20

## 1.0.0-rc.19

### Patch Changes

- 547ef5e: fix: fix sanitizer for underline and strikethrough
  - @blinkk/root@1.0.0-rc.19

## 1.0.0-rc.18

### Minor Changes

- 20fadd1: feat: add underline and strikethrough to rich text editor

### Patch Changes

- @blinkk/root@1.0.0-rc.18

## 1.0.0-rc.17

### Patch Changes

- Updated dependencies [40383ef]
  - @blinkk/root@1.0.0-rc.17

## 1.0.0-rc.16

### Patch Changes

- Updated dependencies [7f80435]
- Updated dependencies [9f1803b]
  - @blinkk/root@1.0.0-rc.16

## 1.0.0-rc.15

### Minor Changes

- ad27525: feat: add richtext component

### Patch Changes

- 9ad44fe: fix: fix initialization of richtext data
  - @blinkk/root@1.0.0-rc.15

## 1.0.0-rc.14

### Patch Changes

- 6347c59: build: remove richtext subpackage from root-cms
- Updated dependencies [e4eded3]
  - @blinkk/root@1.0.0-rc.14

## 1.0.0-rc.13

### Patch Changes

- 67cc4fc: refactor: move richtext into core folder
  - @blinkk/root@1.0.0-rc.13

## 1.0.0-rc.12

### Minor Changes

- 2455c96: build: upgrade to vite5 and update deps

### Patch Changes

- Updated dependencies [2455c96]
- Updated dependencies [1f3ab3c]
  - @blinkk/root@1.0.0-rc.12

## 1.0.0-rc.11

### Patch Changes

- Updated dependencies [7cbc507]
  - @blinkk/root@1.0.0-rc.11

## 1.0.0-rc.10

### Minor Changes

- 66d7e76: feat: add richtext schema field

### Patch Changes

- Updated dependencies [66d7e76]
  - @blinkk/root@1.0.0-rc.10

## 1.0.0-rc.9

### Patch Changes

- Updated dependencies [6a77ba6]
  - @blinkk/root@1.0.0-rc.9

## 1.0.0-rc.8

### Patch Changes

- Updated dependencies [8476fb3]
- Updated dependencies [27520ed]
  - @blinkk/root@1.0.0-rc.8

## 1.0.0-rc.7

### Minor Changes

- c49b76c: feat: add preserveFilename option to file schema

### Patch Changes

- @blinkk/root@1.0.0-rc.7

## 1.0.0-rc.6

### Patch Changes

- 5975bf0: fix: fix split panel resizer
  - @blinkk/root@1.0.0-rc.6

## 1.0.0-rc.5

### Patch Changes

- Updated dependencies [ddcbe58]
  - @blinkk/root@1.0.0-rc.5

## 1.0.0-rc.4

### Minor Changes

- 93c49d7: feat: add saveTranslations method to cms client

### Patch Changes

- ef5a450: fix: fix content overflow
  - @blinkk/root@1.0.0-rc.4

## 1.0.0-rc.3

### Patch Changes

- 4067634: fix: add experimental fix for large collections
- 7f8d62f: fix: fix overflow issue
- 9f85f7c: fix: rename header to root cms
  - @blinkk/root@1.0.0-rc.3

## 1.0.0-rc.2

### Patch Changes

- 8b56993: fix: remove vite dep from cms client
- b0b8a3c: fix: minimal signin ui
- b0df82e: fix: fix deps
- Updated dependencies [006df38]
- Updated dependencies [b0df82e]
- Updated dependencies [d05691c]
- Updated dependencies [2fa06c3]
  - @blinkk/root@1.0.0-rc.2

## 1.0.0-rc.1

### Minor Changes

- afb0c01: feat: add RootCMSClient class

### Patch Changes

- 883735f: fix: re-indent 4-space generated types to 2
- 28e8e64: chore: upgrade deps
- 14e2ba1: fix: ignore schema dts from functions dir
- Updated dependencies [28e8e64]
  - @blinkk/root@1.0.0-rc.1

## 1.0.0-rc.0

### Major Changes

- a5cb6b1: feat: first release of root.js cms

### Minor Changes

- 6119500: feat: auto reload iframe when db is saved
- f083fd9: feat: update cache-control for gcs uploads to 1yr
- e492dea: feat: add drag/drop to file field
- 0523622: feat: use signed cookies for auth
- 34f7cdc: feat: add file upload field
- 8125496: feat: add buttonLabel config to array fields
- ff17522: feat: add icon to remove image
- 3e3a8f0: feat: add listDocs to root-cms and add example
- 35310eb: feat: add import csv translations
- da0e4ef: feat: add copy doc action menu
- 1f06f4e: feat: add revert draft action
- fff594b: feat: add orderByDirection to listDocs()
- c31304b: feat: save changes before preview reloads
- f843250: feat: add version history cron job
- b01b3b4: feat: add ui for listing and restoring versions
- 8a21902: feat: add numDocs() method for getting collection count
- dc095e3: feat: add localization config modal
- 1783ab7: feat: import strings to Translations collection
- 9afd451: feat: add svg to accept image types
- 523cd85: feat: add timezone info to datetime field
- ab2f82d: feat: add scheduled publishing
- 3517454: feat: add image drag/drop
- 3ae64e3: feat: add multipartMiddlware
- 81be985: feat: add session cookie middleware
- 1f68372: feat: add DateTime field

### Patch Changes

- e6334a5: feat: add query() option to numDocs()
- e026a45: feat: add project name to cms ui
- 4071fd1: feat: add basic image uploads and gci serving url
- b212258: fix: fix root-cms dist
- 83c9caf: fix: fix preview path
- de1f494: feat: add type def for date field
- 72491bb: fix: fix l10n modal locales checkbox
- 19e7bf2: fix: increase multer file size limit
- b36d4e0: fix: normalize nested arrays
- 1ad4139: fix: update type gen for image and datetime
- ee240c9: build: fix root-cms packaging
- 08d7cf4: fix: use singleton firebase app instance
- b9b8968: feat: add image alt text field
- 36d3ced: feat: add option for configuring gci
- ba53753: fix: add "en" as default locale
- 63cb83f: fix: fix collection page overflow
- a79aebc: fix: set cookie to secure=false on dev
- 46f2f59: fix: update session cookie name to match firebase
- 4960432: feat: allow docs with non-EN locale
- fbadf96: feat: add collection list to home page
- cf34e66: feat: add custom queries for listing docs
- ae16f58: fix: fix reload of iframe url
- c4613da: fix: extract all locales to csv
- 2ca60f4: feat: add root-cms init-firebase cli command
- cb99a12: fix: fix string normalization
- fed22ae: fix: add notification for image upload fail
- aa9cab4: fix: use memory storage for multer
- 729b313: feat: add locale toggle to preview window
- 596fd46: build: fix root-cms ci build
- 463f398: feat: add edit json modal
- d79782d: feat: start/stop db snapshots on visibility
- a36c2c6: feat: add server config to inject middleware
- f93eefa: fix: fix user sessions
- 5e579b3: chore: update node compatibility version
- 2997a1a: fix: filter docs by scheduledAt time
- d5b28cb: feat: add unpublish doc action
- 8064122: fix: fix cms package.json version in create-root
- 0b1ae54: fix: add app name to firebase getApp
- 193269e: feat: add root-cms package and schema definitions
- 15ae86f: fix: fix jwt token exp check
- 854c67f: fix: preserve image "alt" text
- 30f8f37: feat: add img dimens to preview box
- 85c87d4: fix: update labels for discarding draft edits
- 4f14b3c: feat: inject context vars to dev server requests
- 60c4bc1: fix: fix firstPublished for scheduled docs
- 5c55dc2: fix: set SameSite cookie attr
- c3b3f08: fix: fix localizedUrl for newTab button
- 34f1200: fix: fix login redirects
- 8eeeea3: feat: add boolean field to cms ui
- Updated dependencies [1884ecc]
- Updated dependencies [53b316e]
- Updated dependencies [b92cf04]
- Updated dependencies [d6e961c]
- Updated dependencies [46a35e2]
- Updated dependencies [e026a45]
- Updated dependencies [e1da510]
- Updated dependencies [a904e40]
- Updated dependencies [c1d7940]
- Updated dependencies [dc095e3]
- Updated dependencies [b2f6ff8]
- Updated dependencies [b537ce9]
- Updated dependencies [b36d4e0]
- Updated dependencies [7828b62]
- Updated dependencies [5a3fd59]
- Updated dependencies [8a39d33]
- Updated dependencies [31723f2]
- Updated dependencies [915029b]
- Updated dependencies [8b0bafb]
- Updated dependencies [1a60d4e]
- Updated dependencies [4f14b3c]
- Updated dependencies [fd20497]
- Updated dependencies [2219310]
- Updated dependencies [97d70b9]
- Updated dependencies [5169439]
- Updated dependencies [3e3a8f0]
- Updated dependencies [b3646b7]
- Updated dependencies [4f14b3c]
- Updated dependencies [98c4af7]
- Updated dependencies [bf9029f]
- Updated dependencies [79f8f13]
- Updated dependencies [38b6b6f]
- Updated dependencies [a5cb6b1]
- Updated dependencies [93f37a2]
- Updated dependencies [4f14b3c]
- Updated dependencies [90465ff]
- Updated dependencies [042309b]
- Updated dependencies [2ca60f4]
- Updated dependencies [7b5530a]
- Updated dependencies [207577d]
- Updated dependencies [4b0a586]
- Updated dependencies [c1dd173]
- Updated dependencies [29ca06c]
- Updated dependencies [894e2f3]
- Updated dependencies [f587c74]
- Updated dependencies [6799b64]
- Updated dependencies [fd0bf90]
- Updated dependencies [cfa193f]
- Updated dependencies [17b7e51]
- Updated dependencies [1b6024d]
- Updated dependencies [03d468e]
- Updated dependencies [2747d11]
- Updated dependencies [e8ba905]
- Updated dependencies [c0245ca]
- Updated dependencies [0735d64]
- Updated dependencies [980ad39]
- Updated dependencies [fed22ae]
- Updated dependencies [90c5fc6]
- Updated dependencies [08c7b17]
- Updated dependencies [5369f0e]
- Updated dependencies [6c9cf6f]
- Updated dependencies [67c9731]
- Updated dependencies [298456f]
- Updated dependencies [2ef1d63]
- Updated dependencies [f80b585]
- Updated dependencies [e0eb4d1]
- Updated dependencies [345dbb6]
- Updated dependencies [a36c2c6]
- Updated dependencies [3c9043f]
- Updated dependencies [33869c5]
- Updated dependencies [81c367e]
- Updated dependencies [8417984]
- Updated dependencies [05a0e06]
- Updated dependencies [5e579b3]
- Updated dependencies [210630d]
- Updated dependencies [ea71e3f]
- Updated dependencies [3ed4621]
- Updated dependencies [75dffaf]
- Updated dependencies [6adf9d1]
- Updated dependencies [e5ec123]
- Updated dependencies [03a1f46]
- Updated dependencies [6319234]
- Updated dependencies [8d3c8c2]
- Updated dependencies [8064122]
- Updated dependencies [f1bdaf6]
- Updated dependencies [c8a7250]
- Updated dependencies [ed1bcf8]
- Updated dependencies [63d6b6c]
- Updated dependencies [40d5693]
- Updated dependencies [f9e00d2]
- Updated dependencies [3ae64e3]
- Updated dependencies [6d4b8a7]
- Updated dependencies [81be985]
- Updated dependencies [fe802b3]
- Updated dependencies [e696c9b]
- Updated dependencies [ea71e3f]
- Updated dependencies [f264412]
- Updated dependencies [5c55dc2]
- Updated dependencies [4f14b3c]
- Updated dependencies [dc4d11e]
- Updated dependencies [d602474]
- Updated dependencies [06fbcf9]
- Updated dependencies [b9838fd]
- Updated dependencies [dd0926d]
- Updated dependencies [ea71e3f]
  - @blinkk/root@1.0.0-rc.0

## 1.0.0-beta.64

### Patch Changes

- c4613da: fix: extract all locales to csv
  - @blinkk/root@1.0.0-beta.64

## 1.0.0-beta.63

### Minor Changes

- b01b3b4: feat: add ui for listing and restoring versions

### Patch Changes

- @blinkk/root@1.0.0-beta.63

## 1.0.0-beta.62

### Minor Changes

- f083fd9: feat: update cache-control for gcs uploads to 1yr
- f843250: feat: add version history cron job

### Patch Changes

- @blinkk/root@1.0.0-beta.62

## 1.0.0-beta.61

### Patch Changes

- Updated dependencies [33869c5]
  - @blinkk/root@1.0.0-beta.61

## 1.0.0-beta.60

### Patch Changes

- Updated dependencies [3c9043f]
  - @blinkk/root@1.0.0-beta.60

## 1.0.0-beta.59

### Minor Changes

- 81be985: feat: add session cookie middleware

### Patch Changes

- Updated dependencies [81be985]
  - @blinkk/root@1.0.0-beta.59

## 1.0.0-beta.58

### Minor Changes

- e492dea: feat: add drag/drop to file field
- 3517454: feat: add image drag/drop

### Patch Changes

- @blinkk/root@1.0.0-beta.58

## 1.0.0-beta.57

### Patch Changes

- 4960432: feat: allow docs with non-EN locale
  - @blinkk/root@1.0.0-beta.57

## 1.0.0-beta.56

### Patch Changes

- ba53753: fix: add "en" as default locale
- 85c87d4: fix: update labels for discarding draft edits
  - @blinkk/root@1.0.0-beta.56

## 1.0.0-beta.55

### Patch Changes

- Updated dependencies [29ca06c]
  - @blinkk/root@1.0.0-beta.55

## 1.0.0-beta.54

### Patch Changes

- Updated dependencies [6adf9d1]
  - @blinkk/root@1.0.0-beta.54

## 1.0.0-beta.53

### Minor Changes

- 3ae64e3: feat: add multipartMiddlware

### Patch Changes

- de1f494: feat: add type def for date field
- 1ad4139: fix: update type gen for image and datetime
- Updated dependencies [3ae64e3]
  - @blinkk/root@1.0.0-beta.53

## 1.0.0-beta.52

### Minor Changes

- 523cd85: feat: add timezone info to datetime field

### Patch Changes

- Updated dependencies [fd20497]
  - @blinkk/root@1.0.0-beta.52

## 1.0.0-beta.51

### Minor Changes

- 1f68372: feat: add DateTime field

### Patch Changes

- Updated dependencies [298456f]
  - @blinkk/root@1.0.0-beta.51

## 1.0.0-beta.50

### Patch Changes

- 19e7bf2: fix: increase multer file size limit
- 63cb83f: fix: fix collection page overflow
- Updated dependencies [8b0bafb]
- Updated dependencies [c1dd173]
  - @blinkk/root@1.0.0-beta.50

## 1.0.0-beta.49

### Patch Changes

- aa9cab4: fix: use memory storage for multer
  - @blinkk/root@1.0.0-beta.49

## 1.0.0-beta.48

### Patch Changes

- Updated dependencies [8a39d33]
- Updated dependencies [1b6024d]
  - @blinkk/root@1.0.0-beta.48

## 1.0.0-beta.47

### Patch Changes

- Updated dependencies [b3646b7]
  - @blinkk/root@1.0.0-beta.47

## 1.0.0-beta.46

### Patch Changes

- cb99a12: fix: fix string normalization
  - @blinkk/root@1.0.0-beta.46

## 1.0.0-beta.45

### Patch Changes

- 463f398: feat: add edit json modal
  - @blinkk/root@1.0.0-beta.45

## 1.0.0-beta.44

### Patch Changes

- e6334a5: feat: add query() option to numDocs()
- c3b3f08: fix: fix localizedUrl for newTab button
  - @blinkk/root@1.0.0-beta.44

## 1.0.0-beta.43

### Patch Changes

- ae16f58: fix: fix reload of iframe url
  - @blinkk/root@1.0.0-beta.43

## 1.0.0-beta.42

### Patch Changes

- 83c9caf: fix: fix preview path
  - @blinkk/root@1.0.0-beta.42

## 1.0.0-beta.41

### Patch Changes

- cf34e66: feat: add custom queries for listing docs
- 729b313: feat: add locale toggle to preview window
  - @blinkk/root@1.0.0-beta.41

## 1.0.0-beta.40

### Patch Changes

- Updated dependencies [3ed4621]
  - @blinkk/root@1.0.0-beta.40

## 1.0.0-beta.39

### Patch Changes

- 72491bb: fix: fix l10n modal locales checkbox
  - @blinkk/root@1.0.0-beta.39

## 1.0.0-beta.38

### Minor Changes

- 1783ab7: feat: import strings to Translations collection

### Patch Changes

- @blinkk/root@1.0.0-beta.38

## 1.0.0-beta.37

### Patch Changes

- Updated dependencies [6319234]
  - @blinkk/root@1.0.0-beta.37

## 1.0.0-beta.36

### Patch Changes

- Updated dependencies [8417984]
  - @blinkk/root@1.0.0-beta.36

## 1.0.0-beta.35

### Patch Changes

- 2997a1a: fix: filter docs by scheduledAt time
  - @blinkk/root@1.0.0-beta.35

## 1.0.0-beta.34

### Patch Changes

- 08d7cf4: fix: use singleton firebase app instance
- 60c4bc1: fix: fix firstPublished for scheduled docs
  - @blinkk/root@1.0.0-beta.34

## 1.0.0-beta.33

### Patch Changes

- 0b1ae54: fix: add app name to firebase getApp
  - @blinkk/root@1.0.0-beta.33

## 1.0.0-beta.32

### Minor Changes

- 1f06f4e: feat: add revert draft action
- ab2f82d: feat: add scheduled publishing

### Patch Changes

- Updated dependencies [e5ec123]
  - @blinkk/root@1.0.0-beta.32

## 1.0.0-beta.31

### Minor Changes

- 9afd451: feat: add svg to accept image types

### Patch Changes

- Updated dependencies [5a3fd59]
- Updated dependencies [4b0a586]
- Updated dependencies [fd0bf90]
- Updated dependencies [06fbcf9]
  - @blinkk/root@1.0.0-beta.31

## 1.0.0-beta.30

### Patch Changes

- 5c55dc2: fix: set SameSite cookie attr
- Updated dependencies [5c55dc2]
  - @blinkk/root@1.0.0-beta.30

## 1.0.0-beta.29

### Patch Changes

- 46f2f59: fix: update session cookie name to match firebase
  - @blinkk/root@1.0.0-beta.29

## 1.0.0-beta.28

### Minor Changes

- 0523622: feat: use signed cookies for auth

### Patch Changes

- Updated dependencies [5369f0e]
  - @blinkk/root@1.0.0-beta.28

## 1.0.0-beta.27

### Patch Changes

- Updated dependencies [dd0926d]
  - @blinkk/root@1.0.0-beta.27

## 1.0.0-beta.26

### Patch Changes

- Updated dependencies [cfa193f]
  - @blinkk/root@1.0.0-beta.26

## 1.0.0-beta.25

### Minor Changes

- 6119500: feat: auto reload iframe when db is saved
- 35310eb: feat: add import csv translations
- da0e4ef: feat: add copy doc action menu

### Patch Changes

- a79aebc: fix: set cookie to secure=false on dev
  - @blinkk/root@1.0.0-beta.25

## 1.0.0-beta.24

### Patch Changes

- Updated dependencies [ea71e3f]
- Updated dependencies [ea71e3f]
- Updated dependencies [ea71e3f]
  - @blinkk/root@1.0.0-beta.24

## 1.0.0-beta.23

### Minor Changes

- dc095e3: feat: add localization config modal

### Patch Changes

- Updated dependencies [dc095e3]
- Updated dependencies [75dffaf]
  - @blinkk/root@1.0.0-beta.23

## 1.0.0-beta.22

### Minor Changes

- 8125496: feat: add buttonLabel config to array fields
- ff17522: feat: add icon to remove image
- c31304b: feat: save changes before preview reloads

### Patch Changes

- 15ae86f: fix: fix jwt token exp check
- Updated dependencies [90465ff]
  - @blinkk/root@1.0.0-beta.22

## 1.0.0-beta.21

### Minor Changes

- 34f7cdc: feat: add file upload field

### Patch Changes

- Updated dependencies [03a1f46]
  - @blinkk/root@1.0.0-beta.21

## 1.0.0-beta.20

### Patch Changes

- Updated dependencies [0735d64]
  - @blinkk/root@1.0.0-beta.20

## 1.0.0-beta.19

### Patch Changes

- Updated dependencies [fe802b3]
  - @blinkk/root@1.0.0-beta.19

## 1.0.0-beta.18

### Minor Changes

- 8a21902: feat: add numDocs() method for getting collection count

### Patch Changes

- Updated dependencies [d602474]
  - @blinkk/root@1.0.0-beta.18

## 1.0.0-beta.17

### Minor Changes

- fff594b: feat: add orderByDirection to listDocs()

### Patch Changes

- @blinkk/root@1.0.0-beta.17

## 1.0.0-beta.16

### Minor Changes

- 3e3a8f0: feat: add listDocs to root-cms and add example

### Patch Changes

- Updated dependencies [3e3a8f0]
  - @blinkk/root@1.0.0-beta.16

## 1.0.0-beta.15

### Patch Changes

- 34f1200: fix: fix login redirects
- 8eeeea3: feat: add boolean field to cms ui
  - @blinkk/root@1.0.0-beta.15

## 1.0.0-beta.14

### Patch Changes

- fbadf96: feat: add collection list to home page
- f93eefa: fix: fix user sessions
- 30f8f37: feat: add img dimens to preview box
  - @blinkk/root@1.0.0-beta.14

## 1.0.0-beta.13

### Patch Changes

- Updated dependencies [980ad39]
  - @blinkk/root@1.0.0-beta.13

## 1.0.0-beta.12

### Patch Changes

- Updated dependencies [1930fe1]
  - @blinkk/root@1.0.0-beta.12

## 1.0.0-beta.11

### Patch Changes

- Updated dependencies [79f8f13]
  - @blinkk/root@1.0.0-beta.11

## 1.0.0-beta.10

### Patch Changes

- Updated dependencies [f587c74]
  - @blinkk/root@1.0.0-beta.10

## 1.0.0-beta.9

### Patch Changes

- Updated dependencies [bf9029f]
  - @blinkk/root@1.0.0-beta.9

## 1.0.0-beta.8

### Patch Changes

- 854c67f: fix: preserve image "alt" text
- Updated dependencies [98c4af7]
  - @blinkk/root@1.0.0-beta.8

## 1.0.0-beta.7

### Patch Changes

- b9b8968: feat: add image alt text field
  - @blinkk/root@1.0.0-beta.7

## 1.0.0-beta.6

### Patch Changes

- b36d4e0: fix: normalize nested arrays
- Updated dependencies [b36d4e0]
  - @blinkk/root@1.0.0-beta.6

## 1.0.0-beta.5

### Patch Changes

- 36d3ced: feat: add option for configuring gci
- d5b28cb: feat: add unpublish doc action
- Updated dependencies [210630d]
  - @blinkk/root@1.0.0-beta.5

## 1.0.0-beta.4

### Patch Changes

- e026a45: feat: add project name to cms ui
- fed22ae: fix: add notification for image upload fail
- Updated dependencies [e026a45]
- Updated dependencies [fed22ae]
- Updated dependencies [40d5693]
  - @blinkk/root@1.0.0-beta.4

## 1.0.0-beta.3

### Patch Changes

- 4071fd1: feat: add basic image uploads and gci serving url
- Updated dependencies [207577d]
  - @blinkk/root@1.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- Updated dependencies [a904e40]
  - @blinkk/root@1.0.0-beta.2

## 1.0.0-beta.1

### Patch Changes

- 2ca60f4: feat: add root-cms init-firebase cli command
- d79782d: feat: start/stop db snapshots on visibility
- 5e579b3: chore: update node compatibility version
- 8064122: fix: fix cms package.json version in create-root
- Updated dependencies [2ca60f4]
- Updated dependencies [894e2f3]
- Updated dependencies [6799b64]
- Updated dependencies [5e579b3]
- Updated dependencies [8064122]
  - @blinkk/root@1.0.0-beta.1

## 1.0.0-beta.0

### Major Changes

- a5cb6b1: feat: first release of root.js cms

### Patch Changes

- Updated dependencies [a5cb6b1]
  - @blinkk/root@1.0.0-beta.0

## 1.0.0-alpha.29

### Patch Changes

- Updated dependencies [05a0e06]
  - @blinkk/root@1.0.0-alpha.36

## 1.0.0-alpha.28

### Patch Changes

- Updated dependencies [90c5fc6]
  - @blinkk/root@1.0.0-alpha.35

## 1.0.0-alpha.27

### Patch Changes

- Updated dependencies [97d70b9]
  - @blinkk/root@1.0.0-alpha.34

## 1.0.0-alpha.26

### Patch Changes

- Updated dependencies [b537ce9]
- Updated dependencies [345dbb6]
  - @blinkk/root@1.0.0-alpha.33

## 1.0.0-alpha.25

### Patch Changes

- Updated dependencies [dc4d11e]
  - @blinkk/root@1.0.0-alpha.32

## 1.0.0-alpha.24

### Patch Changes

- Updated dependencies [915029b]
- Updated dependencies [2219310]
  - @blinkk/root@1.0.0-alpha.31

## 1.0.0-alpha.23

### Patch Changes

- Updated dependencies [d6e961c]
- Updated dependencies [7b5530a]
- Updated dependencies [6d4b8a7]
  - @blinkk/root@1.0.0-alpha.30

## 1.0.0-alpha.22

### Patch Changes

- Updated dependencies [81c367e]
  - @blinkk/root@1.0.0-alpha.29

## 1.0.0-alpha.21

### Patch Changes

- Updated dependencies [2747d11]
  - @blinkk/root@1.0.0-alpha.28

## 1.0.0-alpha.20

### Patch Changes

- Updated dependencies [2ef1d63]
  - @blinkk/root@1.0.0-alpha.27

## 1.0.0-alpha.19

### Patch Changes

- Updated dependencies [1a60d4e]
  - @blinkk/root@1.0.0-alpha.26

## 1.0.0-alpha.18

### Patch Changes

- Updated dependencies [f1bdaf6]
  - @blinkk/root@1.0.0-alpha.25

## 1.0.0-alpha.17

### Patch Changes

- Updated dependencies [93f37a2]
  - @blinkk/root@1.0.0-alpha.24

## 1.0.0-alpha.16

### Patch Changes

- Updated dependencies [b92cf04]
  - @blinkk/root@1.0.0-alpha.23

## 1.0.0-alpha.15

### Patch Changes

- Updated dependencies [f9e00d2]
  - @blinkk/root@1.0.0-alpha.22

## 1.0.0-alpha.14

### Patch Changes

- Updated dependencies [53b316e]
  - @blinkk/root@1.0.0-alpha.21

## 1.0.0-alpha.13

### Patch Changes

- Updated dependencies [7828b62]
  - @blinkk/root@1.0.0-alpha.20

## 1.0.0-alpha.12

### Patch Changes

- Updated dependencies [b2f6ff8]
- Updated dependencies [6c9cf6f]
  - @blinkk/root@1.0.0-alpha.19

## 1.0.0-alpha.11

### Patch Changes

- Updated dependencies [46a35e2]
  - @blinkk/root@1.0.0-alpha.18

## 1.0.0-alpha.10

### Patch Changes

- Updated dependencies [c0245ca]
  - @blinkk/root@1.0.0-alpha.17

## 1.0.0-alpha.9

### Patch Changes

- Updated dependencies [38b6b6f]
  - @blinkk/root@1.0.0-alpha.16

## 1.0.0-alpha.8

### Patch Changes

- Updated dependencies [03d468e]
  - @blinkk/root@1.0.0-alpha.15

## 1.0.0-alpha.7

### Patch Changes

- Updated dependencies [8d3c8c2]
  - @blinkk/root@1.0.0-alpha.14

## 1.0.0-alpha.6

### Patch Changes

- Updated dependencies [f80b585]
  - @blinkk/root@1.0.0-alpha.13

## 1.0.0-alpha.5

### Patch Changes

- 4f14b3c: feat: inject context vars to dev server requests
- Updated dependencies [4f14b3c]
- Updated dependencies [4f14b3c]
- Updated dependencies [4f14b3c]
- Updated dependencies [4f14b3c]
  - @blinkk/root@1.0.0-alpha.12

## 1.0.0-alpha.4

### Patch Changes

- a36c2c6: feat: add server config to inject middleware

## 1.0.0-alpha.3

### Patch Changes

- 596fd46: build: fix root-cms ci build

## 1.0.0-alpha.2

### Patch Changes

- ee240c9: build: fix root-cms packaging

## 1.0.0-alpha.1

### Patch Changes

- b212258: fix: fix root-cms dist

## 1.0.1-alpha.0

### Patch Changes

- feat: add root-cms package and schema definitions
