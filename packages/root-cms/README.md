# Setting up Firestore

Firestore must be setup as `Native Mode` and not `Datastore Mode`

Firestore read/writes will need to be locked down by adding the following to the security rules (in Firebase's Firestore UI):

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // === BEGIN ROOT CMS MANAGED RULES (version: 3) — DO NOT EDIT ===
    match /{document=**} {
      allow read, write: if false;
    }

    match /Projects/{project} {
      allow read: if isSignedIn() && userCanRead();
      allow write: if isSignedIn() && userIsAdmin();

      // Default for shared CMS collections (Published, Scheduled, etc.).
      match /{collection}/{document=**} {
        allow read: if isSignedIn() && userCanRead();
        allow write: if isSignedIn() && userCanPublish();
      }

      // Draft and collaborative collections (CONTRIBUTOR+).
      match /Collections/{collectionId}/Drafts/{document=**} {
        allow write: if isSignedIn() && userCanEdit();
      }
      match /Assets/{document=**} {
        allow write: if isSignedIn() && userCanEdit();
      }
      match /Translations/{document=**} {
        allow write: if isSignedIn() && userCanEdit();
      }
      match /TranslationsManager/draft/Translations/{document=**} {
        allow write: if isSignedIn() && userCanEdit();
      }
      match /DataSources/{dataSourceId} {
        allow create:
          if isSignedIn() && userCanEdit()
          && !('publishedAt' in request.resource.data)
          && !('publishedBy' in request.resource.data)
          && !isAutoPublish(request.resource.data);
        allow update:
          if isSignedIn() && userCanEdit()
          && request.resource.data.get('publishedAt', null) == resource.data.get('publishedAt', null)
          && request.resource.data.get('publishedBy', null) == resource.data.get('publishedBy', null)
          && isAutoPublish(request.resource.data) == isAutoPublish(resource.data)
          && (!isAutoPublish(resource.data) || request.resource.data.diff(resource.data).affectedKeys().hasOnly(['syncedAt', 'syncedBy']));
        allow delete:
          if isSignedIn() && userCanEdit()
          && !('publishedAt' in resource.data);
        match /Data/draft {
          allow write: if isSignedIn() && userCanEdit();
        }
      }
      match /Releases/{releaseId} {
        allow create:
          if isSignedIn() && userCanEdit()
          && !('scheduledAt' in request.resource.data)
          && !('publishedAt' in request.resource.data);
        allow update:
          if isSignedIn() && userCanEdit()
          && !('scheduledAt' in resource.data)
          && !('publishedAt' in resource.data)
          && !('scheduledAt' in request.resource.data)
          && !('publishedAt' in request.resource.data);
        allow delete:
          if isSignedIn() && userCanEdit()
          && !('scheduledAt' in resource.data)
          && !('publishedAt' in resource.data);
      }
      match /Tasks/{document=**} {
        allow write: if isSignedIn() && userCanEdit();
      }
      match /Counters/tasks {
        allow create, update: if isSignedIn() && userCanEdit();
      }

      // Presence and per-user collections (all signed-in project members).
      match /Viewers/{viewerDoc} {
        allow write: if isSignedIn() && userCanRead();
      }
      match /UserProfiles/{email} {
        allow create, update:
          if isSignedIn() && userCanRead() && request.auth.token.email == email;
      }
      match /Users/{uid} {
        allow create, update:
          if isSignedIn() && userCanRead() && request.auth.uid == uid;
      }
      match /AiChats/{chatId} {
        allow create:
          if isSignedIn() && userCanRead()
          && request.resource.data.createdBy == request.auth.token.email;
        allow update:
          if isSignedIn() && userCanRead()
          && resource.data.createdBy == request.auth.token.email
          && request.resource.data.createdBy == request.auth.token.email;
        allow delete:
          if isSignedIn() && userCanRead()
          && resource.data.createdBy == request.auth.token.email;
      }

      // Role helpers.
      function isSignedIn() {
        return request.auth != null && request.auth.token.email != null;
      }
      function getRoles() {
        return get(/databases/$(database)/documents/Projects/$(project)).data.get('roles', {});
      }
      function hasRole(allowed) {
        let roles = getRoles();
        let email = request.auth.token.email;
        let domain = '*@' + email.split('@')[1];
        return (roles.get(email, '') in allowed) || (roles.get(domain, '') in allowed);
      }
      function userCanRead() {
        return hasRole(['ADMIN', 'EDITOR', 'CONTRIBUTOR', 'VIEWER']);
      }
      function userCanEdit() {
        return hasRole(['ADMIN', 'EDITOR', 'CONTRIBUTOR']);
      }
      function userCanPublish() {
        return hasRole(['ADMIN', 'EDITOR']);
      }
      function userIsAdmin() {
        return hasRole(['ADMIN']);
      }
      function isAutoPublish(data) {
        return ('cron' in data) && (data.cron is map) && data.cron.get('autoPublish', false) == true;
      }
    }
    // === END ROOT CMS MANAGED RULES ===
  }
}
```

`npx root-cms update-firebase-security-rules` keeps these rules up to date. It
only replaces the block between the `BEGIN` / `END` comments, so put any custom
rules outside of it. Rules without the comments are only replaced automatically
when they exactly match the rules from an earlier Root.js CMS version;
otherwise merge them by hand or pass `--force` to overwrite them.

The same command updates the Firebase Storage rules for
`firebaseConfig.storageBucket`. Storage rules are self-contained (they do not
read from Firestore) and authorize uploads under `{site}/uploads/**` using the
`rootCmsRoles` custom claim synced onto the user's Firebase Auth token at
sign-in:

```
rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    // === BEGIN ROOT CMS MANAGED RULES (version: 2) — DO NOT EDIT ===
    match /{allPaths=**} {
      allow read, write: if false;
    }

    match /{site}/uploads/{allPaths=**} {
      allow read;
      allow write:
        if request.auth != null
        && request.auth.token.get('rootCmsRoles', {}).get(site, '') in ['ADMIN', 'EDITOR', 'CONTRIBUTOR'];
    }
    // === END ROOT CMS MANAGED RULES ===
  }
}
```

These Storage rules (v2) authorize uploads from the `rootCmsRoles` custom claim,
which the CMS server stamps on each user at sign-in. The server's service
account needs `firebaseauth.users.update` to do that, and
`firebaseauth.users.get` to list users and revoke the claim when a `*@domain`
entry is removed or downgraded in the sharing settings (both included in the
`rootCmsServer` role created by `root-cms setup`).

When upgrading an existing project, do these in order:

1. Grant the permission first: re-run `root-cms setup --project <project>` and
   accept the prompt to add the missing permissions to `rootCmsServer`, or run
   `gcloud iam roles update rootCmsServer --project <project> --add-permissions=firebaseauth.users.update`.
   If your server uses a different role or service account, grant
   `firebaseauth.users.update` there instead.
2. Then run `root-cms update-firebase-security-rules`.
3. Have users sign in to the CMS again so they receive the claim.

If the Storage rules are released before the permission is granted, nobody gets
the claim and uploads and deletes from the CMS fail with a permission error.
`update-firebase-security-rules` and `init-firebase` guard against this: when
`rootCmsServer` exists without the permission, they still update the Firestore
rules but leave the Storage rules as-is and print the fix. If the role can't be
inspected they release the rules and print a warning. Pass
`--skip-permission-check` to release the Storage rules regardless.

In Firestore, add a document at `Projects/<yourprojectid>` with a value of `{roles: {"youremail@yourdomain.tld": "ADMIN"}}`.

Using Firestore Studio:

- Under `Give the collection an ID`, set `Collection ID` to `Projects`
- Under `Add its first document` set `Document ID` to your project ID
- For the first record set `Field name` to `roles` with a `Field type` of `map`
- In the map set the new `Field name` to your e-mail, `Field type` to `string` and `Field value` to `ADMIN` and save.

## A note on `*@domain` role grants

The rules above support a wildcard `*@example.com` entry in `roles` that
matches every signed-in user whose verified email ends in `@example.com`.
This is convenient for granting access to a whole workspace, but be aware:

- Anyone Firebase Auth admits with an `@example.com` email — including
  newly-created accounts and any account that you no longer control —
  gains the role immediately, with no opt-in or audit trail.
- Never use a wildcard for a free-email provider (e.g. `*@gmail.com`):
  that grants access to anyone with a Google account.
- Prefer explicit per-email grants for `ADMIN` and `EDITOR`; reserve the
  wildcard for `CONTRIBUTOR` or `VIEWER` if you use it at all.

# CLI for AI agents (`root-cms client.*`)

The `root-cms` CLI exposes two commands that let an AI coding agent (or any
script) drive the `RootCMSClient` programmatically. Run them from the root of a
Root.js project (a directory containing `root.config.ts`).

Discover the available API:

```bash
# Human-readable list of methods + descriptions
root-cms client.methods

# Machine-readable JSON, including referenced type/interface definitions
root-cms client.methods --json --types
```

Call any method with a JSON array of positional arguments:

```bash
# getDoc(collectionId, slug, options)
root-cms client.call getDoc '["Pages", "home", {"mode": "draft"}]'

# A no-arg method (omit the JSON array)
root-cms client.call publishScheduledDocs

# Read large args from stdin by passing `-`
echo '["Pages/home", {"title": "Hello"}]' | root-cms client.call saveDraftData -
```

`client.call` prints a single-line JSON envelope to stdout and exits non-zero
on failure:

```json
{"ok": true, "result": <value>}
{"ok": false, "error": "<message>"}
```

Firestore `Timestamp`, `GeoPoint`, and `DocumentReference` values are encoded
as `{"_seconds","_nanoseconds"}`, `{"_latitude","_longitude"}`, and
`{"_referencePath"}` respectively in both arguments and results.

## Change proposals

AI agents can **propose** content changes instead of writing them straight to
Firestore. A proposal is a single Markdown file describing the edits — doc id,
field path, old value, new value — that gets committed to your repo and
reviewed in a pull request. Nothing touches the database until you apply it.

Each change and op is a heading, and each edited value is a `diff` code block,
so the pull request shows exactly which lines change:

````md
# Refresh the homepage hero

- **id:** `2026-08-20-hero-refresh`
- **version:** 1

## Edit `Pages/home`

### Set `hero.title`

```diff text
-Welcome to Acme
+Build faster with Acme
```
````

A value block is `text` (the string, verbatim), `yaml`, or `json`. A `diff`
block holds the whole value with each line prefixed by `" "` (unchanged), `-`
(before), or `+` (after). Proposals can also be written in YAML (`.yaml`
files), the original format.

Supported change kinds are `doc.edit`, `doc.create`, `doc.duplicate`,
`release.create`, `release.update`, and `translations` (headings `## Edit`,
`## Create`, `## Duplicate … to …`, `## Create release`, `## Update release`,
and `## Translations`). Edit operations
(`set`, `insert_item`, `remove_item`) use dotted field paths with zero-based
array indices, and apply in order.

Three commands drive the workflow:

```bash
# Check the proposal format. No db access, so it works as a CI gate on a PR.
root-cms proposal.check cms-proposals/2026-08-20-hero-refresh.md

# Resolve against the live db, validate against collection schemas, and
# report what it would write.
root-cms proposal.diff cms-proposals/2026-08-20-hero-refresh.md

# Apply it.
root-cms proposal.apply cms-proposals/2026-08-20-hero-refresh.md
```

Applying writes **drafts only** — it never publishes, schedules, or deletes —
and nothing is written unless every change in the proposal resolves cleanly.
Each command prints the same single-line JSON envelope as `client.call`.

A proposal's `before` values are documentation for the human reading the diff;
they are not checked against the database unless you pass `--verify-before`.

### Previewing a proposal

`RootCMSClient` can overlay an unapplied proposal on everything it reads, so
you can see proposed content rendered on a running site before accepting it:

```ts
import {RootCMSClient, parseProposalFile} from '@blinkk/root-cms/core';

const filepath = 'cms-proposals/x.md';
const res = parseProposalFile(fs.readFileSync(filepath, 'utf8'), filepath);
if (res.ok) {
  const client = new RootCMSClient(rootConfig, {proposal: res.proposal});
  // getDoc(), listDocs(), and batch reads now reflect the proposal.
}
```

The overlay applies to reads only. Writes never fold the proposal in, and
`getRawDoc()` / `listDocs({raw: true})` deliberately bypass it so proposed
content can never leak into a `setRawDoc()` round-trip.

## Downloadable agent skill

Ready-to-use skills that teach AI coding agents how to use these commands ship
with the package: `root-cms-setup` (creating a new site and running `root-cms
setup`), `root-dev-setup` (onboarding a cloned project on a developer's
machine), `root-cms-cli` (the `client.*` commands), `root-cms-propose`
(authoring change proposals), `root-cms-apply` (reviewing and applying them),
`root-cms-prototypes` (iterating on Design Prototypes), `root-cms-theme`
(generating a theme for the CMS UI), `root-cms-email-setup` (deploying the
email service and setting up email notifications), and `root-cms-permissions`
(auditing IAM, ADC, CMS roles, and harness command guardrails). Install them
with:

```bash
root-cms skill.install
```

Root stays agnostic of any particular AI provider: the command auto-detects
existing agent skills directories (e.g. `.agents/skills`, `.claude/skills`,
`.codex/skills`, `.agent/skills`, or any `.*/skills` directory already in your
project) and installs into them. If none is found, it installs to
`.agent/skills`. Pass an explicit directory to override detection (e.g.
`root-cms skill.install ./my-agent/skills`), or `--force` to overwrite an
existing copy. Pass `--skill <name>` to install just one of them.

# Embedding the CMS (`@blinkk/root-cms/browser-client`)

`@blinkk/root-cms/browser-client` is a dependency-free, framework-agnostic
browser library for embedding Root CMS into another site. It wraps the
underlying iframe/postMessage wiring behind a typed API, so the wire protocol
can evolve without breaking your integration.

For pop-up/iframe embedding (the doc editor and Root AI), the embedding page's
origin must be allowlisted in the CMS plugin config:

```ts
// root.config.ts
cmsPlugin({
  // ...
  allowedIframeOrigins: ['https://app.example.com'],
});
```

## Headless doc editor (pop-up or iframe)

Opens `/cms/embed/content/<collection>/<slug>`, a minimal version of the doc
editor with explicit (non-auto) saving. In `popup` mode, call from a user
gesture (e.g. a click handler) to avoid pop-up blockers. Closing the editor
discards unsaved changes.

```ts
import {RootCMSBrowserClient} from '@blinkk/root-cms/browser-client';

const root = new RootCMSBrowserClient({cmsOrigin: 'https://cms.example.com'});

const editor = root.openEditor('Pages/about', {
  mode: 'popup', // or 'iframe' (pass `container`)
  deeplink: 'hero.title', // optional: field to scroll to on load
});
editor.on('ready', () => console.log('editor loaded'));
editor.on('saved', () => location.reload());
editor.on('published', () => editor.closeAndReload());
editor.on('close', () => console.log('editor closed'));
editor.focusField('hero.image'); // scroll the editor to a field
editor.reload();
editor.close(); // or editor.closeAndReload()
```

## Headless Root AI (pop-up or iframe)

Opens `/cms/embed/ai`, the compact Root AI chat, optionally with a doc as
context:

```ts
const ai = root.openRootAI({docId: 'Pages/about', mode: 'popup'});
ai.on('ready', () => console.log('chat loaded'));
ai.close();
```

## Field focus from the in-CMS preview pane ("click to edit")

When your site is rendered inside the CMS preview pane, use a
`PreviewConnection` to focus editor fields from the page and to highlight page
nodes when the editor requests it. The preview pane is same-origin with the
CMS, so no config is needed and the connection is inert when the page is not
embedded:

```ts
import {RootCMSBrowserClient} from '@blinkk/root-cms/browser-client';

const preview = RootCMSBrowserClient.connectPreview();
if (preview.isEmbedded) {
  // "Click to edit": focus the field in the doc editor.
  el.addEventListener('click', () => preview.focusField('hero.title'));
  // Highlight page nodes when the editor hovers/focuses a field.
  preview.on('highlight', ({deepKey, scroll}) => {
    clearHighlights();
    if (deepKey) highlightNode(deepKey, {scroll});
  });
}
```
