import {describe, expect, it, vi} from 'vitest';
import {
  buildNextCustomClaims,
  reconcileUserRoleClaims,
  resolveRoleFromAcl,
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
    expect(count).toEqual({updated: 2, failed: 0});
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u1', {
      rootCmsRoles: {www: 'ADMIN'},
    });
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u2', {});
  });

  it('reports users whose claims could not be synced by email', async () => {
    const auth = {
      getUserByEmail: vi.fn(async (email: string) => ({
        uid: email,
        customClaims: {rootCmsRoles: {www: 'EDITOR'}},
      })),
      getUser: vi.fn(),
      setCustomUserClaims: vi.fn(async (uid: string) => {
        if (uid === 'bad@example.com') {
          throw new Error('permission denied');
        }
      }),
    };
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await syncUserRoleClaimsByEmail(
      auth as any,
      ['bad@example.com', 'good@example.com'],
      'www',
      () => null
    );
    warnSpy.mockRestore();
    expect(res).toEqual({updated: 1, failed: 1});
  });

  it('resolves ACL roles by exact email first, then wildcard domain', () => {
    const acl = {
      'adam@example.com': 'ADMIN',
      '*@example.com': 'VIEWER',
    };
    expect(resolveRoleFromAcl(acl, 'adam@example.com')).toBe('ADMIN');
    expect(resolveRoleFromAcl(acl, 'bob@example.com')).toBe('VIEWER');
    expect(resolveRoleFromAcl(acl, 'bob@other.com')).toBe(null);
    expect(resolveRoleFromAcl(acl, 'constructor')).toBe(null);
    expect(resolveRoleFromAcl(undefined, 'adam@example.com')).toBe(null);
  });

  describe('reconcileUserRoleClaims', () => {
    /** Builds a fake `auth` that serves `pages` of users from `listUsers()`. */
    function createFakeAuth(pages: any[][]) {
      return {
        listUsers: vi.fn(async (_maxResults?: number, pageToken?: string) => {
          const index = pageToken ? Number(pageToken) : 0;
          return {
            users: pages[index],
            pageToken: index + 1 < pages.length ? String(index + 1) : undefined,
          };
        }),
        setCustomUserClaims: vi.fn().mockResolvedValue(undefined),
      };
    }

    function user(uid: string, email: string, customClaims?: any) {
      return {uid, email, emailVerified: true, customClaims};
    }

    it('strips claims when a wildcard entry is removed', async () => {
      const auth = createFakeAuth([
        [
          user('u1', 'a@example.com', {rootCmsRoles: {www: 'EDITOR'}}),
          user('u2', 'b@example.com', {
            appAdmin: true,
            rootCmsRoles: {www: 'EDITOR', blog: 'ADMIN'},
          }),
          user('u3', 'kept@example.com', {rootCmsRoles: {www: 'ADMIN'}}),
        ],
      ]);
      // `*@example.com` was removed; only the exact entry remains.
      const res = await reconcileUserRoleClaims(auth as any, 'www', {
        'kept@example.com': 'ADMIN',
      });
      expect(res).toEqual({updated: 2, failed: 0});
      expect(auth.setCustomUserClaims).toHaveBeenCalledTimes(2);
      expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u1', {});
      // Other sites and unrelated claims are preserved.
      expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u2', {
        appAdmin: true,
        rootCmsRoles: {blog: 'ADMIN'},
      });
    });

    it('rewrites claims when a wildcard entry is downgraded', async () => {
      const auth = createFakeAuth([
        [
          user('u1', 'a@example.com', {rootCmsRoles: {www: 'EDITOR'}}),
          user('u2', 'exact@example.com', {rootCmsRoles: {www: 'ADMIN'}}),
        ],
      ]);
      const res = await reconcileUserRoleClaims(auth as any, 'www', {
        '*@example.com': 'VIEWER',
        'exact@example.com': 'ADMIN',
      });
      expect(res).toEqual({updated: 1, failed: 0});
      expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u1', {
        rootCmsRoles: {www: 'VIEWER'},
      });
    });

    it('leaves users without a claim for the site untouched', async () => {
      const auth = createFakeAuth([
        [
          user('u1', 'a@example.com', {rootCmsRoles: {blog: 'ADMIN'}}),
          user('u2', 'b@example.com', {appAdmin: true}),
          user('u3', 'c@example.com'),
        ],
      ]);
      const res = await reconcileUserRoleClaims(auth as any, 'www', {
        '*@example.com': 'EDITOR',
      });
      expect(res).toEqual({updated: 0, failed: 0});
      expect(auth.setCustomUserClaims).not.toHaveBeenCalled();
    });

    it('strips claims from users whose email is no longer verified', async () => {
      const auth = createFakeAuth([
        [
          {
            uid: 'u1',
            email: 'a@example.com',
            emailVerified: false,
            customClaims: {rootCmsRoles: {www: 'EDITOR'}},
          },
        ],
      ]);
      const res = await reconcileUserRoleClaims(auth as any, 'www', {
        '*@example.com': 'EDITOR',
      });
      expect(res).toEqual({updated: 1, failed: 0});
      expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u1', {});
    });

    it('pages through all users and continues past a failing user', async () => {
      const auth = createFakeAuth([
        [user('u1', 'a@example.com', {rootCmsRoles: {www: 'EDITOR'}})],
        [user('u2', 'b@example.com', {rootCmsRoles: {www: 'EDITOR'}})],
        [user('u3', 'c@example.com', {rootCmsRoles: {www: 'EDITOR'}})],
      ]);
      auth.setCustomUserClaims.mockImplementation(async (uid: string) => {
        if (uid === 'u2') {
          throw new Error('permission denied');
        }
      });
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const res = await reconcileUserRoleClaims(auth as any, 'www', {});
      warnSpy.mockRestore();
      expect(res).toEqual({updated: 2, failed: 1});
      expect(auth.listUsers).toHaveBeenCalledTimes(3);
      expect(auth.listUsers).toHaveBeenNthCalledWith(2, 1000, '1');
      expect(auth.setCustomUserClaims).toHaveBeenCalledWith('u3', {});
    });
  });
});
