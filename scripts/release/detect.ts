/**
 * Determines what release action CI should take on a push to `main`:
 *
 * - `prerelease`: package versions have a prerelease suffix (e.g. `5.0.0-alpha.0`),
 *   no stable `version` override is set in `.changelog/release.json`, and at least
 *   one synced package directory changed in the push.
 * - `prerelease-skip`: in prerelease mode, but the push did not touch any
 *   synced package directory.
 * - `version`: pending `.changelog/*.md` entries exist (or `.changelog/release.json`
 *   specifies an explicit target `version`, e.g. to graduate from prerelease).
 * - `publish`: no pending entries, and the current synced version is not yet
 *   published on npm.
 * - `noop`: nothing to version or publish.
 *
 * Usage:
 *   node scripts/release/detect.ts [--before <sha>] [--after <sha>]
 */

import {execFileSync} from 'node:child_process';
import {readChangeEntries} from './changelog.ts';
import {
  ROOT_DIR,
  checkPublishStatus,
  getCurrentSyncedVersion,
  getSyncedPackages,
  parseVersion,
  readReleaseConfig,
  writeGitHubOutput,
} from './config.ts';
import type {ReleaseConfig} from './config.ts';

/** Release action determined for a CI push event. */
export type ReleaseMode =
  'prerelease' | 'prerelease-skip' | 'version' | 'publish' | 'noop';

/** Inputs for resolving the release mode. */
export interface DetectInput {
  /** Parsed `.changelog/release.json`. */
  config: ReleaseConfig;
  /** Current synced version from the core packages' `package.json` files. */
  currentVersion: string;
  /** Number of pending `.changelog/*.md` files. */
  pendingEntryCount: number;
  /** Whether the push modified files inside any synced package directory. */
  syncedPackagesChanged: boolean;
  /** Checks whether `currentVersion` is already published on npm. */
  isCurrentVersionPublished: () => Promise<boolean>;
}

/** Resolved release mode and metadata. */
export interface DetectResult {
  /** Action CI should perform. */
  mode: ReleaseMode;
  /** Current synced version. */
  version: string;
  /** Prerelease tag when in prerelease mode (e.g. `alpha`, `beta`). */
  preid: string;
}

const ZERO_SHA = /^0+$/;

/** Resolves the release mode for a push event. */
export async function resolveReleaseMode(
  input: DetectInput
): Promise<DetectResult> {
  const {config, currentVersion, pendingEntryCount, syncedPackagesChanged} =
    input;
  const parsed = parseVersion(currentVersion);

  // Explicit `version` in `.changelog/release.json` always opens/updates a
  // stable Release PR (including graduating from a prerelease).
  if (config.version) {
    return {mode: 'version', version: currentVersion, preid: ''};
  }

  // Prerelease mode: package versions carry a `-alpha.N` / `-beta.N` suffix.
  if (parsed.preid) {
    return {
      mode: syncedPackagesChanged ? 'prerelease' : 'prerelease-skip',
      version: currentVersion,
      preid: parsed.preid,
    };
  }

  // Stable mode: pending `.changelog/*.md` entries -> open/update Release PR.
  if (pendingEntryCount > 0) {
    return {mode: 'version', version: currentVersion, preid: ''};
  }

  // No pending entries: publish if the current version isn't on npm yet.
  const published = await input.isCurrentVersionPublished();
  return {
    mode: published ? 'noop' : 'publish',
    version: currentVersion,
    preid: '',
  };
}

/** Returns true if any file in `changedFiles` lives under a synced package dir. */
export function hasSyncedPackageChanges(
  changedFiles: string[],
  syncedRelativeDirs: string[]
): boolean {
  const prefixes = syncedRelativeDirs.map((dir) =>
    dir.endsWith('/') ? dir : `${dir}/`
  );
  return changedFiles.some((file) => {
    const normalized = file.replace(/\\/g, '/');
    return prefixes.some((prefix) => normalized.startsWith(prefix));
  });
}

/** Computes changed file paths between `before` and `after` git revisions. */
function getChangedFiles(before?: string, after = 'HEAD'): string[] | null {
  const base = !before || ZERO_SHA.test(before) ? `${after}~1` : before;
  try {
    const output = execFileSync('git', ['diff', '--name-only', base, after], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    // If history is unavailable (e.g. initial commit), treat as changed.
    return null;
  }
}

/** Parses `--before` and `--after` flags from CLI arguments. */
function parseArgs(argv: string[]): {before?: string; after?: string} {
  let before: string | undefined;
  let after: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--before' && argv[i + 1]) {
      before = argv[++i];
    } else if (argv[i] === '--after' && argv[i + 1]) {
      after = argv[++i];
    }
  }
  return {before, after};
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = await readReleaseConfig();
  const packages = await getSyncedPackages(config.packages);
  const currentVersion = getCurrentSyncedVersion(packages);
  const entries = await readChangeEntries();

  const parsed = parseVersion(currentVersion);
  let syncedPackagesChanged = false;
  if (parsed.preid && !config.version) {
    const changedFiles = getChangedFiles(args.before, args.after ?? 'HEAD');
    syncedPackagesChanged =
      changedFiles === null
        ? true
        : hasSyncedPackageChanges(
            changedFiles,
            packages.map((pkg) => pkg.relativeDir)
          );
  }

  const result = await resolveReleaseMode({
    config,
    currentVersion,
    pendingEntryCount: entries.length,
    syncedPackagesChanged,
    isCurrentVersionPublished: async () => {
      const status = await checkPublishStatus(config.packages, currentVersion);
      return status.allPublished;
    },
  });

  console.log(
    `Release detect: mode=${result.mode} version=${result.version}` +
      (result.preid ? ` preid=${result.preid}` : '') +
      ` pending_changes=${entries.length}`
  );

  await writeGitHubOutput({
    mode: result.mode,
    version: result.version,
    preid: result.preid,
  });
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
