import {describe, expect, test, vi} from 'vitest';
import {normalizeRollupOptions} from './vite-rollup-options-compat.js';

describe('normalizeRollupOptions', () => {
  test('returns the config unchanged without rollupOptions', () => {
    const warn = vi.fn();
    const config = {build: {rolldownOptions: {external: ['foo']}}};
    expect(normalizeRollupOptions(config, {warn})).toBe(config);
    expect(normalizeRollupOptions({}, {warn})).toEqual({});
    expect(warn).not.toHaveBeenCalled();
  });

  test('maps rollupOptions to rolldownOptions', () => {
    const warn = vi.fn();
    const config: any = {
      base: '/foo/',
      build: {
        minify: false,
        rollupOptions: {
          external: ['foo'],
          output: {entryFileNames: '[name].js'},
        },
      },
    };
    expect(normalizeRollupOptions(config, {warn})).toEqual({
      base: '/foo/',
      build: {
        minify: false,
        rolldownOptions: {
          external: ['foo'],
          output: {entryFileNames: '[name].js'},
        },
      },
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('deprecated');
    // The original config is not mutated.
    expect(config.build.rollupOptions).toBeDefined();
    expect(config.build.rolldownOptions).toBeUndefined();
  });

  test('prefers rolldownOptions when both are set', () => {
    const warn = vi.fn();
    const config: any = {
      build: {
        rollupOptions: {external: ['legacy']},
        rolldownOptions: {external: ['current']},
      },
    };
    expect(normalizeRollupOptions(config, {warn})).toEqual({
      build: {rolldownOptions: {external: ['current']}},
    });
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0][0]).toContain('will be ignored');
  });
});
