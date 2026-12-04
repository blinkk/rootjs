import type {Auth} from 'firebase-admin/auth';
import {ROOT_CMS_ROLES_CLAIM} from '../shared/security-rules.js';

/** Maximum UTF-8 byte length Firebase Auth allows for custom user claims. */
const MAX_CUSTOM_CLAIMS_BYTES = 1000;

/** Result of computing the next Firebase Auth custom claims object. */
export interface NextCustomClaimsResult {
  /** Whether the stored custom claims differ from `existingClaims`. */
  changed: boolean;
  /** The merged custom claims object to persist on Firebase Auth. */
  claims: Record<string, unknown>;
  /** True if persisting `claims` would exceed Firebase Auth's 1,000-byte cap. */
  exceededLimit: boolean;
}

/** Result of syncing a user's per-site role claim on Firebase Auth. */
export interface SyncUserRoleClaimResult {
  /**
   * True when the client's cached Firebase ID token should be force-refreshed
   * (`user.getIdToken(true)`) to pick up the updated role claim.
   */
  updated: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Extracts a user's CMS role for `siteId` from decoded Firebase ID token
 * claims, or returns `null` if absent.
 */
export function getRoleFromTokenClaims(
  tokenClaims: Record<string, unknown> | undefined | null,
  siteId: string
): string | null {
  if (!isPlainObject(tokenClaims)) {
    return null;
  }
  const roles = tokenClaims[ROOT_CMS_ROLES_CLAIM];
  if (!isPlainObject(roles)) {
    return null;
  }
  const role = roles[siteId];
  return typeof role === 'string' && role ? role : null;
}

/**
 * Computes the updated Firebase Auth custom claims for `siteId`, merging into
 * `existingClaims.rootCmsRoles` while preserving other sites and any unrelated
 * app claims. Passing a null/empty `role` removes `siteId` from the claim.
 */
export function buildNextCustomClaims(
  existingClaims: Record<string, unknown> | undefined,
  siteId: string,
  role: string | null | undefined
): NextCustomClaimsResult {
  const baseClaims: Record<string, unknown> = isPlainObject(existingClaims)
    ? {...existingClaims}
    : {};
  const rawExistingRoles = baseClaims[ROOT_CMS_ROLES_CLAIM];
  const hasValidExistingRoles = isPlainObject(rawExistingRoles);
  const existingRoles: Record<string, unknown> = hasValidExistingRoles
    ? {...rawExistingRoles}
    : {};
  const normalizedRole = role || null;
  const currentRole =
    typeof existingRoles[siteId] === 'string' && existingRoles[siteId]
      ? existingRoles[siteId]
      : null;

  if (
    currentRole === normalizedRole &&
    (hasValidExistingRoles || rawExistingRoles === undefined)
  ) {
    return {changed: false, claims: baseClaims, exceededLimit: false};
  }

  const nextRoles: Record<string, unknown> = {...existingRoles};
  if (normalizedRole) {
    nextRoles[siteId] = normalizedRole;
  } else {
    delete nextRoles[siteId];
  }

  const nextClaims: Record<string, unknown> = {...baseClaims};
  if (Object.keys(nextRoles).length > 0) {
    nextClaims[ROOT_CMS_ROLES_CLAIM] = nextRoles;
  } else {
    delete nextClaims[ROOT_CMS_ROLES_CLAIM];
  }

  if (
    Buffer.byteLength(JSON.stringify(nextClaims), 'utf8') >
    MAX_CUSTOM_CLAIMS_BYTES
  ) {
    return {changed: false, claims: baseClaims, exceededLimit: true};
  }

  return {changed: true, claims: nextClaims, exceededLimit: false};
}

/**
 * Ensures the Firebase Auth user `uid` carries `rootCmsRoles[siteId] = role`
 * in their custom claims so Firebase Storage security rules can authorize
 * uploads without reading from Firestore.
 *
 * When `tokenClaims` (the decoded ID token) already matches `role`, this is a
 * fast no-op with zero Firebase Auth Admin API calls. Errors are logged and
 * swallowed so missing IAM permissions (`firebaseauth.users.update`) never
 * block CMS sign-in.
 */
export async function syncUserRoleClaim(
  auth: Pick<Auth, 'getUser' | 'setCustomUserClaims'>,
  uid: string,
  siteId: string,
  role: string | null | undefined,
  tokenClaims?: Record<string, unknown>
): Promise<SyncUserRoleClaimResult> {
  if (!uid || !siteId) {
    return {updated: false};
  }
  const normalizedRole = role || null;
  if (
    tokenClaims &&
    getRoleFromTokenClaims(tokenClaims, siteId) === normalizedRole
  ) {
    return {updated: false};
  }

  try {
    const userRecord = await auth.getUser(uid);
    const next = buildNextCustomClaims(
      userRecord.customClaims,
      siteId,
      normalizedRole
    );
    if (next.exceededLimit) {
      console.warn(
        `skipping custom claim sync for uid ${uid} on site ${siteId}: custom claims exceed ${MAX_CUSTOM_CLAIMS_BYTES} bytes`
      );
      return {updated: false};
    }
    if (next.changed) {
      await auth.setCustomUserClaims(uid, next.claims);
    }
    // If `tokenClaims` was provided we already know it didn't match
    // `normalizedRole`, so tell the client to force-refresh its ID token even
    // when the backend Auth record was already up to date.
    return {updated: next.changed || Boolean(tokenClaims)};
  } catch (err: any) {
    console.warn(
      `failed to sync Storage role claim for site "${siteId}" (ensure the CMS service account has firebaseauth.users.update):`,
      err?.message || err
    );
    return {updated: false};
  }
}

/** Outcome of syncing role claims for a set of Firebase Auth users. */
export interface SyncRoleClaimsResult {
  /** Number of users whose custom claims were rewritten. */
  updated: number;
  /**
   * Number of users whose claims could not be brought in line with the ACL
   * (Auth API error or the 1,000-byte custom claims cap). A non-zero value
   * means some users may still hold a stale role claim.
   */
  failed: number;
}

/**
 * Resolves the role an email has in a project ACL (`Projects/{id}.roles`):
 * the exact email entry wins, then the `*@domain` wildcard entry. Mirrors
 * `RootCMSClient.getUserAcl()`.
 */
export function resolveRoleFromAcl(
  acl: Record<string, unknown> | undefined | null,
  email: string | undefined | null
): string | null {
  if (!isPlainObject(acl) || !email) {
    return null;
  }
  const toRole = (value: unknown) =>
    typeof value === 'string' && value ? value : null;
  if (Object.hasOwn(acl, email)) {
    return toRole(acl[email]);
  }
  if (!email.includes('@')) {
    return null;
  }
  const domain = email.split('@').at(-1);
  const wildcard = `*@${domain}`;
  if (domain && Object.hasOwn(acl, wildcard)) {
    return toRole(acl[wildcard]);
  }
  return null;
}

/**
 * Syncs `rootCmsRoles[siteId]` custom claims for a batch of email addresses
 * after an admin updates project sharing settings. Wildcard entries
 * (`*@domain`) and emails without a Firebase Auth account are skipped; use
 * `reconcileUserRoleClaims()` to apply wildcard changes.
 */
export async function syncUserRoleClaimsByEmail(
  auth: Pick<Auth, 'getUserByEmail' | 'getUser' | 'setCustomUserClaims'>,
  emails: string[],
  siteId: string,
  resolveRole: (email: string) => string | null
): Promise<SyncRoleClaimsResult> {
  const uniqueEmails = Array.from(
    new Set(
      emails
        .map((e) => String(e || '').trim())
        .filter((e) => e && !e.startsWith('*@') && e.includes('@'))
    )
  );
  const result: SyncRoleClaimsResult = {updated: 0, failed: 0};
  for (const email of uniqueEmails) {
    try {
      const userRecord = await auth.getUserByEmail(email).catch((err: any) => {
        if (err?.code === 'auth/user-not-found') {
          return null;
        }
        throw err;
      });
      if (!userRecord) {
        continue;
      }
      const role = resolveRole(email);
      const next = buildNextCustomClaims(userRecord.customClaims, siteId, role);
      if (next.exceededLimit) {
        console.warn(
          `skipping custom claim sync for ${email} on site ${siteId}: custom claims exceed ${MAX_CUSTOM_CLAIMS_BYTES} bytes`
        );
        result.failed++;
        continue;
      }
      if (next.changed) {
        await auth.setCustomUserClaims(userRecord.uid, next.claims);
        result.updated++;
      }
    } catch (err: any) {
      console.warn(
        `failed to sync Storage role claim for ${email} on site "${siteId}":`,
        err?.message || err
      );
      result.failed++;
    }
  }
  return result;
}

/**
 * Reconciles every existing `rootCmsRoles[siteId]` custom claim against the
 * project ACL. Pages through all Firebase Auth users and, for each one that
 * holds a claim for `siteId`, recomputes the role from `acl` and removes or
 * rewrites the claim when it no longer matches.
 *
 * This is what makes revocation take effect when a `*@domain` wildcard entry
 * is removed or downgraded, since the affected users can't be enumerated from
 * the ACL. Users without a claim are left alone (their claim is stamped on
 * their next sign-in), so the number of writes is bounded by the number of
 * users who have signed in to the CMS. A failure on one user is counted in
 * `failed` and doesn't abort the rest; a failure to list users throws.
 */
export async function reconcileUserRoleClaims(
  auth: Pick<Auth, 'listUsers' | 'setCustomUserClaims'>,
  siteId: string,
  acl: Record<string, unknown> | undefined | null
): Promise<SyncRoleClaimsResult> {
  const result: SyncRoleClaimsResult = {updated: 0, failed: 0};
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    for (const user of page.users) {
      if (!getRoleFromTokenClaims(user.customClaims, siteId)) {
        continue;
      }
      // Sign-in requires a verified email, so an unverified one has no role.
      const role = user.emailVerified
        ? resolveRoleFromAcl(acl, user.email)
        : null;
      const next = buildNextCustomClaims(user.customClaims, siteId, role);
      if (!next.changed) {
        continue;
      }
      try {
        await auth.setCustomUserClaims(user.uid, next.claims);
        result.updated++;
      } catch (err: any) {
        console.warn(
          `failed to reconcile Storage role claim for uid ${user.uid} on site "${siteId}":`,
          err?.message || err
        );
        result.failed++;
      }
    }
    pageToken = page.pageToken || undefined;
  } while (pageToken);
  return result;
}
