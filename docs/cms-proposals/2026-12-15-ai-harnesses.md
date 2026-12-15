# Update the developer docs: index, ai-harnesses

- **id:** `2026-12-15-ai-harnesses`
- **version:** 1
- **author:** scripts/propose_docs_copy.ts
- **generated:** 2026-12-15T20:24:49.434Z

## Summary

- Docs/index: Updates the AI agents overview for Markdown proposals, harness directories, and the new AI harnesses page.
- Docs/ai-harnesses: New page: setting up Antigravity, Claude Code, and Codex with Root.js, full CLI capabilities for harnesses, change proposals, Design Prototypes, and IAM/harness permissions.

## Edit `Docs/index`

Updates the AI agents overview for Markdown proposals, harness directories, and the new AI harnesses page.

### Set `content.sections`

```diff yaml
 - id: "overview"
   title: "Overview"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Root.js pairs a TypeScript web framework with a built-in CMS for content-driven websites, so developers, writers, and translators can work on the same site."
       - type: "unorderedList"
         data:
           style: "unordered"
           items:
             - content: "<b>The framework</b> renders TSX on the server, either on demand (SSR) or ahead of time as static HTML (SSG). It's built on <a href=\"https://vite.dev/\">Vite</a> and doesn't ship client-side JavaScript unless you add it."
               items: []
             - content: "<b>The CMS</b> adds visual editing with live preview, localization, releases, and publishing workflows. Content is stored in your own <a href=\"https://firebase.google.com/\">Firebase</a> project, and content models are defined in code."
               items: []
     time: 1790907822269
     version: "2.28.2"
   blocks: []
   _arrayKey: "eapSud"
 - id: "requirements"
   title: "Requirements"
   body:
     blocks:
       - type: "unorderedList"
         data:
           style: "unordered"
           items:
             - content: "<a href=\"https://nodejs.org/\">Node.js</a> 24 (the current LTS) or later."
               items: []
             - content: "A package manager. We recommend <a href=\"https://pnpm.io/\">pnpm</a>, which you can enable with Corepack."
               items: []
             - content: "For the CMS: the <a href=\"https://cloud.google.com/sdk/docs/install\">gcloud CLI</a> and a Google Cloud billing account. The CMS needs Secret Manager and a storage bucket, which require billing, but low-traffic sites usually stay in the free tier."
               items: []
     time: 1790907822269
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       language: "bash"
       code: |-
         node --version  # v24 or later
         corepack enable
       _arrayKey: "LrFxAY"
   _arrayKey: "JHEyeD"
 - id: "ai-setup"
   title: "Set up with an AI agent"
   body:
     blocks:
       - type: "paragraph"
         data:
-          text: "The quickest way to get a working site up is to let a coding agent (like <a href=\"https://claude.com/claude-code\">Claude Code</a>) run the setup steps for you. Start it in the folder where you keep your projects and paste this prompt:"
+          text: "The quickest way to get a working site up is to let an AI coding harness (like <a href=\"https://antigravity.google/\">Antigravity</a>, <a href=\"https://claude.com/claude-code\">Claude Code</a>, or <a href=\"https://openai.com/codex/\">Codex</a>) run the setup steps for you. Start it in the folder where you keep your projects and paste this prompt:"
     time: 1790910943919
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       code: |-
         Set up a new Root.js site. Follow the instructions at
         https://rootjs.dev/skills/root-cms-setup.md
       _arrayKey: "u1vTH9"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "The agent asks a few questions up front: the folder name, whether to use a new or existing Google Cloud project, and a site id. It then creates the project, runs <code>root-cms setup</code> (after showing you a dry run), starts the dev server, and installs the Root.js skills so later sessions know how to work with your content."
           - type: "paragraph"
             data:
               text: "A few steps require your input because they happen in a browser or involve billing: signing in with <code>gcloud</code>, choosing a billing account for a new project, and turning on Google sign-in in the Firebase console. The agent will tell you when to step in."
           - type: "paragraph"
             data:
               text: "If you'd rather do it yourself, the rest of this page covers the same steps."
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "twp5E0"
   _arrayKey: "i4Rqqp"
 - id: "existing-project"
   title: "Set up an existing project"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "If you're joining a team whose site is already set up, you don't need <code>root-cms setup</code>. Clone the repo, open an agent in it, and paste this prompt:"
     time: 1792904944718
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       code: |-
         Set up this Root.js project on my machine. Follow the instructions at
         https://rootjs.dev/skills/root-dev-setup.md
       _arrayKey: "UZ5NbC"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "The agent checks Node.js, pnpm, and <code>gcloud</code>, asks you to sign in to Google Cloud, installs dependencies, pulls the team's shared secrets into <code>.env</code>, verifies that you can reach the CMS, and starts the dev server. It won't modify the project's Google Cloud setup; if you're missing access, it tells you what to ask for."
           - type: "paragraph"
             data:
               text: "To do it yourself:"
         time: 1792904944718
         version: "2.28.2"
       _arrayKey: "vLcQwG"
     - _type: "CodeBlock"
       language: "bash"
       code: |-
         pnpm install

         # Sign in with the account your team added to the project. Both open a browser.
         gcloud auth login
         gcloud auth application-default login

         # Downloads the shared secrets into .env, then starts the server.
         pnpm dev
       _arrayKey: "xCpZyb"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "To use the CMS, you need access to the site's Google Cloud project (for Firestore and Secret Manager) and a role in the CMS, which an admin adds under <b>Settings</b>. If Firestore returns <code>PERMISSION_DENIED</code> locally, run <code>gcloud auth application-default set-quota-project &lt;project-id&gt;</code>."
         time: 1792904944718
         version: "2.28.2"
       _arrayKey: "mFVsP5"
   _arrayKey: "u0O7dr"
 - id: "create-project"
   title: "Create a project"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Scaffold a new project from the <a href=\"https://github.com/blinkk/rootjs/tree/main/examples/starter\">starter</a> template:"
     time: 1790907822269
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       language: "bash"
       code: "pnpm create @blinkk/root my-site"
       _arrayKey: "AGP3Mg"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "The CLI offers to install dependencies and set up Google Cloud for the CMS right away. You can run the setup wizard now (see <a href=\"#set-up-cms\">below</a>) or skip it and run it later. Once scaffolding finishes, start the dev server from the new folder:"
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "7dbM4t"
     - _type: "CodeBlock"
       language: "bash"
       code: |-
         cd my-site
         pnpm install
         pnpm dev
       _arrayKey: "Nny1Tc"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "The site runs at <a href=\"http://localhost:4007\">http://localhost:4007</a>, and pages reload as you edit them. To use a different port, set the <code>PORT</code> environment variable."
           - type: "paragraph"
             data:
               text: "The starter comes with the CMS, a <code>Pages</code> collection, and a route that builds each page from a list of templates:"
           - type: "html"
             data:
               html: |-
                 <pre><code>my-site/
                 ├── collections/
                 │   └── Pages.schema.ts   # The Pages collection
                 ├── components/
                 │   └── PageModules/      # Renders each module with its template
                 ├── layouts/
                 │   └── BaseLayout.tsx    # &lt;html&gt;, &lt;head&gt;, header and footer
                 ├── routes/
                 │   ├── [[...slug]].tsx   # Renders Pages docs by slug
                 │   └── 404.tsx
                 ├── templates/
                 │   └── TemplateHero/     # TemplateHero.schema.ts, .tsx, .module.scss
                 ├── root-cms.d.ts         # Generated types for your schemas
                 └── root.config.ts</code></pre>
           - type: "paragraph"
             data:
               text: "Until the CMS is connected to Google Cloud, the home page shows the setup steps."
           - type: "paragraph"
             data:
               text: "<b>Just the framework?</b> The <a href=\"https://github.com/blinkk/rootjs/tree/main/examples/minimal\">minimal</a> template is a plain Root.js project with a single \"Hello, Root.js\" page at <code>routes/index.tsx</code> and no CMS. It's a good fit for static sites. To add the CMS later, install <code>@blinkk/root-cms</code> and <code>firebase-admin</code> and add <code>cmsPlugin()</code> as described in <a href=\"/docs/cms/\">CMS configuration</a>:"
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "VTGZXe"
     - _type: "CodeBlock"
       language: "bash"
       code: "pnpm create @blinkk/root --template=minimal my-site"
       _arrayKey: "Ex1hwJ"
   _arrayKey: "oC57xz"
 - id: "set-up-cms"
   title: "Connect the CMS to Google Cloud"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "The CMS runs inside your site at <code>/cms/</code> and stores content in Firestore in a Google Cloud project you own. The <code>root-cms setup</code> wizard configures that project for you. If you opted in during <code>create-root</code>, it has already run; otherwise run it from your project directory:"
     time: 1790907822269
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       language: "bash"
       code: "pnpm exec root-cms setup"
       _arrayKey: "DwzL7Q"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "It asks for a new or existing project and a site id, then:"
           - type: "unorderedList"
             data:
               style: "unordered"
               items:
                 - content: "Signs you in with <code>gcloud</code> (if needed) and links a billing account."
                   items: []
                 - content: "Adds Firebase, creates the Firestore database and storage bucket, and applies the CMS's security rules."
                   items: []
                 - content: "Grants you the <code>ADMIN</code> role in the CMS."
                   items: []
                 - content: "Creates a service account for the site to run as in production."
                   items: []
                 - content: "Stores a session secret in Secret Manager, and creates a <code>.root.secrets.json</code> manifest to commit (see <a href=\"#secrets\">Share environment variables</a>)."
                   items: []
                 - content: "Writes the site id and Firebase config into <code>root.config.ts</code>."
                   items: []
           - type: "paragraph"
             data:
               text: "One step is manual because Google doesn't expose an API for it: the wizard asks you to enable Google sign-in in the Firebase console, links you to the right page, and verifies once it's turned on."
           - type: "paragraph"
             data:
               text: "The site id namespaces this site's content, uploads, and secrets so multiple sites can share a single Google Cloud project. The wizard is idempotent and skips anything already configured, so if a step fails, you can fix it and re-run. Pass <code>--dry-run</code> to preview changes first."
           - type: "paragraph"
             data:
               text: "<b>Create your home page</b>"
           - type: "paragraph"
             data:
               text: "Restart the dev server and open <a href=\"http://localhost:4007/cms/\">http://localhost:4007/cms/</a>. In the <code>Pages</code> collection, create a doc with the slug <code>index</code>, add a <b>TemplateHero</b> module, and publish it. It replaces the setup page at <code>/</code>. Other slugs map to their own URL, e.g. <code>about</code> renders at <code>/about</code>."
           - type: "paragraph"
             data:
               text: "To set up Firebase without the wizard, or to see every option the CMS supports, see <a href=\"/docs/cms/\">CMS configuration</a>."
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "SbUshc"
   _arrayKey: "VMwrzY"
 - id: "templates"
   title: "Build pages from templates"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Each page in the starter is built from a list of modules. The <code>Pages</code> collection pulls in every template schema from <code>templates/</code> using <code>schema.glob()</code>:"
     time: 1790907822269
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       language: "ts"
       code: |-
         // @/collections/Pages.schema.ts

         schema.array({
           id: 'modules',
           label: 'Modules',
           of: schema.oneOf({
             // Every `templates/<Name>/<Name>.schema.ts` file is available here.
             types: schema.glob('/templates/*/*.schema.ts'),
           }),
         }),
       _arrayKey: "dxiP7s"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "The route at <code>routes/[[...slug]].tsx</code> loads the doc for the URL with <code>RootCMSClient</code>, and <code>PageModules</code> renders each module with the component that matches its template name. Editors can preview drafts by adding <code>?preview=true</code> to the URL."
           - type: "paragraph"
             data:
               text: "To add a template, create a folder in <code>templates/</code> with a schema and a component of the same name. For example, here's the starter's <code>TemplateHero</code> template:"
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "5dMnL7"
     - _type: "CodeBlock"
       language: "ts"
       code: |-
         // @/templates/TemplateHero/TemplateHero.schema.ts

         import {schema} from '@blinkk/root-cms';

         export default schema.define({
           name: 'TemplateHero',
           description: 'Large page heading with an optional image.',
           fields: [
             schema.string({
               id: 'title',
               label: 'Title',
               translate: true,
             }),
             schema.string({
               id: 'body',
               label: 'Body',
               translate: true,
               variant: 'textarea',
             }),
             schema.image({
               id: 'image',
               label: 'Image',
             }),
           ],
         });
       _arrayKey: "KUvlae"
     - _type: "CodeBlock"
       language: "tsx"
       code: |-
         // @/templates/TemplateHero/TemplateHero.tsx

         import {useTranslations} from '@blinkk/root';
         import {TemplateHeroFields} from '@/root-cms.js';
         import styles from './TemplateHero.module.scss';

         export function TemplateHero(props: TemplateHeroFields) {
           const t = useTranslations();
           return (
             <section className={styles.hero}>
               {props.title && <h1 className={styles.title}>{t(props.title)}</h1>}
               {props.body && <p className={styles.body}>{t(props.body)}</p>}
               {props.image?.src && (
                 <img
                   className={styles.image}
                   src={props.image.src}
                   width={props.image.width}
                   height={props.image.height}
                   alt={props.image.alt || ''}
                 />
               )}
             </section>
           );
         }
       _arrayKey: "u5222f"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "Then regenerate the TypeScript types for your schemas. The new template shows up in the CMS the next time you open it:"
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "IW5CSa"
     - _type: "CodeBlock"
       language: "bash"
       code: "pnpm exec root-cms generate-types"
       _arrayKey: "WBQ9kb"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "Learn more in <a href=\"/docs/cms/schemas/\">Schemas</a> and <a href=\"/docs/cms/data-fetching/\">Data fetching</a>."
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "iLyVO4"
   _arrayKey: "E2oyyK"
 - id: "secrets"
   title: "Share environment variables"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "API keys and other secrets belong in a <code>.env</code> file, which shouldn't be committed. To share them with your team, <code>root secrets</code> stores them in <a href=\"https://cloud.google.com/secret-manager\">Google Cloud Secret Manager</a> and keeps each developer's <code>.env</code> in sync. <code>root-cms setup</code> creates the <code>.root.secrets.json</code> manifest for you; for a project without the CMS, create it with <code>root secrets init</code>:"
     time: 1790907822269
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       language: "bash"
       code: |-
         # Create a manifest (.root.secrets.json) and commit it.
         pnpm exec root secrets init --gcp-project=my-project --gsm-key=my-site-env

         # Upload the values in your .env file.
         pnpm exec root secrets push

         # Teammates download them into their own .env.
         pnpm exec root secrets sync
       _arrayKey: "7ftTsA"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "Once a project has a manifest, <code>root dev</code> syncs the secrets when it starts. See the <a href=\"/docs/cli/#root-secrets\">CLI reference</a> for every command."
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "ouDxuR"
   _arrayKey: "zXbR52"
 - id: "ai-agents"
   title: "Work with AI agents"
   body:
     blocks:
       - type: "paragraph"
         data:
-          text: "Root.js includes skills that teach AI coding agents, such as Claude Code, how to set up the CMS and how to read and edit your content from the command line. If an agent set up your project, they're already installed. Otherwise, install them into your project and commit them:"
+          text: "Root.js includes skills that teach AI coding harnesses — such as <a href=\"https://antigravity.google/\">Antigravity</a>, <a href=\"https://claude.com/claude-code\">Claude Code</a>, and <a href=\"https://openai.com/codex/\">Codex</a> — how to set up the CMS and how to read, prototype, and edit your content from the command line. If an agent set up your project, they're already installed. Otherwise, install them into your project and commit them:"
     time: 1790907822269
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       language: "bash"
       code: "pnpm exec root-cms skill.install"
       _arrayKey: "frFyEQ"
     - _type: "CopyBlock"
       body:
         blocks:
           - type: "paragraph"
             data:
               text: "With the skills installed, you can ask an agent to:"
           - type: "unorderedList"
             data:
               style: "unordered"
               items:
                 - content: "Look up or update content, e.g. \"list the pages that don't have a meta description\"."
                   items: []
-                - content: "Propose content changes as a YAML file that your team reviews in a pull request, then applies with <code>root-cms proposal.apply</code>."
+                - content: "Propose content changes as a Markdown diff file that your team reviews in a pull request, then applies with <code>root-cms proposal.apply</code>."
                   items: []
-                - content: "Create and update design prototypes on <code>/cms/prototypes</code> from your local codebase, address reviewer comments, and turn approved mocks into components (see <a href=\"/docs/cms/#prototypes\">Design prototypes</a>)."
+                - content: "Create and update design prototypes on <code>/cms/prototypes</code> from your local codebase, address reviewer comments, and turn approved mocks into components (see <a href=\"/docs/ai-harnesses/#prototypes\">Design Prototypes</a>)."
                   items: []
                 - content: "Theme the CMS to match your brand (see <a href=\"/docs/cms/customization/#branding\">Branding and themes</a>)."
                   items: []
                 - content: "Set up a fresh clone of the project on a teammate's machine: tools, <code>gcloud</code> sign-in, shared secrets, and CMS access (see <a href=\"#existing-project\">Set up an existing project</a>)."
                   items: []
+                - content: "Audit or configure cloud and harness permissions (see <a href=\"/docs/ai-harnesses/#permissions\">Authentication, permissions, and guardrails</a>)."
+                  items: []
                 - content: "Set up email notifications, including the email service they're sent with (see <a href=\"/docs/cms/notifications/#email-delivery\">Delivering email</a>)."
                   items: []
           - type: "paragraph"
             data:
-              text: "The skills install to an existing agent skills folder, such as <code>.claude/skills</code>, or to <code>.agent/skills</code> if there isn't one. Re-run the command with <code>--force</code> after upgrading <code>@blinkk/root-cms</code> to pick up new versions."
+              text: "The skills install to any existing agent skills folder in your project (such as <code>.agents/skills</code>, <code>.claude/skills</code>, or <code>.codex/skills</code>), or to <code>.agent/skills</code> if there isn't one. Re-run the command with <code>--force</code> after upgrading <code>@blinkk/root-cms</code> to pick up new versions. See <a href=\"/docs/ai-harnesses/\">AI harnesses</a> for harness setup, every CLI workflow, and least-privilege permissions."
         time: 1790907822269
         version: "2.28.2"
       _arrayKey: "sqBKXv"
   _arrayKey: "4LrIEo"
 - id: "next-steps"
   title: "Next steps"
   body:
     blocks:
       - type: "unorderedList"
         data:
           style: "unordered"
           items:
+            - content: "<a href=\"/docs/ai-harnesses/\">AI harnesses</a>: set up <a href=\"https://antigravity.google/\">Antigravity</a>, <a href=\"https://claude.com/claude-code\">Claude Code</a>, or <a href=\"https://openai.com/codex/\">Codex</a>, explore every CLI capability, and configure permissions."
+              items: []
             - content: "<a href=\"/docs/project-structure/\">Project structure</a>: where routes, components, and content models live."
               items: []
             - content: "<a href=\"/docs/routes/\">Routes</a>: file-based routing, data fetching, and SSR."
               items: []
             - content: "<a href=\"/docs/deployment/\">Deployment</a>: deploy your site as static HTML or with a Node.js server."
               items: []
             - content: "<a href=\"/docs/cms/schemas/\">Schemas</a>: define your content models."
               items: []
             - content: "<a href=\"/docs/cli/\">CLI reference</a> and <a href=\"/docs/api/\">API reference</a>."
               items: []
     time: 1790907822269
     version: "2.28.2"
   blocks: []
   _arrayKey: "dOsUoQ"
```

## Create `Docs/ai-harnesses`

New page: setting up Antigravity, Claude Code, and Codex with Root.js, full CLI capabilities for harnesses, change proposals, Design Prototypes, and IAM/harness permissions.

````yaml
meta:
  title: "AI harnesses – Root.js"
  description: "Set up AI coding harnesses like Antigravity, Claude Code, and Codex to build templates, manage CMS content, author change proposals, iterate on prototypes, and enforce least-privilege permissions."
  category: "start"
  navLabel: "AI harnesses"
content:
  title: "AI harnesses"
  body:
    blocks:
      - type: "paragraph"
        data:
          text: "AI coding harnesses such as <a href=\"https://antigravity.google/\">Antigravity</a>, <a href=\"https://claude.com/claude-code\">Claude Code</a>, and <a href=\"https://openai.com/codex/\">Codex</a> can work across both halves of a Root.js site: the code in your repository (routes, templates, elements, and <code>*.schema.ts</code> content models) and the content in your CMS (drafts, releases, translations, assets, data sources, and Design Prototypes)."
      - type: "paragraph"
        data:
          text: "Root.js stays provider-agnostic. Everything a harness needs is exposed through portable <code>SKILL.md</code> files and machine-readable CLI commands on <code>root</code> and <code>root-cms</code>, with JSON output envelopes and PR-reviewed change proposals so automation never bypasses your publishing workflow."
    time: 1797366288439
    version: "2.28.2"
  sections:
    - id: "setup"
      title: "Set up your harness"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "From the directory containing <code>root.config.ts</code>, install the bundled skills into your repository and commit them so everyone on the project shares the same workflows:"
        time: 1797366288439
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            # Auto-detects existing skills folders, or installs to .agent/skills
            pnpm exec root-cms skill.install

            # Refresh installed skills after upgrading @blinkk/root-cms
            pnpm exec root-cms skill.install --force
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "<code>skill.install</code> checks your project root for any existing <code>.&lt;dir&gt;/skills</code> folder first. If none exists yet, it seeds <code>skills/</code> inside any detected harness folder (<code>.agents</code>, <code>.agent</code>, <code>.claude</code>, or <code>.codex</code>), and falls back to <code>.agent/skills</code>. Pass an explicit path when your team standardizes on a specific directory, or when multiple harnesses use different folders:"
              - type: "html"
                data:
                  html: |-
                    <table>
                    <thead>
                    <tr>
                    <th>Harness</th>
                    <th>Workspace skills</th>
                    <th>Project instructions</th>
                    <th>Command &amp; tool rules</th>
                    </tr>
                    </thead>
                    <tbody>
                    <tr>
                    <td><b><a href="https://antigravity.google/">Antigravity</a></b></td>
                    <td><code>.agents/skills/</code> or <code>.agent/skills/</code></td>
                    <td><code>AGENTS.md</code> or <code>GEMINI.md</code></td>
                    <td><code>.agents/rules/*.md</code></td>
                    </tr>
                    <tr>
                    <td><b><a href="https://claude.com/claude-code">Claude Code</a></b></td>
                    <td><code>.claude/skills/</code></td>
                    <td><code>CLAUDE.md</code></td>
                    <td><code>.claude/settings.json</code></td>
                    </tr>
                    <tr>
                    <td><b><a href="https://openai.com/codex/">Codex</a></b></td>
                    <td><code>.agents/skills/</code> or <code>.codex/skills/</code></td>
                    <td><code>AGENTS.md</code></td>
                    <td>Approval policy &amp; <code>AGENTS.md</code></td>
                    </tr>
                    </tbody>
                    </table>
            time: 1797366288439
            version: "2.28.2"
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            # Install into .agents/skills (discovered by Antigravity and Codex) and .claude/skills
            pnpm exec root-cms skill.install .agents/skills
            pnpm exec root-cms skill.install .claude/skills

            # Install a single skill
            pnpm exec root-cms skill.install --skill root-cms-propose
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Before a project even exists on disk — for example, when scaffolding a brand-new site or onboarding a fresh machine — point your harness directly at the hosted skills on <code>https://rootjs.dev/skills/&lt;name&gt;.md</code> (listed in <a href=\"/llms.txt\"><code>llms.txt</code></a>)."
              - type: "paragraph"
                data:
                  text: "<b>Project instructions (<code>AGENTS.md</code>, <code>CLAUDE.md</code>, and <code>ROOT.md</code>).</b> Skills load on demand when a task matches them; put always-on project rules in <code>AGENTS.md</code> at the repository root. If teammates also use <a href=\"https://claude.com/claude-code\">Claude Code</a>, add a one-line <code>CLAUDE.md</code> containing <code>@AGENTS.md</code> so every harness reads one source of truth. For editorial voice and writing rules that both harnesses and CMS features should follow, add a <code>ROOT.md</code> file as well."
            time: 1797366288439
            version: "2.28.2"
        - _type: "CodeBlock"
          code: |-
            # AGENTS.md

            - Run `pnpm exec root-cms generate-types` after editing any `*.schema.ts` file so `root-cms.d.ts` stays current.
            - Prefer CMS change proposals (`cms-proposals/<id>.md`, validated with `pnpm exec root-cms proposal.check`) over direct database writes unless explicitly asked to write drafts now.
            - Never publish or unpublish CMS docs, releases, or data sources unless explicitly instructed.
            - Never read, print, or commit `.env` or credential files. Use `pnpm exec root secrets status` to inspect managed secret names.
            - Never run interactive `gcloud auth login` or `gcloud auth application-default login` commands; ask the user to run them in their own terminal.
    - id: "bundled-skills"
      title: "Bundled skills"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "<code>@blinkk/root-cms</code> ships nine installable skills (plus a hosted v4 upgrade skill). Every skill is also published at <code>https://rootjs.dev/skills/&lt;skill-name&gt;.md</code>:"
          - type: "html"
            data:
              html: |-
                <table>
                <thead>
                <tr>
                <th>Skill</th>
                <th>What it teaches the harness</th>
                </tr>
                </thead>
                <tbody>
                <tr>
                <td><code>root-cms-setup</code></td>
                <td>Scaffold a new site with <code>create-root</code>, create or connect a Google Cloud project, dry-run and run <code>root-cms setup</code>, verify the CMS, and install skills.</td>
                </tr>
                <tr>
                <td><code>root-dev-setup</code></td>
                <td>Set up a cloned project on a developer's machine: check Node.js, pnpm and <code>gcloud</code>, verify sign-ins, sync <code>.env</code> via <code>root secrets</code>, check CMS access, and start <code>pnpm dev</code>.</td>
                </tr>
                <tr>
                <td><code>root-cms-cli</code></td>
                <td>Discover and call any <code>RootCMSClient</code> method with <code>root-cms client.methods</code> and <code>root-cms client.call</code>, upload assets, and sync data sources.</td>
                </tr>
                <tr>
                <td><code>root-cms-propose</code></td>
                <td>Read live drafts and schemas, then author reviewable Markdown change proposals in <code>cms-proposals/*.md</code> without touching the database.</td>
                </tr>
                <tr>
                <td><code>root-cms-apply</code></td>
                <td>Validate, diff, preview, and atomically apply change proposals to CMS drafts with <code>root-cms proposal.*</code>.</td>
                </tr>
                <tr>
                <td><code>root-cms-prototypes</code></td>
                <td>Create and update UX prototype boards for <code>/cms/prototypes</code> using local brand tokens and copy, read and resolve reviewer comments, and export frames.</td>
                </tr>
                <tr>
                <td><code>root-cms-theme</code></td>
                <td>Generate light and dark CMS UI themes from brand colors and fonts using <code>--cms-*</code> CSS custom properties, and check contrast before handing off.</td>
                </tr>
                <tr>
                <td><code>root-cms-email-setup</code></td>
                <td>Deploy the App Engine email delivery service, create its Firestore index and Cloud Scheduler job, and wire notification templates into <code>cmsPlugin()</code>.</td>
                </tr>
                <tr>
                <td><code>root-cms-permissions</code></td>
                <td>Diagnose local <code>gcloud</code>, ADC, Secret Manager, and CMS role issues, recommend least-privilege IAM roles per persona, and configure harness command guardrails.</td>
                </tr>
                <tr>
                <td><code>root-v4-upgrade</code></td>
                <td>Hosted at <a href="/skills/root-v4-upgrade.md"><code>/skills/root-v4-upgrade.md</code></a> (not installed into projects): snapshot pages, upgrade a v3 project to v4, and verify output diffs.</td>
                </tr>
                </tbody>
                </table>
        time: 1797366288439
        version: "2.28.2"
      blocks: []
    - id: "project-and-framework"
      title: "Framework, diagnostics, and secrets"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "Alongside CMS commands, <code>create-root</code> and <code>root</code> provide non-interactive flags and JSON modes so a harness can scaffold code, verify project health, and sync environment variables without hanging on prompts:"
          - type: "unorderedList"
            data:
              style: "unordered"
              items:
                - content: "<b>Scaffolding:</b> <code>pnpm create @blinkk/root my-site --skip-gcp-setup</code> creates the project without launching the interactive setup prompt, so the harness can run <code>pnpm exec root-cms setup --project &lt;id&gt; --site-id &lt;site&gt; --yes --dry-run</code> first and confirm the plan with you."
                  items: []
                - content: "<b>Code and type generation:</b> <code>pnpm exec root codegen template Hero</code> scaffolds boilerplate from <code>codegen/</code> templates, and <code>pnpm exec root-cms generate-types</code> regenerates <code>root-cms.d.ts</code> from <code>*.schema.ts</code>."
                  items: []
                - content: "<b>Startup checks and migrations:</b> <code>pnpm exec root startup --json</code> runs every registered framework and plugin health check in dry-run mode and emits a structured JSON report (for example, outdated Firebase security rules or storage bucket permission issues, each with a <code>fixCommand</code>). Pass <code>--apply</code> to run pending mutating tasks or <code>--strict</code> in CI."
                  items: []
                - content: "<b>Shared secrets:</b> <code>pnpm exec root secrets status</code> lists managed secret keys offline without exposing values; <code>pnpm exec root secrets sync</code> three-way merges Secret Manager values into <code>.env</code>; <code>pnpm exec root secrets push --yes</code> uploads <code>.env</code> non-interactively (refusing without <code>--yes</code> on a non-TTY); and <code>root secrets set &lt;NAME&gt;</code> reads the value from stdin so secrets never appear in command arguments or shell history."
                  items: []
        time: 1797366288439
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            # Run all registered startup health checks as machine-readable JSON
            pnpm exec root startup --json

            # Check which Secret Manager keys exist and whether .env is in sync (no network, no secret values printed)
            pnpm exec root secrets status
    - id: "cms-cli"
      title: "Programmatic CMS access (root-cms client.*)"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "Rather than hardcoding one CLI subcommand per feature, <code>root-cms</code> reflects over the TypeScript declarations of <a href=\"/docs/api/root-cms/#blinkk-root-cms-core-rootcmsclient\"><code>RootCMSClient</code></a> so a harness can discover the live API surface and call any public method directly from the project root."
        time: 1797366288439
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            # 1. Discover every public method signature and its referenced option/return types
            pnpm exec root-cms client.methods --json --types

            # 2. Call any method with a JSON array of positional arguments
            pnpm exec root-cms client.call getDoc '["Pages", "index", {"mode": "draft"}]'
            pnpm exec root-cms client.call listDocs '["Pages", {"mode": "published", "limit": 20}]'

            # Pass "-" to stream large payloads over stdin
            cat payload.json | pnpm exec root-cms client.call saveDraftData -
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Every <code>client.call</code> suppresses the CLI banner, routes internal <code>console.log</code> calls to <code>stderr</code>, and writes a single-line JSON envelope to <code>stdout</code> (<code>{\"ok\": true, \"result\": ...}</code> with exit code <code>0</code>, or <code>{\"ok\": false, \"error\": \"...\"}</code> with exit code <code>1</code>). Firestore <code>Timestamp</code>, <code>GeoPoint</code>, and <code>DocumentReference</code> values round-trip in both arguments and results as <code>{\"_seconds\", \"_nanoseconds\"}</code>, <code>{\"_latitude\", \"_longitude\"}</code>, and <code>{\"_referencePath\"}</code>."
              - type: "paragraph"
                data:
                  text: "What a harness can inspect and manage through the CLI:"
              - type: "unorderedList"
                data:
                  style: "unordered"
                  items:
                    - content: "<b>Documents and schemas:</b> <code>getCollection</code> returns the compiled field schema; <code>getDoc</code>, <code>listDocs</code>, <code>listDocSlugs</code>, and <code>getDocsCount</code> read content; <code>saveDraftData</code> and <code>updateDraftData</code> normalize and validate fields against the collection schema before writing; <code>publishDocs</code> and <code>unpublishDocs</code> manage live state (respecting <code>sys.publishingLocked</code> and archived status). For file-based workflows, <code>docs.get</code>, <code>docs.set</code>, <code>docs.download</code>, <code>docs.upload</code>, <code>export</code>, and <code>import</code> sync JSON directly with disk."
                      items: []
                    - content: "<b>Assets:</b> <code>pnpm exec root-cms assets.upload ./hero.png --folder marketing --alt \"...\"</code> (or <code>client.call uploadAsset</code>) uploads files or whole folders to Cloud Storage, registers image serving URLs when <code>gci</code> is enabled, and automatically syncs replaced assets across every draft doc that references them. <code>listAssets</code> and <code>findDocsUsingAsset</code> trace usage."
                      items: []
                    - content: "<b>Releases and translations:</b> <code>listReleases</code>, <code>getRelease</code>, and <code>setRelease</code> bundle docs and data sources into coordinated launches; <code>loadTranslations</code>, <code>saveTranslations</code>, and <code>loadTranslationsForLocale</code> read and update localized strings."
                      items: []
                    - content: "<b>Data sources and dependency graph:</b> <code>listDataSources</code>, <code>syncDataSource</code>, <code>getFromDataSource</code>, and <code>publishDataSource</code> manage HTTP and Google Sheets feeds; <code>getDependencyGraph</code> and <code>getDocDependencies</code> trace cross-document and asset references."
                      items: []
                    - content: "<b>UI crash reports and audit logs:</b> <code>pnpm exec root-cms errors.list --json</code> and <code>pnpm exec root-cms errors.get &lt;id&gt; --json</code> fetch source-mapped stack traces saved when the CMS UI hits an unhandled error, and <code>client.call listActions</code> queries the CMS activity log."
                      items: []
            time: 1797366288439
            version: "2.28.2"
    - id: "proposals"
      title: "Reviewable change proposals"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "When a human should review content changes before anything touches Firestore — bulk copy updates, SEO passes, translations, or edits prepared by someone with read-only database access — have the harness write a <b>change proposal</b> under <code>cms-proposals/&lt;id&gt;.md</code> instead of calling write methods."
          - type: "paragraph"
            data:
              text: "Each change is a <code>##</code> heading (<code>Edit</code>, <code>Create</code>, <code>Duplicate … to …</code>, <code>Create release</code>, <code>Update release</code>, or <code>Translations</code>), each field operation is a <code>###</code> heading (<code>Set</code>, <code>Insert into … at N</code>, or <code>Remove from … at N</code> using dotted paths relative to <code>fields</code>), and changed values use <code>diff text</code> or <code>diff yaml</code> blocks so pull requests highlight exact line diffs:"
        time: 1797366288439
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          code: |-
            # Refresh the homepage hero for Q3

            - **id:** `2026-08-20-hero-refresh`
            - **version:** 1

            ## Edit `Pages/index`

            Tighten headline and point the primary CTA at the self-serve flow.

            ### Set `hero.title`

            ```diff text
            -Welcome to Acme
            +Build faster with Acme
            ```

            ### Set `hero.cta`

            ```diff yaml
             label: "Get started"
            -url: "/contact"
            +url: "/start"
            ```
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            # Parse and format-check offline (no database access needed — ideal as a PR CI check)
            pnpm exec root-cms proposal.check cms-proposals/2026-08-20-hero-refresh.md

            # Resolve against live drafts and validate against collection schemas without writing
            pnpm exec root-cms proposal.diff cms-proposals/2026-08-20-hero-refresh.md

            # Apply atomically after merge (pass --verify-before to fail if live values drifted)
            pnpm exec root-cms proposal.apply cms-proposals/2026-08-20-hero-refresh.md
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Applying a proposal writes <b>drafts only</b> (draft doc fields, release contents, and draft translations) and aborts without writing anything if even one operation fails validation. Publishing stays a deliberate step in the CMS."
              - type: "paragraph"
                data:
                  text: "To render a running site with an unapplied proposal overlaid on reads — without writing to Firestore — pass the parsed proposal to <code>RootCMSClient</code>:"
            time: 1797366288439
            version: "2.28.2"
        - _type: "CodeBlock"
          language: "ts"
          code: |-
            import fs from 'node:fs';
            import {RootCMSClient, parseProposalFile} from '@blinkk/root-cms/core';

            const parsed = parseProposalFile(
              fs.readFileSync('cms-proposals/2026-08-20-hero-refresh.md', 'utf8'),
              'cms-proposals/2026-08-20-hero-refresh.md'
            );
            if (parsed.ok) {
              const client = new RootCMSClient(rootConfig, {proposal: parsed.proposal});
              // getDoc(), listDocs(), and batch reads now overlay the proposed edits.
            }
    - id: "prototypes"
      title: "Design Prototypes"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "The <code>root-cms prototypes.*</code> commands connect local harnesses to the infinite-canvas prototyping workspace at <code>/cms/prototypes</code>. A harness can read <code>styles/</code>, <code>templates/</code>, and live CMS docs on disk, push desktop and mobile variant frames segmented with <code>&lt;!-- @block ... --&gt;</code> comments, pull and resolve stakeholder comment threads, and turn approved frames into production <code>templates/&lt;Name&gt;/</code> components:"
        time: 1797366288439
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            # Create or update a board (extracts default brand theme tokens from styles/)
            pnpm exec root-cms prototypes.create pricing-refresh --title "Pricing refresh" --upsert

            # Push a frame segmented with <!-- @block key="hero" component="Hero" proposed="true" --> markers
            pnpm exec root-cms prototypes.frame.set pricing-refresh variant-a ./variant-a.html \
              --title "Variant A · Editorial" --width 1440

            # Pull open reviewer comments as JSON, export frames locally, and resolve addressed threads
            pnpm exec root-cms prototypes.comments pricing-refresh --json
            pnpm exec root-cms prototypes.get pricing-refresh ./tmp/pricing-refresh
            pnpm exec root-cms prototypes.comments pricing-refresh --resolve thread-123
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Frames run in a sandboxed Tailwind v4 preview: <code>&lt;script&gt;</code>, <code>&lt;iframe&gt;</code>, inline event handlers, and external <code>&lt;img&gt;</code> hosts outside your project's own CMS asset bucket and <code>lh3.googleusercontent.com</code> are stripped automatically on save."
            time: 1797366288439
            version: "2.28.2"
    - id: "permissions"
      title: "Authentication, permissions, and guardrails"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "Understanding how permissions work in a harness requires distinguishing the <b>browser CMS</b> from the <b>local CLI</b>:"
          - type: "unorderedList"
            data:
              style: "unordered"
              items:
                - content: "<b>Browser CMS UI (Firestore &amp; Storage security rules):</b> editors sign in with Firebase Auth, and the database itself enforces <code>ADMIN</code>, <code>EDITOR</code>, <code>CONTRIBUTOR</code>, and <code>VIEWER</code> from <code>Projects/&lt;site-id&gt;.roles</code> (see <a href=\"/docs/cms/#security-rules\">Security rules and roles</a>)."
                  items: []
                - content: "<b>CLI and local dev server (Google Cloud IAM):</b> <code>root-cms</code> and <code>root dev</code> connect with <code>firebase-admin</code> using Application Default Credentials (ADC). Because <code>firebase-admin</code> is a server SDK, it authenticates through <b>Google Cloud IAM</b> rather than Firestore security rules. Cloud IAM decides whether a harness can read or write Firestore, Cloud Storage, and Secret Manager, while the active <code>gcloud</code> account (or <code>ROOT_CMS_USER</code>) sets the email recorded in <code>sys.modifiedBy</code>, <code>sys.publishedBy</code>, and <code>ActionLogs</code>."
                  items: []
          - type: "paragraph"
            data:
              text: "<b>1. Local sign-in.</b> Developers need two local sign-ins with the <b>same Google account</b>, plus a quota project on ADC so Firestore accepts user credentials. Harnesses must ask the user to run login commands in their own terminal rather than running them in a non-interactive shell:"
        time: 1797366288439
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            # Used by root secrets and to attribute CLI writes in CMS action logs
            gcloud auth login

            # Used by root dev and root-cms to reach Firestore and Cloud Storage
            gcloud auth application-default login
            gcloud auth application-default set-quota-project my-project-id

            # Verify IAM access and look up the account's CMS UI role
            pnpm exec root-cms client.call getUserRole '["you@example.com"]'
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "If a harness needs to run <code>syncDataSource</code> for Google Sheets locally, enable <code>sheets.googleapis.com</code> on the project, share the sheet with the user's email, and include the Sheets read-only scope when logging in to ADC:"
            time: 1797366288439
            version: "2.28.2"
        - _type: "CodeBlock"
          language: "bash"
          code: "gcloud auth application-default login --scopes=\"https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/spreadsheets.readonly\""
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "<b>2. Least-privilege Google Cloud IAM by persona.</b> Grant each person or automation only the Cloud IAM roles their workflow needs:"
              - type: "unorderedList"
                data:
                  style: "unordered"
                  items:
                    - content: "<b>Propose-only harness users (writers, PMs, designers, PR bots):</b> grant <code>roles/datastore.viewer</code> (and <code>roles/storage.objectViewer</code> if reading bucket objects). Their harness can read live docs and schemas and run <code>proposal.check</code> and <code>proposal.diff</code>, while Cloud IAM physically rejects <code>saveDraftData</code>, <code>publishDocs</code>, and <code>proposal.apply</code>. Changes land via pull requests reviewed and applied by a developer or CI job."
                      items: []
                    - content: "<b>Developers:</b> grant <code>roles/datastore.user</code>, <code>roles/storage.objectUser</code>, and <code>roles/secretmanager.secretAccessor</code> scoped with an IAM condition to <code>resource.name.startsWith(\"projects/&lt;project-number&gt;/secrets/&lt;site-id&gt;-\")</code>, plus a CMS role under <b>Settings</b> for browser sign-in."
                      items: []
                    - content: "<b>Production servers and CI:</b> run as the site's dedicated service account (<code>root-&lt;site-id&gt;@&lt;project&gt;.iam.gserviceaccount.com</code>) with the <code>rootCmsServer</code> custom role created by <code>root-cms setup</code>, rather than personal credentials or broad <code>Editor</code> / <code>Owner</code> keys."
                      items: []
              - type: "paragraph"
                data:
                  text: "<b>Multi-site isolation.</b> Cloud IAM applies to an entire Firestore database and Storage bucket — it cannot be scoped to <code>Projects/&lt;site-id&gt;</code>. When multiple sites share one Google Cloud project (see <a href=\"/docs/cms/multi-site/\">Multi-site</a>), anyone with <code>roles/datastore.user</code> or <code>roles/datastore.viewer</code> can reach every site in that database from <code>root-cms</code>. Put sites that require hard isolation between harness users in separate Google Cloud projects or separate named Firestore databases (<code>firebaseConfig.databaseId</code>)."
              - type: "paragraph"
                data:
                  text: "<b>3. Harness command permissions.</b> Even when a developer holds write IAM, configure the harness itself so read-only discovery runs smoothly, mutating commands ask for confirmation, and <code>.env</code> stays off-limits. For example, in <a href=\"https://claude.com/claude-code\">Claude Code</a>'s <code>.claude/settings.json</code> (commit to share with the team):"
            time: 1797366288439
            version: "2.28.2"
        - _type: "CodeBlock"
          language: "json"
          code: |-
            // @/.claude/settings.json

            {
              "permissions": {
                "allow": [
                  "Bash(pnpm exec root-cms client.methods*)",
                  "Bash(pnpm exec root-cms proposal.check*)",
                  "Bash(pnpm exec root-cms proposal.diff*)",
                  "Bash(pnpm exec root-cms docs.get*)",
                  "Bash(pnpm exec root-cms prototypes.list*)",
                  "Bash(pnpm exec root-cms prototypes.comments*)",
                  "Bash(pnpm exec root-cms errors.list*)",
                  "Bash(pnpm exec root-cms errors.get*)",
                  "Bash(pnpm exec root-cms generate-types*)",
                  "Bash(pnpm exec root startup --json*)",
                  "Bash(pnpm exec root secrets status*)"
                ],
                "ask": [
                  "Bash(pnpm exec root-cms client.call*)",
                  "Bash(pnpm exec root-cms proposal.apply*)",
                  "Bash(pnpm exec root-cms docs.set*)",
                  "Bash(pnpm exec root-cms docs.upload*)",
                  "Bash(pnpm exec root-cms assets.upload*)",
                  "Bash(pnpm exec root-cms import*)",
                  "Bash(pnpm exec root secrets push*)",
                  "Bash(pnpm exec root secrets set*)",
                  "Bash(pnpm exec root secrets rm*)"
                ],
                "deny": [
                  "Read(./.env)",
                  "Read(./.env.*)"
                ]
              }
            }
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "In <a href=\"https://antigravity.google/\">Antigravity</a> and <a href=\"https://openai.com/codex/\">Codex</a>, encode the same boundaries in <code>AGENTS.md</code> (and <code>.agents/rules/*.md</code> in <a href=\"https://antigravity.google/\">Antigravity</a>), and keep shell execution in supervised approval mode whenever working against a production Firestore project."
              - type: "paragraph"
                data:
                  text: "To have an agent audit your current credentials, check IAM and CMS access, or generate the exact commands to ask a project admin for access, run the permissions skill:"
            time: 1797366288439
            version: "2.28.2"
        - _type: "CodeBlock"
          code: |-
            Audit my Root.js permissions and harness setup. Follow the instructions at
            https://rootjs.dev/skills/root-cms-permissions.md
````
