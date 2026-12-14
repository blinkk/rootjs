# Update the developer docs: cms--staging-and-previews

- **id:** `2026-12-14-staging-and-previews`
- **version:** 1
- **author:** scripts/propose_docs_copy.ts
- **generated:** 2026-12-14T16:07:38.479Z

## Summary

- Docs/cms--staging-and-previews: New developer guide covering staging and preview environment setup, preview URL parameters, createRoute(), custom getPreviewDoc() handlers, authentication requirements, and optional persisted version snapshots.

## Create `Docs/cms--staging-and-previews`

New developer guide covering staging and preview environment setup, preview URL parameters, createRoute(), custom getPreviewDoc() handlers, authentication requirements, and optional persisted version snapshots.

```yaml
meta:
  title: "Staging and previews – Root.js"
  description: "Configure your staging and preview environment, URL parameters, createRoute() handlers, and authentication for CMS previews and visual diffs."
  category: "cms"
  navLabel: "Staging & previews"
content:
  title: "Staging and previews"
  body:
    blocks:
      - type: "paragraph"
        data:
          text: "The CMS renders live previews and visual diffs by loading your site in same-origin iframes on the CMS host. Routes built with <code>createRoute()</code> support draft previews, published comparisons, and version history automatically; custom SSR routes can opt in with <code>getPreviewDoc()</code>."
    time: 1797264457669
    version: "2.28.2"
  sections:
    - id: "preview-environment"
      title: "Preview and staging setup"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "Because previews and visual diffs load pages on the same origin as <code>/cms</code>, the host serving the CMS must render your site with SSR — even if production is statically generated. Most teams deploy a dedicated staging or preview server alongside a static production site, or run a single SSR server for both."
          - type: "paragraph"
            data:
              text: "Check these settings on your preview host:"
          - type: "unorderedList"
            data:
              style: "unordered"
              items:
                - content: "<b>Collection URLs</b>: set <code>url</code> (or <code>previewUrl</code> when preview paths differ from live URLs) on each collection schema so the CMS knows which route renders a doc. Visual diffs are enabled automatically for any collection with a <code>url</code> or <code>previewUrl</code>; opt out per collection with <code>preview: {snapshots: false}</code>."
                  items: []
                - content: "<b>Same-origin framing</b>: visual diffs load each version in a hidden same-origin <code>&lt;iframe&gt;</code> and inspect its rendered DOM. Don't send <code>X-Frame-Options: DENY</code> or a <code>Content-Security-Policy</code> <code>frame-ancestors</code> rule that blocks <code>'self'</code> on preview responses."
                  items: []
                - content: "<b>Firebase Auth domain</b>: add your preview/staging hostname under <b>Authentication → Settings → Authorized domains</b> in the Firebase console so editors can sign in."
                  items: []
                - content: "<b>Session cookie secret</b>: set a persistent <code>sessionCookieSecret</code> in <code>cmsPlugin()</code> (e.g. from an environment variable or Secret Manager) so signed-in sessions survive restarts and work across server instances."
                  items: []
        time: 1797264457669
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "ts"
          code: |-
            // @/collections/Pages.schema.ts

            import {schema} from '@blinkk/root-cms';

            export default schema.collection({
              name: 'Pages',
              url: '/[...slug]',
              // Optional: override the path used for CMS previews and visual diffs.
              // previewUrl: '/preview/[...slug]',
              preview: {
                title: 'meta.title',
                // Set to false to disable visual diffs for non-page collections.
                snapshots: true,
              },
              fields: [
                // ...
              ],
            });
    - id: "url-parameters"
      title: "URL parameters and preview headers"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "When an editor opens a preview, compares draft vs published, or views version history, the CMS requests the page URL with these query parameters:"
          - type: "unorderedList"
            data:
              style: "unordered"
              items:
                - content: "<code>?preview=true</code>: renders the doc's current <b>draft</b>. Also triggers the CMS sign-in check so unpublished drafts aren't exposed publicly."
                  items: []
                - content: "<code>?preview=true&amp;mode=published</code>: renders the doc's currently <b>published</b> version while bypassing CDN caches. Used by the diff viewer to compare draft edits against what's live on the same origin."
                  items: []
                - content: "<code>?preview=true&amp;version=&lt;id&gt;</code>: renders a specific snapshot from Firestore <code>Versions/&lt;id&gt;</code> (such as a version history timestamp). Returns <code>404</code> if the version doesn't exist or the ID is invalid."
                  items: []
          - type: "paragraph"
            data:
              text: "Localized previews use the site's configured <code>i18n.urlFormat</code> (for example <code>/ja/about?preview=true</code>)."
          - type: "paragraph"
            data:
              text: "Routes handled by <code>createRoute()</code> or <code>getPreviewDoc()</code> stamp the <code>x-root-cms-preview</code> response header (<code>draft</code>, <code>published</code>, or <code>version:&lt;id&gt;</code>) along with <code>Cache-Control: private</code> (or <code>private, no-store</code> for published comparisons and versions). The visual diff viewer checks <code>x-root-cms-preview</code> and warns editors if a route ignored the preview parameters or returned a cached response."
        time: 1797264457669
        version: "2.28.2"
      blocks: []
    - id: "using-create-route"
      title: "Using createRoute()"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "<code>createRoute()</code> from <code>@blinkk/root-cms</code> is the recommended way to wire up CMS pages. It handles <code>?preview=true</code>, <code>?preview=true&amp;mode=published</code>, and <code>?preview=true&amp;version=&lt;id&gt;</code>, sets <code>x-root-cms-preview</code> and private <code>Cache-Control</code> headers, and passes the matching <code>ctx.mode</code> (<code>'draft'</code> or <code>'published'</code>) to <code>batchRequest</code> so related docs and translations stay consistent with the version being previewed."
        time: 1797264457669
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "tsx"
          code: |-
            // @/routes/[[...slug]].tsx

            import {createRoute} from '@blinkk/root-cms';

            export const {handle, getStaticPaths} = createRoute({
              collection: 'Pages',
              batchRequest: (req, ctx) => {
                // ctx.mode is 'published' for live requests, ?preview=true&mode=published,
                // and published versions; 'draft' for draft previews and draft versions.
                req.addDoc('Globals/header');
                req.addDoc('Globals/footer');
              },
            });

            export default function Page(props: {doc: PagesDoc}) {
              return <main>{/* ... */}</main>;
            }
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Two options are especially useful on preview and staging routes:"
              - type: "unorderedList"
                data:
                  style: "unordered"
                  items:
                    - content: "<code>previewOnly: true</code>: returns <code>404</code> for normal public requests while still allowing <code>?preview=true</code>, <code>?preview=true&amp;mode=published</code>, and <code>?preview=true&amp;version=&lt;id&gt;</code> for signed-in CMS users. Handy for internal templates or collections that aren't served publicly."
                      items: []
                    - content: "Custom <code>getMode(req)</code>: if you override <code>getMode</code> (for example to restrict previews on a specific host), <code>createRoute()</code> probes it without <code>mode=published</code> first so <code>?version=&lt;id&gt;</code> and <code>previewOnly</code> still respect your guard."
                      items: []
              - type: "paragraph"
                data:
                  text: "See <a href=\"/docs/cms/data-fetching/\">Data fetching</a> for the full <code>createRoute()</code> guide."
            time: 1797264457669
            version: "2.28.2"
    - id: "custom-routes"
      title: "Custom route handlers"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "If a route implements its own <code>handle(req, res)</code> instead of calling <code>createRoute()</code>, use <code>getPreviewDoc()</code> from <code>@blinkk/root-cms</code> to resolve drafts, published comparisons, and historical versions with the same behavior and response headers:"
        time: 1797264457669
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "tsx"
          code: |-
            // @/routes/blog/[slug].tsx

            import {Request, Response} from '@blinkk/root';
            import {RootCMSClient, getPreviewDoc} from '@blinkk/root-cms';

            export async function handle(req: Request, res: Response) {
              const cmsClient = new RootCMSClient(req.rootConfig);
              const slug = String(req.params.slug || 'index');

              const {doc, mode} = await getPreviewDoc<BlogPostsDoc>(
                req,
                cmsClient,
                'BlogPosts',
                slug,
                res
              );
              if (!doc) {
                return res.render404();
              }

              // Reuse the resolved mode when fetching secondary docs.
              const nav = await cmsClient.getDoc('Globals', 'nav', {mode});
              return res.render({doc, nav});
            }
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Always pass <code>res</code> as the fifth argument so <code>getPreviewDoc()</code> stamps <code>x-root-cms-preview</code> and <code>Cache-Control</code>. Note that <code>getPreviewDoc()</code> doesn't run an auth check itself — it relies on <code>cmsPlugin()</code> gating <code>?preview=true</code> (or <code>requireCmsLogin()</code> if you expose drafts without <code>?preview=true</code>)."
            time: 1797264457669
            version: "2.28.2"
    - id: "authentication"
      title: "Authentication and login requirements"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "Out of the box, <code>cmsPlugin()</code> requires a valid <code>root-cms-auth</code> session cookie on every <code>/cms/*</code> route (except <code>/cms/api/cron.run</code> and static sign-in assets) and on any request with <code>?preview=true</code>. Unauthenticated page requests are redirected to <code>/cms/login</code> with a <code>continue</code> parameter back to the original URL; API and XHR requests receive <code>401</code>."
          - type: "paragraph"
            data:
              text: "Signed-in users must have a role (<code>ADMIN</code>, <code>EDITOR</code>, <code>CONTRIBUTOR</code>, or <code>VIEWER</code>) on <code>Projects/&lt;id&gt;</code> in Firestore — and pass <code>isUserAuthorized()</code>, if configured. Any project member can open previews and visual diffs."
          - type: "paragraph"
            data:
              text: "If your staging host shouldn't be publicly accessible at all (even without <code>?preview=true</code>), require login across the host with <code>isLoginRequired</code> in <code>cmsPlugin()</code>, or protect specific routes with <code>requireCmsLogin()</code> in <code>server.middlewares</code>:"
        time: 1797264457669
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "ts"
          code: |-
            // @/root.config.ts

            import {defineConfig} from '@blinkk/root';
            import {requireCmsLogin} from '@blinkk/root-cms';
            import {cmsPlugin} from '@blinkk/root-cms/plugin';

            const isStaging = process.env.APP_ENV === 'staging';

            export default defineConfig({
              plugins: [
                cmsPlugin({
                  // ...
                  sessionCookieSecret: process.env.SESSION_COOKIE_SECRET,
                  // Lock down every page on the staging host behind CMS sign-in.
                  isLoginRequired: () => isStaging,
                }),
              ],
              server: {
                // Or protect specific custom routes without requiring ?preview=true.
                middlewares: [requireCmsLogin({match: ['/preview', '/internal']})],
              },
            });
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "See <a href=\"/docs/cms/customization/#access\">Access control</a> and <a href=\"/docs/cms/#security-rules\">Security rules and roles</a> for more on user roles and custom authorization."
            time: 1797264457669
            version: "2.28.2"
    - id: "persisted-snapshots"
      title: "Persisted version snapshots (optional)"
      body:
        blocks:
          - type: "paragraph"
            data:
              text: "Live previews and visual diffs work with no extra storage by re-rendering versions on demand. If your templates or styles evolve over time and you want Version History to preserve a screenshot of how each version looked when it was published, configure a dedicated private Google Cloud Storage bucket in <code>cmsPlugin()</code>:"
        time: 1797264457669
        version: "2.28.2"
      blocks:
        - _type: "CodeBlock"
          language: "ts"
          code: |-
            // @/root.config.ts

            cmsPlugin({
              // ...
              snapshots: {
                bucket: 'my-project-cms-snapshots',
              },
            });
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Because draft and historical snapshots can contain unreleased content, the bucket must block all public access. Create a dedicated bucket (separate from your public media bucket), enforce public access prevention, and verify that neither <code>allUsers</code> nor <code>allAuthenticatedUsers</code> has IAM access:"
            time: 1797264457669
            version: "2.28.2"
        - _type: "CodeBlock"
          language: "bash"
          code: |-
            gcloud storage buckets create gs://my-project-cms-snapshots \
              --uniform-bucket-level-access \
              --public-access-prevention
        - _type: "CopyBlock"
          body:
            blocks:
              - type: "paragraph"
                data:
                  text: "Grant your server runtime's service account read/write access (e.g. <code>roles/storage.objectAdmin</code>) on that bucket. The server verifies that public access is blocked before accepting uploads and serves stored images only to signed-in CMS members through <code>/cms/api/snapshots.image</code>."
            time: 1797264457669
            version: "2.28.2"
```
