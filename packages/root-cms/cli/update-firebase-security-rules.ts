import {loadRootConfig} from '@blinkk/root/node';
import {getCmsPlugin} from '../core/client.js';
import {
  applySecurityRules,
  applyStorageSecurityRules,
  SecurityRulesMergeError,
  stampSecurityRulesVersion,
  writeCachedSecurityRulesVersion,
} from '../core/security.js';
import {GcloudClient, GcpClient} from './setup/gcp.js';
import {
  checkServerRoleClaimPermission,
  decideStorageRulesUpgrade,
  isClaimRulesUpgrade,
  STORAGE_RULES_CLAIM_NOTE,
  storageRulesBlockedMessage,
  storageRulesUnverifiedWarning,
  StorageRulesUpgradeAction,
} from './storage-rules-guard.js';

export interface UpdateFirebaseSecurityRulesOptions {
  /** GCP project id. */
  project?: string;
  /** Firestore database id (defaults to `firebaseConfig.databaseId` or `'(default)'`). */
  database?: string;
  /** Overwrites live rules even when custom rules lack BEGIN/END markers. */
  force?: boolean;
  /** Releases the Storage rules without checking the server role's permissions. */
  skipPermissionCheck?: boolean;
}

/**
 * Fetches the project's live Firestore and Storage security rules, updates the
 * Root.js CMS managed blocks while preserving custom rules outside the
 * BEGIN/END markers, and records the updated versions on
 * `Projects/{projectId}`.
 */
export async function updateFirebaseSecurityRules(
  options: UpdateFirebaseSecurityRulesOptions
) {
  const rootDir = process.cwd();
  const rootConfig = await loadRootConfig(rootDir, {command: 'root-cms'});
  const cmsPlugin = getCmsPlugin(rootConfig);
  const cmsPluginOptions = cmsPlugin.getConfig();
  const gcpProjectId =
    options.project || cmsPluginOptions.firebaseConfig.projectId;
  const databaseId =
    options.database ||
    cmsPluginOptions.firebaseConfig.databaseId ||
    '(default)';

  if (!gcpProjectId) {
    throw new Error('firebaseConfig.projectId not set in cms plugin options');
  }

  console.log(`gcp project: ${gcpProjectId} (database: ${databaseId})`);
  console.log('👮 updating firestore security rules...');
  let result;
  try {
    result = await applySecurityRules(gcpProjectId, {
      force: options.force,
      databaseId,
    });
  } catch (err) {
    if (err instanceof SecurityRulesMergeError) {
      console.error(err.message);
      console.error('Re-run with --force to replace the live ruleset anyway.');
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  const db = cmsPlugin.getFirestore({databaseId});
  const rootProjectId = cmsPluginOptions.id || 'default';
  await stampSecurityRulesVersion(db, rootProjectId, {
    firestore: result.version,
  });
  await writeCachedSecurityRulesVersion(
    rootDir,
    gcpProjectId,
    rootProjectId,
    result.version,
    databaseId
  );

  if (result.preservedCustomRules) {
    console.log(
      `✓ updated Firestore security rules to v${result.version} (custom rules preserved)`
    );
  } else {
    console.log(`✓ updated Firestore security rules to v${result.version}`);
  }

  const storageVersion = await updateStorageSecurityRules({
    gcpProjectId,
    bucket: cmsPluginOptions.firebaseConfig.storageBucket,
    force: options.force,
    skipPermissionCheck: options.skipPermissionCheck,
  });
  if (storageVersion !== null) {
    await stampSecurityRulesVersion(db, rootProjectId, {
      storage: storageVersion,
    });
  }
}

/**
 * Updates the Storage security rules for `bucket` so uploads are authorized
 * against the user's `rootCmsRoles` Firebase Auth custom claim. Returns the
 * released rules version, or `null` if the rules were left as-is. Problems are
 * reported without throwing since the Firestore rules are already updated.
 *
 * When the update moves the bucket onto the claim-based rules, the release is
 * held back if the `rootCmsServer` role clearly can't set that claim yet,
 * because uploads would fail for everyone until it can.
 */
export async function updateStorageSecurityRules(options: {
  gcpProjectId: string;
  bucket?: string;
  force?: boolean;
  skipPermissionCheck?: boolean;
  /** Google Cloud client used to inspect the server role (for tests). */
  gcp?: GcpClient;
}): Promise<number | null> {
  const {gcpProjectId, bucket} = options;
  if (!bucket) {
    return null;
  }
  console.log(`👮 updating storage security rules (gs://${bucket})...`);
  const guard = {
    action: 'release' as StorageRulesUpgradeAction,
    claimUpgrade: false,
  };
  try {
    const result = await applyStorageSecurityRules(gcpProjectId, {
      bucket,
      force: options.force,
      beforeRelease: async ({previousVersion}) => {
        guard.claimUpgrade = isClaimRulesUpgrade(previousVersion);
        if (!guard.claimUpgrade) {
          return true;
        }
        guard.action = decideStorageRulesUpgrade({
          previousVersion,
          skipPermissionCheck: options.skipPermissionCheck,
          // Only shell out to gcloud when the answer is needed.
          claimPermission: options.skipPermissionCheck
            ? 'unknown'
            : await checkServerRoleClaimPermission(
                options.gcp || new GcloudClient(),
                gcpProjectId
              ),
        });
        return guard.action !== 'block';
      },
    });
    if (result.status === 'skipped') {
      process.exitCode = 1;
      console.error(storageRulesBlockedMessage(gcpProjectId));
      return null;
    }
    if (result.status === 'unchanged') {
      console.log(
        `✓ Storage security rules are up to date (v${result.version})`
      );
    } else if (result.preservedCustomRules) {
      console.log(
        `✓ updated Storage security rules to v${result.version} (custom rules preserved)`
      );
    } else {
      console.log(`✓ updated Storage security rules to v${result.version}`);
    }
    if (guard.claimUpgrade) {
      if (guard.action === 'release-with-warning') {
        console.warn(storageRulesUnverifiedWarning(gcpProjectId));
      }
      console.log(STORAGE_RULES_CLAIM_NOTE);
    }
    return result.version;
  } catch (err: any) {
    process.exitCode = 1;
    if (err instanceof SecurityRulesMergeError) {
      console.error(err.message);
      console.error('Re-run with --force to replace the live ruleset anyway.');
    } else {
      console.error(
        `failed to update Storage security rules: ${err?.message || err}`
      );
    }
    return null;
  }
}
