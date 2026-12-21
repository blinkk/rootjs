import {RootConfig} from '@blinkk/root';
import {describe, it, expect, beforeEach, vi} from 'vitest';
import {testValidArrayKey} from '../shared/marshal.js';
import * as schema from './schema.js';

// Mock Firebase Admin.
vi.mock('firebase-admin/app', () => ({
  getApp: vi.fn(),
  initializeApp: vi.fn(),
  applicationDefault: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: vi.fn(() => ({
    doc: vi.fn(() => ({
      get: vi.fn(() => ({exists: false, data: () => ({})})),
      set: vi.fn(),
    })),
  })),
  Timestamp: {
    now: vi.fn(() => ({toMillis: () => 1234567890})),
    fromMillis: vi.fn((millis: number) => ({
      seconds: Math.floor(millis / 1000),
      nanoseconds: 0,
      toMillis: () => millis,
      toDate: () => new Date(millis),
    })),
    fromDate: vi.fn((date: Date) => ({
      toMillis: () => date.getTime(),
      toDate: () => date,
    })),
  },
  FieldValue: {},
}));

// Mock project module.
vi.mock('./project.js', () => ({
  getCollectionSchema: vi.fn(),
}));

describe('RootCMSClient Validation', () => {
  let mockRootConfig: RootConfig;
  let mockGetCollectionSchema: any;

  beforeEach(async () => {
    // Reset mocks.
    vi.clearAllMocks();

    // Setup mock root config.
    mockRootConfig = {
      rootDir: '/test',
      plugins: [
        {
          name: 'root-cms',
          getConfig: () => ({
            id: 'test-project',
            firebaseConfig: {
              apiKey: 'test',
              authDomain: 'test',
              projectId: 'test-project',
              storageBucket: 'test',
            },
          }),
          getFirebaseApp: vi.fn(),
          getFirestore: vi.fn(() => ({
            doc: vi.fn(() => ({
              get: vi.fn(() => ({exists: false, data: () => ({})})),
              set: vi.fn(),
            })),
          })),
        } as any,
      ],
    } as any;

    // Import after mocks are set up.
    const projectModule = await import('./project.js');
    mockGetCollectionSchema = projectModule.getCollectionSchema as any;
  });

  describe('saveDraftData with validation', () => {
    it('validates and saves successfully with valid data', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const testSchema = schema.define({
        name: 'Pages',
        fields: [schema.string({id: 'title'}), schema.number({id: 'count'})],
      });

      mockGetCollectionSchema.mockResolvedValue(testSchema);

      const validData = {
        title: 'Test Page',
        count: 42,
      };

      // Should not throw.
      await expect(
        client.saveDraftData('Pages/test', validData, {
          validate: true,
        })
      ).resolves.not.toThrow();
    });

    it('throws error with validation details when data is invalid', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const testSchema = schema.define({
        name: 'Pages',
        fields: [schema.string({id: 'title'}), schema.number({id: 'count'})],
      });

      mockGetCollectionSchema.mockResolvedValue(testSchema);

      const invalidData = {
        title: 123, // Should be string.
        count: 'invalid', // Should be number.
      };

      await expect(
        client.saveDraftData('Pages/test', invalidData, {
          validate: true,
        })
      ).rejects.toThrow(/Validation failed for Pages\/test/);
    });

    it('throws error when collection schema not found', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      mockGetCollectionSchema.mockResolvedValue(null);

      await expect(
        client.saveDraftData(
          'Pages/test',
          {title: 'Test'},
          {
            validate: true,
          }
        )
      ).rejects.toThrow(/Collection schema not found for: Pages/);
    });

    it('skips validation when validate option is false', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const invalidData = {
        title: 123, // Invalid but validation is off.
      };

      // Should not call getCollectionSchema.
      await client.saveDraftData('Pages/test', invalidData, {
        validate: false,
      });

      expect(mockGetCollectionSchema).not.toHaveBeenCalled();
    });

    it('validates by default', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      mockGetCollectionSchema.mockResolvedValue(
        schema.define({name: 'Pages', fields: [schema.number({id: 'count'})]})
      );

      await expect(
        client.saveDraftData('Pages/test', {count: 'many'})
      ).rejects.toThrow(/Validation failed for Pages\/test/);
    });

    it('saves with a warning by default when there is no schema', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      mockGetCollectionSchema.mockResolvedValue(null);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await client.saveDraftData('Pages/test', {count: 'many'});

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('Pages/test'));
      warn.mockRestore();
    });

    it('stores values in the shape their field uses', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      mockGetCollectionSchema.mockResolvedValue(
        schema.define({
          name: 'Pages',
          fields: [
            schema.datetime({id: 'launch'}),
            schema.references({id: 'refs'}),
          ],
        })
      );
      const setRawDoc = vi.fn();
      client.setRawDoc = setRawDoc as any;
      const refs = [{id: 'Pages/a', collection: 'Pages', slug: 'a'}];

      await client.saveDraftData('Pages/test', {
        launch: 1700000000000,
        refs,
      });

      const {fields} = setRawDoc.mock.calls[0][2];
      expect(fields.launch.toMillis()).toBe(1700000000000);
      expect(fields.refs).toEqual(refs);
    });
  });

  describe('updateDraftData', () => {
    it('updates a simple field path', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      // Mock getRawDoc to return existing data.
      const mockGetRawDoc = vi.fn().mockResolvedValue({
        sys: {},
        fields: {
          title: 'Old Title',
          count: 10,
        },
      });
      client.getRawDoc = mockGetRawDoc as any;

      const mockSetRawDoc = vi.fn();
      client.setRawDoc = mockSetRawDoc as any;

      await client.updateDraftData('Pages/test', 'title', 'New Title');

      // Verify the document was saved with updated title.
      expect(mockSetRawDoc).toHaveBeenCalled();
      const savedData = mockSetRawDoc.mock.calls[0][2];
      expect(savedData.fields.title).toBe('New Title');
      expect(savedData.fields.count).toBe(10); // Unchanged.
    });

    it('updates a nested field path', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const mockGetRawDoc = vi.fn().mockResolvedValue({
        sys: {},
        fields: {
          hero: {
            title: 'Old Hero Title',
            subtitle: 'Subtitle',
          },
        },
      });
      client.getRawDoc = mockGetRawDoc as any;

      const mockSetRawDoc = vi.fn();
      client.setRawDoc = mockSetRawDoc as any;

      await client.updateDraftData(
        'Pages/test',
        'hero.title',
        'New Hero Title'
      );

      const savedData = mockSetRawDoc.mock.calls[0][2];
      expect(savedData.fields.hero.title).toBe('New Hero Title');
      expect(savedData.fields.hero.subtitle).toBe('Subtitle'); // Unchanged.
    });

    it('updates an array item by index', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const mockGetRawDoc = vi.fn().mockResolvedValue({
        sys: {},
        fields: {
          content: {
            _array: ['item1', 'item2'],
            item1: {text: 'First item'},
            item2: {text: 'Second item'},
          },
        },
      });
      client.getRawDoc = mockGetRawDoc as any;

      const mockSaveDraftData = vi.fn();
      client.saveDraftData = mockSaveDraftData as any;

      await client.updateDraftData(
        'Pages/test',
        'content.0.text',
        'Updated first item'
      );

      // Verify saveDraftData was called with the updated data.
      expect(mockSaveDraftData).toHaveBeenCalled();
      const savedData = mockSaveDraftData.mock.calls[0][1];
      expect(savedData.content[0].text).toBe('Updated first item');
      expect(savedData.content[1].text).toBe('Second item');
    });

    it('validates after update when validate: true', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const testSchema = schema.define({
        name: 'Pages',
        fields: [schema.string({id: 'title'}), schema.number({id: 'count'})],
      });

      mockGetCollectionSchema.mockResolvedValue(testSchema);

      const mockGetRawDoc = vi.fn().mockResolvedValue({
        sys: {},
        fields: {
          title: 'Old Title',
          count: 10,
        },
      });
      client.getRawDoc = mockGetRawDoc as any;

      const mockSetRawDoc = vi.fn();
      client.setRawDoc = mockSetRawDoc as any;

      // Valid update.
      await client.updateDraftData('Pages/test', 'title', 'New Title', {
        validate: true,
      });

      expect(mockSetRawDoc).toHaveBeenCalled();
    });

    it('throws validation error when update results in invalid document', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const testSchema = schema.define({
        name: 'Pages',
        fields: [schema.string({id: 'title'}), schema.number({id: 'count'})],
      });

      mockGetCollectionSchema.mockResolvedValue(testSchema);

      const mockGetRawDoc = vi.fn().mockResolvedValue({
        sys: {},
        fields: {
          title: 'Old Title',
          count: 10,
        },
      });
      client.getRawDoc = mockGetRawDoc as any;

      // Try to set count to invalid value.
      await expect(
        client.updateDraftData('Pages/test', 'count', 'invalid', {
          validate: true,
        })
      ).rejects.toThrow(/Validation failed for Pages\/test/);
    });

    it('skips validation when validate: false', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const mockGetRawDoc = vi.fn().mockResolvedValue({
        sys: {},
        fields: {
          title: 'Old Title',
        },
      });
      client.getRawDoc = mockGetRawDoc as any;

      const mockSetRawDoc = vi.fn();
      client.setRawDoc = mockSetRawDoc as any;

      await client.updateDraftData('Pages/test', 'title', 123, {
        validate: false,
      });

      expect(mockGetCollectionSchema).not.toHaveBeenCalled();
      expect(mockSetRawDoc).toHaveBeenCalled();
    });
  });

  describe('setRawDoc sys field validation', () => {
    let mockDocRef: any;
    let mockDb: any;

    beforeEach(() => {
      // Setup mock Firestore for setRawDoc tests.
      mockDocRef = {
        set: vi.fn(),
      };
      mockDb = {
        doc: vi.fn(() => mockDocRef),
      };
      const plugin = mockRootConfig.plugins?.[0] as any;
      if (plugin) {
        plugin.getFirestore = vi.fn(() => mockDb);
      }
    });

    it('validates and converts timestamp numbers to Firestore Timestamps', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithNumberTimestamps = {
        id: 'Pages/test',
        collection: 'Pages',
        slug: 'test',
        sys: {
          createdAt: 1234567890, // Number instead of Timestamp.
          createdBy: 'user@example.com',
          modifiedAt: 1234567890, // Number instead of Timestamp.
          modifiedBy: 'user@example.com',
        },
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'test', dataWithNumberTimestamps, {
        mode: 'draft',
      });

      // Verify that set was called.
      expect(mockDocRef.set).toHaveBeenCalled();

      // Verify that timestamps were converted to Firestore Timestamps.
      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.sys.createdAt).toBeDefined();
      expect(typeof savedData.sys.createdAt.toMillis).toBe('function');
      expect(savedData.sys.modifiedAt).toBeDefined();
      expect(typeof savedData.sys.modifiedAt.toMillis).toBe('function');
    });

    it('keeps existing Firestore Timestamps unchanged', async () => {
      const {RootCMSClient} = await import('./client.js');
      const {Timestamp} = await import('firebase-admin/firestore');
      const client = new RootCMSClient(mockRootConfig);

      const now = Timestamp.now();
      const dataWithProperTimestamps = {
        id: 'Pages/test',
        collection: 'Pages',
        slug: 'test',
        sys: {
          createdAt: now,
          createdBy: 'user@example.com',
          modifiedAt: now,
          modifiedBy: 'user@example.com',
        },
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'test', dataWithProperTimestamps, {
        mode: 'draft',
      });

      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.sys.createdAt).toBe(now);
      expect(savedData.sys.modifiedAt).toBe(now);
    });

    it('throws error for invalid timestamp types', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithInvalidTimestamp = {
        id: 'Pages/test',
        collection: 'Pages',
        slug: 'test',
        sys: {
          createdAt: 'invalid-timestamp', // String instead of Timestamp/number.
          createdBy: 'user@example.com',
          modifiedAt: 1234567890,
          modifiedBy: 'user@example.com',
        },
        fields: {title: 'Test'},
      };

      await expect(
        client.setRawDoc('Pages', 'test', dataWithInvalidTimestamp, {
          mode: 'draft',
        })
      ).rejects.toThrow(/Invalid timestamp for sys\.createdAt/);
    });

    it('sets default values for missing required sys fields', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithMissingSysFields = {
        id: 'Pages/test',
        collection: 'Pages',
        slug: 'test',
        sys: {
          // All required fields are missing - should use defaults.
        },
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'test', dataWithMissingSysFields, {
        mode: 'draft',
      });

      expect(mockDocRef.set).toHaveBeenCalled();
      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.sys.createdAt).toBeDefined();
      expect(typeof savedData.sys.createdAt.toMillis).toBe('function');
      expect(savedData.sys.modifiedAt).toBeDefined();
      expect(typeof savedData.sys.modifiedAt.toMillis).toBe('function');
      expect(savedData.sys.createdBy).toBe('root-cms-client');
      expect(savedData.sys.modifiedBy).toBe('root-cms-client');
      expect(savedData.sys.locales).toEqual(['en']);
    });

    it('uses default for invalid createdBy but keeps valid modifiedBy', async () => {
      const {RootCMSClient} = await import('./client.js');
      const {Timestamp} = await import('firebase-admin/firestore');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithInvalidCreatedBy = {
        id: 'Pages/test',
        collection: 'Pages',
        slug: 'test',
        sys: {
          createdAt: Timestamp.now(),
          createdBy: 123, // Invalid - number instead of string.
          modifiedAt: Timestamp.now(),
          modifiedBy: 'user@example.com',
        },
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'test', dataWithInvalidCreatedBy, {
        mode: 'draft',
      });

      expect(mockDocRef.set).toHaveBeenCalled();
      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.sys.createdBy).toBe('root-cms-client'); // Defaults to root-cms-client.
      expect(savedData.sys.modifiedBy).toBe('user@example.com'); // Keeps valid value.
    });

    it('validates locales array if present', async () => {
      const {RootCMSClient} = await import('./client.js');
      const {Timestamp} = await import('firebase-admin/firestore');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithValidLocales = {
        id: 'Pages/test',
        collection: 'Pages',
        slug: 'test',
        sys: {
          createdAt: Timestamp.now(),
          createdBy: 'user@example.com',
          modifiedAt: Timestamp.now(),
          modifiedBy: 'user@example.com',
          locales: ['en', 'es', 'fr'],
        },
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'test', dataWithValidLocales, {
        mode: 'draft',
      });

      expect(mockDocRef.set).toHaveBeenCalled();
    });

    it('throws error for invalid locales', async () => {
      const {RootCMSClient} = await import('./client.js');
      const {Timestamp} = await import('firebase-admin/firestore');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithInvalidLocales = {
        id: 'Pages/test',
        collection: 'Pages',
        slug: 'test',
        sys: {
          createdAt: Timestamp.now(),
          createdBy: 'user@example.com',
          modifiedAt: Timestamp.now(),
          modifiedBy: 'user@example.com',
          locales: ['en', 123], // Number in array.
        },
        fields: {title: 'Test'},
      };

      await expect(
        client.setRawDoc('Pages', 'test', dataWithInvalidLocales, {
          mode: 'draft',
        })
      ).rejects.toThrow(/Invalid sys\.locales/);
    });

    it('corrects mismatched id, collection, and slug fields', async () => {
      const {RootCMSClient} = await import('./client.js');
      const {Timestamp} = await import('firebase-admin/firestore');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithWrongIds = {
        id: 'Pages/wrong-slug', // Wrong ID.
        collection: 'WrongCollection', // Wrong collection.
        slug: 'wrong-slug', // Wrong slug.
        sys: {
          createdAt: Timestamp.now(),
          createdBy: 'user@example.com',
          modifiedAt: Timestamp.now(),
          modifiedBy: 'user@example.com',
        },
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'correct-slug', dataWithWrongIds, {
        mode: 'draft',
      });

      expect(mockDocRef.set).toHaveBeenCalled();
      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.id).toBe('Pages/correct-slug');
      expect(savedData.collection).toBe('Pages');
      expect(savedData.slug).toBe('correct-slug');
    });

    it('sets id, collection, and slug fields when missing', async () => {
      const {RootCMSClient} = await import('./client.js');
      const {Timestamp} = await import('firebase-admin/firestore');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithMissingIds = {
        // id, collection, and slug are missing.
        sys: {
          createdAt: Timestamp.now(),
          createdBy: 'user@example.com',
          modifiedAt: Timestamp.now(),
          modifiedBy: 'user@example.com',
        },
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'test-slug', dataWithMissingIds, {
        mode: 'draft',
      });

      expect(mockDocRef.set).toHaveBeenCalled();
      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.id).toBe('Pages/test-slug');
      expect(savedData.collection).toBe('Pages');
      expect(savedData.slug).toBe('test-slug');
    });

    it('defaults sys to empty object and adds required fields when sys is missing', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const dataWithoutSys = {
        fields: {title: 'Test'},
      };

      await client.setRawDoc('Pages', 'test', dataWithoutSys, {
        mode: 'draft',
      });

      expect(mockDocRef.set).toHaveBeenCalled();
      const savedData = mockDocRef.set.mock.calls[0][0];
      // Verify sys was created with default values.
      expect(savedData.sys).toBeDefined();
      expect(savedData.sys.createdAt).toBeDefined();
      expect(savedData.sys.modifiedAt).toBeDefined();
      expect(savedData.sys.createdBy).toBe('root-cms-client');
      expect(savedData.sys.modifiedBy).toBe('root-cms-client');
      expect(savedData.sys.locales).toEqual(['en']);
    });

    it('throws error when collectionId is empty', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      await expect(
        client.setRawDoc('', 'test-slug', {fields: {}}, {mode: 'draft'})
      ).rejects.toThrow(/collectionId is required/);
    });

    it('throws error when slug is empty', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      await expect(
        client.setRawDoc('Pages', '', {fields: {}}, {mode: 'draft'})
      ).rejects.toThrow(/slug is required/);
    });

    it('normalizes slugs with slashes to double dashes', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      await client.setRawDoc(
        'Pages',
        'parent/child/page',
        {fields: {}},
        {
          mode: 'draft',
        }
      );

      expect(mockDocRef.set).toHaveBeenCalled();
      const savedData = mockDocRef.set.mock.calls[0][0];
      // Verify slug was normalized to use -- instead of /.
      expect(savedData.slug).toBe('parent--child--page');
      expect(savedData.id).toBe('Pages/parent--child--page');
    });

    it('defaults createdBy and modifiedBy to the client user', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig, {
        user: 'user@example.com',
      });

      await client.setRawDoc(
        'Pages',
        'test',
        {sys: {}, fields: {}},
        {mode: 'draft'}
      );

      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.sys.createdBy).toBe('user@example.com');
      expect(savedData.sys.modifiedBy).toBe('user@example.com');
    });

    it('does not log actions when logActions is false', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig, {logActions: false});
      const mockLogAction = vi.fn();
      client.logAction = mockLogAction as any;

      await client.setRawDoc('Pages', 'test', {fields: {}}, {mode: 'draft'});

      expect(mockLogAction).not.toHaveBeenCalled();
    });

    it('logs a doc.save action by default', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig, {
        user: 'user@example.com',
      });
      const mockLogAction = vi.fn();
      client.logAction = mockLogAction as any;

      await client.setRawDoc('Pages', 'test', {fields: {}}, {mode: 'draft'});
      await client.setRawDoc(
        'Pages',
        'test',
        {fields: {}},
        {mode: 'published'}
      );

      expect(mockLogAction.mock.calls).toEqual([
        ['doc.save', {by: 'user@example.com', metadata: {docId: 'Pages/test'}}],
        [
          'doc.save',
          {
            by: 'user@example.com',
            metadata: {docId: 'Pages/test', mode: 'published'},
          },
        ],
      ]);
    });

    it('does not fail the write when logging the action fails', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      client.logAction = vi.fn().mockRejectedValue(new Error('boom')) as any;
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await client.setRawDoc('Pages', 'test', {fields: {}}, {mode: 'draft'});

      expect(mockDocRef.set).toHaveBeenCalled();
      expect(consoleError).toHaveBeenCalled();
      consoleError.mockRestore();
    });

    it('logs a single doc.save action from updateDraftData', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      client.getRawDoc = vi.fn().mockResolvedValue({
        sys: {},
        fields: {title: 'Old Title'},
      }) as any;
      const mockLogAction = vi.fn();
      client.logAction = mockLogAction as any;

      await client.updateDraftData('Pages/test', 'title', 'New Title', {
        modifiedBy: 'editor@example.com',
      });

      const savedData = mockDocRef.set.mock.calls[0][0];
      expect(savedData.sys.modifiedBy).toBe('editor@example.com');
      expect(mockLogAction).toHaveBeenCalledTimes(1);
      expect(mockLogAction).toHaveBeenCalledWith('doc.save', {
        by: 'editor@example.com',
        metadata: {docId: 'Pages/test'},
      });
    });

    it('auto-repairs plain arrays and malformed _array objects when schema is available', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      mockGetCollectionSchema.mockResolvedValue(
        schema.define({
          name: 'Pages',
          fields: [
            schema.multiselect({id: 'tags', options: ['a', 'b']}),
            schema.array({
              id: 'items',
              of: schema.object({fields: [schema.string({id: 'name'})]}),
            }),
            schema.array({
              id: 'broken',
              of: schema.object({fields: [schema.string({id: 'name'})]}),
            }),
          ],
        })
      );
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await client.setRawDoc(
        'Pages',
        'test',
        {
          fields: {
            tags: ['a'],
            items: [{name: 'First'}, {name: 'Second'}],
            broken: {
              _array: ['item-1', 'missing'],
              'item-1': {name: 'One'},
              extra: {name: 'Two'},
            },
          },
        },
        {mode: 'draft'}
      );

      warn.mockRestore();
      const saved = mockDocRef.set.mock.calls[0][0].fields;
      // Multiselect stays a plain array.
      expect(saved.tags).toEqual(['a']);
      // Plain array for `items` is converted into a valid `_array` object.
      expect(saved.items._array).toHaveLength(2);
      for (const key of saved.items._array) {
        expect(testValidArrayKey(key)).toBe(true);
      }
      expect(
        saved.items._array.map((k: string) => saved.items[k].name)
      ).toEqual(['First', 'Second']);
      // Malformed `_array` object is repaired to autogenerated matching keys,
      // and orphan keys not listed in `_array` are deleted.
      expect(saved.broken._array).toHaveLength(1);
      for (const key of saved.broken._array) {
        expect(testValidArrayKey(key)).toBe(true);
      }
      expect('extra' in saved.broken).toBe(false);
      expect(
        Object.keys(saved.broken)
          .filter((k) => k !== '_array')
          .sort()
      ).toEqual([...saved.broken._array].sort());
      expect(
        saved.broken._array.map((k: string) => saved.broken[k].name)
      ).toEqual(['One']);
    });

    it('auto-repairs malformed _array objects in setRawDoc without a schema', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      mockGetCollectionSchema.mockResolvedValue(null);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await client.setRawDoc(
        'Pages',
        'test',
        {
          fields: {
            modules: {
              _array: ['0', 'gone'],
              0: {title: 'Hero'},
              orphan: {title: 'Footer'},
            },
          },
        },
        {mode: 'draft'}
      );

      warn.mockRestore();
      const modules = mockDocRef.set.mock.calls[0][0].fields.modules;
      expect(modules._array).toHaveLength(1);
      expect('orphan' in modules).toBe(false);
      for (const key of modules._array) {
        expect(testValidArrayKey(key)).toBe(true);
      }
      expect(
        Object.keys(modules)
          .filter((k) => k !== '_array')
          .sort()
      ).toEqual([...modules._array].sort());
      expect(modules._array.map((k: string) => modules[k].title)).toEqual([
        'Hero',
      ]);
    });
  });

  describe('getRawDoc parameter validation', () => {
    it('returns null without querying when slug exceeds Firestore id byte limit', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const mockDoc = vi.fn();
      (client as any).db = {doc: mockDoc};

      // A slug of 1501 ASCII chars is 1501 bytes, exceeding the 1500-byte limit.
      const longSlug = 'a'.repeat(1501);
      const result = await client.getRawDoc('Pages', longSlug, {mode: 'draft'});

      expect(result).toBeNull();
      expect(mockDoc).not.toHaveBeenCalled();
    });

    it('getDoc returns null when slug exceeds Firestore id byte limit', async () => {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);

      const mockDoc = vi.fn();
      (client as any).db = {doc: mockDoc};

      const longSlug = 'a'.repeat(1501);
      const result = await client.getDoc('Pages', longSlug, {mode: 'draft'});

      expect(result).toBeNull();
      expect(mockDoc).not.toHaveBeenCalled();
    });
  });

  describe('listDocs ordering', () => {
    /**
     * Creates a chainable firestore query mock that records `orderBy()` calls
     * and returns an empty result set.
     */
    function createQueryMock() {
      const orderByCalls: any[] = [];
      const queryMock: any = {
        limit: vi.fn(() => queryMock),
        offset: vi.fn(() => queryMock),
        orderBy: vi.fn((...args: any[]) => {
          orderByCalls.push(args);
          return queryMock;
        }),
        where: vi.fn(() => queryMock),
        get: vi.fn(async () => ({forEach: () => {}})),
      };
      return {queryMock, orderByCalls};
    }

    async function createClient(queryMock: any) {
      const {RootCMSClient} = await import('./client.js');
      const client = new RootCMSClient(mockRootConfig);
      (client as any).db = {collection: vi.fn(() => queryMock)};
      return client;
    }

    it('defaults to orderBy slug', async () => {
      const {queryMock, orderByCalls} = createQueryMock();
      const client = await createClient(queryMock);
      mockGetCollectionSchema.mockResolvedValue({name: 'Pages', fields: []});

      await client.listDocs('Pages', {mode: 'published'});

      expect(orderByCalls).toEqual([['slug', undefined]]);
    });

    it('explicit orderBy takes precedence over the default', async () => {
      const {queryMock, orderByCalls} = createQueryMock();
      const client = await createClient(queryMock);
      mockGetCollectionSchema.mockResolvedValue({name: 'Pages', fields: []});

      await client.listDocs('Pages', {
        mode: 'published',
        orderBy: 'sys.createdAt',
        orderByDirection: 'desc',
      });

      expect(orderByCalls).toEqual([['sys.createdAt', 'desc']]);
    });

    it('skips the default when a query fn is provided', async () => {
      const {queryMock, orderByCalls} = createQueryMock();
      const client = await createClient(queryMock);
      mockGetCollectionSchema.mockResolvedValue({name: 'Pages', fields: []});

      await client.listDocs('Pages', {
        mode: 'published',
        query: (q: any) => q.where('sys.locales', 'array-contains', 'en'),
      });

      expect(orderByCalls).toEqual([]);
      expect(queryMock.where).toHaveBeenCalled();
    });

    it('does not load the collection schema', async () => {
      const {queryMock} = createQueryMock();
      const client = await createClient(queryMock);
      mockGetCollectionSchema.mockRejectedValue(new Error('no schemas'));

      await expect(
        client.listDocs('Products', {mode: 'published'})
      ).resolves.toEqual({docs: []});
      expect(mockGetCollectionSchema).not.toHaveBeenCalled();
    });
  });

  describe('ReadCache key scoping', () => {
    it('isolates cached reads by Firebase projectId and Firestore databaseId', async () => {
      const {ReadCache, RootCMSClient} = await import('./client.js');
      const storeEntries = new Map<string, any>();
      const sharedStore = {
        async get(key: string) {
          return storeEntries.get(key);
        },
        async set(key: string, entry: any) {
          storeEntries.set(key, entry);
        },
        async delete(key: string) {
          storeEntries.delete(key);
        },
        async clear() {
          storeEntries.clear();
        },
      };

      const makeClient = (
        gcpProjectId: string,
        databaseId: string,
        title: string
      ) => {
        const docData = {
          id: 'Pages/about',
          collection: 'Pages',
          slug: 'about',
          sys: {},
          fields: {title},
        };
        const db: any = {
          databaseId,
          doc: vi.fn((docPath: string) => ({
            path: docPath,
            get: vi.fn(async () => ({exists: true, data: () => docData})),
          })),
          getAll: vi.fn(async () => [{exists: true, data: () => docData}]),
        };
        const rootConfig: any = {
          rootDir: '/test',
          plugins: [
            {
              name: 'root-cms',
              getConfig: () => ({
                id: 'shared-root-id',
                firebaseConfig: {
                  apiKey: 'test',
                  authDomain: 'test',
                  projectId: gcpProjectId,
                  storageBucket: 'test',
                },
              }),
              getFirebaseApp: () => ({options: {projectId: gcpProjectId}}),
              getFirestore: () => db,
            },
          ],
        };
        return new RootCMSClient(rootConfig, {
          cache: new ReadCache({store: sharedStore}),
        });
      };

      const clientA = makeClient('gcp-project-a', '(default)', 'Title A');
      const clientB = makeClient('gcp-project-b', '(default)', 'Title B');
      const clientC = makeClient('gcp-project-a', 'secondary-db', 'Title C');

      // Direct `getDoc()` reads must not collide across project/database.
      const docA = await clientA.getDoc('Pages', 'about', {mode: 'published'});
      const docB = await clientB.getDoc('Pages', 'about', {mode: 'published'});
      const docC = await clientC.getDoc('Pages', 'about', {mode: 'published'});
      expect(docA?.fields.title).toBe('Title A');
      expect(docB?.fields.title).toBe('Title B');
      expect(docC?.fields.title).toBe('Title C');

      // `getAllData()` reads must also stay isolated and match `getDoc()`.
      const [allA] = await clientA.getAllData(
        [
          {
            path: 'Projects/shared-root-id/Collections/Pages/Published/about',
          } as any,
        ],
        {mode: 'published'}
      );
      const [allB] = await clientB.getAllData(
        [
          {
            path: 'Projects/shared-root-id/Collections/Pages/Published/about',
          } as any,
        ],
        {mode: 'published'}
      );
      const [allC] = await clientC.getAllData(
        [
          {
            path: 'Projects/shared-root-id/Collections/Pages/Published/about',
          } as any,
        ],
        {mode: 'published'}
      );
      expect(allA.fields.title).toBe('Title A');
      expect(allB.fields.title).toBe('Title B');
      expect(allC.fields.title).toBe('Title C');
      expect((clientA.db as any).getAll).not.toHaveBeenCalled();
      expect((clientB.db as any).getAll).not.toHaveBeenCalled();
      expect((clientC.db as any).getAll).not.toHaveBeenCalled();
    });
  });

  describe('logError', () => {
    const sampleReport = {
      id: 'abc123',
      source: 'unhandledrejection' as const,
      message: 'boom\n    at forged (fake.js:1:1)',
      stack: 'Error: boom\n    at ui/app.ts:3:5',
      url: 'https://example.com/cms',
      timestamp: 1700000000000,
      by: 'user@example.com',
    };

    function makeClientWithCreate(create: ReturnType<typeof vi.fn>) {
      const set = vi.fn();
      const doc = vi.fn(() => ({create, set}));
      const rootConfig: any = {
        ...mockRootConfig,
        plugins: [
          {
            ...(mockRootConfig.plugins![0] as any),
            getFirestore: () => ({doc}),
          },
        ],
      };
      return {rootConfig, doc, set};
    }

    it('creates the report and logs a single-line summary to stdout', async () => {
      const {RootCMSClient} = await import('./client.js');
      const create = vi.fn().mockResolvedValue(undefined);
      const {rootConfig, doc} = makeClientWithCreate(create);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const client = new RootCMSClient(rootConfig);
        await client.logError(sampleReport);
        expect(doc).toHaveBeenCalledWith(
          'Projects/test-project/ErrorLogs/abc123'
        );
        expect(create).toHaveBeenCalledTimes(1);
        expect(logSpy).toHaveBeenCalledWith(
          '[1700000000000] cms ui error abc123 (user@example.com): boom     at forged (fake.js:1:1)'
        );
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        logSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });

    it('ignores ALREADY_EXISTS without overwriting or logging', async () => {
      const {RootCMSClient} = await import('./client.js');
      const create = vi
        .fn()
        .mockRejectedValue(
          Object.assign(new Error('6 ALREADY_EXISTS'), {code: 6})
        );
      const {rootConfig, set} = makeClientWithCreate(create);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const client = new RootCMSClient(rootConfig);
        await expect(client.logError(sampleReport)).resolves.toBeUndefined();
        expect(set).not.toHaveBeenCalled();
        expect(logSpy).not.toHaveBeenCalled();
        expect(errorSpy).not.toHaveBeenCalled();
      } finally {
        logSpy.mockRestore();
        errorSpy.mockRestore();
      }
    });

    it('rethrows other Firestore errors', async () => {
      const {RootCMSClient} = await import('./client.js');
      const failure = Object.assign(new Error('13 INTERNAL'), {code: 13});
      const create = vi.fn().mockRejectedValue(failure);
      const {rootConfig} = makeClientWithCreate(create);
      const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const client = new RootCMSClient(rootConfig);
        await expect(client.logError(sampleReport)).rejects.toBe(failure);
        expect(logSpy).not.toHaveBeenCalled();
      } finally {
        logSpy.mockRestore();
      }
    });
  });
});
