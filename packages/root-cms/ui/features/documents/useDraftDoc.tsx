import {
  doc,
  DocumentReference,
  FieldValue,
  Firestore,
  onSnapshot,
  updateDoc,
  serverTimestamp,
  deleteField,
} from 'firebase/firestore';
import {ComponentChildren, createContext} from 'preact';
import {useContext, useEffect, useMemo, useState} from 'preact/hooks';
import {SaveState} from '../../../shared/embed-protocol.js';
import {
  checkNestingDepthForUpdates,
  formatNestingDepthMessage,
  NestingDepthIssue,
} from '../../../shared/nesting.js';
import {showNotification} from '../../primitives/Toast/toastStore.js';
import {debounce} from '../../utils/debounce.js';
import {EventListener} from '../../utils/events.js';
import {errorMessage} from '../../utils/notifications.js';
import {TIME_UNITS} from '../../utils/time.js';
import {DATA_FETCH_TIMEOUT_MS, TimeoutError} from '../../utils/with-timeout.js';
import {containsAssetId, extractAssetIds} from '../assets/assets.js';
import {logAction} from '../logs/actions.js';
import {setDocToCache} from './doc-cache.js';
import {CMSDoc} from './doc.js';
import {
  EditHistory,
  EditHistoryApplyResult,
  EditHistoryChange,
} from './edit-history.js';
import {
  JsonTrieStore,
  JsonTrieStoreEventType,
  SubscribeCallback,
  UnsubscribeCallback,
} from './json-trie-store.js';

const SAVE_DELAY = 3 * TIME_UNITS.second;
const SAVE_ACTION_LOG_THROTTLE = 5 * TIME_UNITS.minute;

export {SaveState} from '../../../shared/embed-protocol.js';

export enum DraftDocEventType {
  /** Changes made to the draft doc and are pending a save to the DB. */
  CHANGE = 'CHANGE',
  /** Change to a key within the draft doc. */
  VALUE_CHANGE = 'VALUE_CHANGE',
  /** The `SaveState` changed. */
  SAVE_STATE_CHANGE = 'SAVE_STATE_CHANGE',
  /** Data was saved to the DB. */
  FLUSH = 'FLUSH',
  /** The db snapshot listener failed, e.g. permission denied. */
  ERROR = 'ERROR',
  /** The undo/redo history stacks changed. */
  HISTORY_CHANGE = 'HISTORY_CHANGE',
  /**
   * An undo/redo was applied to the draft. Payload is the list of deepkeys
   * that were written.
   */
  HISTORY_APPLIED = 'HISTORY_APPLIED',
}

/**
 * Number of seconds to wait before disabling db watchers once the browser tab
 * loses visibility.
 */
const VISIBILITY_TIMEOUT = 30 * TIME_UNITS.second;

export class DraftDocController extends EventListener {
  readonly projectId: string;
  readonly docId: string;
  readonly collectionId: string;
  readonly slug: string;
  /** In-session undo/redo history of field edits. */
  readonly history = new EditHistory();
  private db: Firestore;
  private docRef: DocumentReference;
  private store: JsonTrieStore;

  private pendingUpdates = new Map<string, any>();
  /** Set while an undo/redo is being applied, to suppress history capture. */
  private isApplyingHistory = false;
  private dbUnsubscribe?: () => void;
  private saveState = SaveState.NO_CHANGES;
  private autolock = false;
  private autolockReason = 'autolock';
  private autolockApplied = false;
  /**
   * Set when a queued update may have changed the doc's set of asset ids.
   * Gates the expensive `sys.assets` recompute at flush time so it only runs
   * when an asset-bearing field was actually touched.
   */
  private mightHaveAssetChanges = false;
  /**
   * The nesting depth issue the user was last warned about, as
   * `<severity>:<deepKey>`.
   */
  private lastNestingDepthWarning: string | null = null;
  /** When true, prevents any writes to the DB (e.g. user lacks edit access). */
  readOnly = false;
  /** When false, draft changes are only written by explicitly calling flush(). */
  autoSave = true;
  /** When false, pending updates are discarded when stop()/dispose() is called. */
  flushOnStop = true;
  started = false;

  constructor(docId: string) {
    super();
    this.projectId = window.__ROOT_CTX.rootConfig.projectId;
    const [collectionId, slug] = docId.split('/');
    this.docId = docId;
    this.collectionId = collectionId;
    this.slug = slug;
    this.db = window.firebase.db;
    this.docRef = doc(
      this.db,
      'Projects',
      this.projectId,
      'Collections',
      collectionId,
      'Drafts',
      slug
    );
    this.store = new JsonTrieStore({
      id: this.docId,
      collection: this.collectionId,
      slug: this.slug,
      sys: {},
    });
    this.store.on(JsonTrieStoreEventType.CHANGE, (data: CMSDoc) => {
      this.dispatch(DraftDocEventType.CHANGE, data);
    });
    this.store.on(
      JsonTrieStoreEventType.VALUE_CHANGE,
      (key: string, value: any) => {
        this.dispatch(DraftDocEventType.VALUE_CHANGE, key, value);
      }
    );
    this.history.onChange(() => {
      this.dispatch(DraftDocEventType.HISTORY_CHANGE);
    });
    const collection = window.__ROOT_CTX.collections[collectionId];
    if (collection) {
      this.autolock = !!collection.autolock;
      if (collection.autolockReason) {
        this.autolockReason = collection.autolockReason;
      }
    }
  }

  /**
   * Listens for changes on the document.
   */
  async start() {
    if (this.started) {
      return;
    }
    this.started = true;
    let initialLoad = true;
    this.dbUnsubscribe = onSnapshot(
      this.docRef,
      (snapshot) => {
        // Ignore local db write callbacks.
        if (snapshot.metadata.hasPendingWrites) {
          return;
        }
        const data = snapshot.data() || {};
        // Save the user's local changes to the snapshot so that their updates
        // are not overwritten.
        if (this.pendingUpdates.size > 0) {
          applyUpdates(data, Object.fromEntries(this.pendingUpdates));
        }
        this.store.setData(data);
        // Remote replacements (another editor's write, version restore,
        // revert draft, AI edits) invalidate history entries whose expected
        // values no longer match. Our own committed writes are skipped above
        // via `hasPendingWrites`, and merged local pending updates keep their
        // entries valid, so this only drops genuinely stale entries.
        this.history.handleRemoteData((key) => this.store.get(key));
        // Backfill `sys.assets` on the next flush if a legacy doc loaded without
        // the reverse index. Only checked on initial load to avoid retriggering
        // on every remote sync.
        if (initialLoad) {
          initialLoad = false;
          if (!Array.isArray((data as any)?.sys?.assets)) {
            this.mightHaveAssetChanges = true;
          }
        }
      },
      (err) => {
        // The snapshot listener stops on terminal errors (e.g. permission
        // denied). Without this callback the editor's loading state would
        // never resolve; dispatch so the UI can show an error instead.
        console.error('draft doc snapshot error:', err);
        this.dispatch(DraftDocEventType.ERROR, err);
      }
    );
  }

  /**
   * Stops listening for changes and saves any pending data to the db.
   */
  stop() {
    if (!this.started) {
      return;
    }
    if (this.dbUnsubscribe) {
      this.dbUnsubscribe();
    }
    if (this.flushOnStop) {
      this.flush();
    }
    this.started = false;
  }

  /**
   * Adds a listener for data change events.
   */
  onChange(callback: (data: any) => void) {
    return this.on(DraftDocEventType.CHANGE, callback);
  }

  /**
   * Adds a listener for save state change events.
   */
  onSaveStateChange(callback: (saveState: SaveState) => void) {
    return this.on(DraftDocEventType.SAVE_STATE_CHANGE, callback);
  }

  /**
   * Adds a listener for db snapshot errors.
   */
  onError(callback: (err: unknown) => void) {
    return this.on(DraftDocEventType.ERROR, callback);
  }

  /**
   * Adds a listener for db write events.
   */
  onFlush(callback: () => void) {
    return this.on(DraftDocEventType.FLUSH, callback);
  }

  /**
   * Subscribes to remote changes for a given key. Returns a callback function
   * that can be used to unsubscribe.
   */
  subscribe(key: string, callback: SubscribeCallback): UnsubscribeCallback {
    return this.store.subscribe(key, callback);
  }

  /**
   * Subscribes to changes within a given key's subtree.
   */
  subscribeSubtree(
    key: string,
    callback: SubscribeCallback
  ): UnsubscribeCallback {
    return this.store.subscribeSubtree(key, callback);
  }

  getData(): CMSDoc | null {
    return this.store.getDataSnapshot() as CMSDoc | null;
  }

  getValue(key: string): any {
    // return getNestedValue(this.cachedData, key);
    return this.store.get(key);
  }

  /**
   * Updates a single key. The key can be a nested key, e.g. "meta.title".
   */
  async updateKey(key: string, value: any) {
    if (this.readOnly) {
      return;
    }
    this.captureHistory({[key]: value});
    if (value === undefined) {
      // Firestore doesn't support `undefined`, so use deleteField() instead.
      this.setPendingUpdate(key, deleteField());
    } else {
      this.setPendingUpdate(key, value);
    }
    this.store.set(key, value);
    this.setSaveState(SaveState.UPDATES_PENDING);
    if (this.autoSave) {
      this.queueChanges();
    }
  }

  /**
   * Auto-repairs a malformed key (e.g. a plain array or invalid `_array` map)
   * without adding an entry to the undo history. Always updates the local
   * store so read-only viewers still see the repaired content, and queues a
   * Firestore write when the user has edit access.
   */
  repairKey(key: string, value: any) {
    this.store.set(key, value);
    if (this.readOnly) {
      return;
    }
    if (value === undefined) {
      this.setPendingUpdate(key, deleteField());
    } else {
      this.setPendingUpdate(key, value);
    }
    this.setSaveState(SaveState.UPDATES_PENDING);
    if (this.autoSave) {
      this.queueChanges();
    }
  }

  /**
   * Updates a group of keys. The keys can be a nested, e.g. "meta.title".
   */
  async updateKeys(updates: Record<string, any>) {
    if (this.readOnly) {
      return;
    }
    this.captureHistory(updates);
    for (const key in updates) {
      const val = updates[key];
      if (val === null || val === undefined) {
        // Firestore doesn't support `undefined`, so use deleteField() instead.
        // Nested `undefined` values are pruned at flush time by
        // `removeUndefinedValuesDeep()`.
        this.setPendingUpdate(key, deleteField());
      } else {
        this.setPendingUpdate(key, val);
      }
    }
    this.store.update(updates);
    this.setSaveState(SaveState.UPDATES_PENDING);
    if (this.autoSave) {
      this.queueChanges();
    }
  }

  /**
   * Removes a key.
   */
  async removeKey(key: string) {
    if (this.readOnly) {
      return;
    }
    this.captureHistory({[key]: undefined});
    this.setPendingUpdate(key, deleteField());
    this.store.set(key, undefined);
    this.setSaveState(SaveState.UPDATES_PENDING);
    if (this.autoSave) {
      this.queueChanges();
    }
  }

  /**
   * Records the before/after transition of a pending write in the undo
   * history. Only content keys (`fields` and below) are captured; `sys.*`
   * bookkeeping writes are not undoable. Suppressed while an undo/redo is
   * itself being applied.
   */
  private captureHistory(updates: Record<string, any>) {
    if (this.isApplyingHistory) {
      return;
    }
    const changes: Record<string, EditHistoryChange> = {};
    // Read all before-values prior to any store mutation so multi-key
    // updates with overlapping ancestor/descendant keys capture consistent
    // transitions.
    for (const key in updates) {
      if (key === 'fields' || key.startsWith('fields.')) {
        changes[key] = {before: this.store.get(key), after: updates[key]};
      }
    }
    if (Object.keys(changes).length > 0) {
      this.history.capture(changes);
    }
  }

  /**
   * Reverts the most recent field edit. The restore goes through
   * `updateKeys()`, so autosave, save states, and `sys.assets` bookkeeping
   * treat it exactly like a hand edit.
   *
   * When `onlyEntryId` is set, the undo is a no-op unless that entry is
   * still on top of the stack (used by transient "Undo" toasts so they can
   * never revert a newer edit).
   */
  undo(options?: {onlyEntryId?: string}): EditHistoryApplyResult {
    return this.applyHistory('undo', options);
  }

  /** Re-applies the most recently undone field edit. */
  redo(): EditHistoryApplyResult {
    return this.applyHistory('redo');
  }

  private applyHistory(
    direction: 'undo' | 'redo',
    options?: {onlyEntryId?: string}
  ): EditHistoryApplyResult {
    if (this.readOnly) {
      return {status: 'empty'};
    }
    if (options?.onlyEntryId) {
      const top =
        direction === 'undo'
          ? this.history.peekUndo()
          : this.history.peekRedo();
      if (!top || top.id !== options.onlyEntryId) {
        return {status: 'empty'};
      }
    }
    const getValue = (key: string) => this.store.get(key);
    const result =
      direction === 'undo'
        ? this.history.undo(getValue)
        : this.history.redo(getValue);
    if (result.status === 'applied') {
      this.isApplyingHistory = true;
      try {
        this.updateKeys(result.updates);
      } finally {
        this.isApplyingHistory = false;
      }
      this.dispatch(
        DraftDocEventType.HISTORY_APPLIED,
        Object.keys(result.updates)
      );
    }
    return result;
  }

  /**
   * Adds a pending Firestore update for a key while removing queued descendant
   * updates that would conflict with it in a single updateDoc() payload.
   */
  private setPendingUpdate(key: string, value: any) {
    // Firestore updateDoc() rejects ancestor/descendant paths in one payload.
    // If a parent object is replaced or deleted, that parent update wins.
    for (const pendingKey of this.pendingUpdates.keys()) {
      if (isDescendantKey(pendingKey, key)) {
        this.pendingUpdates.delete(pendingKey);
      }
    }
    this.pendingUpdates.set(key, value);
    // If the change involves a value that contains an asset link (either added
    // or removed), flag the next flush to recompute `sys.assets`. Short-
    // circuiting `containsAssetId` keeps the check cheap for primitives.
    if (!this.mightHaveAssetChanges && key.startsWith('fields')) {
      if (containsAssetId(value) || containsAssetId(this.store.get(key))) {
        this.mightHaveAssetChanges = true;
      }
    }
  }

  /** Returns pending updates normalized for Firestore updateDoc(). */
  private getPendingUpdates() {
    const updates = removeOverlappingChildUpdates(
      Object.fromEntries(this.pendingUpdates)
    );
    // Firestore rejects `undefined` anywhere in the payload. Queued object
    // values share references with the local store, so a child key that was
    // removed after its parent was queued (e.g. pasting an array item and then
    // deleting one of its sub-fields before the debounced save fires) could
    // otherwise inject `undefined` into the parent object. Dropping the key
    // from the parent write achieves the deletion.
    for (const key in updates) {
      updates[key] = removeUndefinedValuesDeep(updates[key]);
    }
    return updates;
  }

  /**
   * Queues changes using a debounce function. This function can be called any
   * number of times, and the write will go through N seconds after the last
   * update.
   */
  private queueChanges = debounce(() => this.flush(), SAVE_DELAY);

  private setSaveState(newSaveState: SaveState) {
    const oldSaveState = this.saveState;
    // When saving data to the db, if any new pending updates come in, keep the
    // saveState as PENDING.
    if (newSaveState === SaveState.SAVED && oldSaveState !== SaveState.SAVING) {
      return;
    }
    this.saveState = newSaveState;

    // After N seconds, revert from "SAVED" to "NO_CHANGES".
    if (newSaveState === SaveState.SAVED) {
      window.setTimeout(() => {
        if (this.saveState === SaveState.SAVED) {
          this.setSaveState(SaveState.NO_CHANGES);
        }
      }, SAVE_DELAY);
    }

    this.dispatch(DraftDocEventType.SAVE_STATE_CHANGE, newSaveState);
  }

  removePublishingLock() {
    // Prevent autolocking since this method would only be called if the user
    // explicitly unlocks the publishing.
    this.autolockApplied = true;
    this.removeKey('sys.publishingLocked');
    this.flush();
  }

  /**
   * Warns when a queued write reaches Firestore's field nesting limit.
   *
   * Firestore refuses to store a field nested more than 20 levels deep and
   * reports it as a generic invalid-argument failure, which gives the editor
   * nothing to act on. Naming the offending field path before the write goes
   * out turns that into something fixable. The write is still attempted, since
   * the limit is enforced by the backend and not by this check.
   */
  private warnOnNestingDepth(updates: Record<string, any>) {
    const issues = checkNestingDepthForUpdates(updates);
    const issue: NestingDepthIssue | undefined = issues[0];
    if (!issue) {
      this.lastNestingDepthWarning = null;
      return;
    }
    // Warn once per offending field, since a doc parked over the limit would
    // otherwise re-notify on every debounced save.
    const warningId = `${issue.severity}:${issue.deepKey}`;
    if (this.lastNestingDepthWarning === warningId) {
      return;
    }
    this.lastNestingDepthWarning = warningId;
    const message = formatNestingDepthMessage(issue);
    console.warn(`nesting depth ${issue.severity}: ${message}`);
    const isError = issue.severity === 'error';
    showNotification({
      title: isError
        ? 'Nesting limit exceeded'
        : 'Approaching the nesting limit',
      message: isError ? `${message} This change may fail to save.` : message,
      color: isError ? 'red' : 'yellow',
      autoClose: false,
    });
  }

  /**
   * Immediately write all queued data to the DB.
   */
  async flush(options?: {quiet?: boolean}) {
    if (this.readOnly) {
      return;
    }
    if (this.pendingUpdates.size === 0) {
      return;
    }

    const updates = this.getPendingUpdates();
    this.warnOnNestingDepth(updates);
    updates['sys.modifiedAt'] = serverTimestamp();
    updates['sys.modifiedBy'] = window.firebase.user.email;

    // Keep the doc's asset reverse index (`sys.assets`) in sync so the asset
    // library can find (and fan updates out to) docs that embed an asset. The
    // walk is gated on `mightHaveAssetChanges` so it only runs when a queued
    // field update could plausibly have changed the asset set.
    if (this.mightHaveAssetChanges) {
      const assetIds = extractAssetIds(this.store.get('fields') || {});
      const prevAssetIds: string[] = this.store.get('sys.assets') || [];
      if (!testStringArraysEqual(assetIds, prevAssetIds)) {
        updates['sys.assets'] = assetIds;
      }
    }

    // If autolock is enabled on the collection, add a publishing lock if one
    // doesn't already exist on the doc.
    if (
      this.autolock &&
      !this.autolockApplied &&
      !this.store.get('sys.publishingLocked')
    ) {
      this.autolockApplied = true;
      updates['sys.publishingLocked'] = {
        lockedAt: serverTimestamp(),
        lockedBy: window.firebase.user.email,
        reason: this.autolockReason,
      };
    }

    // Immediately clear the pending updates so that there's no race condition
    // with any new updates the user makes while the changes are being saved to
    // the db. If the db save fails for any reason, re-apply the pending updates
    // and re-queue the db save. Keep the original (unpruned) entries around so
    // a retry preserves the store-object aliasing that later edits rely on.
    const prevPending = new Map(this.pendingUpdates);
    this.pendingUpdates.clear();
    try {
      this.setSaveState(SaveState.SAVING);
      await updateDoc(this.docRef, updates);
      // The asset index is now in sync with the saved field state; subsequent
      // flushes only recompute when another asset-bearing edit is queued.
      this.mightHaveAssetChanges = false;
      this.setSaveState(SaveState.SAVED);
      if (!options?.quiet) {
        this.dispatch(DraftDocEventType.FLUSH);
      }
      logAction('doc.save', {
        metadata: {docId: this.docId},
        throttle: SAVE_ACTION_LOG_THROTTLE,
        throttleId: this.docId,
      });
    } catch (err) {
      console.error('failed to update doc:', err);
      this.setSaveState(SaveState.ERROR);
      const detail = errorMessage(err);
      showNotification({
        title: `Failed to save ${this.slug}`,
        message: detail
          ? detail
          : `Something went wrong while saving ${this.slug}`,
        color: 'red',
        autoClose: false,
      });
      for (const [key, value] of prevPending) {
        // Ignore sys updates.
        if (key.startsWith('sys.')) {
          continue;
        }
        // Ignore keys that have newer values.
        if (this.pendingUpdates.has(key)) {
          continue;
        }
        this.pendingUpdates.set(key, value);
        this.queueChanges();
        console.log('re-queued updates');
        console.log(this.pendingUpdates);
      }
    }
  }

  getLocales(): string[] {
    const locales = this.store.get('sys.locales');
    if (locales) {
      return locales;
    }
    return ['en'];
  }

  setLocales(locales: string[]) {
    this.updateKey('sys.locales', locales);
  }

  /**
   * Stops all listeners and disposes the controller.
   */
  async dispose() {
    super.dispose();
    this.history.dispose();
    this.stop();
  }
}

function applyUpdates(data: any, updates: any) {
  for (const key in updates) {
    const val = updates[key];
    if (key.includes('.')) {
      const [head, tail] = splitKey(key);
      data[head] ??= {};
      applyUpdates(data[head], {[tail]: val});
    } else {
      if (typeof val === 'undefined' || val instanceof FieldValue) {
        // The only FieldValue sentinel stored in pendingUpdates is
        // deleteField() (from removeKey()), which locally means "remove the
        // key". Copying the sentinel into the data as a value would leak it to
        // subscribers and eventually back into a Firestore write.
        delete data[key];
      } else {
        data[key] = val;
      }
    }
  }
}

/**
 * Returns a copy of a value with `undefined` entries removed from plain
 * objects and arrays. Non-plain objects (e.g. Timestamp or FieldValue
 * sentinels) are returned as-is. Firestore rejects `undefined` anywhere in an
 * updateDoc() payload.
 */
export function removeUndefinedValuesDeep(value: any): any {
  if (Array.isArray(value)) {
    const result: any[] = [];
    for (const item of value) {
      if (item !== undefined) {
        result.push(removeUndefinedValuesDeep(item));
      }
    }
    return result;
  }
  if (isPlainObject(value)) {
    const result: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      const val = value[key];
      if (val !== undefined) {
        result[key] = removeUndefinedValuesDeep(val);
      }
    }
    return result;
  }
  return value;
}

/** Returns true for plain objects (object literals, JSON-parsed objects). */
function isPlainObject(value: any): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function splitKey(key: string) {
  const index = key.indexOf('.');
  const head = key.substring(0, index);
  const tail = key.substring(index + 1);
  return [head, tail] as const;
}

/**
 * Returns a copy of the update payload with child paths removed whenever their
 * parent path is also present.
 */
export function removeOverlappingChildUpdates(updates: Record<string, any>) {
  const result = {...updates};
  for (const key in result) {
    if (hasAncestorKey(key, result)) {
      delete result[key];
    }
  }
  return result;
}

/** Returns true when any ancestor of a dot-notation key exists in values. */
function hasAncestorKey(key: string, values: Record<string, any>) {
  const segments = key.split('.');
  for (let i = 1; i < segments.length; i++) {
    if (segments.slice(0, i).join('.') in values) {
      return true;
    }
  }
  return false;
}

/** Returns true when key is nested below parentKey. */
function isDescendantKey(key: string, parentKey: string) {
  return key.startsWith(`${parentKey}.`);
}

/** Returns true when two string arrays contain the same items in order. */
function testStringArraysEqual(a: string[], b: string[]) {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

export interface DraftDocProviderProps {
  docId: string;
  /** When true, prevents any writes to the DB (e.g. user lacks edit access). */
  readOnly?: boolean;
  /** When false, changes are only persisted when `flush()` is called. */
  autoSave?: boolean;
  /** When false, pending updates are discarded when unmounting the provider. */
  flushOnStop?: boolean;
  children?: ComponentChildren;
}

export interface DraftDocContext {
  loading: boolean;
  /** Set when the initial load failed or timed out; cleared on recovery. */
  error?: unknown;
  controller: DraftDocController;
}

const DRAFT_DOC_CONTEXT = createContext<DraftDocContext | null>(null);

/**
 * Context provider that provides a DraftDocController instance.
 */
export function DraftDocProvider(props: DraftDocProviderProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);

  const controller = useMemo(
    () => new DraftDocController(props.docId),
    [props.docId]
  );

  // Set readOnly mode on the controller based on the prop.
  controller.readOnly = props.readOnly ?? false;
  controller.autoSave = props.autoSave ?? true;
  controller.flushOnStop = props.flushOnStop ?? true;

  useEffect(() => {
    setLoading(true);
    setError(null);
    // Watchdog: if the first snapshot never arrives (e.g. a stuck Firestore
    // channel, which the SDK retries silently without ever erroring), show an
    // error instead of leaving the editor's loading state up forever. A late
    // snapshot still recovers via the change listener below.
    let watchdogId: number | undefined = window.setTimeout(() => {
      setError(
        new TimeoutError(
          'The document took too long to load. Check your network connection and try reloading the page.'
        )
      );
    }, DATA_FETCH_TIMEOUT_MS);
    const clearWatchdog = () => {
      if (watchdogId) {
        window.clearTimeout(watchdogId);
        watchdogId = undefined;
      }
    };
    controller.onChange((data: CMSDoc) => {
      clearWatchdog();
      setError(null);
      setLoading(false);
      setDocToCache(data.id, data);
    });
    controller.onError((err: unknown) => {
      clearWatchdog();
      setError(err);
    });
    controller.start();
    return () => {
      clearWatchdog();
      controller.dispose();
    };
  }, [controller]);

  // Automatically start/stop the db watcher N seconds after the browser
  // visibility state changes.
  useEffect(() => {
    let visibilityTimeoutId: number | undefined;
    const onVisibilityChange = () => {
      if (document.hidden || document.visibilityState !== 'visible') {
        visibilityTimeoutId = window.setTimeout(() => {
          controller.stop();
        }, VISIBILITY_TIMEOUT);
      } else {
        if (visibilityTimeoutId) {
          clearTimeout(visibilityTimeoutId);
          visibilityTimeoutId = undefined;
        }
        if (!controller.started) {
          controller.start();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (visibilityTimeoutId) {
        clearTimeout(visibilityTimeoutId);
      }
    };
  }, [controller]);

  const contextValue = useMemo(
    () => ({loading, error, controller}),
    [loading, error, controller]
  );

  return (
    <DRAFT_DOC_CONTEXT.Provider value={contextValue}>
      {props.children}
    </DRAFT_DOC_CONTEXT.Provider>
  );
}

export interface DraftDocContextProviderProps {
  value: DraftDocContext;
  children?: ComponentChildren;
}

export function DraftDocContextProvider(props: DraftDocContextProviderProps) {
  return (
    <DRAFT_DOC_CONTEXT.Provider value={props.value}>
      {props.children}
    </DRAFT_DOC_CONTEXT.Provider>
  );
}

export function useDraftDoc(): DraftDocContext {
  const value = useContext(DRAFT_DOC_CONTEXT);
  if (!value) {
    throw new Error('useDraftDoc() should be used within a <DraftDocProvider>');
  }
  return value;
}

/**
 * Returns the draft doc context, or `null` when not used within a
 * `<DraftDocProvider>`.
 */
export function useOptionalDraftDoc(): DraftDocContext | null {
  return useContext(DRAFT_DOC_CONTEXT);
}

/**
 * Hook for subscribing to changes to a draft doc's save state.
 */
export function useDraftDocSaveState(cb: (saveState: SaveState) => void) {
  const {controller} = useDraftDoc();
  useEffect(() => {
    return controller.onSaveStateChange(cb);
  }, [controller]);
}

/**
 * Hook for subscribing to all data changes to a draft doc.
 */
export function useDraftDocData(cb: (data: CMSDoc) => void) {
  const {controller} = useDraftDoc();
  useEffect(() => {
    return controller.onChange(cb);
  }, [controller]);
}

/**
 * Hook for subscribing to changes to a specific field in a doc.
 *
 * ```
 * useDraftDocFieldData('fields.meta.title', (title) => {
 *   console.log(`title: ${title}`);
 * })
 * ```
 */
export function useDraftDocField<T>(deepKey: string, cb: (data: T) => void) {
  const {controller} = useDraftDoc();
  useEffect(() => {
    return controller.subscribe(deepKey, cb);
  }, [controller]);
}

export interface DraftDocHistoryState {
  canUndo: boolean;
  canRedo: boolean;
  /** Optional label of the entry that would be undone, e.g. "Removed item". */
  undoLabel?: string;
  redoLabel?: string;
  undo: () => void;
  redo: () => void;
}

/**
 * Hook for the doc editor's undo/redo controls. Subscribes to history stack
 * changes and surfaces a toast when an undo/redo is discarded because the
 * targeted field was changed elsewhere (e.g. by another editor).
 */
export function useDraftDocHistory(): DraftDocHistoryState {
  const {controller} = useDraftDoc();

  const readState = () => ({
    canUndo: controller.history.canUndo(),
    canRedo: controller.history.canRedo(),
    undoLabel: controller.history.peekUndo()?.label,
    redoLabel: controller.history.peekRedo()?.label,
  });
  const [state, setState] = useState(readState);

  useEffect(() => {
    setState(readState());
    return controller.on(DraftDocEventType.HISTORY_CHANGE, () => {
      setState(readState());
    });
  }, [controller]);

  const notifyConflict = (label: string) => {
    showNotification({
      title: `${label} discarded`,
      message: 'This field was changed by another editor.',
      color: 'yellow',
      autoClose: 5000,
    });
  };

  const undo = () => {
    const result = controller.undo();
    if (result.status === 'conflict') {
      notifyConflict('Undo');
    }
  };

  const redo = () => {
    const result = controller.redo();
    if (result.status === 'conflict') {
      notifyConflict('Redo');
    }
  };

  return {...state, undo, redo};
}

/**
 * Hook that fires a callback whenever an undo/redo write is applied to the
 * draft. The callback receives the list of deepkeys that were written. Used
 * by components that mirror draft state locally (e.g. array fields) and are
 * not subscribed to the exact keys an undo may touch.
 */
export function useDraftDocHistoryApplied(cb: (keys: string[]) => void) {
  const {controller} = useDraftDoc();
  useEffect(() => {
    return controller.on(DraftDocEventType.HISTORY_APPLIED, cb);
  }, [controller]);
}

/**
 * A hook with a similar interface as `useState()` that manages the state of a
 * value within a draft doc.
 */
export function useDraftDocValue<T>(deepKey: string, defaultValue?: T) {
  const {controller} = useDraftDoc();
  const [value, setValue] = useState<T>(
    controller.getValue(deepKey) ?? defaultValue
  );

  useEffect(() => {
    return controller.subscribe(deepKey, (newValue: T) => {
      setValue(newValue);
    });
  }, [controller]);

  const setDraftValue = (newValue: T) => {
    setValue(newValue);
    if (newValue === null || newValue === undefined) {
      controller.removeKey(deepKey);
    } else {
      controller.updateKey(deepKey, newValue);
    }
  };

  return [value, setDraftValue] as const;
}
