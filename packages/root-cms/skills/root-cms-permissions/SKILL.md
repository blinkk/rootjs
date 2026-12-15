---
name: root-cms-permissions
description: >-
  Audit, diagnose, and configure Google Cloud IAM, CMS roles, Application
  Default Credentials, Secret Manager access, and AI harness guardrails for a
  Root.js CMS (@blinkk/root-cms) project. Use this when asked to check or fix
  `PERMISSION_DENIED` / auth errors, onboard a non-developer or developer
  harness (Antigravity, Claude Code, Codex), recommend least-privilege GCP IAM
  roles, or configure harness command permissions (`AGENTS.md`,
  `.claude/settings.json`, `.agents/rules/`).
---

# Permissions and harness guardrails for Root.js CMS

A Root.js CMS project enforces permissions at **two different layers**, depending
on how someone connects to it:

1. **Browser CMS UI (`/cms/`) — Firestore & Storage security rules**:
   Editors sign in with Firebase Auth. Database and Storage rules read
   `Projects/<site-id>.roles` (and `rootCmsRoles` custom claims) to enforce the
   four CMS roles:
   - `ADMIN` — manage users, site settings, security rules, plus all content.
   - `EDITOR` — edit drafts, publish/unpublish/schedule docs, releases, and data sources.
   - `CONTRIBUTOR` — create and edit drafts, assets, translations, tasks, and unpublished releases; cannot publish.
   - `VIEWER` — read-only access to content and previews.
2. **CLI and local dev server (`root-cms` & `root dev`) — Google Cloud IAM**:
   The CLI and server connect with `firebase-admin` using Application Default
   Credentials (ADC). Because `firebase-admin` is a server SDK, it **bypasses
   Firestore security rules** and authenticates through **Google Cloud IAM**:
   - **Cloud IAM** decides what a local harness can technically read or write in
     Firestore, Cloud Storage, and Secret Manager.
   - **Attribution** (`sys.modifiedBy`, `sys.publishedBy`, and `ActionLogs`)
     comes from `ROOT_CMS_USER`, `CLOUDSDK_CORE_ACCOUNT`, or the active `gcloud`
     account (`gcloud config get-value account`).

Because Cloud IAM is broader than CMS UI roles, combine **least-privilege Cloud
IAM** with **change proposals (`root-cms-propose`)** and **harness command
guardrails**.

## Step 1 — Read the project configuration

From the directory containing `root.config.ts`, inspect (never print secret values):

- `root.config.ts`: find `cmsPlugin({id, firebaseConfig})`. Note:
  - **Site id**: `id` (defaults to `'default'`).
  - **GCP project id**: `firebaseConfig.projectId`.
  - **Firestore database id**: `firebaseConfig.databaseId` (defaults to `'(default)'`).
  - **Storage bucket**: `firebaseConfig.storageBucket`.
- `.root.secrets.json` (if present): note `gcpProjectId`, `gsmKey`, and any
  `import` manifest.
- `.gitignore`: confirm `.env`, `.env.*`, and `.root/` are ignored
  (`git check-ignore .env`). Warn the user immediately if `.env` is not ignored.
- Existing harness configuration: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`,
  `.agents/`, `.agent/`, `.claude/settings.json`, `.codex/`.

## Step 2 — Audit local credentials and access

Run these read-only checks to diagnose local sign-ins without exposing tokens or
secret values:

```bash
# 1. Active gcloud CLI account (used by `root secrets` and CLI attribution)
gcloud auth list --filter=status:ACTIVE --format="value(account)"

# 2. Active Application Default Credentials (used by `root-cms` and `root dev`)
gcloud auth application-default print-access-token > /dev/null && echo "adc ok"

# 3. Email and scopes on the ADC token (confirms ADC matches gcloud, and checks Sheets scope)
curl -s "https://oauth2.googleapis.com/tokeninfo?access_token=$(gcloud auth application-default print-access-token)" \
  | grep -E '"email"|"scope"'

# 4. Managed secret sync status (offline, prints key names only — never values)
pnpm exec root secrets status

# 5. Registered startup checks (e.g. Firebase security rules version, GCS bucket permissions)
pnpm exec root startup --json

# 6. Firestore IAM + CMS UI role for the active email
pnpm exec root-cms client.call getUserRole '["you@example.com"]'
```

### Interpreting results and fixing common errors

| Symptom | Cause | Fix |
| --- | --- | --- |
| `gcloud` or ADC missing, or accounts don't match | One login wasn't run, or was run with a personal account instead of a work account. | Ask the user to run `gcloud auth login` and `gcloud auth application-default login` with the **same** email in their own terminal (never run interactive logins yourself). |
| `PERMISSION_DENIED` on Firestore when IAM is granted, or quota project warning | User ADC credentials lack a quota project matching the site's GCP project. | Run `gcloud auth application-default set-quota-project <project-id>`. |
| `getUserRole` returns `{"ok": true, "result": null}` | Firestore IAM works, so CLI reads work, but the user has no role in `Projects/<site-id>.roles` and cannot sign in to `/cms/` in the browser. | Have a CMS `ADMIN` add their email under **Settings** in the CMS UI. |
| `getUserRole` returns `{"ok": false, "error": "...PERMISSION_DENIED..."}` | The user's Google account lacks Firestore read IAM on `<project-id>` (e.g. `roles/datastore.viewer` or `roles/datastore.user`). | Generate an access request for a GCP project admin (Step 3). |
| `syncDataSource` fails on a Google Sheet with `403` / insufficient scopes | Default `gcloud auth application-default login` omits the Google Sheets scope, or the Sheet isn't shared with the user. | Share the Sheet (Viewer) with the account, ensure `sheets.googleapis.com` is enabled, and ask the user to re-login with `--scopes="https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/spreadsheets.readonly"`. |
| `root secrets sync` fails with `PERMISSION_DENIED` | The account lacks `roles/secretmanager.secretAccessor` on the site's secrets (`<site-id>-*` or `gsmKey`). | Ask a GCP project admin for `roles/secretmanager.secretAccessor` scoped to the site's secrets (Step 3). |
| Uploads in `/cms/` fail after upgrading security rules | Storage rules v2 check the `rootCmsRoles` custom claim, which requires `firebaseauth.users.update` on `rootCmsServer` and a fresh CMS sign-in. | Re-run `pnpm exec root-cms setup --project <project-id>` (or add `firebaseauth.users.update` and `firebaseauth.users.get` to `rootCmsServer`), then have users sign out and back in to `/cms/`. |

## Step 3 — Recommend least-privilege Cloud IAM by persona

Never grant IAM roles or edit `Projects/<site-id>.roles` yourself unless the
user is an explicit project owner who asked you to run a specific command and
confirmed the exact binding. By default, give the user a ready-to-send request
or exact `gcloud` commands for their project admin.

### Persona A: Propose-only harness user (writers, PMs, designers, external agencies, PR review bots)

Best when someone wants to use [Antigravity](https://antigravity.google/),
[Claude Code](https://claude.com/claude-code), or
[Codex](https://openai.com/codex/) to inspect content and draft
`cms-proposals/*.md` pull requests, **without** any ability to write to
Firestore from the CLI:

- **GCP IAM**: `roles/datastore.viewer` (plus `roles/storage.objectViewer` if
  inspecting bucket assets).
- **CMS UI role** (optional, for viewing `/cms/` and previews in the browser):
  `VIEWER` or `CONTRIBUTOR` under **Settings**.
- **What works**: `client.methods`, `client.call getDoc` / `listDocs` /
  `getCollection`, `docs.get`, `proposal.check`, and `proposal.diff`.
- **What is blocked by Cloud IAM**: `saveDraftData`, `updateDraftData`,
  `publishDocs`, `proposal.apply`, `docs.set`, and `assets.upload`.

```bash
gcloud projects add-iam-policy-binding PROJECT_ID \
  --member="user:teammate@example.com" \
  --role="roles/datastore.viewer" \
  --condition=None
```

### Persona B: Developer harness user

For engineers running `pnpm dev`, syncing `.env` secrets, editing drafts,
uploading assets, iterating on Design Prototypes, and applying reviewed
proposals:

- **GCP IAM**:
  - `roles/datastore.user`
  - `roles/storage.objectUser`
  - `roles/secretmanager.secretAccessor`, scoped with an IAM condition to this
    site's secrets (`projects/<PROJECT_NUMBER>/secrets/<SITE_ID>-*`) when
    multiple sites share one GCP project.
- **CMS UI role**: `EDITOR` or `ADMIN` under **Settings** in `/cms/`.

```bash
PROJECT_NUMBER=$(gcloud projects describe PROJECT_ID --format="value(projectNumber)")

gcloud projects add-iam-policy-binding PROJECT_ID \
  --member="user:dev@example.com" \
  --role="roles/datastore.user" \
  --condition=None

gcloud projects add-iam-policy-binding PROJECT_ID \
  --member="user:dev@example.com" \
  --role="roles/storage.objectUser" \
  --condition=None

gcloud projects add-iam-policy-binding PROJECT_ID \
  --member="user:dev@example.com" \
  --role="roles/secretmanager.secretAccessor" \
  --condition="title=root-SITE_ID-secrets,expression=resource.name.startsWith(\"projects/${PROJECT_NUMBER}/secrets/SITE_ID-\")"
```

### Persona C: Production runtime & CI pipelines

- **PR checks (no credentials needed)**: run
  `pnpm exec root-cms proposal.check cms-proposals/<id>.md`.
- **Schema diffing or applying proposals in CI / running the SSR server**: use
  the site's dedicated service account
  (`root-<site-id>@<project-id>.iam.gserviceaccount.com`) bound to the
  `rootCmsServer` custom role created by `root-cms setup` (via Workload Identity
  Federation in CI or the runtime identity on App Engine / Cloud Run / Cloud
  Functions). Pass `--modified-by <actor-email>` on `proposal.apply` so the CMS
  action log records who approved or merged the change.

### Multi-site warning

Cloud IAM cannot scope Firestore access to `Projects/<site-id>/...`. Any user or
service account with `roles/datastore.viewer` or `roles/datastore.user` on a GCP
project can read or write every Root.js site stored in that Firestore database
when using `firebase-admin` / `root-cms`. If two sites need hard isolation
between harness users, put them in separate GCP projects or separate named
Firestore databases (`firebaseConfig.databaseId`).

## Step 4 — Configure harness guardrails in the repository

When asked to harden a repository for [Antigravity](https://antigravity.google/),
[Claude Code](https://claude.com/claude-code), and
[Codex](https://openai.com/codex/), offer to create or update these files
(confirm before writing):

1. **`AGENTS.md`** (read by Antigravity and Codex; link from `CLAUDE.md` with
   `@AGENTS.md` so all harnesses share one rule set):
   - Require `pnpm exec root-cms generate-types` after `*.schema.ts` edits.
   - Default to `cms-proposals/<id>.md` (the `root-cms-propose` skill) for
     content edits unless the user explicitly asks to write drafts immediately.
   - Require explicit user confirmation before any `publishDocs`,
     `unpublishDocs`, `publishDataSource`, `proposal.apply`, `assets.upload`,
     `docs.set --mode published`, or `root secrets push` / `set` / `rm`.
   - Forbid reading, printing, or committing `.env`, `.env.*`, or credential
     files.
   - Forbid running interactive `gcloud auth login` or
     `gcloud auth application-default login`.
2. **Claude Code `.claude/settings.json`** (if the team uses Claude Code):
   - `permissions.allow`: read-only commands (`client.methods`,
     `proposal.check`, `proposal.diff`, `docs.get`, `prototypes.list`,
     `prototypes.comments`, `errors.list`, `errors.get`, `generate-types`,
     `root startup --json`, `root secrets status`).
   - `permissions.ask`: mutating commands (`client.call`, `proposal.apply`,
     `docs.set`, `docs.upload`, `assets.upload`, `import`, `prototypes.create`,
     `prototypes.update`, `prototypes.frame.set`, `prototypes.delete`,
     `prototypes.frame.delete`, `root secrets push`, `root secrets set`,
     `root secrets rm`).
   - `permissions.deny`: `Read(./.env)`, `Read(./.env.*)`.
3. **Antigravity `.agents/rules/root-cms-safety.md`** (optional workspace rule
   with `trigger: always_on` reinforcing the same boundaries when teams use
   structured `.agents/rules/`).
4. **Refresh bundled skills**: run `pnpm exec root-cms skill.install` (or
   `--force` after upgrading `@blinkk/root-cms`) so every harness has up-to-date
   instructions.

## Guidance for agents

- Never print, echo, log, or commit secret values from `.env`, Secret Manager,
  or OAuth access tokens (when inspecting `tokeninfo`, filter to `"email"` and
  `"scope"` only).
- Never run `gcloud auth login` or `gcloud auth application-default login`
  yourself; ask the user to run them.
- Never grant GCP IAM bindings, release Firebase security rules, or modify
  `Projects/<site-id>.roles` without showing the exact command and getting
  explicit confirmation.
- Never advise using `*@gmail.com` (or any public email domain) in CMS wildcard
  role grants, and advise against `*@domain` wildcards for `ADMIN` or `EDITOR`.
