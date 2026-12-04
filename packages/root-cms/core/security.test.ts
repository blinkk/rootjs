// @vitest-environment node
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  deleteObject,
  getMetadata,
  ref,
  updateMetadata,
  uploadString,
} from 'firebase/storage';
import {afterAll, beforeAll, beforeEach, test} from 'vitest';

import {FIRESTORE_RULES, STORAGE_RULES} from './security.js';

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'rootjs-cms',
    firestore: {rules: FIRESTORE_RULES},
    storage: {rules: STORAGE_RULES},
  });
});

beforeEach(async () => {
  await Promise.all([testEnv.clearFirestore(), testEnv.clearStorage()]);
});

afterAll(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

test('should not allow arbitrary users to read/write', async () => {
  const unauthedDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(unauthedDb, 'Projects/foo')));
  await assertFails(getDoc(doc(unauthedDb, 'Projects/foo/Collection/bar')));
  await assertFails(setDoc(doc(unauthedDb, 'Projects/foo'), {foo: 'bar'}));
  await assertFails(
    setDoc(doc(unauthedDb, 'Projects/foo/Collection/bar'), {foo: 'bar'})
  );

  const hackerDb = testEnv
    .authenticatedContext('hacker', {email: 'hacker@example.com'})
    .firestore();
  await assertFails(getDoc(doc(hackerDb, 'Projects/foo')));
  await assertFails(getDoc(doc(hackerDb, 'Projects/foo/Collection/bar')));
  await assertFails(setDoc(doc(hackerDb, 'Projects/foo'), {foo: 'bar'}));
  await assertFails(
    setDoc(doc(hackerDb, 'Projects/foo/Collection/bar'), {foo: 'bar'})
  );
});

test('should allow certain users to read/write from a project', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        'adam@example.com': 'ADMIN',
        'edith@example.com': 'EDITOR',
        'connie@example.com': 'CONTRIBUTOR',
        'victor@example.com': 'VIEWER',
      },
    });
  });

  const adamDb = testEnv
    .authenticatedContext('adam', {email: 'adam@example.com'})
    .firestore();
  const edithDb = testEnv
    .authenticatedContext('edith', {email: 'edith@example.com'})
    .firestore();
  const connieDb = testEnv
    .authenticatedContext('connie', {email: 'connie@example.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('victor', {email: 'victor@example.com'})
    .firestore();

  // Test Drafts.
  const draftPath = 'Projects/foo/Collections/bar/Drafts/baz';
  await assertSucceeds(getDoc(doc(adamDb, draftPath)));
  await assertSucceeds(setDoc(doc(adamDb, draftPath), {foo: 'bar'}));
  await assertSucceeds(getDoc(doc(edithDb, draftPath)));
  await assertSucceeds(setDoc(doc(edithDb, draftPath), {foo: 'bar'}));
  await assertSucceeds(getDoc(doc(connieDb, draftPath)));
  await assertSucceeds(setDoc(doc(connieDb, draftPath), {foo: 'bar'}));
  await assertSucceeds(getDoc(doc(victorDb, draftPath)));
  await assertFails(setDoc(doc(victorDb, draftPath), {foo: 'bar'}));

  // Test Published.
  const publishedPath = 'Projects/foo/Collections/bar/Published/baz';
  await assertSucceeds(setDoc(doc(adamDb, publishedPath), {foo: 'bar'}));
  await assertSucceeds(setDoc(doc(edithDb, publishedPath), {foo: 'bar'}));
  await assertFails(setDoc(doc(connieDb, publishedPath), {foo: 'bar'}));
  await assertFails(setDoc(doc(victorDb, publishedPath), {foo: 'bar'}));
});

test('should allow certain users to list docs from a project', async () => {
  const collectionPath = 'Projects/foo/Collections/bar/Drafts';

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all([
      setDoc(doc(db, 'Projects/foo'), {
        roles: {
          'adam@example.com': 'ADMIN',
          'edith@example.com': 'EDITOR',
          'victor@example.com': 'VIEWER',
        },
      }),
      setDoc(doc(db, `${collectionPath}/a`), {a: 1}),
      setDoc(doc(db, `${collectionPath}/b`), {a: 2}),
      setDoc(doc(db, `${collectionPath}/c`), {a: 3}),
    ]);
  });

  const unauthedDb = testEnv.unauthenticatedContext().firestore();
  const adamDb = testEnv
    .authenticatedContext('adam', {email: 'adam@example.com'})
    .firestore();
  const edithDb = testEnv
    .authenticatedContext('edith', {email: 'edith@example.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('victor', {email: 'victor@example.com'})
    .firestore();
  const hackerDb = testEnv
    .authenticatedContext('hacker', {email: 'hacker@example.com'})
    .firestore();

  await assertSucceeds(getDocs(collection(adamDb, collectionPath)));
  await assertSucceeds(getDocs(collection(edithDb, collectionPath)));
  await assertSucceeds(getDocs(collection(victorDb, collectionPath)));
  await assertFails(getDocs(collection(hackerDb, collectionPath)));
  await assertFails(getDocs(collection(unauthedDb, collectionPath)));
});

test('should allow users in an email domain to read/write from a project', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        '*@domain-admins.com': 'ADMIN',
        '*@domain-viewers.com': 'VIEWER',
      },
    });
  });

  const adamDb = testEnv
    .authenticatedContext('adam', {email: 'adam@domain-admins.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('edith', {email: 'victor@domain-viewers.com'})
    .firestore();
  const externalUserDb = testEnv
    .authenticatedContext('victor', {email: 'user@external-domain.com'})
    .firestore();

  const docPath = 'Projects/foo/Collections/bar/Drafts/baz';
  // Admins can read/write.
  await assertSucceeds(getDoc(doc(adamDb, docPath)));
  await assertSucceeds(setDoc(doc(adamDb, docPath), {foo: 'bar'}));
  // Viewers can only read.
  await assertSucceeds(getDoc(doc(victorDb, docPath)));
  await assertFails(setDoc(doc(victorDb, docPath), {foo: 'bar'}));
  // External users can't read/write.
  await assertFails(getDoc(doc(externalUserDb, docPath)));
  await assertFails(setDoc(doc(externalUserDb, docPath), {foo: 'bar'}));
});

test('should only allow admins to configure a project', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        'adam@example.com': 'ADMIN',
        'edith@example.com': 'EDITOR',
        'connie@example.com': 'CONTRIBUTOR',
        'victor@example.com': 'VIEWER',
      },
    });
  });

  const unauthedDb = testEnv.unauthenticatedContext().firestore();
  const adamDb = testEnv
    .authenticatedContext('adam', {email: 'adam@example.com'})
    .firestore();
  const edithDb = testEnv
    .authenticatedContext('edith', {email: 'edith@example.com'})
    .firestore();
  const connieDb = testEnv
    .authenticatedContext('connie', {email: 'connie@example.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('victor', {email: 'victor@example.com'})
    .firestore();
  const hackerDb = testEnv
    .authenticatedContext('hacker', {email: 'hacker@example.com'})
    .firestore();

  const docPath = 'Projects/foo';
  // Unauthed/external users can't read/write.
  await assertFails(getDoc(doc(unauthedDb, docPath)));
  await assertFails(updateDoc(doc(unauthedDb, docPath), {foo: 'bar'}));
  await assertFails(getDoc(doc(hackerDb, docPath)));
  await assertFails(updateDoc(doc(hackerDb, docPath), {foo: 'bar'}));
  // Editors/Contributors/Viewers can only read.
  await assertSucceeds(getDoc(doc(edithDb, docPath)));
  await assertFails(updateDoc(doc(edithDb, docPath), {foo: 'bar'}));
  await assertSucceeds(getDoc(doc(connieDb, docPath)));
  await assertFails(updateDoc(doc(connieDb, docPath), {foo: 'bar'}));
  await assertSucceeds(getDoc(doc(victorDb, docPath)));
  await assertFails(updateDoc(doc(victorDb, docPath), {foo: 'bar'}));
  // Admins can read/write.
  await assertSucceeds(getDoc(doc(adamDb, docPath)));
  await assertSucceeds(updateDoc(doc(adamDb, docPath), {foo: 'bar'}));
});

test('should restrict scheduling docs', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        'adam@example.com': 'ADMIN',
        'edith@example.com': 'EDITOR',
        'connie@example.com': 'CONTRIBUTOR',
      },
    });
  });

  const adamDb = testEnv
    .authenticatedContext('adam', {email: 'adam@example.com'})
    .firestore();
  const edithDb = testEnv
    .authenticatedContext('edith', {email: 'edith@example.com'})
    .firestore();
  const connieDb = testEnv
    .authenticatedContext('connie', {email: 'connie@example.com'})
    .firestore();

  const scheduledPath = 'Projects/foo/Collections/bar/Scheduled/baz';

  // Admin and Editor can schedule.
  await assertSucceeds(setDoc(doc(adamDb, scheduledPath), {foo: 'bar'}));
  await assertSucceeds(setDoc(doc(edithDb, scheduledPath), {foo: 'bar'}));

  // Contributor cannot schedule.
  await assertFails(setDoc(doc(connieDb, scheduledPath), {foo: 'bar'}));
});

test('should allow contributors to draft releases, but only editors+ to schedule or publish them', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        'adam@example.com': 'ADMIN',
        'edith@example.com': 'EDITOR',
        'connie@example.com': 'CONTRIBUTOR',
        'victor@example.com': 'VIEWER',
      },
    });
  });

  const adamDb = testEnv
    .authenticatedContext('adam', {email: 'adam@example.com'})
    .firestore();
  const edithDb = testEnv
    .authenticatedContext('edith', {email: 'edith@example.com'})
    .firestore();
  const connieDb = testEnv
    .authenticatedContext('connie', {email: 'connie@example.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('victor', {email: 'victor@example.com'})
    .firestore();

  const draftReleasePath = 'Projects/foo/Releases/rel-draft';
  // Contributor can create, edit, and delete an unscheduled, unpublished release.
  await assertSucceeds(
    setDoc(doc(connieDb, draftReleasePath), {
      id: 'rel-draft',
      docIds: ['Pages/home'],
    })
  );
  await assertSucceeds(
    updateDoc(doc(connieDb, draftReleasePath), {description: 'Launch'})
  );
  // Viewer cannot create or edit releases.
  await assertFails(
    updateDoc(doc(victorDb, draftReleasePath), {description: 'Nope'})
  );
  // Contributor cannot schedule or mark a release as published.
  await assertFails(
    updateDoc(doc(connieDb, draftReleasePath), {scheduledAt: 12345})
  );
  await assertFails(
    updateDoc(doc(connieDb, draftReleasePath), {publishedAt: 12345})
  );
  await assertFails(
    setDoc(doc(connieDb, 'Projects/foo/Releases/rel-sneaky'), {
      scheduledAt: 12345,
    })
  );
  await assertSucceeds(deleteDoc(doc(connieDb, draftReleasePath)));

  // Once scheduled or published by an Editor/Admin, Contributors cannot edit or delete it.
  const scheduledPath = 'Projects/foo/Releases/rel-scheduled';
  await assertSucceeds(
    setDoc(doc(edithDb, scheduledPath), {
      id: 'rel-scheduled',
      docIds: ['Pages/home'],
      scheduledAt: 99999,
    })
  );
  await assertFails(
    updateDoc(doc(connieDb, scheduledPath), {
      docIds: ['Pages/home', 'Pages/sneaky'],
    })
  );
  await assertFails(deleteDoc(doc(connieDb, scheduledPath)));
  await assertSucceeds(
    updateDoc(doc(adamDb, scheduledPath), {publishedAt: 100000})
  );
  await assertFails(
    updateDoc(doc(connieDb, scheduledPath), {description: 'Post-publish'})
  );
  await assertFails(deleteDoc(doc(connieDb, scheduledPath)));
});

test('should allow contributors to edit and sync draft data sources, but not publish or enable auto-publish', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        'edith@example.com': 'EDITOR',
        'connie@example.com': 'CONTRIBUTOR',
        'victor@example.com': 'VIEWER',
      },
    });
  });

  const edithDb = testEnv
    .authenticatedContext('edith', {email: 'edith@example.com'})
    .firestore();
  const connieDb = testEnv
    .authenticatedContext('connie', {email: 'connie@example.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('victor', {email: 'victor@example.com'})
    .firestore();

  const dsPath = 'Projects/foo/DataSources/pricing';
  // Contributor can create, edit, sync draft, and delete unpublished data sources.
  await assertSucceeds(
    setDoc(doc(connieDb, dsPath), {
      id: 'pricing',
      type: 'http',
      url: 'https://example.com/pricing.json',
      cron: {enabled: false, autoPublish: false},
    })
  );
  await assertSucceeds(
    setDoc(doc(connieDb, `${dsPath}/Data/draft`), {data: {price: 10}})
  );
  await assertSucceeds(
    updateDoc(doc(connieDb, dsPath), {syncedAt: 100, syncedBy: 'connie'})
  );
  // Contributor cannot write Data/published, forge publishedAt, or turn on autoPublish.
  await assertFails(
    setDoc(doc(connieDb, `${dsPath}/Data/published`), {data: {price: 10}})
  );
  await assertFails(updateDoc(doc(connieDb, dsPath), {publishedAt: 100}));
  await assertFails(
    updateDoc(doc(connieDb, dsPath), {
      cron: {enabled: true, autoPublish: true},
    })
  );
  await assertFails(
    setDoc(doc(connieDb, 'Projects/foo/DataSources/sneaky'), {
      cron: {enabled: true, autoPublish: true},
    })
  );
  // Viewer cannot write data sources or draft data.
  await assertFails(updateDoc(doc(victorDb, dsPath), {description: 'Nope'}));
  await assertFails(
    setDoc(doc(victorDb, `${dsPath}/Data/draft`), {data: {price: 0}})
  );
  // Contributor can delete an unpublished data source.
  await assertSucceeds(deleteDoc(doc(connieDb, `${dsPath}/Data/draft`)));
  await assertSucceeds(deleteDoc(doc(connieDb, dsPath)));

  // Editor publishes an auto-publishing data source.
  const autoDsPath = 'Projects/foo/DataSources/auto';
  await assertSucceeds(
    setDoc(doc(edithDb, autoDsPath), {
      id: 'auto',
      url: 'https://example.com/a.json',
      publishedAt: 200,
      publishedBy: 'edith@example.com',
      cron: {enabled: true, autoPublish: true},
    })
  );
  await assertSucceeds(
    setDoc(doc(edithDb, `${autoDsPath}/Data/published`), {data: {ok: true}})
  );
  // Contributor can still sync draft metadata on an auto-publishing source,
  // but cannot change its url/config or delete a published source.
  await assertSucceeds(
    updateDoc(doc(connieDb, autoDsPath), {syncedAt: 300, syncedBy: 'connie'})
  );
  await assertFails(
    updateDoc(doc(connieDb, autoDsPath), {url: 'https://evil.example/b.json'})
  );
  await assertFails(deleteDoc(doc(connieDb, autoDsPath)));
});

test('should allow signed-in members to write presence, own profile, preferences, and own AI chats', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        'connie@example.com': 'CONTRIBUTOR',
        'victor@example.com': 'VIEWER',
      },
    });
  });

  const connieDb = testEnv
    .authenticatedContext('connie-uid', {email: 'connie@example.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('victor-uid', {email: 'victor@example.com'})
    .firestore();
  const outsiderDb = testEnv
    .authenticatedContext('outsider-uid', {email: 'outsider@example.com'})
    .firestore();

  // Presence (`Viewers`).
  const viewerPath = 'Projects/foo/Viewers/doc--Pages--home';
  await assertSucceeds(
    setDoc(
      doc(connieDb, viewerPath),
      {'connie@example.com': {email: 'connie@example.com'}},
      {merge: true}
    )
  );
  await assertSucceeds(
    setDoc(
      doc(victorDb, viewerPath),
      {'victor@example.com': {email: 'victor@example.com'}},
      {merge: true}
    )
  );
  await assertFails(
    setDoc(doc(outsiderDb, viewerPath), {
      'outsider@example.com': {email: 'outsider@example.com'},
    })
  );

  // Own user profile (`UserProfiles/{email}`).
  await assertSucceeds(
    setDoc(
      doc(connieDb, 'Projects/foo/UserProfiles/connie@example.com'),
      {email: 'connie@example.com'},
      {merge: true}
    )
  );
  await assertSucceeds(
    setDoc(
      doc(victorDb, 'Projects/foo/UserProfiles/victor@example.com'),
      {email: 'victor@example.com'},
      {merge: true}
    )
  );
  // Cannot write another user's profile.
  await assertFails(
    setDoc(
      doc(connieDb, 'Projects/foo/UserProfiles/victor@example.com'),
      {email: 'victor@example.com'},
      {merge: true}
    )
  );

  // Own user preferences (`Users/{uid}`).
  await assertSucceeds(
    setDoc(
      doc(connieDb, 'Projects/foo/Users/connie-uid'),
      {theme: 'dark'},
      {merge: true}
    )
  );
  await assertSucceeds(
    setDoc(
      doc(victorDb, 'Projects/foo/Users/victor-uid'),
      {theme: 'light'},
      {merge: true}
    )
  );
  // Cannot write another user's preferences, or delete UserProfiles / Users.
  await assertFails(
    setDoc(
      doc(connieDb, 'Projects/foo/Users/victor-uid'),
      {theme: 'dark'},
      {merge: true}
    )
  );
  await assertFails(
    deleteDoc(doc(connieDb, 'Projects/foo/UserProfiles/connie@example.com'))
  );
  await assertFails(deleteDoc(doc(connieDb, 'Projects/foo/Users/connie-uid')));

  // Own AI chats (`AiChats/{chatId}`).
  const connieChat = doc(connieDb, 'Projects/foo/AiChats/chat-1');
  await assertSucceeds(
    setDoc(connieChat, {createdBy: 'connie@example.com', title: 'Hi'})
  );
  await assertSucceeds(
    updateDoc(connieChat, {createdBy: 'connie@example.com', title: 'Updated'})
  );
  // Cannot impersonate another user on create or update, nor overwrite/delete another user's chat.
  await assertFails(
    setDoc(doc(connieDb, 'Projects/foo/AiChats/chat-2'), {
      createdBy: 'victor@example.com',
    })
  );
  await assertFails(
    updateDoc(connieChat, {createdBy: 'victor@example.com', title: 'Hijack'})
  );
  await assertFails(
    updateDoc(doc(victorDb, 'Projects/foo/AiChats/chat-1'), {
      createdBy: 'victor@example.com',
      title: 'Overwrite',
    })
  );
  await assertFails(deleteDoc(doc(victorDb, 'Projects/foo/AiChats/chat-1')));
  await assertSucceeds(deleteDoc(connieChat));
});

test('should allow contributors to edit draft translations and tasks, but not published translations', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'Projects/foo'), {
      roles: {
        'edith@example.com': 'EDITOR',
        'connie@example.com': 'CONTRIBUTOR',
        'victor@example.com': 'VIEWER',
      },
    });
  });

  const edithDb = testEnv
    .authenticatedContext('edith', {email: 'edith@example.com'})
    .firestore();
  const connieDb = testEnv
    .authenticatedContext('connie', {email: 'connie@example.com'})
    .firestore();
  const victorDb = testEnv
    .authenticatedContext('victor', {email: 'victor@example.com'})
    .firestore();

  // Draft translations vs published translations.
  const draftTranslation =
    'Projects/foo/TranslationsManager/draft/Translations/Pages--home:es';
  const publishedTranslation =
    'Projects/foo/TranslationsManager/published/Translations/Pages--home:es';
  await assertSucceeds(setDoc(doc(connieDb, draftTranslation), {strings: {}}));
  await assertFails(setDoc(doc(victorDb, draftTranslation), {strings: {}}));
  await assertSucceeds(
    setDoc(doc(edithDb, publishedTranslation), {strings: {}})
  );
  await assertFails(setDoc(doc(connieDb, publishedTranslation), {strings: {}}));

  // Tasks & task counter.
  await assertSucceeds(
    setDoc(doc(connieDb, 'Projects/foo/Tasks/1'), {title: 'Fix typo'})
  );
  await assertSucceeds(
    setDoc(doc(connieDb, 'Projects/foo/Tasks/1/Comments/c1'), {content: 'Done'})
  );
  await assertSucceeds(
    setDoc(doc(connieDb, 'Projects/foo/Counters/tasks'), {lastTaskId: 1})
  );
  await assertFails(deleteDoc(doc(connieDb, 'Projects/foo/Counters/tasks')));
  await assertFails(
    setDoc(doc(victorDb, 'Projects/foo/Tasks/2'), {title: 'Viewer task'})
  );
  await assertFails(
    setDoc(doc(victorDb, 'Projects/foo/Counters/tasks'), {lastTaskId: 2})
  );

  // v1 Translations (`Translations`).
  await assertSucceeds(
    setDoc(doc(connieDb, 'Projects/foo/Translations/hash1'), {
      source: 'Hello',
      es: 'Hola',
    })
  );
  await assertFails(
    setDoc(doc(victorDb, 'Projects/foo/Translations/hash2'), {
      source: 'World',
    })
  );

  // Asset library (`Assets`).
  const assetRef = doc(connieDb, 'Projects/foo/Assets/asset-1');
  await assertSucceeds(setDoc(assetRef, {type: 'file', name: 'hero.png'}));
  await assertSucceeds(updateDoc(assetRef, {alt: 'Hero image'}));
  await assertSucceeds(getDoc(doc(victorDb, 'Projects/foo/Assets/asset-1')));
  await assertFails(
    setDoc(doc(victorDb, 'Projects/foo/Assets/asset-2'), {
      type: 'file',
      name: 'blocked.png',
    })
  );
  await assertFails(deleteDoc(doc(victorDb, 'Projects/foo/Assets/asset-1')));
  await assertSucceeds(deleteDoc(assetRef));
});

test('storage rules authorize uploads via rootCmsRoles custom claims without Firestore', async () => {
  const adamStorage = testEnv
    .authenticatedContext('adam', {
      email: 'adam@example.com',
      rootCmsRoles: {foo: 'ADMIN', bar: 'VIEWER'},
    })
    .storage();
  const edithStorage = testEnv
    .authenticatedContext('edith', {
      email: 'edith@example.com',
      rootCmsRoles: {foo: 'EDITOR'},
    })
    .storage();
  const connieStorage = testEnv
    .authenticatedContext('connie', {
      email: 'connie@example.com',
      rootCmsRoles: {foo: 'CONTRIBUTOR'},
    })
    .storage();
  const victorStorage = testEnv
    .authenticatedContext('victor', {
      email: 'victor@example.com',
      rootCmsRoles: {foo: 'VIEWER'},
    })
    .storage();
  const noClaimStorage = testEnv
    .authenticatedContext('outsider', {email: 'outsider@example.com'})
    .storage();
  const unauthedStorage = testEnv.unauthenticatedContext().storage();

  // ADMIN, EDITOR, and CONTRIBUTOR can upload, update metadata, and delete under `{site}/uploads/`.
  await assertSucceeds(
    uploadString(ref(adamStorage, 'foo/uploads/a.txt'), 'hello')
  );
  await assertSucceeds(
    updateMetadata(ref(adamStorage, 'foo/uploads/a.txt'), {
      cacheControl: 'public, max-age=31536000',
    })
  );
  await assertSucceeds(
    uploadString(ref(edithStorage, 'foo/uploads/nested/e.txt'), 'hello')
  );
  await assertSucceeds(
    uploadString(ref(connieStorage, 'foo/uploads/c.txt'), 'hello')
  );

  // Public reads are allowed under `{site}/uploads/`.
  await assertSucceeds(getMetadata(ref(unauthedStorage, 'foo/uploads/a.txt')));

  // VIEWER, users without claims, unauthenticated users, other sites, and non-upload paths are denied.
  await assertFails(
    uploadString(ref(victorStorage, 'foo/uploads/v.txt'), 'hello')
  );
  await assertFails(deleteObject(ref(victorStorage, 'foo/uploads/a.txt')));
  await assertFails(
    uploadString(ref(noClaimStorage, 'foo/uploads/o.txt'), 'hello')
  );
  await assertFails(
    uploadString(ref(unauthedStorage, 'foo/uploads/u.txt'), 'hello')
  );
  await assertFails(
    uploadString(ref(adamStorage, 'bar/uploads/b.txt'), 'hello')
  );
  await assertFails(
    uploadString(ref(adamStorage, 'baz/uploads/z.txt'), 'hello')
  );
  await assertFails(
    uploadString(ref(adamStorage, 'foo/private/a.txt'), 'hello')
  );

  // Editors can delete uploaded files.
  await assertSucceeds(deleteObject(ref(adamStorage, 'foo/uploads/a.txt')));
});
