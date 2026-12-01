import {yellow} from 'kleur/colors';
import type {UserConfig} from 'vite';

/**
 * Maps the deprecated `vite.build.rollupOptions` to `rolldownOptions`.
 *
 * Vite 8 aliases `rollupOptions` to `rolldownOptions` only when
 * `rolldownOptions` is unset, but `root build` always sets `rolldownOptions`
 * (to add its own `input` and `output`), so without this the legacy option
 * would be silently ignored. If both are set, `rolldownOptions` wins, which
 * matches Vite's behavior.
 */
export function normalizeRollupOptions(
  viteConfig: UserConfig,
  options?: {warn?: (message: string) => void}
): UserConfig {
  const build = viteConfig.build;
  if (!build || !('rollupOptions' in build)) {
    return viteConfig;
  }
  const {rollupOptions, ...rest} = build;
  if (!rollupOptions) {
    return {...viteConfig, build: rest};
  }
  const warn = options?.warn ?? ((message) => console.warn(yellow(message)));
  if (rest.rolldownOptions) {
    warn(
      '[root] Both `vite.build.rollupOptions` and `vite.build.rolldownOptions` are set. `rollupOptions` is deprecated and will be ignored.'
    );
    return {...viteConfig, build: rest};
  }
  warn(
    '[root] `vite.build.rollupOptions` is deprecated. Rename it to `vite.build.rolldownOptions` in root.config.ts.'
  );
  return {...viteConfig, build: {...rest, rolldownOptions: rollupOptions}};
}
