import type {StartupTask, StartupTaskResult} from '../../core/startup.js';
import {
  getSecretsStatus,
  isSecretsSyncEnabled,
  syncSecrets,
} from '../../secrets/secrets.js';

const DEV_SYNC_TIMEOUT_MS = 10000;

/**
 * Startup task that syncs managed secrets from Google Cloud Secret Manager
 * into `.env` and `process.env` before `root.config.ts` loads. Runs in
 * blocking mode on `root dev` (bounded by a timeout so failures degrade to a
 * warning) and inspects status locally without network calls when `dryRun` is
 * true.
 */
export const secretsSyncTask: StartupTask = {
  id: 'root:secrets-sync',
  description: 'sync managed secrets from Google Cloud Secret Manager',
  kind: 'task',
  phase: 'preConfig',
  modes: {
    dev: 'blocking',
  },
  timeoutMs: DEV_SYNC_TIMEOUT_MS,
  enabled(ctx) {
    return isSecretsSyncEnabled(ctx.rootDir);
  },
  async run(ctx): Promise<StartupTaskResult> {
    if (ctx.dryRun) {
      const {keys} = await getSecretsStatus(ctx.rootDir);
      const conflicts = keys.filter((k) => k.kind === 'conflict');
      const pending = keys.filter(
        (k) => k.kind === 'not-pulled' || k.kind === 'remote-newer'
      );
      if (conflicts.length > 0) {
        return {
          status: 'warn',
          message: `secrets: ${conflicts.length} conflict(s)`,
          details: conflicts.map(
            (k) => `${k.name} (changed locally & remotely)`
          ),
          fixCommand: 'root secrets pull',
        };
      }
      if (pending.length > 0) {
        return {
          status: 'warn',
          message: `secrets: ${pending.length} update(s) available`,
          details: pending.map((k) =>
            k.kind === 'not-pulled'
              ? `${k.name} (not pulled yet)`
              : `${k.name} (remote newer)`
          ),
          fixCommand: 'root secrets sync',
        };
      }
      return {
        status: 'ok',
        message: 'secrets are up to date',
      };
    }

    const result = await syncSecrets({rootDir: ctx.rootDir, apply: true});
    const parts: string[] = [];
    const details: string[] = [];
    if (result.changed.length) {
      parts.push(`${result.changed.length} updated`);
      for (const name of result.changed) {
        details.push(`+ ${name}`);
      }
    }
    if (result.removed.length) {
      parts.push(`${result.removed.length} removed`);
      for (const name of result.removed) {
        details.push(`- ${name} (removed)`);
      }
    }
    if (result.kept.length) {
      parts.push(`${result.kept.length} local`);
    }
    if (result.overwritten.length) {
      for (const name of result.overwritten) {
        details.push(`! ${name} (local value replaced)`);
      }
    }
    if (result.conflicts.length) {
      parts.push(`${result.conflicts.length} conflict`);
      for (const name of result.conflicts) {
        details.push(
          `! ${name} (changed locally & remotely; keeping yours — run \`root secrets pull\` to take remote)`
        );
      }
    }
    if (result.errors.length) {
      parts.push(`${result.errors.length} error`);
      for (const err of result.errors) {
        details.push(`× ${err.gsmKey}: ${firstLine(err.message)}`);
      }
    }

    if (result.errors.length > 0) {
      return {
        status: 'error',
        message: `secrets: ${parts.join(', ')}`,
        details,
        fixCommand: 'root secrets sync',
      };
    }
    if (result.conflicts.length > 0) {
      return {
        status: 'warn',
        message: `secrets: ${parts.join(', ')}`,
        details,
        fixCommand: 'root secrets pull',
      };
    }
    if (
      result.changed.length > 0 ||
      result.removed.length > 0 ||
      result.overwritten.length > 0
    ) {
      return {
        status: 'changed',
        message: `secrets: ${parts.join(', ')}`,
        details,
      };
    }
    return {
      status: 'ok',
      message: 'secrets are up to date',
    };
  },
};

function firstLine(text: string): string {
  return text.split(/\r?\n/)[0].trim();
}
