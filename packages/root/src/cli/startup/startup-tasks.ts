import {dim, green, red, yellow} from 'kleur/colors';
import type {ViteDevServer} from 'vite';

import type {RootConfig} from '../../core/config.js';
import type {
  StartupCommand,
  StartupMode,
  StartupPhase,
  StartupTask,
  StartupTaskContext,
  StartupTaskResult,
} from '../../core/startup.js';
import {checkVersionTask} from './check-version.js';
import {
  readStartupCache,
  updateStartupCacheEntry,
  type StartupCacheEntry,
} from './startup-cache.js';
import {secretsSyncTask} from './sync-secrets.js';

const BAR = dim('┃');

/** Built-in `@blinkk/root` startup tasks. */
export const BUILTIN_STARTUP_TASKS: StartupTask[] = [
  secretsSyncTask,
  checkVersionTask,
];

/** Options for {@link runStartupTasks}. */
export interface RunStartupTasksOptions {
  /** CLI command currently executing. */
  command: StartupCommand;
  /**
   * Lifecycle phase to run. Omit to run all phases in order
   * (`preConfig`, `startup`, `preRender`).
   */
  phase?: StartupPhase;
  /** Absolute path to the root project directory. */
  rootDir: string;
  /** Resolved Root.js config (available in `startup` and `preRender` phases). */
  rootConfig?: RootConfig;
  /** Active Vite dev server (available in `dev` during `startup` / `preRender`). */
  viteServer?: ViteDevServer;
  /** Currently installed version of `@blinkk/root`. */
  version?: string;
  /** True when `-q, --quiet` is enabled. */
  quiet?: boolean;
  /** True for passive inspection without mutating state. */
  dryRun?: boolean;
  /** When true, bypass local throttle/version caches. */
  force?: boolean;
  /** Optional list of task ids to run (all other tasks are ignored). */
  only?: string[];
  /** Explicit task list override (primarily for testing). */
  tasks?: StartupTask[];
  /**
   * Whether to print formatted task results (`warn`, `error`, `changed`) to
   * stdout/stderr. Defaults to `true` for normal CLI commands and `false` when
   * `command === 'startup'`.
   */
  printResults?: boolean;
}

/** Report recorded for a single startup task execution. */
export interface StartupTaskRunReport {
  /** Task id. */
  id: string;
  /** Task description. */
  description?: string;
  /** Whether the task is a passive check or an active task. */
  kind: StartupTask['kind'];
  /** Lifecycle phase the task belongs to. */
  phase: StartupPhase;
  /** Resolved execution mode for this command. */
  mode: StartupMode;
  /** Structured outcome of running the task. */
  result: StartupTaskResult;
  /** Elapsed time in milliseconds. */
  durationMs: number;
  /** True when the task was skipped due to a local cache/throttle hit. */
  cached?: boolean;
}

/** Outcome returned by {@link runStartupTasks}. */
export interface StartupRunOutcome {
  /** Reports for foreground (`blocking` and `required`) tasks that completed. */
  reports: StartupTaskRunReport[];
  /**
   * Promise that resolves with reports for any `background` tasks launched by
   * this call. Normal commands can ignore this so startup is never delayed.
   */
  background: Promise<StartupTaskRunReport[]>;
}

/**
 * Collects built-in and plugin-registered startup tasks, deduplicating by task
 * id (first registration wins).
 */
export function collectStartupTasks(
  rootConfig?: RootConfig,
  explicitTasks?: StartupTask[]
): StartupTask[] {
  const raw = explicitTasks ?? [
    ...BUILTIN_STARTUP_TASKS,
    ...(rootConfig?.plugins || []).flatMap(
      (plugin) => plugin.startupTasks || []
    ),
  ];
  const seen = new Set<string>();
  const deduped: StartupTask[] = [];
  for (const task of raw) {
    if (seen.has(task.id)) {
      console.warn(
        `[root] duplicate startup task id "${task.id}"; ignoring subsequent registration.`
      );
      continue;
    }
    seen.add(task.id);
    deduped.push(task);
  }
  return deduped;
}

/**
 * Resolves the effective execution mode for a task under a given CLI command.
 */
export function resolveStartupMode(
  task: StartupTask,
  command: StartupCommand
): StartupMode {
  if (command === 'startup') {
    return 'blocking';
  }
  const configured = task.modes?.[command];
  if (configured !== undefined) {
    return configured;
  }
  if (task.kind === 'check') {
    return command === 'dev' ? 'background' : 'off';
  }
  return 'off';
}

/**
 * Runs startup tasks for the given CLI command and lifecycle phase.
 *
 * Foreground tasks (`blocking` and `required`) are awaited in order before the
 * returned promise resolves. `required` tasks abort the command on thrown
 * errors or `status: 'error'`, while `blocking` tasks degrade failures and
 * timeouts to warnings. `background` tasks are launched concurrently without
 * delaying startup; their completion promise is returned on `background`.
 */
export async function runStartupTasks(
  options: RunStartupTasksOptions
): Promise<StartupRunOutcome> {
  const {
    command,
    phase,
    rootDir,
    rootConfig,
    viteServer,
    version,
    quiet = false,
    dryRun = false,
    force = false,
    only,
    tasks: explicitTasks,
    printResults = command !== 'startup',
  } = options;

  const ctx: StartupTaskContext = {
    command,
    rootDir,
    rootConfig,
    viteServer,
    version,
    quiet,
    dryRun,
  };

  const onlySet = only && only.length > 0 ? new Set(only) : null;
  const allTasks = collectStartupTasks(rootConfig, explicitTasks);

  const foreground: Array<{
    task: StartupTask;
    phase: StartupPhase;
    mode: StartupMode;
  }> = [];
  const background: Array<{
    task: StartupTask;
    phase: StartupPhase;
    mode: StartupMode;
  }> = [];

  for (const task of allTasks) {
    const taskPhase: StartupPhase = task.phase ?? 'startup';
    if (phase && taskPhase !== phase) {
      continue;
    }
    if (onlySet && !onlySet.has(task.id)) {
      continue;
    }
    const mode = resolveStartupMode(task, command);
    if (mode === 'off') {
      continue;
    }
    // Explicit `root startup` invocations ignore `ROOT_SKIP_STARTUP`.
    if (command !== 'startup' && isSkippedByEnv(task.id, mode)) {
      continue;
    }
    if (mode === 'background') {
      background.push({task, phase: taskPhase, mode});
    } else {
      foreground.push({task, phase: taskPhase, mode});
    }
  }

  // Launch background tasks concurrently without blocking startup.
  const backgroundPromise: Promise<StartupTaskRunReport[]> =
    background.length === 0
      ? Promise.resolve([])
      : Promise.all(
          background.map((item) =>
            executeTask(item.task, item.phase, item.mode, ctx, {
              force,
              printResults,
            }).catch((): StartupTaskRunReport => ({
              id: item.task.id,
              description: item.task.description,
              kind: item.task.kind,
              phase: item.phase,
              mode: item.mode,
              result: {status: 'skipped'},
              durationMs: 0,
            }))
          )
        );

  // Run foreground tasks sequentially so output stays clean and required tasks
  // can fail fast before later work starts.
  const reports: StartupTaskRunReport[] = [];
  for (const item of foreground) {
    const report = await executeTask(item.task, item.phase, item.mode, ctx, {
      force,
      printResults,
    });
    if (report) {
      reports.push(report);
    }
  }

  return {reports, background: backgroundPromise};
}

async function executeTask(
  task: StartupTask,
  phase: StartupPhase,
  mode: StartupMode,
  ctx: StartupTaskContext,
  opts: {force: boolean; printResults: boolean}
): Promise<StartupTaskRunReport> {
  const startedAt = Date.now();

  // Evaluate `enabled` predicate before touching any cache.
  if (task.enabled) {
    let enabled: boolean;
    try {
      enabled = Boolean(await task.enabled(ctx));
    } catch (err) {
      if (mode === 'required') {
        throw err;
      }
      return {
        id: task.id,
        description: task.description,
        kind: task.kind,
        phase,
        mode,
        result: {status: 'skipped'},
        durationMs: Date.now() - startedAt,
      };
    }
    if (!enabled) {
      return {
        id: task.id,
        description: task.description,
        kind: task.kind,
        phase,
        mode,
        result: {status: 'skipped'},
        durationMs: Date.now() - startedAt,
      };
    }
  }

  // Check local throttle/version cache unless `--force` is set.
  let expectedVersionKey: string | null = null;
  if (task.cache) {
    if (task.cache.versionKey) {
      try {
        expectedVersionKey = task.cache.versionKey(ctx);
      } catch {
        expectedVersionKey = null;
      }
    }
    if (!opts.force) {
      const cache = await readStartupCache(task.cache.scope, ctx.rootDir);
      const entry = cache.tasks[task.id];
      if (isCacheHit(task, entry, expectedVersionKey, Date.now())) {
        return {
          id: task.id,
          description: task.description,
          kind: task.kind,
          phase,
          mode,
          result: {status: 'ok', message: 'cached'},
          durationMs: Date.now() - startedAt,
          cached: true,
        };
      }
    }
  }

  let result: StartupTaskResult;
  let threwError: unknown = null;
  let didThrow = false;

  try {
    const controller =
      task.timeoutMs && task.timeoutMs > 0 ? new AbortController() : undefined;
    const taskCtx: StartupTaskContext = controller
      ? {...ctx, signal: controller.signal}
      : ctx;
    const raw = await runWithOptionalTimeout(
      () => task.run(taskCtx),
      task.timeoutMs,
      controller
    );
    result = raw ?? {status: 'ok'};
  } catch (err) {
    didThrow = true;
    threwError = err;
    const msg = firstLine(err instanceof Error ? err.message : String(err));
    if (mode === 'required') {
      result = {status: 'error', message: msg};
    } else if (ctx.command === 'startup') {
      result = {status: 'error', message: msg};
    } else if (mode === 'blocking') {
      result = {status: 'warn', message: `${task.id} skipped (${msg})`};
    } else {
      // Background tasks swallow unexpected errors silently.
      result = {status: 'skipped'};
    }
  }

  // Persist throttle/version cache entry when applicable. Passive checks
  // (`kind: 'check'`) are read-only by contract, so a passing dry-run still
  // stamps their cache.
  if (
    task.cache &&
    (!ctx.dryRun || task.kind === 'check') &&
    !result.skipCache
  ) {
    const patch: Partial<StartupCacheEntry> = {};
    if (task.cache.ttlMs) {
      // Record the attempt regardless of outcome so a failing throttled task
      // (e.g. offline network) doesn't retry on every startup.
      patch.lastRun = Date.now();
    }
    if (
      expectedVersionKey !== null &&
      !didThrow &&
      (result.status === 'ok' || result.status === 'changed')
    ) {
      patch.versionKey = expectedVersionKey;
    }
    if (patch.lastRun !== undefined || patch.versionKey !== undefined) {
      await updateStartupCacheEntry(
        task.cache.scope,
        ctx.rootDir,
        task.id,
        patch
      );
    }
  }

  // Format output for normal commands (manual `root startup` formats its own
  // summary table).
  if (opts.printResults) {
    printStartupResult(task, mode, result, ctx.quiet);
  }

  // Required tasks abort the command on thrown errors or `status: 'error'`.
  if (mode === 'required') {
    if (didThrow) {
      throw threwError;
    }
    if (result.status === 'error') {
      throw new Error(formatRequiredError(task, result));
    }
  }

  return {
    id: task.id,
    description: task.description,
    kind: task.kind,
    phase,
    mode,
    result,
    durationMs: Date.now() - startedAt,
  };
}

function isCacheHit(
  task: StartupTask,
  entry: StartupCacheEntry | undefined,
  expectedVersionKey: string | null,
  now: number
): boolean {
  if (!task.cache || !entry) {
    return false;
  }
  if (task.cache.versionKey) {
    if (
      expectedVersionKey !== null &&
      entry.versionKey === expectedVersionKey
    ) {
      return true;
    }
    // Version key changed (or couldn't be computed); do not short-circuit.
    return false;
  }
  if (task.cache.ttlMs && entry.lastRun !== undefined) {
    return now - entry.lastRun < task.cache.ttlMs;
  }
  return false;
}

/**
 * Checks `ROOT_SKIP_STARTUP` to determine whether a non-required task should
 * be skipped. Supports `1`/`true`/`yes`/`*` to skip all non-required tasks, or
 * a comma-separated list of task ids.
 */
function isSkippedByEnv(taskId: string, mode: StartupMode): boolean {
  if (mode === 'required') {
    return false;
  }
  const raw = (process.env.ROOT_SKIP_STARTUP || '').trim();
  if (!raw) {
    return false;
  }
  const normalized = raw.toLowerCase();
  if (normalized === '0' || normalized === 'false') {
    return false;
  }
  if (
    normalized === '1' ||
    normalized === 'true' ||
    normalized === 'yes' ||
    normalized === '*'
  ) {
    return true;
  }
  const ids = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return ids.includes(taskId);
}

async function runWithOptionalTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs?: number,
  controller?: AbortController
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) {
    return fn();
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          const err = new Error(`timed out after ${timeoutMs}ms`);
          controller?.abort(err);
          reject(err);
        }, timeoutMs);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function printStartupResult(
  task: StartupTask,
  mode: StartupMode,
  result: StartupTaskResult,
  quiet: boolean
): void {
  if (result.status === 'ok' || result.status === 'skipped') {
    return;
  }
  // Always surface required errors even in `--quiet` mode.
  if (quiet && !(mode === 'required' && result.status === 'error')) {
    return;
  }

  const lines: string[] = [];
  const headline = result.message || task.id;
  if (result.status === 'changed') {
    lines.push(`${BAR} ${green(headline)}`);
  } else if (result.status === 'warn') {
    lines.push(`${BAR} ${yellow('⚠')} ${yellow(headline)}`);
  } else if (result.status === 'error') {
    lines.push(`${BAR} ${red('×')} ${red(headline)}`);
  }

  if (result.details) {
    for (const detail of result.details) {
      lines.push(`${BAR}   ${detail}`);
    }
  }
  if (result.fixCommand) {
    lines.push(`${BAR}   ${dim(`Run \`${result.fixCommand}\`.`)}`);
  }

  const output = `\n${lines.join('\n')}\n`;
  if (result.status === 'error') {
    console.error(output);
  } else {
    console.log(output);
  }
}

function formatRequiredError(
  task: StartupTask,
  result: StartupTaskResult
): string {
  const base = result.message
    ? `[${task.id}] ${result.message}`
    : `[${task.id}] startup task failed`;
  return result.fixCommand ? `${base} (run \`${result.fixCommand}\`)` : base;
}

function firstLine(text: string): string {
  return text.split(/\r?\n/)[0].trim();
}
