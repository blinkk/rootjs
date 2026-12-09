import {afterEach, assert, beforeEach, test, vi} from 'vitest';

// In-memory replacement for the on-disk state files.
const {store} = vi.hoisted(() => ({store: new Map<string, string>()}));

vi.mock('../../utils/fsutils.js', () => ({
  fileExists: async (filepath: string) => store.has(filepath),
  loadJson: async (filepath: string) => JSON.parse(store.get(filepath) || '{}'),
  writeJson: async (filepath: string, data: unknown) => {
    store.set(filepath, JSON.stringify(data));
  },
}));

import type {RootConfig} from '../../core/config.js';
import type {StartupTask} from '../../core/startup.js';
import {startup} from '../startup.js';
import {writeStartupProjectCache} from './startup-cache.js';
import {resolveStartupMode, runStartupTasks} from './startup-tasks.js';

beforeEach(() => {
  store.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function loggedUpdateNotice(log: ReturnType<typeof vi.spyOn>): boolean {
  return log.mock.calls.some((args) =>
    String(args[0]).includes('Update available')
  );
}

test('version check notifies once, then throttles for a day', async () => {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({version: '99.0.0'}),
  }));
  vi.stubGlobal('fetch', fetchMock);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});

  const first = await runStartupTasks({
    command: 'dev',
    phase: 'preConfig',
    rootDir: '/tmp/project',
    version: '1.0.0',
  });
  await first.background;
  assert.equal(fetchMock.mock.calls.length, 1);
  assert.isTrue(loggedUpdateNotice(log));

  // A second run within the throttle window skips the task entirely (no fetch).
  log.mockClear();
  const second = await runStartupTasks({
    command: 'dev',
    phase: 'preConfig',
    rootDir: '/tmp/project',
    version: '1.0.0',
  });
  await second.background;
  assert.equal(fetchMock.mock.calls.length, 1);
  assert.isFalse(loggedUpdateNotice(log));
});

test('version check can be disabled via env var', async () => {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    json: async () => ({version: '99.0.0'}),
  }));
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('ROOT_DISABLE_VERSION_CHECK', '1');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});

  const outcome = await runStartupTasks({
    command: 'dev',
    phase: 'preConfig',
    rootDir: '/tmp/project',
    version: '1.0.0',
  });
  await outcome.background;
  assert.equal(fetchMock.mock.calls.length, 0);
  assert.isFalse(loggedUpdateNotice(log));
});

test('a failing background task never throws and is still throttled', async () => {
  const fetchMock = vi.fn(async () => {
    throw new Error('network down');
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'log').mockImplementation(() => {});

  const first = await runStartupTasks({
    command: 'dev',
    phase: 'preConfig',
    rootDir: '/tmp/project',
    version: '1.0.0',
  });
  await first.background;
  // The attempt is recorded even on failure, so the next run is throttled.
  const second = await runStartupTasks({
    command: 'dev',
    phase: 'preConfig',
    rootDir: '/tmp/project',
    version: '1.0.0',
  });
  await second.background;
  assert.equal(fetchMock.mock.calls.length, 1);
});

test('default modes keep checks background on dev and off on build/start/preview, and tasks off unless opted in', () => {
  const passiveCheck: StartupTask = {
    id: 'test:check',
    kind: 'check',
    run: async () => ({status: 'ok'}),
  };
  const activeTask: StartupTask = {
    id: 'test:task',
    kind: 'task',
    run: async () => ({status: 'ok'}),
  };

  assert.equal(resolveStartupMode(passiveCheck, 'dev'), 'background');
  assert.equal(resolveStartupMode(passiveCheck, 'build'), 'off');
  assert.equal(resolveStartupMode(passiveCheck, 'preview'), 'off');
  assert.equal(resolveStartupMode(passiveCheck, 'start'), 'off');
  assert.equal(resolveStartupMode(passiveCheck, 'startup'), 'blocking');

  assert.equal(resolveStartupMode(activeTask, 'dev'), 'off');
  assert.equal(resolveStartupMode(activeTask, 'build'), 'off');
  assert.equal(resolveStartupMode(activeTask, 'preview'), 'off');
  assert.equal(resolveStartupMode(activeTask, 'start'), 'off');
  assert.equal(resolveStartupMode(activeTask, 'startup'), 'blocking');

  // Explicit `undefined` in `modes` falls back to the kind default.
  const undefinedModeCheck: StartupTask = {
    id: 'test:undef-check',
    kind: 'check',
    modes: {dev: undefined},
    run: async () => ({status: 'ok'}),
  };
  assert.equal(resolveStartupMode(undefinedModeCheck, 'dev'), 'background');
});

test('background tasks do not block startup, blocking degrades errors/timeouts to warn, required throws', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});

  let bgFinished = false;
  const slowBgTask: StartupTask = {
    id: 'test:slow-bg',
    kind: 'check',
    modes: {dev: 'background'},
    run: async () => {
      await new Promise((r) => setTimeout(r, 40));
      bgFinished = true;
      return {status: 'ok'};
    },
  };
  let abortedOnTimeout = false;
  const timeoutBlockingTask: StartupTask = {
    id: 'test:timeout-blocking',
    kind: 'task',
    modes: {dev: 'blocking'},
    timeoutMs: 15,
    run: async (ctx) => {
      ctx.signal?.addEventListener('abort', () => {
        abortedOnTimeout = true;
      });
      await new Promise((r) => setTimeout(r, 200));
      return {status: 'ok'};
    },
  };

  const devOutcome = await runStartupTasks({
    command: 'dev',
    phase: 'startup',
    rootDir: '/tmp/project',
    tasks: [slowBgTask, timeoutBlockingTask],
  });
  // Returned before the background task finished, while blocking task timed out,
  // aborted its signal, and degraded to a warning without throwing.
  assert.isFalse(bgFinished);
  assert.isTrue(abortedOnTimeout);
  assert.equal(devOutcome.reports.length, 1);
  assert.equal(devOutcome.reports[0].result.status, 'warn');
  assert.include(devOutcome.reports[0].result.message || '', 'timed out');
  await devOutcome.background;
  assert.isTrue(bgFinished);

  // Required tasks abort on `status: 'error'` and on thrown errors.
  const requiredErrorTask: StartupTask = {
    id: 'test:req-error',
    kind: 'task',
    modes: {build: 'required'},
    run: async () => ({
      status: 'error',
      message: 'incompatible db',
      fixCommand: 'npx root-cms migrate',
    }),
  };
  let caught: Error | null = null;
  try {
    await runStartupTasks({
      command: 'build',
      phase: 'startup',
      rootDir: '/tmp/project',
      tasks: [requiredErrorTask],
    });
  } catch (err) {
    caught = err as Error;
  }
  assert.isNotNull(caught);
  assert.include(caught!.message, 'incompatible db');
  assert.include(caught!.message, 'npx root-cms migrate');
});

test('versionKey project cache skips only after ok/changed and invalidates when version bumps', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});

  let version = 'v1';
  let status: 'warn' | 'ok' = 'warn';
  const runSpy = vi.fn(async () => ({status, message: 'checked'}));
  const task: StartupTask = {
    id: 'root-cms:security-rules',
    kind: 'check',
    modes: {dev: 'blocking'},
    cache: {
      scope: 'project',
      versionKey: () => version,
    },
    run: runSpy,
  };

  // Warning does not populate versionKey cache.
  await runStartupTasks({
    command: 'dev',
    phase: 'startup',
    rootDir: '/tmp/project',
    tasks: [task],
  });
  assert.equal(runSpy.mock.calls.length, 1);

  // Next run executes again; returning 'ok' caches 'v1'.
  status = 'ok';
  await runStartupTasks({
    command: 'dev',
    phase: 'startup',
    rootDir: '/tmp/project',
    tasks: [task],
  });
  assert.equal(runSpy.mock.calls.length, 2);

  // Subsequent run for 'v1' hits cache.
  const cached = await runStartupTasks({
    command: 'dev',
    phase: 'startup',
    rootDir: '/tmp/project',
    tasks: [task],
  });
  assert.equal(runSpy.mock.calls.length, 2);
  assert.isTrue(cached.reports[0].cached);

  // Bumping versionKey invalidates cache immediately.
  version = 'v2';
  await runStartupTasks({
    command: 'dev',
    phase: 'startup',
    rootDir: '/tmp/project',
    tasks: [task],
  });
  assert.equal(runSpy.mock.calls.length, 3);

  // External CLI helper can pre-stamp 'v3' to skip the next startup check.
  version = 'v3';
  await writeStartupProjectCache('/tmp/project', 'root-cms:security-rules', {
    versionKey: 'v3',
  });
  await runStartupTasks({
    command: 'dev',
    phase: 'startup',
    rootDir: '/tmp/project',
    tasks: [task],
  });
  assert.equal(runSpy.mock.calls.length, 3);

  // A passing dry-run for a read-only `check` also stamps its cache.
  version = 'v4';
  await runStartupTasks({
    command: 'startup',
    phase: 'startup',
    rootDir: '/tmp/project',
    dryRun: true,
    tasks: [task],
  });
  assert.equal(runSpy.mock.calls.length, 4);
  const afterDryRun = await runStartupTasks({
    command: 'dev',
    phase: 'startup',
    rootDir: '/tmp/project',
    tasks: [task],
  });
  assert.equal(runSpy.mock.calls.length, 4);
  assert.isTrue(afterDryRun.reports[0].cached);
});

test('ROOT_SKIP_STARTUP skips non-required tasks by flag or id, and collects plugin tasks by phase', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});

  const ran: string[] = [];
  const rootConfig = {
    rootDir: '/tmp/project',
    plugins: [
      {
        name: 'test-plugin',
        startupTasks: [
          {
            id: 'plugin:optional',
            kind: 'check',
            phase: 'startup',
            modes: {build: 'blocking'},
            run: async () => {
              ran.push('plugin:optional');
            },
          },
          {
            id: 'plugin:required',
            kind: 'task',
            phase: 'startup',
            modes: {build: 'required'},
            run: async () => {
              ran.push('plugin:required');
            },
          },
          {
            id: 'plugin:prerender',
            kind: 'task',
            phase: 'preRender',
            modes: {build: 'required'},
            run: async () => {
              ran.push('plugin:prerender');
            },
          },
        ],
      },
    ],
  } as unknown as RootConfig;

  vi.stubEnv('ROOT_SKIP_STARTUP', '1');
  await runStartupTasks({
    command: 'build',
    phase: 'startup',
    rootDir: '/tmp/project',
    rootConfig,
  });
  assert.deepEqual(ran, ['plugin:required']);

  await runStartupTasks({
    command: 'build',
    phase: 'preRender',
    rootDir: '/tmp/project',
    rootConfig,
  });
  assert.deepEqual(ran, ['plugin:required', 'plugin:prerender']);
});

test('startup CLI exits 0 on warn by default, exits 1 with --strict, and emits valid JSON with --json', async () => {
  const prevExitCode = process.exitCode;
  try {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({version: '99.0.0'}),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.join(' '));
    });

    // Explicit `root startup` ignores `ROOT_SKIP_STARTUP=1`.
    vi.stubEnv('ROOT_SKIP_STARTUP', '1');
    process.exitCode = 0;
    await startup('/tmp/project', {
      only: 'root:check-version',
      version: '1.0.0',
      json: true,
    });
    assert.equal(process.exitCode, 0);
    const parsed = JSON.parse(logs.join('\n'));
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.tasks.length, 1);
    assert.equal(parsed.tasks[0].id, 'root:check-version');
    assert.equal(parsed.tasks[0].result.status, 'warn');

    // With --strict, warnings set a non-zero exit code.
    logs.length = 0;
    process.exitCode = 0;
    await startup('/tmp/project', {
      only: 'root:check-version',
      version: '1.0.0',
      strict: true,
      force: true,
      json: true,
    });
    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = prevExitCode;
  }
});
