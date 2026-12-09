# Update the developer docs: plugins

- **id:** `2026-12-09-startup-tasks`
- **version:** 1
- **author:** scripts/propose_docs_copy.ts
- **generated:** 2026-12-09T18:26:38.535Z

## Summary

- Docs/plugins: Adds a Startup tasks section covering Plugin.startupTasks, root startup, and ROOT_SKIP_STARTUP.

## Edit `Docs/plugins`

Adds a Startup tasks section covering Plugin.startupTasks, root startup, and ROOT_SKIP_STARTUP.

### Set `content.sections`

```diff yaml
 - id: "configureServer"
   title: "configureServer"
   body:
     blocks:
       - type: "paragraph"
         data:
           text: "A plugin's <code>configureServer()</code> hook receives the Express app, so it can add middleware. This plugin redirects <code>/blog</code> to another site, keeping the query string:"
     time: 1790660317218
     version: "2.28.2"
   blocks:
     - _type: "CodeBlock"
       language: "ts"
       code: |-
         // @/root.config.ts

         import {defineConfig} from '@blinkk/root';
         import {blogRedirectPlugin} from './plugins/blog-redirect';

         export default defineConfig({
           plugins: [blogRedirectPlugin()],
         });
       _arrayKey: "EyUd5o"
     - _type: "CodeBlock"
       language: "ts"
       code: |-
         // @/plugins/blog-redirect.ts

         import {NextFunction, Plugin, Request, Response} from '@blinkk/root';

         /** Redirects `/blog` to `https://blog.example.com`. */
         export function blogRedirectPlugin(): Plugin {
           return {
             name: 'blog-redirect',
             configureServer: (server) => {
               server.use((req: Request, res: Response, next: NextFunction) => {
                 if (req.path.startsWith('/blog')) {
                   const qIndex = req.originalUrl.indexOf('?');
                   const query = qIndex === -1 ? '' : req.originalUrl.slice(qIndex);
                   res.redirect(301, `https://blog.example.com/${query}`);
                   return;
                 }
                 next();
               });
             },
           };
         }
       _arrayKey: "pJHIY2"
   _arrayKey: "A9omXg"
+- id: "startup-tasks"
+  title: "Startup tasks"
+  body:
+    blocks:
+      - type: "paragraph"
+        data:
+          text: "Plugins can register version checks, environment checks and idempotent migrations on <code>startupTasks</code>. Each entry is a <a href=\"/docs/api/root/#blinkk-root-startuptask\"><code>StartupTask</code></a> with a stable namespaced <code>id</code>, a <code>kind</code> (<code>'check'</code> for strictly read-only inspections or <code>'task'</code> for mutating migrations and syncs), and per-command execution <code>modes</code>: <code>'off'</code>, <code>'background'</code> (fire-and-forget), <code>'blocking'</code> (awaited, degrades failures and timeouts to a warning), or <code>'required'</code> (awaited, aborts the command on error)."
+      - type: "paragraph"
+        data:
+          text: "Read-only checks default to <code>'background'</code> in <code>root dev</code> and <code>'off'</code> in <code>build</code>, <code>preview</code> and <code>start</code>; mutating tasks default to <code>'off'</code> everywhere until you opt them in. Tasks run in the <code>'startup'</code> phase right after <code>root.config.ts</code> loads, or in <code>'preRender'</code> once server modules and compiled schemas are available."
+    time: 1796840797779
+    version: "2.28.2"
+  blocks:
+    - _type: "CodeBlock"
+      language: "ts"
+      code: |-
+        // @/plugins/schema-check.ts
+
+        import type {Plugin} from '@blinkk/root';
+
+        export function schemaCheckPlugin(): Plugin {
+          return {
+            name: 'schema-check',
+            startupTasks: [
+              {
+                id: 'acme:api-compat',
+                description: 'verify external API schema version',
+                kind: 'check',
+                phase: 'startup',
+                modes: {dev: 'background', build: 'required'},
+                timeoutMs: 5000,
+                cache: {
+                  scope: 'project',
+                  versionKey: () => 'v2',
+                },
+                run: async (ctx) => {
+                  const res = await fetch('https://api.example.com/version', {
+                    signal: ctx.signal,
+                  });
+                  const data = (await res.json()) as {version: string};
+                  if (data.version !== 'v2') {
+                    return {
+                      status: 'warn',
+                      message: `expected API v2, got ${data.version}`,
+                      fixCommand: 'pnpm exec acme-migrate',
+                    };
+                  }
+                  return {status: 'ok', message: 'API schema is up to date'};
+                },
+              },
+            ],
+          };
+        }
+    - _type: "CopyBlock"
+      body:
+        blocks:
+          - type: "paragraph"
+            data:
+              text: "Run <code>pnpm exec root startup</code> to inspect all registered checks and tasks on demand in passive dry-run mode, or pass <code>--apply</code> to execute pending mutating tasks (<code>kind: 'check'</code> entries always stay read-only and print their <code>fixCommand</code>). Pass <code>--strict</code> in CI to fail on warnings as well as errors; see <a href=\"/docs/cli/#root-startup\"><code>root startup</code></a> in the CLI reference for every flag."
+          - type: "paragraph"
+            data:
+              text: "Set <code>ROOT_SKIP_STARTUP=1</code> (or a comma-separated list of task ids) to skip non-required tasks during <code>dev</code>, <code>build</code>, <code>preview</code> and <code>start</code>. Explicit <code>root startup</code> runs ignore <code>ROOT_SKIP_STARTUP</code>."
+        time: 1796840797779
+        version: "2.28.2"
```
