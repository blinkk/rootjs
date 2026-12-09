// @vitest-environment node
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {RootConfig} from '@blinkk/root';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {cmsPlugin} from '../dist/plugin.js';

function createTestPlugin(storageBucket = 'test-project.firebasestorage.app') {
  return cmsPlugin({
    id: 'test-site',
    firebaseConfig: {
      apiKey: 'test',
      authDomain: 'test.firebaseapp.com',
      projectId: 'test-project',
      storageBucket,
    },
  });
}

describe('cmsPlugin build schema emission', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, {recursive: true, force: true});
    }
  });

  async function makeTempRootDir() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'root-cms-plugin-'));
    tempDirs.push(dir);
    await fs.writeFile(
      path.join(dir, 'package.json'),
      JSON.stringify({type: 'module'}),
      'utf8'
    );
    return dir;
  }

  it('registers cms-project in ssrInput alongside cms', () => {
    const plugin = createTestPlugin();
    const ssrInput = plugin.ssrInput?.() || {};
    expect(Object.keys(ssrInput).sort()).toEqual(['cms', 'cms-project']);
    expect(ssrInput['cms-project']).toMatch(/project\.js$/);
  });

  it('writes collection schemas from dist/server/cms-project.js on writeBundle', async () => {
    const rootDir = await makeTempRootDir();
    const serverDir = path.join(rootDir, 'dist', 'server');
    await fs.mkdir(serverDir, {recursive: true});
    await fs.writeFile(
      path.join(serverDir, 'cms-project.js'),
      [
        "export const SCHEMA_MODULES = {'/collections/Pages.schema.ts': {}};",
        'export function getCollectionSchema(id) {',
        "  return id === 'Pages' ? {id: 'Pages', name: 'Pages', fields: []} : null;",
        '}',
      ].join('\n'),
      'utf8'
    );

    const plugin = createTestPlugin();
    const rootConfig = {rootDir} as RootConfig;
    await plugin.hooks?.preBuild?.(rootConfig);

    const schemaPlugin = plugin.vitePlugins?.find(
      (p: any) => p?.name === 'root-cms:write-collection-schemas'
    ) as any;
    expect(schemaPlugin).toBeDefined();
    expect(schemaPlugin.apply).toBe('build');

    const bundle = {
      'cms-project.js': {
        type: 'chunk',
        isEntry: true,
        name: 'cms-project',
        fileName: 'cms-project.js',
      },
    };

    // Non-server outDir must be ignored and must not consume `buildRootConfig`.
    await schemaPlugin.writeBundle(
      {dir: path.join(rootDir, 'dist', '.build', 'routes')},
      bundle
    );
    await expect(
      fs.access(path.join(rootDir, 'dist', 'collections', 'Pages.schema.json'))
    ).rejects.toThrow();

    // Server outDir emits `dist/collections/Pages.schema.json`.
    await schemaPlugin.writeBundle({dir: serverDir}, bundle);
    const written = JSON.parse(
      await fs.readFile(
        path.join(rootDir, 'dist', 'collections', 'Pages.schema.json'),
        'utf8'
      )
    );
    expect(written).toEqual({id: 'Pages', name: 'Pages', fields: []});

    // `postBuild` succeeds once `writeBundle` has consumed `buildRootConfig`.
    await expect(
      plugin.hooks?.postBuild?.(rootConfig)
    ).resolves.toBeUndefined();
  });

  it('throws in postBuild if preBuild ran without emitting schemas, but allows standalone postBuild', async () => {
    const rootDir = await makeTempRootDir();
    const plugin = createTestPlugin();
    const rootConfig = {rootDir} as RootConfig;

    // Standalone `postBuild` without `preBuild` succeeds.
    await expect(
      plugin.hooks?.postBuild?.(rootConfig)
    ).resolves.toBeUndefined();

    // `preBuild` followed by `postBuild` with no `writeBundle` throws.
    await plugin.hooks?.preBuild?.(rootConfig);
    await expect(plugin.hooks?.postBuild?.(rootConfig)).rejects.toThrow(
      /collection schemas were not emitted during the server build/
    );
  });

  it('registers security-rules, gcs-bucket-permissions, and v1-translations-migration startup tasks', () => {
    const plugin = createTestPlugin();
    const tasks = plugin.startupTasks || [];
    const securityRules = tasks.find((t) => t.id === 'root-cms:security-rules');
    const gcsBucketPermissions = tasks.find(
      (t) => t.id === 'root-cms:gcs-bucket-permissions'
    );
    const migrations = tasks.find(
      (t) => t.id === 'root-cms:v1-translations-migration'
    );
    expect(securityRules).toMatchObject({
      kind: 'check',
      phase: 'startup',
      modes: {dev: 'background'},
    });
    expect(gcsBucketPermissions).toMatchObject({
      kind: 'check',
      phase: 'startup',
      modes: {dev: 'background'},
      cache: {scope: 'project'},
    });
    expect(migrations).toMatchObject({
      kind: 'task',
      phase: 'preRender',
      modes: {dev: 'background', build: 'required'},
    });
  });

  it('warns when a configured GCS bucket allows public object listing and passes when blocked', async () => {
    vi.stubEnv('FIRESTORE_EMULATOR_HOST', '');
    vi.stubEnv('FIREBASE_STORAGE_EMULATOR_HOST', '');
    vi.stubEnv('STORAGE_EMULATOR_HOST', '');

    const plugin = createTestPlugin('gs://acme.firebasestorage.app/');
    const task = (plugin.startupTasks || []).find(
      (t) => t.id === 'root-cms:gcs-bucket-permissions'
    )!;
    const ctx = {
      command: 'dev' as const,
      rootDir: '/tmp/project',
      quiet: false,
      dryRun: false,
    };

    expect(await task.enabled?.(ctx)).toBe(true);
    expect(task.cache?.versionKey?.(ctx)).toBe('acme.firebasestorage.app:v1');

    // Public listing enabled (HTTP 200 with storage#objects) -> warn.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 200,
        json: async () => ({kind: 'storage#objects'}),
      }))
    );
    const warnResult = await task.run(ctx);
    expect(warnResult).toMatchObject({
      status: 'warn',
      fixCommand: 'npx root-cms setup',
    });
    expect(warnResult?.message).toContain('gs://acme.firebasestorage.app');
    expect(warnResult?.details?.join('\n')).toContain(
      'roles/storage.legacyObjectReader'
    );

    // Public listing denied (HTTP 401) -> ok (eligible for project caching).
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 401,
      }))
    );
    const okResult = await task.run(ctx);
    expect(okResult).toMatchObject({status: 'ok'});

    // Missing bucket or network error -> skipped (must not cache as ok).
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        status: 404,
      }))
    );
    expect(await task.run(ctx)).toMatchObject({status: 'skipped'});

    // Placeholder bucket is disabled.
    const starterPlugin = createTestPlugin(
      'YOUR_FIREBASE_PROJECT_ID.appspot.com'
    );
    const starterTask = (starterPlugin.startupTasks || []).find(
      (t) => t.id === 'root-cms:gcs-bucket-permissions'
    )!;
    expect(await starterTask.enabled?.(ctx)).toBe(false);
  });
});
