import {beforeEach, describe, expect, it, vi} from 'vitest';
import {MultiBatch} from './batch.js';

const mockDb = {type: 'mock-db'};

// Mock firebase/firestore. Each call to `writeBatch()` returns a new mock
// batch that records its writes so tests can verify how writes are
// distributed across the underlying batches.
interface MockBatch {
  set: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  commit: ReturnType<typeof vi.fn>;
  numWrites: () => number;
}

const mockBatches: MockBatch[] = [];
const commitOrder: number[] = [];

vi.mock('firebase/firestore', () => ({
  writeBatch: () => {
    const index = mockBatches.length;
    const batch: MockBatch = {
      set: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      commit: vi.fn(async () => {
        commitOrder.push(index);
      }),
      numWrites: () =>
        batch.set.mock.calls.length +
        batch.update.mock.calls.length +
        batch.delete.mock.calls.length,
    };
    mockBatches.push(batch);
    return batch;
  },
}));

describe('MultiBatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBatches.length = 0;
    commitOrder.length = 0;
  });

  it('uses a single underlying batch for a small number of writes', async () => {
    const batch = new MultiBatch(mockDb as any);
    batch.update('ref-1' as any, {foo: 1});
    batch.set('ref-2' as any, {bar: 2});
    batch.delete('ref-3' as any);
    await batch.commit();

    expect(mockBatches).toHaveLength(1);
    expect(mockBatches[0].update).toHaveBeenCalledWith('ref-1', {foo: 1});
    expect(mockBatches[0].set).toHaveBeenCalledWith('ref-2', {bar: 2});
    expect(mockBatches[0].delete).toHaveBeenCalledWith('ref-3');
    expect(mockBatches[0].commit).toHaveBeenCalledTimes(1);
  });

  it('splits writes across multiple batches when exceeding the limit', async () => {
    const batch = new MultiBatch(mockDb as any, {maxWritesPerBatch: 10});
    for (let i = 0; i < 25; i++) {
      batch.set(`ref-${i}` as any, {i});
    }
    await batch.commit();

    // 25 writes with a limit of 10 => batches of 10 + 10 + 5.
    expect(mockBatches).toHaveLength(3);
    expect(mockBatches[0].numWrites()).toBe(10);
    expect(mockBatches[1].numWrites()).toBe(10);
    expect(mockBatches[2].numWrites()).toBe(5);
    mockBatches.forEach((b) => expect(b.commit).toHaveBeenCalledTimes(1));
  });

  it('commits underlying batches sequentially in insertion order', async () => {
    const batch = new MultiBatch(mockDb as any, {maxWritesPerBatch: 2});
    for (let i = 0; i < 6; i++) {
      batch.set(`ref-${i}` as any, {i});
    }
    await batch.commit();

    expect(commitOrder).toEqual([0, 1, 2]);
  });

  it('keeps grouped writes in the same batch with ensureCapacity()', async () => {
    const batch = new MultiBatch(mockDb as any, {maxWritesPerBatch: 10});
    // Add 3 groups of 4 writes each. Without ensureCapacity, the 3rd group
    // would straddle batches (8 + 2 in the first batch, 2 in the second).
    for (let group = 0; group < 3; group++) {
      batch.ensureCapacity(4);
      for (let i = 0; i < 4; i++) {
        batch.set(`ref-${group}-${i}` as any, {group, i});
      }
    }
    await batch.commit();

    expect(mockBatches).toHaveLength(2);
    // Groups 1-2 fit in the first batch, group 3 rolls to a new batch.
    expect(mockBatches[0].numWrites()).toBe(8);
    expect(mockBatches[1].numWrites()).toBe(4);
  });

  it('does not create an empty leading batch when ensureCapacity() is called first', async () => {
    const batch = new MultiBatch(mockDb as any, {maxWritesPerBatch: 10});
    batch.ensureCapacity(4);
    batch.set('ref-1' as any, {foo: 1});
    await batch.commit();

    expect(mockBatches).toHaveLength(1);
    expect(mockBatches[0].numWrites()).toBe(1);
  });

  it('commits nothing when no writes were added', async () => {
    const batch = new MultiBatch(mockDb as any);
    await batch.commit();
    expect(mockBatches).toHaveLength(0);
  });

  it('stops committing subsequent batches when a commit fails', async () => {
    const batch = new MultiBatch(mockDb as any, {maxWritesPerBatch: 2});
    for (let i = 0; i < 6; i++) {
      batch.set(`ref-${i}` as any, {i});
    }
    mockBatches[1].commit.mockRejectedValueOnce(new Error('commit failed'));

    await expect(batch.commit()).rejects.toThrow('commit failed');
    expect(mockBatches[0].commit).toHaveBeenCalledTimes(1);
    expect(mockBatches[1].commit).toHaveBeenCalledTimes(1);
    // The batch after the failed one is never committed.
    expect(mockBatches[2].commit).not.toHaveBeenCalled();
  });

  it('splits writes across batches when exceeding the index-entry budget', async () => {
    // Each payload has 100 leaf fields => ~202 estimated index entries.
    // With a budget of 500 index entries, at most 2 writes fit per batch.
    const makeNestedPayload = (idx: number) => {
      const fields: Record<string, string> = {};
      for (let i = 0; i < 100; i++) {
        fields[`k${i}`] = `value-${idx}-${i}`;
      }
      return {fields};
    };

    const batch = new MultiBatch(mockDb as any, {
      maxWritesPerBatch: 400,
      maxIndexEntriesPerBatch: 500,
    });
    for (let i = 0; i < 5; i++) {
      batch.set(
        {path: `Projects/p/Collections/pages/Published/doc-${i}`} as any,
        makeNestedPayload(i)
      );
    }
    await batch.commit();

    expect(mockBatches).toHaveLength(3);
    expect(mockBatches[0].numWrites()).toBe(2);
    expect(mockBatches[1].numWrites()).toBe(2);
    expect(mockBatches[2].numWrites()).toBe(1);
  });

  it('splits writes across batches when exceeding the byte budget', async () => {
    // One large string field has few index entries, so splitting must happen
    // on the byte budget.
    const bigText = 'x'.repeat(20_000);
    const batch = new MultiBatch(mockDb as any, {
      maxWritesPerBatch: 400,
      maxIndexEntriesPerBatch: 10_000,
      maxBytesPerBatch: 50_000,
    });
    for (let i = 0; i < 5; i++) {
      batch.set(
        {path: `Projects/p/Collections/pages/Published/doc-${i}`} as any,
        {
          body: bigText,
        }
      );
    }
    await batch.commit();

    expect(mockBatches.length).toBeGreaterThanOrEqual(3);
    mockBatches.forEach((b) => expect(b.numWrites()).toBeLessThanOrEqual(2));
  });

  it('keeps writes inside group() atomic when rolling over on index entries', async () => {
    const makePayload = (numFields: number) => {
      const fields: Record<string, string> = {};
      for (let i = 0; i < numFields; i++) {
        fields[`f${i}`] = `v${i}`;
      }
      return {fields};
    };

    // Each group has 2 writes of 100 leaves (~404 entries total). Budget of 600
    // fits 1 group per batch, never splitting the 2 writes across batches.
    const batch = new MultiBatch(mockDb as any, {
      maxIndexEntriesPerBatch: 600,
    });
    for (let g = 0; g < 3; g++) {
      batch.group((b) => {
        b.set(`published-${g}` as any, makePayload(100));
        b.set(`snapshot-${g}` as any, makePayload(100));
      });
    }
    await batch.commit();

    expect(mockBatches).toHaveLength(3);
    mockBatches.forEach((b) => expect(b.numWrites()).toBe(2));
  });

  it('splits sub-groups in addAtomicGroups() when a single doc exceeds the budget', async () => {
    const makePayload = (numFields: number) => {
      const fields: Record<string, string> = {};
      for (let i = 0; i < numFields; i++) {
        fields[`f${i}`] = `v${i}`;
      }
      return {fields};
    };

    // Core (published + snapshot = ~404 entries) + version (~202 entries)
    // = ~606 entries > budget of 500, so core stays atomic in batch 0 and
    // version splits cleanly into batch 1.
    const batch = new MultiBatch(mockDb as any, {
      maxIndexEntriesPerBatch: 500,
    });
    batch.addAtomicGroups([
      (b) => {
        b.set('published-0' as any, makePayload(100));
        b.set('snapshot-0' as any, makePayload(100));
      },
      (b) => {
        b.set('version-0' as any, makePayload(100));
      },
    ]);
    await batch.commit();

    expect(mockBatches).toHaveLength(2);
    expect(mockBatches[0].numWrites()).toBe(2);
    expect(mockBatches[1].numWrites()).toBe(1);
  });

  it('counts deletedData index entries toward the batch budget on delete()', async () => {
    const deletedDoc: Record<string, string> = {};
    for (let i = 0; i < 100; i++) {
      deletedDoc[`f${i}`] = `v${i}`;
    }

    const batch = new MultiBatch(mockDb as any, {
      maxIndexEntriesPerBatch: 500,
    });
    for (let i = 0; i < 5; i++) {
      batch.delete(`ref-${i}` as any, deletedDoc);
    }
    await batch.commit();

    expect(mockBatches).toHaveLength(3);
    expect(mockBatches[0].numWrites()).toBe(2);
    expect(mockBatches[1].numWrites()).toBe(2);
    expect(mockBatches[2].numWrites()).toBe(1);
  });
});
