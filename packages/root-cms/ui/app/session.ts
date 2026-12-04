import type {User} from 'firebase/auth';
import {Firestore, doc, serverTimestamp, setDoc} from 'firebase/firestore';
import {ROOT_CMS_ROLES_CLAIM} from '../../shared/security-rules.js';

const STORAGE_WRITE_ROLES = new Set(['ADMIN', 'EDITOR', 'CONTRIBUTOR']);

/** Sends the user to the sign-in page, returning here afterwards. */
export function loginRedirect() {
  let originalUrl = window.location.pathname;
  if (window.location.search) {
    originalUrl = `${originalUrl}?${window.location.search}`;
  }
  const params = new URLSearchParams({continue: originalUrl});
  window.location.replace(`/cms/login?${params.toString()}`);
}

/** The last ID token successfully exchanged for a session cookie. */
let lastSyncedIdToken = '';

/** In-flight `/cms/login` request so concurrent callers don't race. */
let inFlightSessionUpdate: Promise<void> | null = null;

/**
 * Exchanges the user's current Firebase ID token for a fresh CMS session
 * cookie and syncs any updated custom role claims. No-ops when the session was
 * already updated with the same token unless `options.force` is true.
 */
export async function updateSession(
  user: User,
  options?: {force?: boolean}
): Promise<void> {
  if (inFlightSessionUpdate) {
    await inFlightSessionUpdate;
    if (!options?.force) {
      return;
    }
  }

  const run = async () => {
    const idToken = await user.getIdToken();
    if (!options?.force && idToken === lastSyncedIdToken) {
      return;
    }
    const res = await fetch('/cms/login', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({idToken}),
    });
    if (res.status !== 200) {
      console.error('login failed');
      console.log(res);
      return;
    }
    const data = await res.json();
    if (!data.success) {
      console.error('login failed');
      console.log(res);
      return;
    }
    if (data.claimsUpdated) {
      // Force-refresh the ID token so Firebase Storage sees the updated
      // `rootCmsRoles` claim immediately. Recording the refreshed token here
      // avoids a redundant `/cms/login` call from `onIdTokenChanged`.
      lastSyncedIdToken = await user.getIdToken(true);
    } else {
      lastSyncedIdToken = idToken;
    }
  };

  inFlightSessionUpdate = run().finally(() => {
    inFlightSessionUpdate = null;
  });
  await inFlightSessionUpdate;
}

/**
 * Ensures the user's cached Firebase ID token carries an edit role for
 * `siteId` in `rootCmsRoles` before performing a Firebase Storage write.
 * Returns immediately with zero network calls when the claim is already
 * present; otherwise syncs claims via `/cms/login` and refreshes the token.
 */
export async function ensureStorageRoleClaim(
  user: User | null | undefined,
  siteId: string | undefined
): Promise<void> {
  if (!user || !siteId || typeof user.getIdTokenResult !== 'function') {
    return;
  }
  const tokenResult = await user.getIdTokenResult();
  const roles = tokenResult.claims?.[ROOT_CMS_ROLES_CLAIM] as
    Record<string, unknown> | undefined;
  const role = typeof roles?.[siteId] === 'string' ? roles[siteId] : '';
  if (STORAGE_WRITE_ROLES.has(role)) {
    return;
  }
  await updateSession(user, {force: true});
}

/**
 * Persists the signed-in user's profile (display name, photo URL) to the DB
 * so other users can render their avatar/name without each client having to
 * re-fetch from the auth provider. Stored at
 * `Projects/<projectId>/UserProfiles/<email>` keyed by email since emails are
 * the canonical identifier used throughout the CMS.
 */
export async function saveUserProfile(user: User, db: Firestore) {
  if (!user.email) {
    return;
  }
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const profileRef = doc(db, 'Projects', projectId, 'UserProfiles', user.email);
  try {
    await setDoc(
      profileRef,
      {
        email: user.email,
        displayName: user.displayName || '',
        photoURL: user.photoURL || '',
        uid: user.uid,
        lastSignedInAt: serverTimestamp(),
      },
      {merge: true}
    );
  } catch (err) {
    console.error('failed to save user profile:', err);
  }
}
