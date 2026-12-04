/**
 * Creates a new changelog entry file in `.changelog/`.
 *
 * Interactive usage:
 *   pnpm change
 *
 * Non-interactive usage:
 *   pnpm change -- "add dark theme to CMS" --packages root-cms --pr 1234 --bump minor
 *   pnpm change -- "fix dev server 404 handling" --packages root --pr 1235
 */

import {access, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import {normalizePackageLabel, parsePrNumber} from './changelog.ts';
import {
  CHANGELOG_DIR,
  ROOT_DIR,
  isBumpType,
  readReleaseConfig,
} from './config.ts';
import type {BumpType} from './config.ts';

/** Converts a summary string into a filesystem-safe slug. */
export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .replace(/`[^`]*`/g, (m) => m.slice(1, -1))
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug || 'change';
}

/** Formats the Markdown contents of a `.changelog/<slug>.md` file. */
export function formatChangeFile(options: {
  summary: string;
  bump?: BumpType;
  packages?: string[];
  pr?: number;
  body?: string;
}): string {
  const bump = options.bump ?? 'patch';
  const packages = (options.packages ?? [])
    .map(normalizePackageLabel)
    .filter(Boolean);
  const frontmatter: string[] = [];
  if (bump !== 'patch') {
    frontmatter.push(`bump: ${bump}`);
  }
  if (packages.length > 0) {
    frontmatter.push(`packages: [${packages.join(', ')}]`);
  }
  if (options.pr !== undefined) {
    frontmatter.push(`pr: ${options.pr}`);
  }

  const parts: string[] = [];
  if (frontmatter.length > 0) {
    parts.push(`---\n${frontmatter.join('\n')}\n---`);
  }
  parts.push(options.summary.trim());
  if (options.body?.trim()) {
    parts.push(options.body.trim());
  }
  return parts.join('\n\n') + '\n';
}

async function findAvailablePath(baseSlug: string): Promise<string> {
  let candidate = path.join(CHANGELOG_DIR, `${baseSlug}.md`);
  let counter = 2;
  while (true) {
    try {
      await access(candidate);
      candidate = path.join(CHANGELOG_DIR, `${baseSlug}-${counter++}.md`);
    } catch {
      return candidate;
    }
  }
}

interface CliArgs {
  summary?: string;
  bump?: BumpType;
  packages?: string[];
  pr?: number;
  file?: string;
  body?: string;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--bump' && argv[i + 1]) {
      const value = argv[++i];
      if (!isBumpType(value)) {
        throw new Error(
          `Invalid --bump value "${value}". Expected "patch", "minor", or "major".`
        );
      }
      args.bump = value;
    } else if ((token === '--packages' || token === '-p') && argv[i + 1]) {
      args.packages = argv[++i]
        .split(',')
        .map(normalizePackageLabel)
        .filter(Boolean);
    } else if (token === '--pr' && argv[i + 1]) {
      args.pr = parsePrNumber(argv[++i], '--pr');
    } else if (token === '--file' && argv[i + 1]) {
      args.file = argv[++i];
    } else if (token === '--body' && argv[i + 1]) {
      args.body = argv[++i];
    } else if (token === '--help' || token === '-h') {
      console.log(
        [
          'Usage: pnpm change [-- "<summary>" [options]]',
          '',
          'Options:',
          '  --packages, -p <list>  Comma-separated package names (e.g. root,root-cms)',
          '  --pr <number>          GitHub PR number (e.g. 1674 or #1674)',
          '  --bump <level>         patch (default) | minor | major',
          '  --body <text>          Optional extra details paragraph',
          '  --file <slug>          Custom filename slug (without .md)',
        ].join('\n')
      );
      process.exit(0);
    } else if (token.startsWith('-')) {
      throw new Error(`Unknown argument "${token}". Use --help for usage.`);
    } else {
      positional.push(token);
    }
  }
  if (positional.length > 0) {
    args.summary = positional.join(' ');
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = await readReleaseConfig();
  const knownLabels = config.packages.map(normalizePackageLabel);

  let summary = args.summary?.trim() ?? '';
  let bump: BumpType = args.bump ?? 'patch';
  let packages = args.packages ?? [];
  let pr = args.pr;

  if (!summary) {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      summary = (await rl.question('Summary: ')).trim();
      if (!summary) {
        console.error('Summary is required.');
        process.exit(1);
      }
      if (!args.packages) {
        const pkgInput = (
          await rl.question(
            `Packages (${knownLabels.join(', ')}) [optional, comma-separated]: `
          )
        ).trim();
        if (pkgInput) {
          packages = pkgInput
            .split(',')
            .map(normalizePackageLabel)
            .filter(Boolean);
        }
      }
      if (pr === undefined) {
        const prInput = (await rl.question('PR number [optional]: ')).trim();
        if (prInput) {
          pr = parsePrNumber(prInput, 'PR prompt');
        }
      }
      if (!args.bump) {
        const bumpInput = (
          await rl.question('Bump (patch | minor | major) [patch]: ')
        )
          .trim()
          .toLowerCase();
        if (bumpInput) {
          if (!isBumpType(bumpInput)) {
            console.error(
              `Invalid bump "${bumpInput}". Expected patch, minor, or major.`
            );
            process.exit(1);
          }
          bump = bumpInput;
        }
      }
    } finally {
      rl.close();
    }
  }

  for (const pkg of packages) {
    if (!knownLabels.includes(pkg)) {
      console.warn(
        `Warning: "${pkg}" is not in release.json packages (${knownLabels.join(', ')}).`
      );
    }
  }

  await mkdir(CHANGELOG_DIR, {recursive: true});
  const slug = args.file ? slugify(args.file) : slugify(summary);
  const filePath = await findAvailablePath(slug);
  const content = formatChangeFile({
    summary,
    bump,
    packages,
    pr,
    body: args.body,
  });
  await writeFile(filePath, content);
  console.log(`Created ${path.relative(ROOT_DIR, filePath)}`);
}

if (import.meta.main) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
