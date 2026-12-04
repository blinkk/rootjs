import {
  DocumentData,
  DocumentReference,
  Firestore,
  PartialWithFieldValue,
  SetOptions,
  UpdateData,
  WriteBatch,
  writeBatch,
} from 'firebase/firestore';
import {
  BatchLimits,
  BatchWriteCost,
  EMPTY_BATCH_COST,
  addBatchCost,
  estimateDeleteCost,
  estimateWriteCost,
  exceedsBatchLimits,
  getDocRefPath,
  resolveBatchLimits,
} from '../../shared/firestore-batch.js';

type PendingBatchOp =
  | {
      type: 'set';
      ref: DocumentReference;
      data: PartialWithFieldValue<DocumentData>;
      options?: SetOptions;
    }
  | {
      type: 'update';
      ref: DocumentReference;
      data: UpdateData<DocumentData>;
    }
  | {
      type: 'delete';
      ref: DocumentReference;
    };

interface OpCollector {
  ops: PendingBatchOp[];
  cost: BatchWriteCost;
}

/**
 * A wrapper around firestore's `WriteBatch` that automatically splits writes
 * across multiple underlying batches whenever adding a write or atomic group
 * would exceed firestore's per-batch limits (write count, single-field index
 * entries, or total transaction size). This allows callers (e.g. release
 * publishing) to batch an arbitrary number of large documents without hitting
 * Firestore's `Transaction too big` limit.
 *
 * Note that while each underlying batch is committed atomically, atomicity is
 * NOT guaranteed across batches. Batches are committed sequentially in the
 * order writes were added, so callers should add writes in an order where a
 * partial failure leaves the system in a retryable state (e.g. add a "status"
 * write last so it only commits after everything else succeeded).
 */
export class MultiBatch {
  private readonly db: Firestore;
  private readonly limits: Required<BatchLimits>;
  private batches: WriteBatch[] = [];
  private currentCost: BatchWriteCost = {...EMPTY_BATCH_COST};
  private collectorStack: OpCollector[] = [];

  constructor(db: Firestore, options?: BatchLimits) {
    this.db = db;
    this.limits = resolveBatchLimits(options);
  }

  /**
   * Starts a new underlying batch if the current one doesn't have capacity
   * for `numWrites` more writes (and optional estimated index entries / bytes).
   * Call this — or prefer `group()` / `addAtomicGroups()` — before adding a
   * group of related writes to guarantee the whole group is committed
   * atomically within a single underlying batch.
   */
  ensureCapacity(
    numWrites: number,
    cost?: {indexEntries?: number; bytes?: number}
  ): this {
    if (this.collectorStack.length > 0) {
      // Capacity is checked when the enclosing `group()` flushes.
      return this;
    }
    const additional: BatchWriteCost = {
      ops: numWrites,
      indexEntries: cost?.indexEntries ?? 0,
      bytes: cost?.bytes ?? 0,
    };
    if (
      this.batches.length > 0 &&
      this.currentCost.ops > 0 &&
      exceedsBatchLimits(
        addBatchCost(this.currentCost, additional),
        this.limits
      )
    ) {
      this.startNewBatch();
    }
    return this;
  }

  /**
   * Buffers all writes made inside `fn` as an atomic unit, starting a new
   * underlying batch beforehand if adding the group's total ops, index
   * entries, or bytes would exceed the per-batch limits.
   */
  group(fn: (batch: MultiBatch) => void): this {
    if (this.collectorStack.length > 0) {
      // Nested inside an outer group; keep all writes in the outer group.
      fn(this);
      return this;
    }
    const collected = this.collect(fn);
    this.applyCollected(collected);
    return this;
  }

  /**
   * Buffers a sequence of related sub-groups (e.g. a doc's core publish
   * writes, its version snapshot, and its translation locale docs).
   *
   * When all sub-groups fit within a single batch budget together, they are
   * committed together as one atomic group. When the combined group exceeds a
   * single batch's budget on its own (e.g. a very large document), each
   * sub-group is applied atomically on its own, rolling to a new batch between
   * sub-groups as needed.
   */
  addAtomicGroups(groups: Array<(batch: MultiBatch) => void>): this {
    if (this.collectorStack.length > 0) {
      for (const fn of groups) {
        fn(this);
      }
      return this;
    }
    const collected: OpCollector[] = [];
    let totalCost: BatchWriteCost = {...EMPTY_BATCH_COST};
    for (const fn of groups) {
      const group = this.collect(fn);
      if (group.ops.length > 0) {
        collected.push(group);
        totalCost = addBatchCost(totalCost, group.cost);
      }
    }
    if (collected.length === 0) {
      return this;
    }
    if (!exceedsBatchLimits(totalCost, this.limits)) {
      this.applyCollected({
        ops: collected.flatMap((g) => g.ops),
        cost: totalCost,
      });
      return this;
    }
    for (const group of collected) {
      this.applyCollected(group);
    }
    return this;
  }

  set(
    ref: DocumentReference,
    data: PartialWithFieldValue<DocumentData>,
    options?: SetOptions
  ): this {
    const cost = estimateWriteCost(data, getDocRefPath(ref));
    const active = this.collectorStack[this.collectorStack.length - 1];
    if (active) {
      active.ops.push({type: 'set', ref, data, options});
      active.cost = addBatchCost(active.cost, cost);
      return this;
    }
    const batch = this.nextBatch(cost);
    if (options) {
      batch.set(ref, data, options);
    } else {
      batch.set(ref, data);
    }
    return this;
  }

  update(ref: DocumentReference, data: UpdateData<DocumentData>): this {
    const cost = estimateWriteCost(data, getDocRefPath(ref));
    const active = this.collectorStack[this.collectorStack.length - 1];
    if (active) {
      active.ops.push({type: 'update', ref, data});
      active.cost = addBatchCost(active.cost, cost);
      return this;
    }
    this.nextBatch(cost).update(ref, data);
    return this;
  }

  /**
   * Queues a document delete. Optionally pass `deletedData` (the known
   * document payload) so the deleted doc's index entries and bytes are counted
   * against the batch budget.
   */
  delete(ref: DocumentReference, deletedData?: unknown): this {
    const cost = estimateDeleteCost(getDocRefPath(ref), deletedData);
    const active = this.collectorStack[this.collectorStack.length - 1];
    if (active) {
      active.ops.push({type: 'delete', ref});
      active.cost = addBatchCost(active.cost, cost);
      return this;
    }
    this.nextBatch(cost).delete(ref);
    return this;
  }

  /**
   * Commits the underlying batches sequentially, in the order writes were
   * added. If a batch fails to commit, subsequent batches are not committed.
   */
  async commit(): Promise<void> {
    const batches = this.batches;
    this.batches = [];
    this.currentCost = {...EMPTY_BATCH_COST};
    for (const batch of batches) {
      await batch.commit();
    }
  }

  private collect(fn: (batch: MultiBatch) => void): OpCollector {
    const collector: OpCollector = {
      ops: [],
      cost: {...EMPTY_BATCH_COST},
    };
    this.collectorStack.push(collector);
    try {
      fn(this);
    } finally {
      this.collectorStack.pop();
    }
    return collector;
  }

  private applyCollected(collected: OpCollector) {
    if (collected.ops.length === 0) {
      return;
    }
    if (
      this.batches.length === 0 ||
      (this.currentCost.ops > 0 &&
        exceedsBatchLimits(
          addBatchCost(this.currentCost, collected.cost),
          this.limits
        ))
    ) {
      this.startNewBatch();
    }
    const batch = this.batches[this.batches.length - 1];
    for (const op of collected.ops) {
      if (op.type === 'set') {
        if (op.options) {
          batch.set(op.ref, op.data, op.options);
        } else {
          batch.set(op.ref, op.data);
        }
      } else if (op.type === 'update') {
        batch.update(op.ref, op.data);
      } else {
        batch.delete(op.ref);
      }
    }
    this.currentCost = addBatchCost(this.currentCost, collected.cost);
  }

  private startNewBatch() {
    this.batches.push(writeBatch(this.db));
    this.currentCost = {...EMPTY_BATCH_COST};
  }

  private nextBatch(cost: BatchWriteCost): WriteBatch {
    if (
      this.batches.length === 0 ||
      (this.currentCost.ops > 0 &&
        exceedsBatchLimits(addBatchCost(this.currentCost, cost), this.limits))
    ) {
      this.startNewBatch();
    }
    this.currentCost = addBatchCost(this.currentCost, cost);
    return this.batches[this.batches.length - 1];
  }
}
