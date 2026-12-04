/**
 * Prepares a release by computing the next synced version, updating all synced
 * `package.json` files (and internal `peerDependencies`), prepending rendered
 * notes to root `CHANGELOG.md`, removing consumed `.changelog/*.md` files, and
 * resetting `.changelog/release.json`.
 *
 * Also supports `--set <version>` to directly synchronize all core packages to
 * a specific version (e.g. `5.0.0-alpha.0` to enter alpha) without modifying
 * `CHANGELOG.md` or `.changelog/*.md`.
 *
 * Usage:
 *   node scripts/release/version.ts
 *   node scripts/release/version.ts --bump minor
 *   node scripts/release/version.ts --set 5.0.0-alpha.0
 *   node scripts/release/version.ts --dry-run
 *   node scripts/release/version.ts --notes-out /tmp/pr-body.md
 */

import {readFile, unlink, writeFile} from 'node:fs/promises';
import {
  insertChangelogSection,
  readChangeEntries,
  renderChangelogSection,
  renderReleaseNotes,
} from './changelog.ts';
import type {ChangeEntry} from './changelog.ts';
import {
  CHANGELOG_PATH,
  bumpVersion,
  checkPublishStatus,
  getCurrentSyncedVersion,
  getSyncedPackages,
  isBumpType,
  isPrerelease,
  maxBump,
  parseVersion,
  readReleaseConfig,
  updateSyncedPackageVersions,
  writeGitHubOutput,
  writeReleaseConfig,
} from './config.ts';
import type {BumpType, ReleaseConfig} from './config.ts';

/** Options for computing the target release version. */
export interface ComputeVersionInput {
  /** Parsed `.changelog/release.json`. */
  config: ReleaseConfig;
  /** Current synced version across packages. */
  currentVersion: string;
  /** Pending `.changelog/*.md` entries. */
  entries: ChangeEntry[];
  /** Optional CLI `--bump` override. */
  cliBump?: BumpType;
  /** Whether `currentVersion` is already published on npm. */
  currentVersionPublished: boolean;
}

/** Computes the next stable target version for a release. */
export function computeTargetVersion(input: ComputeVersionInput): string {
  const {config, currentVersion, entries, cliBump, currentVersionPublished} =
    input;

  if (config.version) {
    parseVersion(config.version);
    return config.version;
  }

  // Graduating from a prerelease (e.g. `5.0.0-beta.0` -> `5.0.0`).
  if (isPrerelease(currentVersion)) {
    return bumpVersion(currentVersion, 'patch');
  }

  const effectiveBump = maxBump([
    config.bump,
    ...entries.map((entry) => entry.bump),
    cliBump,
  ]);

  // If the current version on main has not been published yet (e.g. a commit
  // landed before publish ran), avoid skipping it unless explicitly bumped.
  if (!currentVersionPublished && !cliBump && effectiveBump === 'patch') {
    return currentVersion;
  }

  return bumpVersion(currentVersion, effectiveBump);
}

/** Formats the Release PR body for GitHub. */
export function renderReleasePrBody(
  version: string,
  packages: string[],
  entries: ChangeEntry[]
): string {
  const notes = renderReleaseNotes(entries);
  const pkgList = packages.map((pkg) => `- \`${pkg}@${version}\``).join('\n');
  return [
    `This PR prepares **v${version}** for release. Merging it will publish the packages below to npm and tag \`v${version}\`.`,
    '',
    '### Packages',
    '',
    pkgList,
    '',
    '### Changelog',
    '',
    notes,
    '',
    '---',
    '_Need a `minor` or `major` bump instead of `patch`? Set `"bump": "minor"` (or `"major"`) in `.changelog/release.json` or in a `.changelog/*.md` file on `main`._',
    '',
  ].join('\n');
}

interface CliArgs {
  setVersion?: string;
  cliBump?: BumpType;
  dryRun: boolean;
  notesOut?: string;
  date?: string;
  offline: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {dryRun: false, offline: false};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--set' && argv[i + 1]) {
      args.setVersion = argv[++i];
    } else if (token === '--bump' && argv[i + 1]) {
      const value = argv[++i];
      if (!isBumpType(value)) {
        throw new Error(
          `Invalid --bump value "${value}". Expected "patch", "minor", or "major".`
        );
      }
      args.cliBump = value;
    } else if (token === '--notes-out' && argv[i + 1]) {
      args.notesOut = argv[++i];
    } else if (token === '--date' && argv[i + 1]) {
      args.date = argv[++i];
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--offline') {
      args.offline = true;
    } else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: node scripts/release/version.ts [options]',
          '',
          'Options:',
          '  --set <version>     Directly set all synced packages to <version> (e.g. 5.0.0-alpha.0)',
          '  --bump <level>      Override bump level (patch | minor | major)',
          '  --notes-out <path>  Write rendered Release PR body to <path>',
          '  --date <YYYY-MM-DD> Override changelog date',
          '  --offline           Skip npm registry check (assume current version is published)',
          '  --dry-run           Show planned changes without modifying files',
        ].join('\n')
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument "${token}". Use --help for usage.`);
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = await readReleaseConfig();
  const packages = await getSyncedPackages(config.packages);

  // Direct version sync mode (e.g. entering `5.0.0-alpha.0` or `5.0.0-beta.0`).
  if (args.setVersion) {
    parseVersion(args.setVersion);
    console.log(`Setting synced packages to ${args.setVersion}...`);
    await updateSyncedPackageVersions(packages, args.setVersion, {
      dryRun: args.dryRun,
    });
    await writeGitHubOutput({version: args.setVersion, changed: 'true'});
    return;
  }

  const currentVersion = getCurrentSyncedVersion(packages);
  const entries = await readChangeEntries();

  if (entries.length === 0 && !config.version && !args.cliBump) {
    console.log('No pending changelog entries found in .changelog/.');
    await writeGitHubOutput({version: currentVersion, changed: 'false'});
    return;
  }

  let currentVersionPublished = true;
  if (!args.offline && !config.version && !isPrerelease(currentVersion)) {
    const status = await checkPublishStatus(config.packages, currentVersion);
    currentVersionPublished = status.allPublished;
  }

  const targetVersion = computeTargetVersion({
    config,
    currentVersion,
    entries,
    cliBump: args.cliBump,
    currentVersionPublished,
  });

  console.log(
    `Preparing release v${targetVersion} (from v${currentVersion}, ${entries.length} changelog ${entries.length === 1 ? 'entry' : 'entries'}).`
  );

  const section = renderChangelogSection(targetVersion, entries, args.date);
  const prBody = renderReleasePrBody(targetVersion, config.packages, entries);

  if (args.dryRun) {
    console.log('\n--- CHANGELOG.md addition ---\n');
    console.log(section);
    console.log('\n--- Consumed files ---');
    for (const entry of entries) {
      console.log(`  .changelog/${entry.file}`);
    }
    await writeGitHubOutput({version: targetVersion, changed: 'true'});
    return;
  }

  await updateSyncedPackageVersions(packages, targetVersion);

  const existingChangelog = await readFile(CHANGELOG_PATH, 'utf8');
  const updatedChangelog = insertChangelogSection(existingChangelog, section);
  await writeFile(CHANGELOG_PATH, updatedChangelog);
  console.log('Updated CHANGELOG.md');

  for (const entry of entries) {
    await unlink(entry.filePath);
    console.log(`Removed .changelog/${entry.file}`);
  }

  // Reset one-shot bump/version overrides in `.changelog/release.json`.
  if (config.bump !== 'patch' || config.version !== undefined) {
    await writeReleaseConfig({packages: config.packages, bump: 'patch'});
    console.log('Reset .changelog/release.json');
  }

  if (args.notesOut) {
    await writeFile(args.notesOut, prBody);
  }

  await writeGitHubOutput({version: targetVersion, changed: 'true'});
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
