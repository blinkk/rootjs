// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const rulesApi = {
  getStorageRuleset: vi.fn(),
  releaseStorageRulesetFromSource: vi.fn(),
};
vi.mock('firebase-admin/security-rules', () => ({
  getSecurityRules: () => rulesApi,
}));
vi.mock('@blinkk/root/node', () => ({loadRootConfig: vi.fn()}));
vi.mock('../core/client.js', () => ({getCmsPlugin: vi.fn()}));

import {STORAGE_RULES, STORAGE_RULES_VERSION} from '../core/security.js';
import {GcpError} from './setup/gcp.js';
import {SERVER_ROLE_PERMISSIONS} from './setup/iam.js';
import {FakeGcp} from './setup/testing.js';
import {
  checkServerRoleClaimPermission,
  CLAIM_PERMISSION,
  decideStorageRulesUpgrade,
} from './storage-rules-guard.js';
import {updateStorageSecurityRules} from './update-firebase-security-rules.js';

const PROJECT = 'acme-cms';
const BUCKET = 'acme-cms.appspot.com';
const DESCRIBE_ROLE = 'gcloud iam roles describe rootCmsServer';

/** The current rules with the managed block marked as the given version. */
function rulesAtVersion(version: number): string {
  return STORAGE_RULES.replace(
    `version: ${STORAGE_RULES_VERSION}`,
    `version: ${version}`
  );
}

function roleWith(permissions: string[]): string {
  return JSON.stringify({
    name: `projects/${PROJECT}/roles/rootCmsServer`,
    includedPermissions: permissions,
  });
}

const WITHOUT_CLAIM_PERMISSION = SERVER_ROLE_PERMISSIONS.filter(
  (p) => p !== CLAIM_PERMISSION
);

describe('decideStorageRulesUpgrade', () => {
  it('blocks moving onto claim-based rules only when the permission is known to be missing', () => {
    for (const previousVersion of [null, 1]) {
      expect(
        decideStorageRulesUpgrade({previousVersion, claimPermission: 'missing'})
      ).toBe('block');
      expect(
        decideStorageRulesUpgrade({previousVersion, claimPermission: 'granted'})
      ).toBe('release');
      expect(
        decideStorageRulesUpgrade({previousVersion, claimPermission: 'unknown'})
      ).toBe('release-with-warning');
      expect(
        decideStorageRulesUpgrade({
          previousVersion,
          claimPermission: 'missing',
          skipPermissionCheck: true,
        })
      ).toBe('release-with-warning');
    }
  });

  it('never blocks updates to rules that are already claim-based', () => {
    expect(
      decideStorageRulesUpgrade({
        previousVersion: 2,
        claimPermission: 'missing',
      })
    ).toBe('release');
  });
});

describe('checkServerRoleClaimPermission', () => {
  it('reads the rootCmsServer role', async () => {
    const granted = new FakeGcp().on(
      DESCRIBE_ROLE,
      roleWith(SERVER_ROLE_PERMISSIONS)
    );
    expect(await checkServerRoleClaimPermission(granted, PROJECT)).toBe(
      'granted'
    );
    const missing = new FakeGcp().on(
      DESCRIBE_ROLE,
      roleWith(WITHOUT_CLAIM_PERMISSION)
    );
    expect(await checkServerRoleClaimPermission(missing, PROJECT)).toBe(
      'missing'
    );
    expect(missing.mutations).toEqual([]);
  });

  it('is unknown when the role cannot be inspected', async () => {
    const failures = [
      new GcpError('NOT_FOUND', 'not found'),
      new GcpError('ENOENT', 'gcloud was not found'),
      new GcpError('PERMISSION_DENIED', 'denied'),
      JSON.stringify({deleted: true, includedPermissions: []}),
      'not json',
    ];
    for (const response of failures) {
      const gcp = new FakeGcp().on(DESCRIBE_ROLE, response);
      expect(await checkServerRoleClaimPermission(gcp, PROJECT)).toBe(
        'unknown'
      );
    }
  });
});

describe('updateStorageSecurityRules', () => {
  let output: string;
  let exitCode: typeof process.exitCode;

  beforeEach(() => {
    output = '';
    exitCode = process.exitCode;
    const record = (...args: unknown[]) => {
      output += args.join(' ') + '\n';
    };
    vi.spyOn(console, 'log').mockImplementation(record);
    vi.spyOn(console, 'warn').mockImplementation(record);
    vi.spyOn(console, 'error').mockImplementation(record);
    rulesApi.getStorageRuleset.mockReset();
    rulesApi.releaseStorageRulesetFromSource.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.exitCode = exitCode;
  });

  function liveRules(source: string) {
    rulesApi.getStorageRuleset.mockResolvedValue({
      source: [{name: 'storage.rules', content: source}],
    });
  }

  function update(gcp: FakeGcp, options: {skipPermissionCheck?: boolean} = {}) {
    return updateStorageSecurityRules({
      gcpProjectId: PROJECT,
      bucket: BUCKET,
      gcp,
      ...options,
    });
  }

  it('keeps the live rules when the server role cannot set claims', async () => {
    liveRules(rulesAtVersion(1));
    const gcp = new FakeGcp().on(
      DESCRIBE_ROLE,
      roleWith(WITHOUT_CLAIM_PERMISSION)
    );

    expect(await update(gcp)).toBeNull();
    expect(rulesApi.releaseStorageRulesetFromSource).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(1);
    expect(output).toContain('NOT updated');
    expect(output).toContain(`root-cms setup --project ${PROJECT}`);
    expect(output).toContain(
      `gcloud iam roles update rootCmsServer --project ${PROJECT} --add-permissions=firebaseauth.users.update`
    );
    expect(output).toContain('--skip-permission-check');
  });

  it('releases anyway with --skip-permission-check, without calling gcloud', async () => {
    liveRules(rulesAtVersion(1));
    const gcp = new FakeGcp();

    expect(await update(gcp, {skipPermissionCheck: true})).toBe(
      STORAGE_RULES_VERSION
    );
    expect(rulesApi.releaseStorageRulesetFromSource).toHaveBeenCalledWith(
      STORAGE_RULES,
      BUCKET
    );
    expect(gcp.calls).toEqual([]);
    expect(output).toContain('WARNING');
  });

  it('releases with a note when the server role can set claims', async () => {
    liveRules(rulesAtVersion(1));
    const gcp = new FakeGcp().on(
      DESCRIBE_ROLE,
      roleWith(SERVER_ROLE_PERMISSIONS)
    );

    expect(await update(gcp)).toBe(STORAGE_RULES_VERSION);
    expect(rulesApi.releaseStorageRulesetFromSource).toHaveBeenCalledTimes(1);
    expect(output).not.toContain('WARNING');
    expect(output).toContain('rootCmsRoles custom claim');
    expect(process.exitCode).toBe(exitCode);
  });

  it('releases with a warning when the role cannot be inspected', async () => {
    liveRules(rulesAtVersion(1));
    const gcp = new FakeGcp().on(
      DESCRIBE_ROLE,
      new GcpError('NOT_FOUND', 'not found')
    );

    expect(await update(gcp)).toBe(STORAGE_RULES_VERSION);
    expect(rulesApi.releaseStorageRulesetFromSource).toHaveBeenCalledTimes(1);
    expect(output).toContain('WARNING');
    expect(output).toContain('firebaseauth.users.update');
    expect(output).toContain('rootCmsRoles custom claim');
  });

  it('does not check the role once the rules are claim-based', async () => {
    const gcp = new FakeGcp();
    liveRules(STORAGE_RULES);
    expect(await update(gcp)).toBe(STORAGE_RULES_VERSION);
    expect(rulesApi.releaseStorageRulesetFromSource).not.toHaveBeenCalled();

    // A hand-edited managed block is restored without re-checking the role.
    const edited = STORAGE_RULES.replace("'CONTRIBUTOR'", "'CONTRIBUTOR', 'X'");
    expect(edited).not.toBe(STORAGE_RULES);
    liveRules(edited);
    expect(await update(gcp)).toBe(STORAGE_RULES_VERSION);
    expect(rulesApi.releaseStorageRulesetFromSource).toHaveBeenCalledTimes(1);
    expect(gcp.calls).toEqual([]);
    expect(output).not.toContain('custom claim');
  });
});
