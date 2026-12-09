import {assert, test} from 'vitest';

import {replaceParams} from './url-path-params.js';

test('replace params', () => {
  assert.equal(replaceParams('/foo', {foo: 'bar'}), '/foo');
  assert.equal(replaceParams('/[foo]', {foo: 'bar'}), '/bar');
  assert.equal(replaceParams('/[...foo]', {foo: 'bar'}), '/bar');

  assert.equal(replaceParams('/foo/[foo]', {foo: 'bar'}), '/foo/bar');
  assert.equal(replaceParams('/foo/[...foo]', {foo: 'bar'}), '/foo/bar');
  assert.equal(replaceParams('/[foo]/[foo]', {foo: 'bar'}), '/bar/bar');
  assert.equal(replaceParams('/[foo]/[...foo]', {foo: 'bar'}), '/bar/bar');

  assert.equal(replaceParams('/[foo]/[bar]', {foo: 'a', bar: 'b'}), '/a/b');
  assert.equal(replaceParams('/[foo]/[...bar]', {foo: 'a', bar: 'b'}), '/a/b');

  assert.throws(() => {
    replaceParams('/[foo]', {});
  });
  assert.throws(() => {
    replaceParams('/[foo]', {foo: ''});
  });
  assert.throws(() => {
    replaceParams('/[...foo]', {foo: ''});
  });
});

test('replace params with optional catch-all segments', () => {
  assert.equal(replaceParams('/[[...slug]]', {}), '/');
  assert.equal(replaceParams('/[[...slug]]', {slug: ''}), '/');
  assert.equal(replaceParams('/[[...slug]]', {slug: 'a/b'}), '/a/b');

  assert.equal(replaceParams('/foo/[[...slug]]', {}), '/foo');
  assert.equal(replaceParams('/foo/[[...slug]]', {slug: ''}), '/foo');
  assert.equal(replaceParams('/foo/[[...slug]]', {slug: 'bar'}), '/foo/bar');
  assert.equal(
    replaceParams('/foo/[[...slug]]', {slug: 'bar/baz'}),
    '/foo/bar/baz'
  );
  assert.equal(replaceParams('/foo/[[...slug]]/', {slug: ''}), '/foo/');

  assert.equal(
    replaceParams('/[locale]/foo/[[...slug]]', {locale: 'es', slug: ''}),
    '/es/foo'
  );
  assert.equal(replaceParams('/[locale]/[[...slug]]', {locale: 'es'}), '/es');
});
