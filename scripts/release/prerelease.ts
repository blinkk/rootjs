/**
 * Prepares a prerelease (e.g. `5.0.0-alpha.4`) of all synced packages.
 *
 * The next version is derived from npm, the source of truth for what has been
 * published. Given the base version in the synced packages' `package.json`
 * files (e.g. `5.0.0-alpha.0` or `5.0.0`), the script finds the highest
 * published `<base>-<preid>.N` across all synced packages and uses
 * `max(N + 1, minNumber)` (where `minNumber` comes from `package.json` when
 * the prerelease tag matches, or `0` otherwise).
 *
 * Usage:
 *   node scripts/release/prerelease.ts              # Infers preid from package.json.
 *   node scripts/release/prerelease.ts alpha        # Uses explicit preid.
 *   node scripts/release/prerelease.ts beta --dry-run
 *
 * When run in GitHub Actions, `version`, `preid`, and `filters` are written to
 * `$GITHUB_OUTPUT`.
 */

import {
  getCurrentSyncedVersion,
  getPublishedVersions,
  getSyncedPackages,
  parseVersion,
  readReleaseConfig,
  updateSyncedPackageVersions,
  writeGitHubOutput,
} from './config.ts';

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Computes the next prerelease version from current version and npm history. */
export function computeNextPrereleaseVersion(
  currentVersion: string,
  publishedVersionsByPackage: Map<string, string[]>,
  explicitPreid?: string
): {version: string; preid: string; baseVersion: string} {
  const parsed = parseVersion(currentVersion);
  const baseVersion = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  const preid = explicitPreid || parsed.preid;

  if (!preid || !/^[a-z]+$/.test(preid)) {
    throw new Error(
      'Prerelease identifier required: either set package.json to ' +
        'X.Y.Z-<preid>.0 or pass <preid> (e.g. alpha, beta, rc).'
    );
  }

  const minNumber =
    (!explicitPreid || explicitPreid === parsed.preid) &&
    parsed.prenum !== undefined
      ? parsed.prenum
      : 0;

  const prereleaseRegExp = new RegExp(
    `^${escapeRegExp(baseVersion)}-${escapeRegExp(preid)}\\.(\\d+)$`
  );

  let maxPublished = -1;
  for (const [name, versions] of publishedVersionsByPackage) {
    if (versions.includes(baseVersion)) {
      throw new Error(
        `${name}@${baseVersion} is already published; bump the version on ` +
          'main (e.g. `pnpm release:version -- --set <next>-alpha.0`) before ' +
          'publishing a prerelease.'
      );
    }
    for (const version of versions) {
      const match = version.match(prereleaseRegExp);
      if (match) {
        maxPublished = Math.max(maxPublished, Number(match[1]));
      }
    }
  }

  const nextNumber = Math.max(maxPublished + 1, minNumber);
  return {
    version: `${baseVersion}-${preid}.${nextNumber}`,
    preid,
    baseVersion,
  };
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const dryRun = rawArgs.includes('--dry-run');
  const positional = rawArgs.filter((arg) => !arg.startsWith('--'));
  const explicitPreid = positional[0];

  if (explicitPreid && !/^[a-z]+$/.test(explicitPreid)) {
    console.error(
      'Usage: node scripts/release/prerelease.ts [preid] [--dry-run]'
    );
    process.exit(1);
  }

  const config = await readReleaseConfig();
  const packages = await getSyncedPackages(config.packages);
  const currentVersion = getCurrentSyncedVersion(packages);

  const publishedByPackage = new Map<string, string[]>();
  await Promise.all(
    config.packages.map(async (name) => {
      const versions = await getPublishedVersions(name);
      publishedByPackage.set(name, versions);
    })
  );

  const {version, preid} = computeNextPrereleaseVersion(
    currentVersion,
    publishedByPackage,
    explicitPreid
  );
  console.log(`Next ${preid} version: ${version}`);

  await updateSyncedPackageVersions(packages, version, {dryRun});

  const filters = config.packages.map((name) => `--filter=${name}`).join(' ');
  await writeGitHubOutput({version, preid, filters});
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
