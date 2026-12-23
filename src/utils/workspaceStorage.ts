import {AppSettings, GisLayer, StationSetup, SurveyJob} from '../types/survey';
import {AndroidS5BridgeApi} from '../services/trimbleS5Driver';
import {
  exportSurveyFile,
  ExportResult,
  FsFileHandleLike,
  getSavedExportDirectoryInfo,
  loadDirHandleFromIdb,
  sanitizeFilenameSegment,
  uint8ArrayToBase64,
} from './exportManager';

export const WORKSPACE_FILENAME = 'S5FieldSurvey_workspace.json';
export const IMPORT_ARCHIVE_SUBFOLDER = '取込データ';
export const WORKSPACE_META_STORAGE_KEY = 's5_workspace_meta_v1';

const WORKSPACE_IDB_NAME = 's5_workspace_idb_v1';
const WORKSPACE_IDB_STORE = 'workspace';
const WORKSPACE_IDB_KEY = 'snapshot';
const WORKSPACE_META_IDB_KEY = 'meta';

export interface WorkspaceSnapshotV1 {
  format: 's5_fieldsurvey_workspace';
  version: 1;
  updatedAt: number;
  activeJobId: string;
  jobs: SurveyJob[];
  settings?: Partial<AppSettings>;
  gisLayersByJob?: Record<string, GisLayer[]>;
}

export interface WorkspaceMeta {
  updatedAt: number;
  hasUserData: boolean;
  storagePromptDone: boolean;
  lastSyncedAt?: number;
  lastDirName?: string;
}

export type DirectoryReadResult =
  | {
      status: 'found';
      snapshot: WorkspaceSnapshotV1;
      dirName: string;
      sourceFilename: string;
      fileLastModified?: number;
    }
  | {status: 'empty'; dirName: string}
  | {status: 'permission_required'; dirName: string}
  | {status: 'not_configured'}
  | {status: 'error'; dirName?: string; error: string};

type WindowWithSafCallbacks = Window & {
  AndroidS5Bridge?: AndroidS5BridgeApi;
  __onAndroidSafReadResult?: (requestId: string, resJson: string) => void;
  __onAndroidSafWriteResult?: (requestId: string, resJson: string) => void;
};

const pendingSafReads = new Map<string, (resJson: string) => void>();
const pendingSafWrites = new Map<string, (resJson: string) => void>();
let safCallbacksInstalled = false;
let safReqSeq = 0;

function ensureAndroidSafCallbacks() {
  if (typeof window === 'undefined' || safCallbacksInstalled) return;
  safCallbacksInstalled = true;
  const win = window as unknown as WindowWithSafCallbacks;
  win.__onAndroidSafReadResult = (requestId: string, resJson: string) => {
    const resolver = pendingSafReads.get(requestId);
    if (resolver) {
      pendingSafReads.delete(requestId);
      resolver(resJson);
    }
  };
  win.__onAndroidSafWriteResult = (requestId: string, resJson: string) => {
    const resolver = pendingSafWrites.get(requestId);
    if (resolver) {
      pendingSafWrites.delete(requestId);
      resolver(resJson);
    }
  };
}

function getBridge(): AndroidS5BridgeApi | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as WindowWithSafCallbacks).AndroidS5Bridge;
}

async function readAndroidSafTextAsync(
  bridge: AndroidS5BridgeApi,
  filename: string,
  subfolder?: string
): Promise<{ok: boolean; exists: boolean; text?: string; lastModified?: number; error?: string}> {
  if (bridge.readTextFileFromExportDirectoryAsync) {
    ensureAndroidSafCallbacks();
    const requestId = `saf_r_${++safReqSeq}_${Date.now()}`;
    const rawJson = await new Promise<string>((resolve) => {
      const timer = window.setTimeout(() => {
        pendingSafReads.delete(requestId);
        resolve(JSON.stringify({ok: false, exists: false, error: '読込タイムアウト'}));
      }, 20000);
      pendingSafReads.set(requestId, (resJson) => {
        window.clearTimeout(timer);
        resolve(resJson);
      });
      bridge.readTextFileFromExportDirectoryAsync!(requestId, filename, subfolder ?? '');
    });
    return JSON.parse(rawJson);
  }
  if (bridge.readTextFileFromExportDirectory) {
    return JSON.parse(bridge.readTextFileFromExportDirectory(filename, subfolder ?? ''));
  }
  return {ok: false, exists: false, error: '読込ブリッジ未対応'};
}

async function writeAndroidSafTextAsync(
  bridge: AndroidS5BridgeApi,
  filename: string,
  mime: string,
  textContent: string,
  subfolder?: string
): Promise<{ok: boolean; pathLabel?: string; error?: string}> {
  if (bridge.saveTextFileToExportDirectoryAsync) {
    ensureAndroidSafCallbacks();
    const requestId = `saf_w_${++safReqSeq}_${Date.now()}`;
    const rawJson = await new Promise<string>((resolve) => {
      const timer = window.setTimeout(() => {
        pendingSafWrites.delete(requestId);
        resolve(JSON.stringify({ok: false, error: '保存タイムアウト'}));
      }, 25000);
      pendingSafWrites.set(requestId, (resJson) => {
        window.clearTimeout(timer);
        resolve(resJson);
      });
      bridge.saveTextFileToExportDirectoryAsync!(
        requestId,
        filename,
        mime,
        textContent,
        subfolder ?? ''
      );
    });
    return JSON.parse(rawJson);
  }
  if (bridge.saveFileToExportDirectory) {
    const bytes = new TextEncoder().encode(textContent);
    return JSON.parse(
      bridge.saveFileToExportDirectory(
        filename,
        mime,
        uint8ArrayToBase64(bytes),
        subfolder ?? ''
      )
    );
  }
  return {ok: false, error: '保存ブリッジ未対応'};
}

export function loadWorkspaceMeta(): WorkspaceMeta {
  try {
    const raw = localStorage.getItem(WORKSPACE_META_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WorkspaceMeta>;
      return {
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
        hasUserData: Boolean(parsed.hasUserData),
        storagePromptDone: Boolean(parsed.storagePromptDone),
        lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : undefined,
        lastDirName: typeof parsed.lastDirName === 'string' ? parsed.lastDirName : undefined,
      };
    }
  } catch {
    // ignore
  }
  return {
    updatedAt: 0,
    hasUserData: false,
    storagePromptDone: false,
  };
}

export function saveWorkspaceMeta(patch: Partial<WorkspaceMeta>): WorkspaceMeta {
  const next: WorkspaceMeta = {
    ...loadWorkspaceMeta(),
    ...patch,
  };
  try {
    localStorage.setItem(WORKSPACE_META_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  void saveMetaToIdb(next);
  return next;
}

function openWorkspaceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(WORKSPACE_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(WORKSPACE_IDB_STORE)) {
        db.createObjectStore(WORKSPACE_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open workspace DB'));
  });
}

async function saveMetaToIdb(meta: WorkspaceMeta): Promise<void> {
  try {
    const db = await openWorkspaceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WORKSPACE_IDB_STORE, 'readwrite');
      tx.objectStore(WORKSPACE_IDB_STORE).put(meta, WORKSPACE_META_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function loadWorkspaceMetaFromIdb(): Promise<WorkspaceMeta | null> {
  try {
    const db = await openWorkspaceDb();
    const res = await new Promise<WorkspaceMeta | null>((resolve, reject) => {
      const tx = db.transaction(WORKSPACE_IDB_STORE, 'readonly');
      const req = tx.objectStore(WORKSPACE_IDB_STORE).get(WORKSPACE_META_IDB_KEY);
      req.onsuccess = () => resolve((req.result as WorkspaceMeta | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function saveWorkspaceToIdb(snapshot: WorkspaceSnapshotV1): Promise<boolean> {
  try {
    const db = await openWorkspaceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(WORKSPACE_IDB_STORE, 'readwrite');
      tx.objectStore(WORKSPACE_IDB_STORE).put(snapshot, WORKSPACE_IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch {
    return false;
  }
}

export async function loadWorkspaceFromIdb(): Promise<WorkspaceSnapshotV1 | null> {
  try {
    const db = await openWorkspaceDb();
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(WORKSPACE_IDB_STORE, 'readonly');
      const req = tx.objectStore(WORKSPACE_IDB_STORE).get(WORKSPACE_IDB_KEY);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return normalizeWorkspaceSnapshot(raw);
  } catch {
    return null;
  }
}

export async function requestPersistentBrowserStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export function normalizeSurveyJob(raw: Partial<SurveyJob>): SurveyJob | null {
  if (!raw || typeof raw.name !== 'string' || !Array.isArray(raw.points) || !raw.station) {
    return null;
  }
  const id = typeof raw.id === 'string' && raw.id ? raw.id : `job_${Date.now()}`;
  const fallbackSid = raw.station.isOriented
    ? raw.station.sessionId || `${id}_st_init`
    : raw.station.sessionId;
  const normalizedStation: StationSetup = {
    ...raw.station,
    sessionId: fallbackSid,
    setupConfirmed:
      raw.station.isOriented && raw.station.setupConfirmed === undefined
        ? true
        : raw.station.setupConfirmed,
  };
  const normalizedHistory =
    Array.isArray(raw.stationHistory) && raw.stationHistory.length > 0
      ? raw.stationHistory
      : normalizedStation.isOriented
      ? [normalizedStation]
      : [];

  return {
    id,
    name: raw.name,
    zone: typeof raw.zone === 'number' ? raw.zone : 2,
    scaleFactor: typeof raw.scaleFactor === 'number' && raw.scaleFactor > 0 ? raw.scaleFactor : 1.0,
    createdAt: raw.createdAt || new Date().toISOString(),
    station: normalizedStation,
    stationHistory: normalizedHistory,
    points: raw.points,
    lines: Array.isArray(raw.lines) ? raw.lines : [],
    observations: Array.isArray(raw.observations) ? raw.observations : [],
    traverseHistory: Array.isArray(raw.traverseHistory) ? raw.traverseHistory : [],
    tieHistory: Array.isArray(raw.tieHistory) ? raw.tieHistory : [],
    inspections: Array.isArray(raw.inspections) ? raw.inspections : [],
    photos: Array.isArray(raw.photos) ? raw.photos : [],
    mapOverlay: raw.mapOverlay ?? null,
    memos: Array.isArray(raw.memos) ? raw.memos : [],
    structures: Array.isArray(raw.structures) ? raw.structures : [],
    rounds: Array.isArray(raw.rounds) ? raw.rounds : [],
    crossSections: Array.isArray(raw.crossSections) ? raw.crossSections : [],
    alignmentRoute: raw.alignmentRoute ?? null,
    hiddenPointIds: Array.isArray(raw.hiddenPointIds) ? raw.hiddenPointIds : [],
    stakeoutHiddenPointIds: Array.isArray(raw.stakeoutHiddenPointIds)
      ? raw.stakeoutHiddenPointIds
      : [],
    showHashPoints: Boolean(raw.showHashPoints),
  };
}

export function normalizeWorkspaceSnapshot(raw: unknown): WorkspaceSnapshotV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  // Full workspace snapshot format
  if (Array.isArray(obj.jobs) && obj.jobs.length > 0) {
    const jobs = obj.jobs
      .map((j) => normalizeSurveyJob(j as Partial<SurveyJob>))
      .filter((j): j is SurveyJob => j !== null);
    if (jobs.length === 0) return null;
    const rawActiveId = typeof obj.activeJobId === 'string' ? obj.activeJobId : '';
    const activeJobId = jobs.some((j) => j.id === rawActiveId) ? rawActiveId : jobs[0].id;
    const updatedAt =
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) && obj.updatedAt > 0
        ? obj.updatedAt
        : Date.now();

    const rawGis =
      obj.gisLayersByJob && typeof obj.gisLayersByJob === 'object'
        ? (obj.gisLayersByJob as Record<string, GisLayer[]>)
        : undefined;

    return {
      format: 's5_fieldsurvey_workspace',
      version: 1,
      updatedAt,
      activeJobId,
      jobs,
      settings:
        obj.settings && typeof obj.settings === 'object'
          ? (obj.settings as Partial<AppSettings>)
          : undefined,
      gisLayersByJob: rawGis,
    };
  }

  // Fallback: single-job backup (.s5job.json)
  const singleJob = normalizeSurveyJob(obj as Partial<SurveyJob>);
  if (singleJob) {
    return {
      format: 's5_fieldsurvey_workspace',
      version: 1,
      updatedAt: Date.now(),
      activeJobId: singleJob.id,
      jobs: [singleJob],
    };
  }

  return null;
}

export function serializeGisLayersForWorkspace(
  byJob: Record<string, GisLayer[]>
): Record<string, GisLayer[]> {
  const out: Record<string, GisLayer[]> = {};
  for (const [jobId, layers] of Object.entries(byJob)) {
    if (!Array.isArray(layers) || layers.length === 0) continue;
    // Keep GeoJSON, GIS-CSV, and URL PMTiles (local .pmtiles binary files stay in IndexedDB)
    const portable = layers.filter(
      (l) => !(l.kind === 'pmtiles' && l.pmtilesMeta?.sourceType === 'file')
    );
    if (portable.length > 0) {
      out[jobId] = portable;
    }
  }
  return out;
}

export async function readWorkspaceFromDirectory(options?: {
  requestPermission?: boolean;
}): Promise<DirectoryReadResult> {
  const bridge = getBridge();
  const isAndroidNative = Boolean(bridge?.isAndroidNative?.());

  if (isAndroidNative && bridge) {
    try {
      const info = await getSavedExportDirectoryInfo();
      if (!info.configured) {
        return {status: 'not_configured'};
      }
      const dirName = info.name || '選択フォルダ';
      const primary = await readAndroidSafTextAsync(bridge, WORKSPACE_FILENAME, '');
      if (primary.ok && primary.exists && primary.text) {
        const snap = normalizeWorkspaceSnapshot(JSON.parse(primary.text));
        if (snap) {
          return {
            status: 'found',
            snapshot: snap,
            dirName,
            sourceFilename: WORKSPACE_FILENAME,
            fileLastModified: primary.lastModified,
          };
        }
      }

      // Check fallback .s5ws.json or .s5job.json backups in root directory
      if (bridge.listExportDirectoryFilesJson) {
        const listRes = JSON.parse(bridge.listExportDirectoryFilesJson('')) as {
          ok?: boolean;
          files?: Array<{name: string; lastModified?: number}>;
        };
        const candidates = (listRes.files ?? [])
          .filter((f) => /\.s5ws\.json$/i.test(f.name) || /\.s5job\.json$/i.test(f.name))
          .sort((a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0));
        for (const cand of candidates) {
          const r = await readAndroidSafTextAsync(bridge, cand.name, '');
          if (r.ok && r.exists && r.text) {
            try {
              const snap = normalizeWorkspaceSnapshot(JSON.parse(r.text));
              if (snap) {
                return {
                  status: 'found',
                  snapshot: snap,
                  dirName,
                  sourceFilename: cand.name,
                  fileLastModified: r.lastModified,
                };
              }
            } catch {
              // continue searching
            }
          }
        }
      }

      return {status: 'empty', dirName};
    } catch (err) {
      return {
        status: 'error',
        error: (err as Error)?.message || '保存先フォルダからの読込に失敗しました',
      };
    }
  }

  // Browser / PWA File System Access API
  const handle = await loadDirHandleFromIdb();
  if (!handle) {
    return {status: 'not_configured'};
  }
  const dirName = handle.name || '選択フォルダ';
  try {
    let perm: PermissionState = handle.queryPermission
      ? await handle.queryPermission({mode: 'readwrite'})
      : 'granted';
    if (perm !== 'granted' && options?.requestPermission && handle.requestPermission) {
      perm = await handle.requestPermission({mode: 'readwrite'});
    }
    if (perm !== 'granted') {
      return {status: 'permission_required', dirName};
    }

    try {
      const fh = await handle.getFileHandle(WORKSPACE_FILENAME, {create: false});
      if (fh.getFile) {
        const file = await fh.getFile();
        const text = await file.text();
        const snap = normalizeWorkspaceSnapshot(JSON.parse(text));
        if (snap) {
          return {
            status: 'found',
            snapshot: snap,
            dirName,
            sourceFilename: WORKSPACE_FILENAME,
            fileLastModified: file.lastModified,
          };
        }
      }
    } catch {
      // NotFoundError -> check fallback backups
    }

    if (handle.values) {
      const backups: Array<{fh: FsFileHandleLike; name: string}> = [];
      for await (const entry of handle.values()) {
        if (entry.kind === 'file' || (!entry.kind && 'getFile' in entry)) {
          if (/\.s5ws\.json$/i.test(entry.name) || /\.s5job\.json$/i.test(entry.name)) {
            backups.push({fh: entry as FsFileHandleLike, name: entry.name});
          }
        }
      }
      for (const b of backups) {
        if (!b.fh.getFile) continue;
        try {
          const f = await b.fh.getFile();
          const snap = normalizeWorkspaceSnapshot(JSON.parse(await f.text()));
          if (snap) {
            return {
              status: 'found',
              snapshot: snap,
              dirName,
              sourceFilename: b.name,
              fileLastModified: f.lastModified,
            };
          }
        } catch {
          // ignore
        }
      }
    }

    return {status: 'empty', dirName};
  } catch (err) {
    return {
      status: 'error',
      dirName,
      error: (err as Error)?.message || '保存先フォルダの読込に失敗しました',
    };
  }
}

export async function writeWorkspaceToDirectory(
  snapshot: WorkspaceSnapshotV1,
  options?: {requestPermission?: boolean}
): Promise<{ok: boolean; needsPermission?: boolean; pathLabel?: string; error?: string}> {
  const jsonText = JSON.stringify(snapshot);
  const bridge = getBridge();
  const isAndroidNative = Boolean(bridge?.isAndroidNative?.());

  if (isAndroidNative && bridge) {
    try {
      const info = await getSavedExportDirectoryInfo();
      if (!info.configured) {
        return {ok: false, error: '保存先フォルダが未設定です'};
      }
      const res = await writeAndroidSafTextAsync(
        bridge,
        WORKSPACE_FILENAME,
        'application/json',
        jsonText,
        ''
      );
      if (res.ok) {
        return {ok: true, pathLabel: res.pathLabel || `${info.name}/${WORKSPACE_FILENAME}`};
      }
      return {ok: false, error: res.error || 'フォルダ保存に失敗しました'};
    } catch (err) {
      return {ok: false, error: (err as Error)?.message || 'フォルダ保存に失敗しました'};
    }
  }

  const handle = await loadDirHandleFromIdb();
  if (!handle) {
    return {ok: false, error: '保存先フォルダが未設定です'};
  }
  try {
    let perm: PermissionState = handle.queryPermission
      ? await handle.queryPermission({mode: 'readwrite'})
      : 'granted';
    if (perm !== 'granted' && options?.requestPermission && handle.requestPermission) {
      perm = await handle.requestPermission({mode: 'readwrite'});
    }
    if (perm !== 'granted') {
      return {ok: false, needsPermission: true, error: 'フォルダへの書込許可が必要です'};
    }
    const fh = await handle.getFileHandle(WORKSPACE_FILENAME, {create: true});
    const writable = await fh.createWritable();
    await writable.write(jsonText);
    await writable.close();
    return {ok: true, pathLabel: `${handle.name}/${WORKSPACE_FILENAME}`};
  } catch (err) {
    return {ok: false, error: (err as Error)?.message || 'フォルダ保存に失敗しました'};
  }
}

export async function saveImportedSourceFileToDirectory(
  file: File,
  jobName?: string
): Promise<{ok: boolean; pathLabel?: string}> {
  try {
    const info = await getSavedExportDirectoryInfo();
    if (!info.configured) return {ok: false};
    const buf = new Uint8Array(await file.arrayBuffer());
    const safeJob = jobName ? sanitizeFilenameSegment(jobName) : '';
    const sub = safeJob ? `${IMPORT_ARCHIVE_SUBFOLDER}_${safeJob}` : IMPORT_ARCHIVE_SUBFOLDER;
    const bridge = getBridge();
    if (bridge?.isAndroidNative?.() && bridge.saveFileToExportDirectory) {
      const res = JSON.parse(
        bridge.saveFileToExportDirectory(
          file.name,
          file.type || 'application/octet-stream',
          uint8ArrayToBase64(buf),
          sub
        )
      ) as {ok?: boolean; pathLabel?: string};
      return {ok: Boolean(res.ok), pathLabel: res.pathLabel};
    }

    const handle = await loadDirHandleFromIdb();
    if (!handle) return {ok: false};
    const perm = handle.queryPermission
      ? await handle.queryPermission({mode: 'readwrite'})
      : 'granted';
    if (perm !== 'granted') return {ok: false};
    const subDir = await handle.getDirectoryHandle(IMPORT_ARCHIVE_SUBFOLDER, {create: true});
    const targetDir = safeJob
      ? await subDir.getDirectoryHandle(safeJob, {create: true})
      : subDir;
    const fh = await targetDir.getFileHandle(sanitizeFilenameSegment(file.name) || 'imported.dat', {
      create: true,
    });
    const writable = await fh.createWritable();
    const copy = new Uint8Array(buf.byteLength);
    copy.set(buf);
    await writable.write(copy.buffer);
    await writable.close();
    return {ok: true, pathLabel: `${handle.name}/${IMPORT_ARCHIVE_SUBFOLDER}/${file.name}`};
  } catch {
    return {ok: false};
  }
}

export async function exportWorkspaceBackupFile(
  snapshot: WorkspaceSnapshotV1,
  overrideMode?: 'ask' | 'share' | 'download' | 'directory'
): Promise<ExportResult> {
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate()
  ).padStart(2, '0')}`;
  const filename = `S5FieldSurvey_全データ_${ymd}.s5ws.json`;
  return exportSurveyFile({
    filename,
    data: JSON.stringify(snapshot, null, 2),
    mime: 'application/json',
    overrideMode,
    fallbackOnError: overrideMode === undefined,
  });
}

export async function parseWorkspaceBackupFile(file: File): Promise<WorkspaceSnapshotV1 | null> {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    return normalizeWorkspaceSnapshot(parsed);
  } catch {
    return null;
  }
}

export function summarizeSnapshot(snap: WorkspaceSnapshotV1): {
  jobCount: number;
  pointCount: number;
  obsCount: number;
  photoCount: number;
  updatedAtLabel: string;
} {
  let pointCount = 0;
  let obsCount = 0;
  let photoCount = 0;
  for (const j of snap.jobs) {
    pointCount += j.points.length;
    obsCount += j.observations.length;
    photoCount += j.photos?.length ?? 0;
  }
  const dt = new Date(snap.updatedAt || Date.now());
  const updatedAtLabel = Number.isNaN(dt.getTime())
    ? ''
    : `${dt.getFullYear()}/${dt.getMonth() + 1}/${dt.getDate()} ${String(
        dt.getHours()
      ).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  return {
    jobCount: snap.jobs.length,
    pointCount,
    obsCount,
    photoCount,
    updatedAtLabel,
  };
}
