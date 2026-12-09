/**
 * Replaces `[key]`, `[...key]`, and `[[...key]]` placeholders in a URL path
 * format string with values from `params`. Optional catch-all segments
 * (`[[...key]]`) are omitted when their value is empty or missing.
 */
export function replaceParams(
  urlPathFormat: string,
  params: Record<string, string>
) {
  const urlPath = urlPathFormat.replaceAll(
    /(\/?)(\[\[?(\.\.\.)?([\w\-_]*)\]?\])/g,
    (
      _fullMatch: string,
      leadingSlash: string,
      token: string,
      _wildcard: string,
      key: string
    ) => {
      const val = params[key];
      if (!val) {
        if (token.startsWith('[[...') && token.endsWith(']]')) {
          return '';
        }
        throw new Error(`unreplaced param ${token} in url: ${urlPathFormat}`);
      }
      return `${leadingSlash}${val}`;
    }
  );
  if (!urlPath && urlPathFormat.startsWith('/')) {
    return '/';
  }
  return urlPath;
}

export function testPathHasParams(urlPath: string) {
  const segments = urlPath.split('/');
  return segments.some((segment) => {
    return segment.startsWith('[') && segment.includes(']');
  });
}
