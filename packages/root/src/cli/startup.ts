import path from 'node:path';

import {bold, dim, green, red, yellow} from 'kleur/colors';

import type {RootConfig} from '../core/config.js';
import {loadRootConfig} from '../node/load-config.js';
import {fileExists} from '../utils/fsutils.js';
import {
  runStartupTasks,
  type StartupTaskRunReport,
} from './startup/startup-tasks.js';

const BAR = dim('┃');

/** CLI options for `root startup`. */
export interface StartupCliOptions {
  /** Execute pending `kind: 'task'` items instead of dry-run inspection. */
  apply?: boolean;
  /** Also exit with code 1 when any check or task reports `warn`. */
  strict?: boolean;
  /** Comma-separated list of task ids to run. */
  only?: string;
  /** Bypass local throttle/version caches. */
  force?: boolean;
  /** Emit machine-readable JSON output. */
  json?: boolean;
  /** Global `-q, --quiet` flag. */
  quiet?: boolean;
  /** Currently installed version of `@blinkk/root`. */
  version?: string;
}

/**
 * Runs registered Root.js and plugin startup checks and tasks on demand.
 *
 * Defaults to passive/dry-run inspection (`dryRun: true`) so it is safe to run
 * anytime or in CI. Pass `--apply` to execute pending `kind: 'task'` items;
 * `kind: 'check'` items always remain strictly read-only.
 */
export async function startup(
  rootProjectDir?: string,
  options: StartupCliOptions = {}
): Promise<StartupTaskRunReport[]> {
  const rootDir = path.resolve(rootProjectDir || process.cwd());
  const dryRun = !options.apply;
  const quiet = Boolean(options.quiet || options.json);
  const force = Boolean(options.force);
  const only = options.only
    ? options.only
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
    : undefined;

  const allReports: StartupTaskRunReport[] = [];

  const preConfig = await runStartupTasks({
    command: 'startup',
    phase: 'preConfig',
    rootDir,
    version: options.version,
    quiet,
    dryRun,
    force,
    only,
    printResults: false,
  });
  allReports.push(...preConfig.reports);

  let rootConfig: RootConfig | undefined;
  const configPath = path.resolve(rootDir, 'root.config.ts');
  if (await fileExists(configPath)) {
    rootConfig = await loadRootConfig(rootDir, {command: 'startup'});
  }

  if (rootConfig) {
    const startupPhase = await runStartupTasks({
      command: 'startup',
      phase: 'startup',
      rootDir,
      rootConfig,
      version: options.version,
      quiet,
      dryRun,
      force,
      only,
      printResults: false,
    });
    allReports.push(...startupPhase.reports);

    const preRenderPhase = await runStartupTasks({
      command: 'startup',
      phase: 'preRender',
      rootDir,
      rootConfig,
      version: options.version,
      quiet,
      dryRun,
      force,
      only,
      printResults: false,
    });
    allReports.push(...preRenderPhase.reports);
  }

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          rootDir,
          dryRun,
          tasks: allReports,
        },
        null,
        2
      )
    );
  } else if (!options.quiet) {
    printStartupSummary(allReports, {dryRun, only});
  }

  const hasError = allReports.some((r) => r.result.status === 'error');
  const hasWarn = allReports.some((r) => r.result.status === 'warn');
  if (hasError || (options.strict && hasWarn)) {
    process.exitCode = 1;
  }

  return allReports;
}

function printStartupSummary(
  reports: StartupTaskRunReport[],
  opts: {dryRun: boolean; only?: string[]}
) {
  if (reports.length === 0) {
    if (opts.only && opts.only.length > 0) {
      console.log(
        `${BAR} ${yellow('⚠')} no startup tasks matched: ${opts.only.join(', ')}`
      );
    } else {
      console.log(`${BAR} ${dim('no startup tasks registered')}`);
    }
    return;
  }

  const maxIdLen = Math.max(...reports.map((r) => r.id.length));
  let hasPendingMutatingTask = false;

  for (const report of reports) {
    const {status, message, details, fixCommand} = report.result;
    if (opts.dryRun && report.kind === 'task' && status === 'warn') {
      hasPendingMutatingTask = true;
    }

    const icon = formatStatusIcon(status);
    const idLabel = report.id.padEnd(maxIdLen);
    const suffix = report.cached
      ? dim('cached')
      : message
        ? formatStatusMessage(status, message)
        : dim(status);
    console.log(`${BAR} ${icon} ${bold(idLabel)}  ${suffix}`);

    if (details) {
      for (const detail of details) {
        console.log(`${BAR}     ${dim(detail)}`);
      }
    }
    if (fixCommand) {
      console.log(`${BAR}     ${dim(`Run \`${fixCommand}\`.`)}`);
    }
  }

  if (hasPendingMutatingTask) {
    console.log();
    console.log(
      `${BAR} ${dim('Run `root startup --apply` to apply pending tasks.')}`
    );
  }
  console.log();
}

function formatStatusIcon(status: StartupTaskRunReport['result']['status']) {
  switch (status) {
    case 'ok':
    case 'changed':
      return green('✓');
    case 'warn':
      return yellow('⚠');
    case 'error':
      return red('×');
    case 'skipped':
    default:
      return dim('–');
  }
}

function formatStatusMessage(
  status: StartupTaskRunReport['result']['status'],
  message: string
) {
  switch (status) {
    case 'ok':
      return dim(message);
    case 'changed':
      return green(message);
    case 'warn':
      return yellow(message);
    case 'error':
      return red(message);
    case 'skipped':
    default:
      return dim(message);
  }
}
