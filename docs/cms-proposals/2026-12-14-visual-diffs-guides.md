# Mention visual diffs in Publishing & Editing guides and home page

- **id:** `2026-12-14-visual-diffs-guides`
- **version:** 1
- **author:** agent

## Summary

Guides/publishing: Mention visual diffs in draft publishing, releases, and version history.
Guides/editing: Mention visual diffing drafts against live pages under Live preview.
Pages/index: Mention visual diffs subtly in the Publishing highlight and Version history card.

## Edit `Guides/publishing`

Mention visual diffs alongside field diffs for publishing, releases, and version history.

### Set `content.sections`

```diff yaml
 - id: "drafts-and-publishing"
   title: "Work in drafts before publishing"
   body:
     blocks:
       - type: "paragraph"
         data:
-          text: "Edits never go straight to the live site. Changes stay in a draft until you review them in preview and choose to publish. In the publish dialog, you can compare the draft against the live version and add a short note about what changed, or have Root AI summarize the diff for you."
+          text: "Edits never go straight to the live site. Changes stay in a draft until you review them in preview and choose to publish. Before publishing, you can open a full diff comparing the draft against what's live — both field by field and visually, side by side or with a before-and-after swipe slider across desktop, tablet, and mobile — then add a short note or have Root AI summarize the changes for you."
       - type: "paragraph"
         data:
           text: "Only Editors and Admins can publish, so Contributors can prepare drafts for someone else to review and approve."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "pZ1t9R"
 - id: "scheduling"
   title: "Scheduled publishing"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Pick a date and time, and the page publishes automatically. Nobody has to be online at midnight to push a button, and the scheduled time shows up in the doc's status so the whole team can see it."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "kTKhf2"
 - id: "releases"
   title: "Bundle changes into releases"
   body:
     blocks:
       - type: "paragraph"
         data:
-          text: "A release groups multiple docs, along with connected data like a pricing spreadsheet, so they all go live together. Teams can assemble a release over days or weeks, preview the combined changes, and publish everything in one click or schedule it for launch time. Nothing goes out early, and nothing gets forgotten."
+          text: "A release groups multiple docs, along with connected data like a pricing spreadsheet, so they all go live together. Teams can assemble a release over days or weeks, review field and visual diffs across every page in the release, and publish everything in one click or schedule it for launch time. Nothing goes out early, and nothing gets forgotten."
     time: 1790652823393
     version: "2.28.2"
   caption: "Upcoming and past releases, each bundling docs and data sources with an owner and scheduled publish time."
   image:
     filename: "cms-releases.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491595558"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/aKeAAQwlrnX0Q44aSjAA8PkMFAt-aGahIIORbxFBIu5XG4VflZt7NIX0hZwX6AnspmIAy41mKugFh-mq565qH9g_xwo09E8M-mhU"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/05fa3a7a9c63d9fd43e93093e901048ea70be0a6.png"
     alt: "The Releases page in the Root.js CMS, listing scheduled, unpublished and published releases that bundle docs and data sources, with who last acted on each and when."
     assetId: "vhBjYc649YcH"
   _arrayKey: "qizD3W"
 - id: "checks"
   title: "Automated publishing checks"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Publishing checks run automatically whenever someone goes to publish. A built-in check flags missing translations, and developers can add custom checks for things like broken links, missing alt text, required legal copy, or SEO fields. Each check can either warn the editor or block publishing until it's resolved."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "9YcVYp"
 - id: "history"
   title: "Full version history"
   body:
     blocks:
       - type: "paragraph"
         data:
-          text: "The CMS saves a snapshot every time a doc is saved, plus a tagged version whenever it's published. You can compare any two versions side by side, restore an older version, or copy it into a new doc. Individual fields keep their own history too, so you can roll back a single paragraph without undoing the rest of the page."
+          text: "The CMS saves a snapshot every time a doc is saved, plus a tagged version whenever it's published. You can compare any two versions side by side — inspecting both the changed fields and a visual diff of the rendered page — restore an older version, or copy it into a new doc. Individual fields keep their own history too, so you can roll back a single paragraph without undoing the rest of the page."
     time: 1790652823393
     version: "2.28.2"
   caption: "Version history showing every save and publish, who made it, and options to compare, restore, or copy."
   image:
     filename: "cms-version-history.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491607618"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/LYJuuHd5pcp2n5M85MMcL_FNM2gxSyqd3vsh7Q3oDtnnlfvQ_YH7DKzrFoYLG4KEghVZuMIzJu6nvrw7T0or7wfcLhDNsscpQ7Q"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/f976885a37f62618843d73ab1f211bf13eebe912.png"
     alt: "The version history of a page in the Root.js CMS, listing autosaved and published versions with who made each one, a publish message, and actions to compare, restore, or copy a version."
     assetId: "ftvaLtDdC8Yz"
   _arrayKey: "GLxLUz"
```

## Edit `Guides/editing`

Mention opening a visual diff from draft edits in the live preview section.

### Set `content.sections`

```diff yaml
 - id: "live-preview"
   title: "Live preview of the real site"
   body:
     blocks:
       - type: "paragraph"
         data:
-          text: "The preview renders your actual website using draft content, so what you see in the editor matches what visitors will see. You can view desktop, tablet, and mobile sizes side by side, switch languages, and click any element in the preview to jump straight to its field."
+          text: "The preview renders your actual website using draft content, so what you see in the editor matches what visitors will see. You can view desktop, tablet, and mobile sizes side by side, switch languages, and click any element in the preview to jump straight to its field. When a draft has unpublished edits, you can also open a visual diff to see what changed compared to the live page."
       - type: "paragraph"
         data:
           text: "You can share preview links with anyone who has CMS access. Stakeholders who only need to review drafts can be given the read-only Viewer role."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "tlpPlh"
 - id: "structured-content"
   title: "Reusable sections that stay on brand"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Developers define the building blocks for each page type, like a hero banner, a product grid, or a row of cards. Editors add, remove, and reorder those blocks to put together new pages without writing code. Because the layout and styling are handled by the components, pages stay consistent and accessible, and you can't accidentally break the design."
       - type: "unorderedList"
         data:
           style: "unordered"
           items:
             - content: "Rich text editing with formatting, links, and embedded components."
             - content: "Image fields with alt text and a shared asset library."
             - content: "References between docs, such as a landing page that pulls in a set of products."
             - content: "Field-level help text so editors know what each input is for."
     time: 1790652823393
     version: "2.28.2"
   caption: "Collections organize your content by type, showing each doc’s status, last editor, and preview thumbnail."
   image:
     filename: "cms-content-list.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491579927"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/Y4Yn64I4KQUrbhtINn9xVHA2pOvoFmei4wGHTHBTWVcuM32zSfpmdgJbnW61dNaTI18x3aVsOsSSxRlXMAvHwstmTigKmuVsohk"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/f2f0dbd248d02968a34b301fa6aa58ad6c7abee4.png"
     alt: "The Content page in the Root.js CMS, with the site’s collections on the left and the docs in the Pages collection listed with thumbnails, titles, publishing status, and who last edited them."
     assetId: "9aFbTJ5hfYfT"
   _arrayKey: "imOYfl"
 - id: "search"
   title: "Find anything with ⌘K"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "On larger sites with hundreds or thousands of docs, press ⌘K (or Ctrl+K on Windows) anywhere in the CMS to search across every collection, including text inside fields. Inside a long doc, the in-editor search lets you jump straight to a field by its label or contents."
     time: 1790652823393
     version: "2.28.2"
   caption: "Global search finding every doc and field that mentions “carrot”."
   image:
     filename: "cms-global-search.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491588753"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/Ueq3I9H46oD6oeUQFhCED-4D-WjuW5gH_O7dfyxJLf_oqLrsIO7Sx0C1YCZlQusOoPbv9afs2hVFh_YjFnA_uy5CikvVx6tJwkE"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/194f13f3b788d82e6c25c329ec086fa502e2a3b4.png"
     alt: "The Root.js CMS ⌘K global search open over the Content page, with results for “carrot” across a data source, docs, and matching text inside doc fields."
     assetId: "y8FnZUaC0n3k"
   _arrayKey: "d63uAD"
 - id: "safety-nets"
   title: "Autosave and easy rollbacks"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Drafts save automatically as you work, and nothing changes on the live site until someone publishes it. Undo and redo work across fields, every save is recorded in version history, and you can roll back an individual field to an earlier value at any time. See <a href=\"/guides/publishing/\">Publishing, scheduling, and releases</a>."
     time: 1790652823393
     version: "2.28.2"
   _arrayKey: "cp9Kpg"
```

## Edit `Pages/index`

Mention visual diffs subtly in the Publishing spotlight highlight and Version history feature card.

### Set `content.modules`

```diff yaml
 - command: "pnpm create @blinkk/root"
   id: "hero"
   _type: "TemplateHero"
   buttons:
     - options:
         - "variant:primary"
       label: "Get started"
       href: "/docs/"
       _arrayKey: "tkylHo"
     - options:
         - "variant:outline"
       label: "View on GitHub"
       href: "https://github.com/blinkk/rootjs"
       _arrayKey: "jbmF0K"
   eyebrow: "Root.js · The Web Platform"
   title: "Build. Edit. Ship."
   body:
     time: 1795304336520
     blocks:
       - type: "paragraph"
         data:
           text: "Root.js pairs a fast web framework with a CMS your whole team will actually enjoy:<br>live previews, AI, localization, and publishing workflows, all built in."
     version: "lexical-0.31.2"
   _arrayKey: "EpgG3y"
   image:
     filename: "cms-editor-preview.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491584003"
     width: 2880
     height: 1800
     src: "https://lh3.googleusercontent.com/7I-eI1dRSFbXSazRNOgGiWu4g90v7uYKLr3q7QYpsviKvNas2NxL-ShzI1LDKPEc8SL7ktoUDpCBAs36l3I5aSNB-ugDz0yck9bW"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/b48a006134f1b5776b046ef24594e56bfec27c6f.png"
     alt: "The Root CMS doc editor, with the fields for a garden market landing page on the left and a live desktop and mobile preview of the page on the right."
     assetId: "PKJjP1TLJKIp"
 - eyebrow: "One platform"
   options:
     - "theme:tint"
   title: "One system for code and content"
   body: "Most teams end up wiring together a separate framework, headless CMS, translation tool, and deploy pipeline. Root.js ships them together so they share the same schemas, routes, and previews."
   id: "platform"
   _type: "TemplatePillars"
   pillars:
     - icon: "code"
       body: "Write server-rendered TSX with file-based routing and web component islands, backed by Vite."
       bullets:
         - text: "Zero client JavaScript by default"
           _arrayKey: "mnKKEh"
         - text: "i18n routing and sitemaps built in"
           _arrayKey: "V6zsKr"
         - text: "Deploy to Firebase or App Engine"
           _arrayKey: "xNrqx5"
       title: "A TypeScript framework built on Vite"
       link:
         href: "/guides/"
         label: "Read the guides"
       eyebrow: "Build"
       _arrayKey: "JASSY1"
     - icon: "preview"
       link:
         label: "Explore the CMS"
         href: "#features"
       eyebrow: "Manage"
       bullets:
         - text: "Content models defined in code"
           _arrayKey: "Q24fs6"
         - text: "Schedule launches with releases"
           _arrayKey: "qX7qKV"
         - text: "Roles, publishing locks, and version history"
           _arrayKey: "HZRl8H"
       body: "Edit fields alongside a live preview, coordinate launches with releases, and manage translations and comments in one UI."
       title: "A CMS backed by your own Firestore"
       _arrayKey: "jsPEO2"
     - bullets:
         - text: "Design and iterate on new pages and components"
           _arrayKey: "AUYudp"
         - text: "Chat with docs, schemas, and releases in the CMS"
           _arrayKey: "OVFaAd"
         - text: "Bring your own model provider or AI coding tool"
           _arrayKey: "TkUoIm"
       icon: "ai"
       eyebrow: "Automate"
       title: "AI that works with your schemas"
       link:
         href: "#root-ai"
         label: "See Root AI"
       body: "Use Root AI in the CMS—or connect tools like Antigravity and Claude Code—to design new pages, draft and translate content, and ship under your team’s review."
       _arrayKey: "763aZQ"
   _arrayKey: "lw4P8z"
 - title: "Built-in AI that understands your schemas"
   body:
     time: 1790641965893
     version: "lexical-0.31.2"
     blocks:
       - data:
           text: "Ask Root AI to search, draft, translate, or reorganize content across your site. Because it uses the same CMS actions your editors do, every edit lands as a draft you can review before publishing."
         type: "paragraph"
   id: "root-ai"
   _type: "TemplateFeatureSpotlight"
   highlights:
     - text: "Reads and edits docs, schemas, and releases"
       _arrayKey: "1VfH5m"
     - text: "Read-only, approve-each-step, or auto modes"
       _arrayKey: "5GEPOD"
     - text: "Anthropic, OpenAI, Google, or any compatible model provider"
       _arrayKey: "bDKm26"
   eyebrow: "Root AI"
   _arrayKey: "QVV52o"
   buttons:
     - label: "Read the guide"
       href: "/guides/root-ai/"
       options:
         - "variant:outline"
       _arrayKey: "hDTT0Z"
   image:
     filename: "cms-root-ai.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491599635"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/F7y9SiI1ploiQlhzfRN1dfVFAGvmoIX0dWYqQEryg2m2_oBgsPihlJbPduPgqEklcqpOI2QGst4Xm3iO3bCj-_EAqwEyP9PkOSSp"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/6046e3be0ff7b6eea3388b647897955414a967a9.png"
     alt: "Root AI chat in the CMS: a request to localize a page and add it to a release, with the tool calls Root AI ran to do it."
     assetId: "UW5E19gpgMEp"
 - id: "prototypes"
   _type: "TemplateFeatureSpotlight"
   options:
     - "theme:tint"
     - "layout:image-left"
   eyebrow: "Design Prototypes"
   title: "Design and iterate on new pages with Root AI"
   body:
     time: 1795400400000
     version: "lexical-0.31.2"
     blocks:
       - type: "paragraph"
         data:
           text: "Explore new pages and components on a shared artboard with Root AI, which already understands your site’s design system. Update prototypes directly in the CMS or from your favorite agent harness—like Antigravity or Claude Code—gather feedback from your team, and turn approved mocks into production-ready components."
   highlights:
     - text: "Root AI designs with your site’s styles and existing components"
       _arrayKey: "dIDMMb"
     - text: "Iterate in the CMS or from Antigravity, Claude Code, and other agent harnesses"
       _arrayKey: "tVJQhk"
     - text: "Turn reviewed, approved mocks directly into production-ready components"
       _arrayKey: "HVV6DU"
   buttons:
     - label: "Read the guide"
       href: "/guides/design-prototypes/"
       options:
         - "variant:outline"
       _arrayKey: "yza1jJ"
   _arrayKey: "5nz6Q3"
   image:
     filename: "cms-design-prototypes.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491609628"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/qTg688Ds-6_KkTBD8LLh8MCjCxEa1B-b3fiRJY1IZAATRP6bLX-nAoJIw5JPEr6QXpq0x2WmqwNkI0EdxsokbGFqlmn5nAa3yQ"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/8598deb9343f6171c53b933db1b1cd239b7e9c95.png"
     alt: "Design Prototypes in the Root.js CMS: desktop and mobile page concepts for Fernwood Market on a shared artboard, with floating canvas tools, a team comment, and the floating Root AI card."
     assetId: "rxXoK0rvwfAq"
 - id: "schemas"
   body: "Define schemas in TypeScript to generate typed props automatically, then render them directly in your TSX components."
   eyebrow: "Content as code"
   files:
     - filename: "templates/TemplateHero/TemplateHero.schema.ts"
       code: |-
         import {schema} from '@blinkk/root-cms';

         export default schema.define({
           name: 'TemplateHero',
           fields: [
             schema.string({id: 'title', translate: true}),
             schema.richtext({id: 'body'}),
             schema.image({id: 'image'}),
           ],
         });
       language: "ts"
       caption: "Define the fields editors fill in."
       _arrayKey: "LPKjis"
     - language: "tsx"
       filename: "templates/TemplateHero/TemplateHero.tsx"
       code: |-
         import {RichText} from '@blinkk/root-cms/richtext';
         import {TemplateHeroFields} from '@/root-cms.js';

         // Props are typed from your schema.
         export function TemplateHero(
           props: TemplateHeroFields
         ) {
           return (
             <section>
               <h1>{props.title}</h1>
               <RichText data={props.body} />
               <Image {...props.image} />
             </section>
           );
         }
       caption: "Render with generated TypeScript types."
       _arrayKey: "ZVd6A1"
     - code: |-
         import {cmsRoute} from '@/utils/cms-route.js';
         import {Page} from '@/components/Page.js';

         export default Page;

         // Drafts for editors, published for everyone.
         export const {handle} = cmsRoute({
           collection: 'Pages',
           slugParam: 'page',
         });
       filename: "routes/[[...page]].tsx"
       caption: "Map a collection to a route."
       language: "tsx"
       _arrayKey: "beZVC7"
   title: "Your content model lives in your repo"
   _type: "TemplateCodeShowcase"
   _arrayKey: "kAn4Ej"
 - title: "Drafts, releases, and pre-publish checks"
   id: "publishing"
   eyebrow: "Publishing"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "Edit in drafts, then publish immediately, schedule a launch time, or group multiple docs into a single release. Custom checks run before anything goes live so broken links or missing fields don’t slip through."
     version: "2.28.2"
     time: 1790635986282
   _type: "TemplateFeatureSpotlight"
   options:
     - "theme:tint"
   highlights:
-    - text: "Field-by-field diffs and publish notes"
+    - text: "Visual and field-by-field diffs with publish notes"
       _arrayKey: "60GQFg"
     - text: "Group multiple docs into scheduled releases"
       _arrayKey: "7imWqO"
     - text: "Custom checks for missing translations, accessibility, and broken links"
       _arrayKey: "5S0D18"
   _arrayKey: "XmwX9b"
   buttons:
     - label: "Read the guide"
       href: "/guides/publishing/"
       options:
         - "variant:outline"
       _arrayKey: "ojsgfI"
   image:
     filename: "cms-publish-checks.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491592866"
     width: 1920
     height: 1440
     src: "https://lh3.googleusercontent.com/OnGHxsTmXl4CVMVSEFMED3csZ6mfdHMyG_RHW3tuM9-7RDtZobZYBkeoH0RAnXCS08UUhENAW76EUtcLUKL_hVZ-PguIh5BFZXE"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/0c9ad8a046a56a43ac894a2b1bc2f69b4e96b5f0.png"
     alt: "The publish dialog in Root CMS, showing a scheduled publish time, an AI-written change summary and passing publishing checks."
     assetId: "LnkYyucG2I7Y"
 - eyebrow: "Localization"
   _type: "TemplateFeatureSpotlight"
   options:
     - "layout:image-left"
   body:
     version: "lexical-0.31.2"
     blocks:
       - data:
           text: "Mark fields as translatable in your schema and Root.js tracks every string across your site. Edit translations in the CMS, generate drafts with AI, or send them to a vendor, with localized URLs, fallbacks, and hreflang tags handled automatically."
         type: "paragraph"
     time: 1790642306684
   title: "Localization from schema to URL"
   id: "localization"
   highlights:
     - text: "Per-page translation editor with missing-string alerts"
       _arrayKey: "9lBBH3"
     - text: "Import and export CSV, Google Sheets, and ARB"
       _arrayKey: "wVhkwQ"
     - text: "Connect third-party translation providers like Crowdin"
       _arrayKey: "p7IaCw"
   _arrayKey: "3lFQ72"
   buttons:
     - label: "Read the guide"
       href: "/guides/localization/"
       options:
         - "variant:outline"
       _arrayKey: "85Im1g"
   image:
     filename: "cms-translations.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491605718"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/x_2wm-9YIArAc5X6-umVetndiO0F8dPq56LF2nDT5KNDOMD54b8NJre9PTcSygVm1HRvJbrlqJL_aLqrSE4byIRH2Qg_K05XiG0"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/d8856bf1343500c73e59dedb56950bc36caf48c8.png"
     alt: "The Root CMS translations editor for a page, with source strings alongside German, French and Japanese translations and an AI translate action."
     assetId: "E3IUqogZ1CAR"
 - id: "collaboration"
   _type: "TemplateFeatureSpotlight"
   eyebrow: "Collaboration"
   highlights:
     - text: "Live presence and real-time updates"
       _arrayKey: "Re5dhT"
     - text: "Field-level comment threads with @mentions"
       _arrayKey: "HzwphE"
     - text: "Email and custom notification settings"
       _arrayKey: "PML3A8"
   options:
     - "theme:tint"
   title: "Edit together and comment on any field"
   body:
     time: 1793723679918
     blocks:
       - type: "paragraph"
         data:
           text: "See who else has a doc open, get their edits in real time, and leave comment threads directly on individual fields with @mentions."
     version: "lexical-0.31.2"
   _arrayKey: "y6FBlJ"
   buttons:
     - label: "Read the guide"
       href: "/guides/collaboration/"
       options:
         - "variant:outline"
       _arrayKey: "IdzcZm"
   image:
     filename: "cms-field-comments.png"
     uploadedBy: "stevenle08@gmail.com"
     uploadedAt: "1795491586391"
     width: 1920
     height: 1200
     src: "https://lh3.googleusercontent.com/IFaJl4njN8qXRGNjaGByygylGJ6sJLqQT9wQlvgeUoQIs6XeZOT8Mm1YKIm8lgRrPt9-zIdC1vFM3OkgVmbIVwbW1Di5Y9CAjWg"
     gcsPath: "/rootjs-dev.appspot.com/www/uploads/5b078cc0a5b81cbbe344f72846cb04bc76686df0.png"
     alt: "A comment thread pinned to a field in the Root CMS editor, with teammates discussing a headline and an @mention."
     assetId: "0GauFmHwNpCx"
 - id: "framework"
   _type: "TemplateFeatureGrid"
   eyebrow: "The framework"
   title: "Static or server-rendered, built on Vite"
   items:
     - title: "Server-rendered TSX"
       icon: "server"
       body: "Render on the server or pre-build static HTML, sending zero client JavaScript unless a page needs it."
       _arrayKey: "BuRlH5"
     - title: "Web component islands"
       body: "Add interactivity with standard custom elements. Only the components used on a page load their scripts."
       icon: "components"
       _arrayKey: "aaMJR2"
     - title: "File-based routing"
       icon: "route"
       body: "Map files in routes/ directly to URLs, with support for dynamic params, catch-alls, and custom handlers."
       _arrayKey: "qE7KDU"
     - icon: "i18n"
       body: "Localized URLs, locale fallbacks, and hreflang sitemaps are wired into the router."
       title: "Built-in i18n"
       _arrayKey: "wtoxJ3"
     - title: "Plugins & pods"
       body: "Extend the server, build, or CMS with plugins, or package routes and schemas as reusable pods."
       icon: "plug"
       _arrayKey: "CY8keL"
     - title: "Deploy anywhere"
       icon: "rocket"
       body: "Deploy to Firebase, App Engine, or any Node host, with secrets synced from Google Secret Manager."
       _arrayKey: "paPIKu"
   body: "Use the same setup for marketing pages, docs, and blogs, built directly on TypeScript, TSX, and Vite."
   _arrayKey: "rye8EJ"
 - _type: "TemplateFeatureGrid"
   items:
     - title: "Version history"
-      body: "Compare past versions side by side, restore an earlier draft, or copy fields from history."
+      body: "Compare past versions visually or field by field, restore an earlier draft, or copy fields from history."
       icon: "history"
       _arrayKey: "0sQW3E"
     - body: "Run required or advisory checks before publishing to validate links, metadata, or translations."
       icon: "checks"
       title: "Publishing checks"
       _arrayKey: "fgnuPY"
     - body: "Update content and prototypes from CI or agent harnesses like Antigravity and Claude Code, with team review in the CMS."
       icon: "proposal"
       title: "Agent-ready CLI"
       _arrayKey: "YKIIov"
     - title: "Asset library"
       icon: "assets"
       body: "Organize images and files in folders, sync them from Figma or Google Drive, and serve resized variants."
       _arrayKey: "7mx5wE"
     - icon: "data"
       title: "Data sources"
       body: "Sync data from Google Sheets or external APIs and publish snapshots alongside your pages."
       _arrayKey: "rDaddQ"
     - title: "Roles & locks"
       icon: "lock"
       body: "Control access with project roles, collection permission groups, and document publish locks."
       _arrayKey: "jIMIMU"
     - icon: "palette"
       title: "Customizable UI"
       body: "Add custom sidebar tools, themes, and notification hooks, or embed the editor in your own app."
       _arrayKey: "nHWZ7C"
     - title: "Global search"
       body: "Jump to any doc, field, or translated string from anywhere in the CMS with ⌘K."
       icon: "search"
       _arrayKey: "1DUeLY"
   eyebrow: "Inside the CMS"
   id: "features"
   title: "More tools built into the CMS"
   options:
     - "theme:tint"
     - "columns:4"
   _arrayKey: "ywfqoy"
 - title: "Meet the team behind Root.js"
   buttons:
     - options:
         - "variant:primary"
       label: "About the team"
       href: "https://blinkk.com/about/?utm_source=rootjs&utm_medium=website&utm_campaign=rootjs-upsell"
       _arrayKey: "BqxzcM"
     - label: "Explore solutions"
       options:
         - "variant:outline"
       href: "https://blinkk.com/services/?utm_source=rootjs&utm_medium=website&utm_campaign=rootjs-upsell"
       _arrayKey: "D4mmNX"
   id: "contact-us"
   eyebrow: "Contact us"
   _type: "TemplateHero"
   options:
     - "theme:dark"
     - "title:h2"
   command: ""
   body:
     time: 1795304527465
     blocks:
       - type: "paragraph"
         data:
           text: "Root.js was handcrafted by the team at <a href=\"https://blinkk.com\">Blinkk</a>. We offer custom solutions and forward deployments, including full integration and maintenance of Root.js sites on infrastructure that you own."
     version: "lexical-0.31.2"
   _arrayKey: "aw1nVa"
```
