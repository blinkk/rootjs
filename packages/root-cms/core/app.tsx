import crypto from 'node:crypto';
import path from 'node:path';
import {Request, Response, RootConfig} from '@blinkk/root';
import {renderJsxToString} from '@blinkk/root/jsx';
import {beetMarkDataUri} from '../shared/beet.js';
import {serializeJsonForScript} from '../shared/safe-json.js';
import {NO_THEME, THEME_LINK_ID, themeStorageKey} from '../shared/theme.js';
import {serializeAiConfig} from './ai.js';
import {Beetloader, pickBeetloader} from './beetloader.js';
import {BOOTSTRAP_CSS} from './bootstrap-styles.js';
import {getBuildInfo} from './build-info.js';
import {resolveDependencyGraphConfig} from './dependency-graph.js';
import {CMSPluginOptions} from './plugin.js';
import {getCollectionSchema, getProjectSchemas} from './project.js';
import {Collection} from './schema.js';
import {getServerVersion} from './server-version.js';
import {loadThemes, resolveDefaultTheme, themeUrl} from './theme.js';

/** The default favicon: the Root.js beet mark. */
const DEFAULT_FAVICON_URL = beetMarkDataUri();

/**
 * Inlines the "Loading..." screen's styles so it's styled even if the external
 * stylesheet fails to load. Rendered before the external stylesheets so they
 * can still override it.
 */
function BootstrapStyles(props: {beetloader: Beetloader}) {
  const css = BOOTSTRAP_CSS + props.beetloader.css;
  return <style dangerouslySetInnerHTML={{__html: css}} nonce="{NONCE}" />;
}

/** The screen shown until the CMS UI renders over it. */
function BootstrapScreen(props: {beetloader: Beetloader}) {
  const {Component} = props.beetloader;
  return (
    <div className="bootstrap">
      <Component />
      <h1 className="bootstrap__loading">Loading...</h1>
      <div className="bootstrap-error">
        If this page fails to load, try a force refresh by holding the shift key
        while refreshing the page.
      </div>
    </div>
  );
}

/**
 * Renders the favicon `<link>`. The type is omitted for custom favicons so
 * the browser can sniff it from the response.
 */
function Favicon(props: {url?: string}) {
  if (props.url) {
    return <link rel="icon" href={props.url} />;
  }
  return <link rel="icon" href={DEFAULT_FAVICON_URL} type="image/svg+xml" />;
}

/**
 * Swaps in the theme this browser last used for the project, before the
 * page paints, so a user whose theme isn't the project's default doesn't
 * see the default flash first. `ThemeLoader` remembers the theme once the
 * user's preferences load, and corrects it if it has changed since.
 */
function ThemeScript(props: {
  storageKey: string;
  hrefs: Record<string, string>;
}) {
  const script = `(function () {
  try {
    var id = localStorage.getItem(${serializeJsonForScript(props.storageKey)});
    var hrefs = ${serializeJsonForScript(props.hrefs)};
    var link = document.getElementById(${serializeJsonForScript(THEME_LINK_ID)});
    if (id === ${serializeJsonForScript(NO_THEME)}) {
      if (link) link.remove();
    } else if (id && Object.prototype.hasOwnProperty.call(hrefs, id)) {
      if (!link) {
        link = document.createElement('link');
        link.id = ${serializeJsonForScript(THEME_LINK_ID)};
        link.rel = 'stylesheet';
        document.currentScript.before(link);
      }
      link.setAttribute('href', hrefs[id]);
    }
  } catch (e) {}
})();`;
  return <script dangerouslySetInnerHTML={{__html: script}} nonce="{NONCE}" />;
}

interface AppProps {
  title: string;
  ctx: any;
  favicon?: string;
  /** The default theme's stylesheet, cache-busted by its content. */
  themeUrl?: string;
  /** Each theme's stylesheet URL, by id, for `ThemeScript`. */
  themeHrefs: Record<string, string>;
}

function App(props: AppProps) {
  const beetloader = pickBeetloader();
  return (
    <html>
      <head>
        <meta charset="utf-8" />
        <title>{props.title}</title>
        <meta name="robots" content="noindex" />
        {/* `maximum-scale=1` stops iOS zooming in when an input under 16px is
            focused; pinch-zoom still works. */}
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, maximum-scale=1, viewport-fit=cover, interactive-widget=resizes-content"
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;900&display=swap"
          nonce="{NONCE}"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@500&display=swap"
          nonce="{NONCE}"
        />
        <Favicon url={props.favicon} />
        <BootstrapStyles beetloader={beetloader} />
        <link rel="stylesheet" href="{CSS_URL}" nonce="{NONCE}" />
        {/* The default theme (`cmsPlugin({themes, defaultTheme})`), after
            ui.css so it wins the cascade. The id lets the client swap in
            the user's own choice (Settings → Theme). */}
        {props.themeUrl && (
          <link
            id={THEME_LINK_ID}
            rel="stylesheet"
            href={props.themeUrl}
            nonce="{NONCE}"
          />
        )}
        <ThemeScript
          storageKey={themeStorageKey(props.ctx.rootConfig.projectId)}
          hrefs={props.themeHrefs}
        />
      </head>
      <body>
        <div id="root">
          <BootstrapScreen beetloader={beetloader} />
        </div>
        <script
          dangerouslySetInnerHTML={{
            __html: `window.__ROOT_CTX = ${serializeJsonForScript(props.ctx)}`,
          }}
          nonce="{NONCE}"
        />
        <script type="module" src="{JS_URL}" nonce="{NONCE}"></script>
      </body>
    </html>
  );
}

interface RenderOptions {
  rootConfig: RootConfig;
  cmsConfig: CMSPluginOptions;
}

function getCmsTitle(projectName: string): string {
  return projectName || 'Root.js';
}

export async function renderApp(
  req: Request,
  res: Response,
  options: RenderOptions
) {
  // Exclude "fields" from the serialized collections to reduce payload size.
  const collections: Record<string, Partial<Collection>> = {};
  Object.entries(await getCollections()).forEach(
    ([collectionId, collection]) => {
      collections[collectionId] = serializeCollection(collection);
    }
  );
  const rootConfig = options.rootConfig || {};
  const cmsConfig = options.cmsConfig || {};
  let gci = cmsConfig.gci;
  if (gci === true) {
    gci = 'https://services.rootjs.dev';
  }
  // Only set on prebuilt (deployed) servers; `null` on the dev server.
  const buildInfo = await getBuildInfo(rootConfig.rootDir);
  const themes = await loadThemes(cmsConfig.themes, rootConfig.rootDir);
  const defaultTheme = resolveDefaultTheme(themes, cmsConfig.defaultTheme);
  const themeHrefs: Record<string, string> = {};
  for (const theme of themes) {
    themeHrefs[theme.id] = cachebust(req, themeUrl(theme.id)!, theme.hash);
  }
  const ctx = {
    rootConfig: {
      projectId: cmsConfig.id || 'default',
      projectName: cmsConfig.name || cmsConfig.id || '',
      minimalBranding: cmsConfig.minimalBranding ?? false,
      domain: rootConfig.domain || 'https://example.com',
      base: rootConfig.base || '/',
      gci: gci,
      i18n: rootConfig.i18n,
      server: {
        trailingSlash: rootConfig.server?.trailingSlash,
      },
    },
    build: buildInfo,
    firebaseConfig: cmsConfig.firebaseConfig,
    gapi: cmsConfig.gapi,
    collections: collections,
    sidebar: cmsConfig.sidebar,
    experiments: cmsConfig.experiments,
    ai: cmsConfig.ai ? serializeAiConfig(cmsConfig.ai) : null,
    preview: {
      channel: cmsConfig.preview?.channel ?? false,
    },
    checks: (cmsConfig.checks || []).map((c) => ({
      id: c.id,
      label: c.label,
      description: c.description,
      collections: c.collections,
    })),
    translations: (cmsConfig.translations || []).map((t) => ({
      id: t.id,
      label: t.label,
      icon: t.icon,
      hasImport: isFunction(t.onImport),
      hasExport: isFunction(t.onExport),
    })),
    defaultOneOfVariant: cmsConfig.defaultOneOfVariant || 'dropdown',
    excludeLocalesFromTranslations:
      cmsConfig.excludeLocalesFromTranslations || [],
    allowedIframeOrigins: cmsConfig.allowedIframeOrigins || [],
    dependencyGraphEnabled:
      resolveDependencyGraphConfig(cmsConfig.dependencyGraph) !== null,
    snapshotsEnabled: Boolean(cmsConfig.snapshots?.bucket?.trim()),
    // The themes a user can pick between, and which one applies until they
    // do (Settings → Theme).
    theme: {
      default: defaultTheme?.id ?? null,
      themes: themes.map(({id, name, hash}) => ({
        id,
        name,
        hash,
        href: themeHrefs[id],
      })),
    },
  };
  const projectName = cmsConfig.name || cmsConfig.id || '';
  const title = getCmsTitle(projectName);

  const mainHtml = renderJsxToString(
    <App
      title={title}
      ctx={ctx}
      favicon={cmsConfig.favicon}
      themeUrl={defaultTheme ? themeHrefs[defaultTheme.id] : undefined}
      themeHrefs={themeHrefs}
    />
  );
  const nonce = generateNonce();
  const html = `<!doctype html>\n${mainHtml}`
    .replace('{CSS_URL}', cachebust(req, '/cms/static/ui.css'))
    .replace('{JS_URL}', cachebust(req, '/cms/static/ui.js'))
    .replaceAll('{NONCE}', nonce);
  res.setHeader('Content-Type', 'text/html');
  setSecurityHeaders(options, req, res, nonce);
  res.send(html);
}

/**
 * Returns a collection object that can be serialized to JSON.
 * NOTE: The collection's schema "fields" are excluded to avoid large JSON
 * outputs.
 */
function serializeCollection(collection: Collection): Partial<Collection> {
  return {
    id: collection.id,
    name: collection.name ?? collection.id,
    description: collection.description,
    group: collection.group,
    domain: collection.domain,
    url: collection.url,
    previewUrl: collection.previewUrl,
    preview: collection.preview,
    slugRegex: collection.slugRegex,
    autoSlug: collection.autoSlug,
    autolock: collection.autolock,
    autolockReason: collection.autolockReason,
    sortOptions: collection.sortOptions,
    customSorting: collection.customSorting,
    viewOptions: collection.viewOptions,
    publishing: collection.publishing,
  };
}

/** Returns whether the given value is a function. */
function isFunction(value: unknown): boolean {
  return typeof value === 'function';
}

interface SignInProps {
  title: string;
  ctx: any;
  favicon?: string;
}

function SignIn(props: SignInProps) {
  const beetloader = pickBeetloader();
  return (
    <html>
      <head>
        <meta charset="utf-8" />
        <title>{props.title}</title>
        <meta name="robots" content="noindex" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        {/* `maximum-scale=1` stops iOS zooming in when an input under 16px is
            focused; pinch-zoom still works. */}
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, maximum-scale=1, viewport-fit=cover, interactive-widget=resizes-content"
        />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css?family=Google+Sans:400,500&display=swap"
          nonce="{NONCE}"
        />
        <Favicon url={props.favicon} />
        <BootstrapStyles beetloader={beetloader} />
        <link rel="stylesheet" href="{CSS_URL}" nonce="{NONCE}" />
      </head>
      <body>
        <div id="root">
          <BootstrapScreen beetloader={beetloader} />
        </div>
        <script
          dangerouslySetInnerHTML={{
            __html: `window.__ROOT_CTX = ${serializeJsonForScript(props.ctx)}`,
          }}
          nonce="{NONCE}"
        />
        <script type="module" src="{JS_URL}" nonce="{NONCE}"></script>
      </body>
    </html>
  );
}
/**
 * Firebase config keys that the sign-in page needs. Firebase Auth only reads
 * `apiKey` and `authDomain`, so everything else (e.g. `storageBucket`) is left
 * out to avoid exposing it to signed-out visitors.
 */
const SIGN_IN_FIREBASE_CONFIG_KEYS = ['apiKey', 'authDomain'] as const;

function getSignInFirebaseConfig(
  firebaseConfig?: Record<string, string | undefined>
): Record<string, string> {
  const config: Record<string, string> = {};
  for (const key of SIGN_IN_FIREBASE_CONFIG_KEYS) {
    const value = firebaseConfig?.[key];
    if (value) {
      config[key] = value;
    }
  }
  return config;
}

export async function renderSignIn(
  req: Request,
  res: Response,
  options: RenderOptions
) {
  const ctx: any = {
    name: options.cmsConfig.name || options.cmsConfig.id || '',
    firebaseConfig: getSignInFirebaseConfig(options.cmsConfig.firebaseConfig),
  };

  // If the session cookie secret is missing, users will be forced to re-login
  // whenever a new server spins up or restarts. On dev, show the warning
  // directly on the sign in page. On prod, suggest the user to check server
  // logs.
  if (!options.rootConfig.server?.sessionCookieSecret) {
    const warning =
      'Dev warning: `server.sessionCookieSecret` is missing in `root.config.ts`. Configure this secret in production to secure CMS sessions.';
    console.warn(warning);
    if (process.env.NODE_ENV === 'development') {
      ctx.warning = warning;
    } else {
      ctx.warning =
        'Dev warning: Server may be misconfigured. See logs for more information.';
    }
  }

  const siteName = ctx.name;
  const title = siteName ? `Sign in – ${siteName}` : 'Sign in';
  const mainHtml = renderJsxToString(
    <SignIn title={title} ctx={ctx} favicon={options.cmsConfig.favicon} />
  );
  const nonce = generateNonce();
  const html = `<!doctype html>\n${mainHtml}`
    .replace('{CSS_URL}', cachebust(req, '/cms/static/signin.css'))
    .replace('{JS_URL}', cachebust(req, '/cms/static/signin.js'))
    .replaceAll('{NONCE}', nonce);
  res.setHeader('Content-Type', 'text/html');
  setSecurityHeaders(options, req, res, nonce);
  res.status(403);
  res.send(html);
}

export async function getCollections(): Promise<Record<string, Collection>> {
  const collections: Record<string, Collection> = {};
  const schemas = await getProjectSchemas();
  Object.entries(schemas).forEach(([fileId, schema]) => {
    if (fileId.startsWith('/collections/')) {
      const collectionId = toCollectionId(fileId);
      collections[collectionId] = {id: collectionId, ...schema} as Collection;
    }
  });
  return collections;
}

/**
 * Returns a collection's schema definition as defined in
 * `/collections/<id>.schema.ts`.
 */
export async function getCollection(
  collectionId: string
): Promise<Collection | null> {
  return getCollectionSchema(collectionId);
}

/**
 * Converts a fileId path like "/collections/Foo.schema.ts" and returns "Foo".
 */
function toCollectionId(fileId: string) {
  return path.basename(fileId).split('.')[0];
}

function generateNonce() {
  return crypto.randomBytes(16).toString('base64');
}

function setSecurityHeaders(
  options: RenderOptions,
  req: Request,
  res: Response,
  nonce: string
) {
  res.setHeader(
    'strict-transport-security',
    'max-age=63072000; includeSubdomains; preload'
  );
  res.setHeader('x-content-type-options', 'nosniff');

  const frameAncestors = ["'self'"];
  const allowedIframeOrigins = options.cmsConfig.allowedIframeOrigins;
  if (allowedIframeOrigins && allowedIframeOrigins.length > 0) {
    const refererOrigin = getRefererOrigin(req);
    if (allowedIframeOrigins.includes(refererOrigin)) {
      frameAncestors.push(refererOrigin);
    }
  }

  // https://csp.withgoogle.com/docs/strict-csp.html
  const directives = [
    "base-uri 'none'",
    "object-src 'none'",
    `script-src 'nonce-${nonce}' 'unsafe-inline' 'unsafe-eval' 'strict-dynamic' https: http:`,
    `frame-ancestors ${frameAncestors.join(' ')}`,
  ];
  res.setHeader('content-security-policy-report-only', directives.join('; '));
}

function getRefererOrigin(req: Request): string {
  const refererUrl = req.headers.referer;
  if (!refererUrl) {
    return '';
  }
  const parsedReferer = new URL(refererUrl);
  const refererOrigin = `${parsedReferer.protocol}//${parsedReferer.hostname}`;
  return refererOrigin;
}

/** Modify the given URL to bust the cache. */
function cachebust(req: Request, url: string, cb = getServerVersion()) {
  const host = req.get('host');
  // On localhost, use a full URL so that the vite server doesn't attempt to
  // transform the file.
  if (host?.includes('localhost')) {
    return `http://${host}${url}?c=${cb}`;
  }
  return `${url}?c=${cb}`;
}
