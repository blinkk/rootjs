import {RootRedirectConfig} from '../core/config.js';
import {NextFunction, Request, Response} from '../core/types.js';
import {RouteTrie} from '../render/route-trie.js';
import {replaceParams} from '../utils/url-path-params.js';

/** Matches `[key]`, `[...key]` and `[[...key]]` placeholders in a URL path. */
const PARAM_REGEX = /\[\[?(\.\.\.)?([\w\-_]*)\]?\]/g;

export interface RedirectsMiddlewareOptions {
  redirects: RootRedirectConfig[];
}

/**
 * Middleware for handling server-side redirects from the `server.redirects`
 * config in `root.config.ts`.
 */
export function redirectsMiddleware(options: RedirectsMiddlewareOptions) {
  const routeTrie = new RouteTrie<RootRedirectConfig>();
  const redirects = options.redirects || [];
  redirects.forEach((redirect) => {
    if (!verifyRedirectConfig(redirect)) {
      console.warn('ignoring invalid redirect config:', redirect);
      return;
    }
    routeTrie.add(redirect.source!, redirect);
  });

  return (req: Request, res: Response, next: NextFunction) => {
    const [redirect, params] = routeTrie.get(req.path);
    if (redirect) {
      const destination = replaceParams(redirect.destination!, params);
      const code = redirect.type || 302;
      res.setHeader(
        'cache-control',
        'no-cache, no-store, max-age=0, must-revalidate'
      );
      res.redirect(code, destination);
      return;
    }
    next();
  };
}

function verifyRedirectConfig(redirect: RootRedirectConfig) {
  if (!redirect.source) {
    return false;
  }
  if (!redirect.source.startsWith('/')) {
    return false;
  }
  if (!redirect.destination) {
    return false;
  }
  if (!testIsRedirectValid(redirect.destination)) {
    return false;
  }
  const sourceParams = new Set(getParamNames(redirect.source));
  const destinationParams = getParamNames(redirect.destination);
  if (!destinationParams.every((param) => sourceParams.has(param))) {
    return false;
  }
  return true;
}

/**
 * Returns the names of the `[key]` or `[...key]` placeholders in a URL path
 * format string.
 */
function getParamNames(urlPathFormat: string): string[] {
  return Array.from(urlPathFormat.matchAll(PARAM_REGEX), (match) => match[2]);
}

/**
 * Only support full urls (e.g. https://...) and relative paths (e.g. /foo/...).
 */
function testIsRedirectValid(url: string) {
  if (url.startsWith('/')) {
    return true;
  }
  if (url.match(/^https?:\/\//)) {
    return true;
  }
  return false;
}
