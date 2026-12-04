import {
  Timestamp,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  GsheetDataFormat,
  marshalDataSourceData,
  unmarshalDataSourceData,
} from '../../../shared/data-source.js';
import {GSpreadsheet, parseSpreadsheetUrl} from '../../integrations/gsheets.js';
import {MultiBatch} from '../../utils/batch.js';
import {logAction} from '../logs/actions.js';
import type {ReleaseRollbackRecorder} from '../releases/release-rollback.js';

export type DataSourceType = 'http' | 'gsheet';

export type HttpMethod = 'GET' | 'POST';

export type {GsheetDataFormat};

export type CronUnit = 'minutes' | 'hours' | 'days';

/**
 * Data source sync schedule type.
 *
 * - `interval`: sync every N minutes/hours/days (uses `interval` + `unit`).
 * - `daily` / `weekly` / `custom`: sync on a specific cron schedule (uses
 *   `expression` + `timezone`). `daily` and `weekly` are UI presets stored as
 *   standard cron expressions; `custom` allows an arbitrary expression.
 */
export type CronScheduleType = 'interval' | 'daily' | 'weekly' | 'custom';

export interface DataSourceCron {
  enabled: boolean;
  /**
   * Scheduling mode. Defaults to `interval` when unset (for backwards
   * compatibility).
   */
  schedule?: CronScheduleType;
  /** Interval value, used when `schedule` is `interval`. */
  interval?: number;
  /** Interval unit, used when `schedule` is `interval`. */
  unit?: CronUnit;
  /**
   * Standard 5-field cron expression, used when `schedule` is `daily`,
   * `weekly`, or `custom`, e.g. `0 19 * * *` for "every day at 7pm".
   */
  expression?: string;
  /**
   * IANA timezone used to evaluate `expression`, e.g. `America/New_York`.
   * Defaults to UTC when unset.
   */
  timezone?: string;
  autoPublish?: boolean;
}

export interface DataSource {
  id: string;
  description?: string;
  type: 'http' | 'gsheet';
  url: string;
  /**
   * Currently only used by gsheet. `map` returns the sheet as an array of
   * objects keyed by the header row, `grid` returns the sheet as an array of
   * arrays of strings (including the header row).
   */
  dataFormat?: GsheetDataFormat;
  /**
   * Options for HTTP requests.
   */
  httpOptions?: {
    method: HttpMethod;
    headers?: Record<string, string>;
    body?: string;
  };
  previewUrl?: string;
  cron?: DataSourceCron;
  createdAt: Timestamp;
  createdBy: string;
  syncedAt?: Timestamp;
  syncedBy?: string;
  publishedAt?: Timestamp;
  publishedBy?: string;
  archivedAt?: Timestamp;
  archivedBy?: string;
}

export interface DataSourceData<T = any> {
  dataSource: DataSource;
  data: T;
  /** Optional list of column headers (for gsheet sources). */
  headers?: string[];
}

/**
 * Converts data from the format stored in the db. `grid` data is stored as an
 * array of `{cells}` maps since Firestore doesn't allow nested arrays.
 */
function unmarshalData(dataSourceData: DataSourceData): DataSourceData {
  return {
    ...dataSourceData,
    data: unmarshalDataSourceData(
      dataSourceData.dataSource?.dataFormat,
      dataSourceData.data
    ),
  };
}

export async function addDataSource(
  id: string,
  dataSource: Partial<DataSource>
) {
  if (!id) {
    throw new Error('missing data source id');
  }
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const docRef = doc(db, 'Projects', projectId, 'DataSources', id);
  await setDoc(docRef, {
    ...dataSource,
    id: id,
    createdAt: serverTimestamp(),
    createdBy: window.firebase.user.email,
  });
  logAction('datasource.create', {metadata: {datasourceId: id}});
}

export async function listDataSources(): Promise<DataSource[]> {
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const colRef = collection(db, 'Projects', projectId, 'DataSources');
  const q = query(colRef);
  const querySnapshot = await getDocs(q);
  const res: DataSource[] = [];
  querySnapshot.forEach((doc) => {
    res.push(doc.data() as DataSource);
  });
  return res;
}

/**
 * Retrieves data source configuration object.
 */
export async function getDataSource(id: string) {
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const docRef = doc(db, 'Projects', projectId, 'DataSources', id);
  const snapshot = await getDoc(docRef);
  if (!snapshot.exists()) {
    return null;
  }
  return snapshot.data() as DataSource;
}

/**
 * Retrieves data synced from a data source.
 */
export async function getFromDataSource<T = any>(
  id: string,
  options?: {mode?: 'draft' | 'published'}
): Promise<DataSourceData<T> | null> {
  const mode = options?.mode || 'draft';
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const dataDocRef = doc(
    db,
    'Projects',
    projectId,
    'DataSources',
    id,
    'Data',
    mode
  );
  const snapshot = await getDoc(dataDocRef);
  if (snapshot.exists()) {
    return unmarshalData(
      snapshot.data() as DataSourceData
    ) as DataSourceData<T>;
  }
  return null;
}

export async function updateDataSource(
  id: string,
  dataSource: Partial<DataSource>
) {
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const docRef = doc(db, 'Projects', projectId, 'DataSources', id);
  await updateDoc(docRef, dataSource);
  logAction('datasource.save', {metadata: {datasourceId: id}});
}

export async function archiveDataSource(id: string) {
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const docRef = doc(db, 'Projects', projectId, 'DataSources', id);
  await updateDoc(docRef, {
    archivedAt: serverTimestamp(),
    archivedBy: window.firebase.user.email,
  });
  logAction('datasource.archive', {metadata: {datasourceId: id}});
}

export async function unarchiveDataSource(id: string) {
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const docRef = doc(db, 'Projects', projectId, 'DataSources', id);
  await updateDoc(docRef, {
    archivedAt: deleteField(),
    archivedBy: deleteField(),
  });
  logAction('datasource.unarchive', {metadata: {datasourceId: id}});
}

export async function syncDataSource(id: string) {
  const dataSource = await getDataSource(id);
  if (!dataSource) {
    throw new Error(`data source not found: ${id}`);
  }
  if (dataSource.archivedAt) {
    throw new Error(`data source is archived: ${id}`);
  }

  // To avoid CORS issues, non-relative HTTP fetches are handled on the server.
  // This may change in the future.
  if (
    dataSource.type === 'http' &&
    dataSource.url &&
    !isRelativeUrl(dataSource.url)
  ) {
    const res = await fetch('/cms/api/data.sync', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({id: dataSource.id}),
    });
    if (res.status !== 200) {
      const err = await res.text();
      throw new Error(`sync failed: ${err}`);
    }
  } else {
    const {data, headers} = await fetchData(dataSource);

    const projectId = window.__ROOT_CTX.rootConfig.projectId;
    const db = window.firebase.db;

    const dataSourceDocRef = doc(db, 'Projects', projectId, 'DataSources', id);
    const dataDocRef = doc(
      db,
      'Projects',
      projectId,
      'DataSources',
      id,
      'Data',
      'draft'
    );

    const updatedDataSource: DataSource = {
      ...dataSource,
      syncedAt: Timestamp.now(),
      syncedBy: window.firebase.user.email!,
    };

    const batch = writeBatch(db);
    batch.set(dataDocRef, {
      dataSource: updatedDataSource,
      data: marshalDataSourceData(dataSource.dataFormat, data),
      ...(headers ? {headers} : {}),
    });
    batch.update(dataSourceDocRef, {
      syncedAt: Timestamp.now(),
      syncedBy: window.firebase.user.email!,
    });
    await batch.commit();
  }

  console.log(`synced data source: ${id}`);
  logAction('datasource.sync', {metadata: {datasourceId: id}});
}

export async function publishDataSource(id: string) {
  const dataSource = await getDataSource(id);
  if (!dataSource) {
    throw new Error(`data source not found: ${id}`);
  }
  if (dataSource.archivedAt) {
    throw new Error(`data source is archived: ${id}`);
  }

  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const dataSourceDocRef = doc(db, 'Projects', projectId, 'DataSources', id);
  const dataDocRefDraft = doc(
    db,
    'Projects',
    projectId,
    'DataSources',
    id,
    'Data',
    'draft'
  );
  const dataDocRefPublished = doc(
    db,
    'Projects',
    projectId,
    'DataSources',
    id,
    'Data',
    'published'
  );

  const dataRes = await getFromDataSource(id, {mode: 'draft'});

  const updatedDataSource: DataSource = {
    ...dataSource,
    publishedAt: Timestamp.now(),
    publishedBy: window.firebase.user.email!,
  };

  const batch = writeBatch(db);
  batch.set(dataDocRefPublished, {
    dataSource: updatedDataSource,
    data: marshalDataSourceData(dataSource.dataFormat, dataRes?.data ?? null),
    ...(dataRes?.headers ? {headers: dataRes.headers} : {}),
  });
  batch.update(dataDocRefDraft, {
    dataSource: updatedDataSource,
  });
  batch.update(dataSourceDocRef, {
    publishedAt: Timestamp.now(),
    publishedBy: window.firebase.user.email!,
  });
  await batch.commit();

  console.log(`published data ${id}`);
  logAction('datasource.publish', {metadata: {datasourceId: id}});
}

export async function unpublishDataSource(id: string) {
  const dataSource = await getDataSource(id);
  if (!dataSource) {
    throw new Error(`data source not found: ${id}`);
  }

  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const dataSourceDocRef = doc(db, 'Projects', projectId, 'DataSources', id);
  const dataDocRefDraft = doc(
    db,
    'Projects',
    projectId,
    'DataSources',
    id,
    'Data',
    'draft'
  );
  const dataDocRefPublished = doc(
    db,
    'Projects',
    projectId,
    'DataSources',
    id,
    'Data',
    'published'
  );

  const batch = writeBatch(db);
  // Remove the "published" metadata from the DataSource document.
  batch.update(dataSourceDocRef, {
    publishedAt: deleteField(),
    publishedBy: deleteField(),
  });
  // Also remove the "published" metadata from the embedded `dataSource`
  // object on the draft data doc so it stays in sync.
  const draftSnapshot = await getDoc(dataDocRefDraft);
  if (draftSnapshot.exists()) {
    batch.update(dataDocRefDraft, {
      'dataSource.publishedAt': deleteField(),
      'dataSource.publishedBy': deleteField(),
    });
  }
  // Delete the "published" data doc.
  batch.delete(dataDocRefPublished);
  await batch.commit();

  console.log(`unpublished data source: ${id}`);
  logAction('datasource.unpublish', {metadata: {datasourceId: id}});
}

export async function cmsPublishDataSources(
  ids: string[],
  options?: {
    batch?: MultiBatch;
    commitBatch?: boolean;
    /**
     * Records each data source's pre-release state so the release can be
     * rolled back. See `release-rollback.ts`.
     */
    rollbackRecorder?: ReleaseRollbackRecorder;
  }
) {
  if (ids.length === 0) {
    return;
  }
  const db = window.firebase.db;
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const batch = options?.batch || new MultiBatch(db);
  for (const id of ids) {
    const dataSource = await getDataSource(id);
    if (!dataSource) {
      throw new Error(`data source not found: ${id}`);
    }
    if (dataSource.archivedAt) {
      throw new Error(`data source is archived: ${id}`);
    }
    const dataRes = await getFromDataSource(id, {mode: 'draft'});
    const dataSourceDocRef = doc(db, 'Projects', projectId, 'DataSources', id);
    const dataDocRefDraft = doc(
      db,
      'Projects',
      projectId,
      'DataSources',
      id,
      'Data',
      'draft'
    );
    const dataDocRefPublished = doc(
      db,
      'Projects',
      projectId,
      'DataSources',
      id,
      'Data',
      'published'
    );
    const updatedDataSource = {
      ...dataSource,
      publishedAt: serverTimestamp(),
      publishedBy: window.firebase.user.email!,
    };
    // Keep all writes for a single data source (plus its rollback snapshot)
    // atomic within a single underlying batch.
    batch.group((b) => {
      b.set(dataDocRefPublished, {
        dataSource: updatedDataSource,
        data: marshalDataSourceData(
          dataSource.dataFormat,
          dataRes?.data ?? null
        ),
        ...(dataRes?.headers ? {headers: dataRes.headers} : {}),
      });
      b.update(dataDocRefDraft, {dataSource: updatedDataSource});
      b.update(dataSourceDocRef, {
        publishedAt: serverTimestamp(),
        publishedBy: window.firebase.user.email!,
      });
      options?.rollbackRecorder?.recordDataSource(b, id);
    });
    logAction('datasource.publish', {metadata: {datasourceId: id}});
  }
  if (!options?.batch || options?.commitBatch) {
    await batch.commit();
  }
}

export async function deleteDataSource(id: string) {
  const projectId = window.__ROOT_CTX.rootConfig.projectId;
  const db = window.firebase.db;
  const dataSourceDocRef = doc(db, 'Projects', projectId, 'DataSources', id);
  const dataDocRefDraft = doc(
    db,
    'Projects',
    projectId,
    'DataSources',
    id,
    'Data',
    'draft'
  );
  const dataDocRefPublished = doc(
    db,
    'Projects',
    projectId,
    'DataSources',
    id,
    'Data',
    'published'
  );
  // Only add deletes for Data docs that exist so contributors (who cannot
  // delete Data/published) can delete unpublished data sources cleanly.
  const [draftSnap, publishedSnap] = await Promise.all([
    getDoc(dataDocRefDraft),
    getDoc(dataDocRefPublished),
  ]);
  const batch = writeBatch(db);
  if (draftSnap.exists()) {
    batch.delete(dataDocRefDraft);
  }
  if (publishedSnap.exists()) {
    batch.delete(dataDocRefPublished);
  }
  batch.delete(dataSourceDocRef);
  await batch.commit();
  console.log(`deleted data source ${id}`);
  logAction('datasource.delete', {metadata: {datasourceId: id}});
}

interface FetchedData {
  data: any;
  headers?: string[];
}

async function fetchData(dataSource: DataSource): Promise<FetchedData> {
  if (dataSource.type === 'http') {
    const data = await fetchHttpData(dataSource);
    return {data};
  }
  if (dataSource.type === 'gsheet') {
    return await fetchGsheetData(dataSource);
  }
  throw new Error(`unsupported data source: ${dataSource.type}`);
}

async function fetchGsheetData(dataSource: DataSource): Promise<FetchedData> {
  const gsheetId = parseSpreadsheetUrl(dataSource.url);
  if (!gsheetId?.spreadsheetId) {
    throw new Error(`failed to parse google sheet url: ${dataSource.url}`);
  }

  const gspreadsheet = new GSpreadsheet(gsheetId.spreadsheetId);
  const gsheet = await gspreadsheet.getSheet(gsheetId.gid ?? 0);
  if (!gsheet) {
    throw new Error(`could not find sheet: ${dataSource.url}`);
  }

  const [headers, rows] = await gsheet.getValues();
  if (headers.length === 0 && rows.length === 0) {
    return {data: [], headers: []};
  }
  if (dataSource.dataFormat === 'grid') {
    // Grid data includes the header row so that the data mirrors the sheet.
    return {data: [headers, ...rows], headers};
  }
  const mapData = rows.map((row) => {
    const item: Record<string, string> = {};
    row.forEach((val, i) => {
      const key = headers[i];
      if (key) {
        item[key] = String(val || '');
      }
    });
    return item;
  });
  return {data: mapData, headers};
}

async function fetchHttpData(dataSource: DataSource) {
  // Only relative URLs are supported with this method.
  if (!isRelativeUrl(dataSource.url)) {
    throw new Error(`unsupported url: ${dataSource.url}`);
  }

  const res = await fetch(dataSource.url, {
    method: dataSource.httpOptions?.method || 'GET',
    headers: dataSource.httpOptions?.headers || [],
    body: dataSource.httpOptions?.body || undefined,
  });

  if (res.status !== 200) {
    const err = await res.text();
    throw new Error(`req failed: ${err}`);
  }

  const contentType = String(res.headers.get('content-type'));
  if (contentType.includes('application/json')) {
    return await res.json();
  }
  return res.text();
}

function isRelativeUrl(url: string) {
  return url && url.startsWith('/');
}

/**
 * Returns true if the data source was synced after it was last published, so
 * its draft data may differ from what's live.
 */
export function testHasUnpublishedChanges(dataSource: DataSource): boolean {
  const syncedAt = dataSource.syncedAt?.toMillis?.();
  const publishedAt = dataSource.publishedAt?.toMillis?.();
  if (!syncedAt || !publishedAt) {
    return false;
  }
  return syncedAt > publishedAt;
}

/**
 * Returns true if the data source has synced data that isn't live yet: it has
 * been synced and either never published or synced since it was published.
 */
export function testHasDataToPublish(dataSource: DataSource): boolean {
  const syncedAt = dataSource.syncedAt?.toMillis?.();
  if (!syncedAt) {
    return false;
  }
  const publishedAt = dataSource.publishedAt?.toMillis?.();
  return !publishedAt || syncedAt > publishedAt;
}

/**
 * Returns why the data source can't be published right now, or an empty
 * string if it can.
 */
export function getPublishDisabledReason(
  dataSource: DataSource,
  canPublish: boolean
): string {
  if (dataSource.archivedAt) {
    return 'Data source is archived';
  }
  if (!canPublish) {
    return "You don't have access to publish this data source";
  }
  if (!testHasDataToPublish(dataSource)) {
    return dataSource.syncedAt
      ? 'The latest sync is already published'
      : 'Sync the data source before publishing';
  }
  return '';
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Describes a data source's sync schedule, e.g. "Every 6 hours", "Daily at
 * 7:00 PM" or "Manual" when scheduled sync is off.
 */
export function formatCronSchedule(cron?: DataSourceCron): string {
  if (!cron?.enabled) {
    return 'Manual';
  }
  const schedule = cron.schedule || 'interval';
  if (schedule === 'interval') {
    const interval = cron.interval || 1;
    const unit = (cron.unit || 'hours').replace(/s$/, '');
    return interval === 1 ? `Every ${unit}` : `Every ${interval} ${unit}s`;
  }
  const fields = (cron.expression || '').trim().split(/\s+/);
  const minute = parseInt(fields[0], 10);
  const hour = parseInt(fields[1], 10);
  const time =
    Number.isNaN(minute) || Number.isNaN(hour)
      ? ''
      : new Date(2000, 0, 1, hour, minute).toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
        });
  if (schedule === 'daily' && time) {
    return `Daily at ${time}`;
  }
  if (schedule === 'weekly' && time) {
    const weekday = WEEKDAYS[parseInt(fields[4], 10) % 7];
    if (weekday) {
      return `Weekly on ${weekday} at ${time}`;
    }
  }
  return cron.expression ? `Cron: ${cron.expression}` : 'Scheduled';
}
