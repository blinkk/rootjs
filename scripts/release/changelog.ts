/**
 * Parsing and rendering helpers for `.changelog/*.md` entries and the root
 * `CHANGELOG.md` file.
 */

import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import {CHANGELOG_DIR, REPO_URL, isBumpType} from './config.ts';
import type {BumpType} from './config.ts';

/** Marker comment in `CHANGELOG.md` under which new releases are inserted. */
export const CHANGELOG_MARKER = '<!-- releases -->';

/** A parsed changelog entry from `.changelog/*.md`. */
export interface ChangeEntry {
  /** Filename inside `.changelog/`. */
  file: string;
  /** Absolute path to the entry file. */
  filePath: string;
  /** Semver bump requested by this entry (defaults to `patch`). */
  bump: BumpType;
  /** Optional normalized package labels (e.g. `root`, `root-cms`). */
  packages: string[];
  /** Optional GitHub PR number referenced by this entry. */
  pr?: number;
  /** First non-empty line of the entry. */
  summary: string;
  /** Optional multi-line detail body following the summary. */
  body: string;
}

/** Strips surrounding single or double quotes from a YAML scalar. */
function stripQuotes(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/** Normalizes a package name by stripping any `@blinkk/` scope prefix. */
export function normalizePackageLabel(pkg: string): string {
  return stripQuotes(pkg).replace(/^@blinkk\//, '');
}

/**
 * Parses a PR reference (`1674`, `#1674`, or `https://github.com/.../pull/1674`)
 * into a positive integer PR number.
 */
export function parsePrNumber(raw: string, source = 'input'): number {
  const cleaned = stripQuotes(raw);
  const direct = cleaned.match(/^#?(\d+)$/);
  const url = cleaned.match(/^https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/(\d+)\/?$/);
  const numStr = direct?.[1] ?? url?.[1];
  const num = numStr ? Number(numStr) : NaN;
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(
      `Invalid pr "${cleaned}" in ${source}. Expected a PR number (e.g. 1674 or #1674) or PR URL.`
    );
  }
  return num;
}

/** Parses inline (`[a, b]`, `a, b`) or block-style YAML string lists. */
function parsePackageList(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) {
    return [];
  }
  const inner =
    trimmed.startsWith('[') && trimmed.endsWith(']')
      ? trimmed.slice(1, -1)
      : trimmed;
  return inner
    .split(',')
    .map((item) => normalizePackageLabel(item))
    .filter(Boolean);
}

/**
 * Parses a `.changelog/*.md` file into a `ChangeEntry`.
 *
 * Frontmatter is optional. Supported frontmatter keys:
 * - `bump`: `patch` (default) | `minor` | `major`
 * - `packages`: optional package label(s), e.g. `[root, root-cms]` or `root-cms`
 * - `pr`: optional GitHub PR number (e.g. `1674`, `#1674`, or PR URL)
 */
export function parseChangeFile(
  content: string,
  file: string,
  filePath = file
): ChangeEntry {
  const normalized = content.replace(/\r\n/g, '\n');
  let bump: BumpType = 'patch';
  const packages: string[] = [];
  let pr: number | undefined;
  let markdownBody = normalized;

  if (normalized.startsWith('---\n')) {
    const endIdx = normalized.indexOf('\n---', 4);
    if (endIdx === -1) {
      throw new Error(`Unterminated frontmatter in ${file}.`);
    }
    const afterClose = normalized.slice(endIdx + 4);
    if (afterClose !== '' && !afterClose.startsWith('\n')) {
      throw new Error(`Invalid frontmatter closing delimiter in ${file}.`);
    }
    const frontmatterLines = normalized.slice(4, endIdx).split('\n');
    markdownBody = afterClose.replace(/^\n/, '');

    let inPackagesBlock = false;
    for (const rawLine of frontmatterLines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) {
        continue;
      }
      if (inPackagesBlock && line.startsWith('-')) {
        const item = normalizePackageLabel(line.slice(1));
        if (item) {
          packages.push(item);
        }
        continue;
      }
      inPackagesBlock = false;

      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) {
        throw new Error(`Invalid frontmatter line "${line}" in ${file}.`);
      }
      const key = line.slice(0, colonIdx).trim();
      const val = line.slice(colonIdx + 1).trim();

      if (key === 'bump') {
        const cleaned = stripQuotes(val);
        if (!isBumpType(cleaned)) {
          throw new Error(
            `Invalid bump "${cleaned}" in ${file}. Expected "patch", "minor", or "major".`
          );
        }
        bump = cleaned;
      } else if (key === 'packages') {
        if (!val) {
          inPackagesBlock = true;
        } else {
          packages.push(...parsePackageList(val));
        }
      } else if (key === 'pr') {
        pr = parsePrNumber(val, file);
      } else {
        throw new Error(
          `Unknown frontmatter key "${key}" in ${file}. Supported keys: bump, packages, pr.`
        );
      }
    }
  }

  const trimmedBody = markdownBody.trim();
  if (!trimmedBody) {
    throw new Error(`Changelog entry ${file} has no description.`);
  }

  const newlineIdx = trimmedBody.indexOf('\n');
  let summary =
    newlineIdx === -1
      ? trimmedBody.trim()
      : trimmedBody.slice(0, newlineIdx).trim();
  const body =
    newlineIdx === -1 ? '' : trimmedBody.slice(newlineIdx + 1).trim();

  // Extract or deduplicate a trailing `(#1234)` PR reference on the summary.
  const trailingPrMatch = summary.match(/\s+\(#(\d+)\)$/);
  if (trailingPrMatch) {
    const inlinePr = Number(trailingPrMatch[1]);
    if (pr === undefined) {
      pr = inlinePr;
      summary = summary.slice(0, trailingPrMatch.index).trimEnd();
    } else if (pr === inlinePr) {
      summary = summary.slice(0, trailingPrMatch.index).trimEnd();
    }
  }

  // Deduplicate package labels while preserving order.
  const uniquePackages = Array.from(new Set(packages));

  const entry: ChangeEntry = {
    file,
    filePath,
    bump,
    packages: uniquePackages,
    summary,
    body,
  };
  if (pr !== undefined) {
    entry.pr = pr;
  }
  return entry;
}

/** Reads and parses all pending `.changelog/*.md` files (excluding `README.md`). */
export async function readChangeEntries(
  changelogDir = CHANGELOG_DIR
): Promise<ChangeEntry[]> {
  let files: string[];
  try {
    files = await readdir(changelogDir);
  } catch {
    return [];
  }
  const mdFiles = files
    .filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .sort((a, b) => a.localeCompare(b));

  const entries: ChangeEntry[] = [];
  for (const file of mdFiles) {
    const filePath = path.join(changelogDir, file);
    const content = await readFile(filePath, 'utf8');
    entries.push(parseChangeFile(content, file, filePath));
  }
  return entries;
}

/** Formats a single `ChangeEntry` as a Markdown bullet item. */
function formatBullet(entry: ChangeEntry, repoUrl = REPO_URL): string {
  const prefix =
    entry.packages.length > 0 ? `**${entry.packages.join(', ')}**: ` : '';
  const prSuffix =
    entry.pr !== undefined
      ? ` ([#${entry.pr}](${repoUrl}/pull/${entry.pr}))`
      : '';
  let line = `- ${prefix}${entry.summary}${prSuffix}`;
  if (entry.body) {
    const indented = entry.body
      .split('\n')
      .map((l) => (l.trim() === '' ? '' : `  ${l}`))
      .join('\n');
    line += `\n\n${indented}`;
  }
  return line;
}

/** Renders the Markdown body (without version heading) for a set of entries. */
export function renderReleaseNotes(
  entries: ChangeEntry[],
  repoUrl = REPO_URL
): string {
  if (entries.length === 0) {
    return '- Maintenance release.';
  }

  const major = entries.filter((e) => e.bump === 'major');
  const minor = entries.filter((e) => e.bump === 'minor');
  const patch = entries.filter((e) => e.bump === 'patch');

  // Keep patch-only (or minor-only) releases clean without extra subheadings.
  const needsSections =
    major.length > 0 || (minor.length > 0 && patch.length > 0);
  if (!needsSections) {
    return entries.map((entry) => formatBullet(entry, repoUrl)).join('\n');
  }

  const sections: string[] = [];
  if (major.length > 0) {
    sections.push(
      `### Breaking Changes\n\n${major.map((entry) => formatBullet(entry, repoUrl)).join('\n')}`
    );
  }
  if (minor.length > 0) {
    sections.push(
      `### Minor Changes\n\n${minor.map((entry) => formatBullet(entry, repoUrl)).join('\n')}`
    );
  }
  if (patch.length > 0) {
    sections.push(
      `### Patch Changes\n\n${patch.map((entry) => formatBullet(entry, repoUrl)).join('\n')}`
    );
  }
  return sections.join('\n\n');
}

/** Renders a full `## <version> (<date>)` section for `CHANGELOG.md`. */
export function renderChangelogSection(
  version: string,
  entries: ChangeEntry[],
  date = new Date().toISOString().slice(0, 10),
  repoUrl = REPO_URL
): string {
  return `## ${version} (${date})\n\n${renderReleaseNotes(entries, repoUrl)}`;
}

/** Inserts a newly rendered release section at the top of `CHANGELOG.md`. */
export function insertChangelogSection(
  existingContent: string,
  section: string
): string {
  const normalized = existingContent.replace(/\r\n/g, '\n');
  const markerIdx = normalized.indexOf(CHANGELOG_MARKER);
  if (markerIdx !== -1) {
    const insertPos = markerIdx + CHANGELOG_MARKER.length;
    const before = normalized.slice(0, insertPos);
    const after = normalized.slice(insertPos).replace(/^\n+/, '');
    return after
      ? `${before}\n\n${section}\n\n${after}`
      : `${before}\n\n${section}\n`;
  }

  const headingMatch = normalized.match(/^## /m);
  if (headingMatch && headingMatch.index !== undefined) {
    const before = normalized.slice(0, headingMatch.index).trimEnd();
    const after = normalized.slice(headingMatch.index);
    return `${before}\n\n${section}\n\n${after}`;
  }

  return `${normalized.trimEnd()}\n\n${section}\n`;
}

/** Extracts the release notes body for `version` from `CHANGELOG.md`. */
export function extractReleaseNotes(
  changelogContent: string,
  version: string
): string | null {
  const normalized = changelogContent.replace(/\r\n/g, '\n');
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const headingRegex = new RegExp(`^## ${escaped}(?: \\([^)]*\\))?\\s*$`, 'm');
  const match = normalized.match(headingRegex);
  if (!match || match.index === undefined) {
    return null;
  }
  const contentStart = match.index + match[0].length;
  const rest = normalized.slice(contentStart);
  const nextHeading = rest.search(/\n## /);
  const body = nextHeading === -1 ? rest : rest.slice(0, nextHeading);
  return body.trim();
}
