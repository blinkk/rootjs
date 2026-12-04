/**
 * Shared Firestore WriteBatch budgeting helpers (isomorphic — safe for both
 * Node `firebase-admin/firestore` and browser `firebase/firestore`).
 *
 * Firestore enforces three independent limits per WriteBatch / transaction:
 * 1. 500 document writes.
 * 2. 20,000 index entry mutations (every leaf field generates ascending +
 *    descending entries; overwrites also delete the previous doc's entries).
 * 3. 10 MiB total transaction size (stored documents + index entries).
 */

/**
 * Conservative cap on document writes per batch (Firestore hard limit: 500).
 * Leaves headroom for callers that add extra writes to a shared batch.
 */
export const MAX_BATCH_OPS = 400;

/**
 * Conservative cap on estimated single-field index entries per batch
 * (Firestore hard limit: 20,000). A 2x margin leaves headroom for overwrites
 * that delete old index entries while writing new ones.
 */
export const MAX_BATCH_INDEX_ENTRIES = 10_000;

/**
 * Conservative cap on estimated transaction size in bytes per batch
 * (Firestore hard limit: 10 MiB).
 */
export const MAX_BATCH_BYTES = 4 * 1024 * 1024;

/** Firestore truncates indexed string/byte values to 1,500 bytes. */
const MAX_INDEXED_VALUE_BYTES = 1500;

/**
 * Approximate fixed overhead per index entry, plus the full document resource
 * name prefix (`projects/{p}/databases/(default)/documents/...`) stored in
 * every index entry.
 */
const INDEX_ENTRY_OVERHEAD_BYTES = 32 + 100;

/** Default document path length when a mock ref omits `.path`. */
const DEFAULT_DOC_PATH_BYTES = 80;

/** Baseline index entries per document write (e.g. `__name__` entry). */
const BASE_DOC_INDEX_ENTRIES = 2;

/** Estimated resource cost of one or more Firestore batch operations. */
export interface BatchWriteCost {
  /** Number of document write/delete operations. */
  ops: number;
  /** Estimated number of single-field index entries affected. */
  indexEntries: number;
  /** Estimated transaction bytes (document payload + index entries). */
  bytes: number;
}

/** Optional per-batch budget limits. */
export interface BatchLimits {
  /** Max document operations per batch. Defaults to `MAX_BATCH_OPS`. */
  maxWritesPerBatch?: number;
  /** Max estimated index entries per batch. Defaults to `MAX_BATCH_INDEX_ENTRIES`. */
  maxIndexEntriesPerBatch?: number;
  /** Max estimated transaction bytes per batch. Defaults to `MAX_BATCH_BYTES`. */
  maxBytesPerBatch?: number;
}

/** Zero-cost constant for initializing batch accumulators. */
export const EMPTY_BATCH_COST: Readonly<BatchWriteCost> = {
  ops: 0,
  indexEntries: 0,
  bytes: 0,
};

/** Resolves optional batch limits against the conservative defaults. */
export function resolveBatchLimits(
  limits?: BatchLimits
): Required<BatchLimits> {
  return {
    maxWritesPerBatch: limits?.maxWritesPerBatch ?? MAX_BATCH_OPS,
    maxIndexEntriesPerBatch:
      limits?.maxIndexEntriesPerBatch ?? MAX_BATCH_INDEX_ENTRIES,
    maxBytesPerBatch: limits?.maxBytesPerBatch ?? MAX_BATCH_BYTES,
  };
}

/** Returns the sum of two batch costs. */
export function addBatchCost(
  a: BatchWriteCost,
  b: BatchWriteCost
): BatchWriteCost {
  return {
    ops: a.ops + b.ops,
    indexEntries: a.indexEntries + b.indexEntries,
    bytes: a.bytes + b.bytes,
  };
}

/** Returns true if `cost` exceeds any of the configured batch limits. */
export function exceedsBatchLimits(
  cost: BatchWriteCost,
  limits: Required<BatchLimits>
): boolean {
  return (
    cost.ops > limits.maxWritesPerBatch ||
    cost.indexEntries > limits.maxIndexEntriesPerBatch ||
    cost.bytes > limits.maxBytesPerBatch
  );
}

/**
 * Estimates the Firestore transaction cost (ops, index entries, and bytes)
 * for a `set()` or `update()` write.
 */
export function estimateWriteCost(
  data: unknown,
  docPath?: string
): BatchWriteCost {
  const docPathBytes = docPath
    ? utf8ByteLength(docPath)
    : DEFAULT_DOC_PATH_BYTES;
  let indexEntries = BASE_DOC_INDEX_ENTRIES;
  let bytes = docPathBytes + INDEX_ENTRY_OVERHEAD_BYTES;

  const addLeaf = (valueBytes: number, fieldPathBytes: number) => {
    bytes += valueBytes;
    indexEntries += 2;
    const entryBytes =
      INDEX_ENTRY_OVERHEAD_BYTES +
      docPathBytes +
      fieldPathBytes +
      Math.min(valueBytes, MAX_INDEXED_VALUE_BYTES);
    bytes += 2 * entryBytes;
  };

  const visit = (value: unknown, fieldPathBytes: number) => {
    if (value === undefined) {
      return;
    }
    if (Array.isArray(value)) {
      // Firestore indexes the array field itself (ascending + descending) plus
      // one array-contains entry per element.
      indexEntries += 2;
      let totalArrayBytes = 0;
      for (const item of value) {
        if (item === undefined) {
          continue;
        }
        const itemBytes = estimateValueBytes(item);
        totalArrayBytes += itemBytes;
        indexEntries += 1;
        bytes +=
          INDEX_ENTRY_OVERHEAD_BYTES +
          docPathBytes +
          fieldPathBytes +
          Math.min(itemBytes, MAX_INDEXED_VALUE_BYTES);
      }
      bytes += totalArrayBytes;
      const arrayEntryBytes =
        INDEX_ENTRY_OVERHEAD_BYTES +
        docPathBytes +
        fieldPathBytes +
        Math.min(totalArrayBytes, MAX_INDEXED_VALUE_BYTES);
      bytes += 2 * arrayEntryBytes;
      return;
    }
    if (isPlainObject(value)) {
      let hasDefinedChild = false;
      for (const [key, child] of Object.entries(value)) {
        if (child === undefined) {
          continue;
        }
        hasDefinedChild = true;
        const keyBytes = utf8ByteLength(key) + 1;
        bytes += keyBytes;
        visit(child, fieldPathBytes + keyBytes);
      }
      if (!hasDefinedChild && fieldPathBytes > 0) {
        // An empty nested map is still stored and indexed as a leaf value.
        addLeaf(1, fieldPathBytes);
      }
      return;
    }
    addLeaf(estimatePrimitiveBytes(value), fieldPathBytes);
  };

  visit(data, 0);
  return {ops: 1, indexEntries, bytes};
}

/**
 * Estimates the Firestore transaction cost for a `delete()` operation.
 *
 * When `deletedData` is provided (e.g. a known doc or snapshot payload), the
 * deleted document's index entries and bytes are counted because Firestore must
 * remove all of them within the same transaction.
 */
export function estimateDeleteCost(
  docPath?: string,
  deletedData?: unknown
): BatchWriteCost {
  if (deletedData && typeof deletedData === 'object') {
    return estimateWriteCost(deletedData, docPath);
  }
  const docPathBytes = docPath
    ? utf8ByteLength(docPath)
    : DEFAULT_DOC_PATH_BYTES;
  return {
    ops: 1,
    indexEntries: BASE_DOC_INDEX_ENTRIES,
    bytes: docPathBytes + INDEX_ENTRY_OVERHEAD_BYTES,
  };
}

/** Extracts a Firestore document ref's path if present. */
export function getDocRefPath(ref: unknown): string | undefined {
  if (ref && typeof ref === 'object' && 'path' in ref) {
    const path = (ref as {path?: unknown}).path;
    if (typeof path === 'string') {
      return path;
    }
  }
  return undefined;
}

/**
 * Returns true for plain JS objects (Firestore maps), excluding SDK class
 * instances such as `Timestamp`, `FieldValue`, `DocumentReference`, `GeoPoint`,
 * `Date`, and `Uint8Array`.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Estimates the stored byte size of an arbitrary value (including containers). */
function estimateValueBytes(value: unknown): number {
  if (value === undefined) {
    return 0;
  }
  if (Array.isArray(value)) {
    let total = 0;
    for (const item of value) {
      total += estimateValueBytes(item);
    }
    return total;
  }
  if (isPlainObject(value)) {
    let total = 0;
    for (const [key, child] of Object.entries(value)) {
      if (child === undefined) {
        continue;
      }
      total += utf8ByteLength(key) + 1 + estimateValueBytes(child);
    }
    return total || 1;
  }
  return estimatePrimitiveBytes(value);
}

/** Estimates the stored byte size of a non-container Firestore value. */
function estimatePrimitiveBytes(value: unknown): number {
  if (value === null) {
    return 4;
  }
  const type = typeof value;
  if (type === 'string') {
    return utf8ByteLength(value as string) + 1;
  }
  if (type === 'boolean') {
    return 1;
  }
  if (type === 'number') {
    return 8;
  }
  if (value instanceof Date) {
    return 8;
  }
  if (value instanceof Uint8Array) {
    return value.byteLength;
  }
  // Firestore SDK sentinels / value types (Timestamp, FieldValue, GeoPoint,
  // DocumentReference, etc.).
  return 16;
}

/** Computes the UTF-8 byte length of a string without allocating buffers. */
function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
        continue;
      }
      bytes += 3;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}
