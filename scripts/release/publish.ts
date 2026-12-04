/**
 * Publishes all synced packages that do not yet have the current version on
 * npm, in the order listed in `.changelog/release.json`.
 *
 * Also supports `--extract-notes <path>` to write the `CHANGELOG.md` notes for
 * the current version to a file (used by CI when creating a GitHub Release).
 *
 * Usage:
 *   node scripts/release/publish.ts
 *   node scripts/release/publish.ts --tag alpha
 *   node scripts/release/publish.ts --extract-notes /tmp/release-notes.md
 *   node scripts/release/publish.ts --dry-run
 */

import {execFileSync} from 'node:child_process';
import {readFile, writeFile} from 'node:fs/promises';
import {extractReleaseNotes} from './changelog.ts';
import {
  CHANGELOG_PATH,
  ROOT_DIR,
  checkPublishStatus,
  getCurrentSyncedVersion,
  getSyncedPackages,
  parseVersion,
  readReleaseConfig,
  writeGitHubOutput,
} from './config.ts';

interface CliArgs {
  tag?: string;
  dryRun: boolean;
  extractNotesPath?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {dryRun: false};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--tag' && argv[i + 1]) {
      args.tag = argv[++i];
    } else if (token === '--extract-notes' && argv[i + 1]) {
      args.extractNotesPath = argv[++i];
    } else if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: node scripts/release/publish.ts [options]',
          '',
          'Options:',
          '  --tag <dist-tag>        npm dist-tag (defaults to preid or "latest")',
          '  --extract-notes <path>  Write CHANGELOG.md notes for this version to <path>',
          '  --dry-run               Log publish commands without publishing',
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
  const version = getCurrentSyncedVersion(packages);
  const parsed = parseVersion(version);
  const distTag = args.tag || parsed.preid || 'latest';

  if (args.extractNotesPath) {
    const changelog = await readFile(CHANGELOG_PATH, 'utf8');
    const notes = extractReleaseNotes(changelog, version) ?? '';
    await writeFile(args.extractNotesPath, notes + (notes ? '\n' : ''));
  }

  const status = await checkPublishStatus(config.packages, version);
  if (status.allPublished) {
    console.log(`All synced packages are already published at v${version}.`);
    await writeGitHubOutput({version, tag: distTag, published: '0'});
    return;
  }

  if (status.published.length > 0) {
    console.log(
      `Skipping already published packages at v${version}: ${status.published.join(', ')}`
    );
  }

  for (const name of status.unpublished) {
    const cmdArgs = [
      `--filter=${name}`,
      'publish',
      '--tag',
      distTag,
      '--access',
      'public',
      '--no-git-checks',
    ];
    if (args.dryRun) {
      console.log(`[dry-run] pnpm ${cmdArgs.join(' ')}`);
    } else {
      console.log(`Publishing ${name}@${version} (tag: ${distTag})...`);
      execFileSync('pnpm', cmdArgs, {
        cwd: ROOT_DIR,
        stdio: 'inherit',
      });
    }
  }

  await writeGitHubOutput({
    version,
    tag: distTag,
    published: String(status.unpublished.length),
  });
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
