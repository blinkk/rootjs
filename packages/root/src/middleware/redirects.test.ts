import {expect, test, vi} from 'vitest';
import {RootRedirectConfig} from '../core/config.js';
import {redirectsMiddleware} from './redirects.js';

function runMiddleware(redirects: RootRedirectConfig[], path: string) {
  const middleware = redirectsMiddleware({redirects});
  const res = {redirect: vi.fn(), setHeader: vi.fn()};
  const next = vi.fn();
  middleware({path} as any, res as any, next);
  return {res, next};
}

test('redirects with params', () => {
  const {res, next} = runMiddleware(
    [{source: '/foo/[slug]', destination: '/bar/[slug]', type: 301}],
    '/foo/baz'
  );
  expect(res.redirect).toHaveBeenCalledWith(301, '/bar/baz');
  expect(res.setHeader).toHaveBeenCalledWith(
    'cache-control',
    'no-cache, no-store, max-age=0, must-revalidate'
  );
  expect(next).not.toHaveBeenCalled();
});

test('ignores redirects with destination params missing from source', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const {res, next} = runMiddleware(
    [{source: '/foo/[slug]', destination: '/bar/[id]'}],
    '/foo/baz'
  );
  expect(warn).toHaveBeenCalled();
  expect(res.redirect).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalled();
  warn.mockRestore();
});

test('redirects with optional catch-all params', () => {
  const {res: rootRes, next: rootNext} = runMiddleware(
    [{source: '/old/[[...slug]]', destination: '/new/[[...slug]]', type: 301}],
    '/old'
  );
  expect(rootRes.redirect).toHaveBeenCalledWith(301, '/new');
  expect(rootNext).not.toHaveBeenCalled();

  const {res: nestedRes, next: nestedNext} = runMiddleware(
    [{source: '/old/[[...slug]]', destination: '/new/[[...slug]]', type: 301}],
    '/old/a/b'
  );
  expect(nestedRes.redirect).toHaveBeenCalledWith(301, '/new/a/b');
  expect(nestedNext).not.toHaveBeenCalled();
});
