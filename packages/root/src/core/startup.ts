import type {ViteDevServer} from 'vite';
import type {RootConfig} from './config.js';

/** CLI command that can invoke startup tasks. */
export type StartupCommand = 'dev' | 'build' | 'preview' | 'start' | 'startup';

/**
 * Lifecycle phase in which a startup task runs:
 * - `'preConfig'`: Before `root.config.ts` is loaded (built-in CLI tasks only).
 * - `'startup'`: After `root.config.ts` is loaded; before Vite builds in
 *   `build`, and before listening in server commands.
 * - `'preRender'`: Once server modules/schemas are available (after Vite init
 *   in `dev`, after the SSR bundle and before SSG in `build`, and after the
 *   bundled server is configured in `start`/`preview`).
 */
export type StartupPhase = 'preConfig' | 'startup' | 'preRender';

/**
 * Execution mode for a startup task on a given CLI command:
 * - `'off'`: Skipped for this command.
 * - `'background'`: Fire-and-forget; never delays startup, errors are swallowed.
 * - `'blocking'`: Awaited (bounded by optional `timeoutMs`); errors or timeouts
 *   degrade to a warning.
 * - `'required'`: Awaited; thrown errors or `status: 'error'` abort the command.
 */
export type StartupMode = 'off' | 'background' | 'blocking' | 'required';

/** Runtime context passed to startup task predicates and runners. */
export interface StartupTaskContext {
  /** CLI command that triggered the startup phase. */
  command: StartupCommand;
  /** Absolute path to the root project directory. */
  rootDir: string;
  /** Resolved Root.js config (available in `startup` and `preRender` phases). */
  rootConfig?: RootConfig;
  /** Active Vite dev server (available in `dev` during `startup` / `preRender`). */
  viteServer?: ViteDevServer;
  /** Currently installed version of the `@blinkk/root` package. */
  version?: string;
  /** True when `-q, --quiet` is enabled. */
  quiet: boolean;
  /**
   * True when invoked in passive inspection mode (e.g. `root startup` without
   * `--apply`). Mutating tasks (`kind: 'task'`) must honor this and report
   * pending work as `'warn'` without mutating state.
   */
  dryRun: boolean;
  /**
   * Abort signal provided when `timeoutMs` is configured on the task. Aborted
   * if the task exceeds its deadline so in-flight work can stop cleanly.
   */
  signal?: AbortSignal;
}

/** Status returned by a startup task run. */
export type StartupTaskStatus = 'ok' | 'changed' | 'warn' | 'error' | 'skipped';

/** Structured outcome returned by a startup task's `run()` function. */
export interface StartupTaskResult {
  /** Outcome of running the task. */
  status: StartupTaskStatus;
  /** Short one-line summary (omitted in normal `dev`/`build` output when `'ok'`). */
  message?: string;
  /** Optional multi-line details printed below the summary. */
  details?: string[];
  /** Actionable CLI command to resolve a warning or error. */
  fixCommand?: string;
  /** When true, skips updating the local throttle/version cache. */
  skipCache?: boolean;
}

/** Declarative local cache/throttle configuration for a startup task. */
export interface StartupTaskCacheConfig {
  /**
   * Where cache state is stored:
   * - `'user'`: `~/.root/startup-tasks.json`
   * - `'project'`: `<rootDir>/node_modules/.cache/root/startup-tasks.json`
   */
  scope: 'user' | 'project';
  /** Minimum interval (in milliseconds) between runs. */
  ttlMs?: number;
  /**
   * Version or fingerprint key (e.g. `${projectId}:v3`). Once a run completes
   * with status `'ok'` or `'changed'` for this key, subsequent runs are skipped
   * until the key changes.
   */
  versionKey?: (ctx: StartupTaskContext) => string | null;
}

/**
 * Declarative startup check or migration registered by `@blinkk/root` or a
 * plugin via `Plugin.startupTasks`.
 */
export interface StartupTask {
  /** Stable namespaced id, e.g. `root:check-version` or `root-cms:security-rules`. */
  id: string;
  /** Short human-readable description shown in `root startup` output. */
  description?: string;
  /**
   * - `'check'`: Strictly read-only passive inspection. Never mutates local
   *   files or remote state (even under `root startup --apply`).
   * - `'task'`: Active/mutating operation (e.g. DB migration, `.env` sync).
   *   Must be idempotent and honor `ctx.dryRun`.
   */
  kind: 'check' | 'task';
  /** Lifecycle phase in which the task runs. Defaults to `'startup'`. */
  phase?: StartupPhase;
  /**
   * Execution mode per CLI command.
   * Defaults for `kind: 'check'`: `{dev: 'background', build: 'off', preview: 'off', start: 'off'}`.
   * Tasks with `kind: 'task'` default to `'off'` for every command and must
   * explicitly opt in.
   */
  modes?: Partial<Record<Exclude<StartupCommand, 'startup'>, StartupMode>>;
  /**
   * Optional timeout (in milliseconds) for the task's `run()` call across all
   * modes. When exceeded, `ctx.signal` is aborted; in `blocking` mode the
   * timeout degrades to a warning, while in `required` mode it fails the
   * command.
   */
  timeoutMs?: number;
  /** Optional local cache/throttle config so verified tasks skip I/O on subsequent boots. */
  cache?: StartupTaskCacheConfig;
  /**
   * Optional predicate evaluated before cache/throttle checks. Returning false
   * skips the task without touching its cache entry.
   */
  enabled?: (ctx: StartupTaskContext) => boolean | Promise<boolean>;
  /** Task logic. */
  run: (ctx: StartupTaskContext) => Promise<StartupTaskResult | void>;
}
