import {describe, expect, it, vi} from 'vitest';
import {
  buildNextCustomClaims,
  syncUserRoleClaim,
  syncUserRoleClaimsByEmail,
} from './auth-claims.js';

describe('auth-claims', () => {
  it('merges site roles into rootCmsRoles while preserving unrelated claims and other sites', () => {
    const res = buildNextCustomClaims(
      {appAdmin: true, rootCmsRoles: {blog: 'VIEWER'}},
      'www',
      'ADMIN'
    );
    expect(res).toEqual({
      changed: true,
      claims: {appAdmin: true, rootCmsRoles: {blog: 'VIEWER', www: 'ADMIN'}},
      exceededLimit: false,
    });

    // No-op when the role already matches.
    const same = buildNextCustomClaims(res.claims, 'www', 'ADMIN');
    expect(same.changed).toBe(false);
  });

  it('removes the site entry and cleans up empty rootCmsRoles when role is cleared', () => {
    const removeOne = buildNextCustomClaims(
      {appAdmin: true, rootCmsRoles: {blog: 'VIEWER', www: 'ADMIN'}},
      'www',
      null
    );
    expect(removeOne).toEqual({
      changed: true,
      claims: {appAdmin: true, rootCmsRoles: {blog: 'VIEWER'}},
      exceededLimit: false,
    });

    const removeLast = buildNextCustomClaims(removeOne.claims, 'blog', null);
    expect(removeLast).toEqual({
      changed: true,
      claims: {appAdmin: true},
      exceededLimit: false,
    });

    const alreadyGone = buildNextCustomClaims(removeLast.claims, 'blog', null);
    expect(alreadyGone.changed).toBe(false);
  });

  it('guards against exceeding the 1,000-byte Firebase custom claims limit', () => {
    const res = buildNextCustomClaims(
      {bigClaim: 'x'.repeat(980)},
      'www',
      'ADMIN'
    );
    expect(res.changed).toBe(false);
    expect(res.exceededLimit).toBe(true);
  });

  it('skips Auth API calls when the decoded ID token already matches the role', async () => {
    const auth = {
      getUser: vi.fn(),
      setCustomUserClaims: vi.fn(),
    };
    const res = await syncUserRoleClaim(auth, 'uid-1', 'www', 'EDITOR', {
      rootCmsRoles: {www: 'EDITOR'},
    });
    expect(res).toEqual({updated: false});
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
  });

  it('tells the client to refresh its token even when Auth backend already has the role', async () => {
    const auth = {
      getUser: vi.fn().mockResolvedValue({
        uid: 'uid-1',
        customClaims: {rootCmsRoles: {www: 'EDITOR'}},
      }),
      setCustomUserClaims: vi.fn(),
    };
    const res = await syncUserRoleClaim(auth, 'uid-1', 'www', 'EDITOR', {
      rootCmsRoles: {www: 'VIEWER'},
    });
    expect(res).toEqual({updated: true});
    expect(auth.getUser).toHaveBeenCalledWith('uid-1');
    expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
  });

  it('updates custom claims when stale and swallows Auth errors cleanly', async () => {
    const auth = {
      getUser: vi.fn().mockResolvedValue({
        uid: 'uid-1',
        customClaims: {other: 1},
      }),
      setCustomUserClaims: vi.fn().mockResolvedValue(undefined),
    };
    const res = await syncUserRoleClaim(auth, 'uid-1', 'www', 'ADMIN', {});
    expect(res).toEqual({updated: true});
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith('uid-1', {
      other: 1,
      rootCmsRoles: {www: 'ADMIN'},
    });

    const failingAuth = {
      getUser: vi.fn().mockRejectedValue(new Error('permission denied')),
      setCustomUserClaims: vi.fn(),
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failed = await syncUserRoleClaim(
      failingAuth,
      'uid-1',
      'www',
      'ADMIN',
      {}
    );
    expect(failed).toEqual({updated: false});
    warnSpy.mockRestore();
  });

  it('syncs a batch of emails, skipping wildcards and missing Auth accounts', async () => {
    const users: Record<string, any> = {
      'adam@example.com': {
        uid: 'u1',
        customClaims: {rootCmsRoles: {www: 'VIEWER'}},
      },
      'removed@example.com': {
        uid: 'u2',
        customClaims: {rootCmsRoles: {www: 'EDITOR'}},
      },
    };
    const auth = {
      getUserByEmail: vi.fn(async (email: string) => {
        if (!users[email]) {
          const err: any = new Error('not found');
          err.code = 'auth/user-not-found';
          throw err;
        }
        return users[email];
      }),
      getUser: vi.fn(),
      setCustomUserClaims: vi.fn().mockResolvedValue(undefined),
    };

    const count = await syncUserRoleClaimsByEmail(
      auth,
      [
        'adam@example.com',
        '*@example.com',
        'nobody@example.com',
        'removed@example.com',
      ],
      'www',
      (email) => (email === 'adam@example.com' ? 'ADMIN' : null)
    );
    expect(count).toBe(2);
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u1', {
      rootCmsRoles: {www: 'ADMIN'},
    });
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u2', {});
  });
});
