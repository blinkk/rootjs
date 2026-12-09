/* eslint-disable no-control-regex */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {dim, cyan} from 'kleur/colors';
import glob from 'tiny-glob';
import {build as viteBuild, Manifest, ManifestChunk, UserConfig} from 'vite';

import {getVitePlugins} from '../core/plugin.js';
import {Route, Sitemap, SitemapItem} from '../core/types.js';
import {getElements} from '../node/element-graph.js';
import {bundleRootConfig, loadRootConfig} from '../node/load-config.js';
import {collectPods} from '../node/pod-collector.js';
import {rootPodsVitePlugin} from '../node/pods-vite-plugin.js';
import {pruneEmptyChunksPlugin} from '../node/vite-plugin-prune-empty-chunks.js';
import {preactToRootJsxPlugin} from '../node/vite-plugin-root-jsx-virtual.js';
import {normalizeRollupOptions} from '../node/vite-rollup-options-compat.js';
import {BuildAssetMap} from '../render/asset-map/build-asset-map.js';
import {batchAsyncCalls} from '../utils/batch.js';
import {
  copyGlob,
  fileExists,
  isDirectory,
  isJsFile,
  loadJson,
  makeDir,
  rmDir,
  writeFile,
} from '../utils/fsutils.js';
import {buildPage, BuildPageResult} from './build-page.js';
import {
  BuildLogMode,
  BuildProgress,
  formatBytes,
  parseBuildLogMode,
} from './build-progress.js';
import {BuildPageError, BuildWorkerPool} from './build-worker-pool.js';
import {runStartupTasks} from './startup/startup-tasks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type RenderModule = typeof import('../render/render.js');

export interface BuildOptions {
  ssrOnly?: boolean;
  mode?: string;
  concurrency?: string | number;
  filter?: string;
  /**
   * Renders pages using worker threads. Pass a number to use exactly N
   * workers, or pass without a value (or "auto") to pick a worker count
   * automatically based on CPU cores and the number of pages to build.
   */
  threads?: string | boolean;
  /**
   * Build log output mode: "progress" (default) shows a progress indicator
   * and a final summary, "verbose" prints one line per output file, and
   * "quiet" prints only the final summary.
   */
  log?: string;
  /** Global `-q, --quiet` flag; equivalent to `log: 'quiet'`. */
  quiet?: boolean;
  /** Currently installed version of `@blinkk/root`. */
  version?: string;
}

/** Active log mode for the current build. */
let activeLogMode: BuildLogMode = 'progress';

export async function build(rootProjectDir?: string, options?: BuildOptions) {
  const mode = options?.mode || 'production';
  process.env.NODE_ENV = mode;
  activeLogMode = options?.quiet ? 'quiet' : parseBuildLogMode(options?.log);

  const rootDir = path.resolve(rootProjectDir || process.cwd());
  const quiet = activeLogMode === 'quiet';

  // Run `preConfig` startup tasks before `root.config.ts` loads.
  await runStartupTasks({
    command: 'build',
    phase: 'preConfig',
    rootDir,
    version: options?.version,
    quiet,
  });

  const rootConfig = await loadRootConfig(rootDir, {command: 'build'});

  // Run plugin `startup` tasks before starting the Vite builds so required
  // compatibility checks fail fast.
  await runStartupTasks({
    command: 'build',
    phase: 'startup',
    rootDir,
    rootConfig,
    version: options?.version,
    quiet,
  });

  const distDir = path.join(rootDir, 'dist');
  const ssrOnly = options?.ssrOnly || false;

  if (activeLogMode !== 'quiet') {
    console.log();
    console.log(`${dim('┃')} project:  ${rootDir}`);
    console.log(`${dim('┃')} output:   ${distDir}/html`);
    console.log(`${dim('┃')} mode:     ${mode}`);
    console.log();
  }

  await rmDir(distDir);
  await makeDir(distDir);

  const pods = await collectPods(rootConfig);

  const routeFiles: string[] = [];
  if (await isDirectory(path.join(rootDir, 'routes'))) {
    const pageFiles = await glob('routes/**/*', {cwd: rootDir});
    pageFiles.forEach((file) => {
      const parts = path.parse(file);
      if (!parts.name.startsWith('_') && isJsFile(parts.base)) {
        routeFiles.push(path.resolve(rootDir, file));
      }
    });
  }
  // Add pod route files for the CSS extraction pass.
  for (const pod of pods) {
    for (const route of pod.routeFiles) {
      routeFiles.push(route.filePath);
    }
  }

  // `elements.excludeFromSsg` drops elements from the SSG output. An
  // `--ssr-only` build renders pages on demand, so it keeps them.
  const elementGraph = await getElements(rootConfig, pods, {
    isSsgBuild: !ssrOnly,
  });
  const elements = Object.values(elementGraph.sourceFiles).map((sourceFile) => {
    return sourceFile.filePath;
  });

  const bundleScripts: string[] = [];
  if (await isDirectory(path.join(rootDir, 'bundles'))) {
    const bundleFiles = await glob('bundles/*', {cwd: rootDir});
    bundleFiles.forEach((file) => {
      const parts = path.parse(file);
      if (isJsFile(parts.base)) {
        bundleScripts.push(path.resolve(rootDir, file));
      }
    });
  }
  // Add pod bundle files.
  for (const pod of pods) {
    for (const bundleFile of pod.bundleFiles) {
      bundleScripts.push(bundleFile);
    }
  }

  const rootPlugins = rootConfig.plugins || [];
  const viteConfig = normalizeRollupOptions(rootConfig.vite || {});

  for (const plugin of rootPlugins) {
    if (plugin.hooks?.preBuild) {
      await plugin.hooks.preBuild(rootConfig);
    }
  }

  // Create a fresh base config per `viteBuild` pass so built-in plugins don't
  // share mutable per-build state across passes.
  const createBaseConfig = (): UserConfig => ({
    ...viteConfig,
    root: rootDir,
    mode: mode,
    plugins: [
      preactToRootJsxPlugin({useRootJsx: !!rootConfig.jsxRenderer?.mode}),
      rootPodsVitePlugin(rootConfig),
      ...(viteConfig.plugins || []),
      ...getVitePlugins(rootPlugins),
      pruneEmptyChunksPlugin(),
    ],
    // In quiet mode, only surface vite warnings and errors.
    logLevel: activeLogMode === 'quiet' ? 'warn' : viteConfig.logLevel,
  });

  // Bundle the render.js file with vite along with any plugins `ssrInput()`
  // config values. These inputs are bundled through vite and support things
  // like `input.meta.glob()`.
  const ssrInput = {
    render: path.resolve(__dirname, './render.js'),
  };
  rootPlugins.forEach((plugin) => {
    if (plugin.ssrInput) {
      Object.assign(ssrInput, plugin.ssrInput());
    }
  });
  const noExternalConfig = viteConfig.ssr?.noExternal;
  const noExternal: Array<string | RegExp> = [];
  if (noExternalConfig) {
    if (Array.isArray(noExternalConfig)) {
      noExternal.push(...noExternalConfig);
    } else {
      noExternal.push(noExternalConfig as string | RegExp);
    }
  }

  const clientInput = [...elements, ...bundleScripts];

  // Bundle `root.config.ts` via esbuild concurrently with the Vite builds.
  // Keep the Vite 8 (Rolldown) builds sequential: Rolldown already saturates
  // CPU cores via its Rayon thread pool, and running multiple `viteBuild()`
  // calls concurrently in the same process causes thread/event-loop contention
  // that makes the combined Vite phase slower than sequential execution.
  await Promise.all([
    bundleRootConfig(rootDir, path.join(distDir, 'root.config.js')),
    (async () => {
      await viteBuild({
        ...createBaseConfig(),
        publicDir: false,
        build: {
          ...viteConfig?.build,
          rolldownOptions: {
            ...viteConfig?.build?.rolldownOptions,
            input: ssrInput,
            output: {
              format: 'esm',
              chunkFileNames: 'chunks/[hash].min.js',
              assetFileNames: 'assets/[hash][extname]',
              sanitizeFileName: sanitizeFileName,
            },
          },
          outDir: path.join(distDir, 'server'),
          ssr: true,
          ssrManifest: false,
          cssCodeSplit: true,
          target: 'esnext',
          minify: false,
          modulePreload: {polyfill: false},
          reportCompressedSize: false,
          sourcemap: viteConfig?.build?.sourcemap ?? true,
        },
        ssr: {
          ...viteConfig.ssr,
          target: 'node',
          noExternal: ['@blinkk/root', /^virtual:/, ...noExternal],
        },
      });

      // Run `preRender` startup tasks now that the SSR bundle and any plugin
      // build artifacts (e.g. `dist/collections/*.schema.json`) are written,
      // before running the remaining builds and SSG rendering.
      await runStartupTasks({
        command: 'build',
        phase: 'preRender',
        rootDir,
        rootConfig,
        version: options?.version,
        quiet,
      });

      // Pre-render CSS deps from /routes/. Route JS chunks are discarded after
      // CSS extraction, so skip JS minification while keeping CSS minified.
      await viteBuild({
        ...createBaseConfig(),
        publicDir: false,
        build: {
          ...viteConfig?.build,
          rolldownOptions: {
            ...viteConfig?.build?.rolldownOptions,
            input: [...routeFiles],
            output: {
              format: 'esm',
              entryFileNames: 'assets/[hash].min.js',
              assetFileNames: 'assets/[hash][extname]',
              chunkFileNames: 'chunks/[hash].min.js',
              sanitizeFileName: sanitizeFileName,
              ...viteConfig?.build?.rolldownOptions?.output,
            },
          },
          outDir: path.join(distDir, '.build/routes'),
          ssr: true,
          ssrManifest: false,
          ssrEmitAssets: true,
          manifest: true,
          cssCodeSplit: true,
          target: 'esnext',
          minify: false,
          // Default to minified CSS, but respect a user-provided
          // `vite.build.cssMinify` (e.g. `false` or `'esbuild'`).
          cssMinify: viteConfig?.build?.cssMinify ?? true,
          modulePreload: {polyfill: false},
          reportCompressedSize: false,
        },
      });

      // Pre-render /elements/ and /bundles/.
      if (clientInput.length > 0) {
        await viteBuild({
          ...createBaseConfig(),
          publicDir: false,
          build: {
            ...viteConfig?.build,
            rolldownOptions: {
              ...viteConfig?.build?.rolldownOptions,
              input: [...elements, ...bundleScripts],
              output: {
                format: 'esm',
                entryFileNames: 'assets/[hash].min.js',
                assetFileNames: 'assets/[hash][extname]',
                chunkFileNames: 'chunks/[hash].min.js',
                sanitizeFileName: sanitizeFileName,
                ...viteConfig?.build?.rolldownOptions?.output,
              },
            },
            outDir: path.join(distDir, '.build/client'),
            ssr: false,
            ssrManifest: false,
            manifest: true,
            cssCodeSplit: true,
            target: 'esnext',
            minify: true,
            modulePreload: {polyfill: false},
            reportCompressedSize: false,
          },
        });
      } else {
        await writeFile(
          path.join(distDir, '.build/client/.vite/manifest.json'),
          '{}'
        );
      }
    })(),
  ]);

  // Copy CSS files from `dist/.build/routes/**/*.css` to
  // `dist/.build/client/` and flatten the routes manifest to ignore any
  // imported modules. Then add the route assets to the client manifest.
  await copyGlob(
    '**/*.css',
    path.join(distDir, '.build/routes'),
    path.join(distDir, '.build/client')
  );
  const routesManifest = await loadJson<Manifest>(
    path.join(distDir, '.build/routes/.vite/manifest.json')
  );
  const clientManifest = await loadJson<Manifest>(
    path.join(distDir, '.build/client/.vite/manifest.json')
  );
  function collectRouteCss(
    asset: ManifestChunk,
    cssDeps: Set<string>,
    visited: Set<string>
  ) {
    if (!asset || !asset.file || visited.has(asset.file)) {
      return;
    }
    visited.add(asset.file);
    if (asset.css) {
      asset.css.forEach((dep) => cssDeps.add(dep));
    }
    if (asset.imports) {
      asset.imports.forEach((manifestKey) => {
        collectRouteCss(routesManifest[manifestKey], cssDeps, visited);
      });
    }
  }
  Object.keys(routesManifest).forEach((manifestKey) => {
    const asset = routesManifest[manifestKey];
    if (asset.isEntry) {
      const visited = new Set<string>();
      const cssDeps = new Set<string>();
      collectRouteCss(asset, cssDeps, visited);
      asset.css = Array.from(cssDeps);
      asset.imports = [];
      clientManifest[manifestKey] = asset;
    } else if (asset.file.endsWith('.css')) {
      clientManifest[manifestKey] = asset;
    }
  });

  // Use the output of the client build to generate an asset map, which is used
  // by the renderer for automatically injecting dependencies for a page.
  const podRoutes = pods.flatMap((pod) =>
    pod.routeFiles.map((route) => ({
      src: `pod/${pod.name}/${route.relPath}`,
      filePath: route.filePath,
    }))
  );
  const assetMap = BuildAssetMap.fromViteManifest(
    rootConfig,
    clientManifest,
    elementGraph,
    podRoutes
  );

  // Save the root's asset map to `dist/.root/manifest.json` for use by the prod
  // SSR server.
  const rootManifest = assetMap.toJson();
  await writeFile(
    path.join(distDir, '.root/manifest.json'),
    JSON.stringify(rootManifest, null, 2)
  );

  // Save the element graph to `dist/.root/elements.json` for use by the prod
  // SSR server.
  const elementGraphJson = elementGraph.toJson();
  await writeFile(
    path.join(distDir, '.root/elements.json'),
    JSON.stringify(elementGraphJson, null, 2)
  );

  // Write SSG output to `dist/html`.
  const buildDir = path.join(distDir, 'html');

  // Recursively copy files from `public` to `dist/html`.
  const publicDir = path.join(rootDir, 'public');
  if (await fileExists(publicDir)) {
    await fs.promises.cp(publicDir, buildDir, {
      recursive: true,
      dereference: true,
    });
  } else {
    await makeDir(buildDir);
  }

  const seenAssets = new Set<string>();
  async function copyAssetToDistHtml(assetUrl: string) {
    if (seenAssets.has(assetUrl)) {
      return;
    }
    seenAssets.add(assetUrl);
    const assetRelPath = assetUrl.slice(1);
    const assetFrom = path.join(distDir, '.build/client', assetRelPath);
    const assetTo = path.join(buildDir, assetRelPath);
    // Ignore assets that don't exist. This is because build artifacts from
    // the routes/ folder are not copied to dist/client (only css deps are).
    if (!(await fileExists(assetFrom))) {
      console.log(`${assetFrom} does not exist`);
      return;
    }
    await fs.promises.cp(assetFrom, assetTo, {recursive: true});
    printFileOutput(fileSize(assetTo), 'dist/html/', assetRelPath);
  }

  // Copy files from `dist/client/{assets,chunks}` to `dist/html` using the
  // root manifest. Ignore route files.
  if (activeLogMode !== 'quiet') {
    console.log('\njs/css output:');
  }
  await Promise.all(
    Object.keys(rootManifest).map(async (src) => {
      const assetData = rootManifest[src];
      // Only imported css from routes files should be included in build output.
      // Don't expose route files in the final output. If any client-side code
      // relies on route dependencies, it should probably be broken out into a
      // shared component instead.
      if (isRouteFile(src)) {
        const importedCss = assetData.importedCss || [];
        for (const cssAssetUrl of importedCss) {
          await copyAssetToDistHtml(cssAssetUrl);
        }
        return;
      }

      // Ignore files with no assetUrl, which can sometimes occur if a source
      // file is empty.
      if (!assetData.assetUrl) {
        return;
      }

      // Copy assets and any imported css files.
      await copyAssetToDistHtml(assetData.assetUrl);
      const importedCss = assetData.importedCss || [];
      for (const cssAssetUrl of importedCss) {
        await copyAssetToDistHtml(cssAssetUrl);
      }
    })
  );

  // Pre-render HTML pages (SSG).
  if (!ssrOnly) {
    const render: RenderModule = await import(
      path.join(distDir, 'server/render.js')
    );
    const renderer = new render.Renderer(rootConfig, {assetMap, elementGraph});
    let sitemap = await renderer.getSitemap();

    // If the `--filter` flag is passed, build only the paths that match the
    // given regex.
    if (options?.filter) {
      const filterRegex = new RegExp(`^${options.filter}`);
      const filteredSitemap: Sitemap = {};
      Object.entries(sitemap).forEach(([urlPath, sitemapItem]) => {
        if (urlPath.match(filterRegex)) {
          filteredSitemap[urlPath] = sitemapItem;
        }
      });
      sitemap = filteredSitemap;
    }

    const sitemapXmlItems: Array<{
      url: string;
      locale: string;
      alts: Array<{locale: string; hreflang: string; url: string}>;
    }> = [];
    if (rootConfig.sitemap && !rootConfig.domain) {
      throw new Error(
        'missing "domain" in root.config.ts, required when using {sitemap: true}'
      );
    }
    const domain = rootConfig.domain!;

    /** Adds an entry to sitemap.xml for a rendered page. */
    const addSitemapXmlItem = (
      urlPath: string,
      sitemapItem: SitemapItem,
      outFilePath: string
    ) => {
      // Save the url to sitemap.xml. Ignore error files (e.g. 404.html).
      if (!rootConfig.sitemap || !outFilePath.endsWith('index.html')) {
        return;
      }
      const sitemapXmlItem: {
        url: string;
        locale: string;
        alts: Array<{locale: string; hreflang: string; url: string}>;
      } = {
        url: `${domain}${urlPath}`,
        locale: sitemapItem.locale,
        alts: [],
      };
      sitemapXmlItems.push(sitemapXmlItem);
      if (sitemapItem.alts) {
        Object.entries(sitemapItem.alts).forEach(([altLocale, item]) => {
          sitemapXmlItem.alts.push({
            url: `${domain}${item.urlPath}`,
            locale: altLocale,
            hreflang: item.hrefLang,
          });
        });
      }
    };

    /** Handles the result of a page render. */
    const onPageResult = (
      sitemapItem: SitemapItem,
      result: BuildPageResult
    ) => {
      if (result.notFound || !result.outFilePath) {
        return;
      }
      if (!result.staticContent) {
        addSitemapXmlItem(result.urlPath, sitemapItem, result.outFilePath);
      }
      const sizeBytes =
        result.sizeBytes ??
        fileSizeBytes(path.join(buildDir, result.outFilePath));
      progress.add(result.outFilePath, sizeBytes);
    };

    // If "excludeDefaultLocaleFromIntlPaths" is true, ignore /intl/en/... in
    // the SSG build and exclude it from sitemap.xml.
    const sitemapEntries = Object.entries(sitemap).filter(([, sitemapItem]) => {
      if (rootConfig.build?.excludeDefaultLocaleFromIntlPaths) {
        const defaultLocale = rootConfig.i18n?.defaultLocale || 'en';
        if (sitemapItem.locale === defaultLocale) {
          return false;
        }
      }
      return true;
    });

    if (activeLogMode !== 'quiet') {
      console.log('\nhtml output:');
    }
    const concurrency = Number(options?.concurrency || 10);
    const resolvedThreads = resolveNumThreads(
      options?.threads,
      sitemapEntries.length
    );
    const numThreads = resolvedThreads.count;
    const workerConcurrency =
      numThreads > 0 ? Math.max(Math.ceil(concurrency / numThreads), 1) : 0;
    // Log the render parallelism (helps troubleshoot what `--threads=auto`
    // resolved to, e.g. when investigating OOM issues on CI builders).
    if (activeLogMode !== 'quiet') {
      const threadsDesc =
        numThreads > 0
          ? `${numThreads} workers x ${workerConcurrency} pages/worker`
          : `in-process, ${concurrency} concurrent pages`;
      console.log(
        `  ${dim(`threads: ${threadsDesc} (${resolvedThreads.source})`)}`
      );
    }
    const disableBuildCache =
      process.env.ROOT_DISABLE_BUILD_CACHE === '1' ||
      process.env.ROOT_DISABLE_BUILD_CACHE === 'true';
    // Routes cache reads in this dir by default during `root build`, which is
    // shared by the render workers and only lives for the duration of the SSG
    // build. Set `ROOT_DISABLE_BUILD_CACHE=1` to opt out globally.
    const buildCacheDir = path.join(distDir, '.cache');
    await rmDir(buildCacheDir);
    if (!disableBuildCache) {
      process.env.ROOT_BUILD_CACHE_DIR = buildCacheDir;
    }
    const progress = new BuildProgress({
      total: sitemapEntries.length,
      mode: activeLogMode,
      itemLabel: 'pages',
      outputDirLabel: 'dist/html/',
    });

    try {
      if (numThreads > 0) {
        // Render pages in parallel using worker threads. Each worker loads the
        // server bundle (dist/server/render.js) and renders pages
        // independently.
        const pool = new BuildWorkerPool({
          numWorkers: numThreads,
          workerConcurrency,
          rootDir,
          mode,
        });
        try {
          await pool.ready();
          await Promise.all(
            sitemapEntries.map(async ([urlPath, sitemapItem]) => {
              try {
                const result = await pool.run({
                  urlPath,
                  params: sitemapItem.params,
                  routeSrc: sitemapItem.route.src,
                  locale: sitemapItem.locale,
                });
                onPageResult(sitemapItem, result);
              } catch (e) {
                if (e instanceof BuildPageError) {
                  progress.abort();
                  logBuildError(
                    {
                      route: sitemapItem.route,
                      params: sitemapItem.params,
                      urlPath,
                    },
                    new Error(e.workerError)
                  );
                }
                throw e;
              }
            })
          );
        } finally {
          await pool.terminate();
        }
      } else {
        await batchAsyncCalls(
          sitemapEntries,
          concurrency,
          async ([urlPath, sitemapItem]) => {
            try {
              const result = await buildPage(
                renderer,
                rootConfig,
                buildDir,
                sitemapItem.route,
                {urlPath, params: sitemapItem.params}
              );
              onPageResult(sitemapItem, result);
            } catch (e) {
              progress.abort();
              logBuildError(
                {route: sitemapItem.route, params: sitemapItem.params, urlPath},
                e
              );
              throw new Error(
                `BuildError: ${urlPath} (${sitemapItem.route.src}) failed to build.`,
                {cause: e}
              );
            }
          }
        );
      }
    } catch (e) {
      progress.abort();
      throw e;
    } finally {
      delete process.env.ROOT_BUILD_CACHE_DIR;
      await rmDir(buildCacheDir);
    }
    progress.finish();

    // Generate sitemap.xml.
    if (rootConfig.sitemap) {
      const sitemapXmlBuilder: string[] = [];
      sitemapXmlItems.sort((a, b) => a.url.localeCompare(b.url));
      sitemapXmlItems.forEach((item) => {
        sitemapXmlBuilder.push('<url>');
        sitemapXmlBuilder.push(`  <loc>${item.url}</loc>`);
        if (item.alts.length > 0) {
          item.alts.sort((a, b) => a.hreflang.localeCompare(b.hreflang));
          item.alts.forEach((alt) => {
            if (item.locale !== alt.locale) {
              sitemapXmlBuilder.push(
                `  <xhtml:link rel="alternate" hreflang="${alt.hreflang}" href="${alt.url}" />`
              );
            }
          });
        }
        sitemapXmlBuilder.push('</url>');
      });

      const sitemapXmlLines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd">',
        ...sitemapXmlBuilder,
        '</urlset>',
      ];
      const sitemapXml = sitemapXmlLines.join('\n');
      const outPath = path.join(buildDir, 'sitemap.xml');
      await writeFile(outPath, sitemapXml);
      printFileOutput(fileSize(outPath), 'dist/html/', 'sitemap.xml');
    }
  }

  // Run postBuild hooks.
  for (const plugin of rootPlugins) {
    if (plugin.hooks?.postBuild) {
      await plugin.hooks.postBuild(rootConfig, {ssrOnly});
    }
  }
}

function isRouteFile(filepath: string) {
  return filepath.startsWith('routes') && isJsFile(filepath);
}

/**
 * Minimum number of pages per worker thread in "auto" mode. Each worker pays
 * a fixed startup cost (loading the server bundle, config, and manifests), so
 * spawning a worker is only worthwhile when it has enough pages to render.
 */
const MIN_PAGES_PER_THREAD = 10;

/**
 * Estimated memory footprint per worker thread (in bytes), used to cap the
 * worker count in "auto" mode. Each worker loads the site's server bundle,
 * config, and manifests, and holds in-flight renders, which can add up to
 * hundreds of MB on large sites. Without a memory cap, high-core machines
 * (e.g. 32-core CI runners) can spawn more workers than the machine's RAM
 * supports, leading to out-of-memory crashes.
 */
const MEMORY_PER_THREAD = 1024 * 1024 * 1024; // 1GB

/** Result of resolving the `--threads` flag. */
interface ResolvedThreads {
  /** Number of worker threads to use (0 = in-process build). */
  count: number;
  /** Human-readable description of how the count was determined. */
  source: string;
}

/**
 * Returns the memory (in bytes) available for worker threads. Prefers
 * `process.availableMemory()`, which counts reclaimable memory (file caches,
 * inactive pages) that the OS will hand back under pressure. `os.freemem()`
 * only counts truly-free pages, which on macOS (and Linux with a warm page
 * cache) is often near zero even when most RAM is reclaimable, causing
 * `--threads=auto` to always resolve to an in-process build.
 */
function availableMemory(): number {
  if (typeof process.availableMemory === 'function') {
    return process.availableMemory();
  }
  return os.freemem();
}

/**
 * Resolves the `--threads` flag to a worker count. Returns a count of 0 for
 * an in-process (single-threaded) build.
 *
 * - unset: 0 (in-process build).
 * - `--threads` or `--threads auto`: picks a worker count based on the
 *   machine's CPU cores, available memory, and the number of pages to build.
 *   One core is reserved for the main thread, each worker is budgeted
 *   `MEMORY_PER_THREAD` of available memory, and each worker should have at
 *   least `MIN_PAGES_PER_THREAD` pages to justify its startup cost. Small
 *   builds resolve to 0 and stay in-process.
 * - `--threads <num>`: uses exactly N workers (no workload heuristics).
 */
function resolveNumThreads(
  threads: string | boolean | undefined,
  numPages: number
): ResolvedThreads {
  if (threads === undefined || threads === false) {
    return {count: 0, source: '--threads not set'};
  }
  if (threads === true || threads === 'auto') {
    const maxByCpu = Math.max(os.availableParallelism() - 1, 1);
    const maxByPages = Math.floor(numPages / MIN_PAGES_PER_THREAD);
    // Reserve 1 worker's worth of memory for the main thread.
    const maxByMemory = Math.max(
      Math.floor(availableMemory() / MEMORY_PER_THREAD) - 1,
      1
    );
    const numThreads = Math.min(maxByCpu, maxByPages, maxByMemory);
    // Surface each limit so it's clear which one is binding, e.g.
    // "auto = min(cpu 31, pages 212, memory 14)".
    const source = `auto = min(cpu ${maxByCpu}, pages ${maxByPages}, memory ${maxByMemory})`;
    // A single worker is never faster than rendering in-process (same
    // parallelism, plus startup and messaging overhead).
    if (numThreads <= 1) {
      return {count: 0, source};
    }
    return {count: numThreads, source};
  }
  const num = parseInt(threads);
  if (isNaN(num) || num < 0) {
    throw new Error(`invalid --threads value: ${threads}`);
  }
  return {count: num, source: `--threads=${num}`};
}

function fileSizeBytes(filepath: string): number {
  return fs.statSync(filepath).size;
}

function fileSize(filepath: string) {
  return formatBytes(fileSizeBytes(filepath));
}

function printFileOutput(
  fileSize: string,
  outputDir: string,
  outputFile: string
) {
  if (activeLogMode === 'quiet') {
    return;
  }
  const indent = ' '.repeat(2);
  const paddedSize = fileSize.padStart(9, ' ');
  console.log(
    `${indent}${dim(paddedSize)}  ${dim(outputDir)}${cyan(outputFile)}`
  );
}

function sanitizeFileName(name: string): string {
  return (
    name
      // Remove placeholder vars from paths like routes/[...var].tsx.
      .replaceAll('...', '')
      .replaceAll('_', '')
      .replaceAll('[', '')
      .replaceAll(']', '')
      // Remove non-ascii chars and null bytes.
      .replace(/[^\x00-\x7F]/g, '')
      .replace(/\x00/g, '')
      .toLowerCase()
  );
}

interface BuildContext {
  route: Route;
  params: Record<string, string>;
  urlPath: string;
}

function logBuildError(ctx: BuildContext, e: Error) {
  const {route, params, urlPath} = ctx;
  const errorString = String(e.stack || e);
  console.error();
  if (Object.keys(params).length > 0) {
    console.error(
      `An error occurred building ${urlPath} (${route.src}) with params:
${formatParams(params)}

The error was:
  ${errorString}
  `.trim()
    );
  } else {
    console.error(
      `An error occurred building ${urlPath} (${route.src})

The error was:
  ${errorString}`
    );
  }
}

function formatParams(params: Record<string, string>) {
  return Object.entries(params)
    .map(([key, value]) => {
      return `  ${key}: ${value}`;
    })
    .join('\n');
}
