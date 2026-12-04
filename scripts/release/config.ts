/**
 * Shared release configuration, semver helpers, workspace package discovery,
 * and npm registry lookups used by the scripts in `scripts/release/`.
 */

import {appendFile, readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';

/** Root directory of the monorepo. */
export const ROOT_DIR = path.resolve(import.meta.dirname, '../..');

/** Directory holding pending changelog entries and `release.json`. */
export const CHANGELOG_DIR = path.join(ROOT_DIR, '.changelog');

/** Path to the release configuration file. */
export const RELEASE_CONFIG_PATH = path.join(CHANGELOG_DIR, 'release.json');

/** Path to the root changelog file. */
export const CHANGELOG_PATH = path.join(ROOT_DIR, 'CHANGELOG.md');

/** Base GitHub repository URL used for PR links in `CHANGELOG.md`. */
export const REPO_URL = 'https://github.com/blinkk/rootjs';

/** Supported semantic version bump levels. */
export type BumpType = 'patch' | 'minor' | 'major';

const BUMP_RANK: Record<BumpType, number> = {
  patch: 0,
  minor: 1,
  major: 2,
};

/** Schema for `.changelog/release.json`. */
export interface ReleaseConfig {
  /** Package names whose versions are kept in sync and published together. */
  packages: string[];
  /**
   * Minimum bump level for the next release. Defaults to `"patch"` and resets
   * to `"patch"` after each release is versioned.
   */
  bump?: BumpType;
  /**
   * Optional explicit target stable version (e.g. `"5.0.0"`). Used to override
   * the computed version or graduate from a prerelease to stable. Cleared after
   * the release is versioned.
   */
  version?: string;
}

/** Subset of `package.json` fields read and updated by release scripts. */
export interface PackageJson {
  /** Package name. */
  name: string;
  /** Package semver version. */
  version: string;
  /** Whether the package is private. */
  private?: boolean;
  /** Peer dependency version map. */
  peerDependencies?: Record<string, string>;
  [key: string]: unknown;
}

/** A workspace package discovered under `packages/`. */
export interface WorkspacePackage {
  /** Package name from `package.json`. */
  name: string;
  /** Absolute path to the package directory. */
  dir: string;
  /** Package directory relative to the repo root (POSIX separators). */
  relativeDir: string;
  /** Absolute path to the package's `package.json`. */
  packageJsonPath: string;
  /** Parsed `package.json` contents. */
  json: PackageJson;
}

/** Parsed semantic version with optional prerelease identifier and counter. */
export interface ParsedVersion {
  /** Major version component. */
  major: number;
  /** Minor version component. */
  minor: number;
  /** Patch version component. */
  patch: number;
  /** Optional prerelease tag (e.g. `alpha`, `beta`, `rc`). */
  preid?: string;
  /** Optional prerelease numeric counter (e.g. `0`, `1`). */
  prenum?: number;
}

/** Result of checking npm publication status across synced packages. */
export interface PublishStatus {
  /** True if every synced package already has the version published on npm. */
  allPublished: boolean;
  /** Synced package names that already have the version published. */
  published: string[];
  /** Synced package names that do not yet have the version published. */
  unpublished: string[];
}

const VERSION_REGEX = /^(\d+)\.(\d+)\.(\d+)(?:-([a-z]+)\.(\d+))?$/;

/** Returns true if the given string is a valid bump type. */
export function isBumpType(value: unknown): value is BumpType {
  return value === 'patch' || value === 'minor' || value === 'major';
}

/** Returns the highest-precedence bump level from a list (defaults to patch). */
export function maxBump(bumps: ReadonlyArray<BumpType | undefined>): BumpType {
  let result: BumpType = 'patch';
  for (const bump of bumps) {
    if (bump && BUMP_RANK[bump] > BUMP_RANK[result]) {
      result = bump;
    }
  }
  return result;
}

/** Parses a version string (`X.Y.Z` or `X.Y.Z-preid.N`). */
export function parseVersion(version: string): ParsedVersion {
  const match = version.match(VERSION_REGEX);
  if (!match) {
    throw new Error(
      `Invalid version "${version}". Expected X.Y.Z or X.Y.Z-<preid>.<N>.`
    );
  }
  const parsed: ParsedVersion = {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
  if (match[4] !== undefined) {
    parsed.preid = match[4];
    parsed.prenum = Number(match[5]);
  }
  return parsed;
}

/** Formats a parsed version back to a string. */
export function formatVersion(v: ParsedVersion): string {
  const base = `${v.major}.${v.minor}.${v.patch}`;
  if (v.preid !== undefined && v.prenum !== undefined) {
    return `${base}-${v.preid}.${v.prenum}`;
  }
  return base;
}

/** Returns true if the version string includes a prerelease suffix. */
export function isPrerelease(version: string): boolean {
  return parseVersion(version).preid !== undefined;
}

/**
 * Computes the next stable version given a current version and bump level.
 * If `currentVersion` is a prerelease (e.g. `5.0.0-beta.2`), returns its base
 * stable version (`5.0.0`).
 */
export function bumpVersion(currentVersion: string, bump: BumpType): string {
  const v = parseVersion(currentVersion);
  if (v.preid !== undefined) {
    return `${v.major}.${v.minor}.${v.patch}`;
  }
  if (bump === 'major') {
    return `${v.major + 1}.0.0`;
  }
  if (bump === 'minor') {
    return `${v.major}.${v.minor + 1}.0`;
  }
  return `${v.major}.${v.minor}.${v.patch + 1}`;
}

/** Reads and validates `.changelog/release.json`. */
export async function readReleaseConfig(
  configPath = RELEASE_CONFIG_PATH
): Promise<ReleaseConfig> {
  const raw = JSON.parse(await readFile(configPath, 'utf8')) as ReleaseConfig;
  if (!Array.isArray(raw.packages) || raw.packages.length === 0) {
    throw new Error(`No "packages" list found in ${configPath}.`);
  }
  if (raw.bump !== undefined && !isBumpType(raw.bump)) {
    throw new Error(
      `Invalid "bump" value "${String(raw.bump)}" in ${configPath}. Expected "patch", "minor", or "major".`
    );
  }
  if (raw.version !== undefined) {
    if (typeof raw.version !== 'string') {
      throw new Error(`Invalid "version" value in ${configPath}.`);
    }
    const parsed = parseVersion(raw.version);
    if (parsed.preid !== undefined) {
      throw new Error(
        `Prerelease version "${raw.version}" is not allowed in ${configPath}. ` +
          'Use `pnpm release:version -- --set <version>` to enter a prerelease.'
      );
    }
  }
  return raw;
}

/** Writes `.changelog/release.json`. */
export async function writeReleaseConfig(
  config: ReleaseConfig,
  configPath = RELEASE_CONFIG_PATH
): Promise<void> {
  const normalized: ReleaseConfig = {
    packages: config.packages,
    bump: config.bump ?? 'patch',
  };
  if (config.version) {
    normalized.version = config.version;
  }
  await writeFile(configPath, JSON.stringify(normalized, null, 2) + '\n');
}

/** Discovers all workspace packages under `packages/`. */
export async function getWorkspacePackages(
  rootDir = ROOT_DIR
): Promise<Map<string, WorkspacePackage>> {
  const packagesDir = path.join(rootDir, 'packages');
  const packages = new Map<string, WorkspacePackage>();
  for (const dirName of await readdir(packagesDir)) {
    const dir = path.join(packagesDir, dirName);
    const packageJsonPath = path.join(dir, 'package.json');
    try {
      const json = JSON.parse(
        await readFile(packageJsonPath, 'utf8')
      ) as PackageJson;
      const relativeDir = path.posix.join('packages', dirName);
      packages.set(json.name, {
        name: json.name,
        dir,
        relativeDir,
        packageJsonPath,
        json,
      });
    } catch {
      // Not a package directory.
    }
  }
  return packages;
}

/** Returns the synced workspace packages in the order listed in `release.json`. */
export async function getSyncedPackages(
  packageNames: string[],
  rootDir = ROOT_DIR
): Promise<WorkspacePackage[]> {
  const workspacePackages = await getWorkspacePackages(rootDir);
  return packageNames.map((name) => {
    const pkg = workspacePackages.get(name);
    if (!pkg) {
      throw new Error(`Package "${name}" not found under packages/.`);
    }
    return pkg;
  });
}

/** Verifies all synced packages share the same version and returns it. */
export function getCurrentSyncedVersion(packages: WorkspacePackage[]): string {
  const versions = new Set(packages.map((pkg) => pkg.json.version));
  if (versions.size !== 1) {
    const detail = packages
      .map((pkg) => `${pkg.name}@${pkg.json.version}`)
      .join(', ');
    throw new Error(`Synced packages have mismatched versions: ${detail}.`);
  }
  return packages[0].json.version;
}

/**
 * Updates `version` and internal synced `peerDependencies` in each package's
 * `package.json`.
 */
export async function updateSyncedPackageVersions(
  packages: WorkspacePackage[],
  newVersion: string,
  options: {dryRun?: boolean; rootDir?: string} = {}
): Promise<void> {
  // Validate the target version format up front.
  parseVersion(newVersion);
  const syncedNames = new Set(packages.map((pkg) => pkg.name));
  const rootDir = options.rootDir ?? ROOT_DIR;
  for (const pkg of packages) {
    pkg.json.version = newVersion;
    if (pkg.json.peerDependencies) {
      for (const depName of Object.keys(pkg.json.peerDependencies)) {
        if (syncedNames.has(depName)) {
          pkg.json.peerDependencies[depName] = newVersion;
        }
      }
    }
    if (!options.dryRun) {
      await writeFile(
        pkg.packageJsonPath,
        JSON.stringify(pkg.json, null, 2) + '\n'
      );
      console.log(
        `Updated ${path.relative(rootDir, pkg.packageJsonPath)} -> ${newVersion}`
      );
    }
  }
}

/** Returns the versions of a package currently published on npm. */
export async function getPublishedVersions(name: string): Promise<string[]> {
  const url = `https://registry.npmjs.org/${name.replace('/', '%2F')}`;
  const res = await fetch(url, {
    headers: {accept: 'application/vnd.npm.install-v1+json'},
  });
  if (res.status === 404) {
    return [];
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status}`);
  }
  const data = (await res.json()) as {versions?: Record<string, unknown>};
  return Object.keys(data.versions || {});
}

/** Checks whether `version` is published on npm for all synced packages. */
export async function checkPublishStatus(
  packageNames: string[],
  version: string,
  fetchVersions: (name: string) => Promise<string[]> = getPublishedVersions
): Promise<PublishStatus> {
  const published: string[] = [];
  const unpublished: string[] = [];
  await Promise.all(
    packageNames.map(async (name) => {
      const versions = await fetchVersions(name);
      if (versions.includes(version)) {
        published.push(name);
      } else {
        unpublished.push(name);
      }
    })
  );
  // Preserve input order for deterministic logging and publishing.
  const orderedPublished = packageNames.filter((n) => published.includes(n));
  const orderedUnpublished = packageNames.filter((n) =>
    unpublished.includes(n)
  );
  return {
    allPublished: orderedUnpublished.length === 0,
    published: orderedPublished,
    unpublished: orderedUnpublished,
  };
}

/** Appends key/value pairs to `$GITHUB_OUTPUT` when running in GitHub Actions. */
export async function writeGitHubOutput(
  values: Record<string, string>
): Promise<void> {
  if (!process.env.GITHUB_OUTPUT) {
    return;
  }
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  await appendFile(process.env.GITHUB_OUTPUT, lines.join('\n') + '\n');
}
