import fs from 'node:fs';
import path from 'node:path';
import {load as loadYaml} from 'js-yaml';
import {fileExistsSync, loadJsonSync} from '../utils/fsutils.js';

/** Fields read from a `package.json` file. */
export interface PackageInfo {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  workspaces?: string[] | {packages?: string[]};
  [key: string]: any;
}

interface WorkspacePackage {
  name: string;
  path: string;
  packageJson: PackageInfo;
}

/**
 * Files that mark the root of a project managed by a package manager. The
 * nearest directory containing any of these is used as the monorepo root.
 */
const WORKSPACE_ROOT_FILES = [
  'lerna.json',
  'yarn.lock',
  'pnpm-workspace.yaml',
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
];

/**
 * Walks up from `cwd` and returns the nearest directory that contains a
 * package manager's workspace or lock file.
 */
function findWorkspaceRoot(cwd: string): string | undefined {
  let dir = path.resolve(cwd);
  while (true) {
    if (WORKSPACE_ROOT_FILES.some((f) => fs.existsSync(path.join(dir, f)))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return undefined;
    }
    dir = parent;
  }
}

/**
 * Returns the workspace package globs declared at the workspace root, read
 * from `pnpm-workspace.yaml`, the `workspaces` field in `package.json` (npm,
 * yarn and bun), or `lerna.json`.
 */
function getWorkspacePatterns(workspaceRoot: string): string[] {
  const pnpmWorkspacePath = path.join(workspaceRoot, 'pnpm-workspace.yaml');
  if (fileExistsSync(pnpmWorkspacePath)) {
    const config = loadYaml(fs.readFileSync(pnpmWorkspacePath, 'utf8')) as {
      packages?: string[];
    } | null;
    return config?.packages || [];
  }
  const packageJson = loadPackageJson(path.join(workspaceRoot, 'package.json'));
  const workspaces = packageJson?.workspaces;
  if (Array.isArray(workspaces)) {
    return workspaces;
  }
  if (workspaces?.packages) {
    return workspaces.packages;
  }
  const lernaJsonPath = path.join(workspaceRoot, 'lerna.json');
  if (fileExistsSync(lernaJsonPath)) {
    return loadJsonSync<{packages?: string[]}>(lernaJsonPath).packages || [];
  }
  return [];
}

/**
 * Lists the packages in the workspace by expanding the workspace globs.
 */
function getWorkspacePackages(workspaceRoot: string): WorkspacePackage[] {
  const patterns = getWorkspacePatterns(workspaceRoot).map((pattern) =>
    pattern.replace(/\/+$/, '')
  );
  const include = patterns
    .filter((pattern) => !pattern.startsWith('!'))
    .map((pattern) => `${pattern}/package.json`);
  if (include.length === 0) {
    return [];
  }
  const exclude = patterns
    .filter((pattern) => pattern.startsWith('!'))
    .flatMap((pattern) => [pattern.slice(1), `${pattern.slice(1)}/**`]);
  const packageJsonPaths = fs.globSync(include, {
    cwd: workspaceRoot,
    exclude: ['**/node_modules/**', ...exclude],
  });
  const packages: WorkspacePackage[] = [];
  for (const relPath of packageJsonPaths) {
    const packageJsonPath = path.join(workspaceRoot, relPath);
    const packageJson = loadPackageJson(packageJsonPath);
    if (packageJson?.name) {
      packages.push({
        name: packageJson.name,
        path: path.dirname(packageJsonPath),
        packageJson: packageJson,
      });
    }
  }
  return packages;
}

export function loadPackageJson(filepath: string): PackageInfo | null {
  if (!fileExistsSync(filepath)) {
    return null;
  }
  return loadJsonSync(filepath);
}

/**
 * Returns a map of all packages in the monorepo and the corresponding
 * package.json path.
 */
function getMonorepoPackages(
  rootDir: string,
  monorepoRoot?: string
): Record<string, WorkspacePackage> {
  const workspaceRoot = monorepoRoot ?? findWorkspaceRoot(rootDir);
  if (!workspaceRoot) {
    return {};
  }

  const workspaces = getWorkspacePackages(workspaceRoot);
  const packages: Record<string, WorkspacePackage> = {};
  workspaces.forEach((workspaceInfo) => {
    packages[workspaceInfo.name] = workspaceInfo;
  });
  return packages;
}

/**
 * Returns the top-level monorepo package's deps, if any.
 */
export function getMonorepoPackageDeps(
  rootDir: string,
  monorepoRoot?: string
): Record<string, string> {
  const workspaceRoot = monorepoRoot ?? findWorkspaceRoot(rootDir);
  if (!workspaceRoot) {
    return {};
  }

  const packageJsonPath = path.join(workspaceRoot, 'package.json');
  const packageJson = loadPackageJson(packageJsonPath);
  return packageJson?.dependencies || {};
}

export interface FlattenPackageDepsOptions {
  /** Workspace package names already visited during recursion. */
  ignore?: Set<string>;
  /** Cached top-level monorepo dependencies. */
  monorepoDeps?: Record<string, string>;
  /** Cached map of monorepo workspace packages. */
  workspacePackages?: Record<string, WorkspacePackage>;
}

/**
 * Flattens package.json deps from the root project dir, taking into account any
 * deps from the monorepo root as well as any `workspace:` deps from within the
 * monorepo.
 */
export function flattenPackageDepsFromMonorepo(
  rootDir: string,
  options?: FlattenPackageDepsOptions
): Record<string, string> {
  const packageJsonPath = path.resolve(rootDir, 'package.json');
  const packageJson = loadPackageJson(packageJsonPath);

  // Resolve the monorepo root once at the top-level call so recursive calls
  // reuse `monorepoDeps` and `workspacePackages` without re-scanning the
  // workspace.
  let monorepoRoot: string | undefined;
  const resolveMonorepoRoot = () => {
    if (monorepoRoot === undefined) {
      monorepoRoot = findWorkspaceRoot(rootDir) || '';
    }
    return monorepoRoot;
  };
  const monorepoDeps =
    options?.monorepoDeps ??
    getMonorepoPackageDeps(rootDir, resolveMonorepoRoot());

  // Flatten `peerDependencies` and `dependencies`.
  const projectDeps = {
    ...packageJson?.peerDependencies,
    ...packageJson?.dependencies,
  };

  const allDeps: Record<string, string> = {};
  let workspacePackages = options?.workspacePackages;
  const getPackages = () => {
    if (!workspacePackages) {
      workspacePackages = getMonorepoPackages(rootDir, resolveMonorepoRoot());
    }
    return workspacePackages;
  };
  const ignore = options?.ignore || new Set();
  Object.entries(projectDeps).forEach(([depName, depVersion]) => {
    if (
      depName.startsWith('@blinkk/root') &&
      depVersion.startsWith('workspace:')
    ) {
      const packageInfo = getPackages()[depName];
      if (packageInfo) {
        allDeps[depName] = packageInfo.packageJson.version;
      }
    } else if (depVersion.startsWith('workspace:')) {
      // For internal packages within the workspace, recursively collect the
      // deps from those packages.
      if (ignore.has(depName)) {
        return;
      }
      ignore.add(depName);
      const packages = getPackages();
      const packageInfo = packages[depName];
      if (packageInfo) {
        const workspacePackageDir = packageInfo.path;
        const deps = flattenPackageDepsFromMonorepo(workspacePackageDir, {
          ignore: ignore,
          monorepoDeps: monorepoDeps,
          workspacePackages: packages,
        });
        for (const key in deps) {
          const currentValue = allDeps[key];
          if (
            deps[key] &&
            deps[key] !== '*' &&
            (!currentValue || currentValue === '*')
          ) {
            allDeps[key] = deps[key];
          }
        }
      }
    } else if (depVersion === '*' && monorepoDeps[depName]) {
      // For any dependencies using a wildcard version `*`, if the top-level
      // package.json has the depdenency defined, overwrite the version.
      allDeps[depName] = monorepoDeps[depName];
    } else {
      allDeps[depName] = depVersion;
    }
  });
  return sortDeps(allDeps);
}

function sortDeps(deps: Record<string, string>): Record<string, string> {
  const keys = Object.keys(deps).sort();
  const sortedDeps: Record<string, string> = {};
  for (const key of keys) {
    sortedDeps[key] = deps[key];
  }
  return sortedDeps;
}
