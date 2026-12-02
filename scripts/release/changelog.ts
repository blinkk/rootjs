/**
 * Parsing and rendering helpers for `.changes/*.md` entries and the root
 * `CHANGELOG.md` file.
 */

import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import {CHANGES_DIR, isBumpType} from './config.ts';
import type {BumpType} from './config.ts';

/** Marker comment in `CHANGELOG.md` under which new releases are inserted. */
export const CHANGELOG_MARKER = '<!-- releases -->';

/** A parsed changelog entry from `.changes/*.md`. */
export interface ChangeEntry {
  /** Filename inside `.changes/`. */
  file: string;
  /** Absolute path to the entry file. */
  filePath: string;
  /** Semver bump requested by this entry (defaults to `patch`). */
  bump: BumpType;
  /** Optional normalized package labels (e.g. `root`, `root-cms`). */
  packages: string[];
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
 * Parses a `.changes/*.md` file into a `ChangeEntry`.
 *
 * Frontmatter is optional. Supported frontmatter keys:
 * - `bump`: `patch` (default) | `minor` | `major`
 * - `packages`: optional package label(s), e.g. `[root, root-cms]` or `root-cms`
 */
export function parseChangeFile(
  content: string,
  file: string,
  filePath = file
): ChangeEntry {
  const normalized = content.replace(/\r\n/g, '\n');
  let bump: BumpType = 'patch';
  const packages: string[] = [];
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
      } else {
        throw new Error(
          `Unknown frontmatter key "${key}" in ${file}. Supported keys: bump, packages.`
        );
      }
    }
  }

  const trimmedBody = markdownBody.trim();
  if (!trimmedBody) {
    throw new Error(`Changelog entry ${file} has no description.`);
  }

  const newlineIdx = trimmedBody.indexOf('\n');
  const summary =
    newlineIdx === -1
      ? trimmedBody.trim()
      : trimmedBody.slice(0, newlineIdx).trim();
  const body =
    newlineIdx === -1 ? '' : trimmedBody.slice(newlineIdx + 1).trim();

  // Deduplicate package labels while preserving order.
  const uniquePackages = Array.from(new Set(packages));

  return {
    file,
    filePath,
    bump,
    packages: uniquePackages,
    summary,
    body,
  };
}

/** Reads and parses all pending `.changes/*.md` files (excluding `README.md`). */
export async function readChangeEntries(
  changesDir = CHANGES_DIR
): Promise<ChangeEntry[]> {
  let files: string[];
  try {
    files = await readdir(changesDir);
  } catch {
    return [];
  }
  const mdFiles = files
    .filter((f) => f.endsWith('.md') && f.toLowerCase() !== 'readme.md')
    .sort((a, b) => a.localeCompare(b));

  const entries: ChangeEntry[] = [];
  for (const file of mdFiles) {
    const filePath = path.join(changesDir, file);
    const content = await readFile(filePath, 'utf8');
    entries.push(parseChangeFile(content, file, filePath));
  }
  return entries;
}

/** Formats a single `ChangeEntry` as a Markdown bullet item. */
function formatBullet(entry: ChangeEntry): string {
  const prefix =
    entry.packages.length > 0 ? `**${entry.packages.join(', ')}**: ` : '';
  let line = `- ${prefix}${entry.summary}`;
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
export function renderReleaseNotes(entries: ChangeEntry[]): string {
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
    return entries.map(formatBullet).join('\n');
  }

  const sections: string[] = [];
  if (major.length > 0) {
    sections.push(
      `### Breaking Changes\n\n${major.map(formatBullet).join('\n')}`
    );
  }
  if (minor.length > 0) {
    sections.push(`### Minor Changes\n\n${minor.map(formatBullet).join('\n')}`);
  }
  if (patch.length > 0) {
    sections.push(`### Patch Changes\n\n${patch.map(formatBullet).join('\n')}`);
  }
  return sections.join('\n\n');
}

/** Renders a full `## <version> (<date>)` section for `CHANGELOG.md`. */
export function renderChangelogSection(
  version: string,
  entries: ChangeEntry[],
  date = new Date().toISOString().slice(0, 10)
): string {
  return `## ${version} (${date})\n\n${renderReleaseNotes(entries)}`;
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
