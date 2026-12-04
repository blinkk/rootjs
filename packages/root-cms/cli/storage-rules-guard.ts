import {GcpClient, gcloudJson} from './setup/gcp.js';
import {SERVER_ROLE_ID} from './setup/iam.js';

/**
 * First Storage rules version that authorizes uploads from the `rootCmsRoles`
 * Firebase Auth custom claim instead of a Firestore lookup.
 */
export const STORAGE_RULES_CLAIM_VERSION = 2;

/** IAM permission the CMS server needs to set the `rootCmsRoles` claim. */
export const CLAIM_PERMISSION = 'firebaseauth.users.update';

/**
 * Whether the `rootCmsServer` custom role can set custom claims:
 * - `granted`: the role includes {@link CLAIM_PERMISSION}.
 * - `missing`: the role exists and doesn't include it.
 * - `unknown`: the role couldn't be inspected (it doesn't exist, gcloud isn't
 *   installed or signed in, or the caller can't read it).
 */
export type ClaimPermissionStatus = 'granted' | 'missing' | 'unknown';

/**
 * What to do with a pending Storage rules release:
 * - `release`: release the rules.
 * - `release-with-warning`: release, and warn that the permission is unverified.
 * - `block`: leave the live rules as-is.
 */
export type StorageRulesUpgradeAction =
  'release' | 'release-with-warning' | 'block';

/**
 * Returns true if updating from `previousVersion` (`null` when the live rules
 * are missing or unversioned) moves the bucket onto the claim-based rules.
 */
export function isClaimRulesUpgrade(previousVersion: number | null): boolean {
  return (
    previousVersion === null || previousVersion < STORAGE_RULES_CLAIM_VERSION
  );
}

/**
 * Decides whether to release Storage rules. Moving onto the claim-based rules
 * is blocked only when the server role is known to lack the permission, since
 * every upload would then fail; deployments that can't be inspected (e.g. a
 * custom service account setup) are released with a warning.
 */
export function decideStorageRulesUpgrade(options: {
  previousVersion: number | null;
  claimPermission: ClaimPermissionStatus;
  skipPermissionCheck?: boolean;
}): StorageRulesUpgradeAction {
  if (!isClaimRulesUpgrade(options.previousVersion)) {
    return 'release';
  }
  if (options.skipPermissionCheck) {
    return 'release-with-warning';
  }
  if (options.claimPermission === 'granted') {
    return 'release';
  }
  if (options.claimPermission === 'missing') {
    return 'block';
  }
  return 'release-with-warning';
}

/**
 * Reads the project's `rootCmsServer` custom role with gcloud and reports
 * whether it includes {@link CLAIM_PERMISSION}. Never throws.
 */
export async function checkServerRoleClaimPermission(
  gcp: GcpClient,
  projectId: string
): Promise<ClaimPermissionStatus> {
  let role: any;
  try {
    role = await gcloudJson(gcp, [
      'iam',
      'roles',
      'describe',
      SERVER_ROLE_ID,
      '--project',
      projectId,
    ]);
  } catch {
    return 'unknown';
  }
  // A deleted role grants nothing, so the server must get access elsewhere.
  if (!role || role.deleted || !Array.isArray(role.includedPermissions)) {
    return 'unknown';
  }
  return role.includedPermissions.includes(CLAIM_PERMISSION)
    ? 'granted'
    : 'missing';
}

function grantInstructions(projectId: string): string[] {
  return [
    `    root-cms setup --project ${projectId}`,
    `  (accept the prompt to add the missing permissions to ${SERVER_ROLE_ID}), or:`,
    `    gcloud iam roles update ${SERVER_ROLE_ID} --project ${projectId} --add-permissions=${CLAIM_PERMISSION}`,
  ];
}

/** Message printed when the Storage rules release is held back. */
export function storageRulesBlockedMessage(projectId: string): string {
  return [
    '✗ Storage security rules were NOT updated (the live rules are unchanged).',
    '  The new rules authorize uploads from a Firebase Auth custom claim that the CMS',
    `  server sets at sign-in, which requires the ${CLAIM_PERMISSION} permission.`,
    `  The ${SERVER_ROLE_ID} role on ${projectId} doesn't have it yet, so releasing the`,
    '  rules now would make every upload and delete in the CMS fail with a permission error.',
    '  Grant the permission with:',
    ...grantInstructions(projectId),
    '  then re-run this command.',
    `  If the CMS server doesn't use the ${SERVER_ROLE_ID} role and already has the`,
    '  permission, re-run with --skip-permission-check.',
  ].join('\n');
}

/** Warning printed when the rules are released without verifying the permission. */
export function storageRulesUnverifiedWarning(projectId: string): string {
  return [
    "⚠ WARNING: couldn't verify that the CMS server can set Firebase Auth custom claims.",
    `  Its service account needs the ${CLAIM_PERMISSION} permission. Without it, uploads`,
    '  and deletes in the CMS fail with a permission error until the permission is granted',
    '  and users sign in again.',
    `  If the server uses the ${SERVER_ROLE_ID} role, grant it with:`,
    ...grantInstructions(projectId),
    `  Otherwise add ${CLAIM_PERMISSION} to the role the server's service account uses.`,
  ].join('\n');
}

/** Note printed after the bucket moves onto the claim-based rules. */
export const STORAGE_RULES_CLAIM_NOTE =
  'ℹ upload permission now comes from the rootCmsRoles custom claim, which the CMS server ' +
  'sets when a user signs in. Users may need to sign in to the CMS again before uploading.';
