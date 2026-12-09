import os from 'node:os';
import path from 'node:path';

import {fileExists, loadJson, writeJson} from '../../utils/fsutils.js';

/** Persisted cache metadata for a single startup task. */
export interface StartupCacheEntry {
  /** Timestamp (ms since epoch) of the last run attempt. */
  lastRun?: number;
  /** Version/fingerprint key that last completed successfully. */
  versionKey?: string;
}

/** On-disk JSON shape for startup task caches. */
export interface StartupCacheFile {
  /** Per-task cache entries keyed by task id. */
  tasks: Record<string, StartupCacheEntry>;
}

interface RawStartupCacheFile {
  tasks?: Record<string, StartupCacheEntry>;
  /** Legacy format from `@blinkk/root` <= 4.7.0 (`~/.root/startup-tasks.json`). */
  lastRun?: Record<string, number>;
}

/** Serializes concurrent read-modify-write updates per cache file path. */
const writeQueues = new Map<string, Promise<void>>();

/** Returns the path to the user-scoped startup task cache file. */
export function getUserStartupCachePath(): string {
  return path.join(os.homedir(), '.root', 'startup-tasks.json');
}

/** Returns the path to the project-scoped startup task cache file. */
export function getProjectStartupCachePath(rootDir: string): string {
  return path.join(
    rootDir,
    'node_modules',
    '.cache',
    'root',
    'startup-tasks.json'
  );
}

/** Resolves the cache file path for a given cache scope and project directory. */
export function getStartupCachePath(
  scope: 'user' | 'project',
  rootDir: string
): string {
  return scope === 'user'
    ? getUserStartupCachePath()
    : getProjectStartupCachePath(rootDir);
}

/** Reads a startup cache file, returning an empty cache on missing or corrupt files. */
export async function readStartupCache(
  scope: 'user' | 'project',
  rootDir: string
): Promise<StartupCacheFile> {
  const filePath = getStartupCachePath(scope, rootDir);
  return readCacheFile(filePath);
}

/**
 * Updates a single task's entry in the user or project startup cache. Writes
 * are serialized per file path and failures are swallowed so read-only
 * filesystems never break startup.
 */
export async function updateStartupCacheEntry(
  scope: 'user' | 'project',
  rootDir: string,
  taskId: string,
  patch: Partial<StartupCacheEntry>
): Promise<void> {
  const filePath = getStartupCachePath(scope, rootDir);
  const prev = writeQueues.get(filePath) || Promise.resolve();
  const next = prev
    .catch(() => {})
    .then(async () => {
      const cache = await readCacheFile(filePath);
      cache.tasks[taskId] = {
        ...cache.tasks[taskId],
        ...patch,
      };
      try {
        await writeJson(filePath, cache);
      } catch {
        // Ignore write failures (e.g. read-only home or container directory).
      }
    });
  writeQueues.set(filePath, next);
  await next;
  if (writeQueues.get(filePath) === next) {
    writeQueues.delete(filePath);
  }
}

/**
 * Stamps a task's entry in the project startup cache
 * (`<rootDir>/node_modules/.cache/root/startup-tasks.json`). Useful for
 * remediation CLIs (e.g. `update-firebase-security-rules`) so subsequent boots
 * immediately recognize the project as up to date.
 */
export async function writeStartupProjectCache(
  rootDir: string,
  taskId: string,
  entry: StartupCacheEntry
): Promise<void> {
  await updateStartupCacheEntry('project', rootDir, taskId, entry);
}

async function readCacheFile(filePath: string): Promise<StartupCacheFile> {
  if (await fileExists(filePath)) {
    try {
      const raw = await loadJson<RawStartupCacheFile>(filePath);
      const tasks: Record<string, StartupCacheEntry> = {};
      if (raw?.lastRun && typeof raw.lastRun === 'object') {
        for (const [id, lastRun] of Object.entries(raw.lastRun)) {
          if (typeof lastRun === 'number') {
            tasks[id] = {lastRun};
          }
        }
      }
      if (raw?.tasks && typeof raw.tasks === 'object') {
        for (const [id, entry] of Object.entries(raw.tasks)) {
          if (entry && typeof entry === 'object') {
            tasks[id] = {...tasks[id], ...entry};
          }
        }
      }
      return {tasks};
    } catch {
      // Corrupt or unreadable cache file; start fresh.
    }
  }
  return {tasks: {}};
}
