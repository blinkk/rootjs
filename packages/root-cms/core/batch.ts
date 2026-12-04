import {
  DocumentData,
  DocumentReference,
  Firestore,
  Precondition,
  SetOptions,
  UpdateData,
  WithFieldValue,
  WriteBatch,
} from 'firebase-admin/firestore';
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
} from '../shared/firestore-batch.js';

/**
 * Minimal subset of Firestore's `WriteBatch` supported by `AdminBatchWriter`
 * collectors and helpers (e.g. `ReleaseRollbackRecorder`, `TranslationsManager`).
 */
export interface AdminBatchTarget {
  set(
    ref: DocumentReference<any>,
    data: WithFieldValue<DocumentData>,
    options?: SetOptions
  ): this;
  update(
    ref: DocumentReference<any>,
    data: UpdateData<DocumentData>,
    precondition?: Precondition
  ): this;
  delete(
    ref: DocumentReference<any>,
    deletedDataOrPrecondition?: unknown
  ): this;
}

type PendingAdminOp =
  | {
      type: 'set';
      ref: DocumentReference<any>;
      data: WithFieldValue<DocumentData>;
      options?: SetOptions;
    }
  | {
      type: 'update';
      ref: DocumentReference<any>;
      data: UpdateData<DocumentData>;
      precondition?: Precondition;
    }
  | {
      type: 'delete';
      ref: DocumentReference<any>;
      precondition?: Precondition;
    };

/**
 * Buffers ops for a single atomic group while summing their estimated
 * Firestore transaction cost.
 */
class AdminOpCollector implements AdminBatchTarget {
  readonly ops: PendingAdminOp[] = [];
  cost: BatchWriteCost = {...EMPTY_BATCH_COST};

  set(
    ref: DocumentReference<any>,
    data: WithFieldValue<DocumentData>,
    options?: SetOptions
  ): this {
    this.ops.push({type: 'set', ref, data, options});
    this.cost = addBatchCost(
      this.cost,
      estimateWriteCost(data, getDocRefPath(ref))
    );
    return this;
  }

  update(
    ref: DocumentReference<any>,
    data: UpdateData<DocumentData>,
    precondition?: Precondition
  ): this {
    this.ops.push({type: 'update', ref, data, precondition});
    this.cost = addBatchCost(
      this.cost,
      estimateWriteCost(data, getDocRefPath(ref))
    );
    return this;
  }

  /**
   * Records a document delete. Pass `deletedData` (the known document payload)
   * to include the deleted document's index entries and bytes in the batch
   * budget, or a Firestore `Precondition` object (`{lastUpdateTime}` /
   * `{exists}`).
   */
  delete(
    ref: DocumentReference<any>,
    deletedDataOrPrecondition?: unknown
  ): this {
    const isPrecondition = isFirestorePrecondition(deletedDataOrPrecondition);
    const precondition = isPrecondition
      ? (deletedDataOrPrecondition as Precondition)
      : undefined;
    const deletedData = isPrecondition ? undefined : deletedDataOrPrecondition;
    this.ops.push({type: 'delete', ref, precondition});
    this.cost = addBatchCost(
      this.cost,
      estimateDeleteCost(getDocRefPath(ref), deletedData)
    );
    return this;
  }
}

/** Options for `AdminBatchWriter`. */
export interface AdminBatchWriterOptions extends BatchLimits {
  /** Optional caller-supplied `WriteBatch` to use for the first commit. */
  initialBatch?: WriteBatch;
}

/**
 * Streams server-side Firestore writes across multiple `WriteBatch` commits so
 * each commit stays within Firestore's op count (500), index-entry (20,000),
 * and transaction byte size (10 MiB) limits.
 *
 * Groups of related writes passed to `addGroup()` or `addAtomicGroups()` are
 * kept atomic within a single underlying `WriteBatch`.
 */
export class AdminBatchWriter {
  private readonly db: Firestore;
  private readonly limits: Required<BatchLimits>;
  private currentBatch: WriteBatch | null;
  private currentCost: BatchWriteCost = {...EMPTY_BATCH_COST};
  private _committedCount = 0;

  constructor(db: Firestore, options?: AdminBatchWriterOptions) {
    this.db = db;
    this.limits = resolveBatchLimits(options);
    this.currentBatch = options?.initialBatch ?? null;
  }

  /** Number of underlying `WriteBatch` commits that have completed. */
  get committedCount(): number {
    return this._committedCount;
  }

  /**
   * Adds an atomic group of writes, committing the current batch first if
   * adding this group would exceed any per-batch limit.
   */
  async addGroup(fn: (batch: AdminBatchTarget) => void): Promise<void> {
    const collector = new AdminOpCollector();
    fn(collector);
    await this.applyCollected(collector.ops, collector.cost);
  }

  /**
   * Adds a sequence of related sub-groups (e.g. a doc's core publish writes,
   * its version snapshot, and its translation locale docs).
   *
   * When all sub-groups fit within a single batch budget together, they are
   * committed together as one atomic group. When the combined group exceeds a
   * single batch's budget on its own (e.g. a very large document), each
   * sub-group is applied atomically on its own, flushing between sub-groups as
   * needed so no commit exceeds Firestore's transaction limits.
   */
  async addAtomicGroups(
    groups: Array<(batch: AdminBatchTarget) => void>
  ): Promise<void> {
    const collected: AdminOpCollector[] = [];
    let totalCost: BatchWriteCost = {...EMPTY_BATCH_COST};
    for (const fn of groups) {
      const collector = new AdminOpCollector();
      fn(collector);
      if (collector.ops.length > 0) {
        collected.push(collector);
        totalCost = addBatchCost(totalCost, collector.cost);
      }
    }
    if (collected.length === 0) {
      return;
    }
    if (!exceedsBatchLimits(totalCost, this.limits)) {
      const allOps = collected.flatMap((c) => c.ops);
      await this.applyCollected(allOps, totalCost);
      return;
    }
    for (const collector of collected) {
      await this.applyCollected(collector.ops, collector.cost);
    }
  }

  /**
   * Commits any pending writes in the current batch. Returns true if a batch
   * was committed.
   */
  async flush(): Promise<boolean> {
    if (!this.currentBatch || this.currentCost.ops === 0) {
      return false;
    }
    const batch = this.currentBatch;
    this.currentBatch = null;
    this.currentCost = {...EMPTY_BATCH_COST};
    await batch.commit();
    this._committedCount += 1;
    return true;
  }

  private async applyCollected(
    ops: PendingAdminOp[],
    cost: BatchWriteCost
  ): Promise<void> {
    if (ops.length === 0) {
      return;
    }
    if (
      this.currentCost.ops > 0 &&
      exceedsBatchLimits(addBatchCost(this.currentCost, cost), this.limits)
    ) {
      await this.flush();
    }
    if (!this.currentBatch) {
      this.currentBatch = this.db.batch();
    }
    for (const op of ops) {
      if (op.type === 'set') {
        if (op.options) {
          this.currentBatch.set(op.ref, op.data, op.options);
        } else {
          this.currentBatch.set(op.ref, op.data);
        }
      } else if (op.type === 'update') {
        if (op.precondition) {
          this.currentBatch.update(op.ref, op.data, op.precondition);
        } else {
          this.currentBatch.update(op.ref, op.data);
        }
      } else if (op.precondition) {
        this.currentBatch.delete(op.ref, op.precondition);
      } else {
        this.currentBatch.delete(op.ref);
      }
    }
    this.currentCost = addBatchCost(this.currentCost, cost);
  }
}

/**
 * Detects Firestore's `Precondition` objects (`{exists}` / `{lastUpdateTime}`)
 * so `delete(ref, precondition)` isn't confused with `delete(ref, deletedData)`.
 */
function isFirestorePrecondition(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const keys = Object.keys(value);
  if (keys.length === 0 || keys.length > 2) {
    return false;
  }
  return keys.every((k) => k === 'exists' || k === 'lastUpdateTime');
}
