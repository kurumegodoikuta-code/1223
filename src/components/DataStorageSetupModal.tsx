import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  readWorkspaceFromDirectory,
  summarizeSnapshot,
  WORKSPACE_FILENAME,
  WorkspaceSnapshotV1,
} from '../utils/workspaceStorage';

interface DataStorageSetupModalProps {
  isOpen: boolean;
  isStartupPrompt: boolean;
  supportsDirectoryPicker: boolean;
  isAndroidNative: boolean;
  currentDirInfo: {configured: boolean; name: string};
  dirNeedsPermission?: boolean;
  lastSyncedAt?: number;
  initialDetectedFolder?: {
    snapshot: WorkspaceSnapshotV1;
    dirName: string;
    sourceFilename: string;
  } | null;
  currentWorkspace: WorkspaceSnapshotV1;
  onPickDirectory: () => Promise<{
    ok: boolean;
    cancelled?: boolean;
    name?: string;
    error?: string;
  }>;
  onApplyLoadedSnapshot: (
    snap: WorkspaceSnapshotV1,
    mode: 'replace' | 'keep_local'
  ) => Promise<void> | void;
  onRestoreFileSelected: (file: File) => Promise<{
    ok: boolean;
    summary?: string;
    error?: string;
  }>;
  onEnableLocalIdbFallback: () => Promise<void> | void;
  onExportFullBackup: () => Promise<void> | void;
  onReloadFromDirectory: () => Promise<{
    ok: boolean;
    message: string;
  }>;
  onClearDirectory: () => Promise<void> | void;
  onClose: (markDismissed: boolean) => void;
}

function formatSyncTimestamp(ts?: number): string {
  if (!ts) return '未同期';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '未同期';
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()} ${String(
    d.getHours()
  ).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export const DataStorageSetupModal: React.FC<DataStorageSetupModalProps> = ({
  isOpen,
  isStartupPrompt,
  supportsDirectoryPicker,
  isAndroidNative,
  currentDirInfo,
  dirNeedsPermission = false,
  lastSyncedAt,
  initialDetectedFolder = null,
  currentWorkspace,
  onPickDirectory,
  onApplyLoadedSnapshot,
  onRestoreFileSelected,
  onEnableLocalIdbFallback,
  onExportFullBackup,
  onReloadFromDirectory,
  onClearDirectory,
  onClose,
}) => {
  const restoreInputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    tone: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const [foundInFolder, setFoundInFolder] = useState<{
    snapshot: WorkspaceSnapshotV1;
    dirName: string;
    sourceFilename: string;
  } | null>(initialDetectedFolder);

  useEffect(() => {
    if (isOpen && initialDetectedFolder) {
      setFoundInFolder(initialDetectedFolder);
      setStatusMsg({
        tone: 'ok',
        text: `フォルダ「${initialDetectedFolder.dirName}」内に保存データ（${initialDetectedFolder.sourceFilename}）が見つかりました。下のボタンから読み込みまたは上書きを選択してください。`,
      });
    } else if (!isOpen) {
      setFoundInFolder(null);
      setStatusMsg(null);
    }
  }, [isOpen, initialDetectedFolder]);

  const currentSummary = useMemo(
    () => summarizeSnapshot(currentWorkspace),
    [currentWorkspace]
  );
  const foundSummary = useMemo(
    () => (foundInFolder ? summarizeSnapshot(foundInFolder.snapshot) : null),
    [foundInFolder]
  );

  if (!isOpen) return null;

  const handleSelectFolder = async () => {
    setBusy(true);
    setStatusMsg(null);
    setFoundInFolder(null);
    try {
      const picked = await onPickDirectory();
      if (picked.cancelled) {
        setBusy(false);
        return;
      }
      if (!picked.ok) {
        setStatusMsg({
          tone: 'warn',
          text: picked.error || 'フォルダの選択に失敗しました',
        });
        setBusy(false);
        return;
      }

      const readRes = await readWorkspaceFromDirectory({requestPermission: true});
      if (readRes.status === 'found') {
        setFoundInFolder({
          snapshot: readRes.snapshot,
          dirName: readRes.dirName || picked.name || '選択フォルダ',
          sourceFilename: readRes.sourceFilename,
        });
        setStatusMsg({
          tone: 'ok',
          text: `フォルダ「${readRes.dirName}」内に保存データ（${readRes.sourceFilename}）が見つかりました。下のボタンから読み込みまたは上書きを選択してください。`,
        });
      } else if (readRes.status === 'empty') {
        await onApplyLoadedSnapshot(currentWorkspace, 'keep_local');
        setStatusMsg({
          tone: 'ok',
          text: `保存先を「${readRes.dirName}」に設定し、アプリデータを自動保存しました（${WORKSPACE_FILENAME}）。次回起動時も自動で読み込みます。`,
        });
      } else if (readRes.status === 'permission_required') {
        setStatusMsg({
          tone: 'warn',
          text: `フォルダ「${readRes.dirName}」の書込権限が許可されませんでした。もう一度選択してください。`,
        });
      } else if (readRes.status === 'error') {
        setStatusMsg({
          tone: 'warn',
          text: readRes.error,
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUseFoundSnapshot = async (mode: 'replace' | 'keep_local') => {
    if (!foundInFolder) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const target = mode === 'replace' ? foundInFolder.snapshot : currentWorkspace;
      await onApplyLoadedSnapshot(target, mode);
      setFoundInFolder(null);
      setStatusMsg({
        tone: 'ok',
        text:
          mode === 'replace'
            ? `保存先「${foundInFolder.dirName}」のデータを読み込みました。今後は自動保存・起動時自動読込が有効です。`
            : `現在のデータで保存先「${foundInFolder.dirName}」を更新し、自動保存を開始しました。`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await onRestoreFileSelected(file);
      if (res.ok) {
        setFoundInFolder(null);
        setStatusMsg({
          tone: 'ok',
          text: res.summary || `${file.name} からデータを復元しました`,
        });
      } else {
        setStatusMsg({
          tone: 'warn',
          text: res.error || 'バックアップファイルの形式が正しくありません',
        });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleReauthorizeOrReload = async () => {
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await onReloadFromDirectory();
      setStatusMsg({
        tone: res.ok ? 'ok' : 'warn',
        text: res.message,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="アプリデータ保存先の設定"
      className="fixed inset-0 z-[90] bg-slate-950/65 flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white text-slate-950 border-2 border-[#CA8A04] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col pb-safe">
        <div className="bg-[#FEFCE8] border-b border-amber-300 px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#FACC15] border border-[#CA8A04] flex items-center justify-center shrink-0">
              <Database className="w-4 h-4 text-slate-950" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black text-slate-950 truncate">
                {isStartupPrompt ? 'データ保存先の初期設定' : 'アプリデータの保存先・引継ぎ'}
              </h2>
              <p className="text-[11px] font-bold text-[#92400E] truncate">
                自動保存 · 起動時自動読込 · 機種変更引継ぎ
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onClose(isStartupPrompt)}
            aria-label="閉じる"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-amber-100 hover:text-slate-950 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <input
          ref={restoreInputRef}
          type="file"
          accept=".json,.s5ws.json,.s5job.json"
          onChange={handleRestoreFileChange}
          className="hidden"
        />

        <div className="p-4 space-y-3 overflow-y-auto text-xs">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-1.5">
            <p className="text-xs font-bold text-slate-800 leading-relaxed">
              取込んだ座標・GISデータや観測データ・現場設定を指定先に自動で保存し、アプリ起動時に自動で読み込みます。
            </p>
            <div className="flex items-start gap-1.5 text-[11px] text-slate-600 leading-relaxed">
              <Smartphone className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" />
              <span>
                アプリ更新時や別のスマホにインストールした際も、同じフォルダ（SDカード・共有フォルダ・Googleドライブ等）を指定するか、保存ファイル（.s5ws.json）を読み込むだけで全現場を復元できます。
              </span>
            </div>
          </div>

          {/* Current status card */}
          <div
            className={`rounded-xl border p-3 space-y-1.5 ${
              currentDirInfo.configured && !dirNeedsPermission
                ? 'bg-emerald-50/70 border-emerald-300'
                : dirNeedsPermission
                ? 'bg-amber-50 border-amber-400'
                : 'bg-white border-slate-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-extrabold text-slate-700 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5 text-[#B45309]" />
                現在の保存先
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                  currentDirInfo.configured && !dirNeedsPermission
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : dirNeedsPermission
                    ? 'bg-amber-500 border-amber-700 text-white'
                    : 'bg-slate-100 border-slate-300 text-slate-700'
                }`}
              >
                {currentDirInfo.configured && !dirNeedsPermission
                  ? '自動保存 ON'
                  : dirNeedsPermission
                  ? '再許可が必要'
                  : supportsDirectoryPicker
                  ? 'フォルダ未設定'
                  : '端末内保存 (IndexedDB)'}
              </span>
            </div>
            <div className="font-mono font-bold text-slate-900 break-all">
              {currentDirInfo.configured
                ? `${currentDirInfo.name} / ${WORKSPACE_FILENAME}`
                : '端末内ブラウザストレージ（自動保持）'}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span>
                現在のデータ: 現場 {currentSummary.jobCount}件 / 座標{' '}
                {currentSummary.pointCount}点 / 観測 {currentSummary.obsCount}件
              </span>
              <span>最終保存: {formatSyncTimestamp(lastSyncedAt)}</span>
            </div>
          </div>

          {dirNeedsPermission && currentDirInfo.configured && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReauthorizeOrReload()}
              className="w-full min-h-[46px] px-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border-2 border-[#B45309] text-slate-950 font-black text-xs flex items-center justify-center gap-2"
            >
              <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
              <span>フォルダ「{currentDirInfo.name}」へのアクセスを再許可して同期</span>
            </button>
          )}

          {/* Folder Data Detected Prompt */}
          {foundInFolder && foundSummary && (
            <div className="rounded-xl bg-[#FEFCE8] border-2 border-[#CA8A04] p-3 space-y-2.5 shadow-sm">
              <div className="flex items-center gap-1.5 font-black text-slate-950 text-xs">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  フォルダ内に保存データが見つかりました（{foundInFolder.sourceFilename}）
                </span>
              </div>
              <div className="rounded-lg bg-white border border-amber-200 p-2.5 text-[11px] space-y-0.5 text-slate-800">
                <div className="font-bold">
                  保存現場数: <span className="font-mono">{foundSummary.jobCount}件</span> / 座標{' '}
                  <span className="font-mono">{foundSummary.pointCount}点</span> / 観測{' '}
                  <span className="font-mono">{foundSummary.obsCount}件</span>
                  {foundSummary.photoCount > 0 && (
                    <>
                      {' '}
                      / 写真 <span className="font-mono">{foundSummary.photoCount}枚</span>
                    </>
                  )}
                </div>
                <div className="text-slate-500">
                  データ更新日時: <span className="font-mono">{foundSummary.updatedAtLabel}</span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUseFoundSnapshot('replace')}
                  className="w-full min-h-[46px] px-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border-2 border-[#B45309] text-slate-950 font-black text-xs flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-4 h-4 shrink-0" />
                  <span>このフォルダのデータを読み込んで開始</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUseFoundSnapshot('keep_local')}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 font-bold text-[11px]"
                >
                  現在のデータでフォルダ内を上書き保存して開始
                </button>
              </div>
            </div>
          )}

          {/* Main Folder Picker Section */}
          {supportsDirectoryPicker ? (
            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSelectFolder()}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-50 border-2 border-[#CA8A04] text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-xs"
              >
                <FolderOpen className="w-5 h-5 shrink-0" />
                <span>
                  {currentDirInfo.configured
                    ? 'データ保存先フォルダを変更 / 切替'
                    : 'データ保存先フォルダを選択'}
                </span>
              </button>
              <p className="text-[11px] text-slate-500 leading-relaxed px-0.5">
                {isAndroidNative
                  ? 'AndroidのDocuments・Download・SDカード等を選択すると、アプリ削除や更新の影響を受けずデータを残せます。取込んだ元ファイルも「取込データ」フォルダへ自動保存されます。'
                  : '選択したフォルダにワークスペースを自動保存します。既存フォルダを選ぶと過去のデータを即座に読み込めます。'}
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 space-y-1.5 text-[11px] text-amber-950">
                <div className="flex items-center gap-1.5 font-extrabold">
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>このブラウザはフォルダ自動書込APIに非対応です</span>
                </div>
                <p className="leading-relaxed">
                  端末内の保護領域（IndexedDB）へ自動保存し、起動時に自動復元します。別のスマホへの移行や更新前の退避には下の「全データをファイル保存」をご利用ください。
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onEnableLocalIdbFallback();
                  setBusy(false);
                  onClose(true);
                }}
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border-2 border-[#CA8A04] text-slate-950 font-black text-xs flex items-center justify-center gap-2"
              >
                <Database className="w-4 h-4 shrink-0" />
                <span>端末内自動保存を有効にして開始</span>
              </button>
            </div>
          )}

          {/* Cross-device / App Update single-file backup & restore */}
          <div className="pt-2 border-t border-slate-200 space-y-2">
            <div className="font-extrabold text-slate-700 text-[11px]">
              別のスマホ・アプリ更新時のファイル引継ぎ
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => restoreInputRef.current?.click()}
                className="min-h-[42px] px-3 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-extrabold text-xs flex items-center justify-center gap-1.5"
              >
                <Upload className="w-4 h-4 text-[#B45309] shrink-0" />
                <span>保存ファイルから読込</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onExportFullBackup();
                    setStatusMsg({
                      tone: 'ok',
                      text: '全現場・設定ファイルを書き出しました（.s5ws.json）',
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
                className="min-h-[42px] px-3 rounded-xl bg-[#1E293B] hover:bg-[#0F172A] text-white font-bold text-xs flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>全データ保存 (.s5ws.json)</span>
              </button>
            </div>
          </div>

          {currentDirInfo.configured && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleReauthorizeOrReload()}
                className="min-h-[36px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-[11px] font-bold flex items-center gap-1"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                <span>フォルダから再読込</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await onClearDirectory();
                  setFoundInFolder(null);
                  setStatusMsg({
                    tone: 'ok',
                    text: '保存先フォルダの指定を解除しました（端末内保持へ切替）',
                  });
                  setBusy(false);
                }}
                className="min-h-[36px] px-3 rounded-lg bg-white hover:bg-red-50 border border-slate-300 text-red-700 text-[11px] font-bold flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>フォルダ指定を解除</span>
              </button>
            </div>
          )}

          {statusMsg && (
            <div
              className={`rounded-xl border p-2.5 text-xs font-bold flex items-start gap-2 ${
                statusMsg.tone === 'warn'
                  ? 'bg-amber-50 border-amber-300 text-amber-900'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-900'
              }`}
            >
              {statusMsg.tone === 'warn' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{statusMsg.text}</span>
            </div>
          )}
        </div>

        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onClose(true)}
            className="w-full min-h-[44px] rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-900 font-extrabold text-xs"
          >
            {statusMsg?.tone === 'ok'
              ? '完了してアプリを使う'
              : isStartupPrompt
              ? 'あとで設定して開始'
              : '閉じる'}
          </button>
        </div>
      </div>
    </div>
  );
};
