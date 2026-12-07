/**
 * Runs package.json scripts from the current package in parallel, prefixing
 * each line of output with the script's name.
 *
 * If any script fails, the rest are stopped and this process exits with the
 * failing script's exit code. With `--kill-others`, the rest are also stopped
 * when a script exits successfully, which is what long-running watchers want.
 *
 * Usage:
 *   node ../../scripts/run-parallel.ts build:core build:ui
 *   node ../../scripts/run-parallel.ts --kill-others dev:core dev:ui
 */

import {spawn, type ChildProcess} from 'node:child_process';
import {constants} from 'node:os';
import readline from 'node:readline';
import {parseArgs, styleText} from 'node:util';

const COLORS = ['cyan', 'magenta', 'green', 'yellow', 'blue'] as const;

const {values, positionals: scripts} = parseArgs({
  allowPositionals: true,
  options: {'kill-others': {type: 'boolean', default: false}},
});
if (scripts.length === 0) {
  console.error('usage: run-parallel.ts [--kill-others] <script>...');
  process.exit(1);
}

const children: ChildProcess[] = [];
let running = scripts.length;
let exiting = false;

scripts.forEach((script, i) => {
  const prefix = styleText(COLORS[i % COLORS.length], `[${script}]`);
  // Each child runs in its own process group so that its whole process tree
  // (pnpm, esbuild, etc.) can be stopped at once. Stdin is an open pipe since
  // esbuild's watch mode stops when stdin closes.
  const child = spawn('pnpm', ['run', script], {
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      // Output is piped, so tell children whether the terminal supports color.
      FORCE_COLOR:
        process.env.FORCE_COLOR ?? (process.stdout.isTTY ? '1' : '0'),
    },
  });
  readline
    .createInterface({input: child.stdout})
    .on('line', (line) => console.log(`${prefix} ${line}`));
  readline
    .createInterface({input: child.stderr})
    .on('line', (line) => console.error(`${prefix} ${line}`));
  child.on('error', (err) => {
    console.error(`${prefix} failed to start: ${err.message}`);
    shutdown(1);
  });
  child.on('close', (code, signal) => {
    running -= 1;
    if (exiting) {
      return;
    }
    const status = exitCode(code, signal);
    if (status !== 0) {
      console.error(`${prefix} exited with code ${status}`);
      shutdown(status);
    } else if (values['kill-others'] || running === 0) {
      shutdown(0);
    }
  });
  children.push(child);
});

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => shutdown(exitCode(null, signal)));
}
process.on('exit', () => killChildren());

/** Stops all children and exits with the given code. */
function shutdown(code: number) {
  if (exiting) {
    return;
  }
  exiting = true;
  killChildren();
  process.exit(code);
}

/** Kills each child's entire process group. */
function killChildren() {
  for (const child of children) {
    if (!child.pid) {
      continue;
    }
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // The process group has already exited.
    }
  }
}

/** Converts a child's exit info into a shell-style exit code. */
function exitCode(code: number | null, signal: NodeJS.Signals | null) {
  return code ?? 128 + (signal ? constants.signals[signal] : 0);
}
