// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {build} from 'esbuild';
import {afterAll, beforeAll, describe, expect, it, vi} from 'vitest';
import {
  formatErrorLogLine,
  isAlreadyExistsError,
  normalizeErrorReport,
  resolveStack,
} from './error-logs.js';

describe('resolveStack', () => {
  let tmpDir: string;
  let staticDir: string;
  let throwColumn: number;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'error-logs-test-'));
    staticDir = path.join(tmpDir, 'dist', 'ui');
    const srcDir = path.join(tmpDir, 'ui');
    fs.mkdirSync(srcDir, {recursive: true});
    fs.writeFileSync(
      path.join(srcDir, 'app.ts'),
      [
        'export function render(value: string) {',
        '  if (!value) {',
        "    throw new Error('boom');",
        '  }',
        '  return value;',
        '}',
        '',
      ].join('\n')
    );
    // Mirrors the `build:ui:bundle` flags in package.json.
    await build({
      entryPoints: [path.join(srcDir, 'app.ts')],
      bundle: true,
      minify: true,
      format: 'esm',
      outdir: staticDir,
      sourcemap: 'external',
      sourcesContent: false,
      logLevel: 'silent',
    });
    const code = fs.readFileSync(path.join(staticDir, 'app.js'), 'utf8');
    throwColumn = code.indexOf('throw') + 1;
  });

  afterAll(() => {
    fs.rmSync(tmpDir, {recursive: true, force: true});
  });

  it('resolves frames in the cms ui bundle to the original source', () => {
    const stack = [
      'Error: boom',
      `    at a (https://example.com/cms/static/app.js?c=123:1:${throwColumn})`,
      `    at https://example.com/cms/static/app.js:1:${throwColumn}`,
      `a@https://example.com/cms/static/app.js:1:${throwColumn}`,
    ].join('\n');
    expect(resolveStack(stack, staticDir)).toBe(
      [
        'Error: boom',
        '    at a (ui/app.ts:3:5)',
        '    at ui/app.ts:3:5',
        'a@ui/app.ts:3:5',
      ].join('\n')
    );
  });

  it('leaves frames it cannot resolve as-is', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const longFile = `${'a'.repeat(300)}.js`;
      const stack = [
        'Error: boom',
        '    at a (https://example.com/static/site.js:1:10)',
        '    at b (https://example.com/cms/static/missing.js:1:10)',
        `    at c (https://example.com/cms/static/${longFile}:1:10)`,
      ].join('\n');
      expect(resolveStack(stack, staticDir)).toBe(stack);
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('does not cache missing source maps', () => {
    const frame = `    at a (https://example.com/cms/static/late.js:1:${throwColumn})`;
    expect(resolveStack(frame, staticDir)).toBe(frame);

    fs.copyFileSync(
      path.join(staticDir, 'app.js.map'),
      path.join(staticDir, 'late.js.map')
    );
    expect(resolveStack(frame, staticDir)).toBe('    at a (ui/app.ts:3:5)');
  });
});

describe('normalizeErrorReport', () => {
  it('rejects reports without a valid id or message', () => {
    expect(normalizeErrorReport({id: 'abc', message: ''})).toBeNull();
    expect(normalizeErrorReport({id: '../abc', message: 'boom'})).toBeNull();
    expect(normalizeErrorReport({id: '__name__', message: 'boom'})).toBeNull();
    expect(normalizeErrorReport({id: '____', message: 'boom'})).toBeNull();
    expect(normalizeErrorReport({id: '__abc', message: 'boom'})?.id).toBe(
      '__abc'
    );
    expect(normalizeErrorReport(null)).toBeNull();
  });

  it('keeps only known fields and trims long values', () => {
    const report = normalizeErrorReport({
      id: 'abc123',
      source: 'not-a-source',
      message: 'x'.repeat(10000),
      url: 'https://example.com/cms',
      timestamp: 1000,
      by: 'spoofed@example.com',
      extra: 'ignored',
    });
    expect(report).toEqual({
      id: 'abc123',
      source: 'uncaught',
      message: 'x'.repeat(4000),
      url: 'https://example.com/cms',
      timestamp: 1000,
    });
  });
});

describe('isAlreadyExistsError', () => {
  it('matches Firestore ALREADY_EXISTS errors only', () => {
    expect(
      isAlreadyExistsError(Object.assign(new Error('exists'), {code: 6}))
    ).toBe(true);
    expect(
      isAlreadyExistsError(
        Object.assign(new Error('exists'), {code: 'ALREADY_EXISTS'})
      )
    ).toBe(true);
    expect(
      isAlreadyExistsError(Object.assign(new Error('internal'), {code: 13}))
    ).toBe(false);
    expect(isAlreadyExistsError(new Error('6 ALREADY_EXISTS'))).toBe(false);
    expect(isAlreadyExistsError(null)).toBe(false);
  });
});

describe('formatErrorLogLine', () => {
  it('collapses line breaks and omits the stack trace', () => {
    const line = formatErrorLogLine({
      id: 'abc123',
      source: 'unhandledrejection',
      message: 'first line\r\nsecond\nthird\u2028fourth\u2029fifth',
      stack: 'Error: boom\n    at ui/app.ts:3:5',
      url: 'https://example.com/cms',
      timestamp: 1700000000000,
      by: 'user@example.com',
    });
    expect(line).toBe(
      '[1700000000000] cms ui error abc123 (user@example.com): first line second third fourth fifth'
    );
  });

  it('falls back to unknown user when by is omitted', () => {
    const line = formatErrorLogLine({
      id: 'abc123',
      source: 'uncaught',
      message: 'boom',
      url: 'https://example.com/cms',
      timestamp: 1700000000000,
    });
    expect(line).toBe(
      '[1700000000000] cms ui error abc123 (unknown user): boom'
    );
  });
});
